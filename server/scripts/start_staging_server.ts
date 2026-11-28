import dotenv from 'dotenv';

// Load ONLY .env.staging.local before importing server.ts / db.ts
dotenv.config({ path: '.env.staging.local', override: true });

const dbUrl = process.env.DATABASE_URL || '';
const botToken = process.env.TELEGRAM_BOT_TOKEN || '';

if (!dbUrl.includes('ep-twilight-darkness-b49vvqvw')) {
  console.error('❌ FATAL ABORT: Staging server refused to start because DATABASE_URL is not the Neon staging branch!');
  process.exit(1);
}

if (!botToken.startsWith('9117975031:')) {
  console.error('❌ FATAL ABORT: Staging server refused to start because TELEGRAM_BOT_TOKEN is not @LomibingoTestBot!');
  process.exit(1);
}

console.log('🧪 [STAGING MODE] Locked to Neon staging branch (ep-twilight-darkness-b49vvqvw) & @LomibingoTestBot');

await import('../server.ts');
