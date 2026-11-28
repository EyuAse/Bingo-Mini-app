import React, { useState, useEffect, useCallback } from 'react';
import { useAdmin } from '../../context/AdminContext.tsx';
import { useApp } from '../../context/AppContext.tsx';
import { apiClient } from '../../services/apiClient.ts';
import '../../styles/keno-admin.css';

interface AviatorAdminDeskProps {
  view: 'dashboard' | 'ledger';
  onNavigateView?: (tab: 'aviator-dashboard' | 'aviator-ledger') => void;
}

type PeriodType = 'today' | 'yesterday' | 'week' | 'month' | 'all';
type FlagStatus = 'disabled' | 'canary' | 'enabled' | 'maintenance';

const fmtETB = (n: number) =>
  Number(n || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });

const fmtInt = (n: number) => Number(n || 0).toLocaleString('en-US');

const fmtTime = (iso?: string) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  });
};

export const AviatorAdminDesk: React.FC<AviatorAdminDeskProps> = ({ view, onNavigateView }) => {
  const { isSidebarCollapsed, toggleSidebar } = useAdmin();
  const { showToast } = useApp();

  const [period, setPeriod] = useState<PeriodType>('today');
  const [isLoadingOverview, setIsLoadingOverview] = useState(true);
  const [isTogglingPause, setIsTogglingPause] = useState(false);
  const [isSavingFlag, setIsSavingFlag] = useState(false);
  const [snapshot, setSnapshot] = useState<any>(null);
  const [kpis, setKpis] = useState<any>(null);
  const [recentRounds, setRecentRounds] = useState<any[]>([]);

  // Feature Flag & Exposure Limits State
  const [flagStatus, setFlagStatus] = useState<FlagStatus>('enabled');
  const [rolloutPercent, setRolloutPercent] = useState<number>(100);
  const [allowedIdsInput, setAllowedIdsInput] = useState<string>('');
  const [minBet, setMinBet] = useState<number>(1);
  const [maxBet, setMaxBet] = useState<number>(10000);
  const [maxPayoutCap, setMaxPayoutCap] = useState<number>(100000);

  // Ledger State
  const [ledgerTab, setLedgerTab] = useState<'bets' | 'rounds'>('bets');
  const [searchQuery, setSearchQuery] = useState('');
  const [betStatusFilter, setBetStatusFilter] = useState<'all' | 'cashed_out' | 'lost' | 'active'>('all');
  const [betFundingFilter, setBetFundingFilter] = useState<'all' | 'cash' | 'bonus'>('all');
  const [roundsPage, setRoundsPage] = useState(1);
  const [roundsTotalPages, setRoundsTotalPages] = useState(1);
  const [roundsList, setRoundsList] = useState<any[]>([]);
  const [betsPage, setBetsPage] = useState(1);
  const [betsTotalPages, setBetsTotalPages] = useState(1);
  const [betsList, setBetsList] = useState<any[]>([]);
  const [isLoadingLedger, setIsLoadingLedger] = useState(false);

  const loadOverview = useCallback(async (selectedPeriod: PeriodType, syncFlagInputs = false) => {
    try {
      const res = await apiClient.admin.getAviatorOverview(selectedPeriod);
      if (res.success) {
        setSnapshot(res.snapshot);
        setKpis(res.kpis);
        setRecentRounds(res.recentRounds || []);
        if (syncFlagInputs && res.featureFlag) {
          setFlagStatus(res.featureFlag.status || 'enabled');
          setRolloutPercent(res.featureFlag.rolloutPercent ?? 100);
          setAllowedIdsInput((res.featureFlag.allowedUserIds || []).join(', '));
          setMinBet(res.featureFlag.minBet ?? 1);
          setMaxBet(res.featureFlag.maxBet ?? 10000);
          setMaxPayoutCap(res.featureFlag.maxPayoutPerTicket ?? 100000);
        }
      }
    } catch (err: any) {
      showToast(err.message || 'Failed to load Aviator overview');
    } finally {
      setIsLoadingOverview(false);
    }
  }, [showToast]);

  const loadLedger = useCallback(async () => {
    setIsLoadingLedger(true);
    try {
      if (ledgerTab === 'rounds') {
        const res = await apiClient.admin.getAviatorRounds({
          page: roundsPage,
          limit: 20,
          search: searchQuery
        });
        if (res.success) {
          setRoundsList(res.rounds || []);
          setRoundsTotalPages(res.pagination?.totalPages || 1);
        }
      } else {
        const res = await apiClient.admin.getAviatorBets({
          page: betsPage,
          limit: 25,
          status: betStatusFilter,
          funding: betFundingFilter,
          search: searchQuery
        });
        if (res.success) {
          setBetsList(res.bets || []);
          setBetsTotalPages(res.pagination?.totalPages || 1);
        }
      }
    } catch (err: any) {
      showToast(err.message || 'Failed to load Aviator ledger');
    } finally {
      setIsLoadingLedger(false);
    }
  }, [ledgerTab, roundsPage, betsPage, betStatusFilter, betFundingFilter, searchQuery, showToast]);

  useEffect(() => {
    loadOverview(period, true);
    const interval = setInterval(() => {
      loadOverview(period, false);
    }, 5000);
    return () => clearInterval(interval);
  }, [period, loadOverview]);

  useEffect(() => {
    if (view === 'ledger') {
      loadLedger();
    }
  }, [view, loadLedger]);

  const handleTogglePause = async () => {
    setIsTogglingPause(true);
    try {
      const nextPaused = !snapshot?.isPaused;
      const res = await apiClient.admin.toggleAviatorPause(nextPaused);
      if (res.success) {
        setSnapshot((s: any) => ({ ...(s || {}), isPaused: res.isPaused }));
        showToast(res.isPaused ? '⏸️ Aviator paused between rounds' : '▶️ Aviator resumed');
      }
    } catch (err: any) {
      showToast(err.message || 'Failed to toggle pause');
    } finally {
      setIsTogglingPause(false);
    }
  };

  const handleSaveFlag = async () => {
    setIsSavingFlag(true);
    try {
      const allowedList = allowedIdsInput
        .split(/[\s,]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await apiClient.admin.updateAviatorFeatureFlag({
        status: flagStatus,
        rolloutPercent,
        allowedUserIds: allowedList,
        minBet,
        maxBet,
        maxPayoutPerTicket: maxPayoutCap
      });
      if (res.success) {
        showToast('✅ Aviator limits & rollout settings saved');
      }
    } catch (err: any) {
      showToast(err.message || 'Failed to save Aviator settings');
    } finally {
      setIsSavingFlag(false);
    }
  };

  const ggrPositive = (kpis?.netProfitLoss ?? 0) >= 0;

  return (
    <div className="enqu-desk keno-admin-desk">
      {/* Top Toolbar */}
      <div className="keno-admin-header">
        <div className="keno-admin-title-row">
          <button
            type="button"
            className="enqu-hamburger-btn mobile-only"
            onClick={toggleSidebar}
            title={isSidebarCollapsed ? 'Expand menu' : 'Collapse menu'}
          >
            ☰
          </button>
          <div>
            <h2 className="keno-admin-h2">
              {view === 'dashboard' ? '✈️ Aviator Backoffice · Live Monitor & GGR' : '🚀 Aviator Audit Ledger · Rounds & Bets'}
            </h2>
            <p className="keno-admin-sub">
              Server-authoritative crash telemetry, GGR/RTP compliance, exposure limits, and Provably Fair round verification.
            </p>
          </div>
        </div>

        <div className="keno-admin-actions">
          {view === 'dashboard' && (
            <div className="keno-period-pills">
              {([
                ['today', 'Today'],
                ['yesterday', 'Yesterday'],
                ['week', '7D'],
                ['month', '30D'],
                ['all', 'All']
              ] as const).map(([pKey, label]) => (
                <button
                  key={pKey}
                  type="button"
                  className={`keno-pill-btn${period === pKey ? ' active' : ''}`}
                  onClick={() => setPeriod(pKey)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          {onNavigateView && (
            <button
              type="button"
              className="keno-btn-outline"
              onClick={() => onNavigateView(view === 'dashboard' ? 'aviator-ledger' : 'aviator-dashboard')}
            >
              {view === 'dashboard' ? '🚀 Open Rounds & Bets Ledger' : '✈️ Back to Aviator Dashboard'}
            </button>
          )}
        </div>
      </div>

      {view === 'dashboard' && (
        <>
          {/* 1. Live Engine & Exposure Monitor */}
          <div className="keno-live-banner">
            <div className="keno-live-left">
              <div className="keno-live-badge">
                <span className={`keno-dot ${snapshot?.isPaused ? 'paused' : 'live'}`} />
                {snapshot?.isPaused ? 'PAUSED BETWEEN ROUNDS' : `LIVE · ${String(snapshot?.phase || 'waiting').toUpperCase()}`}
              </div>
              <div className="keno-live-meta">
                <span>Round <strong>#{snapshot?.roundNumber ?? '—'}</strong></span>
                <span>Mult: <strong>{Number(snapshot?.currentMultiplier ?? 1).toFixed(2)}x</strong></span>
                <span>Online: <strong>{snapshot?.onlinePlayers ?? 0}</strong></span>
                <span>Active Bets: <strong>{snapshot?.activeBetsCount ?? 0}</strong> ({fmtETB(snapshot?.totalActiveStakedETB ?? 0)} ETB)</span>
                <span>Live Exposure: <strong style={{ color: '#f59e0b' }}>{fmtETB(snapshot?.liveExposureETB ?? 0)} ETB</strong></span>
                <span>Target RTP: <strong>{snapshot?.theoreticalRtpPercent ?? 96.5}%</strong></span>
              </div>
            </div>

            <button
              type="button"
              className={`keno-pause-btn${snapshot?.isPaused ? ' resume' : ''}`}
              disabled={isTogglingPause}
              onClick={handleTogglePause}
            >
              {isTogglingPause ? 'Updating...' : snapshot?.isPaused ? '▶ Resume Rounds' : '⏸ Pause Engine'}
            </button>
          </div>

          {/* 2. Industry Financial KPIs */}
          {isLoadingOverview && !kpis ? (
            <div className="keno-loading">Loading Aviator financial telemetry...</div>
          ) : (
            <div className="keno-kpi-grid">
              <div className="keno-kpi-card">
                <div className="keno-kpi-label">Net GGR / House Profit</div>
                <div className={`keno-kpi-val ${ggrPositive ? 'pos' : 'neg'}`}>
                  {ggrPositive ? '+' : ''}{fmtETB(kpis?.netProfitLoss ?? 0)} ETB
                </div>
                <div className="keno-kpi-sub">House Hold Margin: {kpis?.holdPercent ?? 0}%</div>
              </div>

              <div className="keno-kpi-card">
                <div className="keno-kpi-label">Actual RTP vs Theoretical</div>
                <div className="keno-kpi-val">
                  {kpis?.actualRtpPercent ?? 0}% <small style={{ fontSize: 13, color: '#64748b' }}>/ 96.5%</small>
                </div>
                <div className="keno-kpi-sub">Cashout Rate: {kpis?.cashoutRatePercent ?? 0}% ({fmtInt(kpis?.cashedOutCount ?? 0)} won)</div>
              </div>

              <div className="keno-kpi-card">
                <div className="keno-kpi-label">Total Turnover (Handle)</div>
                <div className="keno-kpi-val">{fmtETB(kpis?.totalTurnover ?? 0)} ETB</div>
                <div className="keno-kpi-sub">
                  Cash: {fmtETB(kpis?.cashTurnover ?? 0)} · Bonus: {fmtETB(kpis?.bonusTurnover ?? 0)}
                </div>
              </div>

              <div className="keno-kpi-card">
                <div className="keno-kpi-label">Total Player Payouts</div>
                <div className="keno-kpi-val">{fmtETB(kpis?.totalPayouts ?? 0)} ETB</div>
                <div className="keno-kpi-sub">
                  Unique Players: {fmtInt(kpis?.uniquePlayersCount ?? 0)} · Bets: {fmtInt(kpis?.betsCount ?? 0)}
                </div>
              </div>

              <div className="keno-kpi-card">
                <div className="keno-kpi-label">Peak Win &amp; Multiplier</div>
                <div className="keno-kpi-val">{fmtETB(kpis?.maxSingleWin ?? 0)} ETB</div>
                <div className="keno-kpi-sub">
                  Max Cashout: {kpis?.maxCashoutMult ?? 0}x · Max Crash: {kpis?.maxCrashPoint ?? 0}x
                </div>
              </div>

              <div className="keno-kpi-card">
                <div className="keno-kpi-label">Round Averages</div>
                <div className="keno-kpi-val">{fmtInt(kpis?.roundsSettled ?? 0)} Rounds</div>
                <div className="keno-kpi-sub">
                  Avg Crash: {kpis?.avgCrashPoint ?? 0}x · Avg Cashout: {kpis?.avgCashoutMult ?? 0}x
                </div>
              </div>
            </div>
          )}

          {/* 3. Feature Flag, Rollout & Exposure Limits */}
          <div className="keno-card">
            <div className="keno-card-hd">
              <h3>🛡️ Rollout Switch, Bet Limits &amp; Max Exposure Guard</h3>
              <button
                type="button"
                className="keno-btn-primary"
                disabled={isSavingFlag}
                onClick={handleSaveFlag}
              >
                {isSavingFlag ? 'Saving...' : 'Save Settings'}
              </button>
            </div>
            <div className="keno-flag-grid">
              <label className="keno-field">
                <span>Visibility / Status</span>
                <select value={flagStatus} onChange={(e) => setFlagStatus(e.target.value as FlagStatus)}>
                  <option value="enabled">Enabled (Live)</option>
                  <option value="canary">Canary (Allowlist Only)</option>
                  <option value="maintenance">Maintenance</option>
                  <option value="disabled">Disabled (Hidden)</option>
                </select>
              </label>

              <label className="keno-field">
                <span>Rollout %</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={rolloutPercent}
                  onChange={(e) => setRolloutPercent(Number(e.target.value))}
                />
              </label>

              <label className="keno-field">
                <span>Min Bet (ETB)</span>
                <input
                  type="number"
                  min={1}
                  value={minBet}
                  onChange={(e) => setMinBet(Number(e.target.value))}
                />
              </label>

              <label className="keno-field">
                <span>Max Bet (ETB)</span>
                <input
                  type="number"
                  min={1}
                  value={maxBet}
                  onChange={(e) => setMaxBet(Number(e.target.value))}
                />
              </label>

              <label className="keno-field">
                <span>Max Payout Cap / Bet (ETB)</span>
                <input
                  type="number"
                  min={100}
                  value={maxPayoutCap}
                  onChange={(e) => setMaxPayoutCap(Number(e.target.value))}
                />
              </label>

              <label className="keno-field" style={{ gridColumn: '1 / -1' }}>
                <span>Canary Allowlist (User IDs / Telegram IDs comma-separated)</span>
                <input
                  value={allowedIdsInput}
                  placeholder="e.g. 123456789, uuid..."
                  onChange={(e) => setAllowedIdsInput(e.target.value)}
                />
              </label>
            </div>
          </div>

          {/* 4. Recent Settled Rounds Table */}
          <div className="keno-card">
            <div className="keno-card-hd">
              <h3>📜 Recent Settled Aviator Rounds ({recentRounds.length})</h3>
            </div>
            <div className="keno-table-wrap">
              <table className="keno-table">
                <thead>
                  <tr>
                    <th>Round #</th>
                    <th>Crash Point</th>
                    <th>Bets</th>
                    <th>Players</th>
                    <th>Wagered (ETB)</th>
                    <th>Payout (ETB)</th>
                    <th>Net GGR</th>
                    <th>Settled</th>
                  </tr>
                </thead>
                <tbody>
                  {recentRounds.length === 0 ? (
                    <tr>
                      <td colSpan={8} style={{ textAlign: 'center', color: '#64748b', padding: 20 }}>
                        No rounds settled in this period yet.
                      </td>
                    </tr>
                  ) : (
                    recentRounds.map((r) => (
                      <tr key={r.roundNumber}>
                        <td><strong>#{r.roundNumber}</strong></td>
                        <td><span className="keno-badge info">{Number(r.crashPoint).toFixed(2)}x</span></td>
                        <td>{r.betsCount}</td>
                        <td>{r.uniquePlayers}</td>
                        <td>{fmtETB(r.totalWagered)}</td>
                        <td>{fmtETB(r.totalPayout)}</td>
                        <td style={{ color: r.profitLoss >= 0 ? '#16a34a' : '#dc2626', fontWeight: 700 }}>
                          {r.profitLoss >= 0 ? '+' : ''}{fmtETB(r.profitLoss)}
                        </td>
                        <td>{fmtTime(r.crashedAt)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {view === 'ledger' && (
        <div className="keno-card">
          <div className="keno-ledger-bar">
            <div className="keno-period-pills">
              <button
                type="button"
                className={`keno-pill-btn${ledgerTab === 'bets' ? ' active' : ''}`}
                onClick={() => setLedgerTab('bets')}
              >
                🎟️ Individual Bet Logs
              </button>
              <button
                type="button"
                className={`keno-pill-btn${ledgerTab === 'rounds' ? ' active' : ''}`}
                onClick={() => setLedgerTab('rounds')}
              >
                🛡️ Rounds &amp; Provably Fair Audit
              </button>
            </div>

            <div className="keno-ledger-filters">
              <input
                className="keno-search-inp"
                placeholder={ledgerTab === 'rounds' ? 'Search Round # or Seed Hash...' : 'Search Round #, Phone, TG ID...'}
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setRoundsPage(1);
                  setBetsPage(1);
                }}
              />
              {ledgerTab === 'bets' && (
                <>
                  <select
                    value={betStatusFilter}
                    onChange={(e) => {
                      setBetStatusFilter(e.target.value as any);
                      setBetsPage(1);
                    }}
                  >
                    <option value="all">All Status</option>
                    <option value="cashed_out">Cashed Out</option>
                    <option value="lost">Lost</option>
                    <option value="active">Active</option>
                  </select>
                  <select
                    value={betFundingFilter}
                    onChange={(e) => {
                      setBetFundingFilter(e.target.value as any);
                      setBetsPage(1);
                    }}
                  >
                    <option value="all">Cash + Bonus</option>
                    <option value="cash">Cash Only</option>
                    <option value="bonus">Bonus Only</option>
                  </select>
                </>
              )}
            </div>
          </div>

          {isLoadingLedger ? (
            <div className="keno-loading">Loading Aviator ledger...</div>
          ) : ledgerTab === 'bets' ? (
            <>
              <div className="keno-table-wrap">
                <table className="keno-table">
                  <thead>
                    <tr>
                      <th>Round #</th>
                      <th>Player</th>
                      <th>Slot</th>
                      <th>Bet (ETB)</th>
                      <th>Auto X</th>
                      <th>Cashout X</th>
                      <th>Crash X</th>
                      <th>Payout (ETB)</th>
                      <th>Source</th>
                      <th>Status</th>
                      <th>Time</th>
                    </tr>
                  </thead>
                  <tbody>
                    {betsList.length === 0 ? (
                      <tr>
                        <td colSpan={11} style={{ textAlign: 'center', color: '#64748b', padding: 20 }}>
                          No Aviator bets found.
                        </td>
                      </tr>
                    ) : (
                      betsList.map((b) => (
                        <tr key={b.id}>
                          <td><strong>#{b.roundNumber}</strong></td>
                          <td>{b.playerPhone || b.playerTelegramId || b.userId.slice(0, 8)}</td>
                          <td>#{b.slotIndex + 1}</td>
                          <td>{fmtETB(b.betAmount)}</td>
                          <td>{b.autoCashout ? `${b.autoCashout.toFixed(2)}x` : '—'}</td>
                          <td>{b.cashoutMultiplier ? <strong>{b.cashoutMultiplier.toFixed(2)}x</strong> : '—'}</td>
                          <td>{b.crashPoint ? `${b.crashPoint.toFixed(2)}x` : '—'}</td>
                          <td style={{ fontWeight: 700, color: b.payoutAmount > 0 ? '#16a34a' : '#64748b' }}>
                            {fmtETB(b.payoutAmount)}
                          </td>
                          <td>{b.isBonus ? '🎁 Bonus' : '💵 Cash'}</td>
                          <td>
                            <span className={`keno-badge ${b.status === 'cashed_out' ? 'won' : b.status === 'lost' ? 'lost' : 'info'}`}>
                              {b.status}
                            </span>
                          </td>
                          <td>{fmtTime(b.createdAt)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              <div className="keno-pagination">
                <button type="button" disabled={betsPage <= 1} onClick={() => setBetsPage((p) => p - 1)}>
                  Prev
                </button>
                <span>Page {betsPage} / {betsTotalPages}</span>
                <button type="button" disabled={betsPage >= betsTotalPages} onClick={() => setBetsPage((p) => p + 1)}>
                  Next
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="keno-table-wrap">
                <table className="keno-table">
                  <thead>
                    <tr>
                      <th>Round #</th>
                      <th>Crash X</th>
                      <th>Bets</th>
                      <th>Wagered</th>
                      <th>Payout</th>
                      <th>Net GGR</th>
                      <th>Server Seed SHA256</th>
                      <th>Revealed Seed</th>
                      <th>Time</th>
                    </tr>
                  </thead>
                  <tbody>
                    {roundsList.length === 0 ? (
                      <tr>
                        <td colSpan={9} style={{ textAlign: 'center', color: '#64748b', padding: 20 }}>
                          No rounds found.
                        </td>
                      </tr>
                    ) : (
                      roundsList.map((r) => (
                        <tr key={r.id}>
                          <td><strong>#{r.roundNumber}</strong></td>
                          <td><span className="keno-badge info">{Number(r.crashPoint).toFixed(2)}x</span></td>
                          <td>{r.betsCount}</td>
                          <td>{fmtETB(r.totalWagered)}</td>
                          <td>{fmtETB(r.totalPayout)}</td>
                          <td style={{ color: r.profitLoss >= 0 ? '#16a34a' : '#dc2626', fontWeight: 700 }}>
                            {r.profitLoss >= 0 ? '+' : ''}{fmtETB(r.profitLoss)}
                          </td>
                          <td style={{ fontFamily: 'monospace', fontSize: 11 }}>{String(r.serverSeedHash || '').slice(0, 14)}...</td>
                          <td style={{ fontFamily: 'monospace', fontSize: 11 }}>{r.serverSeed ? `${r.serverSeed.slice(0, 14)}...` : 'Active'}</td>
                          <td>{fmtTime(r.crashedAt || r.startedAt)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              <div className="keno-pagination">
                <button type="button" disabled={roundsPage <= 1} onClick={() => setRoundsPage((p) => p - 1)}>
                  Prev
                </button>
                <span>Page {roundsPage} / {roundsTotalPages}</span>
                <button type="button" disabled={roundsPage >= roundsTotalPages} onClick={() => setRoundsPage((p) => p + 1)}>
                  Next
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
