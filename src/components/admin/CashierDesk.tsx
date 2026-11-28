import React, { useState, useEffect, useCallback } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import { useAdmin } from '../../context/AdminContext.tsx';
import { apiClient } from '../../services/apiClient.ts';
import { socketService } from '../../services/socketService.ts';
import { TelebirrLogo, CBELogo, MpesaLogo } from '../wallet/PaymentLogos.tsx';
import { EnquDeskHeader } from './EnquDeskHeader.tsx';

const fmt = (n: number | string) =>
  Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const fmtInt = (n: number | string) => Number(n || 0).toLocaleString('en-US');

const ini = (name: string) => {
  if (!name) return 'PL';
  const clean = name.replace(/[^\w\s]/gi, '').trim();
  if (!clean) return name.slice(0, 2).toUpperCase();
  return clean
    .split(' ')
    .filter(Boolean)
    .map(w => w[0] || '')
    .slice(0, 2)
    .join('')
    .toUpperCase();
};

const TRD = (
  <svg width="13" height="9" viewBox="0 0 14 10" style={{ display: 'inline-block', verticalAlign: 'middle', marginRight: '3px' }}>
    <path d="M1 8l4-4 3 3 5-5M9 2h4v4" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export interface CashierLedgerItem {
  id: string;
  type: 'deposit' | 'withdrawal';
  amount: number;
  paymentMethod: 'Telebirr' | 'CBE' | 'M-Pesa' | string;
  playerPhone: string;
  accountNumber: string;
  targetAccountNumber?: string | null;
  referenceNumber: string;
  status: 'pending' | 'approved' | 'rejected';
  rejectionReason?: string | null;
  receiptImage?: string | null;
  createdAt: string;
  resolvedAt?: string | null;
  userId: string;
  userName: string;
  userPhone: string;
  telegramUsername?: string | null;
  hasDeposited?: boolean;
}

interface CashierStats {
  pendingCount: number;
  pendingAmount: number;
  pendingDepositsCount: number;
  pendingDepositsAmount: number;
  pendingWithdrawalsCount: number;
  pendingWithdrawalsAmount: number;
  todayDepositsAmount: number;
  todayDepositsCount: number;
  todayWithdrawalsAmount: number;
  todayWithdrawalsCount: number;
  todayRejectedCount: number;
  netCashflowToday: number;
}

const REJECT_REASONS = [
  'Invalid SMS Reference Code (Not found in Telebirr / CBE)',
  'Incorrect Sender Account or Name Mismatch',
  'Duplicate SMS Reference (Already Claimed)',
  'Unverified Screenshot / Altered Receipt',
  'Withdrawal Account Name Mismatch with Registered KYC'
];

export const CashierDesk: React.FC = () => {
  const { showToast } = useApp();
  const { refreshAdminData } = useAdmin();

  // Filters & Pagination
  const [timeframe, setTimeframe] = useState<'today' | 'week' | 'month' | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | 'deposit' | 'withdrawal'>('all');
  const [railFilter, setRailFilter] = useState<'all' | 'Telebirr' | 'CBE' | 'M-Pesa'>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [page, setPage] = useState<number>(1);
  const limit = 25;

  // Data State
  const [transactions, setTransactions] = useState<CashierLedgerItem[]>([]);
  const [stats, setStats] = useState<CashierStats>({
    pendingCount: 0,
    pendingAmount: 0,
    pendingDepositsCount: 0,
    pendingDepositsAmount: 0,
    pendingWithdrawalsCount: 0,
    pendingWithdrawalsAmount: 0,
    todayDepositsAmount: 0,
    todayDepositsCount: 0,
    todayWithdrawalsAmount: 0,
    todayWithdrawalsCount: 0,
    todayRejectedCount: 0,
    netCashflowToday: 0
  });
  const [tabCounts, setTabCounts] = useState({ all: 0, pending: 0, approved: 0, rejected: 0 });
  const [pagination, setPagination] = useState({ totalCount: 0, page: 1, limit: 25, totalPages: 1 });
  const [loading, setLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);

  // Action & Modals State
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [inspectTx, setInspectTx] = useState<CashierLedgerItem | null>(null);
  const [rejectTargetTx, setRejectTargetTx] = useState<CashierLedgerItem | null>(null);
  const [rejectReason, setRejectReason] = useState<string>(REJECT_REASONS[0]);
  const [customRejectNote, setCustomRejectNote] = useState<string>('');

  const fetchLedger = useCallback(
    async (isManualRefresh = false) => {
      try {
        if (isManualRefresh) setIsRefreshing(true);
        else setLoading(true);

        const res = await apiClient.admin.getCashierLedger({
          timeframe,
          rail: railFilter !== 'all' ? railFilter : undefined,
          status: statusFilter !== 'all' ? statusFilter : undefined,
          type: typeFilter !== 'all' ? typeFilter : undefined,
          search: searchQuery.trim() || undefined,
          page,
          limit
        });

        if (res.success) {
          setTransactions(res.transactions || []);
          if (res.stats) setStats(res.stats);
          if (res.tabCounts) setTabCounts(res.tabCounts);
          if (res.pagination) setPagination(res.pagination);
        }
      } catch (err: any) {
        console.error('Failed to fetch P2P cashier ledger:', err);
        if (isManualRefresh) {
          showToast(`❌ ${err.message || 'Failed to refresh cashier ledger'}`);
        }
      } finally {
        setLoading(false);
        setIsRefreshing(false);
      }
    },
    [timeframe, railFilter, statusFilter, typeFilter, searchQuery, page, showToast]
  );

  useEffect(() => {
    fetchLedger();
  }, [fetchLedger]);

  // Real-time Socket.IO stream listeners
  useEffect(() => {
    const socket = socketService.connect();
    const onLiveUpdate = () => fetchLedger(false);
    socket.on('admin_new_deposit', onLiveUpdate);
    socket.on('admin_new_withdrawal', onLiveUpdate);
    socket.on('deposit_status_updated', onLiveUpdate);
    socket.on('withdrawal_status_updated', onLiveUpdate);
    return () => {
      socket.off('admin_new_deposit', onLiveUpdate);
      socket.off('admin_new_withdrawal', onLiveUpdate);
      socket.off('deposit_status_updated', onLiveUpdate);
      socket.off('withdrawal_status_updated', onLiveUpdate);
    };
  }, [fetchLedger]);

  const handleCopy = (text: string, label: string) => {
    navigator.clipboard.writeText(text);
    showToast(`📋 Copied ${label}: ${text}`);
  };

  // Direct API Approve (bypasses AdminContext's 100-row cap & guards against double-clicks)
  const handleApprove = async (tx: CashierLedgerItem) => {
    if (processingId) return;
    try {
      setProcessingId(tx.id);
      if (tx.type === 'deposit') {
        const res = await apiClient.admin.approveDeposit(tx.id);
        showToast(`✅ ${res.message || `Approved ${fmt(tx.amount)} ETB deposit for ${tx.userName}`}`);
      } else {
        const res = await apiClient.admin.approveWithdrawal(tx.id);
        showToast(`✅ ${res.message || `Approved ${fmt(tx.amount)} ETB withdrawal for ${tx.userName}`}`);
      }
      if (inspectTx?.id === tx.id) setInspectTx(null);
      window.dispatchEvent(new CustomEvent('lb_deposit_approved', { detail: { amount: tx.amount, txId: tx.id } }));
      await Promise.all([fetchLedger(true), refreshAdminData()]);
    } catch (err: any) {
      showToast(`❌ ${err.message || 'Failed to approve order'}`);
    } finally {
      setProcessingId(null);
    }
  };

  const openRejectModal = (tx: CashierLedgerItem) => {
    setRejectTargetTx(tx);
    setRejectReason(REJECT_REASONS[0]);
    setCustomRejectNote('');
  };

  // Direct API Reject (deposits note or atomic withdrawal refund)
  const handleConfirmReject = async () => {
    if (!rejectTargetTx || processingId) return;
    const finalReason = customRejectNote.trim() || rejectReason;
    try {
      setProcessingId(rejectTargetTx.id);
      if (rejectTargetTx.type === 'deposit') {
        await apiClient.admin.rejectDeposit(rejectTargetTx.id, finalReason);
        showToast(`❌ Deposit rejected for ${rejectTargetTx.userName}`);
      } else {
        await apiClient.admin.rejectWithdrawal(rejectTargetTx.id, finalReason);
        showToast(`❌ Withdrawal rejected & refunded ${fmt(rejectTargetTx.amount)} ETB to ${rejectTargetTx.userName}`);
      }
      if (inspectTx?.id === rejectTargetTx.id) setInspectTx(null);
      setRejectTargetTx(null);
      setCustomRejectNote('');
      await Promise.all([fetchLedger(true), refreshAdminData()]);
    } catch (err: any) {
      showToast(`❌ ${err.message || 'Failed to reject order'}`);
    } finally {
      setProcessingId(null);
    }
  };

  return (
    <div className="enqu-dashboard-main">
      <EnquDeskHeader
        title="P2P Cashier"
        subtitle="Verify SMS references, inspect Telebirr/CBE/M-Pesa slips, and approve or reject deposits & withdrawals"
        badge={`${stats.pendingCount} Pending`}
      />

      {/* 1. Header Bar matching Sonic Enqu P2P Cashier */}
      <div className="top" style={{ marginBottom: '16px' }}>
        <div>
          <h1 style={{ margin: 0, fontSize: '24px', fontWeight: 800, color: 'var(--ink)' }}>
            🛡️ P2P Cashier Surveillance &amp; Settlement Desk
          </h1>
          <p style={{ margin: '4px 0 0', fontSize: '13.5px', color: 'var(--mute)' }}>
            1-click Telebirr, CBE &amp; M-Pesa deposit approvals, receipt inspection, and atomic withdrawal releases.
          </p>
        </div>

        <div className="row" style={{ gap: '10px' }}>
          <span className="pillbox">
            <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#10b981', display: 'inline-block', marginRight: '6px' }} />
            Live Cashier Stream
          </span>
          <button
            type="button"
            className="enqu-btn-secondary"
            onClick={() => {
              fetchLedger(true);
              refreshAdminData();
              showToast('🔄 P2P cashier ledger synced');
            }}
            disabled={isRefreshing}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
          >
            <svg
              viewBox="0 0 24 24"
              width="15"
              height="15"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              style={{ animation: isRefreshing ? 'spin 1s linear infinite' : 'none' }}
            >
              <path d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
            <span>{isRefreshing ? 'Syncing...' : 'Sync Stream'}</span>
          </button>
        </div>
      </div>

      {/* 2. Top 4 Stat Cards Grid (.g4) */}
      <div className="grid g4" style={{ marginBottom: '16px' }}>
        <div className="card d">
          <div className="lab">Pending Action Queue</div>
          <div className="val">ETB {fmt(stats.pendingAmount)}</div>
          <div className="tr">
            <span className="up">{TRD} {stats.pendingCount} open</span> {stats.pendingDepositsCount} dep · {stats.pendingWithdrawalsCount} wd
          </div>
        </div>

        <div className="card">
          <div className="lab">Today&apos;s Settled Deposits</div>
          <div className="val">ETB {fmt(stats.todayDepositsAmount)}</div>
          <div className="tr">
            <span className="up">{TRD} Verified</span> {fmtInt(stats.todayDepositsCount)} approved deposits
          </div>
        </div>

        <div className="card">
          <div className="lab">Today&apos;s Settled Payouts</div>
          <div className="val">ETB {fmt(stats.todayWithdrawalsAmount)}</div>
          <div className="tr">
            <span className="up">{TRD} Paid</span> {fmtInt(stats.todayWithdrawalsCount)} completed withdrawals
          </div>
        </div>

        <div className="card">
          <div className="lab">Today&apos;s Net Cashier Flow</div>
          <div className="val">ETB {fmt(stats.netCashflowToday)}</div>
          <div className="tr">
            {fmtInt(stats.todayRejectedCount)} rejected orders today
          </div>
        </div>
      </div>

      {/* 3. Multi-Dimensional Filter Ribbon Card */}
      <div className="card filter-ribbon-card" style={{ marginBottom: '16px', padding: '14px 16px' }}>
        <div className="row" style={{ justifyContent: 'space-between', width: '100%', gap: '12px', flexWrap: 'wrap', marginBottom: '12px' }}>
          <div className="row" style={{ gap: '10px', flex: '1 1 300px' }}>
            <input
              type="text"
              placeholder="Search SMS ref, player name, phone, or @username..."
              value={searchQuery}
              onChange={e => {
                setSearchQuery(e.target.value);
                setPage(1);
              }}
              className="enqu-panel-input"
              style={{ minWidth: '240px', flex: 1 }}
            />

            <div className="tabs" style={{ margin: 0, display: 'inline-flex', flexWrap: 'wrap' }}>
              {[
                { id: 'all', label: `All Orders (${tabCounts.all})` },
                { id: 'pending', label: `Pending (${tabCounts.pending})`, isUrgent: tabCounts.pending > 0 },
                { id: 'approved', label: `Settled (${tabCounts.approved})` },
                { id: 'rejected', label: `Rejected (${tabCounts.rejected})` }
              ].map(tab => (
                <button
                  key={tab.id}
                  type="button"
                  className={statusFilter === tab.id ? 'on' : ''}
                  onClick={() => {
                    setStatusFilter(tab.id as any);
                    setPage(1);
                  }}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                >
                  {tab.isUrgent && <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: '#ef4444' }} />}
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="row" style={{ gap: '4px', background: 'var(--panel)', padding: '3px', borderRadius: '10px' }}>
            {(['today', 'week', 'month', 'all'] as const).map(tf => (
              <button
                key={tf}
                type="button"
                onClick={() => {
                  setTimeframe(tf);
                  setPage(1);
                }}
                style={{
                  padding: '5px 12px',
                  borderRadius: '8px',
                  border: 'none',
                  fontSize: '11.5px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  background: timeframe === tf ? '#ffffff' : 'transparent',
                  color: timeframe === tf ? 'var(--ink)' : 'var(--mute)',
                  boxShadow: timeframe === tf ? '0 1px 3px rgba(0,0,0,0.08)' : 'none'
                }}
              >
                {tf === 'all' ? 'All Time' : tf === 'week' ? 'This Week' : tf === 'month' ? 'This Month' : 'Today'}
              </button>
            ))}
          </div>
        </div>

        <div className="row" style={{ justifyContent: 'space-between', width: '100%', gap: '10px', flexWrap: 'wrap', paddingTop: '10px', borderTop: '1px solid var(--line)' }}>
          <div className="row" style={{ gap: '6px' }}>
            <span style={{ fontSize: '12px', color: 'var(--mute)', fontWeight: 700, marginRight: '4px' }}>TYPE:</span>
            {[
              { id: 'all', label: 'All' },
              { id: 'deposit', label: 'Deposits', icon: '↓', color: '#10b981' },
              { id: 'withdrawal', label: 'Withdrawals', icon: '↑', color: '#2563eb' }
            ].map(tc => (
              <button
                key={tc.id}
                type="button"
                onClick={() => {
                  setTypeFilter(tc.id as any);
                  setPage(1);
                }}
                style={{
                  padding: '4px 10px',
                  borderRadius: '8px',
                  border: typeFilter === tc.id ? '1.5px solid var(--ink)' : '1px solid var(--line)',
                  background: typeFilter === tc.id ? 'var(--ink)' : '#ffffff',
                  color: typeFilter === tc.id ? '#ffffff' : 'var(--ink)',
                  fontSize: '11.5px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px'
                }}
              >
                {tc.icon && <span style={{ color: typeFilter === tc.id ? '#ffffff' : tc.color, fontWeight: 900 }}>{tc.icon}</span>}
                <span>{tc.label}</span>
              </button>
            ))}
          </div>

          <div className="row" style={{ gap: '6px' }}>
            <span style={{ fontSize: '12px', color: 'var(--mute)', fontWeight: 700, marginRight: '4px' }}>RAIL:</span>
            {[
              { id: 'all', label: 'All Rails' },
              { id: 'Telebirr', label: 'Telebirr', logo: <TelebirrLogo size={13} /> },
              { id: 'CBE', label: 'CBE', logo: <CBELogo size={13} /> },
              { id: 'M-Pesa', label: 'M-Pesa', logo: <MpesaLogo size={13} /> }
            ].map(rc => (
              <button
                key={rc.id}
                type="button"
                onClick={() => {
                  setRailFilter(rc.id as any);
                  setPage(1);
                }}
                style={{
                  padding: '4px 10px',
                  borderRadius: '8px',
                  border: railFilter === rc.id ? '1.5px solid var(--ink)' : '1px solid var(--line)',
                  background: railFilter === rc.id ? 'var(--ink)' : '#ffffff',
                  color: railFilter === rc.id ? '#ffffff' : 'var(--ink)',
                  fontSize: '11.5px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px'
                }}
              >
                {rc.logo}
                <span>{rc.label}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 4. High-Density Master Cashier Table (Desktop) + Mobile Cards (< 768px) */}
      <div className="card" style={{ padding: '0', overflow: 'hidden', marginBottom: '20px', maxWidth: '100%' }}>
        <div className="wrap cashier-table-desktop" style={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch', maxWidth: '100%' }}>
          <table className="enqu-table cashier-compact-table" style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr>
                <th style={{ textAlign: 'left' }}>Order / Time</th>
                <th style={{ textAlign: 'left' }}>Rail</th>
                <th style={{ textAlign: 'left' }}>SMS / Ref</th>
                <th style={{ textAlign: 'left' }}>Player</th>
                <th style={{ textAlign: 'left' }}>Account</th>
                <th style={{ textAlign: 'right' }}>Amount</th>
                <th style={{ textAlign: 'center' }}>Status</th>
                <th style={{ textAlign: 'center' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', padding: '36px', color: 'var(--mute)' }}>
                    🔄 Streaming live cashier queue from Neon PostgreSQL...
                  </td>
                </tr>
              ) : transactions.length === 0 ? (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', padding: '42px', color: 'var(--mute)' }}>
                    ✅ No transactions match the selected filters.
                  </td>
                </tr>
              ) : (
                transactions.map(tx => {
                  const isDeposit = tx.type === 'deposit';
                  const isPending = tx.status === 'pending';
                  const isApproved = tx.status === 'approved';
                  const isBusy = processingId === tx.id;
                  const dt = new Date(tx.createdAt);

                  return (
                    <tr
                      key={`${tx.type}-${tx.id}`}
                      onClick={() => setInspectTx(tx)}
                      style={{ cursor: 'pointer', transition: 'background 0.12s' }}
                    >
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <div className="row" style={{ gap: '6px', flexWrap: 'nowrap', alignItems: 'center' }}>
                          <span
                            style={{
                              fontSize: '10px',
                              fontWeight: 800,
                              padding: '2px 6px',
                              borderRadius: '6px',
                              background: isDeposit ? '#ecfdf5' : '#eff6ff',
                              color: isDeposit ? '#059669' : '#2563eb'
                            }}
                          >
                            {isDeposit ? '↓ DEP' : '↑ WD'}
                          </span>
                          <div>
                            <div style={{ fontWeight: 700, color: 'var(--ink)', fontSize: '12.5px' }}>
                              {dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                            </div>
                            <div className="tr" style={{ fontSize: '11px', color: 'var(--mute)' }}>
                              {dt.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td style={{ whiteSpace: 'nowrap' }}>
                        <div className="row" style={{ gap: '5px', flexWrap: 'nowrap' }}>
                          {tx.paymentMethod === 'Telebirr' ? (
                            <TelebirrLogo size={14} />
                          ) : tx.paymentMethod === 'M-Pesa' ? (
                            <MpesaLogo size={14} />
                          ) : (
                            <CBELogo size={14} />
                          )}
                          <span style={{ fontWeight: 600, fontSize: '12.5px' }}>{tx.paymentMethod}</span>
                        </div>
                      </td>

                      <td style={{ whiteSpace: 'nowrap', maxWidth: '145px' }}>
                        <div className="row" style={{ gap: '4px', flexWrap: 'nowrap' }}>
                          <span
                            title={tx.referenceNumber}
                            style={{
                              fontWeight: 700,
                              fontFamily: 'monospace',
                              fontSize: '12px',
                              color: 'var(--ink)',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              maxWidth: '110px',
                              display: 'inline-block'
                            }}
                          >
                            {tx.referenceNumber}
                          </span>
                          <button
                            type="button"
                            onClick={e => {
                              e.stopPropagation();
                              handleCopy(tx.referenceNumber, 'Reference');
                            }}
                            style={{
                              background: 'transparent',
                              border: 'none',
                              color: 'var(--mute)',
                              cursor: 'pointer',
                              padding: '2px',
                              fontSize: '11px',
                              flexShrink: 0
                            }}
                            title="Copy Reference"
                          >
                            📋
                          </button>
                        </div>
                      </td>

                      <td style={{ whiteSpace: 'nowrap', maxWidth: '165px' }}>
                        <div className="row" style={{ gap: '7px', flexWrap: 'nowrap' }}>
                          <div
                            style={{
                              width: '26px',
                              height: '26px',
                              borderRadius: '50%',
                              background: 'var(--panel)',
                              color: 'var(--ink)',
                              display: 'grid',
                              placeItems: 'center',
                              fontSize: '10.5px',
                              fontWeight: 800,
                              flexShrink: 0
                            }}
                          >
                            {ini(tx.userName)}
                          </div>
                          <div style={{ minWidth: 0, overflow: 'hidden' }}>
                            <div
                              title={tx.userName}
                              style={{
                                fontWeight: 700,
                                color: 'var(--ink)',
                                fontSize: '12.5px',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                maxWidth: '125px'
                              }}
                            >
                              {tx.userName}
                            </div>
                            <div
                              className="tr"
                              style={{
                                fontSize: '11px',
                                color: 'var(--mute)',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                maxWidth: '125px'
                              }}
                            >
                              {tx.playerPhone || tx.userPhone}
                              {tx.telegramUsername ? ` · @${tx.telegramUsername}` : ''}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td style={{ whiteSpace: 'nowrap', maxWidth: '130px' }}>
                        <div
                          title={tx.targetAccountNumber || tx.accountNumber}
                          style={{
                            fontWeight: 600,
                            color: 'var(--ink)',
                            fontSize: '12px',
                            fontFamily: 'monospace',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            maxWidth: '120px'
                          }}
                        >
                          {tx.targetAccountNumber || tx.accountNumber}
                        </div>
                        <div className="tr" style={{ fontSize: '10.5px', color: 'var(--mute)' }}>
                          {isDeposit ? 'Official rail' : 'Payout account'}
                        </div>
                      </td>

                      <td
                        style={{
                          textAlign: 'right',
                          fontWeight: 800,
                          fontSize: '13px',
                          whiteSpace: 'nowrap',
                          color: isDeposit ? '#059669' : '#2563eb'
                        }}
                      >
                        {isDeposit ? `+${fmt(tx.amount)}` : `-${fmt(tx.amount)}`}{' '}
                        <span style={{ fontSize: '10.5px', fontWeight: 700, color: 'var(--mute)' }}>ETB</span>
                      </td>

                      <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                        <span
                          style={{
                            fontSize: '10.5px',
                            fontWeight: 700,
                            padding: '3px 8px',
                            borderRadius: '12px',
                            background: isApproved ? '#ecfdf5' : isPending ? '#fef3c7' : '#fee2e2',
                            color: isApproved ? '#065f46' : isPending ? '#b45309' : '#991b1b',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px'
                          }}
                        >
                          <span
                            style={{
                              width: '5px',
                              height: '5px',
                              borderRadius: '50%',
                              background: isApproved ? '#10b981' : isPending ? '#f59e0b' : '#ef4444'
                            }}
                          />
                          {isApproved ? 'Settled' : isPending ? 'Pending' : 'Rejected'}
                        </span>
                      </td>

                      <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                        <div className="row" style={{ gap: '4px', justifyContent: 'center', flexWrap: 'nowrap' }}>
                          {isPending && (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={e => {
                                  e.stopPropagation();
                                  handleApprove(tx);
                                }}
                                style={{
                                  background: '#10b981',
                                  color: '#ffffff',
                                  padding: '3px 8px',
                                  fontSize: '11px',
                                  fontWeight: 700,
                                  borderRadius: '7px',
                                  opacity: isBusy ? 0.6 : 1
                                }}
                              >
                                {isBusy ? '...' : 'Approve'}
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={e => {
                                  e.stopPropagation();
                                  openRejectModal(tx);
                                }}
                                style={{
                                  background: '#fee2e2',
                                  color: '#991b1b',
                                  padding: '3px 8px',
                                  fontSize: '11px',
                                  fontWeight: 700,
                                  borderRadius: '7px',
                                  opacity: isBusy ? 0.6 : 1
                                }}
                              >
                                Reject
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            className="enqu-btn-secondary"
                            onClick={e => {
                              e.stopPropagation();
                              setInspectTx(tx);
                            }}
                            style={{ padding: '3px 8px', fontSize: '11px' }}
                          >
                            {tx.receiptImage ? 'Slip' : 'Audit'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile Card View (< 768px) */}
        <div className="cashier-mobile-cards">
          {loading ? (
            <div style={{ textAlign: 'center', padding: '28px', color: 'var(--mute)' }}>
              🔄 Streaming live cashier queue...
            </div>
          ) : transactions.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '28px', color: 'var(--mute)' }}>
              ✅ No transactions match the selected filters.
            </div>
          ) : (
            transactions.map(tx => {
              const isDeposit = tx.type === 'deposit';
              const isPending = tx.status === 'pending';
              const isApproved = tx.status === 'approved';
              const isBusy = processingId === tx.id;
              const dt = new Date(tx.createdAt);

              return (
                <div
                  key={`mob-${tx.type}-${tx.id}`}
                  className="cashier-mobile-card"
                  onClick={() => setInspectTx(tx)}
                >
                  <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                    <div className="row" style={{ gap: '6px', alignItems: 'center' }}>
                      <span
                        style={{
                          fontSize: '10.5px',
                          fontWeight: 800,
                          padding: '2px 7px',
                          borderRadius: '6px',
                          background: isDeposit ? '#ecfdf5' : '#eff6ff',
                          color: isDeposit ? '#059669' : '#2563eb'
                        }}
                      >
                        {isDeposit ? '↓ DEPOSIT' : '↑ WITHDRAW'}
                      </span>
                      <span style={{ fontSize: '11.5px', color: 'var(--mute)' }}>
                        {dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} ·{' '}
                        {dt.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                    <span
                      style={{
                        fontSize: '10.5px',
                        fontWeight: 700,
                        padding: '2px 8px',
                        borderRadius: '12px',
                        background: isApproved ? '#ecfdf5' : isPending ? '#fef3c7' : '#fee2e2',
                        color: isApproved ? '#065f46' : isPending ? '#b45309' : '#991b1b'
                      }}
                    >
                      {isApproved ? 'Settled' : isPending ? 'Pending' : 'Rejected'}
                    </span>
                  </div>

                  <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                    <div className="row" style={{ gap: '6px', alignItems: 'center' }}>
                      {tx.paymentMethod === 'Telebirr' ? (
                        <TelebirrLogo size={15} />
                      ) : tx.paymentMethod === 'M-Pesa' ? (
                        <MpesaLogo size={15} />
                      ) : (
                        <CBELogo size={15} />
                      )}
                      <strong style={{ fontSize: '13px', color: 'var(--ink)' }}>{tx.userName}</strong>
                    </div>
                    <div style={{ fontWeight: 800, fontSize: '15px', color: isDeposit ? '#059669' : '#2563eb' }}>
                      {isDeposit ? `+${fmt(tx.amount)}` : `-${fmt(tx.amount)}`} ETB
                    </div>
                  </div>

                  <div className="row" style={{ justifyContent: 'space-between', fontSize: '12px', color: 'var(--mute)' }}>
                    <span style={{ fontFamily: 'monospace' }}>
                      Ref: <strong style={{ color: 'var(--ink)' }}>{tx.referenceNumber}</strong>
                    </span>
                    <span style={{ fontFamily: 'monospace' }}>{tx.targetAccountNumber || tx.accountNumber}</span>
                  </div>

                  <div className="row" style={{ gap: '6px', marginTop: '4px', flexWrap: 'wrap' }}>
                    {isPending && (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={e => {
                            e.stopPropagation();
                            handleApprove(tx);
                          }}
                          style={{
                            flex: 1,
                            background: '#10b981',
                            color: '#ffffff',
                            padding: '6px 10px',
                            fontSize: '12px',
                            fontWeight: 700,
                            borderRadius: '8px',
                            opacity: isBusy ? 0.6 : 1
                          }}
                        >
                          {isBusy ? '...' : 'Approve'}
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={e => {
                            e.stopPropagation();
                            openRejectModal(tx);
                          }}
                          style={{
                            flex: 1,
                            background: '#fee2e2',
                            color: '#991b1b',
                            padding: '6px 10px',
                            fontSize: '12px',
                            fontWeight: 700,
                            borderRadius: '8px',
                            opacity: isBusy ? 0.6 : 1
                          }}
                        >
                          Reject
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      className="enqu-btn-secondary"
                      onClick={e => {
                        e.stopPropagation();
                        setInspectTx(tx);
                      }}
                      style={{ flex: isPending ? '0 0 auto' : 1, padding: '6px 12px', fontSize: '12px' }}
                    >
                      {tx.receiptImage ? 'Slip' : 'Audit'}
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Pagination Controls */}
        <div className="row" style={{ justifyContent: 'space-between', padding: '12px 16px', borderTop: '1px solid var(--line)' }}>
          <span className="tr" style={{ fontSize: '13px', color: 'var(--mute)' }}>
            Showing {pagination.totalCount === 0 ? 0 : (page - 1) * limit + 1} to{' '}
            {Math.min(page * limit, pagination.totalCount)} of {pagination.totalCount} transactions
          </span>

          <div className="row" style={{ gap: '6px' }}>
            <button
              type="button"
              className="enqu-btn-secondary"
              disabled={page <= 1}
              onClick={() => setPage(p => Math.max(1, p - 1))}
              style={{ padding: '4px 10px', fontSize: '12px', opacity: page <= 1 ? 0.5 : 1 }}
            >
              Previous
            </button>
            <span style={{ fontSize: '12px', fontWeight: 700, padding: '0 6px' }}>
              {page} / {pagination.totalPages}
            </span>
            <button
              type="button"
              className="enqu-btn-secondary"
              disabled={page >= pagination.totalPages}
              onClick={() => setPage(p => Math.min(pagination.totalPages, p + 1))}
              style={{ padding: '4px 10px', fontSize: '12px', opacity: page >= pagination.totalPages ? 0.5 : 1 }}
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* 5. Slip Inspection & Audit Dossier Modal */}
      {inspectTx && (
        <div className="modalbg" onClick={() => setInspectTx(null)}>
          <div
            className="modal"
            onClick={e => e.stopPropagation()}
            style={{ maxWidth: '580px', maxHeight: '90vh', overflowY: 'auto' }}
          >
            <div className="row" style={{ justifyContent: 'space-between', marginBottom: '16px', alignItems: 'center' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 800, color: 'var(--ink)' }}>
                  P2P Cashier Audit Dossier
                </h3>
                <div className="tr" style={{ fontSize: '12.5px', color: 'var(--mute)' }}>
                  Ref: <strong style={{ color: 'var(--ink)', fontFamily: 'monospace' }}>{inspectTx.referenceNumber}</strong>
                </div>
              </div>

              <button
                type="button"
                className="enqu-btn-secondary"
                onClick={() => setInspectTx(null)}
                style={{ padding: '4px 10px', fontSize: '14px', fontWeight: 700 }}
              >
                ✕
              </button>
            </div>

            {inspectTx.receiptImage && (
              <div style={{ marginBottom: '16px', background: '#0b1120', borderRadius: '14px', padding: '12px' }}>
                <div className="row" style={{ justifyContent: 'space-between', marginBottom: '8px' }}>
                  <span style={{ fontSize: '12px', fontWeight: 700, color: '#facc15' }}>
                    📸 Attached Payment Receipt Screenshot
                  </span>
                  <a
                    href={inspectTx.receiptImage}
                    target="_blank"
                    rel="noreferrer"
                    style={{ fontSize: '12px', color: '#60a5fa', fontWeight: 700, textDecoration: 'underline' }}
                  >
                    Open Full Res ↗
                  </a>
                </div>
                <div style={{ textAlign: 'center', background: '#000', borderRadius: '8px', padding: '8px' }}>
                  <img
                    src={inspectTx.receiptImage}
                    alt="Receipt slip"
                    style={{ maxHeight: '300px', maxWidth: '100%', objectFit: 'contain', borderRadius: '6px' }}
                  />
                </div>
              </div>
            )}

            <div className="two" style={{ gap: '10px', marginBottom: '16px' }}>
              <div className="card" style={{ background: 'var(--panel)', padding: '12px 14px' }}>
                <div className="lab" style={{ fontSize: '11.5px', color: 'var(--mute)' }}>Order Amount</div>
                <div
                  className="val"
                  style={{
                    margin: '4px 0',
                    fontSize: '20px',
                    fontWeight: 800,
                    color: inspectTx.type === 'deposit' ? '#059669' : '#2563eb'
                  }}
                >
                  ETB {fmt(inspectTx.amount)}
                </div>
                <div className="tr" style={{ fontSize: '11px', color: 'var(--mute)' }}>
                  {inspectTx.type === 'deposit' ? 'Player Deposit' : 'Player Withdrawal'}
                </div>
              </div>

              <div className="card" style={{ background: 'var(--panel)', padding: '12px 14px' }}>
                <div className="lab" style={{ fontSize: '11.5px', color: 'var(--mute)' }}>Order Status</div>
                <div className="val" style={{ margin: '4px 0', fontSize: '18px', fontWeight: 800 }}>
                  {inspectTx.status.toUpperCase()}
                </div>
                <div className="tr" style={{ fontSize: '11px', color: 'var(--mute)' }}>
                  {inspectTx.hasDeposited ? 'Verified depositor' : 'First-time / unverified depositor'}
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', fontSize: '13px' }}>
              <div className="row" style={{ justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid var(--line)' }}>
                <span style={{ color: 'var(--mute)' }}>Payment Rail</span>
                <span style={{ fontWeight: 700, color: 'var(--ink)' }}>{inspectTx.paymentMethod}</span>
              </div>

              <div className="row" style={{ justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid var(--line)' }}>
                <span style={{ color: 'var(--mute)' }}>Player Name &amp; Phone</span>
                <span style={{ fontWeight: 700, color: 'var(--ink)' }}>
                  {inspectTx.userName} ({inspectTx.playerPhone || inspectTx.userPhone})
                </span>
              </div>

              <div className="row" style={{ justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid var(--line)' }}>
                <span style={{ color: 'var(--mute)' }}>
                  {inspectTx.type === 'deposit' ? 'Target Official Account' : 'Player Payout Account'}
                </span>
                <span style={{ fontWeight: 700, fontFamily: 'monospace', color: 'var(--ink)' }}>
                  {inspectTx.targetAccountNumber || inspectTx.accountNumber}
                </span>
              </div>

              <div className="row" style={{ justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid var(--line)' }}>
                <span style={{ color: 'var(--mute)' }}>Created Timestamp</span>
                <span style={{ fontWeight: 600, color: 'var(--ink)' }}>{new Date(inspectTx.createdAt).toLocaleString()}</span>
              </div>

              {inspectTx.resolvedAt && (
                <div className="row" style={{ justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid var(--line)' }}>
                  <span style={{ color: 'var(--mute)' }}>Resolved Timestamp</span>
                  <span style={{ fontWeight: 600, color: '#059669' }}>{new Date(inspectTx.resolvedAt).toLocaleString()}</span>
                </div>
              )}

              {inspectTx.rejectionReason && (
                <div className="row" style={{ justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid var(--line)' }}>
                  <span style={{ color: 'var(--mute)' }}>Rejection Reason</span>
                  <span style={{ fontWeight: 700, color: '#dc2626' }}>{inspectTx.rejectionReason}</span>
                </div>
              )}
            </div>

            <div className="row" style={{ justifyContent: 'space-between', marginTop: '20px', gap: '10px', flexWrap: 'wrap' }}>
              <div className="row" style={{ gap: '8px' }}>
                <button
                  type="button"
                  className="enqu-btn-secondary"
                  onClick={() => handleCopy(inspectTx.referenceNumber, 'SMS Reference')}
                >
                  Copy Ref
                </button>
                <button type="button" className="enqu-btn-secondary" onClick={() => setInspectTx(null)}>
                  Close
                </button>
              </div>

              {inspectTx.status === 'pending' && (
                <div className="row" style={{ gap: '8px' }}>
                  <button
                    type="button"
                    disabled={processingId === inspectTx.id}
                    onClick={() => openRejectModal(inspectTx)}
                    style={{
                      background: '#fee2e2',
                      color: '#991b1b',
                      padding: '8px 14px',
                      fontWeight: 700,
                      borderRadius: '10px'
                    }}
                  >
                    Reject Order
                  </button>
                  <button
                    type="button"
                    disabled={processingId === inspectTx.id}
                    onClick={() => handleApprove(inspectTx)}
                    style={{
                      background: '#10b981',
                      color: '#ffffff',
                      padding: '8px 16px',
                      fontWeight: 700,
                      borderRadius: '10px'
                    }}
                  >
                    {processingId === inspectTx.id
                      ? 'Processing...'
                      : inspectTx.type === 'deposit'
                      ? 'Approve & Credit Balance'
                      : 'Approve & Mark Paid'}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 6. Reject Reason Modal */}
      {rejectTargetTx && (
        <div className="modalbg" onClick={() => setRejectTargetTx(null)}>
          <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth: '500px' }}>
            <div className="row" style={{ justifyContent: 'space-between', marginBottom: '12px' }}>
              <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 800, color: '#991b1b' }}>
                Reject {rejectTargetTx.type === 'deposit' ? 'Deposit' : 'Withdrawal'} #{rejectTargetTx.referenceNumber}
              </h3>
              <button
                type="button"
                className="enqu-btn-secondary"
                onClick={() => setRejectTargetTx(null)}
                style={{ padding: '4px 10px' }}
              >
                ✕
              </button>
            </div>

            <p style={{ fontSize: '13.5px', color: 'var(--mute)', marginTop: 0 }}>
              Select rejection reason for <strong>{rejectTargetTx.userName}</strong> (ETB {fmt(rejectTargetTx.amount)})
              {rejectTargetTx.type === 'withdrawal' ? ' — funds will automatically refund to player wallet:' : ':'}
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '14px' }}>
              {REJECT_REASONS.map(reason => (
                <label
                  key={reason}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '8px 10px',
                    borderRadius: '10px',
                    background: rejectReason === reason ? 'var(--panel)' : '#f8fafc',
                    fontSize: '13px',
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  <input
                    type="radio"
                    name="p2pRejectReason"
                    checked={rejectReason === reason}
                    onChange={() => setRejectReason(reason)}
                  />
                  <span>{reason}</span>
                </label>
              ))}
            </div>

            <textarea
              placeholder="Optional custom rejection note..."
              value={customRejectNote}
              onChange={e => setCustomRejectNote(e.target.value)}
              rows={2}
              style={{
                width: '100%',
                borderRadius: '12px',
                border: '1px solid var(--line)',
                padding: '10px 12px',
                font: 'inherit',
                fontSize: '13px',
                boxSizing: 'border-box',
                marginBottom: '16px'
              }}
            />

            <div className="row" style={{ justifyContent: 'flex-end', gap: '10px' }}>
              <button type="button" className="enqu-btn-secondary" onClick={() => setRejectTargetTx(null)}>
                Cancel
              </button>
              <button
                type="button"
                disabled={processingId === rejectTargetTx.id}
                onClick={handleConfirmReject}
                style={{
                  background: '#dc2626',
                  color: '#ffffff',
                  padding: '8px 16px',
                  fontWeight: 700,
                  borderRadius: '10px'
                }}
              >
                {processingId === rejectTargetTx.id ? 'Rejecting...' : 'Confirm Reject'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
