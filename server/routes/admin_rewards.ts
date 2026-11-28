import { Router, Response } from 'express';
import { query, withTransaction } from '../db.ts';
import { requireAdmin, AuthenticatedRequest } from '../middleware/auth.ts';
import { io } from '../io.ts';

export const adminRewardsRouter = Router();

const DEFAULT_BONUS_SETTINGS = {
  regBonusEnabled: true,
  regBonusAmount: 10,
  regBonusExpiresDays: 0,
  refBonusEnabled: true,
  refBonusPercent: 10,
  refMinDeposit: 50,
  refMaxCap: 500
};

/**
 * 1. GET /api/admin/rewards/kpis
 * Live aggregates strictly from Lomi Bingo's wallets, wallet_transactions, and referrals tables.
 */
adminRewardsRouter.get('/kpis', requireAdmin, async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const [walletsRes, rewardsPaidRes, referralsRes] = await Promise.all([
      query(`
        SELECT 
          COALESCE(SUM(w.bonus), 0) as total_bonus,
          COUNT(*) FILTER (WHERE w.bonus > 0) as bonus_players
        FROM wallets w
        JOIN users u ON w.user_id = u.id
        WHERE u.role = 'player' 
          AND (u.is_bot IS NULL OR u.is_bot = false)
          AND u.full_name NOT LIKE 'Synthetic%'
      `),
      query(`
        SELECT 
          COALESCE(SUM(amount), 0) as total_paid,
          COUNT(*) as tx_count
        FROM wallet_transactions
        WHERE status = 'completed'
          AND (
            type = 'bonus'
            OR (type = 'admin_adjustment' AND payment_method = 'admin_bonus' AND amount > 0)
          )
      `),
      query(`
        SELECT
          COUNT(*) FILTER (WHERE status = 'rewarded') as rewarded_count,
          COUNT(*) FILTER (WHERE status = 'pending_deposit') as pending_count,
          COALESCE(SUM(reward_amount) FILTER (WHERE status = 'rewarded'), 0) as rewarded_etb
        FROM referrals
      `)
    ]);

    const totalBonus = parseFloat(walletsRes.rows[0]?.total_bonus || '0');
    const bonusPlayers = parseInt(walletsRes.rows[0]?.bonus_players || '0', 10);
    const totalPaid = parseFloat(rewardsPaidRes.rows[0]?.total_paid || '0');
    const txCount = parseInt(rewardsPaidRes.rows[0]?.tx_count || '0', 10);
    const rewardedCount = parseInt(referralsRes.rows[0]?.rewarded_count || '0', 10);
    const pendingCount = parseInt(referralsRes.rows[0]?.pending_count || '0', 10);
    const rewardedEtb = parseFloat(referralsRes.rows[0]?.rewarded_etb || '0');

    return res.json({
      success: true,
      kpis: {
        bonusWallets: {
          totalEtb: totalBonus,
          playersCount: bonusPlayers,
          label: `Across ${bonusPlayers.toLocaleString('en-US')} players`
        },
        rewardsPaid: {
          totalEtb: totalPaid,
          txCount,
          label: `${txCount.toLocaleString('en-US')} bonus credits issued`
        },
        referrals: {
          rewardedCount,
          pendingCount,
          rewardedEtb,
          label: `${pendingCount.toLocaleString('en-US')} pending first deposit`
        }
      }
    });
  } catch (error: any) {
    console.error('❌ [Admin Rewards KPIs Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to retrieve rewards KPIs' });
  }
});

/**
 * 2. GET /api/admin/rewards/settings
 * Returns current bonus rules and recent rule audit log entries.
 */
adminRewardsRouter.get('/settings', requireAdmin, async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const [settingsRes, auditRes] = await Promise.all([
      query(`SELECT * FROM bonus_reward_settings WHERE id = 1`),
      query(`SELECT id, admin_username, change_description, created_at FROM bonus_rule_audit_logs ORDER BY created_at DESC LIMIT 20`)
    ]);

    const s = settingsRes.rows[0];
    return res.json({
      success: true,
      settings: s
        ? {
            regBonusEnabled: Boolean(s.reg_bonus_enabled),
            regBonusAmount: parseFloat(s.reg_bonus_amount ?? '10'),
            regBonusExpiresDays: parseInt(s.reg_bonus_expires_days ?? '0', 10),
            refBonusEnabled: Boolean(s.ref_bonus_enabled),
            refBonusPercent: parseFloat(s.ref_bonus_percent ?? '10'),
            refMinDeposit: parseFloat(s.ref_min_deposit ?? '50'),
            refMaxCap: parseFloat(s.ref_max_cap ?? '500'),
            updatedAt: s.updated_at
          }
        : DEFAULT_BONUS_SETTINGS,
      auditLogs: auditRes.rows.map(r => ({
        id: r.id,
        by: r.admin_username,
        change: r.change_description,
        createdAt: r.created_at
      }))
    });
  } catch (error: any) {
    console.error('❌ [Admin Rewards Settings GET Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to retrieve bonus settings' });
  }
});

/**
 * 3. POST /api/admin/rewards/settings
 * Updates bonus rules atomically and records an audit log entry.
 */
adminRewardsRouter.post('/settings', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const {
      regBonusEnabled,
      regBonusAmount,
      regBonusExpiresDays,
      refBonusEnabled,
      refBonusPercent,
      refMinDeposit,
      refMaxCap
    } = req.body;

    const numRegAmount = parseFloat(regBonusAmount);
    const numRegDays = parseInt(regBonusExpiresDays, 10);
    const numRefPercent = parseFloat(refBonusPercent);
    const numRefMin = parseFloat(refMinDeposit);
    const numRefMax = parseFloat(refMaxCap);

    if (isNaN(numRegAmount) || numRegAmount < 0 || numRegAmount > 10000) {
      return res.status(400).json({ success: false, error: 'Invalid registration bonus amount (0 - 10,000 ETB)' });
    }
    if (isNaN(numRefPercent) || numRefPercent < 0 || numRefPercent > 100) {
      return res.status(400).json({ success: false, error: 'Invalid referral bonus percent (0 - 100%)' });
    }
    if (isNaN(numRefMin) || numRefMin < 0 || isNaN(numRefMax) || numRefMax < 0) {
      return res.status(400).json({ success: false, error: 'Invalid referral deposit threshold or max cap' });
    }

    const safeRegDays = isNaN(numRegDays) || numRegDays < 0 ? 0 : numRegDays;
    const adminName = req.user?.fullName || 'Admin';

    await query(
      `
      INSERT INTO bonus_reward_settings (
        id, reg_bonus_enabled, reg_bonus_amount, reg_bonus_expires_days,
        ref_bonus_enabled, ref_bonus_percent, ref_min_deposit, ref_max_cap, updated_at
      )
      VALUES (1, $1, $2, $3, $4, $5, $6, $7, NOW())
      ON CONFLICT (id) DO UPDATE SET
        reg_bonus_enabled = EXCLUDED.reg_bonus_enabled,
        reg_bonus_amount = EXCLUDED.reg_bonus_amount,
        reg_bonus_expires_days = EXCLUDED.reg_bonus_expires_days,
        ref_bonus_enabled = EXCLUDED.ref_bonus_enabled,
        ref_bonus_percent = EXCLUDED.ref_bonus_percent,
        ref_min_deposit = EXCLUDED.ref_min_deposit,
        ref_max_cap = EXCLUDED.ref_max_cap,
        updated_at = NOW()
      `,
      [
        Boolean(regBonusEnabled),
        numRegAmount,
        safeRegDays,
        Boolean(refBonusEnabled),
        numRefPercent,
        numRefMin,
        numRefMax
      ]
    );

    const changesSummary = `Reg Bonus: ${regBonusEnabled ? `${numRegAmount} ETB` : 'OFF'} · Ref Bonus: ${refBonusEnabled ? `${numRefPercent}% (min ${numRefMin}, cap ${numRefMax} ETB)` : 'OFF'}`;
    await query(
      `INSERT INTO bonus_rule_audit_logs (admin_username, change_description, created_at) VALUES ($1, $2, NOW())`,
      [adminName, changesSummary]
    );

    io.emit('bonus_settings_updated', {
      regBonusEnabled: Boolean(regBonusEnabled),
      regBonusAmount: numRegAmount,
      regBonusExpiresDays: safeRegDays,
      refBonusEnabled: Boolean(refBonusEnabled),
      refBonusPercent: numRefPercent,
      refMinDeposit: numRefMin,
      refMaxCap: numRefMax
    });

    return res.json({
      success: true,
      message: 'Bonus & referral settings saved successfully!'
    });
  } catch (error: any) {
    console.error('❌ [Admin Rewards Settings POST Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to update bonus settings' });
  }
});

/**
 * 4. GET /api/admin/rewards/bonus-wallets
 * Searchable & paginated directory of player bonus & withdrawable wallets.
 */
adminRewardsRouter.get('/bonus-wallets', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const page = Math.max(parseInt(req.query.page as string, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit as string, 10) || 10, 1), 50);
    const offset = (page - 1) * limit;
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';

    const conditions: string[] = [
      "u.role = 'player'",
      "(u.is_bot IS NULL OR u.is_bot = false)",
      "u.full_name NOT LIKE 'Synthetic%'"
    ];
    const params: any[] = [];

    if (search) {
      params.push(`%${search}%`);
      const idx = params.length;
      conditions.push(`(u.full_name ILIKE $${idx} OR u.phone ILIKE $${idx} OR CAST(u.id AS TEXT) ILIKE $${idx} OR u.telegram_username ILIKE $${idx})`);
    }

    const whereClause = conditions.join(' AND ');

    const [countRes, playersRes] = await Promise.all([
      query(`SELECT COUNT(*) as total FROM users u WHERE ${whereClause}`, params),
      query(
        `
        SELECT 
          u.id,
          u.full_name,
          u.phone,
          u.telegram_username,
          u.telegram_id,
          COALESCE(u.status, 'active') as status,
          COALESCE(w.balance, 0.00) as wallet,
          COALESCE(w.bonus, 0.00) as bonus,
          u.created_at as joined_at
        FROM users u
        LEFT JOIN wallets w ON u.id = w.user_id
        WHERE ${whereClause}
        ORDER BY COALESCE(w.bonus, 0) DESC, COALESCE(w.balance, 0) DESC, u.created_at DESC
        LIMIT ${limit} OFFSET ${offset}
        `,
        params
      )
    ]);

    const total = parseInt(countRes.rows[0]?.total || '0', 10);

    return res.json({
      success: true,
      players: playersRes.rows.map(p => ({
        id: p.id,
        name: p.full_name || 'Player',
        phone: p.phone || (p.telegram_id ? `TG:${p.telegram_id}` : '—'),
        username: p.telegram_username ? `@${p.telegram_username}` : null,
        status: p.status === 'suspended' || p.status === 'banned' ? 'Suspended' : 'Active',
        wallet: parseFloat(p.wallet || '0'),
        bonus: parseFloat(p.bonus || '0'),
        joinedAt: p.joined_at
      })),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit))
      }
    });
  } catch (error: any) {
    console.error('❌ [Admin Bonus Wallets Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to retrieve bonus wallets' });
  }
});

/**
 * 5. GET /api/admin/rewards/history
 * Real bonus ledger from wallet_transactions (Welcome, Referral, Manual Bonus Adjustments).
 */
adminRewardsRouter.get('/history', requireAdmin, async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const histRes = await query(`
      SELECT 
        wt.id,
        wt.user_id,
        u.full_name,
        u.phone,
        u.telegram_username,
        u.telegram_id,
        CASE 
          WHEN wt.payment_method = 'welcome_reward' THEN 'Welcome Registration Bonus'
          WHEN wt.payment_method = 'referral_reward' THEN 'Referral Commission Bonus'
          WHEN wt.payment_method = 'admin_bonus' THEN 'Admin Bonus Adjustment'
          ELSE COALESCE(wt.description, 'Promotional Bonus')
        END as reward_type,
        wt.amount,
        wt.balance_after,
        wt.reference_code,
        wt.description,
        wt.status,
        wt.created_at
      FROM wallet_transactions wt
      JOIN users u ON wt.user_id = u.id
      WHERE wt.type = 'bonus'
         OR (wt.type = 'admin_adjustment' AND wt.payment_method = 'admin_bonus')
      ORDER BY wt.created_at DESC
      LIMIT 60
    `);

    return res.json({
      success: true,
      history: histRes.rows.map(r => ({
        id: r.id,
        userId: r.user_id,
        playerName: r.full_name || 'Player',
        phone: r.phone || (r.telegram_username ? `@${r.telegram_username}` : '—'),
        rewardType: r.reward_type,
        amount: parseFloat(r.amount || '0'),
        balanceAfter: parseFloat(r.balance_after || '0'),
        referenceCode: r.reference_code,
        description: r.description,
        status: r.status || 'completed',
        createdAt: r.created_at
      }))
    });
  } catch (error: any) {
    console.error('❌ [Admin Bonus History Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to retrieve bonus history' });
  }
});

/**
 * 6. POST /api/admin/rewards/adjust-bonus
 * Atomically credits or debits wallets.bonus (>= 0), logs transaction, and emits safe socket payload (NO `amount` field!).
 */
adminRewardsRouter.post('/adjust-bonus', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { type = 'add', userId, amount, reason = 'Correction', note = '' } = req.body;
    const numAmount = parseFloat(amount);

    if (!userId || isNaN(numAmount) || numAmount <= 0) {
      return res.status(400).json({ success: false, error: 'Valid userId and positive amount are required' });
    }

    const isCredit = String(type).toLowerCase() === 'add' || String(type).toLowerCase() === 'credit';
    const delta = isCredit ? numAmount : -numAmount;
    const adminName = req.user?.fullName || 'Admin';

    const result = await withTransaction(async (client) => {
      const walRes = await client.query(
        `SELECT balance, bonus FROM wallets WHERE user_id = $1 FOR UPDATE`,
        [userId]
      );
      if (walRes.rows.length === 0) {
        throw new Error('Player wallet not found');
      }

      const currentBalance = parseFloat(walRes.rows[0].balance || '0');
      const currentBonus = parseFloat(walRes.rows[0].bonus || '0');

      if (!isCredit && numAmount > currentBonus) {
        throw new Error(`Debit amount (${numAmount.toFixed(2)} ETB) exceeds player bonus wallet (${currentBonus.toFixed(2)} ETB)`);
      }

      const newBonus = Math.max(0, Math.round((currentBonus + delta) * 100) / 100);
      await client.query(`UPDATE wallets SET bonus = $1, updated_at = NOW() WHERE user_id = $2`, [newBonus, userId]);

      const refCode = `ADJ-BON-${Date.now().toString().slice(-6)}`;
      await client.query(
        `
        INSERT INTO wallet_transactions
          (user_id, type, amount, balance_after, reference_code, status, payment_method, description)
        VALUES
          ($1, 'admin_adjustment', $2, $3, $4, 'completed', 'admin_bonus', $5)
        `,
        [
          userId,
          delta,
          newBonus,
          refCode,
          `Admin bonus ${isCredit ? 'credit' : 'debit'} (${reason}): ${String(note || '').trim()}`
        ]
      );

      await client.query(
        `INSERT INTO bonus_rule_audit_logs (admin_username, change_description, created_at) VALUES ($1, $2, NOW())`,
        [adminName, `Adjusted user ${userId} bonus by ${isCredit ? '+' : '-'}${numAmount.toFixed(2)} ETB (${reason})`]
      );

      return { currentBalance, newBonus };
    });

    // IMPORTANT: Never include `amount` in user_balance_updated when adjusting bonus only,
    // because WalletContext adds `data.amount` to cash `balance` if `balance`/`newBalance` are missing.
    const strId = String(userId);
    const balancePayload = {
      userId: strId,
      balance: result.currentBalance,
      newBalance: result.currentBalance,
      bonus: result.newBonus,
      reason: `Bonus ${isCredit ? 'Credit' : 'Debit'}: ${reason}`
    };
    io.to(`user_${strId}`).emit('user_balance_updated', balancePayload);
    io.emit('user_balance_updated', balancePayload);

    return res.json({
      success: true,
      message: `Bonus wallet ${isCredit ? 'credited' : 'debited'} by ${numAmount.toFixed(2)} ETB (New bonus: ${result.newBonus.toFixed(2)} ETB)`,
      bonus: result.newBonus
    });
  } catch (error: any) {
    console.error('❌ [Admin Adjust Bonus Error]:', error);
    const status = error.message?.includes('not found') ? 404 : error.message?.includes('exceeds') ? 400 : 500;
    return res.status(status).json({ success: false, error: error.message || 'Failed to adjust bonus wallet' });
  }
});
