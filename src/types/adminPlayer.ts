export type PlayerGameType = 'Bingo' | 'Keno' | 'Aviator';
export type PlayerGameFilter = 'all' | PlayerGameType;
export interface GameStatsBreakdown {
  gamesCount: number;
  historyCount?: number;
  winsCount: number;
  winCreditsCount?: number;
  totalStaked: number;
  totalWon: number;
  netResult: number;
}
export interface PlayerGameHistoryItem {
  id: string;
  gameType: PlayerGameType;
  date: string;
  createdAtMs: number;
  createdAt?: string;
  roomOrRound: string;
  stake: number;
  entryDetail: string;
  resultLabel: string;
  payoutAmount: number;
  payoutKnown?: boolean;
  status: string;
  isBonus?: boolean;
  hasBonusFunding?: boolean;
  funding?: 'cash' | 'bonus' | 'mixed' | 'unknown';
  roundNumber?: string | null;
  slotIndex?: number | null;
  cashoutMultiplier?: number | null;
  cashedOutAt?: string | null;
  realDeducted?: number | null;
  bonusDeducted?: number | null;
}
export interface PlayerHistoryPage {
  success: true;
  items: PlayerGameHistoryItem[];
  totalCount: number;
  nextCursor: string | null;
}
