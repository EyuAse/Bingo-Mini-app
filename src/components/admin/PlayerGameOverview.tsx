import React from 'react';
import type { GameStatsBreakdown } from '../../types/adminPlayer.ts';
import { formatPlayerMoney } from './PlayerGameHistoryPanel.tsx';

interface Props {
  bingoStats?: GameStatsBreakdown;
  kenoStats?: GameStatsBreakdown;
  aviatorStats?: GameStatsBreakdown;
  unclassifiedWinAmount?: number;
  unclassifiedWinCreditsCount?: number;
}
export function PlayerGameOverview(props: Props) {
  const rows = [['Bingo', props.bingoStats, 'tickets', 'wins'], ['Keno', props.kenoStats, 'tickets', 'wins'],
    ['Aviator', props.aviatorStats, 'bets', 'cashouts']] as const;
  return <>
    {rows.map(([game, stats, entries, wins]) => <div className="lg" key={game} style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: '4px 12px' }}>
      <span style={{ color: 'var(--mute)' }}>{game} played</span>
      <b style={{ overflowWrap: 'anywhere' }}>{stats
        ? `${stats.gamesCount.toLocaleString('en-US')} ${stats.gamesCount === 1 ? entries.slice(0, -1) : entries} · ${stats.winsCount.toLocaleString('en-US')} ${stats.winsCount === 1 ? wins.slice(0, -1) : wins} · ETB ${formatPlayerMoney(stats.totalStaked)}`
        : 'Breakdown unavailable — update the backend'}</b>
    </div>)}
    {!!props.unclassifiedWinCreditsCount && <div role="note" style={{ padding: 10, borderRadius: 8, background: '#fef3c7', color: '#78350f', fontSize: 12 }}>
      Unclassified completed win credits: {props.unclassifiedWinCreditsCount} · ETB {formatPlayerMoney(props.unclassifiedWinAmount || 0)}. Included in total won; not assigned to Bingo.
    </div>}
    <p style={{ color: 'var(--mute)', fontSize: 11 }}>Stakes include accepted live bets and cash/bonus funding. Refunded and cancelled stakes are excluded. Won amounts are gross completed credits, not player profit.</p>
  </>;
}
