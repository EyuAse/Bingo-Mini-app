/**
 * server/scripts/test_aviator_rebet_deduction.ts
 * Regression test for Aviator bet -> cancel -> re-bet zero-deduction bug,
 * per-slot concurrency lock, and post-debit phase change auto-refund.
 * Runs 100% in-memory without touching Neon DB.
 */

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { pool } from '../db.ts';
import { aviatorWalletAdapter } from '../db/AviatorWalletAdapter.ts';
import { AviatorGameEngine } from '../game/AviatorGameEngine.ts';

async function main() {
  const userId = '11111111-1111-4111-8111-111111111111';
  let balance = 100;
  let bonus = 0;
  const seenBetRefs = new Set<string>();
  const seenRefundRefs = new Set<string>();
  let failNextInsert = false;

  // Mock pool.query in-memory so Neon DB is never touched
  (pool as any).query = async (sql: string) => {
    if (sql.includes('game_feature_flags')) {
      return {
        rows: [{
          game_key: 'aviator',
          status: 'enabled',
          rollout_percent: 100,
          allowed_user_ids: [],
          min_bet: '1.00',
          max_bet: '500.00',
          max_payout_per_ticket: '20000.00'
        }],
        rowCount: 1
      };
    }
    if (sql.includes('INSERT INTO aviator_bets')) {
      if (failNextInsert) {
        failNextInsert = false;
        throw new Error('Simulated DB insert failure');
      }
      return { rows: [{ id: crypto.randomUUID() }], rowCount: 1 };
    }
    if (sql.includes('UPDATE aviator_bets')) {
      return { rows: [], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  };

  let deductDelayMs = 0;
  let onDeductStart: (() => void) | null = null;

  aviatorWalletAdapter.resolveUserId = async (id: string) => id;
  aviatorWalletAdapter.getBalance = async () => ({ balance, bonus });

  // Simulate exact AviatorWalletAdapter.deductBet idempotency behavior
  aviatorWalletAdapter.deductBet = async (_uid, amount, _roundId, roundNumber, idempotencyKey) => {
    if (onDeductStart) {
      const cb = onDeductStart;
      onDeductStart = null;
      cb();
    }
    if (deductDelayMs > 0) {
      await new Promise((r) => setTimeout(r, deductDelayMs));
    }
    const safeKey = idempotencyKey ? idempotencyKey.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 60) : '';
    const ref = `AVIATOR_BET_${safeKey || roundNumber}`.slice(0, 95);
    if (seenBetRefs.has(ref)) {
      return {
        success: true,
        alreadyProcessed: true,
        balanceAfter: balance,
        bonusAfter: bonus,
        referenceCode: ref,
        realDeducted: 0,
        bonusDeducted: 0
      };
    }
    if (balance + bonus < amount) {
      return {
        success: false,
        error: `Insufficient funds (${(balance + bonus).toFixed(2)} < ${amount.toFixed(2)} ETB)`,
        balanceAfter: balance,
        bonusAfter: bonus,
        referenceCode: ''
      };
    }
    const realDeducted = Number(amount.toFixed(2));
    balance = Number((balance - realDeducted).toFixed(2));
    seenBetRefs.add(ref);
    return {
      success: true,
      balanceAfter: balance,
      bonusAfter: bonus,
      referenceCode: ref,
      usedBonus: false,
      realDeducted,
      bonusDeducted: 0
    };
  };

  aviatorWalletAdapter.refundBet = async (_uid, realAmt, bonusAmt, _roundId, refCode) => {
    const refundRef = `AVIATOR_REFUND_${refCode}`.slice(0, 95);
    if (seenRefundRefs.has(refundRef)) {
      return { success: true, balanceAfter: balance, referenceCode: refundRef };
    }
    balance = Number((balance + realAmt).toFixed(2));
    bonus = Number((bonus + bonusAmt).toFixed(2));
    seenRefundRefs.add(refundRef);
    return { success: true, balanceAfter: balance, referenceCode: refundRef };
  };

  const engine = new AviatorGameEngine();
  (engine as any).phase = 'waiting';
  (engine as any).roundId = '22222222-2222-4222-8222-222222222222';
  (engine as any).roundNumber = 999;
  (engine as any).roundPersisted = true;

  // 1. Bet -> Cancel -> Re-bet in SAME round & SAME slot must deduct stake again
  const bet1 = await engine.placeBet(userId, null, 'Tester', 0, 50);
  assert.equal(bet1.success, true, 'Initial bet should succeed');
  assert.equal(balance, 50, 'Balance should drop from 100 to 50 after initial bet');
  assert.equal(bet1.bet?.realDeducted, 50);

  const cancel1 = await engine.cancelBet(userId, 0);
  assert.equal(cancel1.success, true, 'Cancel should succeed');
  assert.equal(balance, 100, 'Balance should refund to 100 after cancel');

  const bet2 = await engine.placeBet(userId, null, 'Tester', 0, 50);
  assert.equal(bet2.success, true, 'Re-bet in same round & slot should succeed');
  assert.equal(balance, 50, 'Balance MUST drop from 100 to 50 on re-bet');
  assert.equal(bet2.bet?.realDeducted, 50, 'Re-bet realDeducted must be 50');
  assert.notEqual(bet2.bet?.referenceCode, bet1.bet?.referenceCode, 'Re-bet must use a new referenceCode');

  // 2. Cancel re-bet, drain balance to 0, then re-bet -> must fail with insufficient funds
  const cancel2 = await engine.cancelBet(userId, 0);
  assert.equal(cancel2.success, true);
  assert.equal(balance, 100);
  balance = 0;

  const bet3 = await engine.placeBet(userId, null, 'Tester', 0, 50);
  assert.equal(bet3.success, false, 'Re-bet with 0 balance must fail');
  assert.match(bet3.error || '', /Insufficient funds/);
  assert.equal(balance, 0);

  // 3. Concurrent placeBet on same slot must be blocked by settlingKeys
  balance = 100;
  deductDelayMs = 60;
  const p1 = engine.placeBet(userId, null, 'Tester', 1, 30);
  await new Promise((r) => setTimeout(r, 10));
  const p2 = await engine.placeBet(userId, null, 'Tester', 1, 30);
  const r1 = await p1;
  assert.equal(r1.success, true);
  assert.equal(p2.success, false, 'Concurrent placeBet on same slot must be rejected');
  assert.equal(balance, 70, 'Only one 30 ETB deduction should occur');
  deductDelayMs = 0;

  // 4. Post-debit phase transition (waiting -> flying during DB latency) must auto-refund
  deductDelayMs = 40;
  onDeductStart = () => {
    setTimeout(() => {
      (engine as any).phase = 'flying';
    }, 10);
  };
  const betDuringTakeoff = await engine.placeBet(userId, null, 'Tester', 0, 25);
  assert.equal(betDuringTakeoff.success, false, 'Bet completing after takeoff must be rejected');
  assert.match(betDuringTakeoff.error || '', /refunded safely/);
  assert.equal(balance, 70, 'Balance must remain 70 after post-debit auto-refund');
  deductDelayMs = 0;

  // 5. DB insert failure after debit must auto-refund
  (engine as any).phase = 'waiting';
  failNextInsert = true;
  const betInsertFail = await engine.placeBet(userId, null, 'Tester', 0, 25);
  assert.equal(betInsertFail.success, false, 'DB insert failure must fail cleanly');
  assert.match(betInsertFail.error || '', /refunded safely/);
  assert.equal(balance, 70, 'Balance must remain 70 after DB insert failure auto-refund');

  console.log('✅ All Aviator bet -> cancel -> re-bet & concurrency guard tests PASSED!');
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => {
    pool.end().catch(() => {});
  });
