import React, { useState, useEffect, useCallback } from 'react';
import { apiClient } from '../../services/apiClient.ts';
import { EnquDeskHeader } from './EnquDeskHeader.tsx';

const fmt = (n: number | string) =>
  Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const AllGamesBonusHistoryDesk: React.FC = () => {
  const [filter, setFilter] = useState<'all' | 'drops' | 'percent' | 'welcome_ref' | 'bingo_bonus' | 'keno_bonus'>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState<any[]>([]);
  const [pagination, setPagination] = useState({ total: 0, totalPages: 1 });
  const [kpis, setKpis] = useState({
    totalCredited: 0,
    dropsTotal: 0,
    percentTotal: 0,
    kenoBonusWagered: 0,
    kenoBonusCount: 0,
    bingoBonusWagered: 0,
    bingoBonusCount: 0,
    activeLiability: 0
  });

  const loadHistory = useCallback(async () => {
    try {
      setLoading(true);
      const res = await apiClient.admin.rewards.getAllGamesHistory({
        filter,
        search: search.trim() || undefined,
        page,
        limit: 15
      });
      if (res?.success) {
        setItems(res.items || []);
        if (res.kpis) setKpis(res.kpis);
        if (res.pagination) setPagination(res.pagination);
      }
    } catch (err) {
      console.error('Failed to load all-games bonus history:', err);
    } finally {
      setLoading(false);
    }
  }, [filter, search, page]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  return (
    <div className="enqu-dashboard-main">
      <EnquDeskHeader
        title="All-Games Bonus History"
        subtitle="Unified audit ledger across Bonus Drops, % Grants, Welcome/Referral rewards, Bingo & Fast Keno bonus gameplay"
        badge="All Games Audit"
      />

      <div className="top" style={{ marginBottom: '16px' }}>
        <div>
          <h1 style={{ margin: 0, fontSize: '24px', fontWeight: 800, color: 'var(--ink)' }}>
            📜 All-Games Bonus &amp; Rewards History
          </h1>
          <p style={{ margin: '4px 0 0', fontSize: '13.5px', color: 'var(--mute)' }}>
            Real-time Neon PostgreSQL audit across 75-Ball Bingo, 80-Ball Fast Keno, Drops &amp; Percentage Grants.
          </p>
        </div>
        <button type="button" className="enqu-btn-secondary" onClick={() => void loadHistory()}>
          🔄 Refresh Ledger
        </button>
      </div>

      {/* 4 Top KPI Cards */}
      <div className="grid g4" style={{ marginBottom: '16px' }}>
        <div className="card d">
          <div className="lab">Total Bonus Credited</div>
          <div className="val">ETB {fmt(kpis.totalCredited)}</div>
          <div className="tr">All drops, grants &amp; welcomes</div>
        </div>
        <div className="card">
          <div className="lab">Drops &amp; % Grants</div>
          <div className="val">ETB {fmt(kpis.dropsTotal + kpis.percentTotal)}</div>
          <div className="tr">Drops {fmt(kpis.dropsTotal)} · % {fmt(kpis.percentTotal)}</div>
        </div>
        <div className="card">
          <div className="lab">Bingo &amp; Keno Bonus Play</div>
          <div className="val">ETB {fmt(kpis.bingoBonusWagered + kpis.kenoBonusWagered)}</div>
          <div className="tr">Bingo {kpis.bingoBonusCount} · Keno {kpis.kenoBonusCount}</div>
        </div>
        <div className="card">
          <div className="lab">Active Bonus Liability</div>
          <div className="val">ETB {fmt(kpis.activeLiability)}</div>
          <div className="tr">Unspent real-player bonus wallets</div>
        </div>
      </div>

      {/* Filter Ribbon */}
      <div className="card filter-ribbon-card" style={{ marginBottom: '16px', padding: '14px 16px' }}>
        <div className="row" style={{ justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
          <input
            type="text"
            placeholder="Search player name, @username, phone, or ref..."
            className="enqu-panel-input"
            style={{ minWidth: '240px', flex: '1 1 260px' }}
            value={search}
            onChange={e => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
          <div className="tabs" style={{ margin: 0 }}>
            {[
              { id: 'all', label: 'All Activity' },
              { id: 'drops', label: '🎁 Bonus Drops' },
              { id: 'percent', label: '📊 % Grants' },
              { id: 'welcome_ref', label: '👋 Welcome & Ref' },
              { id: 'bingo_bonus', label: '🍋 Bingo Bonus' },
              { id: 'keno_bonus', label: '🎱 Keno Bonus' }
            ].map(tab => (
              <button
                key={tab.id}
                type="button"
                className={filter === tab.id ? 'on' : ''}
                onClick={() => {
                  setFilter(tab.id as any);
                  setPage(1);
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Master Ledger Table */}
      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <div className="wrap">
          <table className="enqu-table">
            <thead>
              <tr>
                <th>Ref</th>
                <th>Player</th>
                <th>Category</th>
                <th>Game Scope</th>
                <th style={{ textAlign: 'right' }}>Amount</th>
                <th style={{ textAlign: 'right' }}>After / Payout</th>
                <th>Details</th>
                <th>Date</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', padding: '32px', color: 'var(--mute)' }}>
                    🔄 Loading all-games bonus history...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', padding: '32px', color: 'var(--mute)' }}>
                    No bonus activity matches this filter.
                  </td>
                </tr>
              ) : (
                items.map(it => (
                  <tr key={it.id}>
                    <td style={{ fontFamily: 'monospace', fontSize: '12px', color: 'var(--mute)' }}>{it.refCode}</td>
                    <td>
                      <div style={{ fontWeight: 700 }}>{it.playerName}</div>
                      <div style={{ fontSize: '11.5px', color: 'var(--mute)' }}>{it.phone}</div>
                    </td>
                    <td>
                      <span className={`b ${it.amount >= 0 ? 'ok' : 'w'}`}>{it.category}</span>
                    </td>
                    <td>
                      <span className="b">{it.game}</span>
                    </td>
                    <td style={{ textAlign: 'right', fontWeight: 800, color: it.amount >= 0 ? '#059669' : '#2563eb' }}>
                      {it.amount >= 0 ? `+${fmt(it.amount)}` : fmt(it.amount)} ETB
                    </td>
                    <td style={{ textAlign: 'right', fontWeight: 600 }}>ETB {fmt(it.afterVal)}</td>
                    <td style={{ color: 'var(--mute)', fontSize: '12px', maxWidth: '240px', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {it.details}
                    </td>
                    <td style={{ color: 'var(--mute)', fontSize: '12px', whiteSpace: 'nowrap' }}>
                      {new Date(it.createdAt).toLocaleString()}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="row" style={{ justifyContent: 'space-between', padding: '12px 16px', borderTop: '1px solid var(--line)' }}>
          <span style={{ fontSize: '12.5px', color: 'var(--mute)' }}>
            Total records: {pagination.total.toLocaleString('en-US')}
          </span>
          <div className="row" style={{ gap: '6px' }}>
            <button
              type="button"
              className="enqu-btn-secondary"
              disabled={page <= 1}
              onClick={() => setPage(p => Math.max(1, p - 1))}
            >
              Previous
            </button>
            <span style={{ fontSize: '12.5px', fontWeight: 700, padding: '0 6px' }}>
              {page} / {pagination.totalPages}
            </span>
            <button
              type="button"
              className="enqu-btn-secondary"
              disabled={page >= pagination.totalPages}
              onClick={() => setPage(p => Math.min(pagination.totalPages, p + 1))}
            >
              Next
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
