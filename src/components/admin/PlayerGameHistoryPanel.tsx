import React, { useEffect, useState } from 'react';
import { fetchPlayerGameHistory } from '../../services/adminPlayerRead.ts';
import type { PlayerGameFilter, PlayerHistoryPage } from '../../types/adminPlayer.ts';

export const formatPlayerMoney = (value: number) => Number(value || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const colors = { Bingo: ['#dbeafe', '#1e40af'], Keno: ['#dcfce7', '#166534'], Aviator: ['#fce7f3', '#9d174d'] };

interface Props {
  playerId: string;
  loadPage?: typeof fetchPlayerGameHistory;
}
export function PlayerGameHistoryPanel({ playerId, loadPage = fetchPlayerGameHistory }: Props) {
  const [filter, setFilter] = useState<PlayerGameFilter>('all');
  const [cursors, setCursors] = useState<Array<string | null>>([null]);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ key: string; page: PlayerHistoryPage } | null>(null);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  const cursor = cursors[cursors.length - 1];
  const key = JSON.stringify([playerId, filter, cursor, revision]);
  const page = result?.key === key ? result.page : null;
  const error = failure?.key === key ? failure.message : null;
  const loading = !page && !error;
  useEffect(() => {
    const controller = new AbortController();
    let current = true;
    loadPage(playerId, filter, cursor, controller.signal).then(data => {
      if (current && !controller.signal.aborted) setResult({ key, page: data });
    }).catch(reason => {
      if (current && !controller.signal.aborted) setFailure({ key, message: reason instanceof Error ? reason.message : 'Could not load game history.' });
    });
    return () => { current = false; controller.abort(); };
  }, [key, playerId, filter, cursor, loadPage]);

  return <section className="player-game-history" aria-label="Player game history" aria-busy={loading}>
    <div className="tabs" aria-label="Filter game history" style={{ display: 'flex', flexWrap: 'wrap', marginBottom: 10, gap: 6 }}>
      {(['all', 'Bingo', 'Keno', 'Aviator'] as const).map(game => <button key={game} type="button"
        aria-pressed={filter === game} className={filter === game ? 'on' : ''}
        onClick={() => { setFilter(game); setCursors([null]); }}>
        {game === 'all' ? 'All games' : game}
      </button>)}
      <button type="button" onClick={() => { setCursors([null]); setRevision(n => n + 1); }}>Refresh history</button>
    </div>
    {loading && <p role="status">Loading {filter === 'all' ? 'game' : filter} history…</p>}
    {error && <div role="alert" style={{ padding: 12, border: '1px solid #dc2626', borderRadius: 8 }}>
      <p>{error}</p><button type="button" onClick={() => setRevision(n => n + 1)}>Retry history</button>
    </div>}
    {page && <>
      <p role="status" style={{ color: 'var(--mute)', fontSize: 12 }}>
        {page.totalCount.toLocaleString('en-US')} {filter === 'all' ? 'entries' : `${filter} entries`} · Page {cursors.length} · Includes refunded and cancelled history
      </p>
      <div className="player-history-table" role="region" aria-label="Scrollable game history" tabIndex={0} style={{ overflowX: 'auto', maxWidth: '100%' }}>
        <table style={{ minWidth: 650, width: '100%' }}>
          <thead><tr><th>Game</th><th>Date (EAT)</th><th>Room / Round</th><th>Stake</th><th>Entry</th><th>Result / payout</th></tr></thead>
          <tbody>{page.items.length === 0 ? <tr><td colSpan={6} style={{ textAlign: 'center', padding: 16 }}>
            No {filter === 'all' ? '' : `${filter} `}game history for this player.
          </td></tr> : page.items.map(item => {
            const palette = colors[item.gameType] || colors.Bingo;
            const won = item.status === 'won' || item.status === 'cashed_out';
            const funding = item.funding === 'mixed' ? 'Cash + bonus' : item.funding === 'bonus' ? 'Bonus'
              : item.funding === 'cash' ? 'Cash' : item.hasBonusFunding || item.isBonus ? 'Bonus involved · split unavailable' : 'Funding unavailable';
            return <tr key={item.id}>
              <td><span className="b" style={{ background: palette[0], color: palette[1], fontSize: 11 }}>{item.gameType.toUpperCase()}</span></td>
              <td>{item.date}</td><td>{item.roomOrRound}</td>
              <td style={{ whiteSpace: 'nowrap' }}>ETB {formatPlayerMoney(item.stake)}<div style={{ fontSize: 11, color: 'var(--mute)' }}>{funding}</div></td>
              <td>{item.entryDetail}{item.gameType === 'Aviator' && item.realDeducted != null && item.bonusDeducted != null && item.funding !== 'unknown'
                && <div style={{ fontSize: 11, color: 'var(--mute)' }}>Cash {formatPlayerMoney(item.realDeducted)} · Bonus {formatPlayerMoney(item.bonusDeducted)}</div>}</td>
              <td style={{ color: won ? '#238345' : 'inherit', fontWeight: 700 }}>{item.resultLabel}
                {won && item.payoutKnown !== false && <div style={{ fontSize: 12 }}>Payout ETB {formatPlayerMoney(item.payoutAmount)}</div>}
                {won && item.payoutKnown === false && <div style={{ fontSize: 11, color: 'var(--mute)' }}>Payout not linked to this ticket</div>}
              </td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      <div className="player-history-cards" aria-label="Game history cards">
        {page.items.length === 0 && <p>No {filter === 'all' ? '' : `${filter} `}game history for this player.</p>}
        {page.items.map(item => {
          const palette = colors[item.gameType] || colors.Bingo;
          const won = item.status === 'won' || item.status === 'cashed_out';
          const funding = item.funding === 'mixed' ? 'Cash + bonus' : item.funding === 'bonus' ? 'Bonus'
            : item.funding === 'cash' ? 'Cash' : item.hasBonusFunding || item.isBonus ? 'Bonus involved · split unavailable' : 'Funding unavailable';
          return <article key={item.id} className="player-history-card" aria-label={`${item.gameType} ${item.roomOrRound}`}>
            <div className="player-history-card-head"><b style={{ color: palette[1], background: palette[0], borderRadius: 6, padding: '3px 7px' }}>{item.gameType}</b><small>{item.date} · EAT</small></div>
            <div className="player-history-card-line"><b>{item.roomOrRound}</b><span>ETB {formatPlayerMoney(item.stake)}</span></div>
            <div className="player-history-card-line">{item.entryDetail}</div>
            <div className="player-history-card-line"><small>{funding}</small>
              {item.gameType === 'Aviator' && item.realDeducted != null && item.bonusDeducted != null && item.funding !== 'unknown'
                && <small>Cash {formatPlayerMoney(item.realDeducted)} · Bonus {formatPlayerMoney(item.bonusDeducted)}</small>}</div>
            <div className="player-history-card-line" style={{ color: won ? '#238345' : 'inherit' }}><b>{item.resultLabel}</b>
              {won && item.payoutKnown !== false && <b>Payout ETB {formatPlayerMoney(item.payoutAmount)}</b>}
              {won && item.payoutKnown === false && <small>Payout not linked to this ticket</small>}</div>
          </article>;
        })}
      </div>
    </>}
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
      <button type="button" disabled={loading || cursors.length === 1} onClick={() => setCursors(values => values.slice(0, -1))}>Newer page</button>
      <button type="button" disabled={loading || !page?.nextCursor} onClick={() => { if (page?.nextCursor) setCursors(values => [...values, page.nextCursor]); }}>Older page</button>
    </div>
  </section>;
}
