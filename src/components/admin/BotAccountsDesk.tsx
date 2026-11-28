import React, { useState, useEffect, useCallback } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import { getApiBase, LIVE_BACKEND_ORIGIN } from '../../config/env.ts';
import { apiClient, getAdminAuthHeader } from '../../services/apiClient.ts';
import { EnquDeskHeader } from './EnquDeskHeader.tsx';

const fmt = (n: number | string) => Number(n || 0).toLocaleString('en-US');

const ini = (name: string) => {
  if (!name) return 'BT';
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

export interface BotPlayerAccount {
  id: string;
  botCode: string;
  name: string;
  phone: string;
  gender: 'female' | 'male';
  status: string;
  isSeated: boolean;
  activeCartelaId?: number | null;
  activeRoundNumber?: number | null;
  totalWins: number;
  totalWonAmount: number;
  source: string;
  joinedAt: string;
  lastActive: string;
}

interface BotStats {
  totalBots: number;
  activeInRoom: number;
  scheduleRange: string;
  scheduleWindowLabel: string;
  scheduleWindowAmharic: string;
  isSleepMode: boolean;
  targetBots: number;
  femaleCount: number;
  maleCount: number;
  totalBotWins: number;
  totalBotWonAmount: number;
}

export const BotAccountsDesk: React.FC = () => {
  const { showToast } = useApp();

  const [stats, setStats] = useState<BotStats>({
    totalBots: 200,
    activeInRoom: 0,
    scheduleRange: '0 - 50 Bots',
    scheduleWindowLabel: 'Living Clock Syncing',
    scheduleWindowAmharic: 'የሰዓት ሰንጠረዥ በመጫን ላይ...',
    isSleepMode: false,
    targetBots: 0,
    femaleCount: 62,
    maleCount: 138,
    totalBotWins: 0,
    totalBotWonAmount: 0
  });

  const [bots, setBots] = useState<BotPlayerAccount[]>([]);
  const [selectedBotId, setSelectedBotId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [replenishing, setReplenishing] = useState<boolean>(false);

  const [searchQuery, setSearchQuery] = useState<string>('');
  const [filterMode, setFilterMode] = useState<'all' | 'active' | 'top-winners' | 'female' | 'male'>('all');
  const [page, setPage] = useState<number>(1);
  const limit = 25;

  const apiFetch = useCallback(async (endpoint: string, options: RequestInit = {}): Promise<Response> => {
    const adminAuth = await getAdminAuthHeader();
    const headers = {
      ...adminAuth,
      'Content-Type': 'application/json',
      ...(options.headers || {})
    };
    const opts: RequestInit = { ...options, headers };

    try {
      const res = await fetch(`${getApiBase()}${endpoint}`, opts);
      if (res.ok || res.status !== 404) return res;
    } catch {}

    return fetch(`${LIVE_BACKEND_ORIGIN}/api${endpoint}`, opts);
  }, []);

  const loadBotPlayers = useCallback(async () => {
    try {
      setIsLoading(true);
      const params = new URLSearchParams({
        search: searchQuery.trim(),
        filter: filterMode
      });

      const res = await apiFetch(`/admin/bot-players?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        if (data.success) {
          const list: BotPlayerAccount[] = data.bots || [];
          setStats(data.stats);
          setBots(list);

          if (list.length > 0) {
            setSelectedBotId(prev =>
              prev && list.some(b => b.id === prev) ? prev : list[0].id
            );
          } else {
            setSelectedBotId(null);
          }
        }
      }
    } catch (e) {
      console.warn('Failed to load bot telemetry:', e);
      showToast('⚠️ Could not sync live bot telemetry');
    } finally {
      setIsLoading(false);
    }
  }, [apiFetch, searchQuery, filterMode, showToast]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadBotPlayers();
    }, searchQuery ? 250 : 0);
    return () => clearTimeout(timer);
  }, [loadBotPlayers, searchQuery]);

  const handleReplenish = async () => {
    try {
      setReplenishing(true);
      const res = await apiClient.admin.replenishBotUsers();
      if (res.success) {
        showToast(`✓ ${res.message || 'Low bot balances replenished to 500 ETB!'}`);
        await loadBotPlayers();
      } else {
        showToast('❌ Failed to replenish bot balances');
      }
    } catch {
      showToast('❌ Failed to replenish bot accounts');
    } finally {
      setReplenishing(false);
    }
  };

  const selectedBot = bots.find(b => b.id === selectedBotId) || bots[0] || null;

  const totalCount = bots.length;
  const totalPages = Math.ceil(totalCount / limit) || 1;
  const paginatedBots = bots.slice((page - 1) * limit, page * limit);

  return (
    <div className="enqu-dashboard-main">
      {/* 1. Unified Enqu Header */}
      <EnquDeskHeader
        title="Bot Player Accounts"
        subtitle="200 authentic Ethiopian standby profiles in Room 10, live seated telemetry & Neon DB round wins"
        badge={`${stats.activeInRoom} / ${stats.totalBots} Active`}
        rightSlot={
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="enqu-btn-secondary"
              onClick={() => {
                void loadBotPlayers();
                showToast('🔄 Bot roster and live room telemetry refreshed');
              }}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '7px 12px', fontSize: '12.5px' }}
            >
              <span>↻ Refresh Roster</span>
            </button>
            <button
              type="button"
              className="enqu-btn-primary"
              onClick={() => void handleReplenish()}
              disabled={replenishing}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '7px 14px',
                fontSize: '12.5px',
                background: '#16a34a',
                color: '#fff'
              }}
            >
              <span>{replenishing ? 'Replenishing...' : '⚡ Replenish (< 50 ETB)'}</span>
            </button>
          </div>
        }
      />

      {/* 2. Top 4 Live KPI Cards */}
      <div className="grid g4" style={{ marginBottom: '16px' }}>
        <div className="card d">
          <div className="lab">Total Standby Pool</div>
          <div className="val">{fmt(stats.totalBots)}</div>
          <div className="tr">
            <span className="up" style={{ color: '#3fbf62', fontWeight: 700 }}>
              100% Authentic Roster
            </span>{' '}
            <span>Room 10 Only</span>
          </div>
        </div>

        <div className="card">
          <div className="lab">Active in Room 10 Now</div>
          <div className="val" style={{ color: stats.activeInRoom > 0 ? '#2e9e4f' : 'var(--ink)' }}>
            {fmt(stats.activeInRoom)} Bots
          </div>
          <div className="tr" style={{ color: stats.activeInRoom > 0 ? '#2e9e4f' : 'var(--mute)', fontWeight: 600 }}>
            {stats.activeInRoom > 0 ? '🟢 Live Seated in Lobby' : '⚪ Waiting for Round'}
          </div>
        </div>

        <div className="card">
          <div className="lab">Hourly Target Range (EAT)</div>
          <div className="val" style={{ fontSize: '20px' }}>{stats.scheduleRange}</div>
          <div className="tr" style={{ color: stats.isSleepMode ? '#ef4444' : '#2e9e4f', fontWeight: 600 }}>
            {stats.scheduleWindowLabel}
          </div>
        </div>

        <div className="card">
          <div className="lab">Real Bot Rounds Won</div>
          <div className="val" style={{ color: '#f59e0b' }}>
            {fmt(stats.totalBotWins)} <span style={{ fontSize: '13px', color: 'var(--mute)' }}>Wins</span>
          </div>
          <div className="tr">
            <span style={{ fontWeight: 600, color: 'var(--ink)' }}>
              ETB {fmt(stats.totalBotWonAmount)} Paid
            </span>{' '}
            <span>Neon DB Ledger</span>
          </div>
        </div>
      </div>

      {/* 3. Filter Ribbon Card */}
      <div className="card filter-ribbon-card" style={{ marginBottom: '16px', padding: '12px 16px' }}>
        <div className="row" style={{ justifyContent: 'space-between', width: '100%', gap: '12px', flexWrap: 'wrap' }}>
          <div className="row" style={{ gap: '10px', flex: '1 1 300px' }}>
            <input
              type="text"
              placeholder="Search by bot name, phone prefix (0911...), or ID..."
              value={searchQuery}
              onChange={e => {
                setSearchQuery(e.target.value);
                setPage(1);
              }}
              className="enqu-panel-input"
              style={{ minWidth: '240px', flex: 1 }}
            />

            <span className="tabs" style={{ margin: 0, display: 'inline-flex', flexWrap: 'wrap' }}>
              {[
                { id: 'all', label: `All Bots (${stats.totalBots})` },
                { id: 'active', label: `Active (${stats.activeInRoom})` },
                { id: 'top-winners', label: 'Winners' },
                { id: 'female', label: `Female (${stats.femaleCount})` },
                { id: 'male', label: `Male (${stats.maleCount})` }
              ].map(tab => (
                <button
                  key={tab.id}
                  type="button"
                  className={filterMode === tab.id ? 'on' : ''}
                  onClick={() => {
                    setFilterMode(tab.id as any);
                    setPage(1);
                  }}
                >
                  {tab.label}
                </button>
              ))}
            </span>
          </div>

          <div className="row" style={{ gap: '10px' }}>
            <span className="tr" style={{ fontSize: '13px', color: 'var(--mute)' }}>
              Demographics: <strong>{stats.femaleCount} Female</strong> / <strong>{stats.maleCount} Male</strong>
            </span>
          </div>
        </div>
      </div>

      {/* 4. Master-Detail Split Layout */}
      <div className="grid g2" style={{ alignItems: 'start' }}>
        {/* Left: Bots Table */}
        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          <div className="wrap" style={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
            <table className="enqu-table" style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  <th style={{ textAlign: 'left', padding: '12px 14px' }}>Code</th>
                  <th style={{ textAlign: 'left', padding: '12px 14px' }}>Bot Identity &amp; Phone</th>
                  <th style={{ textAlign: 'center', padding: '12px 14px' }}>Gender</th>
                  <th style={{ textAlign: 'center', padding: '12px 14px' }}>Room 10 Status</th>
                  <th style={{ textAlign: 'right', padding: '12px 14px' }}>Wins</th>
                  <th style={{ textAlign: 'right', padding: '12px 14px' }}>Won (ETB)</th>
                  <th style={{ textAlign: 'center', padding: '12px 14px' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {isLoading ? (
                  <tr>
                    <td colSpan={7} style={{ textAlign: 'center', padding: '36px', color: 'var(--mute)' }}>
                      🔄 Fetching live bot roster and engine telemetry...
                    </td>
                  </tr>
                ) : paginatedBots.length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ textAlign: 'center', padding: '36px', color: 'var(--mute)' }}>
                      No bot accounts match your current filter criteria.
                    </td>
                  </tr>
                ) : (
                  paginatedBots.map(b => {
                    const isSelected = selectedBot?.id === b.id;

                    return (
                      <tr
                        key={b.id}
                        onClick={() => setSelectedBotId(b.id)}
                        className={isSelected ? 'sel' : ''}
                        style={{
                          cursor: 'pointer',
                          background: isSelected ? 'var(--chip)' : undefined,
                          transition: 'background 0.12s ease'
                        }}
                      >
                        <td style={{ padding: '12px 14px', fontFamily: 'monospace', fontSize: '12.5px', color: 'var(--mute)' }}>
                          {b.botCode}
                        </td>

                        <td style={{ padding: '12px 14px' }}>
                          <div className="row" style={{ flexWrap: 'nowrap', gap: '10px', alignItems: 'center' }}>
                            <span
                              className="av2"
                              style={{
                                width: '34px',
                                height: '34px',
                                borderRadius: '50%',
                                background: b.gender === 'female' ? '#fdf2f8' : '#eff6ff',
                                color: b.gender === 'female' ? '#db2777' : '#2563eb',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                fontWeight: 700,
                                fontSize: '12px',
                                flexShrink: 0
                              }}
                            >
                              {ini(b.name)}
                            </span>
                            <div>
                              <div style={{ fontWeight: 700, color: 'var(--ink)', fontSize: '14px' }}>
                                {b.name}
                              </div>
                              <div className="tr" style={{ fontSize: '12px', color: 'var(--mute)' }}>
                                {b.phone}
                              </div>
                            </div>
                          </div>
                        </td>

                        <td style={{ textAlign: 'center', padding: '12px 14px' }}>
                          <span
                            style={{
                              fontSize: '11px',
                              fontWeight: 700,
                              padding: '2px 8px',
                              borderRadius: '10px',
                              background: b.gender === 'female' ? '#fce7f3' : '#dbeafe',
                              color: b.gender === 'female' ? '#9d174d' : '#1e40af'
                            }}
                          >
                            {b.gender === 'female' ? 'Female' : 'Male'}
                          </span>
                        </td>

                        <td style={{ textAlign: 'center', padding: '12px 14px' }}>
                          {b.isSeated ? (
                            <span
                              className="b ok"
                              style={{
                                fontSize: '11.5px',
                                padding: '3px 8px',
                                borderRadius: '12px',
                                background: '#ecfdf5',
                                color: '#065f46',
                                fontWeight: 700,
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px'
                              }}
                            >
                              <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: '#10b981' }} />
                              Seated (Card #{b.activeCartelaId || '—'})
                            </span>
                          ) : (
                            <span
                              style={{
                                fontSize: '11.5px',
                                padding: '3px 8px',
                                borderRadius: '12px',
                                background: '#f1f5f9',
                                color: '#64748b',
                                fontWeight: 600
                              }}
                            >
                              Standby Pool
                            </span>
                          )}
                        </td>

                        <td
                          style={{
                            textAlign: 'right',
                            padding: '12px 14px',
                            fontWeight: 700,
                            color: b.totalWins > 0 ? '#d97706' : 'var(--ink)'
                          }}
                        >
                          {b.totalWins}
                        </td>

                        <td
                          style={{
                            textAlign: 'right',
                            padding: '12px 14px',
                            fontWeight: 600,
                            color: b.totalWonAmount > 0 ? '#16a34a' : 'var(--mute)'
                          }}
                        >
                          {b.totalWonAmount > 0 ? `ETB ${fmt(b.totalWonAmount)}` : '0.00'}
                        </td>

                        <td style={{ textAlign: 'center', padding: '12px 14px' }}>
                          <button
                            type="button"
                            className="enqu-btn-secondary"
                            onClick={e => {
                              e.stopPropagation();
                              setSelectedBotId(b.id);
                            }}
                            style={{ padding: '3px 10px', fontSize: '12px' }}
                          >
                            Dossier
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <div className="row" style={{ justifyContent: 'space-between', padding: '12px 16px', borderTop: '1px solid var(--line)' }}>
            <span className="tr" style={{ fontSize: '13px', color: 'var(--mute)' }}>
              Showing {totalCount > 0 ? Math.min((page - 1) * limit + 1, totalCount) : 0} to {Math.min(page * limit, totalCount)} of {totalCount} authentic bots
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
              <button
                type="button"
                className="enqu-btn-secondary"
                disabled={page >= totalPages}
                onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                style={{ padding: '4px 10px', fontSize: '12px', opacity: page >= totalPages ? 0.5 : 1 }}
              >
                Next
              </button>
            </div>
          </div>
        </div>

        {/* Right: Bot Dossier */}
        {selectedBot ? (
          <div className="card" style={{ padding: '18px 20px', position: 'sticky', top: '16px' }}>
            <div className="row" style={{ flexWrap: 'nowrap', gap: '12px', alignItems: 'center', marginBottom: '16px' }}>
              <span
                className="av2 big"
                style={{
                  width: '50px',
                  height: '50px',
                  borderRadius: '50%',
                  background: selectedBot.gender === 'female' ? '#fdf2f8' : '#eff6ff',
                  color: selectedBot.gender === 'female' ? '#db2777' : '#2563eb',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontWeight: 800,
                  fontSize: '18px',
                  flexShrink: 0
                }}
              >
                {ini(selectedBot.name)}
              </span>

              <div style={{ flex: 1 }}>
                <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 800, color: 'var(--ink)' }}>
                  {selectedBot.name}
                </h3>
                <div className="tr" style={{ fontSize: '13px', color: 'var(--mute)' }}>
                  {selectedBot.botCode} · {selectedBot.phone}
                </div>
              </div>

              <span
                style={{
                  fontSize: '11.5px',
                  padding: '3px 10px',
                  borderRadius: '12px',
                  fontWeight: 700,
                  background: selectedBot.isSeated ? '#ecfdf5' : '#f1f5f9',
                  color: selectedBot.isSeated ? '#065f46' : '#64748b'
                }}
              >
                {selectedBot.status}
              </span>
            </div>

            <div className="two" style={{ gap: '10px', marginBottom: '16px' }}>
              <div className="card" style={{ background: 'var(--panel)', padding: '12px 14px' }}>
                <div className="lab" style={{ fontSize: '11.5px', color: 'var(--mute)' }}>Cumulative Wins</div>
                <div className="val" style={{ margin: '4px 0', fontSize: '20px', fontWeight: 800, color: '#f59e0b' }}>
                  {selectedBot.totalWins}
                </div>
                <div className="tr" style={{ fontSize: '11px', color: 'var(--mute)' }}>Neon DB Rounds</div>
              </div>

              <div className="card" style={{ background: 'var(--panel)', padding: '12px 14px' }}>
                <div className="lab" style={{ fontSize: '11.5px', color: 'var(--mute)' }}>Total Won Amount</div>
                <div className="val" style={{ margin: '4px 0', fontSize: '20px', fontWeight: 800, color: '#2e9e4f' }}>
                  ETB {fmt(selectedBot.totalWonAmount)}
                </div>
                <div className="tr" style={{ fontSize: '11px', color: 'var(--mute)' }}>Net Round Payout</div>
              </div>

              <div className="card" style={{ background: 'var(--panel)', padding: '12px 14px' }}>
                <div className="lab" style={{ fontSize: '11.5px', color: 'var(--mute)' }}>Active Cartela</div>
                <div className="val" style={{ margin: '4px 0', fontSize: '20px', fontWeight: 800, color: 'var(--ink)' }}>
                  {selectedBot.activeCartelaId ? `#${selectedBot.activeCartelaId}` : '—'}
                </div>
                <div className="tr" style={{ fontSize: '11px', color: 'var(--mute)' }}>Room 10 Assignment</div>
              </div>

              <div className="card" style={{ background: 'var(--panel)', padding: '12px 14px' }}>
                <div className="lab" style={{ fontSize: '11.5px', color: 'var(--mute)' }}>Current Round</div>
                <div className="val" style={{ margin: '4px 0', fontSize: '20px', fontWeight: 800, color: 'var(--ink)' }}>
                  {selectedBot.activeRoundNumber ? `R-${selectedBot.activeRoundNumber}` : 'Standby'}
                </div>
                <div className="tr" style={{ fontSize: '11px', color: 'var(--mute)' }}>Engine Status</div>
              </div>
            </div>

            <div style={{ borderTop: '1px solid var(--line)', paddingTop: '14px' }}>
              <h4
                style={{
                  margin: '0 0 10px',
                  fontSize: '13.5px',
                  fontWeight: 700,
                  color: 'var(--ink)',
                  textTransform: 'uppercase',
                  letterSpacing: '0.5px'
                }}
              >
                Bot Profile &amp; Demographics
              </h4>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '13px' }}>
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--mute)' }}>System ID</span>
                  <span style={{ fontFamily: 'monospace', fontWeight: 700, color: 'var(--ink)' }}>{selectedBot.id}</span>
                </div>

                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--mute)' }}>Demographic Gender</span>
                  <span style={{ fontWeight: 700, color: selectedBot.gender === 'female' ? '#db2777' : '#2563eb' }}>
                    {selectedBot.gender === 'female' ? 'Female 🌸' : 'Male ⚡'}
                  </span>
                </div>

                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--mute)' }}>Telecom Prefix</span>
                  <span style={{ fontWeight: 600, color: 'var(--ink)' }}>
                    {selectedBot.phone.startsWith('09') ? 'Ethio Telecom (09xx)' : 'Safaricom (07xx)'}
                  </span>
                </div>

                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--mute)' }}>Designated Arena</span>
                  <span style={{ fontWeight: 600, color: 'var(--ink)' }}>Room 10 (10 ETB Starter)</span>
                </div>

                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--mute)' }}>Multi-Room Isolation</span>
                  <span style={{ fontWeight: 700, color: '#10b981' }}>Rooms 20, 50, 100 Strictly Human Only</span>
                </div>

                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--mute)' }}>Database Footprint</span>
                  <span style={{ fontWeight: 600, color: 'var(--ink)' }}>Zero-DB in Lobby (In-Memory Roster)</span>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="card" style={{ display: 'grid', placeItems: 'center', minHeight: '300px', color: 'var(--mute)' }}>
            Select a bot profile to view their live dossier.
          </div>
        )}
      </div>
    </div>
  );
};

export default BotAccountsDesk;
