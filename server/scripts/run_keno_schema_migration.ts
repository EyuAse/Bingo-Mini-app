import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

const useStaging = process.argv.includes('--staging');

if (useStaging) {
  dotenv.config({ path: '.env.staging.local', override: true });
  const dbUrl = process.env.DATABASE_URL || '';
  if (!dbUrl.includes('ep-twilight-darkness-b49vvqvw')) {
    console.error('❌ [Keno Migration] ABORT: --staging passed, but DATABASE_URL is not the Neon staging branch!');
    process.exit(1);
  }
} else {
  dotenv.config();
}

const { pool, checkDbConnection } = await import('../db.ts');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function applyKenoSchema() {
  const hostMatch = (process.env.DATABASE_URL || '').match(/@([^/]+)/);
  console.log(`🚀 [Keno Migration] Target Neon host: ${hostMatch ? hostMatch[1] : 'unknown'}`);

  const health = await checkDbConnection();
  if (!health.connected) {
    console.error('❌ [Keno Migration] DB connection failed:', health.error);
    process.exit(1);
  }
  console.log(`✅ [Keno Migration] Connected to Neon DB. Latency: ${health.latencyMs}ms`);

  const sqlPath = path.join(__dirname, '../db/migrations/20261125_production_keno_schema.sql');
  const sql = fs.readFileSync(sqlPath, 'utf-8');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    console.log('📄 [Keno Migration] Executing 100% additive DDL (keno_rounds, keno_tickets, game_feature_flags)...');
    await client.query(sql);
    await client.query('COMMIT');
    console.log('🎉 [Keno Migration] Success! keno_rounds, keno_tickets, and game_feature_flags are ready.');
  } catch (err: any) {
    await client.query('ROLLBACK');
    console.error('❌ [Keno Migration Error]:', err?.message || err);
    process.exit(1);
  } finally {
    client.release();
  }
}

applyKenoSchema()
  .then(async () => {
    await pool.end();
    console.log('🏁 [Keno Migration] Done.');
    process.exit(0);
  })
  .catch(async (err) => {
    console.error('❌ [Keno Migration Fatal]:', err);
    await pool.end();
    process.exit(1);
  });
