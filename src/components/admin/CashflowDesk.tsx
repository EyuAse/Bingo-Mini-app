import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import { apiClient } from '../../services/apiClient.ts';
import { EnquDeskHeader } from './EnquDeskHeader.tsx';

type PeriodType = 'today' | 'yesterday' | 'week' | 'month' | 'all' | 'custom';
type FlowFilterType = 'all' | 'inflow' | 'outflow';

const formatETB = (n: number) =>
  Number(n || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });

const formatInt = (n: number) => Number(n || 0).toLocaleString('en-US');

const formatYAxisVal = (n: number) => {
  const val = Math.round(n || 0);
  if (val >= 1000000) return `${(val / 1000000).toFixed(1).replace(/\.0$/, '')}M`;
  if (val >= 10000) return `${Math.round(val / 1000)}k`;
  if (val >= 1000) return `${(val / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return val.toLocaleString('en-US');
};

export const CashflowDesk: React.FC = () => {
  const { showToast } = useApp();

  const [period, setPeriod] = useState<PeriodType>('today');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [activeTab, setActiveTab] = useState<'stream' | 'gaming' | 'treasury'>('stream');

  const [isLoadingKPIs, setIsLoadingKPIs] = useState(true);
  const [isLoadingTrend, setIsLoadingTrend] = useState(true);
  const [isLoadingStream, setIsLoadingStream] = useState(true);
  const [isLoadingGaming, setIsLoadingGaming] = useState(false);
  const [isLoadingTreasury, setIsLoadingTreasury] = useState(false);
  const [showReportModal, setShowReportModal] = useState(false);
  const [hoveredDayIdx, setHoveredDayIdx] = useState<number | null>(null);

  const [flowFilter, setFlowFilter] = useState<FlowFilterType>('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);

  const [kpis, setKpis] = useState<any>(null);
  const [trendBuckets, setTrendBuckets] = useState<
    Array<{ date: string; label: string; inflow: number; outflow: number; net: number; ggr: number; pot: number }>
  >([]);
  const [transactions, setTransactions] = useState<any[]>([]);
  const [gamingRooms, setGamingRooms] = useState<any[]>([]);
  const [balanceSheet, setBalanceSheet] = useState<any>(null);

  const fetchKPIs = useCallback(async () => {
    try {
      setIsLoadingKPIs(true);
      const res = await apiClient.admin.getCashflowKPIs({
        period,
        from: period === 'custom' ? customFrom : undefined,
        to: period === 'custom' ? customTo : undefined
      });
      if (res && res.success && res.kpis) setKpis(res.kpis);
    } catch (err) {
      console.warn('Failed to load cashflow KPIs:', err);
    } finally {
      setIsLoadingKPIs(false);
    }
  }, [period, customFrom, customTo]);

  const fetchTrend = useCallback(async () => {
    try {
      setIsLoadingTrend(true);
      const res = await apiClient.admin.getCashflowTrend({
        period,
        from: period === 'custom' ? customFrom : undefined,
        to: period === 'custom' ? customTo : undefined
      });
      if (res && res.success && res.buckets) setTrendBuckets(res.buckets);
    } catch (err) {
      console.warn('Failed to load cashflow trend:', err);
    } finally {
      setIsLoadingTrend(false);
    }
  }, [period, customFrom, customTo]);

  const fetchStream = useCallback(async () => {
    try {
      setIsLoadingStream(true);
      const res = await apiClient.admin.getCashflowStream({
        period,
        from: period === 'custom' ? customFrom : undefined,
        to: period === 'custom' ? customTo : undefined,
        flow: flowFilter,
        category: categoryFilter,
        search: searchQuery,
        page: currentPage,
        limit: 20
      });
      if (res && res.success) {
        setTransactions(res.transactions || []);
        setTotalCount(res.pagination?.total || 0);
        setTotalPages(res.pagination?.totalPages || 1);
      }
    } catch (err) {
      console.warn('Failed to load cashflow stream:', err);
    } finally {
      setIsLoadingStream(false);
    }
  }, [period, customFrom, customTo, flowFilter, categoryFilter, searchQuery, currentPage]);

  const fetchGaming = useCallback(async () => {
    try {
      setIsLoadingGaming(true);
      const res = await apiClient.admin.getCashflowGamingBreakdown({
        period,
        from: period === 'custom' ? customFrom : undefined,
        to: period === 'custom' ? customTo : undefined
      });
      if (res && res.success && res.rooms) setGamingRooms(res.rooms);
    } catch (err) {
      console.warn('Failed to load gaming breakdown:', err);
    } finally {
      setIsLoadingGaming(false);
    }
  }, [period, customFrom, customTo]);

  const fetchTreasury = useCallback(async () => {
    try {
      setIsLoadingTreasury(true);
      const res = await apiClient.admin.getCashflowTreasuryBalance();
      if (res && res.success && res.balanceSheet) setBalanceSheet(res.balanceSheet);
    } catch (err) {
      console.warn('Failed to load treasury balance sheet:', err);
    } finally {
      setIsLoadingTreasury(false);
    }
  }, []);

  useEffect(() => {
    fetchKPIs();
    fetchTrend();
    setCurrentPage(1);
  }, [fetchKPIs, fetchTrend]);

  useEffect(() => {
    fetchStream();
  }, [fetchStream]);

  useEffect(() => {
    if (activeTab === 'gaming') fetchGaming();
    if (activeTab === 'treasury') fetchTreasury();
  }, [activeTab, fetchGaming, fetchTreasury]);

  const handleExportCSV = () => {
    try {
      const headers = ['Date', 'Reference', 'Flow', 'Category', 'Rail', 'Player', 'Contact', 'Amount (ETB)', 'Status'];
      const rows = transactions.map(tx => [
        `"${tx.dateFormatted || tx.createdAt}"`,
        `"${tx.refCode}"`,
        `"${tx.flow}"`,
        `"${tx.category}"`,
        `"${tx.method}"`,
        `"${String(tx.name || '').replace(/"/g, '""')}"`,
        `"${String(tx.contact || '').replace(/"/g, '""')}"`,
        `"${tx.amount}"`,
        `"${tx.status}"`
      ]);
      const csv = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.setAttribute('download', `lomi-cashflow-${period}-${new Date().toISOString().slice(0, 10)}.csv`);
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setShowReportModal(false);
      showToast(`📄 Exported ${transactions.length} cashflow rows as CSV`);
    } catch (err: any) {
      showToast(`❌ Export failed: ${err.message || 'Unsupported browser'}`);
    }
  };

  const displayTrendBuckets = useMemo(() => {
    if (trendBuckets.length >= 7) return trendBuckets;
    const now = new Date();
    const days: typeof trendBuckets = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(d.getDate() - i);
      const dateStr = d.toISOString().slice(0, 10);
      const existing = trendBuckets.find(b => String(b.date).slice(0, 10) === dateStr);
      if (existing) {
        days.push(existing);
      } else {
        days.push({
          date: dateStr,
          label: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
          inflow: 0,
          outflow: 0,
          net: 0,
          ggr: 0,
          pot: 0
        });
      }
    }
    return days;
  }, [trendBuckets]);

  const chartMaxVal = useMemo(
    () => Math.max(...displayTrendBuckets.map(b => Math.max(b.inflow, b.outflow)), 100),
    [displayTrendBuckets]
  );

  const rewardAlerts = kpis?.rewardAlerts || {};

  return (
    <div className="enqu-cashflow-desk">
      <style>{`
        .enqu-cashflow-desk {
          width: 100%;
          box-sizing: border-box;
          padding: 20px 26px 40px;
          background: var(--panel, #e8e6e9);
          min-height: 100vh;
          font-family: 'Urbanist', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          color: #1b1b1b;
        }
        .enqu-cashflow-desk * { box-sizing: border-box; }
        .enqu-cf-container { max-width: 1400px; margin: 0 auto; width: 100%; }
        .enqu-cf-header {
          display: flex; justify-content: space-between; align-items: center;
          flex-wrap: wrap; gap: 14px; margin-bottom: 18px;
        }
        .enqu-cf-title h1 {
          font-size: 25px; font-weight: 800; letter-spacing: -0.4px; margin: 0 0 4px 0;
          color: #1a1a1a; display: flex; align-items: center; gap: 10px;
        }
        .enqu-cf-title p { margin: 0; font-size: 13px; color: #6a6a6a; font-weight: 500; }
        .enqu-cf-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
        .enqu-cf-btn {
          display: inline-flex; align-items: center; gap: 8px; padding: 9px 18px;
          border-radius: 14px; font-size: 13.5px; font-weight: 700; cursor: pointer;
          transition: all 0.15s ease; border: 0;
        }
        .enqu-cf-btn.primary { background: #10b981; color: #ffffff; box-shadow: 0 3px 8px rgba(16, 185, 129, 0.25); }
        .enqu-cf-btn.primary:hover { background: #059669; transform: translateY(-1px); }
        .enqu-cf-btn.secondary { background: #ffffff; color: #2a2a2a; border: 1px solid #dcdce0; }
        .enqu-cf-period-ribbon {
          display: flex; align-items: center; justify-content: space-between;
          background: #ffffff; border-radius: 18px; padding: 8px 12px; margin-bottom: 16px;
          border: 1px solid #e2e2e6; box-shadow: 0 2px 5px rgba(0,0,0,0.03); flex-wrap: wrap; gap: 10px;
        }
        .enqu-cf-pills { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
        .enqu-cf-pill {
          padding: 8px 15px; border-radius: 12px; font-size: 13px; font-weight: 700;
          color: #656565; background: transparent; border: 0; cursor: pointer; transition: all 0.15s ease;
        }
        .enqu-cf-pill:hover { background: #f0f0f4; color: #1b1b1b; }
        .enqu-cf-pill.active { background: #1c1e1d; color: #ffffff; }
        .enqu-cf-custom-range { display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 600; color: #555; flex-wrap: wrap; }
        .enqu-cf-custom-range input[type="date"] {
          border: 1px solid #d5d5db; border-radius: 10px; padding: 6px 10px; font-size: 12.5px;
          font-weight: 600; color: #1b1b1b; background: #f9f9fb;
        }
        .enqu-cf-alert-strip {
          display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px;
          background: #ffffff; border: 1px solid #e5e5ea; border-left: 4px solid #f59e0b;
          border-radius: 16px; padding: 12px 16px; margin-bottom: 18px;
          box-shadow: 0 2px 6px rgba(0,0,0,0.03);
        }
        .enqu-cf-alert-strip.critical { border-left-color: #ef4444; background: #fffafa; }
        .enqu-cf-alert-pills { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
        .enqu-cf-alert-chip {
          font-size: 12px; font-weight: 700; padding: 5px 11px; border-radius: 10px;
          background: #f4f4f6; color: #27272a;
        }
        .enqu-cf-kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 16px; margin-bottom: 20px; }
        .enqu-cf-kpi-card {
          background: #ffffff; border-radius: 20px; padding: 18px 20px; border: 1px solid #e5e5ea;
          box-shadow: 0 2px 7px rgba(0,0,0,0.03); display: flex; flex-direction: column;
          justify-content: space-between; position: relative; overflow: hidden;
        }
        .enqu-cf-kpi-card::before { content: ''; position: absolute; top: 0; left: 0; right: 0; height: 4px; }
        .enqu-cf-kpi-card.inflows::before { background: #10b981; }
        .enqu-cf-kpi-card.outflows::before { background: #f43f5e; }
        .enqu-cf-kpi-card.net::before { background: #3b82f6; }
        .enqu-cf-kpi-card.liabilities::before { background: #f59e0b; }
        .enqu-cf-kpi-label {
          font-size: 12.5px; font-weight: 700; color: #6d6d72; margin-bottom: 6px;
          display: flex; justify-content: space-between; align-items: center; gap: 6px;
        }
        .enqu-cf-kpi-badge { font-size: 11px; font-weight: 800; padding: 3px 8px; border-radius: 8px; text-transform: uppercase; }
        .badge-green { background: #d1fae5; color: #047857; }
        .badge-rose { background: #ffe4e6; color: #be123c; }
        .badge-blue { background: #dbeafe; color: #1d4ed8; }
        .badge-amber { background: #fef3c7; color: #b45309; }
        .enqu-cf-kpi-val { font-size: 25px; font-weight: 800; letter-spacing: -0.6px; margin-bottom: 8px; color: #111827; }
        .enqu-cf-kpi-sub { font-size: 12px; color: #71717a; font-weight: 600; display: flex; flex-direction: column; gap: 2px; }
        .enqu-cf-chart-card {
          background: #ffffff; border-radius: 20px; padding: 20px 22px; border: 1px solid #e5e5ea;
          box-shadow: 0 2px 7px rgba(0,0,0,0.03); margin-bottom: 20px;
        }
        .enqu-cf-chart-top { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; margin-bottom: 16px; }
        .enqu-cf-legend { display: flex; align-items: center; gap: 14px; font-size: 12.5px; font-weight: 700; flex-wrap: wrap; }
        .legend-item { display: flex; align-items: center; gap: 6px; }
        .legend-dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; }
        .cf-chart-scroll-wrapper { width: 100%; overflow-x: auto; }
        .cf-velocity-bars-shell {
          position: relative; height: 195px; padding: 0 10px 0 52px; display: flex;
          align-items: flex-end; gap: 12px; border-bottom: 1.5px solid #e2e8f0; margin-top: 10px; min-width: 320px;
        }
        .cf-grid-line { position: absolute; left: 52px; right: 10px; height: 1px; border-top: 1px dashed #e2e8f0; pointer-events: none; }
        .cf-yl-label { position: absolute; left: 0; width: 44px; text-align: right; font-size: 11px; font-weight: 700; color: #707070; transform: translateY(-50%); }
        .cf-bar-column { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; height: 100%; gap: 8px; position: relative; cursor: pointer; }
        .cf-dual-pair { display: flex; align-items: flex-end; justify-content: center; gap: 4px; width: 100%; }
        .cf-bar-in { width: clamp(9px, 2vw, 16px); background: #10b981; border-radius: 5px 5px 0 0; display: block; }
        .cf-bar-out { width: clamp(9px, 2vw, 16px); background: #f43f5e; border-radius: 5px 5px 0 0; display: block; }
        .cf-date-label { display: flex; flex-direction: column; align-items: center; line-height: 1.1; text-align: center; margin-top: 4px; }
        .cf-day-name { font-size: 11px; font-weight: 700; color: #707070; white-space: nowrap; }
        .cf-day-date { font-size: 9px; font-weight: 600; color: #8e8e93; }
        .cf-tooltip {
          position: absolute; bottom: calc(100% - 15px); background: #0f172a; color: #ffffff;
          padding: 8px 12px; border-radius: 8px; font-size: 11px; white-space: nowrap; z-index: 100;
        }
        .enqu-cf-tabs-nav { display: flex; gap: 8px; margin-bottom: 16px; flex-wrap: wrap; }
        .enqu-cf-tab-btn {
          padding: 10px 18px; border-radius: 14px; font-size: 13.5px; font-weight: 800;
          color: #666; background: #e2e2e6; border: 0; cursor: pointer;
        }
        .enqu-cf-tab-btn.active { background: #ffffff; color: #1b1b1b; box-shadow: 0 2px 6px rgba(0,0,0,0.06); }
        .enqu-cf-table-card { background: #ffffff; border-radius: 20px; padding: 20px 22px; border: 1px solid #e5e5ea; }
        .enqu-cf-filter-bar { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px; margin-bottom: 16px; }
        .enqu-cf-filter-controls { display: flex; align-items: center; gap: 10px; flex: 1; justify-content: flex-end; flex-wrap: wrap; }
        .enqu-cf-search-box {
          display: flex; align-items: center; gap: 8px; flex: 1; min-width: 200px; max-width: 380px;
          background: #f4f4f6; border: 1px solid #dedee2; border-radius: 12px; padding: 8px 12px;
        }
        .enqu-cf-search-box input { border: 0; background: transparent; font-size: 13px; font-weight: 600; width: 100%; outline: none; }
        .enqu-cf-select { border: 1px solid #dedee2; border-radius: 12px; background: #f4f4f6; padding: 8px 12px; font-size: 13px; font-weight: 700; }
        .enqu-table-wrapper { overflow-x: auto; margin-bottom: 16px; }
        .enqu-cf-table { width: 100%; border-collapse: collapse; text-align: left; }
        .enqu-cf-table th {
          background: #f8f8fa; font-size: 11.5px; font-weight: 800; color: #71717a; text-transform: uppercase;
          padding: 11px 12px; border-bottom: 1px solid #e5e5ea; white-space: nowrap;
        }
        .enqu-cf-table td { padding: 12px; font-size: 13px; color: #27272a; border-bottom: 1px solid #f0f0f4; font-weight: 600; }
        .flow-pill { display: inline-block; font-size: 10.5px; font-weight: 800; padding: 3px 8px; border-radius: 7px; }
        .flow-pill.inflow { background: #d1fae5; color: #065f46; }
        .flow-pill.outflow { background: #ffe4e6; color: #9f1239; }
        .enqu-cf-pagination { display: flex; justify-content: space-between; align-items: center; padding-top: 10px; flex-wrap: wrap; gap: 8px; }
        .enqu-page-btn { padding: 7px 14px; border-radius: 10px; font-size: 12.5px; font-weight: 700; border: 1px solid #d4d4d8; background: #ffffff; cursor: pointer; }
        .enqu-page-btn:disabled { opacity: 0.4; cursor: not-allowed; }
        .enqu-cf-modal-bg { position: fixed; inset: 0; background: rgba(0,0,0,0.5); display: grid; place-items: center; z-index: 9999; padding: 20px; }
        .enqu-cf-modal { background: #ffffff; border-radius: 24px; padding: 24px; max-width: 480px; width: 100%; box-shadow: 0 10px 30px rgba(0,0,0,0.2); }
        @media (max-width: 1024px) { .enqu-cf-kpi-grid { grid-template-columns: repeat(2, 1fr); } }
        @media (max-width: 640px) { .enqu-cashflow-desk { padding: 12px; } .enqu-cf-kpi-grid { grid-template-columns: 1fr; } }
      `}</style>

      <div className="enqu-cf-container">
        <EnquDeskHeader
          title="Cash-flow & reward alert"
          subtitle="Live Telebirr/CBE/M-Pesa inflows, payouts, Bingo + Keno GGR, and bonus alerts"
          badge={rewardAlerts.highOutflowAlert ? 'Outflow Alert' : 'Healthy'}
        />

        {/* Top Header */}
        <div className="enqu-cf-header">
          <div className="enqu-cf-title">
            <h1>
              <span>📈</span>
              <span>Cash-flow &amp; Reward Alert Surveillance</span>
            </h1>
            <p>Ethiopia EAT-aligned inflows, payouts, Bingo + Fast Keno GGR, and referral reward alerts</p>
          </div>

          <div className="enqu-cf-actions">
            <button
              type="button"
              className="enqu-cf-btn secondary"
              onClick={() => {
                fetchKPIs();
                fetchTrend();
                fetchStream();
                if (activeTab === 'gaming') fetchGaming();
                if (activeTab === 'treasury') fetchTreasury();
                showToast('🔄 Cashflow data refreshed');
              }}
            >
              🔄 Refresh
            </button>
            <button type="button" className="enqu-cf-btn primary" onClick={() => setShowReportModal(true)}>
              📄 Export / Print Statement
            </button>
          </div>
        </div>

        {/* Time Travel Period Ribbon */}
        <div className="enqu-cf-period-ribbon">
          <div className="enqu-cf-pills">
            {(['today', 'yesterday', 'week', 'month', 'all', 'custom'] as PeriodType[]).map(p => (
              <button
                key={p}
                type="button"
                className={`enqu-cf-pill ${period === p ? 'active' : ''}`}
                onClick={() => setPeriod(p)}
              >
                {p === 'today' && 'Today'}
                {p === 'yesterday' && 'Yesterday'}
                {p === 'week' && '7 Days'}
                {p === 'month' && '30 Days'}
                {p === 'all' && 'All Time'}
                {p === 'custom' && '📅 Custom'}
              </button>
            ))}
          </div>

          {period === 'custom' && (
            <div className="enqu-cf-custom-range">
              <span>From:</span>
              <input type="date" value={customFrom} onChange={e => setCustomFrom(e.target.value)} />
              <span>To:</span>
              <input type="date" value={customTo} onChange={e => setCustomTo(e.target.value)} />
              <button
                type="button"
                className="enqu-cf-btn primary"
                style={{ padding: '6px 12px', fontSize: '12px' }}
                onClick={() => {
                  fetchKPIs();
                  fetchTrend();
                  fetchStream();
                }}
              >
                Apply
              </button>
            </div>
          )}
        </div>

        {/* Reward & Cash-Flow Alert Banner */}
        <div className={`enqu-cf-alert-strip ${rewardAlerts.highOutflowAlert ? 'critical' : ''}`}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <span style={{ fontWeight: 800, fontSize: '13.5px' }}>
              {rewardAlerts.highOutflowAlert ? '⚠️ High Outflow Ratio Alert' : '🛡️ Reward & Risk Monitor'}
            </span>
            <span style={{ fontSize: '12.5px', color: '#52525b', fontWeight: 600 }}>
              Outflow/Inflow Ratio: <strong>{rewardAlerts.outflowToInflowPercent ?? 0}%</strong>
            </span>
          </div>
          <div className="enqu-cf-alert-pills">
            <span className="enqu-cf-alert-chip">
              🎁 Active Bonus Float: <strong>ETB {formatETB(rewardAlerts.activeBonusLiability || 0)}</strong>
            </span>
            <span className="enqu-cf-alert-chip">
              🏅 Rewards Paid ({period}): <strong>ETB {formatETB(rewardAlerts.bonusIssuedInPeriod || 0)}</strong> ({rewardAlerts.bonusTxCount || 0})
            </span>
            <span className="enqu-cf-alert-chip">
              🤝 Referrals: <strong>{rewardAlerts.rewardedReferralsCount || 0}</strong> rewarded ·{' '}
              <strong>{rewardAlerts.pendingReferralsCount || 0}</strong> pending
            </span>
          </div>
        </div>

        {/* 4 Executive KPI Cards */}
        <div className="enqu-cf-kpi-grid">
          <div className="enqu-cf-kpi-card inflows">
            <div className="enqu-cf-kpi-label">
              <span>GROSS INFLOWS (+)</span>
              <span className="enqu-cf-kpi-badge badge-green">
                {kpis ? `+${formatInt(kpis.grossInflows.count)} txs` : '...'}
              </span>
            </div>
            <div className="enqu-cf-kpi-val" style={{ color: '#047857' }}>
              {isLoadingKPIs ? '...' : `ETB ${formatETB(kpis?.grossInflows.totalAmount || 0)}`}
            </div>
            <div className="enqu-cf-kpi-sub">
              <div>• Telebirr: ETB {formatETB(kpis?.channels?.inflows?.telebirr || 0)}</div>
              <div>• CBE: ETB {formatETB(kpis?.channels?.inflows?.cbe || 0)} · M-Pesa: {formatETB(kpis?.channels?.inflows?.mpesa || 0)}</div>
            </div>
          </div>

          <div className="enqu-cf-kpi-card outflows">
            <div className="enqu-cf-kpi-label">
              <span>GROSS OUTFLOWS (-)</span>
              <span className="enqu-cf-kpi-badge badge-rose">
                {kpis ? `-${formatInt(kpis.grossOutflows.count)} txs` : '...'}
              </span>
            </div>
            <div className="enqu-cf-kpi-val" style={{ color: '#be123c' }}>
              {isLoadingKPIs ? '...' : `ETB ${formatETB(kpis?.grossOutflows.totalAmount || 0)}`}
            </div>
            <div className="enqu-cf-kpi-sub">
              <div>• Telebirr Payouts: ETB {formatETB(kpis?.channels?.outflows?.telebirr || 0)}</div>
              <div>• CBE Payouts: ETB {formatETB(kpis?.channels?.outflows?.cbe || 0)}</div>
            </div>
          </div>

          <div className="enqu-cf-kpi-card net">
            <div className="enqu-cf-kpi-label">
              <span>NET CASH FLOW</span>
              <span className={`enqu-cf-kpi-badge ${kpis?.netCashFlow?.status === 'surplus' ? 'badge-blue' : 'badge-rose'}`}>
                {kpis ? `${kpis.netCashFlow.marginPercent}% MARGIN` : '...'}
              </span>
            </div>
            <div className="enqu-cf-kpi-val" style={{ color: (kpis?.netCashFlow?.amount || 0) >= 0 ? '#1d4ed8' : '#be123c' }}>
              {isLoadingKPIs ? '...' : `ETB ${formatETB(kpis?.netCashFlow?.amount || 0)}`}
            </div>
            <div className="enqu-cf-kpi-sub">
              <div>• Total GGR (Bingo + Keno): ETB {formatETB(kpis?.gaming?.ggr || 0)}</div>
              <div>• Player Winnings Paid: ETB {formatETB(kpis?.gaming?.playerWinnings || 0)}</div>
            </div>
          </div>

          <div className="enqu-cf-kpi-card liabilities">
            <div className="enqu-cf-kpi-label">
              <span>TREASURY LIABILITIES</span>
              <span className="enqu-cf-kpi-badge badge-amber">
                {kpis?.liabilities?.pendingWithdrawalCount || 0} PENDING WD
              </span>
            </div>
            <div className="enqu-cf-kpi-val" style={{ color: '#b45309' }}>
              {isLoadingKPIs ? '...' : `ETB ${formatETB(kpis?.liabilities?.totalCirculatingLiabilities || 0)}`}
            </div>
            <div className="enqu-cf-kpi-sub">
              <div>• Real Wallets: ETB {formatETB(kpis?.liabilities?.playerBalances || 0)} ({kpis?.liabilities?.totalPlayers || 0})</div>
              <div>• Pending Withdrawal Escrow: ETB {formatETB(kpis?.liabilities?.pendingWithdrawals || 0)}</div>
            </div>
          </div>
        </div>

        {/* Dual-Bar Velocity Chart */}
        <div className="enqu-cf-chart-card">
          <div className="enqu-cf-chart-top">
            <div>
              <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 800 }}>Daily Cashflow Velocity</h3>
              <span style={{ fontSize: '12px', color: '#707070', fontWeight: 600 }}>Inflows vs Outflows (EAT)</span>
            </div>
            <div className="enqu-cf-legend">
              <div className="legend-item">
                <span className="legend-dot" style={{ background: '#10b981' }} />
                <span>Inflows (Deposits)</span>
              </div>
              <div className="legend-item">
                <span className="legend-dot" style={{ background: '#f43f5e' }} />
                <span>Outflows (Withdrawals)</span>
              </div>
            </div>
          </div>

          {isLoadingTrend ? (
            <div style={{ textAlign: 'center', padding: '50px 0', color: '#707070', fontWeight: 600 }}>
              🔄 Streaming daily velocity telemetry from Neon PostgreSQL...
            </div>
          ) : (
            <div className="cf-chart-scroll-wrapper">
              <div className="cf-velocity-bars-shell">
                {[100, 75, 50, 25, 0].map((pct, i) => (
                  <React.Fragment key={pct}>
                    <div className="cf-grid-line" style={{ top: `${i * 35 + 8}px` }} />
                    <span className="cf-yl-label" style={{ top: `${i * 35 + 8}px` }}>
                      {formatYAxisVal(Math.round((chartMaxVal * pct) / 100))}
                    </span>
                  </React.Fragment>
                ))}

                {displayTrendBuckets.map((bucket, idx) => {
                  const inHeight = Math.max(6, Math.round((bucket.inflow / chartMaxVal) * 140));
                  const outHeight = Math.max(6, Math.round((bucket.outflow / chartMaxVal) * 140));
                  const isHovered = hoveredDayIdx === idx;
                  const isToday = idx === displayTrendBuckets.length - 1;
                  const parts = bucket.label ? bucket.label.split(' ') : [];
                  const dayName = isToday ? 'Today' : parts[0] || 'Day';
                  const datePart = bucket.date ? String(bucket.date).slice(5, 10) : '';

                  return (
                    <div
                      key={`${bucket.date}-${idx}`}
                      className="cf-bar-column"
                      onMouseEnter={() => setHoveredDayIdx(idx)}
                      onMouseLeave={() => setHoveredDayIdx(null)}
                      onClick={() => setHoveredDayIdx(hoveredDayIdx === idx ? null : idx)}
                    >
                      {isHovered && (
                        <div
                          className="cf-tooltip"
                          style={{
                            left: idx === 0 ? '0' : idx === displayTrendBuckets.length - 1 ? 'auto' : '50%',
                            right: idx === displayTrendBuckets.length - 1 ? '0' : 'auto',
                            transform: idx === 0 || idx === displayTrendBuckets.length - 1 ? 'none' : 'translateX(-50%)'
                          }}
                        >
                          <div style={{ fontWeight: 800, marginBottom: '3px' }}>{bucket.label}</div>
                          <div style={{ color: '#34d399', fontWeight: 700 }}>+ Inflow: ETB {formatETB(bucket.inflow)}</div>
                          <div style={{ color: '#f87171', fontWeight: 700 }}>- Outflow: ETB {formatETB(bucket.outflow)}</div>
                          <div style={{ color: '#60a5fa', fontWeight: 800, marginTop: '2px' }}>Net: ETB {formatETB(bucket.net)}</div>
                        </div>
                      )}
                      <div className="cf-dual-pair">
                        <i className="cf-bar-in" style={{ height: `${inHeight}px` }} />
                        <i className="cf-bar-out" style={{ height: `${outHeight}px` }} />
                      </div>
                      <div className="cf-date-label">
                        <span className="cf-day-name">{dayName}</span>
                        {!isToday && <span className="cf-day-date">{datePart}</span>}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Workspace 3-Tab Nav */}
        <div className="enqu-cf-tabs-nav">
          <button type="button" className={`enqu-cf-tab-btn ${activeTab === 'stream' ? 'active' : ''}`} onClick={() => setActiveTab('stream')}>
            📋 Unified Stream ({totalCount})
          </button>
          <button type="button" className={`enqu-cf-tab-btn ${activeTab === 'gaming' ? 'active' : ''}`} onClick={() => setActiveTab('gaming')}>
            🎲 Gaming &amp; GGR Matrix (Bingo + Keno)
          </button>
          <button type="button" className={`enqu-cf-tab-btn ${activeTab === 'treasury' ? 'active' : ''}`} onClick={() => setActiveTab('treasury')}>
            🏦 Treasury &amp; Solvency Sheet
          </button>
        </div>

        {/* Tab 1: Unified Stream */}
        {activeTab === 'stream' && (
          <div className="enqu-cf-table-card">
            <div className="enqu-cf-filter-bar">
              <div className="enqu-cf-pills">
                <button
                  type="button"
                  className={`enqu-cf-pill ${flowFilter === 'all' ? 'active' : ''}`}
                  onClick={() => {
                    setFlowFilter('all');
                    setCurrentPage(1);
                  }}
                >
                  All Flows
                </button>
                <button
                  type="button"
                  className="enqu-cf-pill"
                  style={{ color: flowFilter === 'inflow' ? '#fff' : '#047857', background: flowFilter === 'inflow' ? '#047857' : '#ecfdf5' }}
                  onClick={() => {
                    setFlowFilter('inflow');
                    setCurrentPage(1);
                  }}
                >
                  🟢 Inflows Only
                </button>
                <button
                  type="button"
                  className="enqu-cf-pill"
                  style={{ color: flowFilter === 'outflow' ? '#fff' : '#be123c', background: flowFilter === 'outflow' ? '#be123c' : '#fff1f2' }}
                  onClick={() => {
                    setFlowFilter('outflow');
                    setCurrentPage(1);
                  }}
                >
                  🔴 Outflows Only
                </button>
              </div>

              <div className="enqu-cf-filter-controls">
                <select
                  className="enqu-cf-select"
                  value={categoryFilter}
                  onChange={e => {
                    setCategoryFilter(e.target.value);
                    setCurrentPage(1);
                  }}
                >
                  <option value="all">All Categories</option>
                  <option value="deposit">Player Deposits</option>
                  <option value="withdrawal">Player Withdrawals</option>
                  <option value="bonus">Bonus &amp; Referral Rewards</option>
                  <option value="adjustment">Admin Adjustments</option>
                </select>

                <div className="enqu-cf-search-box">
                  <span>🔍</span>
                  <input
                    type="text"
                    placeholder="Search ref code, player, phone..."
                    value={searchQuery}
                    onChange={e => {
                      setSearchQuery(e.target.value);
                      setCurrentPage(1);
                    }}
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      style={{ background: 'transparent', border: 0, cursor: 'pointer', color: '#999' }}
                      onClick={() => setSearchQuery('')}
                    >
                      ✕
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="enqu-table-wrapper">
              <table className="enqu-cf-table">
                <thead>
                  <tr>
                    <th>Date / Time</th>
                    <th>Reference</th>
                    <th>Flow</th>
                    <th>Category</th>
                    <th>Rail / Method</th>
                    <th>Counterparty</th>
                    <th style={{ textAlign: 'right' }}>Amount (ETB)</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {isLoadingStream ? (
                    <tr>
                      <td colSpan={8} style={{ textAlign: 'center', padding: '36px', color: '#888' }}>
                        Loading financial stream...
                      </td>
                    </tr>
                  ) : transactions.length === 0 ? (
                    <tr>
                      <td colSpan={8} style={{ textAlign: 'center', padding: '36px', color: '#888' }}>
                        No cashflow entries match your filters.
                      </td>
                    </tr>
                  ) : (
                    transactions.map(tx => (
                      <tr key={`${tx.id}-${tx.refCode}`}>
                        <td style={{ color: '#71717a', fontSize: '12px' }}>{tx.dateFormatted}</td>
                        <td style={{ fontFamily: 'monospace', fontWeight: 700 }}>{tx.refCode}</td>
                        <td>
                          <span className={`flow-pill ${tx.flow === 'INFLOW' ? 'inflow' : 'outflow'}`}>
                            {tx.flow === 'INFLOW' ? '+ INFLOW' : '- OUTFLOW'}
                          </span>
                        </td>
                        <td>{tx.category}</td>
                        <td>
                          <span style={{ background: '#f4f4f6', padding: '3px 8px', borderRadius: '6px', fontSize: '11px', fontWeight: 700 }}>
                            {tx.method}
                          </span>
                        </td>
                        <td>
                          <div>{tx.name}</div>
                          <div style={{ fontSize: '11px', color: '#888' }}>{tx.contact}</div>
                        </td>
                        <td
                          style={{
                            textAlign: 'right',
                            color: tx.flow === 'INFLOW' ? '#047857' : '#be123c',
                            fontWeight: 800,
                            fontSize: '13.5px'
                          }}
                        >
                          {tx.flow === 'INFLOW' ? '+' : '-'}
                          {formatETB(tx.amount)} ETB
                        </td>
                        <td>
                          <span
                            style={{
                              padding: '3px 8px',
                              borderRadius: '6px',
                              fontSize: '11px',
                              fontWeight: 700,
                              background: tx.status === 'completed' || tx.status === 'approved' ? '#d1fae5' : '#fee2e2',
                              color: tx.status === 'completed' || tx.status === 'approved' ? '#065f46' : '#991b1b'
                            }}
                          >
                            {tx.status}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="enqu-cf-pagination">
              <span style={{ fontSize: '12.5px', color: '#71717a', fontWeight: 600 }}>
                Showing page {currentPage} of {totalPages} ({totalCount} entries)
              </span>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  className="enqu-page-btn"
                  disabled={currentPage <= 1}
                  onClick={() => setCurrentPage(p => Math.max(p - 1, 1))}
                >
                  ◀ Previous
                </button>
                <button
                  type="button"
                  className="enqu-page-btn"
                  disabled={currentPage >= totalPages}
                  onClick={() => setCurrentPage(p => Math.min(p + 1, totalPages))}
                >
                  Next ▶
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Tab 2: Gaming Revenue & GGR Matrix */}
        {activeTab === 'gaming' && (
          <div className="enqu-cf-table-card">
            <h3 style={{ margin: '0 0 16px 0', fontSize: '17px', fontWeight: 800 }}>
              🎮 Bingo Rooms (10/20/50/100 ETB) &amp; Fast Keno Revenue Matrix
            </h3>

            <div className="enqu-table-wrapper">
              <table className="enqu-cf-table">
                <thead>
                  <tr>
                    <th>Game / Room</th>
                    <th>Base Stake</th>
                    <th>Rounds</th>
                    <th>Tickets Sold</th>
                    <th>Gross Wagered</th>
                    <th>House GGR</th>
                    <th>Player Payouts</th>
                    <th>RTP %</th>
                  </tr>
                </thead>
                <tbody>
                  {isLoadingGaming ? (
                    <tr>
                      <td colSpan={8} style={{ textAlign: 'center', padding: '36px', color: '#888' }}>
                        Loading Bingo &amp; Keno GGR matrix...
                      </td>
                    </tr>
                  ) : gamingRooms.length === 0 ? (
                    <tr>
                      <td colSpan={8} style={{ textAlign: 'center', padding: '36px', color: '#888' }}>
                        No rounds recorded in this period.
                      </td>
                    </tr>
                  ) : (
                    gamingRooms.map(r => (
                      <tr key={r.roomId}>
                        <td style={{ fontWeight: 800 }}>{r.name}</td>
                        <td>{r.stake} ETB</td>
                        <td>{formatInt(r.rounds)}</td>
                        <td>{formatInt(r.ticketsSold)}</td>
                        <td style={{ fontWeight: 700 }}>ETB {formatETB(r.totalStaked)}</td>
                        <td style={{ color: '#047857', fontWeight: 800 }}>ETB {formatETB(r.houseFeeGgr)}</td>
                        <td style={{ color: '#1d4ed8', fontWeight: 700 }}>ETB {formatETB(r.playerPayouts)}</td>
                        <td style={{ fontWeight: 800 }}>{r.rtpPercent}%</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div
              style={{
                background: '#f8f8fa',
                padding: '14px 18px',
                borderRadius: '14px',
                marginTop: '14px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '12px'
              }}
            >
              <span style={{ color: '#555', fontSize: '13px', fontWeight: 600 }}>
                Bingo GGR: <strong>ETB {formatETB(kpis?.gaming?.bingoGgr || 0)}</strong> · Fast Keno GGR:{' '}
                <strong>ETB {formatETB(kpis?.gaming?.kenoGgr || 0)}</strong>
              </span>
              <span style={{ fontSize: '13.5px', fontWeight: 800, color: '#047857' }}>
                Total Period GGR: ETB {formatETB(kpis?.gaming?.ggr || 0)}
              </span>
            </div>
          </div>
        )}

        {/* Tab 3: Treasury & Solvency Balance Sheet */}
        {activeTab === 'treasury' && (
          <div className="enqu-cf-table-card">
            <h3 style={{ margin: '0 0 16px 0', fontSize: '17px', fontWeight: 800 }}>
              🏦 Real-Player Treasury &amp; Circulating Liabilities
            </h3>

            {isLoadingTreasury ? (
              <div style={{ textAlign: 'center', padding: '36px', color: '#888' }}>Computing treasury sheet...</div>
            ) : balanceSheet ? (
              <div>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
                    gap: '16px',
                    marginBottom: '18px'
                  }}
                >
                  <div style={{ background: '#fcfcfd', border: '1px solid #e5e5ea', borderRadius: '16px', padding: '16px' }}>
                    <div style={{ fontSize: '12px', color: '#777', fontWeight: 700 }}>REAL PLAYER CASH WALLETS</div>
                    <div style={{ fontSize: '22px', fontWeight: 800, margin: '6px 0' }}>
                      ETB {formatETB(balanceSheet.playerCashLiabilities)}
                    </div>
                    <div style={{ fontSize: '12px', color: '#555' }}>
                      {balanceSheet.playerCount} real players ({balanceSheet.fundedPlayerCount} with cash balance)
                    </div>
                  </div>

                  <div style={{ background: '#fcfcfd', border: '1px solid #e5e5ea', borderRadius: '16px', padding: '16px' }}>
                    <div style={{ fontSize: '12px', color: '#777', fontWeight: 700 }}>PLAYER BONUS FLOAT</div>
                    <div style={{ fontSize: '22px', fontWeight: 800, margin: '6px 0' }}>
                      ETB {formatETB(balanceSheet.playerBonusLiabilities)}
                    </div>
                    <div style={{ fontSize: '12px', color: '#555' }}>
                      Non-withdrawable bonus credits across real players
                    </div>
                  </div>

                  <div style={{ background: '#fcfcfd', border: '1px solid #e5e5ea', borderRadius: '16px', padding: '16px' }}>
                    <div style={{ fontSize: '12px', color: '#777', fontWeight: 700 }}>PENDING WITHDRAWAL ESCROW</div>
                    <div style={{ fontSize: '22px', fontWeight: 800, color: '#be123c', margin: '6px 0' }}>
                      ETB {formatETB(balanceSheet.pendingWithdrawalEscrow)}
                    </div>
                    <div style={{ fontSize: '12px', color: '#555' }}>
                      {balanceSheet.pendingWithdrawalCount} requests awaiting cashier action
                    </div>
                  </div>

                  <div style={{ background: '#fcfcfd', border: '1px solid #e5e5ea', borderRadius: '16px', padding: '16px' }}>
                    <div style={{ fontSize: '12px', color: '#777', fontWeight: 700 }}>REFERRAL REWARDS PAID</div>
                    <div style={{ fontSize: '22px', fontWeight: 800, color: '#047857', margin: '6px 0' }}>
                      ETB {formatETB(balanceSheet.totalReferralRewardsPaid)}
                    </div>
                    <div style={{ fontSize: '12px', color: '#555' }}>
                      {balanceSheet.rewardedReferralsCount} rewarded · {balanceSheet.pendingReferralsCount} awaiting 1st deposit
                    </div>
                  </div>
                </div>

                <div
                  style={{
                    background: '#f0fdf4',
                    border: '1px solid #bbf7d0',
                    borderRadius: '16px',
                    padding: '18px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: '14px'
                  }}
                >
                  <div>
                    <h4 style={{ margin: '0 0 4px 0', fontSize: '16px', fontWeight: 800, color: '#166534' }}>
                      🛡️ Ledger Status: {balanceSheet.solvencyStatus}
                    </h4>
                    <p style={{ margin: 0, fontSize: '13px', color: '#15803d' }}>
                      Bot accounts are excluded so treasury liability figures reflect only real player cash + pending escrow.
                    </p>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontSize: '11px', color: '#166534', fontWeight: 700 }}>TOTAL CIRCULATING LIABILITIES</div>
                    <div style={{ fontSize: '24px', fontWeight: 800, color: '#14532d' }}>
                      ETB {formatETB(balanceSheet.totalCirculatingLiabilities)}
                    </div>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        )}
      </div>

      {/* Zero-Dependency Statement Export Modal */}
      {showReportModal && (
        <div className="enqu-cf-modal-bg" onClick={() => setShowReportModal(false)}>
          <div className="enqu-cf-modal" onClick={e => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 800 }}>Export Cashflow Statement</h3>
              <button
                type="button"
                style={{ background: 'transparent', border: 0, fontSize: '18px', cursor: 'pointer' }}
                onClick={() => setShowReportModal(false)}
              >
                ✕
              </button>
            </div>
            <p style={{ fontSize: '13.5px', color: '#666', marginTop: 0, marginBottom: '18px' }}>
              Export the current ledger stream as CSV or open your browser Print / Save-as-PDF dialog for an executive statement.
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', flexWrap: 'wrap' }}>
              <button type="button" className="enqu-cf-btn secondary" onClick={() => window.print()}>
                🖨️ Print / Save PDF
              </button>
              <button type="button" className="enqu-cf-btn primary" onClick={handleExportCSV}>
                📥 Download CSV ({transactions.length} rows)
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
