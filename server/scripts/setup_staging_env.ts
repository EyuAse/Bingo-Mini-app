import dotenv from 'dotenv';
import { Pool, neonConfig } from '@neondatabase/serverless';
import ws from 'ws';

dotenv.config({ path: '.env.staging.local', override: true });
neonConfig.webSocketConstructor = ws;

const stagingUrl = process.env.DATABASE_URL || '';
const testBotToken = process.env.TELEGRAM_BOT_TOKEN || '';

if (!stagingUrl.includes('ep-twilight-darkness-b49vvqvw')) {
  console.error('❌ ABORT: DATABASE_URL does not match the Neon staging branch host!');
  process.exit(1);
}

if (!testBotToken.startsWith('9117975031:')) {
  console.error('❌ ABORT: TELEGRAM_BOT_TOKEN does not match @LomibingoTestBot!');
  process.exit(1);
}

const pool = new Pool({ connectionString: stagingUrl });

async function main() {
  await pool.query(
    `INSERT INTO admin_settings (key, value, updated_at)
     VALUES ('telegram_bot_token', $1, CURRENT_TIMESTAMP)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = CURRENT_TIMESTAMP`,
    [testBotToken]
  );

  await pool.query(
    `INSERT INTO admin_settings (key, value, updated_at)
     VALUES ('telegram_auto_post_wins', 'false', CURRENT_TIMESTAMP)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = CURRENT_TIMESTAMP`
  );

  const stagingUrlVal = process.env.TELEGRAM_WEBAPP_URL || 'https://lomi-bingo-staging.onrender.com';

  await pool.query(
    `INSERT INTO admin_settings (key, value, updated_at)
     VALUES ('telegram_webapp_url', $1, CURRENT_TIMESTAMP)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = CURRENT_TIMESTAMP`,
    [stagingUrlVal]
  );

  await pool.query(
    `DELETE FROM admin_settings WHERE key = 'telegram_channel_id'`
  );

  const userCountRes = await pool.query(`SELECT COUNT(*)::int AS cnt FROM users`);
  const settingsRes = await pool.query(
    `SELECT key, LEFT(value, 16) AS preview FROM admin_settings WHERE key LIKE 'telegram%' ORDER BY key`
  );

  console.log('✅ Connected strictly to Neon STAGING branch (ep-twilight-darkness-b49vvqvw)');
  console.log(`📊 Staging users count: ${userCountRes.rows[0]?.cnt}`);
  console.log('🔒 Updated staging admin_settings:', settingsRes.rows);
  await pool.end();
}

main().catch(async (err) => {
  console.error('❌ Staging setup failed:', err);
  await pool.end();
  process.exit(1);
});
