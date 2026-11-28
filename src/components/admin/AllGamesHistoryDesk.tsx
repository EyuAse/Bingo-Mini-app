import React, { useState, useEffect, useCallback } from 'react';
import { apiClient } from '../../services/apiClient.ts';
import { EnquDeskHeader } from './EnquDeskHeader.tsx';

const fmt = (n: number | string) =>
  Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const AllGamesHistoryDesk: React.FC = () => {
  const [activeGame, setActiveGame] = useState<'bingo' | 'keno'>('bingo');
  const [roomFilter, setRoomFilter] = useState<'all' | 'room-10' | 'room-20' | 'room-50' | 'room-100'>('all');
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
    combinedGgr: 0
  });

  const loadRounds = useCallback(async () => {
    try {
      setLoading(true);
      const res = await apiClient.admin.rewards.getAllGamesRounds({
        game: activeGame,
        room: activeGame === 'bingo' ? roomFilter : undefined,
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
      setLoading(false);
    }
  }, [activeGame, roomFilter, search, page]);

  useEffect(() => {
    void loadRounds();
  }, [loadRounds]);

  return (
    <div className="enqu-dashboard-main">
      <EnquDeskHeader
        title="All Games History"
        subtitle="Industry-standard casino round audit across 75-Ball Bingo & 80-Ball Fast Keno"
        badge="Live Audit"
      />

      <div className="top" style={{ marginBottom: '16px' }}>
        <div>
          <h1 style={{ margin: 0, fontSize: '24px', fontWeight: 800, color: 'var(--ink)' }}>
            🎮 All Games History &amp; Round Ledger
          </h1>
          <p style={{ margin: '4px 0 0', fontSize: '13.5px', color: 'var(--mute)' }}>
            Dedicated real-time audit of settled Bingo rounds and Provably Fair Fast Keno draws.
          </p>
        </div>
        <button type="button" className="enqu-btn-secondary" onClick={() => void loadRounds()}>
          🔄 Refresh Rounds
        </button>
      </div>

      {/* 4 Casino KPI Cards */}
      <div className="grid g4" style={{ marginBottom: '16px' }}>
        <div className="card d">
          <div className="lab">Combined Casino GGR</div>
          <div className="val">ETB {fmt(kpis.combinedGgr)}</div>
          <div className="tr">Bingo Fee + Keno Net Margin</div>
        </div>
        <div className="card">
          <div className="lab">🍋 Bingo Volume ({kpis.bingoRounds.toLocaleString('en-US')} rounds)</div>
          <div className="val">ETB {fmt(kpis.bingoPot)}</div>
          <div className="tr">House Fee: ETB {fmt(kpis.bingoFee)} · Paid: ETB {fmt(kpis.bingoPayout)}</div>
        </div>
        <div className="card">
          <div className="lab">🎱 Fast Keno ({kpis.kenoRounds.toLocaleString('en-US')} rounds)</div>
          <div className="val">ETB {fmt(kpis.kenoWagered)}</div>
          <div className="tr">{kpis.kenoTickets.toLocaleString('en-US')} tickets · Paid: ETB {fmt(kpis.kenoPayout)}</div>
        </div>
        <div className="card">
          <div className="lab">Fast Keno House GGR</div>
          <div className="val" style={{ color: kpis.kenoGgr >= 0 ? '#059669' : '#dc2626' }}>
            ETB {fmt(kpis.kenoGgr)}
          </div>
          <div className="tr">Target 20% House Edge (80% RTP)</div>
        </div>
      </div>

      {/* Game Switcher + Filters */}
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
          </div>

          <input
            type="text"
            placeholder={activeGame === 'bingo' ? 'Search round #, winner, or room...' : 'Search round #, seed hash, or status...'}
            className="enqu-panel-input"
            style={{ minWidth: '230px', flex: '1 1 260px' }}
            value={search}
            onChange={e => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
        </div>

        {activeGame === 'bingo' && (
          <div className="row" style={{ gap: '6px', flexWrap: 'wrap', marginTop: '12px', paddingTop: '10px', borderTop: '1px solid var(--line)' }}>
            <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--mute)', marginRight: '4px' }}>ROOM:</span>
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
                        <span className="b ok">{r.phase}</span>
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
                  <th>Tickets</th>
                  <th>Drawn Balls (20)</th>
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
                      No Fast Keno rounds recorded yet.
                    </td>
                  </tr>
                ) : (
                  rounds.map(r => (
                    <tr key={r.id}>
                      <td style={{ fontWeight: 800, fontFamily: 'monospace' }}>#{r.roundNumber}</td>
                      <td>{r.ticketsCount}</td>
                      <td style={{ fontFamily: 'monospace', fontSize: '11.5px', maxWidth: '220px', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {Array.isArray(r.drawnNumbers) && r.drawnNumbers.length > 0
                          ? r.drawnNumbers.slice(0, 10).join(', ') + (r.drawnNumbers.length > 10 ? '…' : '')
                          : '—'}
                      </td>
                      <td style={{ textAlign: 'right', fontWeight: 700 }}>ETB {fmt(r.totalWagered)}</td>
                      <td style={{ textAlign: 'right', color: '#2563eb', fontWeight: 700 }}>ETB {fmt(r.totalPayout)}</td>
                      <td style={{ textAlign: 'right', fontWeight: 800, color: r.houseGgr >= 0 ? '#059669' : '#dc2626' }}>
                        ETB {fmt(r.houseGgr)}
                      </td>
                      <td style={{ fontFamily: 'monospace', fontSize: '11.5px', color: 'var(--mute)' }}>{r.seedHash}</td>
                      <td>
                        <span className="b ok">{r.status}</span>
                      </td>
                      <td style={{ fontSize: '12px', color: 'var(--mute)' }}>
                        {r.timestamp ? new Date(r.timestamp).toLocaleString() : '—'}
                      </td>
                    </tr>
                  ))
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
