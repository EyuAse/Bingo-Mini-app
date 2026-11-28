import { Router, Response } from 'express';
import { query, withTransaction } from '../db.ts';
import { requireAdmin, AuthenticatedRequest } from '../middleware/auth.ts';
import { io } from '../io.ts';

export const adminTransactionsRouter = Router();

const ALLOWED_PROVIDERS = ['Telebirr', 'CBE', 'M-Pesa'] as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function normalizeProvider(raw: unknown): string {
  const val = String(raw || '').trim();
  const lower = val.toLowerCase();
  if (lower === 'telebirr') return 'Telebirr';
  if (lower === 'cbe' || lower === 'cbe birr') return 'CBE';
  if (lower === 'm-pesa' || lower === 'mpesa') return 'M-Pesa';
  return val;
}

function getActorName(req: AuthenticatedRequest): string {
  return req.user?.fullName || req.user?.telegramUsername || 'Admin';
}

/**
 * GET /api/admin/official-accounts
 * Lists all platform official deposit accounts with EAT daily turnover,
 * 30-day aggregates, recent confirmed deposits, audit logs, and desk KPIs.
 */
adminTransactionsRouter.get('/official-accounts', requireAdmin, async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const [accountsRes, todayAttrRes, todayLegacyRes, vol30dAttrRes, vol30dLegacyRes, recentDepsRes, auditsRes] =
      await Promise.all([
        query(`
          SELECT
            id, provider, account_title, account_number, account_name,
            owner_label, badge, is_active, is_primary, is_verified,
            status, daily_limit, max_per_deposit, auto_pause_at_daily_limit,
            deactivation_reason, display_order, notes, created_at, updated_at
          FROM payment_accounts
          ORDER BY
            CASE provider WHEN 'Telebirr' THEN 1 WHEN 'CBE' THEN 2 WHEN 'M-Pesa' THEN 3 ELSE 4 END,
            is_primary DESC,
            display_order ASC,
            created_at ASC
        `),
        // EAT (UTC+3) today attributed deposits
        query(`
          SELECT
            target_account_id,
            COALESCE(SUM(amount), 0) AS amt,
            COUNT(*) AS cnt
          FROM deposit_requests
          WHERE status = 'approved'
            AND target_account_id IS NOT NULL
            AND (created_at AT TIME ZONE 'Africa/Addis_Ababa')::date = (NOW() AT TIME ZONE 'Africa/Addis_Ababa')::date
          GROUP BY target_account_id
        `),
        // EAT today unattributed legacy deposits (summed for global KPIs without false-pausing individual cards)
        query(`
          SELECT
            payment_method,
            COALESCE(SUM(amount), 0) AS amt,
            COUNT(*) AS cnt
          FROM deposit_requests
          WHERE status = 'approved'
            AND target_account_id IS NULL
            AND (created_at AT TIME ZONE 'Africa/Addis_Ababa')::date = (NOW() AT TIME ZONE 'Africa/Addis_Ababa')::date
          GROUP BY payment_method
        `),
        // 30-day volume attributed per target account
        query(`
          SELECT
            target_account_id,
            COALESCE(SUM(amount), 0) AS amt,
            COUNT(*) AS cnt,
            MAX(created_at) AS last_dep
          FROM deposit_requests
          WHERE status = 'approved'
            AND target_account_id IS NOT NULL
            AND created_at >= NOW() - INTERVAL '30 days'
          GROUP BY target_account_id
        `),
        // 30-day unattributed legacy deposits grouped by provider
        query(`
          SELECT
            payment_method,
            COALESCE(SUM(amount), 0) AS amt,
            COUNT(*) AS cnt,
            MAX(created_at) AS last_dep
          FROM deposit_requests
          WHERE status = 'approved'
            AND target_account_id IS NULL
            AND created_at >= NOW() - INTERVAL '30 days'
          GROUP BY payment_method
        `),
        // Lightweight recent approved deposits (omits receipt_image)
        query(`
          SELECT
            dr.id,
            dr.amount,
            dr.payment_method,
            dr.target_account_id,
            dr.transaction_ref,
            dr.created_at,
            COALESCE(u.full_name, u.first_name, 'Player') AS player_name
          FROM deposit_requests dr
          LEFT JOIN users u ON dr.user_id = u.id
          WHERE dr.status = 'approved'
          ORDER BY dr.created_at DESC
          LIMIT 100
        `),
        query(`
          SELECT id, payment_account_id, actor_name, action, created_at
          FROM payment_account_audit_logs
          ORDER BY created_at DESC
          LIMIT 400
        `)
      ]);

    const todayById = new Map<string, { amt: number; cnt: number }>();
    for (const r of todayAttrRes.rows) {
      todayById.set(r.target_account_id, {
        amt: parseFloat(r.amt || '0'),
        cnt: parseInt(r.cnt || '0', 10)
      });
    }

    const vol30dById = new Map<string, { amt: number; cnt: number; lastDep: string | null }>();
    for (const r of vol30dAttrRes.rows) {
      vol30dById.set(r.target_account_id, {
        amt: parseFloat(r.amt || '0'),
        cnt: parseInt(r.cnt || '0', 10),
        lastDep: r.last_dep || null
      });
    }

    // Track first primary (or first listed) per provider for legacy unattributed 30d history display
    const primaryFallbackByProvider = new Map<string, string>();
    for (const acc of accountsRes.rows) {
      if (!primaryFallbackByProvider.has(acc.provider) && acc.is_primary) {
        primaryFallbackByProvider.set(acc.provider, acc.id);
      }
    }
    for (const acc of accountsRes.rows) {
      if (!primaryFallbackByProvider.has(acc.provider)) {
        primaryFallbackByProvider.set(acc.provider, acc.id);
      }
    }

    const accounts = accountsRes.rows.map((acc: any) => {
      const attrToday = todayById.get(acc.id);
      const isProviderFallback = primaryFallbackByProvider.get(acc.provider) === acc.id;
      const legacyTodayRow = isProviderFallback
        ? todayLegacyRes.rows.find((r: any) => String(r.payment_method).toLowerCase() === String(acc.provider).toLowerCase())
        : null;

      // Daily limit auto-pause evaluates strictly attributed today's deposits + fallback only if primary
      const attributedTodayAmt = attrToday?.amt || 0;
      const receivedToday = attributedTodayAmt + parseFloat(legacyTodayRow?.amt || '0');

      const v30dAttr = vol30dById.get(acc.id);
      const legacy30d = isProviderFallback
        ? vol30dLegacyRes.rows.find((r: any) => String(r.payment_method).toLowerCase() === String(acc.provider).toLowerCase())
        : null;

      const total30d = (v30dAttr?.amt || 0) + parseFloat(legacy30d?.amt || '0');
      const count30d = (v30dAttr?.cnt || 0) + parseInt(legacy30d?.cnt || '0', 10);
      const avgDeposit = count30d > 0 ? Math.round(total30d / count30d) : 0;

      const attrLast = v30dAttr?.lastDep ? new Date(v30dAttr.lastDep).getTime() : 0;
      const legLast = legacy30d?.last_dep ? new Date(legacy30d.last_dep).getTime() : 0;
      const lastDeposit =
        attrLast || legLast ? new Date(Math.max(attrLast, legLast)).toISOString() : null;

      const recentDeposits = recentDepsRes.rows
        .filter((d: any) => {
          if (d.target_account_id) return d.target_account_id === acc.id;
          return isProviderFallback && String(d.payment_method).toLowerCase() === String(acc.provider).toLowerCase();
        })
        .slice(0, 5)
        .map((d: any) => ({
          id: d.id,
          playerName: d.player_name || 'Player',
          amount: parseFloat(d.amount || '0'),
          ref: d.transaction_ref,
          createdAt: d.created_at
        }));

      const auditLogs = auditsRes.rows
        .filter((l: any) => l.payment_account_id === acc.id)
        .map((l: any) => ({
          id: l.id,
          actor: l.actor_name,
          action: l.action,
          createdAt: l.created_at
        }));

      let currentStatus = acc.status;
      let isActive = !!acc.is_active;
      const limitNum = parseFloat(acc.daily_limit || '0');

      if (acc.auto_pause_at_daily_limit && currentStatus === 'Active' && limitNum > 0 && receivedToday >= limitNum) {
        currentStatus = 'Paused';
        isActive = false;
      }

      return {
        id: acc.id,
        provider: acc.provider,
        accountNumber: acc.account_number,
        accountName: acc.account_name,
        accountTitle: acc.account_title || `${String(acc.provider).toUpperCase()} OFFICIAL`,
        badge: acc.badge || 'Verified Rail',
        ownerLabel: acc.owner_label || 'Platform Treasury',
        isActive,
        dailyLimit: limitNum,
        maxPerDeposit: parseFloat(acc.max_per_deposit || '0'),
        autoPauseAtDailyLimit: !!acc.auto_pause_at_daily_limit,
        status: currentStatus,
        isPrimary: !!acc.is_primary,
        isVerified: !!acc.is_verified,
        deactivationReason: acc.deactivation_reason || null,
        displayOrder: acc.display_order || 1,
        notes: acc.notes || null,
        agentId: 'PLATFORM',
        agent: {
          id: 'PLATFORM',
          name: acc.owner_label || 'Platform Treasury',
          code: acc.badge || 'OFFICIAL',
          city: acc.provider
        },
        receivedToday,
        total30d,
        count30d,
        avgDeposit,
        lastDeposit,
        recentDeposits,
        auditLogs,
        createdAt: acc.created_at,
        updatedAt: acc.updated_at
      };
    });

    const activeCount = accounts.filter(a => a.status === 'Active').length;
    const pausedCount = accounts.filter(a => a.status === 'Paused').length;
    const pendingCount = accounts.filter(a => a.status === 'Pending').length;
    const deactivatedCount = accounts.filter(a => a.status === 'Deactivated').length;
    const nearLimitCount = accounts.filter(
      a => a.status === 'Active' && a.dailyLimit > 0 && a.receivedToday / a.dailyLimit >= 0.8
    ).length;

    const totalTodayAttrAmt = todayAttrRes.rows.reduce((s: number, r: any) => s + parseFloat(r.amt || '0'), 0);
    const totalTodayLegAmt = todayLegacyRes.rows.reduce((s: number, r: any) => s + parseFloat(r.amt || '0'), 0);
    const totalTodayAttrCnt = todayAttrRes.rows.reduce((s: number, r: any) => s + parseInt(r.cnt || '0', 10), 0);
    const totalTodayLegCnt = todayLegacyRes.rows.reduce((s: number, r: any) => s + parseInt(r.cnt || '0', 10), 0);

    return res.json({
      success: true,
      stats: {
        activeCount,
        totalCount: accounts.length,
        pausedCount,
        pendingCount,
        deactivatedCount,
        nearLimitCount,
        receivedToday: totalTodayAttrAmt + totalTodayLegAmt,
        confirmedDepositsToday: totalTodayAttrCnt + totalTodayLegCnt
      },
      accounts
    });
  } catch (error: any) {
    console.error('❌ [Admin GET Official Accounts Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to fetch official accounts' });
  }
});

/**
 * POST /api/admin/official-accounts
 * Creates a new official receiving account in Pending (unverified) state.
 */
adminTransactionsRouter.post('/official-accounts', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const cleanProvider = normalizeProvider(req.body.provider);
    if (!ALLOWED_PROVIDERS.includes(cleanProvider as any)) {
      return res.status(400).json({ success: false, error: 'Provider must be Telebirr, CBE, or M-Pesa.' });
    }

    const cleanNumber = String(req.body.accountNumber || '').trim().replace(/\s+/g, '');
    const cleanName = String(req.body.accountName || '').trim();
    if (!cleanNumber || cleanNumber.length < 8 || !cleanName) {
      return res.status(400).json({ success: false, error: 'Valid account number and holder name are required.' });
    }

    // Check duplicate scoped to (provider, account_number) so CBE & Telebirr can share a phone number
    const existing = await query(
      `SELECT id FROM payment_accounts WHERE provider = $1 AND account_number = $2`,
      [cleanProvider, cleanNumber]
    );
    if (existing.rows.length > 0) {
      return res.status(400).json({
        success: false,
        error: `This ${cleanProvider} account number is already registered.`
      });
    }

    const cleanTitle = String(req.body.accountTitle || `${cleanProvider.toUpperCase()} OFFICIAL`).trim();
    const cleanBadge = String(req.body.badge || 'Verified Rail').trim();
    const cleanOwner = String(req.body.ownerLabel || 'Platform Treasury').trim();
    const dailyLimit =
      typeof req.body.dailyLimit === 'number' && req.body.dailyLimit > 0 ? req.body.dailyLimit : 100000;
    const maxPerDeposit =
      typeof req.body.maxPerDeposit === 'number' && req.body.maxPerDeposit > 0 ? req.body.maxPerDeposit : 10000;
    const autoPause = req.body.autoPauseAtDailyLimit !== false;
    const displayOrder = typeof req.body.displayOrder === 'number' ? req.body.displayOrder : 1;

    const inserted = await query(
      `INSERT INTO payment_accounts (
         provider, account_title, account_number, account_name, owner_label, badge,
         is_active, is_primary, is_verified, status, daily_limit, max_per_deposit,
         auto_pause_at_daily_limit, display_order
       )
       VALUES ($1, $2, $3, $4, $5, $6, false, false, false, 'Pending', $7, $8, $9, $10)
       RETURNING *`,
      [
        cleanProvider,
        cleanTitle,
        cleanNumber,
        cleanName,
        cleanOwner,
        cleanBadge,
        dailyLimit,
        maxPerDeposit,
        autoPause,
        displayOrder
      ]
    );

    const acc = inserted.rows[0];
    await query(
      `INSERT INTO payment_account_audit_logs (payment_account_id, actor_name, action) VALUES ($1, $2, $3)`,
      [acc.id, getActorName(req), 'Account added (awaiting verification)']
    );

    io.emit('official_accounts_updated', { id: acc.id, provider: acc.provider, action: 'created' });

    return res.json({
      success: true,
      account: acc,
      message: 'Deposit account added. Verify it before turning it live.'
    });
  } catch (error: any) {
    console.error('❌ [Admin Create Official Account Error]:', error);
    return res.status(500).json({ success: false, error: error.message || 'Failed to add official account' });
  }
});

/**
 * PUT /api/admin/official-accounts/:id
 * Edits official account details; requires re-verification if provider or account number changes.
 */
adminTransactionsRouter.put('/official-accounts/:id', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    if (!UUID_RE.test(id)) {
      return res.status(400).json({ success: false, error: 'Invalid account ID.' });
    }

    const currentRes = await query(`SELECT * FROM payment_accounts WHERE id = $1`, [id]);
    if (currentRes.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Official account not found.' });
    }
    const current = currentRes.rows[0];

    const nextProvider = req.body.provider ? normalizeProvider(req.body.provider) : current.provider;
    if (!ALLOWED_PROVIDERS.includes(nextProvider as any)) {
      return res.status(400).json({ success: false, error: 'Provider must be Telebirr, CBE, or M-Pesa.' });
    }

    const nextNumber = req.body.accountNumber
      ? String(req.body.accountNumber).trim().replace(/\s+/g, '')
      : current.account_number;
    if (nextNumber.length < 8) {
      return res.status(400).json({ success: false, error: 'Account number must be at least 8 characters.' });
    }

    const numberOrProviderChanged = nextProvider !== current.provider || nextNumber !== current.account_number;

    if (numberOrProviderChanged) {
      const dup = await query(
        `SELECT id FROM payment_accounts WHERE provider = $1 AND account_number = $2 AND id != $3`,
        [nextProvider, nextNumber, id]
      );
      if (dup.rows.length > 0) {
        return res.status(400).json({
          success: false,
          error: `Another ${nextProvider} account already uses ${nextNumber}.`
        });
      }
    }

    const updates: string[] = [];
    const values: any[] = [];
    let idx = 1;

    if (nextProvider !== current.provider) {
      updates.push(`provider = $${idx++}`);
      values.push(nextProvider);
    }
    if (nextNumber !== current.account_number) {
      updates.push(`account_number = $${idx++}`);
      values.push(nextNumber);
    }
    if (typeof req.body.accountTitle === 'string' && req.body.accountTitle.trim()) {
      updates.push(`account_title = $${idx++}`);
      values.push(req.body.accountTitle.trim());
    }
    if (typeof req.body.accountName === 'string' && req.body.accountName.trim()) {
      updates.push(`account_name = $${idx++}`);
      values.push(req.body.accountName.trim());
    }
    if (typeof req.body.ownerLabel === 'string' && req.body.ownerLabel.trim()) {
      updates.push(`owner_label = $${idx++}`);
      values.push(req.body.ownerLabel.trim());
    }
    if (typeof req.body.badge === 'string' && req.body.badge.trim()) {
      updates.push(`badge = $${idx++}`);
      values.push(req.body.badge.trim());
    }
    if (typeof req.body.dailyLimit === 'number' && req.body.dailyLimit > 0) {
      updates.push(`daily_limit = $${idx++}`);
      values.push(req.body.dailyLimit);
    }
    if (typeof req.body.maxPerDeposit === 'number' && req.body.maxPerDeposit > 0) {
      updates.push(`max_per_deposit = $${idx++}`);
      values.push(req.body.maxPerDeposit);
    }
    if (typeof req.body.autoPauseAtDailyLimit === 'boolean') {
      updates.push(`auto_pause_at_daily_limit = $${idx++}`);
      values.push(req.body.autoPauseAtDailyLimit);
    }
    if (typeof req.body.displayOrder === 'number') {
      updates.push(`display_order = $${idx++}`);
      values.push(req.body.displayOrder);
    }

    if (numberOrProviderChanged) {
      updates.push(`is_verified = false`, `is_primary = false`);
      if (current.status !== 'Deactivated') {
        updates.push(`status = 'Pending'`, `is_active = false`);
      }
    }

    if (updates.length === 0) {
      return res.status(400).json({ success: false, error: 'No changes provided.' });
    }

    updates.push(`updated_at = NOW()`);
    values.push(id);

    const updatedRes = await query(
      `UPDATE payment_accounts SET ${updates.join(', ')} WHERE id = $${idx} RETURNING *`,
      values
    );
    const acc = updatedRes.rows[0];
    const actor = getActorName(req);

    if (numberOrProviderChanged) {
      const reasonSuffix = req.body.changeReason ? ` (${String(req.body.changeReason).trim()})` : '';
      await query(
        `INSERT INTO payment_account_audit_logs (payment_account_id, actor_name, action) VALUES ($1, $2, $3)`,
        [id, actor, `Updated rail/number: ${current.provider} ${current.account_number} -> ${nextProvider} ${nextNumber}${reasonSuffix}`]
      );
    }
    if (typeof req.body.dailyLimit === 'number' && req.body.dailyLimit !== parseFloat(current.daily_limit)) {
      await query(
        `INSERT INTO payment_account_audit_logs (payment_account_id, actor_name, action) VALUES ($1, $2, $3)`,
        [id, actor, `Daily limit updated to ${Number(req.body.dailyLimit).toLocaleString()} ETB`]
      );
    }
    if (!numberOrProviderChanged && typeof req.body.accountName === 'string' && req.body.accountName.trim() !== current.account_name) {
      await query(
        `INSERT INTO payment_account_audit_logs (payment_account_id, actor_name, action) VALUES ($1, $2, $3)`,
        [id, actor, `Account holder renamed to ${req.body.accountName.trim()}`]
      );
    }

    io.emit('official_accounts_updated', { id: acc.id, provider: acc.provider, action: 'updated' });

    return res.json({
      success: true,
      account: acc,
      message: numberOrProviderChanged
        ? 'Changes saved. Verify the updated account number before enabling deposits.'
        : 'Account updated successfully.'
    });
  } catch (error: any) {
    console.error('❌ [Admin Update Official Account Error]:', error);
    return res.status(500).json({ success: false, error: error.message || 'Failed to update official account' });
  }
});

/**
 * PATCH /api/admin/official-accounts/:id/toggle
 */
adminTransactionsRouter.patch('/official-accounts/:id/toggle', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    if (!UUID_RE.test(id)) return res.status(400).json({ success: false, error: 'Invalid account ID.' });

    const currentRes = await query(`SELECT * FROM payment_accounts WHERE id = $1`, [id]);
    if (currentRes.rows.length === 0) return res.status(404).json({ success: false, error: 'Official account not found.' });
    const acc = currentRes.rows[0];

    if (acc.status === 'Pending' || !acc.is_verified) {
      return res.status(400).json({ success: false, error: 'Verify this account first before turning it on.' });
    }
    if (acc.status === 'Deactivated') {
      return res.status(400).json({ success: false, error: 'Reactivate this account before enabling receiving.' });
    }

    const turningOn = acc.status !== 'Active';
    if (turningOn && acc.auto_pause_at_daily_limit) {
      const todayRes = await query(
        `SELECT COALESCE(SUM(amount), 0) AS amt
         FROM deposit_requests
         WHERE status = 'approved'
           AND target_account_id = $1
           AND (created_at AT TIME ZONE 'Africa/Addis_Ababa')::date = (NOW() AT TIME ZONE 'Africa/Addis_Ababa')::date`,
        [id]
      );
      const receivedToday = parseFloat(todayRes.rows[0]?.amt || '0');
      const dailyLimit = parseFloat(acc.daily_limit || '0');
      if (dailyLimit > 0 && receivedToday >= dailyLimit) {
        return res.status(400).json({
          success: false,
          error: 'Daily limit reached. Increase the daily limit first to turn this account back on today.'
        });
      }
    }

    const newStatus = turningOn ? 'Active' : 'Paused';
    const result = await query(
      `UPDATE payment_accounts SET status = $1, is_active = $2, updated_at = NOW() WHERE id = $3 RETURNING *`,
      [newStatus, turningOn, id]
    );

    await query(
      `INSERT INTO payment_account_audit_logs (payment_account_id, actor_name, action) VALUES ($1, $2, $3)`,
      [id, getActorName(req), turningOn ? 'Turned on (visible to players)' : 'Paused (hidden from players)']
    );

    io.emit('official_accounts_updated', { id, provider: acc.provider, action: 'toggled' });

    return res.json({
      success: true,
      account: result.rows[0],
      message: turningOn ? 'Account is now live on the Deposit screen.' : 'Account paused and hidden from players.'
    });
  } catch (error: any) {
    console.error('❌ [Admin Toggle Official Account Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to toggle official account' });
  }
});

/**
 * PATCH /api/admin/official-accounts/:id/auto-pause
 */
adminTransactionsRouter.patch('/official-accounts/:id/auto-pause', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    if (!UUID_RE.test(id)) return res.status(400).json({ success: false, error: 'Invalid account ID.' });

    const result = await query(
      `UPDATE payment_accounts SET auto_pause_at_daily_limit = NOT auto_pause_at_daily_limit, updated_at = NOW() WHERE id = $1 RETURNING *`,
      [id]
    );
    if (result.rows.length === 0) return res.status(404).json({ success: false, error: 'Official account not found.' });

    const acc = result.rows[0];
    await query(
      `INSERT INTO payment_account_audit_logs (payment_account_id, actor_name, action) VALUES ($1, $2, $3)`,
      [id, getActorName(req), `Auto-pause at daily limit ${acc.auto_pause_at_daily_limit ? 'enabled' : 'disabled'}`]
    );

    io.emit('official_accounts_updated', { id, provider: acc.provider, action: 'updated' });

    return res.json({
      success: true,
      account: acc,
      message: `Auto-pause ${acc.auto_pause_at_daily_limit ? 'enabled' : 'disabled'}.`
    });
  } catch (error: any) {
    console.error('❌ [Admin Toggle Auto-Pause Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to update auto-pause' });
  }
});

/**
 * PATCH /api/admin/official-accounts/:id/verify
 */
adminTransactionsRouter.patch('/official-accounts/:id/verify', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    if (!UUID_RE.test(id)) return res.status(400).json({ success: false, error: 'Invalid account ID.' });

    const result = await query(
      `UPDATE payment_accounts
       SET is_verified = true,
           status = CASE WHEN status = 'Pending' THEN 'Paused' ELSE status END,
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [id]
    );
    if (result.rows.length === 0) return res.status(404).json({ success: false, error: 'Official account not found.' });

    const acc = result.rows[0];
    await query(
      `INSERT INTO payment_account_audit_logs (payment_account_id, actor_name, action) VALUES ($1, $2, $3)`,
      [id, getActorName(req), 'Verified account ownership & test transfer']
    );

    io.emit('official_accounts_updated', { id, provider: acc.provider, action: 'verified' });

    return res.json({
      success: true,
      account: acc,
      message: 'Verified. Toggle the switch ON when ready to receive deposits.'
    });
  } catch (error: any) {
    console.error('❌ [Admin Verify Official Account Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to verify account' });
  }
});

/**
 * PATCH /api/admin/official-accounts/:id/primary
 */
adminTransactionsRouter.patch('/official-accounts/:id/primary', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    if (!UUID_RE.test(id)) return res.status(400).json({ success: false, error: 'Invalid account ID.' });

    const updated = await withTransaction(async client => {
      const target = await client.query(`SELECT * FROM payment_accounts WHERE id = $1 FOR UPDATE`, [id]);
      if (target.rows.length === 0) throw new Error('Official account not found.');
      const acc = target.rows[0];
      if (acc.status === 'Deactivated') throw new Error('Cannot set a deactivated account as primary.');

      await client.query(
        `UPDATE payment_accounts SET is_primary = false, updated_at = NOW() WHERE provider = $1 AND id != $2`,
        [acc.provider, id]
      );
      const resRow = await client.query(
        `UPDATE payment_accounts SET is_primary = true, updated_at = NOW() WHERE id = $1 RETURNING *`,
        [id]
      );
      await client.query(
        `INSERT INTO payment_account_audit_logs (payment_account_id, actor_name, action) VALUES ($1, $2, $3)`,
        [id, getActorName(req), `Set as primary ${acc.provider} deposit account`]
      );
      return resRow.rows[0];
    });

    io.emit('official_accounts_updated', { id, provider: updated.provider, action: 'primary_set' });

    return res.json({
      success: true,
      account: updated,
      message: `Set as primary ${updated.provider} deposit account.`
    });
  } catch (error: any) {
    console.error('❌ [Admin Set Primary Account Error]:', error);
    return res.status(400).json({ success: false, error: error.message || 'Failed to set primary account' });
  }
});

/**
 * POST /api/admin/official-accounts/:id/deactivate
 */
adminTransactionsRouter.post('/official-accounts/:id/deactivate', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    if (!UUID_RE.test(id)) return res.status(400).json({ success: false, error: 'Invalid account ID.' });
    const reason = String(req.body?.reason || 'Deactivated by admin').trim();

    const updated = await withTransaction(async client => {
      const target = await client.query(`SELECT * FROM payment_accounts WHERE id = $1 FOR UPDATE`, [id]);
      if (target.rows.length === 0) throw new Error('Official account not found.');
      const acc = target.rows[0];

      const resRow = await client.query(
        `UPDATE payment_accounts
         SET status = 'Deactivated', is_active = false, is_primary = false,
             deactivation_reason = $1, updated_at = NOW()
         WHERE id = $2
         RETURNING *`,
        [reason, id]
      );

      await client.query(
        `INSERT INTO payment_account_audit_logs (payment_account_id, actor_name, action) VALUES ($1, $2, $3)`,
        [id, getActorName(req), `Deactivated: ${reason}`]
      );

      if (acc.is_primary) {
        const nextActive = await client.query(
          `SELECT id FROM payment_accounts WHERE provider = $1 AND is_active = true AND status = 'Active' AND id != $2 ORDER BY display_order ASC, created_at ASC LIMIT 1`,
          [acc.provider, id]
        );
        if (nextActive.rows.length > 0) {
          const nextId = nextActive.rows[0].id;
          await client.query(`UPDATE payment_accounts SET is_primary = true, updated_at = NOW() WHERE id = $1`, [nextId]);
          await client.query(
            `INSERT INTO payment_account_audit_logs (payment_account_id, actor_name, action) VALUES ($1, $2, $3)`,
            [nextId, 'System', `Auto-promoted to primary after ${acc.account_number} was deactivated`]
          );
        }
      }

      return resRow.rows[0];
    });

    io.emit('official_accounts_updated', { id, provider: updated.provider, action: 'deactivated' });

    return res.json({ success: true, account: updated, message: 'Account deactivated.' });
  } catch (error: any) {
    console.error('❌ [Admin Deactivate Official Account Error]:', error);
    return res.status(400).json({ success: false, error: error.message || 'Failed to deactivate account' });
  }
});

/**
 * POST /api/admin/official-accounts/:id/reactivate
 */
adminTransactionsRouter.post('/official-accounts/:id/reactivate', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    if (!UUID_RE.test(id)) return res.status(400).json({ success: false, error: 'Invalid account ID.' });

    const result = await query(
      `UPDATE payment_accounts
       SET status = CASE WHEN is_verified = true THEN 'Paused' ELSE 'Pending' END,
           is_active = false,
           deactivation_reason = NULL,
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [id]
    );
    if (result.rows.length === 0) return res.status(404).json({ success: false, error: 'Official account not found.' });

    const acc = result.rows[0];
    await query(
      `INSERT INTO payment_account_audit_logs (payment_account_id, actor_name, action) VALUES ($1, $2, $3)`,
      [id, getActorName(req), 'Reactivated (paused until turned on)']
    );

    io.emit('official_accounts_updated', { id, provider: acc.provider, action: 'reactivated' });

    return res.json({ success: true, account: acc, message: 'Reactivated. Toggle ON when ready to receive deposits.' });
  } catch (error: any) {
    console.error('❌ [Admin Reactivate Official Account Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to reactivate account' });
  }
});

/**
 * DELETE /api/admin/official-accounts/:id
 */
adminTransactionsRouter.delete('/official-accounts/:id', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    if (!UUID_RE.test(id)) return res.status(400).json({ success: false, error: 'Invalid account ID.' });

    const deleted = await withTransaction(async client => {
      const result = await client.query(`DELETE FROM payment_accounts WHERE id = $1 RETURNING *`, [id]);
      if (result.rows.length === 0) throw new Error('Official account not found.');
      const acc = result.rows[0];

      if (acc.is_primary) {
        const nextActive = await client.query(
          `SELECT id FROM payment_accounts WHERE provider = $1 AND is_active = true AND status = 'Active' ORDER BY display_order ASC, created_at ASC LIMIT 1`,
          [acc.provider]
        );
        if (nextActive.rows.length > 0) {
          await client.query(`UPDATE payment_accounts SET is_primary = true, updated_at = NOW() WHERE id = $1`, [
            nextActive.rows[0].id
          ]);
        }
      }
      return acc;
    });

    io.emit('official_accounts_updated', { id, provider: deleted.provider, action: 'deleted' });

    return res.json({ success: true, message: 'Official account deleted.' });
  } catch (error: any) {
    console.error('❌ [Admin Delete Official Account Error]:', error);
    return res.status(400).json({ success: false, error: error.message || 'Failed to delete official account' });
  }
});

/**
 * GET /api/admin/cashier-ledger
 * Unified P2P Cashier Queue & Settlement Ledger powered strictly by
 * deposit_requests and withdrawal_requests (preserving Approve/Reject/Receipt actions).
 */
adminTransactionsRouter.get('/cashier-ledger', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const timeframe = String(req.query.timeframe || 'today');
    const rail = String(req.query.rail || 'all');
    const status = String(req.query.status || 'all');
    const type = String(req.query.type || 'all');
    const search = String(req.query.search || '').trim().toLowerCase();
    const page = Math.max(parseInt(String(req.query.page || '1'), 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(String(req.query.limit || '25'), 10) || 25, 1), 100);
    const offset = (page - 1) * limit;

    const kpiRes = await query(`
      SELECT
        (SELECT COUNT(*) FROM deposit_requests WHERE status = 'pending') AS pending_dep_count,
        (SELECT COALESCE(SUM(amount), 0) FROM deposit_requests WHERE status = 'pending') AS pending_dep_amount,
        (SELECT COUNT(*) FROM withdrawal_requests WHERE status = 'pending') AS pending_wd_count,
        (SELECT COALESCE(SUM(amount), 0) FROM withdrawal_requests WHERE status = 'pending') AS pending_wd_amount,
        (SELECT COUNT(*) FROM deposit_requests WHERE status = 'approved' AND (COALESCE(reviewed_at, created_at) AT TIME ZONE 'Africa/Addis_Ababa')::date = (NOW() AT TIME ZONE 'Africa/Addis_Ababa')::date) AS today_dep_count,
        (SELECT COALESCE(SUM(amount), 0) FROM deposit_requests WHERE status = 'approved' AND (COALESCE(reviewed_at, created_at) AT TIME ZONE 'Africa/Addis_Ababa')::date = (NOW() AT TIME ZONE 'Africa/Addis_Ababa')::date) AS today_dep_amount,
        (SELECT COUNT(*) FROM withdrawal_requests WHERE status = 'approved' AND (COALESCE(reviewed_at, created_at) AT TIME ZONE 'Africa/Addis_Ababa')::date = (NOW() AT TIME ZONE 'Africa/Addis_Ababa')::date) AS today_wd_count,
        (SELECT COALESCE(SUM(amount), 0) FROM withdrawal_requests WHERE status = 'approved' AND (COALESCE(reviewed_at, created_at) AT TIME ZONE 'Africa/Addis_Ababa')::date = (NOW() AT TIME ZONE 'Africa/Addis_Ababa')::date) AS today_wd_amount,
        (
          (SELECT COUNT(*) FROM deposit_requests WHERE status = 'rejected' AND (COALESCE(reviewed_at, created_at) AT TIME ZONE 'Africa/Addis_Ababa')::date = (NOW() AT TIME ZONE 'Africa/Addis_Ababa')::date) +
          (SELECT COUNT(*) FROM withdrawal_requests WHERE status = 'rejected' AND (COALESCE(reviewed_at, created_at) AT TIME ZONE 'Africa/Addis_Ababa')::date = (NOW() AT TIME ZONE 'Africa/Addis_Ababa')::date)
        ) AS today_rejected_count
    `);

    const k = kpiRes.rows[0] || {};
    const pendingDepositsCount = parseInt(k.pending_dep_count || '0', 10);
    const pendingDepositsAmount = parseFloat(k.pending_dep_amount || '0');
    const pendingWithdrawalsCount = parseInt(k.pending_wd_count || '0', 10);
    const pendingWithdrawalsAmount = parseFloat(k.pending_wd_amount || '0');
    const todayDepositsCount = parseInt(k.today_dep_count || '0', 10);
    const todayDepositsAmount = parseFloat(k.today_dep_amount || '0');
    const todayWithdrawalsCount = parseInt(k.today_wd_count || '0', 10);
    const todayWithdrawalsAmount = parseFloat(k.today_wd_amount || '0');
    const todayRejectedCount = parseInt(k.today_rejected_count || '0', 10);

    const whereClauses: string[] = [];
    const params: any[] = [];

    if (timeframe === 'today') {
      whereClauses.push(`(created_at AT TIME ZONE 'Africa/Addis_Ababa')::date = (NOW() AT TIME ZONE 'Africa/Addis_Ababa')::date`);
    } else if (timeframe === 'week') {
      whereClauses.push(`created_at >= NOW() - INTERVAL '7 days'`);
    } else if (timeframe === 'month') {
      whereClauses.push(`created_at >= NOW() - INTERVAL '30 days'`);
    }

    if (rail && rail !== 'all') {
      params.push(rail);
      whereClauses.push(`LOWER(payment_method) = LOWER($${params.length})`);
    }
    if (status && status !== 'all') {
      params.push(status);
      whereClauses.push(`LOWER(status) = LOWER($${params.length})`);
    }
    if (type && type !== 'all') {
      params.push(type);
      whereClauses.push(`type = $${params.length}`);
    }
    if (search) {
      params.push(`%${search}%`);
      const pIdx = params.length;
      whereClauses.push(`(
        LOWER(COALESCE(user_name, '')) LIKE ${`$${pIdx}`} OR
        LOWER(COALESCE(user_phone, '')) LIKE ${`$${pIdx}`} OR
        LOWER(COALESCE(player_phone, '')) LIKE ${`$${pIdx}`} OR
        LOWER(COALESCE(reference_number, '')) LIKE ${`$${pIdx}`} OR
        LOWER(COALESCE(target_account_number, '')) LIKE ${`$${pIdx}`} OR
        LOWER(COALESCE(telegram_username, '')) LIKE ${`$${pIdx}`}
      )`);
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

    const unionCte = `
      WITH unified_cashier AS (
        SELECT
          d.id,
          'deposit'::text AS type,
          d.amount,
          d.payment_method,
          d.player_phone,
          COALESCE(d.target_account_number, d.player_phone) AS account_number,
          d.target_account_number,
          d.transaction_ref AS reference_number,
          d.status,
          d.admin_notes AS rejection_reason,
          (d.receipt_image IS NOT NULL AND d.receipt_image != '' AND d.receipt_image NOT LIKE '[ARCHIVED%') AS has_receipt,
          d.created_at,
          d.reviewed_at AS resolved_at,
          d.user_id,
          COALESCE(u.full_name, u.first_name, 'Player') AS user_name,
          COALESCE(u.phone, d.player_phone) AS user_phone,
          u.telegram_username,
          u.has_deposited
        FROM deposit_requests d
        JOIN users u ON d.user_id = u.id

        UNION ALL

        SELECT
          w.id,
          'withdrawal'::text AS type,
          w.amount,
          w.payment_method,
          w.account_phone AS player_phone,
          w.account_phone AS account_number,
          w.account_phone AS target_account_number,
          'WD-' || UPPER(w.payment_method) || '-' || SUBSTRING(w.id::text, 1, 8) AS reference_number,
          w.status,
          NULL::text AS rejection_reason,
          false AS has_receipt,
          w.created_at,
          w.reviewed_at AS resolved_at,
          w.user_id,
          COALESCE(w.account_name, u.full_name, u.first_name, 'Player') AS user_name,
          COALESCE(u.phone, w.account_phone) AS user_phone,
          u.telegram_username,
          u.has_deposited
        FROM withdrawal_requests w
        JOIN users u ON w.user_id = u.id
      )
    `;

    const countQuery = `${unionCte} SELECT COUNT(*) AS total_count FROM unified_cashier ${whereSql}`;
    const listParams = [...params, limit, offset];
    const listQuery = `
      ${unionCte}
      SELECT * FROM unified_cashier
      ${whereSql}
      ORDER BY CASE WHEN status = 'pending' THEN 0 ELSE 1 END, created_at DESC
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}
    `;

    // Build non-status filter for tab badge counts to stay parameter-safe
    const tabWhere: string[] = [];
    const tabParams: any[] = [];
    if (timeframe === 'today') {
      tabWhere.push(`(created_at AT TIME ZONE 'Africa/Addis_Ababa')::date = (NOW() AT TIME ZONE 'Africa/Addis_Ababa')::date`);
    } else if (timeframe === 'week') {
      tabWhere.push(`created_at >= NOW() - INTERVAL '7 days'`);
    } else if (timeframe === 'month') {
      tabWhere.push(`created_at >= NOW() - INTERVAL '30 days'`);
    }
    if (rail && rail !== 'all') {
      tabParams.push(rail);
      tabWhere.push(`LOWER(payment_method) = LOWER($${tabParams.length})`);
    }
    if (type && type !== 'all') {
      tabParams.push(type);
      tabWhere.push(`type = $${tabParams.length}`);
    }
    if (search) {
      tabParams.push(`%${search}%`);
      const pIdx = tabParams.length;
      tabWhere.push(`(
        LOWER(COALESCE(user_name, '')) LIKE $${pIdx} OR
        LOWER(COALESCE(user_phone, '')) LIKE $${pIdx} OR
        LOWER(COALESCE(player_phone, '')) LIKE $${pIdx} OR
        LOWER(COALESCE(reference_number, '')) LIKE $${pIdx} OR
        LOWER(COALESCE(target_account_number, '')) LIKE $${pIdx} OR
        LOWER(COALESCE(telegram_username, '')) LIKE $${pIdx}
      )`);
    }
    const tabWhereSql = tabWhere.length > 0 ? `WHERE ${tabWhere.join(' AND ')}` : '';
    const countsQuery = `
      ${unionCte}
      SELECT
        COUNT(*) AS all_count,
        COUNT(*) FILTER (WHERE status = 'pending') AS pending_count,
        COUNT(*) FILTER (WHERE status = 'approved') AS approved_count,
        COUNT(*) FILTER (WHERE status = 'rejected') AS rejected_count
      FROM unified_cashier
      ${tabWhereSql}
    `;

    const [countRes, rowsRes, countsRes] = await Promise.all([
      query(countQuery, params),
      query(listQuery, listParams),
      query(countsQuery, tabParams)
    ]);

    const totalCount = parseInt(countRes.rows[0]?.total_count || '0', 10);
    const countsRow = countsRes.rows[0] || {};

    const transactions = rowsRes.rows.map((r: any) => ({
      id: r.id,
      type: r.type,
      amount: parseFloat(r.amount || '0'),
      paymentMethod: r.payment_method,
      playerPhone: r.player_phone,
      accountNumber: r.account_number,
      targetAccountNumber: r.target_account_number || null,
      referenceNumber: r.reference_number,
      status: r.status,
      rejectionReason: r.rejection_reason || null,
      receiptImage: r.has_receipt && r.type === 'deposit' ? `/api/admin/deposits/${r.id}/receipt` : null,
      createdAt: r.created_at,
      resolvedAt: r.resolved_at || null,
      userId: r.user_id,
      userName: r.user_name,
      userPhone: r.user_phone,
      telegramUsername: r.telegram_username || null,
      hasDeposited: !!r.has_deposited
    }));

    return res.json({
      success: true,
      stats: {
        pendingCount: pendingDepositsCount + pendingWithdrawalsCount,
        pendingAmount: pendingDepositsAmount + pendingWithdrawalsAmount,
        pendingDepositsCount,
        pendingDepositsAmount,
        pendingWithdrawalsCount,
        pendingWithdrawalsAmount,
        todayDepositsAmount,
        todayDepositsCount,
        todayWithdrawalsAmount,
        todayWithdrawalsCount,
        todayRejectedCount,
        netCashflowToday: todayDepositsAmount - todayWithdrawalsAmount
      },
      tabCounts: {
        all: parseInt(countsRow.all_count || '0', 10),
        pending: parseInt(countsRow.pending_count || '0', 10),
        approved: parseInt(countsRow.approved_count || '0', 10),
        rejected: parseInt(countsRow.rejected_count || '0', 10)
      },
      pagination: {
        totalCount,
        page,
        limit,
        totalPages: Math.max(Math.ceil(totalCount / limit), 1)
      },
      transactions
    });
  } catch (error: any) {
    console.error('❌ [Admin Cashier Ledger Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to load P2P Cashier ledger' });
  }
});
