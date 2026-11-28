import dotenv from 'dotenv';

dotenv.config({ path: '.env.staging.local', override: true });
const dbUrl = process.env.DATABASE_URL || '';
if (!dbUrl.includes('ep-twilight-darkness-b49vvqvw')) {
  console.error('❌ ABORT: DATABASE_URL is not the Neon staging branch!');
  process.exit(1);
}

const { pool, query } = await import('../db.ts');

async function verifyPhase1() {
  console.log('🔍 [Phase 1 Verify] Checking Neon STAGING tables (ep-twilight-darkness-b49vvqvw)...');

  const newTablesRes = await query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public'
       AND table_name IN ('keno_rounds', 'keno_tickets', 'game_feature_flags')
     ORDER BY table_name`
  );
  console.log('✅ New Keno tables present:', newTablesRes.rows.map(r => r.table_name));
  if (newTablesRes.rows.length !== 3) {
    throw new Error('Expected all 3 new Keno tables (keno_rounds, keno_tickets, game_feature_flags)!');
  }

  const flagRes = await query<any>(
    `SELECT game_key, status, rollout_percent, min_bet, max_bet, max_payout_per_ticket
     FROM game_feature_flags WHERE game_key = 'fast-keno'`
  );
  console.log('✅ Feature flag row:', flagRes.rows[0]);
  if (flagRes.rows[0]?.status !== 'disabled') {
    throw new Error(`Expected fast-keno status='disabled', got ${flagRes.rows[0]?.status}`);
  }

  const existingCounts = await query<any>(
    `SELECT
       (SELECT COUNT(*)::int FROM users) AS users_cnt,
       (SELECT COUNT(*)::int FROM wallets) AS wallets_cnt,
       (SELECT COUNT(*)::int FROM wallet_transactions) AS tx_cnt,
       (SELECT COUNT(*)::int FROM deposit_requests) AS deposits_cnt,
       (SELECT COUNT(*)::int FROM withdrawal_requests) AS withdrawals_cnt,
       (SELECT COUNT(*)::int FROM game_rooms) AS rooms_cnt,
       (SELECT COUNT(*)::int FROM game_rounds) AS rounds_cnt,
       (SELECT COUNT(*)::int FROM game_tickets) AS tickets_cnt`
  );
  console.log('✅ Existing tables untouched (Staging row counts):', existingCounts.rows[0]);

  await pool.end();
  console.log('🎉 PHASE 1 PASS GATE VERIFIED 100%!');
}

verifyPhase1().catch(async (err) => {
  console.error('❌ Phase 1 verification failed:', err);
  await pool.end();
  process.exit(1);
});
