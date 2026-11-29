import React, { useState, useEffect, useRef } from 'react';
import { useApp } from './context/AppContext.tsx';
import { useAuth } from './context/AuthContext.tsx';
import { useAdmin } from './context/AdminContext.tsx';
import { useWallet } from './context/WalletContext.tsx';
import { TopHeader } from './components/common/TopHeader.tsx';
import { BalanceBar } from './components/common/BalanceBar.tsx';
import { BottomNav } from './components/common/BottomNav.tsx';
import { Toast } from './components/common/Toast.tsx';
import { NewPlayerWelcomeModal } from './components/auth/NewPlayerWelcomeModal.tsx';
import { ConcurrentSessionModal } from './components/auth/ConcurrentSessionModal.tsx';
import { AccountSuspendedModal } from './components/common/AccountSuspendedModal.tsx';

// Pages
import { LandingPage } from './pages/LandingPage.tsx';
import { LoginPage } from './pages/LoginPage.tsx';
import { SignupPage } from './pages/SignupPage.tsx';
import { GamesPage } from './pages/GamesPage.tsx';
import { WalletPage } from './pages/WalletPage.tsx';
import { DepositPage } from './pages/DepositPage.tsx';
import { WithdrawPage } from './pages/WithdrawPage.tsx';
import { HistoryPage } from './pages/HistoryPage.tsx';
import { ProfilePage } from './pages/ProfilePage.tsx';
import { BingoPage } from './pages/BingoPage.tsx';
import { AffiliatePage } from './pages/AffiliatePage.tsx';
import { ErrorBoundary } from './components/common/ErrorBoundary.tsx';

function tryBoundedChunkReload(storageKey: string): boolean {
  try {
    const key = `lomi_chunk_retry_${storageKey}`;
    const prev = Number(sessionStorage.getItem(key) || '0');
    const now = Date.now();
    if (!prev || now - prev > 10000) {
      sessionStorage.setItem(key, String(now));
      window.location.reload();
      return true;
    }
  } catch {
    // Ignore sessionStorage restrictions in sandboxed webviews
  }
  return false;
}

if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    tryBoundedChunkReload('vite_preload');
  });
}

function lazyWithRetry<T extends React.ComponentType<any>>(
  importer: () => Promise<{ default: T }>,
  chunkKey: string
) {
  return React.lazy(async () => {
    try {
      return await importer();
    } catch (error) {
      if (tryBoundedChunkReload(chunkKey)) {
        return new Promise<{ default: T }>(() => {});
      }
      throw error;
    }
  });
}

const KenoPage = lazyWithRetry(() => import('./pages/KenoPage.tsx'), 'keno');
const AviatorPage = lazyWithRetry(() => import('./pages/AviatorPage.tsx'), 'aviator');
import { telegramService } from './services/telegramService.ts';
import { apiClient } from './services/apiClient.ts';
import { AccountInfoPage } from './pages/AccountInfoPage.tsx';
import { HelpCenterPage } from './pages/HelpCenterPage.tsx';
import { AboutLomiPage } from './pages/AboutLomiPage.tsx';
const AdminPage = lazyWithRetry(
  () => import('./pages/AdminPage.tsx').then(m => ({ default: m.AdminPage })),
  'admin'
);
const AffiliateRegisterPage = lazyWithRetry(
  () => import('./pages/AffiliateRegisterPage.tsx').then(m => ({ default: m.AffiliateRegisterPage })),
  'affiliate_register'
);
const AffiliatePortalPage = lazyWithRetry(
  () => import('./pages/AffiliatePortalPage.tsx').then(m => ({ default: m.AffiliatePortalPage })),
  'affiliate_portal'
);
import { AppSplashScreen } from './components/common/AppSplashScreen.tsx';

export const App: React.FC = () => {
  const { currentPage, switchPage } = useApp();
  const { user, isAuthenticated, isLoading, isFirstTimeTelegramUser, dismissFirstTimeModal, concurrentSessionNotice } = useAuth();
  const { addUser, registerBonus } = useAdmin();
  const { addBonus } = useWallet();
  const handledStartParamRef = React.useRef(false);

  // Seamless routing: If user is authenticated in Telegram, jump straight into games (or Keno via ?startapp=keno)!
  useEffect(() => {
    if (isAuthenticated && (currentPage === 'landing' || currentPage === 'login' || currentPage === 'signup')) {
      switchPage('games');
      if (!handledStartParamRef.current) {
        handledStartParamRef.current = true;
        const startParam = telegramService.getStartParam();
        if (startParam === 'keno') {
          apiClient.keno
            .getFeatureFlag()
            .then(res => {
              if (res?.playable) {
                switchPage('keno');
              }
            })
            .catch(() => {});
        } else if (startParam === 'aviator') {
          apiClient.aviator
            .getFeatureFlag()
            .then(res => {
              if (res?.playable) {
                switchPage('aviator');
              }
            })
            .catch(() => {});
        }
      }
    }
  }, [isAuthenticated, currentPage, switchPage]);

  // Evict to landing page immediately if concurrent session alert is triggered or unauthenticated on protected page
  useEffect(() => {
    if (concurrentSessionNotice && currentPage !== 'landing' && currentPage !== 'login') {
      switchPage('landing');
    } else if (!isAuthenticated && (currentPage === 'bingo' || currentPage === 'keno' || currentPage === 'aviator' || currentPage === 'wallet' || currentPage === 'deposit' || currentPage === 'withdraw')) {
      switchPage('landing');
    }
  }, [concurrentSessionNotice, isAuthenticated, currentPage, switchPage]);

  // Handle first-time Telegram registration notification
  useEffect(() => {
    if (isFirstTimeTelegramUser && user) {
      addUser({
        name: user.fullName,
        phone: user.formattedPhone,
        balance: 0,
        bonus: registerBonus,
        referralCount: 0,
        totalDeposited: 0,
        totalWithdrawn: 0,
        status: 'active'
      });
    }
  }, [isFirstTimeTelegramUser, user, addUser, registerBonus]);

  // Standalone Affiliate Referral Capture & Signup-Only Attribution (Zero Auth Edits)
  const sawUnauthenticatedRef = useRef<boolean>(false);
  const visitedLoginPageRef = useRef<boolean>(false);

  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      sawUnauthenticatedRef.current = true;
    }
    if (currentPage === 'login') {
      visitedLoginPageRef.current = true;
    } else if (currentPage === 'signup') {
      visitedLoginPageRef.current = false;
    }
  }, [isLoading, isAuthenticated, currentPage]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const rawParam = (telegramService.getStartParam() || '').trim();
    if (/^(aff[_-]?|AFF-)/i.test(rawParam)) {
      sessionStorage.setItem('lomi_aff_ref', rawParam);
    }
  }, []);

  useEffect(() => {
    if (isLoading || !isAuthenticated || !user?.id) return;
    const pendingAff = typeof window !== 'undefined' ? sessionStorage.getItem('lomi_aff_ref') : null;
    if (!pendingAff) return;

    sessionStorage.removeItem('lomi_aff_ref');

    // Never attribute existing sessions (already signed in on arrival) or existing-account Login flows
    if (visitedLoginPageRef.current || (!sawUnauthenticatedRef.current && !isFirstTimeTelegramUser)) {
      return;
    }

    apiClient.affiliatesPublic.attributePlayer(pendingAff).catch(() => {});
  }, [isLoading, isAuthenticated, user?.id, isFirstTimeTelegramUser]);

  // If on Public Affiliate Registration Portal, render full-screen bypassing 480px app-container
  if (currentPage === 'affiliate-register') {
    return (
      <div className="admin-fullscreen-root">
        <ErrorBoundary componentName="AffiliateRegisterPage" onBackToLobby={() => switchPage('games')}>
          <React.Suspense fallback={null}>
            <AffiliateRegisterPage />
          </React.Suspense>
        </ErrorBoundary>
        <Toast />
      </div>
    );
  }

  // If on Affiliate Partner Portal, render full-screen bypassing 480px app-container
  if (currentPage === 'affiliate-portal') {
    return (
      <div className="admin-fullscreen-root">
        <ErrorBoundary componentName="AffiliatePortalPage" onBackToLobby={() => switchPage('games')}>
          <React.Suspense fallback={null}>
            <AffiliatePortalPage />
          </React.Suspense>
        </ErrorBoundary>
        <Toast />
      </div>
    );
  }

  // If on Admin portal route, render full-screen bypassing 480px app-container
  if (currentPage === 'admin') {
    return (
      <div className="admin-fullscreen-root">
        <ErrorBoundary componentName="AdminPage" onBackToLobby={() => switchPage('games')}>
          <React.Suspense fallback={null}>
            <AdminPage />
          </React.Suspense>
        </ErrorBoundary>
        <Toast />
      </div>
    );
  }

  // Phase 2: Show sleek splash screen while initial auth resolves (prevents flash of onboarding)
  if (isLoading && !user) {
    return <AppSplashScreen />;
  }

  const isStandalonePage =
    currentPage === 'landing' ||
    currentPage === 'login' ||
    currentPage === 'signup';

  const isSubpage =
    currentPage === 'account-info' ||
    currentPage === 'help' ||
    currentPage === 'about';

  const isDedicatedGamePage = currentPage === 'bingo' || currentPage === 'keno' || currentPage === 'aviator';
  const isDesktop = telegramService.isDesktopPlatform();

  return (
    <div className={`app-container${isDedicatedGamePage ? ' dedicated-game-view' : ''}${currentPage === 'keno' ? ' is-keno-view' : ''}${currentPage === 'aviator' ? ' is-aviator-view' : ''}${isDesktop ? ' is-desktop-platform' : ''}`}>
      {/* Top Header for all main game & user views */}
      {!isStandalonePage && !isSubpage && !isDedicatedGamePage && <TopHeader />}

      {/* Balance Bar for all main game & user views */}
      {!isStandalonePage && !isSubpage && !isDedicatedGamePage && <BalanceBar />}

      {/* Active Page View */}
      {currentPage === 'landing' && <LandingPage />}
      {currentPage === 'login' && <LoginPage />}
      {currentPage === 'signup' && <SignupPage />}
      {currentPage === 'games' && <GamesPage />}
      {currentPage === 'wallet' && <WalletPage />}
      {currentPage === 'deposit' && <DepositPage />}
      {currentPage === 'withdraw' && <WithdrawPage />}
      {currentPage === 'history' && <HistoryPage />}
      {currentPage === 'profile' && <ProfilePage />}
      {currentPage === 'bingo' && <BingoPage />}
      {currentPage === 'keno' && (
        <ErrorBoundary componentName="KenoPage" onBackToLobby={() => switchPage('games')}>
          <React.Suspense fallback={<div className="keno-fullscreen-view" style={{ minHeight: '100vh', background: '#141b1a' }} />}>
            <KenoPage onBackToLobby={() => switchPage('games')} />
          </React.Suspense>
        </ErrorBoundary>
      )}
      {currentPage === 'aviator' && (
        <ErrorBoundary componentName="AviatorPage" onBackToLobby={() => switchPage('games')}>
          <React.Suspense
            fallback={
              <div
                style={{
                  minHeight: '100dvh',
                  background: '#0e0e0e',
                  color: '#ffffff',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '14px',
                  fontFamily: 'Roboto, sans-serif'
                }}
              >
                <div
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: '50%',
                    border: '3px solid rgba(229, 5, 57, 0.25)',
                    borderTopColor: '#e50539',
                    animation: 'spin 0.8s linear infinite'
                  }}
                />
                <div style={{ fontSize: 15, fontWeight: 700, letterSpacing: '0.4px' }}>
                  Connecting to Aviator...
                </div>
              </div>
            }
          >
            <AviatorPage onBackToLobby={() => switchPage('games')} />
          </React.Suspense>
        </ErrorBoundary>
      )}
      {currentPage === 'affiliate' && <AffiliatePage />}
      {currentPage === 'account-info' && <AccountInfoPage />}
      {currentPage === 'help' && <HelpCenterPage />}
      {currentPage === 'about' && <AboutLomiPage />}

      {/* Bottom Navigation */}
      {!isStandalonePage && !isDedicatedGamePage && <BottomNav />}

      {/* Phase 1: First-time registration celebration modal */}
      <NewPlayerWelcomeModal
        isOpen={isFirstTimeTelegramUser}
        user={user}
        bonusAmount={registerBonus}
        onClose={dismissFirstTimeModal}
      />

      {/* Single-device enforcement notice */}
      <ConcurrentSessionModal />

      {/* Compliance suspension lock screen (never blocks #admin) */}
      <AccountSuspendedModal />

      {/* Global Toast */}
      <Toast />
    </div>
  );
};
