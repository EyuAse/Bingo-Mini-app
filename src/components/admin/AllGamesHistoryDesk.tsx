import React, { useState, useEffect, useCallback } from 'react';
import { apiClient } from '../../services/apiClient.ts';
import { EnquDeskHeader } from './EnquDeskHeader.tsx';

const fmt = (n: number | string) =>
  Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const AllGamesHistoryDesk: React.FC = () => {
  const [activeGame, setActiveGame] = useState<'bingo' | 'keno' | 'aviator'>('bingo');
  const [roomFilter, setRoomFilter] = useState<'all' | 'room-10' | 'room-20' | 'room-50' | 'room-100'>('all');
  const [timeframe, setTimeframe] = useState<'today' | '24h' | 'week' | 'month' | 'all'>('all');
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'settled' | 'active'>('all');
  const [autoRefresh, setAutoRefresh] = useState<boolean>(false);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [rounds, setRounds] = useState<any[]>([]);
  const [pagination, setPagination] = useState({ total: 0, totalPages: 1 });
  const [kpis, setKpis] = useState({
    bingoRounds: 0,
    bingoPot: 0,
    bingoFee: 0,
    bingoPayout: 0,
    kenoRounds: 0,
    kenoWagered: 0,
    kenoPayout: 0,
    kenoTickets: 0,
    kenoGgr: 0,
    aviatorRounds: 0,
    aviatorWagered: 0,
    aviatorPayout: 0,
    aviatorBets: 0,
    aviatorGgr: 0,
    combinedGgr: 0
  });

  const loadRounds = useCallback(async (silent = false) => {
    try {
      if (!silent) setLoading(true);
      const res = await apiClient.admin.rewards.getAllGamesRounds({
        game: activeGame,
        room: activeGame === 'bingo' ? roomFilter : undefined,
        timeframe,
        from: fromDate || undefined,
        to: toDate || undefined,
        status: statusFilter,
        search: search.trim() || undefined,
        page,
        limit: 15
      });
      if (res?.success) {
        setRounds(res.rounds || []);
        if (res.kpis) setKpis(res.kpis);
        if (res.pagination) setPagination(res.pagination);
      }
    } catch (err) {
      console.error('Failed to load all games history:', err);
    } finally {
      if (!silent) setLoading(false);
    }
  }, [activeGame, roomFilter, timeframe, fromDate, toDate, statusFilter, search, page]);

  useEffect(() => {
    void loadRounds(false);
  }, [loadRounds]);

  useEffect(() => {
    if (!autoRefresh) return;
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadRounds(true);
      }
    }, 15000);
    return () => clearInterval(id);
  }, [autoRefresh, loadRounds]);

  return (
    <div className="enqu-dashboard-main">
      <EnquDeskHeader
        title="All Games History"
        subtitle="Industry-standard casino round audit across 75-Ball Bingo, 80-Ball Fast Keno & Aviator"
        badge={autoRefresh ? 'Live 15s' : 'Live Audit'}
      />

      <div className="top" style={{ marginBottom: '16px', flexWrap: 'wrap' }}>
        <div>
          <h1 style={{ margin: 0, fontSize: '24px', fontWeight: 800, color: 'var(--ink)' }}>
            🎮 All Games History &amp; Round Ledger
          </h1>
          <p style={{ margin: '4px 0 0', fontSize: '13.5px', color: 'var(--mute)' }}>
            Dedicated real-time audit of Bingo rounds, Provably Fair Fast Keno draws, and Aviator crash flights.
          </p>
        </div>
        <div className="row" style={{ gap: '8px' }}>
          <button
            type="button"
            className="enqu-btn-secondary"
            style={{
              background: autoRefresh ? '#ecfdf5' : undefined,
              color: autoRefresh ? '#065f46' : undefined,
              borderColor: autoRefresh ? '#10b981' : undefined
            }}
            onClick={() => setAutoRefresh(v => !v)}
          >
            {autoRefresh ? '🟢 Live 15s ON' : '⚪ Live 15s OFF'}
          </button>
          <button type="button" className="enqu-btn-secondary" onClick={() => void loadRounds(false)}>
            🔄 Refresh Rounds
          </button>
        </div>
      </div>

      {/* 4 Casino KPI Cards (scoped to selected time window) */}
      <div className="grid g4" style={{ marginBottom: '16px' }}>
        <div className="card d">
          <div className="lab">Combined Casino GGR</div>
          <div className="val">ETB {fmt(kpis.combinedGgr)}</div>
          <div className="tr">Bingo Fee + Keno GGR + Aviator GGR</div>
        </div>
        <div className="card">
          <div className="lab">🍋 Bingo ({kpis.bingoRounds.toLocaleString('en-US')} rounds)</div>
          <div className="val">ETB {fmt(kpis.bingoPot)}</div>
          <div className="tr">Fee: ETB {fmt(kpis.bingoFee)} · Paid: ETB {fmt(kpis.bingoPayout)}</div>
        </div>
        <div className="card">
          <div className="lab">🎱 Fast Keno ({kpis.kenoRounds.toLocaleString('en-US')} rounds)</div>
          <div className="val">ETB {fmt(kpis.kenoWagered)}</div>
          <div className="tr">
            {kpis.kenoTickets.toLocaleString('en-US')} tickets · GGR:{' '}
            <span style={{ color: kpis.kenoGgr >= 0 ? '#059669' : '#dc2626', fontWeight: 700 }}>
              ETB {fmt(kpis.kenoGgr)}
            </span>
          </div>
        </div>
        <div className="card">
          <div className="lab">✈️ Aviator ({kpis.aviatorRounds.toLocaleString('en-US')} rounds)</div>
          <div className="val">ETB {fmt(kpis.aviatorWagered)}</div>
          <div className="tr">
            {kpis.aviatorBets.toLocaleString('en-US')} bets · GGR:{' '}
            <span style={{ color: kpis.aviatorGgr >= 0 ? '#059669' : '#dc2626', fontWeight: 700 }}>
              ETB {fmt(kpis.aviatorGgr)}
            </span>
          </div>
        </div>
      </div>

      {/* Game Switcher + Time/Date + Status + Search Filters */}
      <div className="card filter-ribbon-card" style={{ marginBottom: '16px', padding: '14px 16px' }}>
        <div className="row" style={{ justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
          <div className="tabs" style={{ margin: 0 }}>
            <button
              type="button"
              className={activeGame === 'bingo' ? 'on' : ''}
              onClick={() => {
                setActiveGame('bingo');
                setPage(1);
              }}
            >
              🍋 Bingo Rounds ({kpis.bingoRounds.toLocaleString('en-US')})
            </button>
            <button
              type="button"
              className={activeGame === 'keno' ? 'on' : ''}
              onClick={() => {
                setActiveGame('keno');
                setPage(1);
              }}
            >
              🎱 Fast Keno Rounds ({kpis.kenoRounds.toLocaleString('en-US')})
            </button>
            <button
              type="button"
              className={activeGame === 'aviator' ? 'on' : ''}
              onClick={() => {
                setActiveGame('aviator');
                setPage(1);
              }}
            >
              ✈️ Aviator Rounds ({kpis.aviatorRounds.toLocaleString('en-US')})
            </button>
          </div>

          <input
            type="text"
            placeholder={
              activeGame === 'bingo'
                ? 'Search round #, winner, or room...'
                : activeGame === 'aviator'
                  ? 'Search round #, crash multiplier, or seed hash...'
                  : 'Search round #, seed hash, or status...'
            }
            className="enqu-panel-input"
            style={{ minWidth: '220px', flex: '1 1 250px' }}
            value={search}
            onChange={e => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
        </div>

        {/* Date / Timeframe Presets & Custom Date Pickers */}
        <div className="row" style={{ justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap', marginTop: '12px', paddingTop: '10px', borderTop: '1px solid var(--line)' }}>
          <div className="row" style={{ gap: '6px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--mute)', marginRight: '2px' }}>TIME:</span>
            {([
              { id: 'today', label: 'Today' },
              { id: '24h', label: '24h' },
              { id: 'week', label: '7 Days' },
              { id: 'month', label: '30 Days' },
              { id: 'all', label: 'All Time' }
            ] as const).map(tf => (
              <button
                key={tf.id}
                type="button"
                className="enqu-btn-secondary"
                style={{
                  padding: '4px 10px',
                  fontSize: '12px',
                  background: !fromDate && !toDate && timeframe === tf.id ? 'var(--ink)' : undefined,
                  color: !fromDate && !toDate && timeframe === tf.id ? '#fff' : undefined
                }}
                onClick={() => {
                  setFromDate('');
                  setToDate('');
                  setTimeframe(tf.id);
                  setPage(1);
                }}
              >
                {tf.label}
              </button>
            ))}
          </div>

          <div className="date-picker-row row" style={{ gap: '6px', flexWrap: 'wrap' }}>
            <input
              type="date"
              className="enqu-panel-input"
              style={{ padding: '4px 8px', fontSize: '12px' }}
              value={fromDate}
              onChange={e => {
                setFromDate(e.target.value);
                setPage(1);
              }}
            />
            <span style={{ fontSize: '12px', color: 'var(--mute)' }}>→</span>
            <input
              type="date"
              className="enqu-panel-input"
              style={{ padding: '4px 8px', fontSize: '12px' }}
              value={toDate}
              onChange={e => {
                setToDate(e.target.value);
                setPage(1);
              }}
            />
          </div>
        </div>

        {/* Status & Room Filters */}
        <div className="row" style={{ justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap', marginTop: '10px', paddingTop: '10px', borderTop: '1px solid var(--line)' }}>
          <div className="row" style={{ gap: '6px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--mute)', marginRight: '2px' }}>STATUS:</span>
            {([
              { id: 'all', label: 'All' },
              { id: 'settled', label: 'Settled / Ended' },
              { id: 'active', label: 'Active / Drawing' }
            ] as const).map(st => (
              <button
                key={st.id}
                type="button"
                className="enqu-btn-secondary"
                style={{
                  padding: '4px 10px',
                  fontSize: '12px',
                  background: statusFilter === st.id ? 'var(--ink)' : undefined,
                  color: statusFilter === st.id ? '#fff' : undefined
                }}
                onClick={() => {
                  setStatusFilter(st.id);
                  setPage(1);
                }}
              >
                {st.label}
              </button>
            ))}
          </div>

          {activeGame === 'bingo' && (
            <div className="row" style={{ gap: '6px', flexWrap: 'wrap' }}>
              <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--mute)', marginRight: '2px' }}>ROOM:</span>
              {[
                { id: 'all', label: 'All Rooms' },
                { id: 'room-10', label: '10 ETB' },
                { id: 'room-20', label: '20 ETB' },
                { id: 'room-50', label: '50 ETB' },
                { id: 'room-100', label: '100 ETB' }
              ].map(rm => (
                <button
                  key={rm.id}
                  type="button"
                  className="enqu-btn-secondary"
                  style={{
                    padding: '4px 10px',
                    fontSize: '12px',
                    background: roomFilter === rm.id ? 'var(--ink)' : undefined,
                    color: roomFilter === rm.id ? '#fff' : undefined
                  }}
                  onClick={() => {
                    setRoomFilter(rm.id as any);
                    setPage(1);
                  }}
                >
                  {rm.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Rounds Table */}
      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <div className="wrap">
          {activeGame === 'bingo' ? (
            <table className="enqu-table">
              <thead>
                <tr>
                  <th>Round</th>
                  <th>Room</th>
                  <th>Balls</th>
                  <th style={{ textAlign: 'right' }}>Total Pot</th>
                  <th style={{ textAlign: 'right' }}>House Fee</th>
                  <th style={{ textAlign: 'right' }}>Winner Payout</th>
                  <th>Winner / Cartela</th>
                  <th>Status</th>
                  <th>Timestamp</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={9} style={{ textAlign: 'center', padding: '32px', color: 'var(--mute)' }}>
                      🔄 Loading Bingo rounds...
                    </td>
                  </tr>
                ) : rounds.length === 0 ? (
                  <tr>
                    <td colSpan={9} style={{ textAlign: 'center', padding: '32px', color: 'var(--mute)' }}>
                      No Bingo rounds match this filter.
                    </td>
                  </tr>
                ) : (
                  rounds.map(r => (
                    <tr key={r.id}>
                      <td style={{ fontWeight: 800, fontFamily: 'monospace' }}>#{r.roundNumber}</td>
                      <td>
                        <span className="b">{String(r.roomId || 'room-10').replace('room-', '')} ETB</span>
                      </td>
                      <td>{r.drawnCount} balls</td>
                      <td style={{ textAlign: 'right', fontWeight: 700 }}>ETB {fmt(r.totalPot)}</td>
                      <td style={{ textAlign: 'right', color: '#059669', fontWeight: 700 }}>ETB {fmt(r.platformFee)}</td>
                      <td style={{ textAlign: 'right', color: '#2563eb', fontWeight: 800 }}>ETB {fmt(r.winnerPayout)}</td>
                      <td style={{ maxWidth: '180px', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        <strong>{r.winnerNames}</strong>{' '}
                        <span style={{ fontSize: '11.5px', color: 'var(--mute)' }}>({r.winnerCartelas})</span>
                      </td>
                      <td>
                        <span className={`b ${r.phase === 'playing' ? 'w' : 'ok'}`}>{r.phase}</span>
                      </td>
                      <td style={{ fontSize: '12px', color: 'var(--mute)' }}>
                        {r.timestamp ? new Date(r.timestamp).toLocaleString() : '—'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : activeGame === 'keno' ? (
            <table className="enqu-table">
              <thead>
                <tr>
                  <th>Round #</th>
                  <th>Tickets</th>
                  <th>Drawn Balls (All 20)</th>
                  <th style={{ textAlign: 'right' }}>Wagered</th>
                  <th style={{ textAlign: 'right' }}>Payout</th>
                  <th style={{ textAlign: 'right' }}>House GGR</th>
                  <th>Seed Hash</th>
                  <th>Status</th>
                  <th>Settled At</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={9} style={{ textAlign: 'center', padding: '32px', color: 'var(--mute)' }}>
                      🔄 Loading Fast Keno rounds...
                    </td>
                  </tr>
                ) : rounds.length === 0 ? (
                  <tr>
                    <td colSpan={9} style={{ textAlign: 'center', padding: '32px', color: 'var(--mute)' }}>
                      No Fast Keno rounds match this filter.
                    </td>
                  </tr>
                ) : (
                  rounds.map(r => (
                    <tr key={r.id}>
                      <td style={{ fontWeight: 800, fontFamily: 'monospace' }}>#{r.roundNumber}</td>
                      <td>{r.ticketsCount}</td>
                      <td style={{ whiteSpace: 'normal', minWidth: '270px', maxWidth: '340px' }}>
                        {Array.isArray(r.drawnNumbers) && r.drawnNumbers.length > 0 ? (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '3px' }}>
                            {r.drawnNumbers.map((num: number, idx: number) => (
                              <span
                                key={`${r.id}-${idx}-${num}`}
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  minWidth: '22px',
                                  height: '20px',
                                  padding: '0 4px',
                                  borderRadius: '6px',
                                  background: '#f1f5f9',
                                  border: '1px solid #cbd5e1',
                                  fontFamily: 'monospace',
                                  fontSize: '10.5px',
                                  fontWeight: 700,
                                  color: '#0f172a'
                                }}
                              >
                                {num}
                              </span>
                            ))}
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td style={{ textAlign: 'right', fontWeight: 700 }}>ETB {fmt(r.totalWagered)}</td>
                      <td style={{ textAlign: 'right', color: '#2563eb', fontWeight: 700 }}>ETB {fmt(r.totalPayout)}</td>
                      <td style={{ textAlign: 'right', fontWeight: 800, color: r.houseGgr >= 0 ? '#059669' : '#dc2626' }}>
                        ETB {fmt(r.houseGgr)}
                      </td>
                      <td style={{ fontFamily: 'monospace', fontSize: '11.5px', color: 'var(--mute)' }}>{r.seedHash}</td>
                      <td>
                        <span className={`b ${r.status === 'settled' ? 'ok' : 'w'}`}>{r.status}</span>
                      </td>
                      <td style={{ fontSize: '12px', color: 'var(--mute)' }}>
                        {r.timestamp ? new Date(r.timestamp).toLocaleString() : '—'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : (
            <table className="enqu-table">
              <thead>
                <tr>
                  <th>Round #</th>
                  <th>Crash Point</th>
                  <th>Bets</th>
                  <th style={{ textAlign: 'right' }}>Wagered</th>
                  <th style={{ textAlign: 'right' }}>Payout</th>
                  <th style={{ textAlign: 'right' }}>House GGR</th>
                  <th>Seed Hash</th>
                  <th>Status</th>
                  <th>Crashed At</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={9} style={{ textAlign: 'center', padding: '32px', color: 'var(--mute)' }}>
                      🔄 Loading Aviator rounds...
                    </td>
                  </tr>
                ) : rounds.length === 0 ? (
                  <tr>
                    <td colSpan={9} style={{ textAlign: 'center', padding: '32px', color: 'var(--mute)' }}>
                      No Aviator rounds match this filter.
                    </td>
                  </tr>
                ) : (
                  rounds.map(r => {
                    const cp = Number(r.crashPoint || 1);
                    const multColor = cp >= 10 ? '#9333ea' : cp >= 2 ? '#059669' : '#2563eb';
                    return (
                      <tr key={r.id}>
                        <td style={{ fontWeight: 800, fontFamily: 'monospace' }}>#{r.roundNumber}</td>
                        <td style={{ fontWeight: 800, fontFamily: 'monospace', color: multColor }}>
                          {cp.toFixed(2)}x
                        </td>
                        <td>{Number(r.betsCount || 0).toLocaleString('en-US')}</td>
                        <td style={{ textAlign: 'right', fontWeight: 700 }}>ETB {fmt(r.totalWagered)}</td>
                        <td style={{ textAlign: 'right', color: '#2563eb', fontWeight: 700 }}>ETB {fmt(r.totalPayout)}</td>
                        <td style={{ textAlign: 'right', fontWeight: 800, color: r.houseGgr >= 0 ? '#059669' : '#dc2626' }}>
                          ETB {fmt(r.houseGgr)}
                        </td>
                        <td style={{ fontFamily: 'monospace', fontSize: '11.5px', color: 'var(--mute)' }}>{r.seedHash}</td>
                        <td>
                          <span className={`b ${r.status === 'crashed' ? 'ok' : 'w'}`}>{r.status}</span>
                        </td>
                        <td style={{ fontSize: '12px', color: 'var(--mute)' }}>
                          {r.timestamp ? new Date(r.timestamp).toLocaleString() : '—'}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          )}
        </div>

        <div className="row" style={{ justifyContent: 'space-between', padding: '12px 16px', borderTop: '1px solid var(--line)' }}>
          <span style={{ fontSize: '12.5px', color: 'var(--mute)' }}>
            Total rounds: {pagination.total.toLocaleString('en-US')}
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
