import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { Pool, neonConfig } from '@neondatabase/serverless';
import ws from 'ws';

neonConfig.webSocketConstructor = ws;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function applyAffiliateSchema() {
  const stagingEnvPath = path.resolve(__dirname, '../../.env.staging.local');
  if (!fs.existsSync(stagingEnvPath)) {
    console.error('❌ [Affiliate Migration] .env.staging.local not found. Aborting to protect Production.');
    process.exit(1);
  }

  const parsed = dotenv.parse(fs.readFileSync(stagingEnvPath, 'utf-8'));
  const stagingDbUrl = parsed.DATABASE_URL || '';

  if (
    !stagingDbUrl.includes('ep-twilight-darkness-b49vvqvw') ||
    stagingDbUrl.includes('ep-billowing-math-b4rewozh')
  ) {
    console.error('❌ [Affiliate Migration] ABORT: DATABASE_URL in .env.staging.local is not the Staging Neon branch!');
    process.exit(1);
  }

  const pool = new Pool({ connectionString: stagingDbUrl });
  console.log('🚀 [Affiliate Migration] Connecting to Staging Neon PostgreSQL (ep-twilight-darkness-b49vvqvw)...');

  const client = await pool.connect();
  try {
    const baseSqlPath = path.join(__dirname, '../db/migrations/20261129_affiliate_agent_system.sql');
    const ruleSqlPath = path.join(__dirname, '../db/migrations/20261129_affiliate_15pct_lifetime.sql');
    const payoutSqlPath = path.join(__dirname, '../db/migrations/20261129_affiliate_payout_schedule_v2.sql');
    const baseSql = fs.readFileSync(baseSqlPath, 'utf-8');
    const ruleSql = fs.existsSync(ruleSqlPath) ? fs.readFileSync(ruleSqlPath, 'utf-8') : '';
    const payoutSql = fs.existsSync(payoutSqlPath) ? fs.readFileSync(payoutSqlPath, 'utf-8') : '';

    await client.query('BEGIN');
    console.log('📄 [Affiliate Migration] Executing additive DDL, 15% lifetime rules & payout schedule v2 on Staging...');
    await client.query(baseSql);
    if (ruleSql) {
      await client.query(ruleSql);
    }
    if (payoutSql) {
      await client.query(payoutSql);
    }
    await client.query('COMMIT');

    const [rulesRes, payoutRes, tablesRes, userColRes] = await Promise.all([
      client.query(
        `SELECT commission_type, version, calc_mode, rate_or_amount, min_qualifying_deposit, min_monthly_players, auto_approve, is_active
         FROM affiliate_commission_rules
         ORDER BY id ASC`
      ),
      client.query(`SELECT * FROM affiliate_payout_settings WHERE id = 1`),
      client.query(
        `SELECT table_name
         FROM information_schema.tables
         WHERE table_schema = 'public' AND table_name LIKE 'affiliate%'
         ORDER BY table_name`
      ),
      client.query(
        `SELECT column_name, data_type, is_nullable
         FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'affiliate_id'`
      )
    ]);

    console.log('🎉 [Affiliate Migration] Applied cleanly to Staging. Affiliate tables:', tablesRes.rows.map((r: any) => r.table_name));
    console.log('👤 [users.affiliate_id column]:', userColRes.rows[0] || null);
    console.log('📊 [Seeded Rules]:', rulesRes.rows.length);
    console.table(rulesRes.rows);
    console.log('⚙️ [Payout Settings]:', payoutRes.rows[0]);
  } catch (err: any) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('❌ [Affiliate Migration Error]:', err?.message || err);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
}

applyAffiliateSchema().then(() => {
  console.log('🏁 [Affiliate Migration] Staging schema ready.');
  process.exit(0);
});
