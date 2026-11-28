/**
 * server/game/AviatorGameEngine.ts
 * Server-authoritative real-time Aviator Crash Engine.
 *
 * Isolation & Safety Guarantees:
 * - Zero edits to BingoGameEngine, KenoGameEngine, or PostgresWalletAdapter.
 * - Uses isolated AviatorWalletAdapter (AVIATOR_BET_ / AVIATOR_WIN_ / AVIATOR_REFUND_).
 * - Idle-Room DB Guard: writes 0 DB rows when a round has 0 real player bets.
 * - Startup Crash Recovery: refunds any orphaned active bets on server boot.
 * - Per-slot settlement mutex prevents double cashout or auto+manual race conditions.
 */

import { EventEmitter } from 'events';
import { query } from '../db.ts';
import { aviatorWalletAdapter } from '../db/AviatorWalletAdapter.ts';
import { evaluateGameAccess } from '../services/featureFlags.ts';
import {
  generateServerSeed,
  sha256Hex,
  computeCrashPoint,
  multiplierAtElapsedMs,
  computeCappedPayout
} from './aviatorMath.ts';

export type AviatorPhase = 'waiting' | 'flying' | 'crashed';
export type AviatorSlotIndex = 0 | 1;

export interface AviatorRealBet {
  id: string;
  roundId: string;
  roundNumber: number;
  userId: string;
  displayName: string;
  slotIndex: AviatorSlotIndex;
  betAmount: number;
  autoCashout: number | null;
  cashoutMultiplier: number | null;
  payoutAmount: number;
  realDeducted: number;
  bonusDeducted: number;
  referenceCode: string;
  status: 'active' | 'cashed_out' | 'lost' | 'refunded' | 'cancelled';
  createdAt: number;
}

export interface AviatorStandbyBet {
  id: string;
  av: [string, string];
  nm: string;
  bet: number;
  cashAt: number;
  x: number;
  win: number;
}

export interface AviatorFeedRow {
  id: string;
  av: [string, string];
  nm: string;
  bet: number;
  x: number;
  win: number;
  isMine?: boolean;
  slotIndex?: number;
}

export interface AviatorRoundHistoryItem {
  roundNumber: number;
  crashPoint: number;
  serverSeedHash: string;
  crashedAt: string;
}

const WAIT_DURATION_MS = 6000;
const CRASH_DISPLAY_MS = 2800;
const TICK_INTERVAL_MS = 80;

const STANDBY_AVATARS: [string, string][] = [
  ['🐶', '#3b3b3b'],
  ['🍕', '#555'],
  ['🪙', '#d99a1b'],
  ['🥇', '#c9a227'],
  ['👟', '#e9e9e9'],
  ['🐧', '#7a8a94'],
  ['🍺', '#444'],
  ['🦊', '#e8782a']
];

const DEFAULT_HISTORY: number[] = [
  1.89, 4.31, 1.62, 3.47, 1.70, 1.07, 1.02, 2.72, 1.00, 1.19,
  1.01, 17.82, 3.18, 5.67, 1.92, 1.07, 2.08, 1.71, 2.32, 2.03
];

export class AviatorGameEngine extends EventEmitter {
  private phase: AviatorPhase = 'waiting';
  private roundNumber: number = 1;
  private roundId: string = '';
  private roundPersisted: boolean = false;
  private serverSeed: string = '';
  private serverSeedHash: string = '';
  private clientSeed: string = 'lomi-aviator-public';
  private crashPoint: number = 2.0;

  private waitStartedAt: number = Date.now();
  private waitEndsAt: number = Date.now() + WAIT_DURATION_MS;
  private flyStartedAt: number = 0;
  private currentMultiplier: number = 1.0;

  private realBets: Map<string, AviatorRealBet> = new Map(); // key: `${userId}:${slotIndex}`
  private settlingKeys: Set<string> = new Set();
  private standbyBots: AviatorStandbyBet[] = [];
  private prevFeedSnapshot: AviatorFeedRow[] = [];
  private prevTotalBetsCount: number = 1755;
  private currentTotalBetsCount: number = 1755;
  private onlinePlayersDisplay: number = 584;

  private recentHistory: AviatorRoundHistoryItem[] = DEFAULT_HISTORY.map((m, idx) => ({
    roundNumber: 1000 - idx,
    crashPoint: m,
    serverSeedHash: '',
    crashedAt: new Date(Date.now() - idx * 20000).toISOString()
  }));

  private loopTimer: NodeJS.Timeout | null = null;
  private phaseTimeout: NodeJS.Timeout | null = null;
  private lastStandbyBroadcastAt: number = 0;
  private initialized: boolean = false;

  public async initializeFromDatabase(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;

    try {
      // 1. Recover & refund any orphaned active bets from an unexpected server restart
      const orphanRes = await query<any>(
        `SELECT b.id, b.round_id, b.round_number, b.user_id, b.bet_amount, b.real_deducted, b.bonus_deducted, b.reference_code
         FROM aviator_bets b
         WHERE b.status = 'active'`
      );

      if (orphanRes.rows.length > 0) {
        console.warn(`⚠️ [AviatorEngine] Found ${orphanRes.rows.length} orphaned active bets. Refunding safely...`);
        const affectedRounds = new Set<string>();
        for (const row of orphanRes.rows) {
          affectedRounds.add(row.round_id);
          const realAmt = parseFloat(row.real_deducted || '0');
          const bonusAmt = parseFloat(row.bonus_deducted || '0');
          const fallbackAmt = realAmt + bonusAmt > 0 ? realAmt : parseFloat(row.bet_amount || '0');
          await aviatorWalletAdapter.refundBet(
            row.user_id,
            realAmt + bonusAmt > 0 ? realAmt : fallbackAmt,
            bonusAmt,
            row.round_id,
            row.reference_code || row.id,
            Number(row.round_number || 0),
            'Server Restart Recovery'
          );
          await query(`UPDATE aviator_bets SET status = 'refunded', cashed_out_at = CURRENT_TIMESTAMP WHERE id = $1`, [row.id]);
        }
        for (const rid of affectedRounds) {
          await query(`UPDATE aviator_rounds SET status = 'cancelled', crashed_at = CURRENT_TIMESTAMP WHERE id = $1 AND status != 'crashed'`, [rid]);
        }
      }

      // 2. Load latest round number & recent crash history
      const maxRes = await query<{ max_num: string | null }>(`SELECT MAX(round_number) AS max_num FROM aviator_rounds`);
      const maxNum = parseInt(maxRes.rows[0]?.max_num || '0', 10) || 0;
      this.roundNumber = maxNum + 1;

      const histRes = await query<any>(
        `SELECT round_number, crash_point, server_seed_hash, crashed_at
         FROM aviator_rounds
         WHERE status = 'crashed'
         ORDER BY round_number DESC
         LIMIT 40`
      );
      if (histRes.rows.length > 0) {
        const dbItems: AviatorRoundHistoryItem[] = histRes.rows.map((r: any) => ({
          roundNumber: Number(r.round_number),
          crashPoint: parseFloat(r.crash_point),
          serverSeedHash: r.server_seed_hash || '',
          crashedAt: r.crashed_at ? new Date(r.crashed_at).toISOString() : new Date().toISOString()
        }));
        // Pad with defaults if fewer than 20 rounds in fresh DB
        this.recentHistory = dbItems.length >= 20
          ? dbItems
          : [...dbItems, ...this.recentHistory.slice(dbItems.length)];
      }
    } catch (err: any) {
      console.warn('⚠️ [AviatorEngine] DB init fallback (continuing safely):', err?.message || err);
    }

    this.startWaitingPhase();
  }

  private generateStandbyBots(): AviatorStandbyBet[] {
    const list: AviatorStandbyBet[] = [];
    for (let i = 0; i < 38; i++) {
      const av = STANDBY_AVATARS[Math.floor(Math.random() * STANDBY_AVATARS.length)];
      const nm = `${1 + Math.floor(Math.random() * 9)}***${Math.floor(Math.random() * 10)}`;
      const bet = i === 0 ? 4000 : Math.max(10, Number((4000 * Math.pow(Math.random(), 2.2)).toFixed(2)));
      const cashAt = Math.random() < 0.72 ? Number((1.05 + Math.pow(Math.random(), 2.5) * 8).toFixed(2)) : 0;
      list.push({
        id: `sb_${i}`,
        av,
        nm,
        bet,
        cashAt,
        x: 0,
        win: 0
      });
    }
    return list.sort((a, b) => b.bet - a.bet);
  }

  private startWaitingPhase(): void {
    this.clearTimers();
    this.phase = 'waiting';
    this.roundPersisted = false;
    this.roundId = '';
    this.realBets.clear();
    this.settlingKeys.clear();

    this.serverSeed = generateServerSeed();
    this.serverSeedHash = sha256Hex(this.serverSeed);
    this.crashPoint = computeCrashPoint(this.serverSeed, this.clientSeed, this.roundNumber);

    this.currentMultiplier = 1.0;
    this.waitStartedAt = Date.now();
    this.waitEndsAt = this.waitStartedAt + WAIT_DURATION_MS;
    this.standbyBots = this.generateStandbyBots();
    this.currentTotalBetsCount = 1700 + Math.floor(Math.random() * 120);
    this.onlinePlayersDisplay = 510 + Math.floor(Math.random() * 180);

    this.emit('state', this.getPublicState());
    this.emit('bets_update', this.getBetsBroadcastPayload());

    this.phaseTimeout = setTimeout(() => {
      this.startFlyingPhase();
    }, WAIT_DURATION_MS);
  }

  private async startFlyingPhase(): Promise<void> {
    this.clearTimers();
    this.phase = 'flying';
    this.flyStartedAt = Date.now();
    this.currentMultiplier = 1.0;

    if (this.roundPersisted && this.roundId) {
      query(`UPDATE aviator_rounds SET status = 'flying' WHERE id = $1`, [this.roundId]).catch(() => {});
    }

    this.emit('state', this.getPublicState());

    // Handle instant 1.00x crash cleanly
    if (this.crashPoint <= 1.0) {
      await this.handleCrash();
      return;
    }

    this.loopTimer = setInterval(() => {
      this.onFlightTick().catch((err) => {
        console.error('❌ [AviatorEngine] Tick error:', err);
      });
    }, TICK_INTERVAL_MS);
  }

  private async onFlightTick(): Promise<void> {
    if (this.phase !== 'flying') return;

    const elapsedMs = Date.now() - this.flyStartedAt;
    const nextMult = multiplierAtElapsedMs(elapsedMs);

    // 1. Check crash boundary
    if (nextMult >= this.crashPoint) {
      // Settle any auto-cashouts strictly <= crashPoint before crashing (when crashPoint > 1.00)
      await this.processAutoCashouts(this.crashPoint);
      await this.handleCrash();
      return;
    }

    this.currentMultiplier = nextMult;

    // 2. Process real-player auto-cashouts at currentMultiplier
    await this.processAutoCashouts(this.currentMultiplier);

    // 3. Update in-memory standby feed
    let standbyDirty = false;
    for (const b of this.standbyBots) {
      if (b.x === 0 && b.cashAt > 0 && b.cashAt <= this.currentMultiplier) {
        b.x = b.cashAt;
        b.win = Number((b.bet * b.cashAt).toFixed(2));
        standbyDirty = true;
      }
    }

    this.emit('tick', {
      roundNumber: this.roundNumber,
      multiplier: this.currentMultiplier,
      elapsedMs
    });

    const now = Date.now();
    if (standbyDirty && now - this.lastStandbyBroadcastAt >= 320) {
      this.lastStandbyBroadcastAt = now;
      this.emit('bets_update', this.getBetsBroadcastPayload());
    }
  }

  private async processAutoCashouts(upToMultiplier: number): Promise<void> {
    const candidates: AviatorRealBet[] = [];
    for (const bet of this.realBets.values()) {
      if (
        bet.status === 'active' &&
        bet.autoCashout !== null &&
        bet.autoCashout >= 1.01 &&
        bet.autoCashout <= upToMultiplier &&
        bet.autoCashout < this.crashPoint
      ) {
        candidates.push(bet);
      }
    }

    for (const bet of candidates) {
      await this.cashoutBet(bet.userId, bet.slotIndex, bet.autoCashout!);
    }
  }

  private async handleCrash(): Promise<void> {
    if (this.phase === 'crashed') return;
    this.clearTimers();
    this.phase = 'crashed';
    this.currentMultiplier = this.crashPoint;

    // Mark remaining active real bets as lost
    let totalWagered = 0;
    let totalPayout = 0;
    let realBetsCount = 0;

    for (const bet of this.realBets.values()) {
      if (bet.status === 'cancelled' || bet.status === 'refunded') continue;
      realBetsCount++;
      totalWagered += bet.betAmount;
      if (bet.status === 'cashed_out') {
        totalPayout += bet.payoutAmount;
      } else if (bet.status === 'active') {
        bet.status = 'lost';
      }
    }

    // Idle-Room DB Guard: ONLY write to Neon if >= 1 real bet was placed in this round
    if (this.roundPersisted && this.roundId) {
      try {
        await query(
          `UPDATE aviator_bets SET status = 'lost' WHERE round_id = $1 AND status = 'active'`,
          [this.roundId]
        );
        await query(
          `UPDATE aviator_rounds
           SET status = 'crashed',
               total_bets_count = $1,
               total_wagered = $2,
               total_payout = $3,
               crashed_at = CURRENT_TIMESTAMP
           WHERE id = $4`,
          [realBetsCount, Number(totalWagered.toFixed(2)), Number(totalPayout.toFixed(2)), this.roundId]
        );
      } catch (err: any) {
        console.error('❌ [AviatorEngine] Failed to persist crash settlement:', err?.message || err);
      }
    }

    this.recentHistory.unshift({
      roundNumber: this.roundNumber,
      crashPoint: this.crashPoint,
      serverSeedHash: this.serverSeedHash,
      crashedAt: new Date().toISOString()
    });
    if (this.recentHistory.length > 40) {
      this.recentHistory.length = 40;
    }

    this.prevFeedSnapshot = this.buildCombinedFeed();
    this.prevTotalBetsCount = this.currentTotalBetsCount + realBetsCount;

    this.emit('crash', {
      roundNumber: this.roundNumber,
      crashPoint: this.crashPoint,
      serverSeed: this.serverSeed,
      serverSeedHash: this.serverSeedHash,
      history: this.recentHistory.slice(0, 40)
    });
    this.emit('bets_update', this.getBetsBroadcastPayload());

    const finishedRoundNumber = this.roundNumber;
    this.phaseTimeout = setTimeout(() => {
      this.roundNumber = finishedRoundNumber + 1;
      this.startWaitingPhase();
    }, CRASH_DISPLAY_MS);
  }

  private async ensureRoundPersisted(): Promise<string> {
    if (this.roundPersisted && this.roundId) return this.roundId;

    const res = await query<{ id: string }>(
      `INSERT INTO aviator_rounds (
        round_number, status, crash_point, server_seed, server_seed_hash, client_seed, nonce
      ) VALUES ($1, $2, $3, $4, $5, $6, $7)
      ON CONFLICT (round_number) DO UPDATE SET status = EXCLUDED.status
      RETURNING id`,
      [
        this.roundNumber,
        this.phase === 'flying' ? 'flying' : 'waiting',
        this.crashPoint,
        this.serverSeed,
        this.serverSeedHash,
        this.clientSeed,
        this.roundNumber
      ]
    );
    this.roundId = res.rows[0].id;
    this.roundPersisted = true;
    return this.roundId;
  }

  public async placeBet(
    userId: string,
    telegramId: number | string | null,
    displayName: string,
    slotIndex: AviatorSlotIndex,
    betAmount: number,
    autoCashout?: number | null
  ): Promise<{ success: boolean; error?: string; bet?: AviatorRealBet; balanceAfter?: number; bonusAfter?: number }> {
    if (slotIndex !== 0 && slotIndex !== 1) {
      return { success: false, error: 'Invalid bet slot' };
    }
    if (this.phase !== 'waiting') {
      return { success: false, error: 'Betting closed for current flight' };
    }

    const access = await evaluateGameAccess('aviator', userId, telegramId);
    if (!access.playable) {
      return { success: false, error: access.reason || 'Aviator is currently unavailable' };
    }

    const amount = Number(Number(betAmount).toFixed(2));
    if (!Number.isFinite(amount) || amount < access.minBet || amount > access.maxBet) {
      return { success: false, error: `Bet must be between ${access.minBet} and ${access.maxBet} ETB` };
    }

    const resolvedId = await aviatorWalletAdapter.resolveUserId(userId);
    const key = `${resolvedId}:${slotIndex}`;
    if (this.realBets.has(key) && this.realBets.get(key)!.status === 'active') {
      return { success: false, error: 'Bet already placed in this slot' };
    }

    const parsedAuto =
      autoCashout && Number.isFinite(Number(autoCashout)) && Number(autoCashout) >= 1.01
        ? Number(Number(autoCashout).toFixed(2))
        : null;

    const roundId = await this.ensureRoundPersisted();
    const idempotencyKey = `r${this.roundNumber}_u${resolvedId.replace(/-/g, '').slice(0, 12)}_s${slotIndex}`;
    const debit = await aviatorWalletAdapter.deductBet(resolvedId, amount, roundId, this.roundNumber, idempotencyKey);

    if (!debit.success) {
      return { success: false, error: debit.error || 'Insufficient balance' };
    }

    const betInsert = await query<{ id: string }>(
      `INSERT INTO aviator_bets (
        round_id, round_number, user_id, slot_index, bet_amount, auto_cashout,
        real_deducted, bonus_deducted, reference_code, is_bonus, status
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'active')
      RETURNING id`,
      [
        roundId,
        this.roundNumber,
        resolvedId,
        slotIndex,
        amount,
        parsedAuto,
        debit.realDeducted || 0,
        debit.bonusDeducted || 0,
        debit.referenceCode,
        Boolean(debit.usedBonus)
      ]
    );

    const betObj: AviatorRealBet = {
      id: betInsert.rows[0].id,
      roundId,
      roundNumber: this.roundNumber,
      userId: resolvedId,
      displayName: displayName || 'Player',
      slotIndex,
      betAmount: amount,
      autoCashout: parsedAuto,
      cashoutMultiplier: null,
      payoutAmount: 0,
      realDeducted: debit.realDeducted || 0,
      bonusDeducted: debit.bonusDeducted || 0,
      referenceCode: debit.referenceCode,
      status: 'active',
      createdAt: Date.now()
    };

    this.realBets.set(key, betObj);
    this.emit('bets_update', this.getBetsBroadcastPayload());

    return {
      success: true,
      bet: betObj,
      balanceAfter: debit.balanceAfter,
      bonusAfter: debit.bonusAfter
    };
  }

  public async cancelBet(
    userId: string,
    slotIndex: AviatorSlotIndex
  ): Promise<{ success: boolean; error?: string; balanceAfter?: number; bonusAfter?: number }> {
    if (this.phase !== 'waiting') {
      return { success: false, error: 'Cannot cancel after takeoff' };
    }

    const resolvedId = await aviatorWalletAdapter.resolveUserId(userId);
    const key = `${resolvedId}:${slotIndex}`;
    const bet = this.realBets.get(key);
    if (!bet || bet.status !== 'active') {
      return { success: false, error: 'No active bet to cancel' };
    }
    if (this.settlingKeys.has(key)) {
      return { success: false, error: 'Bet is currently updating' };
    }

    this.settlingKeys.add(key);
    try {
      const refund = await aviatorWalletAdapter.refundBet(
        resolvedId,
        bet.realDeducted,
        bet.bonusDeducted,
        bet.roundId,
        bet.referenceCode,
        bet.roundNumber,
        'Cancelled Before Takeoff'
      );
      if (!refund.success) {
        return { success: false, error: refund.error || 'Refund failed' };
      }
      bet.status = 'cancelled';
      this.realBets.delete(key);
      await query(`UPDATE aviator_bets SET status = 'cancelled' WHERE id = $1`, [bet.id]);
      const wallet = await aviatorWalletAdapter.getBalance(resolvedId);
      this.emit('bets_update', this.getBetsBroadcastPayload());
      return { success: true, balanceAfter: wallet.balance, bonusAfter: wallet.bonus };
    } finally {
      this.settlingKeys.delete(key);
    }
  }

  public async cashoutBet(
    userId: string,
    slotIndex: AviatorSlotIndex,
    forcedMultiplier?: number
  ): Promise<{ success: boolean; error?: string; multiplier?: number; payout?: number; balanceAfter?: number; bonusAfter?: number }> {
    if (this.phase !== 'flying') {
      return { success: false, error: 'Round is not in flight' };
    }

    const resolvedId = await aviatorWalletAdapter.resolveUserId(userId);
    const key = `${resolvedId}:${slotIndex}`;
    const bet = this.realBets.get(key);
    if (!bet || bet.status !== 'active') {
      return { success: false, error: 'No active bet in this slot' };
    }
    if (this.settlingKeys.has(key)) {
      return { success: false, error: 'Cashout already in progress' };
    }

    const mult = forcedMultiplier ?? this.currentMultiplier;
    if (mult >= this.crashPoint || mult < 1.0) {
      return { success: false, error: 'Plane already flew away' };
    }

    this.settlingKeys.add(key);
    try {
      const access = await evaluateGameAccess('aviator', resolvedId, null);
      const maxCap = access.maxPayoutPerTicket || 100000;
      const payout = computeCappedPayout(bet.betAmount, mult, maxCap);

      bet.status = 'cashed_out';
      bet.cashoutMultiplier = Number(mult.toFixed(2));
      bet.payoutAmount = payout;

      const winRef = `${bet.roundNumber}_${resolvedId.slice(0, 8)}_s${slotIndex}`;
      const credit = await aviatorWalletAdapter.creditWin(resolvedId, payout, bet.roundId, winRef, bet.roundNumber);
      if (!credit.success) {
        bet.status = 'active';
        bet.cashoutMultiplier = null;
        bet.payoutAmount = 0;
        return { success: false, error: credit.error || 'Cashout settlement failed' };
      }

      await query(
        `UPDATE aviator_bets
         SET status = 'cashed_out', cashout_multiplier = $1, payout_amount = $2, cashed_out_at = CURRENT_TIMESTAMP
         WHERE id = $3`,
        [bet.cashoutMultiplier, payout, bet.id]
      );

      const wallet = await aviatorWalletAdapter.getBalance(resolvedId);

      this.emit('player_cashed_out', {
        userId: resolvedId,
        slotIndex,
        roundNumber: bet.roundNumber,
        multiplier: bet.cashoutMultiplier,
        payout,
        balanceAfter: wallet.balance,
        bonusAfter: wallet.bonus
      });
      this.emit('bets_update', this.getBetsBroadcastPayload());

      return {
        success: true,
        multiplier: bet.cashoutMultiplier,
        payout,
        balanceAfter: wallet.balance,
        bonusAfter: wallet.bonus
      };
    } finally {
      this.settlingKeys.delete(key);
    }
  }

  private maskName(name: string): string {
    const clean = (name || 'Player').trim();
    if (clean.length <= 2) return `${clean[0] || 'P'}***`;
    return `${clean[0]}***${clean[clean.length - 1]}`;
  }

  private buildCombinedFeed(): AviatorFeedRow[] {
    const realRows: AviatorFeedRow[] = Array.from(this.realBets.values()).map((b) => ({
      id: b.id,
      av: ['🙂', '#6d3ad0'],
      nm: this.maskName(b.displayName),
      bet: b.betAmount,
      x: b.cashoutMultiplier || 0,
      win: b.payoutAmount || 0,
      slotIndex: b.slotIndex
    }));

    const botRows: AviatorFeedRow[] = this.standbyBots.map((b) => ({
      id: b.id,
      av: b.av,
      nm: b.nm,
      bet: b.bet,
      x: b.x,
      win: b.win
    }));

    return [...realRows, ...botRows].slice(0, 40);
  }

  public getBetsBroadcastPayload() {
    const allBets = this.buildCombinedFeed();
    const totalWin = allBets.reduce((sum, b) => sum + (b.win || 0), 0);
    const prevTotalWin = this.prevFeedSnapshot.reduce((sum, b) => sum + (b.win || 0), 0);
    return {
      allBets,
      totalBetsCount: this.currentTotalBetsCount + this.realBets.size,
      totalWin: Number(totalWin.toFixed(2)),
      prevBets: this.prevFeedSnapshot,
      prevTotalBetsCount: this.prevTotalBetsCount,
      prevTotalWin: Number(prevTotalWin.toFixed(2)),
      onlineCount: this.onlinePlayersDisplay
    };
  }

  public getUserActiveBets(userId?: string): AviatorRealBet[] {
    if (!userId) return [];
    const results: AviatorRealBet[] = [];
    for (const bet of this.realBets.values()) {
      if (bet.userId === userId) results.push(bet);
    }
    return results;
  }

  public getRecentHistory(): AviatorRoundHistoryItem[] {
    return this.recentHistory.slice(0, 40);
  }

  public getPublicState(userId?: string) {
    const now = Date.now();
    return {
      phase: this.phase,
      roundNumber: this.roundNumber,
      serverSeedHash: this.serverSeedHash,
      multiplier: this.currentMultiplier,
      crashPoint: this.phase === 'crashed' ? this.crashPoint : null,
      waitRemainingMs: this.phase === 'waiting' ? Math.max(0, this.waitEndsAt - now) : 0,
      waitDurationMs: WAIT_DURATION_MS,
      elapsedMs: this.phase === 'flying' ? Math.max(0, now - this.flyStartedAt) : 0,
      history: this.recentHistory.slice(0, 40),
      myBets: this.getUserActiveBets(userId),
      ...this.getBetsBroadcastPayload()
    };
  }

  private clearTimers(): void {
    if (this.loopTimer) {
      clearInterval(this.loopTimer);
      this.loopTimer = null;
    }
    if (this.phaseTimeout) {
      clearTimeout(this.phaseTimeout);
      this.phaseTimeout = null;
    }
  }
}

export const aviatorEngine = new AviatorGameEngine();
