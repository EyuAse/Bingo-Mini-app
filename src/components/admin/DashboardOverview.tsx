import React, { useMemo } from 'react';
import { useAdmin, TransactionRequest } from '../../context/AdminContext.tsx';
import { useApp } from '../../context/AppContext.tsx';
import { AdminTab } from './AdminSidebar.tsx';

interface DashboardOverviewProps {
  onNavigateTab: (tab: AdminTab) => void;
}

const TRD = (
  <svg width="13" height="9" viewBox="0 0 14 10" style={{ display: 'inline-block', verticalAlign: 'middle', marginRight: '3px' }}>
    <path d="M1 8l4-4 3 3 5-5M9 2h4v4" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const DashboardOverview: React.FC<DashboardOverviewProps> = ({ onNavigateTab }) => {
  const {
    totalHouseProfit,
    todayHouseProfit,
    todayGamesPlayed,
    totalDepositedToday,
    users,
    totalUsersCount,
    userStats,
    transactions,
    pendingTransactionsCount,
    approveAndReleaseTransaction,
    rejectTransaction,
    isSidebarCollapsed,
    toggleSidebar,
    botTelemetry
  } = useAdmin();

  const { showToast } = useApp();

  const activePlayersCount =
    userStats?.activePlayers ?? (users.filter(u => u.status === 'active').length || users.length || 0);
  const platformRevenue = totalHouseProfit || todayHouseProfit || 0;
  const totalCashFloat = userStats?.totalCashFloat ?? 0;
  const vipPlayers = userStats?.vipPlayers ?? 0;
  const pendingCount = pendingTransactionsCount ?? (transactions || []).filter(t => t.status === 'pending').length;

  const formatNumber = (num: number) => Number(num || 0).toLocaleString('en-US');

  const currentDateRange = useMemo(() => {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    const startStr = start.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' });
    const endStr = end.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' });
    return `${startStr} - ${endStr}`;
  }, []);

  // Derive 7-day transaction volume bars safely from live Neon transactions in AdminContext
  const weeklyData = useMemo(() => {
    const days: string[] = [];
    const vals: number[] = [];
    const now = new Date();

    for (let offset = 6; offset >= 0; offset--) {
      const d = new Date(now);
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() - offset);
      const next = new Date(d);
      next.setDate(next.getDate() + 1);

      const label = d.toLocaleDateString('en-US', { weekday: 'short' });
      const daySum = (transactions || []).reduce((acc, tx) => {
        if (tx.status !== 'approved') return acc;
        const ts = Date.parse(tx.createdAt);
        if (Number.isNaN(ts)) {
          return offset === 0 && tx.createdAt === 'Just now' ? acc + (tx.amount || 0) : acc;
        }
        return ts >= d.getTime() && ts < next.getTime() ? acc + (tx.amount || 0) : acc;
      }, 0);

      days.push(label);
      vals.push(Math.round(daySum));
    }

    const maxVal = Math.max(...vals, 100);
    return { days, vals, maxVal, todayDayIndex: 6 };
  }, [transactions]);

  const handleApproveTx = async (tx: TransactionRequest) => {
    await approveAndReleaseTransaction(tx.id);
    showToast(`✓ Verified & credited ${tx.amount} ETB for ${tx.userName || 'Player'}`);
  };

  const handleRejectTx = async (tx: TransactionRequest) => {
    await rejectTransaction(tx.id, 'Rejected from Dashboard Quick Review');
    showToast(`❌ Rejected transaction ${tx.referenceNumber}`);
  };

  return (
    <div className="enqu-dashboard-main">
      {/* 1. Header Bar */}
      <div className="top">
        {isSidebarCollapsed && (
          <button
            type="button"
            className="btn-chatgpt-toggle"
            onClick={toggleSidebar}
            title="Open sidebar"
            style={{ marginRight: '8px' }}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
              <line x1="9" y1="3" x2="9" y2="21" />
            </svg>
          </button>
        )}
        <h1>Dashboard</h1>
        <span className="pillbox">{currentDateRange}</span>
        <span className="av" title="Super Admin" />
      </div>

      {/* 2. Top 4 Stat Cards (.g4) */}
      <div className="grid g4">
        <div className="card d">
          <div className="lab">Platform Revenue</div>
          <div className="val">ETB {formatNumber(platformRevenue)}</div>
          <div className="tr">
            <span className="up">{TRD} {formatNumber(todayGamesPlayed)}</span> rounds today
          </div>
        </div>

        <div className="card">
          <div className="lab">Active Players</div>
          <div className="val">{formatNumber(activePlayersCount)}</div>
          <div className="tr">
            <span className="up">{TRD} {formatNumber(totalUsersCount || users.length)}</span> registered users
          </div>
        </div>

        <div className="card">
          <div className="lab">Player Cash Float</div>
          <div className="val">ETB {formatNumber(totalCashFloat)}</div>
          <div className="tr">
            <span className="up">{TRD} {formatNumber(vipPlayers)}</span> deposited players
          </div>
        </div>

        <div className="card">
          <div className="lab">Pending Cashier Queue</div>
          <div className="val">{formatNumber(pendingCount)}</div>
          <div className="tr">
            <span className="up">{TRD} ETB {formatNumber(totalDepositedToday)}</span> deposited today
          </div>
        </div>
      </div>

      {/* 3. Middle Section (.g2) */}
      <div className="grid g2">
        {/* 7-Day Approved Volume Bar Chart */}
        <div className="card">
          <h3>
            Approved Volume
            <span className="r lab">ETB (Last 7 Days)</span>
          </h3>

          <div className="bars">
            {[100, 75, 50, 25, 0].map((p, i) => (
              <span key={p} className="yl" style={{ top: `${i * 38}px` }}>
                {formatNumber(Math.round((weeklyData.maxVal * p) / 100))}
              </span>
            ))}

            {weeklyData.vals.map((v, i) => {
              const isHighlight = i === weeklyData.todayDayIndex;
              const barHeight = Math.max(8, Math.round((v / weeklyData.maxVal) * 145));

              return (
                <div key={`${weeklyData.days[i]}-${i}`} className={`bar ${isHighlight ? 'h' : ''}`}>
                  <i style={{ height: `${barHeight}px` }} title={`${weeklyData.days[i]}: ETB ${formatNumber(v)}`} />
                  {weeklyData.days[i]}
                </div>
              );
            })}
          </div>
        </div>

        {/* Game Allocation Donut (Lomi Bingo 80/20 Math) */}
        <div className="card">
          <h3>Game Allocation</h3>

          <div className="donut" style={{ background: 'conic-gradient(var(--dark) 0 80%, var(--grey) 80% 100%)' }}>
            <b>100%</b>
          </div>

          <div className="lg">
            <span style={{ '--c': 'var(--dark)' } as React.CSSProperties}>Prize Pool (Derash)</span>
            80%
          </div>

          <div className="lg">
            <span style={{ '--c': 'var(--grey)' } as React.CSSProperties}>House Commission</span>
            20%
          </div>

          <div className="tr" style={{ marginTop: '14px' }}>
            Formula: 80% to round winner, 20% platform cut
          </div>
        </div>
      </div>

      {/* 4. Quick Operational Shortcuts */}
      <div
        className="grid"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
          gap: '14px',
          marginBottom: '14px'
        }}
      >
        <div className="card" style={{ cursor: 'pointer' }} onClick={() => onNavigateTab('cashier')}>
          <div className="lab">Cashier Queue</div>
          <div className="tr" style={{ marginTop: '6px' }}>
            <strong style={{ color: 'var(--ink)' }}>{pendingCount} pending</strong> Telebirr / CBE requests →
          </div>
        </div>
        <div className="card" style={{ cursor: 'pointer' }} onClick={() => onNavigateTab('users')}>
          <div className="lab">Player Accounts</div>
          <div className="tr" style={{ marginTop: '6px' }}>
            <strong style={{ color: 'var(--ink)' }}>{formatNumber(totalUsersCount || users.length)}</strong> wallets &amp; search →
          </div>
        </div>
        <div className="card" style={{ cursor: 'pointer' }} onClick={() => onNavigateTab('bot-engine')}>
          <div className="lab">Room 10 Bot Engine</div>
          <div className="tr" style={{ marginTop: '6px' }}>
            <strong style={{ color: 'var(--ink)' }}>{botTelemetry?.activeBotCount ?? 0} active bots</strong> (0–50) →
          </div>
        </div>
        <div className="card" style={{ cursor: 'pointer' }} onClick={() => onNavigateTab('keno-dashboard')}>
          <div className="lab">🎱 Fast Keno 80-Ball</div>
          <div className="tr" style={{ marginTop: '6px' }}>
            <strong style={{ color: 'var(--ink)' }}>Rollout &amp; Ledger</strong> controls →
          </div>
        </div>
        <div className="card" style={{ cursor: 'pointer' }} onClick={() => onNavigateTab('aviator-dashboard')}>
          <div className="lab">✈️ Aviator Crash</div>
          <div className="tr" style={{ marginTop: '6px' }}>
            <strong style={{ color: 'var(--ink)' }}>Rollout &amp; Exposure</strong> controls →
          </div>
        </div>
        <div className="card" style={{ cursor: 'pointer' }} onClick={() => onNavigateTab('all-games-history')}>
          <div className="lab">🎮 All Games History</div>
          <div className="tr" style={{ marginTop: '6px' }}>
            <strong style={{ color: 'var(--ink)' }}>Bingo · Keno · Aviator</strong> GGR →
          </div>
        </div>
      </div>

      {/* 5. Recent Transactions Table (.g1) */}
      <div className="grid g1">
        <div className="card">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
            <h3 style={{ margin: 0 }}>Recent Transactions</h3>
            <button
              type="button"
              className="p"
              onClick={() => onNavigateTab('cashier')}
              title="Open Cashier Queue"
              style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
            >
              <span>Cashier Queue ({transactions.length}) →</span>
            </button>
          </div>

          <div className="wrap">
            <table>
              <thead>
                <tr>
                  <th>Reference</th>
                  <th>Player</th>
                  <th>Type</th>
                  <th>Method</th>
                  <th>Amount</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {transactions.length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ textAlign: 'center', color: 'var(--mute)', padding: '24px 0' }}>
                      No recent transactions recorded in database.
                    </td>
                  </tr>
                ) : (
                  transactions.slice(0, 7).map((tx) => {
                    const isPending = tx.status === 'pending';
                    const isApproved = tx.status === 'approved';
                    const isRejected = tx.status === 'rejected';

                    return (
                      <tr key={tx.id}>
                        <td>{tx.referenceNumber || `#${tx.id.slice(-7)}`}</td>
                        <td>{tx.userName || tx.userId || 'Player'}</td>
                        <td>{tx.type === 'deposit' ? 'Deposit' : 'Withdrawal'}</td>
                        <td>{tx.method || 'Telebirr'}</td>
                        <td>ETB {formatNumber(tx.amount)}</td>
                        <td>
                          <span className={`b ${isPending ? 'o' : isRejected ? 'w' : ''}`}>
                            {isApproved ? 'Paid' : isPending ? 'Pending' : 'Rejected'}
                          </span>
                        </td>
                        <td>
                          {isPending ? (
                            <div style={{ display: 'flex', gap: '6px' }}>
                              <button
                                type="button"
                                className="k"
                                onClick={() => handleApproveTx(tx)}
                                title="Verify and credit"
                              >
                                Verify &amp; credit
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRejectTx(tx)}
                                title="Reject"
                              >
                                Reject
                              </button>
                            </div>
                          ) : (
                            <span style={{ color: 'var(--mute)', fontSize: '12px' }}>Completed</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
