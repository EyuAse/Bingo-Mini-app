import assert from 'assert';
import dotenv from 'dotenv';

dotenv.config({ path: '.env.staging.local', override: true });

if (
  !process.env.DATABASE_URL?.includes('ep-twilight-darkness-b49vvqvw') ||
  process.env.DATABASE_URL.includes('ep-billowing-math-b4rewozh')
) {
  console.error('❌ ABORT: test_affiliate_milestone2 must run strictly against Staging Neon DB (.env.staging.local)!');
  process.exit(1);
}

async function main() {
  const { query, pool } = await import('../db.ts');
  const {
    triggerRegistrationCommission,
    triggerDepositCommission,
    triggerTargetCommissionIfReached
  } = await import('../services/affiliateCommissionService.ts');

  const tag = `M2T${Date.now().toString().slice(-6)}`;
  const affCode = `AFF-${tag}`;
  const affPhone = `0999${tag.slice(-6)}`;
  const playerPhone = `0988${tag.slice(-6)}`;
  const linkToken = `TOK-${tag}`;

  let affiliateId: string | null = null;
  let linkId: string | null = null;
  let playerId: string | null = null;

  try {
    console.log('🧪 Starting Milestone 2 Affiliate Commission & Attribution Tests (Staging)...');

    // 1. Seed temporary invite link & approved affiliate (monthly_target_override = 1 so target triggers on 1st player)
    const linkRes = await query(
      `INSERT INTO affiliate_registration_links (token, label, max_uses, requires_approval, is_active)
       VALUES ($1, 'Milestone 2 Auto Test', 5, TRUE, TRUE)
       RETURNING id`,
      [linkToken]
    );
    linkId = linkRes.rows[0].id;

    const affRes = await query(
      `INSERT INTO affiliates (
         affiliate_code, full_name, phone, password_hash, status, approval_status, monthly_target_override, invited_by_token
       ) VALUES ($1, $2, $3, 'hash_placeholder', 'active', 'approved', 1, $4)
       RETURNING id`,
      [affCode, `Test Partner ${tag}`, affPhone, linkToken]
    );
    affiliateId = affRes.rows[0].id;
    assert(affiliateId, 'Affiliate should be created');

    // 2. Seed synthetic player bound to affiliateId
    const playerRes = await query(
      `INSERT INTO users (phone, full_name, role, status, referral_code, affiliate_id)
       VALUES ($1, $2, 'player', 'active', $3, $4)
       RETURNING id`,
      [playerPhone, `Test Player ${tag}`, `LOMI-${tag}`, affiliateId]
    );
    playerId = playerRes.rows[0].id;
    assert(playerId, 'Player should be created');

    // 3. Verify inactive Registration & Target rules award 0 commissions
    await triggerRegistrationCommission(playerId, affiliateId);
    await triggerTargetCommissionIfReached(affiliateId);

    const regComms = await query(
      `SELECT commission_type, amount FROM affiliate_commissions
       WHERE affiliate_id = $1 AND commission_type IN ('registration', 'target')`,
      [affiliateId]
    );
    assert.strictEqual(regComms.rows.length, 0, 'Inactive registration/target rules must award 0 commissions');
    console.log('✅ Inactive registration & target rules correctly award 0 commissions');

    // 4. Test First Deposit (ETB 300, no min threshold) -> 15% = ETB 45.00
    const firstSmallDep = await triggerDepositCommission(playerId, 300, `REF-FIRST300-${tag}`);
    assert(firstSmallDep && Math.abs(firstSmallDep.amount - 45) < 0.01, `Expected ETB 45.00 (15% of 300), got ${firstSmallDep?.amount}`);

    // Duplicate deposit_ref_id must be no-op
    const dupFirst = await triggerDepositCommission(playerId, 300, `REF-FIRST300-${tag}`);
    assert.strictEqual(dupFirst, null, 'Duplicate deposit_ref_id must not double-credit commission');

    // 5. Test Subsequent Lifetime Deposit (ETB 600) -> 15% = ETB 90.00
    const secondDep = await triggerDepositCommission(playerId, 600, `REF-SECOND600-${tag}`);
    assert(secondDep && Math.abs(secondDep.amount - 90) < 0.01, `Expected ETB 90.00 (15% of 600), got ${secondDep?.amount}`);

    // 6. Test Third Lifetime Deposit (ETB 500) -> 15% = ETB 75.00
    const thirdDep = await triggerDepositCommission(playerId, 500, `REF-THIRD500-${tag}`);
    assert(thirdDep && Math.abs(thirdDep.amount - 75) < 0.01, `Expected ETB 75.00 (15% of 500), got ${thirdDep?.amount}`);
    console.log('✅ Unified 15% Lifetime Deposit Commission verified across 1st & repeat deposits with idempotency');

    // 7. Verify wallet / pending totals match ledger cleanly
    const finalAff = await query(
      `SELECT wallet_balance, pending_commission, total_earned FROM affiliates WHERE id = $1`,
      [affiliateId]
    );
    const sumRes = await query(
      `SELECT
         COALESCE(SUM(amount) FILTER (WHERE status = 'approved'), 0) as app_sum,
         COALESCE(SUM(amount) FILTER (WHERE status = 'pending'), 0) as pend_sum
       FROM affiliate_commissions WHERE affiliate_id = $1`,
      [affiliateId]
    );
    const aRow = finalAff.rows[0];
    const sRow = sumRes.rows[0];
    assert(
      Math.abs(parseFloat(aRow.wallet_balance) - parseFloat(sRow.app_sum)) < 0.01,
      `Affiliate wallet (${aRow.wallet_balance}) should match approved sum (${sRow.app_sum})`
    );
    assert(
      Math.abs(parseFloat(aRow.pending_commission) - parseFloat(sRow.pend_sum)) < 0.01,
      `Affiliate pending (${aRow.pending_commission}) should match pending sum (${sRow.pend_sum})`
    );
    console.log('✅ Wallet balance & pending commission ledger invariants passed!');
  } finally {
    if (playerId) await query(`DELETE FROM users WHERE id = $1`, [playerId]).catch(() => {});
    if (affiliateId) {
      await query(`DELETE FROM affiliate_wallet_transactions WHERE affiliate_id = $1`, [affiliateId]).catch(() => {});
      await query(`DELETE FROM affiliate_commissions WHERE affiliate_id = $1`, [affiliateId]).catch(() => {});
      await query(`DELETE FROM affiliates WHERE id = $1`, [affiliateId]).catch(() => {});
    }
    if (linkId) await query(`DELETE FROM affiliate_registration_links WHERE id = $1`, [linkId]).catch(() => {});
    await pool.end().catch(() => {});
  }
}

main()
  .then(() => {
    console.log('🎉 ALL MILESTONE 2 AFFILIATE TESTS PASSED!');
    process.exit(0);
  })
  .catch((err) => {
    console.error('❌ Test failed:', err);
    process.exit(1);
  });
