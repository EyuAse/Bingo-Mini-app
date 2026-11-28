import assert from 'node:assert/strict';
import dotenv from 'dotenv';

// Strictly enforce Neon STAGING branch before loading db.ts
dotenv.config({ path: '.env.staging.local', override: true });
const dbUrl = process.env.DATABASE_URL || '';
if (!dbUrl.includes('ep-twilight-darkness-b49vvqvw')) {
  console.error('❌ ABORT: test_keno_neon_staging.ts must ONLY run against the Neon staging branch!');
  process.exit(1);
}

const { pool, query } = await import('../db.ts');
const { postgresWalletAdapter } = await import('../db/PostgresWalletAdapter.ts');
const { evaluateGameAccess, updateFeatureFlag, getFeatureFlag } = await import('../services/featureFlags.ts');

async function main() {
  console.log('🧪 [Phase 2 Staging DB Test] Running real Neon STAGING integration checks...');

  // 1. Create an isolated synthetic test user & wallet on Staging DB
  const testPhone = `099999${Math.floor(1000 + Math.random() * 9000)}`;
  const userRes = await query<{ id: string }>(
    `INSERT INTO users (full_name, phone, role, status, is_bot)
     VALUES ('Keno Staging Test User', $1, 'player', 'active', true)
     RETURNING id`,
    [testPhone]
  );
  const testUserId = userRes.rows[0].id;
  let roundId = '';

  try {
    await query(
      `INSERT INTO wallets (user_id, balance, bonus, currency) VALUES ($1, 200.00, 10.00, 'ETB')`,
      [testUserId]
    );

    // 2. Verify Feature Flags evaluation (disabled -> canary -> enabled)
    const origFlag = await getFeatureFlag('fast-keno');
    assert.equal(origFlag.status, 'disabled', 'fast-keno must default to disabled');

    const disabledDecision = await evaluateGameAccess('fast-keno', testUserId, null);
    assert.equal(disabledDecision.visible, false, 'Disabled game must be hidden');
    assert.equal(disabledDecision.playable, false, 'Disabled game must not be playable');

    await updateFeatureFlag('fast-keno', { status: 'canary', allowedUserIds: [testUserId] });
    const canaryAllow = await evaluateGameAccess('fast-keno', testUserId, null);
    const canaryDeny = await evaluateGameAccess('fast-keno', 'other-user-id', null);
    assert.equal(canaryAllow.visible, true, 'Allowlisted canary user must see game');
    assert.equal(canaryDeny.visible, false, 'Non-allowlisted user must NOT see canary game');

    // Restore original disabled flag cleanly
    await updateFeatureFlag('fast-keno', {
      status: origFlag.status,
      rolloutPercent: origFlag.rolloutPercent,
      allowedUserIds: origFlag.allowedUserIds
    });

    // 3. Test Atomic Debit (Bonus consumed first, then real balance) + Idempotency Key
    const roundRes = await query<{ id: string; round_number: string }>(
      `INSERT INTO keno_rounds (status, server_seed, server_seed_hash, client_seed, nonce)
       VALUES ('betting', 'test_seed', 'test_hash', 'lomi-bingo-public', 999999)
       RETURNING id, round_number`
    );
    roundId = roundRes.rows[0].id;
    const roundNumber = parseInt(roundRes.rows[0].round_number, 10);

    const idemKey = `STAGING_TEST_${Date.now()}`;
    const debit1 = await postgresWalletAdapter.deductBet(testUserId, 50.0, roundId, false, roundNumber, idemKey);
    assert.equal(debit1.success, true, 'First bet debit must succeed');
    assert.equal(debit1.bonusDeducted, 10.0, 'Must consume 10 ETB bonus first');
    assert.equal(debit1.realDeducted, 40.0, 'Must consume 40 ETB from cash balance');
    assert.equal(debit1.balanceAfter, 160.0, 'Cash balance must be 160.00 ETB');
    assert.equal(debit1.bonusAfter, 0.0, 'Bonus balance must be 0.00 ETB');

    // Duplicate retry with same idempotencyKey MUST NOT deduct again
    const debitDup = await postgresWalletAdapter.deductBet(testUserId, 50.0, roundId, false, roundNumber, idemKey);
    assert.equal(debitDup.success, true, 'Duplicate idempotency retry should return success');
    assert.equal(debitDup.alreadyProcessed, true, 'Duplicate retry must report alreadyProcessed=true');
    assert.equal(debitDup.balanceAfter, 160.0, 'Duplicate retry must leave balance at 160.00 ETB');

    // 4. Test Atomic Win Credit + Idempotent Win Protection
    const winRef = `TEST_TICKET_${Date.now()}`;
    const credit1 = await postgresWalletAdapter.creditWin(testUserId, 100.0, roundId, winRef, roundNumber);
    assert.equal(credit1.success, true, 'Win credit must succeed');
    assert.equal(credit1.balanceAfter, 260.0, 'Balance after 100 ETB win must be 260.00 ETB');

    const creditDup = await postgresWalletAdapter.creditWin(testUserId, 100.0, roundId, winRef, roundNumber);
    assert.equal(creditDup.balanceAfter, 260.0, 'Duplicate creditWin with same ref must not double-pay');

    // 5. Test Crash Recovery Auto-Refund (restores real + bonus accurately)
    const refundRef = `CRASH_TEST_${Date.now()}`;
    const refund1 = await postgresWalletAdapter.refundBet(testUserId, 40.0, 10.0, roundId, refundRef, roundNumber);
    assert.equal(refund1.success, true, 'Refund must succeed');
    const balAfterRefund = await postgresWalletAdapter.getBalance(testUserId);
    assert.equal(balAfterRefund.balance, 300.0, 'Cash balance after 40 ETB refund must be 300.00');
    assert.equal(balAfterRefund.bonus, 10.0, 'Bonus balance after 10 ETB refund must be 10.00');

    // 6. Verify Ledger Audit Trail in wallet_transactions
    const txRes = await query<{ type: string; amount: string; reference_code: string }>(
      `SELECT type, amount, reference_code FROM wallet_transactions WHERE user_id = $1 ORDER BY created_at ASC`,
      [testUserId]
    );
    assert.equal(txRes.rows.length, 3, 'Must have exactly 3 wallet_transactions rows (bet, win, refund)');
    assert.deepEqual(txRes.rows.map(r => r.type), ['bet', 'win', 'refund']);

    // 7. Verify existing Bingo & Deposit tables untouched and zero negative wallets
    const negRes = await query<{ cnt: number }>(`SELECT COUNT(*)::int AS cnt FROM wallets WHERE balance < 0 OR bonus < 0`);
    assert.equal(negRes.rows[0].cnt, 0, 'Zero negative wallets allowed');

    console.log('✅ ALL PHASE 2 NEON STAGING INTEGRATION CHECKS PASSED!');
  } finally {
    // Clean up temporary test rows so Staging DB remains clean
    if (roundId) {
      await query(`DELETE FROM keno_rounds WHERE id = $1`, [roundId]).catch(() => {});
      await query(
        `SELECT setval('keno_rounds_round_number_seq', COALESCE((SELECT MAX(round_number) FROM keno_rounds), 1), (SELECT COUNT(*) > 0 FROM keno_rounds))`
      ).catch(() => {});
    }
    await query(`DELETE FROM wallet_transactions WHERE user_id = $1`, [testUserId]).catch(() => {});
    await query(`DELETE FROM wallets WHERE user_id = $1`, [testUserId]).catch(() => {});
    await query(`DELETE FROM users WHERE id = $1`, [testUserId]).catch(() => {});
    await pool.end();
  }
}

main().catch(async (err) => {
  console.error('❌ PHASE 2 STAGING DB TEST FAILED:', err);
  await pool.end();
  process.exit(1);
});
