import React, { useState } from 'react';
import { useAdmin } from '../context/AdminContext.tsx';
import { useApp } from '../context/AppContext.tsx';
import { AdminPINModal } from '../components/admin/AdminPINModal.tsx';
import { AdminSidebar, AdminTab } from '../components/admin/AdminSidebar.tsx';
import { DashboardOverview } from '../components/admin/DashboardOverview.tsx';
import { CashierDesk } from '../components/admin/CashierDesk.tsx';
import { CashFlowAnalytics } from '../components/admin/CashFlowAnalytics.tsx';
import { PlayerAccountsDesk } from '../components/admin/PlayerAccountsDesk.tsx';
import { BotAccountsDesk } from '../components/admin/BotAccountsDesk.tsx';
import { CartelasDesk } from '../components/admin/CartelasDesk.tsx';
import { KenoAdminDesk } from '../components/admin/KenoAdminDesk.tsx';
import { TelegramBotDesk } from '../components/admin/TelegramBotDesk.tsx';
import { BotEngineControllerDesk } from '../components/admin/BotEngineControllerDesk.tsx';
import '../styles/admin-enqu.css';

const TAB_TITLES: Record<AdminTab, string> = {
  overview: '📊 Dashboard',
  cashflow: '📈 Cash Flow & Revenue',
  cashier: '📥 Cashier Queue',
  users: '👥 Player Accounts',
  'bot-engine': '🎚️ Bot Engine (0-50)',
  bots: '🤖 200 Bot Accounts',
  cartelas: '🗂️ 400 Cartelas',
  'keno-dashboard': '🎱 Keno Dashboard',
  'keno-ledger': '🎟️ Keno Rounds & Tickets',
  'telegram-bot': '📢 Telegram Bot & Ads'
};

export const AdminPage: React.FC = () => {
  const { isAuthenticated, isSidebarCollapsed, toggleSidebar } = useAdmin();
  const { showToast } = useApp();
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);

  // Full-bleed Enqu tabs manage their own .top bar (with sidebar reopen toggle).
  // Remaining desks gain Enqu headers in Phases 3 & 4 while keeping full desktop nav in Phase 2.
  const isEnquTab = activeTab === 'keno-dashboard' || activeTab === 'keno-ledger';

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

        {/* Desktop Header Bar (Shown on desks that do not yet render a native Enqu .top header) */}
        {!isEnquTab && (
          <header className="admin-viewport-header-light">
            <div className="viewport-header-left-light">
              {isSidebarCollapsed && (
                <button
                  type="button"
                  className="btn-chatgpt-toggle"
                  onClick={toggleSidebar}
                  title="Open sidebar"
                  style={{ marginRight: '6px' }}
                >
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
                    <line x1="9" y1="3" x2="9" y2="21" />
                  </svg>
                </button>
              )}
              <button
                type="button"
                className="admin-mobile-toggle-light"
                onClick={() => setIsMobileSidebarOpen(true)}
                title="Open Navigation"
              >
                <i className="fa-solid fa-bars"></i>
              </button>
              <div className="viewport-page-title-box">
                <h2 className="viewport-page-main-heading">
                  <i className="fa-solid fa-bolt-lightning header-gold-bolt"></i>
                  {activeTab === 'overview' && 'Dashboard & Operations Desk'}
                  {activeTab === 'cashier' && 'Cashier Approvals & Settlement Queue'}
                  {activeTab === 'cashflow' && 'Cash Flow & Revenue Analytics'}
                  {activeTab === 'users' && 'Player Accounts & Wallets Directory'}
                  {activeTab === 'bots' && '200 Bot Player Accounts & Wallets'}
                  {activeTab === 'bot-engine' && 'Room 10 Dynamic Bot Engine (0-50 Control Desk)'}
                  {activeTab === 'cartelas' && '400 Serial Cartela Cards Library'}
                  {activeTab === 'telegram-bot' && 'Telegram Bot & Ads Broadcast Center'}
                </h2>
                <p className="viewport-page-amharic-sub">
                  {activeTab === 'cashier' && 'ተወራራጅ ክፍያዎችን ያጽድቁ እና ገንዘቦችን በቀጥታ ባንክ ይላኩ'}
                  {activeTab === 'overview' && 'የቀጥታ ጨዋታዎችን፣ የኮሚሽን ትርፍን እና የክፍያዎችን ፍሰት ይቆጣጠሩ'}
                  {activeTab === 'cashflow' && 'የቀን ተቀማጭ፣ የክፍያ ወጪ እና የተጣራ የሎሚ ቢንጎ ገቢ ዝርዝር'}
                  {activeTab === 'users' && 'የተመዘገቡ ተጫዋቾች፣ የዋሌት ቀሪ ሂሳብ እና የቦነስ ማበረታቻዎች'}
                  {activeTab === 'bots' && 'እውነተኛ የውሂብ ጎታ ያላቸው 200 የቦቶች ዋሌቶች፣ ራስ-ሰር ተወራራጅነት እና የቀጥታ አሸናፊነት መዝገብ'}
                  {activeTab === 'bot-engine' && 'የክፍል 10 ተለዋዋጭ ቦቶች ቁጥጥር ማዕከል - ከ 0 እስከ 50 ቦቶች በቀጥታ ያስተካክሉ'}
                  {activeTab === 'cartelas' && '400 የቢንጎ ካርቴላ ካርዶች ቤተ-መጽሐፍት'}
                  {activeTab === 'telegram-bot' && 'የቴሌግራም ቦት ማስተዋወቂያ፣ የቻናል ልጥፎች እና የተጠቃሚዎች ማስታወቂያ ማዕከል'}
                </p>
              </div>
            </div>

            <div className="viewport-header-right-light">
              <div className="admin-lang-pill-light">
                <span className="lang-flag-icon">🇪🇹</span>
                <span className="lang-text-amharic">አማ</span>
                <i className="fa-solid fa-chevron-down lang-chevron-down"></i>
              </div>

              <button
                type="button"
                className="admin-bell-btn-light"
                onClick={() => showToast('🔔 Live operations active')}
                title="Notifications"
              >
                <i className="fa-regular fa-bell"></i>
              </button>

              <div className="admin-profile-pill-light">
                <div className="profile-crown-icon">
                  <i className="fa-solid fa-crown gold"></i>
                </div>
                <div className="profile-text-group">
                  <strong className="profile-name">Admin</strong>
                  <span className="profile-role">Super Admin</span>
                </div>
              </div>
            </div>
          </header>
        )}

        {/* Quick Tab Switcher Ribbon (Shown on non-Enqu desks) */}
        {!isEnquTab && (
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            padding: '10px 1.5rem',
            backgroundColor: '#ffffff',
            borderBottom: '1px solid #e2e8f0',
            overflowX: 'auto',
            WebkitOverflowScrolling: 'touch',
            touchAction: 'pan-x pan-y',
            scrollbarWidth: 'none'
          }}>
            <span style={{ fontSize: '0.75rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.5px', whiteSpace: 'nowrap' }}>
              Quick Nav:
            </span>
            {[
              { id: 'overview', label: '📊 Dashboard' },
              { id: 'bot-engine', label: '🎚️ Bot Engine (0-50)', highlight: true },
              { id: 'keno-dashboard', label: '🎱 Keno Control' },
              { id: 'keno-ledger', label: '🎫 Keno Ledger' },
              { id: 'cashier', label: '📥 Cashier Queue' },
              { id: 'cashflow', label: '⚖️ Cash Flow' },
              { id: 'users', label: '👥 Players' },
              { id: 'bots', label: '🤖 200 Bots' },
              { id: 'telegram-bot', label: '📢 Telegram Bot' },
              { id: 'cartelas', label: '🗂️ 400 Cards' }
            ].map(t => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id as AdminTab)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '6px 14px',
                  borderRadius: '20px',
                  border: activeTab === t.id
                    ? '2px solid #10b981'
                    : (t.highlight ? '1px dashed #10b981' : '1px solid #e2e8f0'),
                  backgroundColor: activeTab === t.id
                    ? '#ecfdf5'
                    : (t.highlight ? '#f0fdf4' : '#f8fafc'),
                  color: activeTab === t.id
                    ? '#065f46'
                    : (t.highlight ? '#047857' : '#334155'),
                  fontSize: '0.8125rem',
                  fontWeight: activeTab === t.id || t.highlight ? 700 : 500,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                  transition: 'all 0.15s ease'
                }}
              >
                {t.label}
                {t.highlight && activeTab !== 'bot-engine' && (
                  <span style={{
                    backgroundColor: '#10b981',
                    color: '#ffffff',
                    fontSize: '0.625rem',
                    padding: '1px 5px',
                    borderRadius: '10px',
                    fontWeight: 800
                  }}>HOT</span>
                )}
              </button>
            ))}
          </div>
        )}

        {/* Tab Content Panes */}
        <main className={`admin-tab-content ${isEnquTab ? 'enqu-overview-mode' : ''}`}>
          {activeTab === 'overview' && <DashboardOverview onNavigateTab={setActiveTab} />}
          {activeTab === 'cashier' && <CashierDesk />}
          {activeTab === 'cashflow' && <CashFlowAnalytics />}
          {activeTab === 'users' && <PlayerAccountsDesk />}
          {activeTab === 'bots' && <BotAccountsDesk />}
          {activeTab === 'bot-engine' && <BotEngineControllerDesk />}
          {activeTab === 'keno-dashboard' && (
            <KenoAdminDesk view="dashboard" onNavigateView={setActiveTab} />
          )}
          {activeTab === 'keno-ledger' && (
            <KenoAdminDesk view="ledger" onNavigateView={setActiveTab} />
          )}
          {activeTab === 'cartelas' && <CartelasDesk />}
          {activeTab === 'telegram-bot' && <TelegramBotDesk />}
        </main>
      </div>
    </div>
  );
};
