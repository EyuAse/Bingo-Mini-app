import fs from 'fs';
import express from 'express';
import http from 'http';

// Load Staging env BEFORE importing db-dependent modules when running standalone
if (fs.existsSync('.env.staging.local')) {
  const envLines = fs.readFileSync('.env.staging.local', 'utf8').split(/\r?\n/);
  for (const line of envLines) {
    const m = line.match(/^([^#=]+)=(.*)$/);
    if (m) process.env[m[1].trim()] = m[2].trim();
  }
}

async function main() {
  const { default: jwt } = await import('jsonwebtoken');
  const { default: walletRouter } = await import('../routes/wallet.ts');
  const { adminTransactionsRouter } = await import('../routes/admin_transactions.ts');
  const { adminCashflowRouter } = await import('../routes/admin_cashflow.ts');
  const { pool } = await import('../db.ts');
  const { initSocketIO } = await import('../io.ts');

  const app = express();
  app.use(express.json());
  const srv = http.createServer(app);
  initSocketIO(srv, '*');
  app.use('/api/wallet', walletRouter);
  app.use('/api/admin/cashflow', adminCashflowRouter);
  app.use('/api/admin', adminTransactionsRouter);

  await new Promise<void>(resolve => srv.listen(0, '127.0.0.1', resolve));
  const addr = srv.address() as { port: number };
  const base = `http://127.0.0.1:${addr.port}`;

  const adminRow = await pool.query(`SELECT id, full_name FROM users WHERE role = 'admin' LIMIT 1`);
  const adminUser = adminRow.rows[0] || { id: '00000000-0000-4000-8000-000000000001', full_name: 'Admin' };
  const adminToken = jwt.sign(
    { id: adminUser.id, role: 'admin', fullName: adminUser.full_name || 'Admin' },
    process.env.JWT_SECRET!,
    { expiresIn: '1h' }
  );

  const reqJson = async (url: string, opts: RequestInit = {}) => {
    const r = await fetch(`${base}${url}`, opts);
    const data = await r.json();
    return { status: r.status, data };
  };

  let createdId: string | null = null;
  try {
    // 1. Public deposit-accounts
    const pub1 = await reqJson('/api/wallet/deposit-accounts');
    if (pub1.status !== 200 || !pub1.data.success || pub1.data.accounts.length < 3) {
      throw new Error(`Public deposit-accounts failed: ${JSON.stringify(pub1)}`);
    }
    console.log('✅ Public deposit-accounts:', pub1.data.accounts.length, 'active');

    // 2. Admin GET official-accounts
    const admList = await reqJson('/api/admin/official-accounts', {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    if (admList.status !== 200 || !admList.data.success) {
      throw new Error(`Admin official-accounts failed: ${JSON.stringify(admList)}`);
    }
    console.log('✅ Admin official-accounts stats:', JSON.stringify(admList.data.stats));

    // 3. Create M-Pesa test account -> Unverified Guard -> Verify -> Toggle ON -> Check public -> Toggle OFF -> Deactivate -> Reactivate -> Delete
    const created = await reqJson('/api/admin/official-accounts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        provider: 'M-Pesa',
        accountNumber: '0700998877',
        accountName: 'Test Official M-Pesa',
        dailyLimit: 50000,
        maxPerDeposit: 5000
      })
    });
    if (created.status !== 200 || !created.data.success) {
      throw new Error(`Create failed: ${JSON.stringify(created)}`);
    }
    createdId = created.data.account.id;

    const badToggle = await reqJson(`/api/admin/official-accounts/${createdId}/toggle`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    if (badToggle.status !== 400) {
      throw new Error(`Expected 400 unverified toggle guard, got ${badToggle.status}`);
    }

    const ver = await reqJson(`/api/admin/official-accounts/${createdId}/verify`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    if (ver.status !== 200) throw new Error(`Verify failed: ${JSON.stringify(ver)}`);

    const togOn = await reqJson(`/api/admin/official-accounts/${createdId}/toggle`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    if (togOn.status !== 200 || !togOn.data.account.is_active) {
      throw new Error(`Toggle ON failed: ${JSON.stringify(togOn)}`);
    }

    const pub2 = await reqJson('/api/wallet/deposit-accounts');
    if (!pub2.data.accounts.some((a: any) => a.id === createdId)) {
      throw new Error('Public deposit-accounts did not show newly toggled ON account!');
    }

    const togOff = await reqJson(`/api/admin/official-accounts/${createdId}/toggle`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    if (togOff.status !== 200 || togOff.data.account.is_active) {
      throw new Error(`Toggle OFF failed: ${JSON.stringify(togOff)}`);
    }

    const pub3 = await reqJson('/api/wallet/deposit-accounts');
    if (pub3.data.accounts.some((a: any) => a.id === createdId)) {
      throw new Error('Public deposit-accounts still showed paused account!');
    }

    const deact = await reqJson(`/api/admin/official-accounts/${createdId}/deactivate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ reason: 'E2E cleanup test' })
    });
    if (deact.status !== 200) throw new Error(`Deactivate failed: ${JSON.stringify(deact)}`);

    const react = await reqJson(`/api/admin/official-accounts/${createdId}/reactivate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    if (react.status !== 200) throw new Error(`Reactivate failed: ${JSON.stringify(react)}`);

    const del = await reqJson(`/api/admin/official-accounts/${createdId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    if (del.status !== 200) throw new Error(`Delete failed: ${JSON.stringify(del)}`);
    createdId = null;
    console.log('✅ Official accounts full lifecycle passed & cleaned up');

    // 4. Cashier ledger check
    const cashier = await reqJson('/api/admin/cashier-ledger?timeframe=all&limit=10', {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    if (cashier.status !== 200 || !cashier.data.success) {
      throw new Error(`Cashier ledger failed: ${JSON.stringify(cashier)}`);
    }
    console.log('✅ Cashier ledger stats:', JSON.stringify(cashier.data.stats), 'rows:', cashier.data.transactions.length);

    // 5. All 5 Cashflow endpoints
    for (const ep of [
      '/api/admin/cashflow/kpis?period=today',
      '/api/admin/cashflow/trend?period=week',
      '/api/admin/cashflow/stream?period=month&limit=10',
      '/api/admin/cashflow/gaming-breakdown?period=all',
      '/api/admin/cashflow/treasury-balance'
    ]) {
      const cf = await reqJson(ep, { headers: { Authorization: `Bearer ${adminToken}` } });
      if (cf.status !== 200 || !cf.data.success) {
        throw new Error(`Cashflow endpoint ${ep} failed: ${JSON.stringify(cf)}`);
      }
      console.log(`✅ Cashflow ${ep} OK`);
    }
  } finally {
    if (createdId) {
      await pool.query(`DELETE FROM payment_accounts WHERE id = $1`, [createdId]).catch(() => {});
    }
    srv.close();
    await pool.end();
  }
  process.exit(0);
}

main().catch(err => {
  console.error('❌ Verification failed:', err);
  process.exit(1);
});
