import assert from 'assert';
import http from 'http';
import express from 'express';
import { authRateLimitRouter, getRealClientIpKey, walletLimiter } from '../middleware/rateLimiters.ts';

async function main() {
  const app = express();
  app.set('trust proxy', 2);
  app.use(express.json());

  app.use('/api/auth', authRateLimitRouter, (req, res) => {
    res.json({ success: true, path: req.path, key: getRealClientIpKey(req) });
  });
  app.use('/api/wallet', walletLimiter, (_req, res) => {
    res.json({ success: true });
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as any;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // 1. Different CF-Connecting-IP values must get independent buckets even through shared proxy
    const resIpA = await fetch(`${baseUrl}/api/auth/check-telegram/1001`, {
      headers: {
        'cf-connecting-ip': '196.188.10.1',
        'x-forwarded-for': '196.188.10.1, 172.70.1.1'
      }
    });
    const resIpB = await fetch(`${baseUrl}/api/auth/check-telegram/1002`, {
      headers: {
        'cf-connecting-ip': '196.188.10.2',
        'x-forwarded-for': '196.188.10.2, 172.70.1.1'
      }
    });
    assert.strictEqual(resIpA.status, 200);
    assert.strictEqual(resIpB.status, 200);
    const bodyA = await resIpA.json();
    const bodyB = await resIpB.json();
    assert.strictEqual(bodyA.key, '196.188.10.1');
    assert.strictEqual(bodyB.key, '196.188.10.2');
    console.log('✅ Cloudflare + Render proxy IP extraction isolates distinct clients');

    // 2. Two Telegram users behind same Ethio Telecom CGNAT IP get separate /auth/telegram buckets
    const tgReq = (tgId: string) =>
      fetch(`${baseUrl}/api/auth/telegram`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'cf-connecting-ip': '196.188.50.99'
        },
        body: JSON.stringify({ telegramId: tgId })
      });

    for (let i = 0; i < 60; i++) {
      const r = await tgReq('1111111');
      assert.strictEqual(r.status, 200, `tgA call ${i + 1} should succeed`);
    }
    const tgABlocked = await tgReq('1111111');
    assert.strictEqual(tgABlocked.status, 429, '61st /telegram request for same tgA+IP should hit 429');

    const tgBAllowed = await tgReq('2222222');
    assert.strictEqual(tgBAllowed.status, 200, 'Different telegramId behind same CGNAT IP must NOT be blocked');
    console.log('✅ Shared CGNAT IP isolates /api/auth/telegram buckets per Telegram ID');

    // 3. /api/auth/admin-login burst (15 req) still triggers 429 brute-force protection
    const adminBurst: Promise<Response>[] = [];
    for (let i = 0; i < 15; i++) {
      adminBurst.push(
        fetch(`${baseUrl}/api/auth/admin-login`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'cf-connecting-ip': '196.188.77.77'
          },
          body: JSON.stringify({ pin: 'wrong' })
        })
      );
    }
    const adminResults = await Promise.all(adminBurst);
    assert.ok(adminResults.some((r) => r.status === 429), 'Admin login burst must trigger 429 protection');
    console.log('✅ Admin login brute-force 429 protection preserved');

    // 4. Read endpoint /api/auth/me must NOT be blocked by admin-login or telegram 429 on another IP/session
    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: {
        authorization: 'Bearer sample_user_jwt_token_1',
        'cf-connecting-ip': '196.188.77.77'
      }
    });
    assert.strictEqual(meRes.status, 200, 'Session read /api/auth/me must stay independent from admin-login lock');
    console.log('✅ Session reads (/me, /status) isolated from login brute-force limiters');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

main()
  .then(() => {
    console.log('🎉 ALL RATE LIMITER VERIFICATION CHECKS PASSED!');
    process.exit(0);
  })
  .catch((err) => {
    console.error('❌ Rate limiter test failed:', err);
    process.exit(1);
  });
