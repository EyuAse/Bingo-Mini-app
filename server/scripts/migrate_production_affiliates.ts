/**
 * server/scripts/migrate_production_affiliates.ts
 * Guarded, idempotent Production Neon affiliate migration runner.
 * Strictly locks onto Production Neon host (ep-billowing-math-b4rewozh) from `.env`
 * and applies all 3 additive affiliate SQL migrations atomically inside a transaction.
 *
 * Flags:
 *   --check   Read-only pre-flight inspection (lists missing tables/columns, 0 writes)
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

dotenv.config({ path: '.env', override: true });

const dbUrl = process.env.DATABASE_URL || '';
if (!dbUrl.includes('ep-billowing-math-b4rewozh') || dbUrl.includes('ep-twilight-darkness')) {
  console.error('❌ [Prod Affiliate Migration] ABORT: DATABASE_URL in .env does not match Production Neon (ep-billowing-math-b4rewozh)!');
  process.exit(1);
}

const isCheckOnly = process.argv.includes('--check');

const { pool, checkDbConnection } = await import('../db.ts');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const MIGRATIONS_DIR = path.join(__dirname, '../db/migrations');

const ORDERED_MIGRATIONS = [
  '20261129_affiliate_agent_system.sql',
  '20261129_affiliate_15pct_lifetime.sql',
  '20261129_affiliate_payout_schedule_v2.sql'
] as const;

const EXPECTED_TABLES = [
  'affiliates',
  'affiliate_registration_links',
  'affiliate_commission_rules',
  'affiliate_payout_settings',
  'affiliate_commissions',
  'affiliate_wallet_transactions',
  'affiliate_withdrawal_requests',
  'affiliate_audit_logs',
  'affiliate_tg_pending'
] as const;

const EXPECTED_COLUMNS = [
  'users.affiliate_id',
  'affiliate_payout_settings.payout_day',
  'affiliate_payout_settings.one_withdrawal_per_month'
] as const;

async function inspectSchema(client: any) {
  const tRes = await client.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`
  );
  const cRes = await client.query<{ tc: string }>(
    `SELECT table_name || '.' || column_name AS tc FROM information_schema.columns WHERE table_schema = 'public'`
  );
  const tSet = new Set(tRes.rows.map((r: any) => r.table_name));
  const cSet = new Set(cRes.rows.map((r: any) => r.tc));

  const missingTables = EXPECTED_TABLES.filter((t) => !tSet.has(t));
  const missingColumns = EXPECTED_COLUMNS.filter((c) => !cSet.has(c));
  return { missingTables, missingColumns };
}

async function main() {
  const hostMatch = dbUrl.match(/@([^/]+)/);
  console.log(`🚀 [Prod Affiliate Migration] Target Neon host: ${hostMatch ? hostMatch[1] : 'unknown'}`);

  const health = await checkDbConnection();
  if (!health.connected) {
    console.error('❌ [Prod Affiliate Migration] DB connection failed:', health.error);
    process.exit(1);
  }
  console.log(`✅ [Prod Affiliate Migration] Connected cleanly (latency: ${health.latencyMs}ms)`);

  for (const file of ORDERED_MIGRATIONS) {
    const fullPath = path.join(MIGRATIONS_DIR, file);
    if (!fs.existsSync(fullPath)) {
      console.error(`❌ [Prod Affiliate Migration] Missing migration file: ${fullPath}`);
      process.exit(1);
    }
  }

  const client = await pool.connect();
  try {
    if (isCheckOnly) {
      const { missingTables, missingColumns } = await inspectSchema(client);
      const usersCountRes = await client.query(`SELECT COUNT(*)::int AS cnt FROM users`);
      console.log('🔍 [Prod Affiliate Pre-Flight Check (--check)] Read-only results:');
      console.log('   Live users count:', usersCountRes.rows[0]?.cnt ?? 0);
      console.log('   Missing affiliate tables:', missingTables.length, missingTables);
      console.log('   Missing affiliate columns:', missingColumns.length, missingColumns);
      return;
    }

    await client.query('BEGIN');

    for (const file of ORDERED_MIGRATIONS) {
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf-8');
      console.log(`📄 Applying ${file}...`);
      await client.query(sql);
    }

    await client.query('COMMIT');
    console.log('✅ [Prod Affiliate Migration] Transaction committed cleanly!');

    const { missingTables, missingColumns } = await inspectSchema(client);
    if (missingTables.length > 0 || missingColumns.length > 0) {
      throw new Error(
        `Post-migration verification failed! Missing tables: ${missingTables.join(', ')} | Missing columns: ${missingColumns.join(', ')}`
      );
    }

    const [rulesRes, payoutRes, affCountRes] = await Promise.all([
      client.query(
        `SELECT commission_type, version, calc_mode, rate_or_amount, auto_approve, is_active
         FROM affiliate_commission_rules
         ORDER BY id ASC`
      ),
      client.query(`SELECT * FROM affiliate_payout_settings WHERE id = 1`),
      client.query(`SELECT COUNT(*)::int AS cnt FROM affiliates`)
    ]);

    console.log('🎉 [Prod Affiliate Migration] Verified all 9 affiliate tables & 3 columns created cleanly!');
    console.table(rulesRes.rows);
    console.log('⚙️ [Payout Settings]:', payoutRes.rows[0]);
    console.log('👤 [Affiliates Row Count]:', affCountRes.rows[0]?.cnt ?? 0);
  } catch (err: any) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('❌ [Prod Affiliate Migration Error]:', err?.message || err);
    process.exit(1);
  } finally {
    client.release();
  }
}

main()
  .then(async () => {
    await pool.end();
    process.exit(0);
  })
  .catch(async (err) => {
    console.error('❌ [Prod Affiliate Migration Fatal]:', err);
    await pool.end().catch(() => {});
    process.exit(1);
  });
