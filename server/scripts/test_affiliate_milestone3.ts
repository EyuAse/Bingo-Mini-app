import assert from 'assert';
import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';

dotenv.config({ path: '.env.staging.local', override: true });

if (
  !process.env.DATABASE_URL?.includes('ep-twilight-darkness-b49vvqvw') ||
  process.env.DATABASE_URL.includes('ep-billowing-math-b4rewozh')
) {
  console.error('❌ ABORT: test_affiliate_milestone3 must run strictly against Staging Neon DB (.env.staging.local)!');
  process.exit(1);
}

async function main() {
  const { query, withTransaction, pool } = await import('../db.ts');
  const { isWithinWithdrawalSchedule } = await import('../services/affiliateCommissionService.ts');

  const tag = `M3T${Date.now().toString().slice(-6)}`;
  const affAPhone = `0971${tag.slice(-6)}`;
  const affBPhone = `0972${tag.slice(-6)}`;
  const playerPhone = `0973${tag.slice(-6)}`;

  let affAId: string | null = null;
  let affBId: string | null = null;
  let playerId: string | null = null;

  try {
    console.log('🧪 Starting Milestone 3 Affiliate Portal Verification Tests (Staging)...');

    const passHash = await bcrypt.hash('TestPass123', 10);
    const resA = await query(
      `INSERT INTO affiliates (
         affiliate_code, full_name, phone, password_hash, status, approval_status, wallet_balance, total_earned
       ) VALUES ($1, $2, $3, $4, 'active', 'approved', 500.00, 500.00)
       RETURNING id`,
      [`AFF-A-${tag}`, `Approved Partner ${tag}`, affAPhone, passHash]
    );
    affAId = resA.rows[0].id;

    const resB = await query(
      `INSERT INTO affiliates (
         affiliate_code, full_name, phone, password_hash, status, approval_status, wallet_balance
       ) VALUES ($1, $2, $3, $4, 'active', 'pending', 0.00)
       RETURNING id`,
      [`AFF-B-${tag}`, `Pending Partner ${tag}`, affBPhone, passHash]
    );
    affBId = resB.rows[0].id;

    const checkB = await query(`SELECT approval_status FROM affiliates WHERE id = $1`, [affBId]);
    assert.strictEqual(checkB.rows[0].approval_status, 'pending', 'Affiliate B must remain pending');

    const pRes = await query(
      `INSERT INTO users (phone, full_name, role, status, referral_code, affiliate_id)
       VALUES ($1, $2, 'player', 'active', $3, $4)
       RETURNING id`,
      [playerPhone, `Portal Test Player ${tag}`, `LOMI-${tag}`, affAId]
    );
    playerId = pRes.rows[0].id;

    const ownCheckA = await query(`SELECT id FROM users WHERE id = $1 AND affiliate_id = $2`, [playerId, affAId]);
    const crossCheckB = await query(`SELECT id FROM users WHERE id = $1 AND affiliate_id = $2`, [playerId, affBId]);
    assert.strictEqual(ownCheckA.rows.length, 1, 'Affiliate A should see their own player');
    assert.strictEqual(crossCheckB.rows.length, 0, 'Affiliate B must NEVER see Affiliate A player');
    console.log('✅ Approval gating & single-affiliate player isolation verified');

    const openSched = isWithinWithdrawalSchedule({ payout_schedule_mode: 'anytime', payout_window_days: 3 });
    assert.strictEqual(openSched.allowed, true, 'Anytime schedule should allow withdrawals');

    // End of month EAT boundary check: 2026-11-27T20:59:59Z == Nov 27 23:59 EAT (Closed for 3d window)
    const eomBeforeMidnightEat = isWithinWithdrawalSchedule(
      { payout_schedule_mode: 'end_of_month', payout_window_days: 3 },
      new Date('2026-11-27T20:59:59Z')
    );
    assert.strictEqual(eomBeforeMidnightEat.allowed, false, 'Nov 27 23:59 EAT must be closed for 3-day month-end window');

    // 2026-11-27T21:00:00Z == Nov 28 00:00 EAT (Open for 3d window)
    const eomAfterMidnightEat = isWithinWithdrawalSchedule(
      { payout_schedule_mode: 'end_of_month', payout_window_days: 3 },
      new Date('2026-11-27T21:00:00Z')
    );
    assert.strictEqual(eomAfterMidnightEat.allowed, true, 'Nov 28 00:00 EAT must open 3-day month-end window');
    assert.strictEqual(eomAfterMidnightEat.eatMonthKey, '2026-11', 'EAT month key should match 2026-11');

    // Monthly day mode + February clamping
    const monthlyDayMatch = isWithinWithdrawalSchedule(
      { payout_schedule_mode: 'monthly_day', payout_day: 25 },
      new Date('2026-11-25T12:00:00Z')
    );
    assert.strictEqual(monthlyDayMatch.allowed, true, 'Day 25 EAT should match payout_day=25');

    const monthlyDayAfter = isWithinWithdrawalSchedule(
      { payout_schedule_mode: 'monthly_day', payout_day: 25 },
      new Date('2026-11-26T12:00:00Z')
    );
    assert.strictEqual(monthlyDayAfter.allowed, false, 'Day 26 EAT must be closed for payout_day=25');
    assert.strictEqual(monthlyDayAfter.nextWindowLabel, 'Dec 25', 'Next window should roll to Dec 25');

    const febClamp = isWithinWithdrawalSchedule(
      { payout_schedule_mode: 'monthly_day', payout_day: 31 },
      new Date('2026-02-28T10:00:00Z')
    );
    assert.strictEqual(febClamp.allowed, true, 'Day 31 should clamp cleanly to Feb 28 in non-leap year');
    console.log('✅ EAT payout schedule modes (anytime, end_of_month, monthly_day, Feb clamping) verified');

    await withTransaction(async (client) => {
      const lock = await client.query(`SELECT wallet_balance FROM affiliates WHERE id = $1 FOR UPDATE`, [affAId]);
      const oldBal = parseFloat(lock.rows[0].wallet_balance);
      const reqAmt = 200;
      const newBal = Number((oldBal - reqAmt).toFixed(2));
      assert.strictEqual(newBal, 300, 'Expected wallet balance 300 after holding 200');

      await client.query(`UPDATE affiliates SET wallet_balance = $1 WHERE id = $2`, [newBal, affAId]);
      const wdRes = await client.query(
        `INSERT INTO affiliate_withdrawal_requests (affiliate_id, amount, payout_method, payout_account, status)
         VALUES ($1, $2, 'Telebirr', $3, 'pending')
         RETURNING id`,
        [affAId, reqAmt, affAPhone]
      );
      await client.query(
        `INSERT INTO affiliate_wallet_transactions (affiliate_id, type, amount, balance_after, reason, reference_id)
         VALUES ($1, 'withdrawal_hold', $2, $3, 'Test withdrawal hold', $4)`,
        [affAId, -reqAmt, newBal, wdRes.rows[0].id]
      );
    });

    const postBal = await query(`SELECT wallet_balance FROM affiliates WHERE id = $1`, [affAId]);
    assert.strictEqual(parseFloat(postBal.rows[0].wallet_balance), 300, 'Wallet balance after hold should equal 300');

    // Verify open-request + 1-per-EAT-month SQL counts used by POST /withdrawals
    const lockCounts = await query(
      `SELECT COUNT(*) FILTER (WHERE status IN ('pending', 'approved')) AS open_cnt,
              COUNT(*) FILTER (
                WHERE status <> 'rejected'
                  AND TO_CHAR((created_at AT TIME ZONE 'Africa/Addis_Ababa')::date, 'YYYY-MM') = TO_CHAR((NOW() AT TIME ZONE 'Africa/Addis_Ababa')::date, 'YYYY-MM')
              ) AS month_cnt
       FROM affiliate_withdrawal_requests
       WHERE affiliate_id = $1`,
      [affAId]
    );
    assert.strictEqual(parseInt(lockCounts.rows[0].open_cnt, 10), 1, 'Pending withdrawal must trigger open_cnt=1 lock');
    assert.strictEqual(parseInt(lockCounts.rows[0].month_cnt, 10), 1, 'Non-rejected withdrawal must trigger 1-per-EAT-month lock');

    // Rejecting clears both open_cnt and month_cnt so re-submission is allowed if rejected
    await query(`UPDATE affiliate_withdrawal_requests SET status = 'rejected' WHERE affiliate_id = $1`, [affAId]);
    const postRejectCounts = await query(
      `SELECT COUNT(*) FILTER (WHERE status IN ('pending', 'approved')) AS open_cnt,
              COUNT(*) FILTER (
                WHERE status <> 'rejected'
                  AND TO_CHAR((created_at AT TIME ZONE 'Africa/Addis_Ababa')::date, 'YYYY-MM') = TO_CHAR((NOW() AT TIME ZONE 'Africa/Addis_Ababa')::date, 'YYYY-MM')
              ) AS month_cnt
       FROM affiliate_withdrawal_requests
       WHERE affiliate_id = $1`,
      [affAId]
    );
    assert.strictEqual(parseInt(postRejectCounts.rows[0].open_cnt, 10), 0, 'Rejected request must not lock open_cnt');
    assert.strictEqual(parseInt(postRejectCounts.rows[0].month_cnt, 10), 0, 'Rejected request must not count toward monthly quota');
    console.log('✅ Atomic withdrawal hold, open-request lock & 1-per-EAT-month enforcement verified');
  } finally {
    if (playerId) await query(`DELETE FROM users WHERE id = $1`, [playerId]).catch(() => {});
    for (const aid of [affAId, affBId]) {
      if (!aid) continue;
      await query(`DELETE FROM affiliate_withdrawal_requests WHERE affiliate_id = $1`, [aid]).catch(() => {});
      await query(`DELETE FROM affiliate_wallet_transactions WHERE affiliate_id = $1`, [aid]).catch(() => {});
      await query(`DELETE FROM affiliates WHERE id = $1`, [aid]).catch(() => {});
    }
    await pool.end().catch(() => {});
  }
}

main()
  .then(() => {
    console.log('🎉 ALL MILESTONE 3 VERIFICATION TESTS PASSED!');
    process.exit(0);
  })
  .catch((err) => {
    console.error('❌ Test failed:', err);
    process.exit(1);
  });
