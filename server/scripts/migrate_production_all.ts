/**
 * server/scripts/migrate_production_all.ts
 * Guarded, idempotent Production Neon migration runner.
 * Strictly locks onto Production Neon host (ep-billowing-math-b4rewozh) from `.env`
 * and applies all 8 additive SQL migrations cleanly in chronological order.
 *
 * Flags:
 *   --check     Read-only pre-flight check (lists missing tables/columns, makes 0 writes)
 *   --live      Keep 'aviator' enabled instead of dark-launch disabled (default: disabled)
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

dotenv.config({ path: '.env', override: true });

const dbUrl = process.env.DATABASE_URL || '';
if (!dbUrl.includes('ep-billowing-math-b4rewozh') || dbUrl.includes('ep-twilight-darkness')) {
  console.error('❌ [Prod Migration] ABORT: DATABASE_URL in .env does not match Production Neon (ep-billowing-math-b4rewozh)!');
  process.exit(1);
}

const isCheckOnly = process.argv.includes('--check');
const keepLive = process.argv.includes('--live');

const { pool, checkDbConnection } = await import('../db.ts');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const MIGRATIONS_DIR = path.join(__dirname, '../db/migrations');

const ORDERED_MIGRATIONS = [
  '20261125_production_keno_schema.sql',
  '20261128_bonus_drops_and_grants.sql',
  '20261128_bonus_drop_games_unlock.sql',
  '20261128_bonus_drop_tension_fields.sql',
  '20261128_bonus_reward_settings.sql',
  '20261128_official_accounts_and_cashflow.sql',
  '20261128_player_compliance_tables.sql',
  '20261128_staging_aviator_schema.sql'
] as const;

const EXPECTED_TABLES = [
  'keno_rounds',
  'keno_tickets',
  'game_feature_flags',
  'bonus_drop_campaigns',
  'bonus_drop_claims',
  'bonus_reward_settings',
  'bonus_rule_audit_logs',
  'payment_accounts',
  'payment_account_audit_logs',
  'player_notes',
  'player_audit_logs',
  'aviator_rounds',
  'aviator_bets'
] as const;

const EXPECTED_COLUMNS = [
  'deposit_requests.target_account_id',
  'deposit_requests.target_account_number',
  'users.suspend_reason',
  'users.suspended_at'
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

  const missingTables = EXPECTED_TABLES.filter(t => !tSet.has(t));
  const missingColumns = EXPECTED_COLUMNS.filter(c => !cSet.has(c));
  return { missingTables, missingColumns };
}

async function main() {
  const hostMatch = dbUrl.match(/@([^/]+)/);
  console.log(`🚀 [Prod Migration] Target Neon host: ${hostMatch ? hostMatch[1] : 'unknown'}`);

  const health = await checkDbConnection();
  if (!health.connected) {
    console.error('❌ [Prod Migration] DB connection failed:', health.error);
    process.exit(1);
  }
  console.log(`✅ [Prod Migration] Connected cleanly (latency: ${health.latencyMs}ms)`);

  for (const file of ORDERED_MIGRATIONS) {
    const fullPath = path.join(MIGRATIONS_DIR, file);
    if (!fs.existsSync(fullPath)) {
      console.error(`❌ [Prod Migration] Missing migration file: ${fullPath}`);
      process.exit(1);
    }
  }

  const client = await pool.connect();
  try {
    if (isCheckOnly) {
      const { missingTables, missingColumns } = await inspectSchema(client);
      const pm = await client.query(`SELECT DISTINCT payment_method FROM deposit_requests`);
      console.log('🔍 [Prod Pre-Flight Check (--check)] Read-only results:');
      console.log('   Missing tables:', missingTables.length, missingTables);
      console.log('   Missing columns:', missingColumns.length, missingColumns);
      console.log('   Existing deposit_requests.payment_method values:', pm.rows.map(r => r.payment_method));
      return;
    }

    await client.query('BEGIN');

    for (const file of ORDERED_MIGRATIONS) {
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf-8');
      console.log(`📄 Applying ${file}...`);
      await client.query(sql);
    }

    if (!keepLive) {
      console.log(`🛡️ Setting 'fast-keno' and 'aviator' to disabled (0% dark launch) until Cloudflare deploy & Canary test...`);
      await client.query(
        `UPDATE game_feature_flags
         SET status = 'disabled', rollout_percent = 0, updated_at = CURRENT_TIMESTAMP
         WHERE game_key IN ('fast-keno', 'aviator')`
      );
    }

    await client.query('COMMIT');
    console.log('✅ [Prod Migration] Transaction committed cleanly!');

    const { missingTables, missingColumns } = await inspectSchema(client);
    if (missingTables.length > 0 || missingColumns.length > 0) {
      throw new Error(`Post-migration verification failed! Missing tables: ${missingTables.join(', ')} | columns: ${missingColumns.join(', ')}`);
    }

    const flagsRes = await client.query(`SELECT game_key, status, rollout_percent FROM game_feature_flags ORDER BY game_key`);
    console.log('🎉 [Prod Migration] Verified all 13 tables & 4 columns created cleanly!');
    console.log('🎛️ Feature flags state:', flagsRes.rows);
  } catch (err: any) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('❌ [Prod Migration Error]:', err?.message || err);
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
    console.error('❌ [Prod Migration Fatal]:', err);
    await pool.end().catch(() => {});
    process.exit(1);
  });
