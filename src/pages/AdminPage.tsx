import React, { useState } from 'react';
import { useAdmin } from '../context/AdminContext.tsx';
import { AdminPINModal } from '../components/admin/AdminPINModal.tsx';
import { AdminSidebar, AdminTab } from '../components/admin/AdminSidebar.tsx';
import { DashboardOverview } from '../components/admin/DashboardOverview.tsx';
import { CashierDesk } from '../components/admin/CashierDesk.tsx';
import { CashflowDesk } from '../components/admin/CashflowDesk.tsx';
import { PlayerAccountsDesk } from '../components/admin/PlayerAccountsDesk.tsx';
import { BotAccountsDesk } from '../components/admin/BotAccountsDesk.tsx';
import { CartelasDesk } from '../components/admin/CartelasDesk.tsx';
import { KenoAdminDesk } from '../components/admin/KenoAdminDesk.tsx';
import { AviatorAdminDesk } from '../components/admin/AviatorAdminDesk.tsx';
import { TelegramBotDesk } from '../components/admin/TelegramBotDesk.tsx';
import { BotEngineControllerDesk } from '../components/admin/BotEngineControllerDesk.tsx';
import { OfficialAccountsDesk } from '../components/admin/OfficialAccountsDesk.tsx';
import { BonusRewardsDesk } from '../components/admin/BonusRewardsDesk.tsx';
import { BonusDropDesk } from '../components/admin/BonusDropDesk.tsx';
import { BonusGrantDesk } from '../components/admin/BonusGrantDesk.tsx';
import { AllGamesHistoryDesk } from '../components/admin/AllGamesHistoryDesk.tsx';
import { AffiliateManagerDesk } from '../components/admin/AffiliateManagerDesk.tsx';
import '../styles/admin-enqu.css';
import '../styles/admin-official-accounts.css';
import '../styles/admin-affiliates.css';

const TAB_TITLES: Record<AdminTab, string> = {
  overview: '📊 Dashboard',
  cashflow: '📈 Cash-flow & reward alert',
  cashier: '📥 P2P Cashier',
  'official-accounts': '🏛️ Official Accounts',
  'bonus-rewards': '🎁 Bonus Rules & Wallets',
  'bonus-drop': '🎁 All-Users Bonus Drop',
  'bonus-grant': '📊 Grant Bonus (%)',
  'all-games-history': '🎮 All Games History',
  users: '👥 Player Accounts',
  'bot-engine': '🎚️ Bot Engine (0-50)',
  bots: '🤖 200 Bot Accounts',
  cartelas: '🗂️ 400 Cartelas',
  'keno-dashboard': '🎱 Keno Dashboard',
  'keno-ledger': '🎟️ Keno Rounds & Tickets',
  'aviator-dashboard': '✈️ Aviator Dashboard',
  'aviator-ledger': '🚀 Aviator Rounds & Bets',
  'affiliates-dir': '💼 Affiliate Manager',
  'affiliates-wallets': '💳 Affiliate Wallets',
  'affiliates-rules': '⚡ Commission Setup',
  'affiliates-reports': '📊 Affiliate Reports',
  'telegram-bot': '📢 Telegram Bot & Ads'
};

export const AdminPage: React.FC = () => {
  const { isAuthenticated, isSidebarCollapsed } = useAdmin();
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);

  if (!isAuthenticated) {
    return <AdminPINModal />;
  }

  return (
    <div className={`admin-layout-shell ${isSidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
      {/* 1. Enqu Hierarchical Tree Sidebar (Desktop Collapsible + Mobile Slide-Over Drawer) */}
      <AdminSidebar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        isMobileOpen={isMobileSidebarOpen}
        closeMobileSidebar={() => setIsMobileSidebarOpen(false)}
      />

      {/* 2. Admin Content Viewport */}
      <div className={`admin-main-viewport ${isSidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
        {/* Universal Mobile Topbar (< 1024px) */}
        <header className="admin-mobile-global-topbar">
          <div className="admin-mobile-topbar-left">
            <button
              type="button"
              className="admin-mobile-hamburger-btn"
              onClick={() => setIsMobileSidebarOpen(true)}
              aria-label="Open Navigation Drawer"
            >
              <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="3" y1="6" x2="21" y2="6" />
                <line x1="3" y1="12" x2="21" y2="12" />
                <line x1="3" y1="18" x2="21" y2="18" />
              </svg>
            </button>
            <div className="admin-mobile-brand-group">
              <span className="admin-mobile-brand-title">Lomi Bingo</span>
              <span className="admin-mobile-desk-badge">{TAB_TITLES[activeTab]}</span>
            </div>
          </div>

          <div className="admin-mobile-topbar-right">
            <div className="admin-mobile-profile-avatar" title="Super Admin">
              <i className="fa-solid fa-crown gold" style={{ fontSize: '11px', color: '#f59e0b' }}></i>
            </div>
          </div>
        </header>

        {/* Unified Enqu Full-Bleed Tab Content Panes */}
        <main className="admin-tab-content enqu-overview-mode">
          {activeTab === 'overview' && <DashboardOverview onNavigateTab={setActiveTab} />}
          {activeTab === 'cashier' && <CashierDesk />}
          {activeTab === 'official-accounts' && <OfficialAccountsDesk />}
          {activeTab === 'bonus-rewards' && <BonusRewardsDesk />}
          {activeTab === 'bonus-drop' && <BonusDropDesk />}
          {activeTab === 'bonus-grant' && <BonusGrantDesk />}
          {activeTab === 'all-games-history' && <AllGamesHistoryDesk />}
          {activeTab === 'cashflow' && <CashflowDesk />}
          {activeTab === 'users' && <PlayerAccountsDesk />}
          {activeTab === 'bots' && <BotAccountsDesk />}
          {activeTab === 'bot-engine' && <BotEngineControllerDesk />}
          {activeTab === 'keno-dashboard' && (
            <KenoAdminDesk view="dashboard" onNavigateView={setActiveTab} />
          )}
          {activeTab === 'keno-ledger' && (
            <KenoAdminDesk view="ledger" onNavigateView={setActiveTab} />
          )}
          {activeTab === 'aviator-dashboard' && (
            <AviatorAdminDesk view="dashboard" onNavigateView={setActiveTab} />
          )}
          {activeTab === 'aviator-ledger' && (
            <AviatorAdminDesk view="ledger" onNavigateView={setActiveTab} />
          )}
          {activeTab === 'affiliates-dir' && (
            <AffiliateManagerDesk view="directory" onNavigateView={setActiveTab} />
          )}
          {activeTab === 'affiliates-wallets' && (
            <AffiliateManagerDesk view="wallets" onNavigateView={setActiveTab} />
          )}
          {activeTab === 'affiliates-rules' && (
            <AffiliateManagerDesk view="rules" onNavigateView={setActiveTab} />
          )}
          {activeTab === 'affiliates-reports' && (
            <AffiliateManagerDesk view="reports" onNavigateView={setActiveTab} />
          )}
          {activeTab === 'cartelas' && <CartelasDesk />}
          {activeTab === 'telegram-bot' && <TelegramBotDesk />}
        </main>
      </div>
    </div>
  );
};
