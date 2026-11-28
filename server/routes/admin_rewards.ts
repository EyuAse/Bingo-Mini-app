import { Router, Response } from 'express';
import { query, withTransaction } from '../db.ts';
import { requireAdmin, AuthenticatedRequest } from '../middleware/auth.ts';
import { io } from '../io.ts';
import { telegramBotService } from '../services/telegramBotService.ts';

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

/**
 * 7. GET /api/admin/rewards/drop
 * Returns the scheduled bonus drop campaign config, stats, and recent claimers.
 */
adminRewardsRouter.get('/drop', requireAdmin, async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const [campRes, claimsRes, realCountRes] = await Promise.all([
      query(`SELECT * FROM bonus_drop_campaigns WHERE id = 1 LIMIT 1`),
      query(`
        SELECT c.id, c.user_id, c.amount, c.claimed_at, u.full_name, u.phone, u.telegram_username
        FROM bonus_drop_claims c
        JOIN users u ON c.user_id = u.id
        ORDER BY c.claimed_at DESC
        LIMIT 25
      `),
      query(`
        SELECT COUNT(*) as real_players
        FROM users u
        JOIN wallets w ON w.user_id = u.id
        WHERE u.role = 'player'
          AND (u.is_bot IS NULL OR u.is_bot = false)
          AND u.full_name NOT LIKE 'Synthetic%'
      `)
    ]);

    const c = campRes.rows[0] || {
      id: 1,
      title: '10 ETB All-Games Bonus Drop',
      amount: 10,
      is_active: false,
      claim_interval_hours: 24,
      window_start: null,
      window_end: null,
      eligible_games: 'all',
      total_claims: 0,
      total_distributed: 0
    };

    return res.json({
      success: true,
      campaign: {
        id: c.id,
        title: c.title,
        amount: parseFloat(c.amount || '10'),
        isActive: Boolean(c.is_active),
        claimIntervalHours: parseInt(c.claim_interval_hours ?? '24', 10),
        windowStart: c.window_start,
        windowEnd: c.window_end,
        eligibleGames: c.eligible_games || 'all',
        minGamesRequired: parseInt(c.min_games_required ?? '0', 10),
        bannerImageUrl: c.banner_image_url || '',
        totalClaims: parseInt(c.total_claims || '0', 10),
        totalDistributed: parseFloat(c.total_distributed || '0'),
        updatedAt: c.updated_at
      },
      realPlayersCount: parseInt(realCountRes.rows[0]?.real_players || '0', 10),
      recentClaims: claimsRes.rows.map(r => ({
        id: r.id,
        userId: r.user_id,
        playerName: r.full_name || 'Player',
        phone: r.telegram_username ? `@${r.telegram_username}` : (r.phone || '—'),
        amount: parseFloat(r.amount || '0'),
        claimedAt: r.claimed_at
      }))
    });
  } catch (error: any) {
    console.error('❌ [Admin Rewards Drop GET Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to load bonus drop campaign' });
  }
});

/**
 * 8. POST /api/admin/rewards/drop/config
 * Saves scheduled claim window & interval for All-Users Bonus Drop.
 */
adminRewardsRouter.post('/drop/config', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { title, amount, isActive, claimIntervalHours, windowStart, windowEnd, minGamesRequired = 0, bannerImageUrl = '' } = req.body;
    const numAmount = parseFloat(amount);
    const interval = parseInt(claimIntervalHours, 10);
    const minGames = Math.max(0, parseInt(minGamesRequired, 10) || 0);

    if (isNaN(numAmount) || numAmount < 0 || numAmount > 10000) {
      return res.status(400).json({ success: false, error: 'Invalid drop bonus amount (0 - 10,000 ETB)' });
    }
    if (isNaN(interval) || interval < 0 || interval > 8760) {
      return res.status(400).json({ success: false, error: 'Invalid claim interval hours (0 - 8,760)' });
    }

    const cleanTitle = String(title || '10 ETB All-Games Bonus Drop').trim() || '10 ETB All-Games Bonus Drop';
    const winStartVal = windowStart ? new Date(windowStart).toISOString() : null;
    const winEndVal = windowEnd ? new Date(windowEnd).toISOString() : null;
    const cleanBanner = String(bannerImageUrl || '').trim() || null;
    const adminName = req.user?.fullName || 'Admin';

    await query(
      `
      INSERT INTO bonus_drop_campaigns (
        id, title, amount, is_active, claim_interval_hours, window_start, window_end, eligible_games, min_games_required, banner_image_url, created_by, updated_at
      )
      VALUES (1, $1, $2, $3, $4, $5, $6, 'all', $7, $8, $9, NOW())
      ON CONFLICT (id) DO UPDATE SET
        title = EXCLUDED.title,
        amount = EXCLUDED.amount,
        is_active = EXCLUDED.is_active,
        claim_interval_hours = EXCLUDED.claim_interval_hours,
        window_start = EXCLUDED.window_start,
        window_end = EXCLUDED.window_end,
        eligible_games = 'all',
        min_games_required = EXCLUDED.min_games_required,
        banner_image_url = EXCLUDED.banner_image_url,
        updated_at = NOW()
      `,
      [cleanTitle, numAmount, Boolean(isActive), interval, winStartVal, winEndVal, minGames, cleanBanner, adminName]
    );

    await query(
      `INSERT INTO bonus_rule_audit_logs (admin_username, change_description, created_at) VALUES ($1, $2, NOW())`,
      [adminName, `Bonus Drop config: "${cleanTitle}" (${numAmount.toFixed(2)} ETB, every ${interval}h, active=${Boolean(isActive)})`]
    );

    io.emit('bonus_drop_updated', {
      isActive: Boolean(isActive),
      title: cleanTitle,
      amount: numAmount,
      claimIntervalHours: interval
    });

    return res.json({ success: true, message: 'Bonus drop schedule saved!' });
  } catch (error: any) {
    console.error('❌ [Admin Rewards Drop Config Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to save bonus drop schedule' });
  }
});

function buildSegmentCondition(segment: string): string {
  switch (segment) {
    case 'active_24h':
      return `AND EXISTS (SELECT 1 FROM wallet_transactions wt WHERE wt.user_id = u.id AND wt.created_at >= NOW() - INTERVAL '24 hours')`;
    case 'active_7d':
      return `AND EXISTS (SELECT 1 FROM wallet_transactions wt WHERE wt.user_id = u.id AND wt.created_at >= NOW() - INTERVAL '7 days')`;
    case 'depositors':
      return `AND EXISTS (SELECT 1 FROM deposit_requests dr WHERE dr.user_id = u.id AND dr.status = 'approved')`;
    case 'deposit_streak_2d':
      return `AND EXISTS (
        SELECT 1 FROM (
          SELECT d_day, LAG(d_day) OVER (ORDER BY d_day) AS prev_day
          FROM (
            SELECT DISTINCT (dr.created_at AT TIME ZONE 'Africa/Addis_Ababa')::date AS d_day
            FROM deposit_requests dr
            WHERE dr.user_id = u.id AND dr.status = 'approved' AND dr.created_at >= NOW() - INTERVAL '30 days'
          ) days
        ) s WHERE s.prev_day IS NOT NULL AND s.d_day - s.prev_day = 1
      )`;
    case 'deposit_streak_3d':
      return `AND EXISTS (
        SELECT 1 FROM (
          SELECT d_day,
                 LAG(d_day, 1) OVER (ORDER BY d_day) AS p1,
                 LAG(d_day, 2) OVER (ORDER BY d_day) AS p2
          FROM (
            SELECT DISTINCT (dr.created_at AT TIME ZONE 'Africa/Addis_Ababa')::date AS d_day
            FROM deposit_requests dr
            WHERE dr.user_id = u.id AND dr.status = 'approved' AND dr.created_at >= NOW() - INTERVAL '30 days'
          ) days
        ) s WHERE s.p1 IS NOT NULL AND s.p2 IS NOT NULL AND s.d_day - s.p1 = 1 AND s.p1 - s.p2 = 1
      )`;
    case 'high_rollers_7d':
      return `AND COALESCE((SELECT SUM(dr.amount) FROM deposit_requests dr WHERE dr.user_id = u.id AND dr.status = 'approved' AND dr.created_at >= NOW() - INTERVAL '7 days'), 0) >= 500`;
    case 'winback_inactive_7d':
      return `AND EXISTS (SELECT 1 FROM deposit_requests dr WHERE dr.user_id = u.id AND dr.status = 'approved') AND NOT EXISTS (SELECT 1 FROM wallet_transactions wt WHERE wt.user_id = u.id AND wt.created_at >= NOW() - INTERVAL '7 days')`;
    case 'no_deposit_yet':
      return `AND NOT EXISTS (SELECT 1 FROM deposit_requests dr WHERE dr.user_id = u.id AND dr.status = 'approved')`;
    case 'all':
    default:
      return '';
  }
}

/**
 * 8b. GET /api/admin/rewards/drop/segment-count
 * Live preview of how many real players qualify for a selected CRM segment.
 */
adminRewardsRouter.get('/drop/segment-count', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const segment = String(req.query.segment || 'all');
    const cond = buildSegmentCondition(segment);
    const cntRes = await query(`
      SELECT COUNT(*) as total
      FROM users u
      JOIN wallets w ON w.user_id = u.id
      WHERE u.role = 'player'
        AND (u.is_bot IS NULL OR u.is_bot = false)
        AND u.full_name NOT LIKE 'Synthetic%'
        ${cond}
    `);
    return res.json({ success: true, segment, count: parseInt(cntRes.rows[0]?.total || '0', 10) });
  } catch (error: any) {
    console.error('❌ [Segment Count Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to count segment players' });
  }
});

/**
 * 9. POST /api/admin/rewards/drop/distribute
 * Instant set-based SQL distribution to qualifying real players, with throttled recipient-only Telegram Bot DM alerts.
 */
adminRewardsRouter.post('/drop/distribute', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { amount = 10, segment = 'all', title = '10 ETB All-Games Bonus Drop', notifyInBot = true } = req.body;
    const numAmount = parseFloat(amount);

    if (isNaN(numAmount) || numAmount <= 0 || numAmount > 5000) {
      return res.status(400).json({ success: false, error: 'Invalid distribution amount (0.01 - 5,000 ETB)' });
    }

    const adminName = req.user?.fullName || 'Admin';
    const cleanTitle = String(title || '10 ETB All-Games Bonus Drop').trim();
    const tsTag = Date.now().toString().slice(-7);
    const segmentCondition = buildSegmentCondition(String(segment || 'all'));

    const result = await withTransaction(async (client) => {
      const updatedRes = await client.query(
        `
        WITH eligible AS (
          SELECT u.id, u.telegram_id, u.full_name, COALESCE(u.bot_blocked, false) as bot_blocked
          FROM users u
          JOIN wallets w ON w.user_id = u.id
          WHERE u.role = 'player'
            AND (u.is_bot IS NULL OR u.is_bot = false)
            AND u.full_name NOT LIKE 'Synthetic%'
            ${segmentCondition}
        ),
        upd AS (
          UPDATE wallets w
          SET bonus = w.bonus + $1, updated_at = NOW()
          FROM eligible e
          WHERE w.user_id = e.id
          RETURNING w.user_id, w.bonus
        ),
        tx_ins AS (
          INSERT INTO wallet_transactions
            (user_id, type, amount, balance_after, reference_code, status, payment_method, description)
          SELECT
            upd.user_id,
            'bonus',
            $1,
            upd.bonus,
            'DROP-' || SUBSTRING(upd.user_id::text, 1, 8) || '-' || $2,
            'completed',
            'bonus_drop',
            $3
          FROM upd
          RETURNING user_id
        )
        SELECT e.id as user_id, e.telegram_id, e.full_name, e.bot_blocked, upd.bonus as new_bonus
        FROM upd
        JOIN eligible e ON e.id = upd.user_id
        `,
        [numAmount, tsTag, `${cleanTitle} (${numAmount.toFixed(2)} ETB - Usable on Bingo & Fast Keno)`]
      );

      const recipients = updatedRes.rows;
      const recipientCount = recipients.length;
      const totalDistributed = Math.round(recipientCount * numAmount * 100) / 100;

      if (recipientCount > 0) {
        await client.query(
          `UPDATE bonus_drop_campaigns SET total_claims = total_claims + $1, total_distributed = total_distributed + $2, updated_at = NOW() WHERE id = 1`,
          [recipientCount, totalDistributed]
        );
      }

      await client.query(
        `INSERT INTO bonus_rule_audit_logs (admin_username, change_description, created_at) VALUES ($1, $2, NOW())`,
        [adminName, `Distributed ${numAmount.toFixed(2)} ETB (${segment}) to ${recipientCount} real players (Total ${totalDistributed.toFixed(2)} ETB)`]
      );

      return { recipientCount, totalDistributed, recipients };
    });

    io.emit('bonus_drop_distributed', {
      title: cleanTitle,
      amount: numAmount,
      recipientCount: result.recipientCount
    });

    // Detached throttled Telegram Bot DM ONLY to qualifying recipients (never blocks HTTP or Bingo/Keno loops)
    const tgTargets = result.recipients.filter(
      (r: any) => r.telegram_id && Number(r.telegram_id) > 0 && !r.bot_blocked
    );
    if (notifyInBot && tgTargets.length > 0) {
      void (async () => {
        try {
          const cfg = await telegramBotService.getConfig();
          if (!cfg.token) return;
          const meRes = await telegramBotService.getMe();
          const botUser = meRes.result?.username || 'LomiBingobot';
          const webAppUrl = cfg.webAppUrl && cfg.webAppUrl.startsWith('http') ? cfg.webAppUrl : '';
          const fallbackUrl = `https://t.me/${botUser}?start=play`;

          for (const rec of tgTargets) {
            try {
              const firstName = String(rec.full_name || 'Player').split(' ')[0];
              const msg =
                `🎁 <b>${cleanTitle}</b>\n\n` +
                `Hi <b>${firstName}</b>! You just received <b>+${numAmount.toFixed(2)} ETB</b> in your Bonus Wallet!\n` +
                `🎮 <b>Usable across ALL GAMES:</b> 75-Ball Bingo &amp; 80-Ball Fast Keno\n` +
                `💰 <b>New Bonus Balance:</b> ${parseFloat(rec.new_bonus || '0').toFixed(2)} ETB\n\n` +
                `Tap below to play now and turn your bonus into withdrawable cash! 👇`;
              const btn = webAppUrl
                ? { text: '🎮 Play Bingo & Keno Now', web_app: { url: webAppUrl } }
                : { text: '🎮 Play Bingo & Keno Now', url: fallbackUrl };
              await telegramBotService.sendMessage(String(rec.telegram_id), msg, {
                inlineKeyboard: [[btn]],
                disablePreview: true
              });
            } catch {}
            // Yield 40ms (~25 msgs/sec) so Telegram rate limits & game WebSockets stay smooth
            await new Promise(resolve => setTimeout(resolve, 40));
          }
          console.log(`📨 [Bonus Drop DM Batch] Notified ${tgTargets.length} qualifying recipients`);
        } catch (err) {
          console.warn('⚠️ [Bonus Drop DM Batch Warning]:', err);
        }
      })();
    }

    return res.json({
      success: true,
      message: `🎉 Distributed ${numAmount.toFixed(2)} ETB to ${result.recipientCount.toLocaleString('en-US')} qualifying players${notifyInBot && tgTargets.length > 0 ? ` (sending Bot DM to ${tgTargets.length} recipients)` : ''}!`,
      recipientCount: result.recipientCount,
      totalDistributed: result.totalDistributed,
      botNotifyCount: notifyInBot ? tgTargets.length : 0
    });
  } catch (error: any) {
    console.error('❌ [Admin Rewards Drop Distribute Error]:', error);
    return res.status(500).json({ success: false, error: error.message || 'Failed to distribute bonus drop' });
  }
});

/**
 * 10. POST /api/admin/rewards/grant-percent
 * Preview or execute percentage-rate bonus grants (% of last deposit, custom base, or cash balance).
 */
adminRewardsRouter.post('/grant-percent', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const {
      preview = false,
      ratePercent,
      basis = 'last_deposit',
      customBaseAmount = 100,
      maxCapEtb = 500,
      targetMode = 'single',
      userId,
      note = 'Percentage Bonus Grant'
    } = req.body;

    const rate = parseFloat(ratePercent);
    const customBase = parseFloat(customBaseAmount);
    const cap = parseFloat(maxCapEtb);

    if (isNaN(rate) || rate <= 0 || rate > 500) {
      return res.status(400).json({ success: false, error: 'Percentage rate must be between 0.1% and 500%' });
    }
    if (isNaN(cap) || cap <= 0 || cap > 50000) {
      return res.status(400).json({ success: false, error: 'Max cap must be between 1 and 50,000 ETB' });
    }
    if (basis === 'custom_base' && (isNaN(customBase) || customBase <= 0)) {
      return res.status(400).json({ success: false, error: 'Custom base amount must be positive' });
    }
    if (targetMode === 'single' && !userId) {
      return res.status(400).json({ success: false, error: 'Please select a player for single-player grant' });
    }

    const params: any[] = [];
    let baseExpr: string;
    if (basis === 'custom_base') {
      params.push(customBase);
      baseExpr = `$${params.length}::numeric`;
    } else if (basis === 'cash_balance') {
      baseExpr = `COALESCE(w.balance, 0)`;
    } else {
      baseExpr = `COALESCE((SELECT dr.amount FROM deposit_requests dr WHERE dr.user_id = u.id AND dr.status = 'approved' ORDER BY dr.created_at DESC LIMIT 1), 0)`;
    }

    params.push(rate);
    const rateIdx = params.length;
    params.push(cap);
    const capIdx = params.length;

    let targetWhere = '';
    if (targetMode === 'single') {
      params.push(userId);
      targetWhere = `AND u.id = $${params.length}`;
    } else if (targetMode === 'depositors') {
      targetWhere = `AND EXISTS (SELECT 1 FROM deposit_requests dr WHERE dr.user_id = u.id AND dr.status = 'approved')`;
    } else if (targetMode === 'active_7d') {
      targetWhere = `AND EXISTS (SELECT 1 FROM wallet_transactions wt WHERE wt.user_id = u.id AND wt.created_at >= NOW() - INTERVAL '7 days')`;
    }

    const previewQuery = `
      WITH calc AS (
        SELECT
          u.id as user_id,
          u.full_name,
          u.phone,
          u.telegram_username,
          COALESCE(w.balance, 0) as cash_balance,
          COALESCE(w.bonus, 0) as current_bonus,
          LEAST($${capIdx}::numeric, ROUND(((${baseExpr}) * ($${rateIdx}::numeric / 100.0))::numeric, 2)) as grant_amount
        FROM users u
        JOIN wallets w ON w.user_id = u.id
        WHERE u.role = 'player'
          AND (u.is_bot IS NULL OR u.is_bot = false)
          AND u.full_name NOT LIKE 'Synthetic%'
          ${targetWhere}
      )
      SELECT * FROM calc WHERE grant_amount > 0
      ORDER BY grant_amount DESC
    `;

    if (preview) {
      const prevRes = await query(previewQuery, params);
      const totalBonusEtb = prevRes.rows.reduce((sum, r) => sum + parseFloat(r.grant_amount || '0'), 0);
      return res.json({
        success: true,
        preview: {
          recipientCount: prevRes.rows.length,
          totalBonusEtb: Math.round(totalBonusEtb * 100) / 100,
          sample: prevRes.rows.slice(0, 8).map(r => ({
            userId: r.user_id,
            name: r.full_name || 'Player',
            phone: r.telegram_username ? `@${r.telegram_username}` : (r.phone || '—'),
            grantAmount: parseFloat(r.grant_amount)
          }))
        }
      });
    }

    const adminName = req.user?.fullName || 'Admin';
    const tsTag = Date.now().toString().slice(-7);
    const cleanNote = String(note || 'Percentage Bonus Grant').trim();

    const execResult = await withTransaction(async (client) => {
      const execParams = [...params, tsTag, `${rate}% Bonus (${basis.replace('_', ' ')}): ${cleanNote}`];
      const tsIdx = params.length + 1;
      const descIdx = params.length + 2;

      const finalSql = `
        WITH calc AS (
          SELECT
            u.id as user_id,
            LEAST($${capIdx}::numeric, ROUND(((${baseExpr}) * ($${rateIdx}::numeric / 100.0))::numeric, 2)) as grant_amount
          FROM users u
          JOIN wallets w ON w.user_id = u.id
          WHERE u.role = 'player'
            AND (u.is_bot IS NULL OR u.is_bot = false)
            AND u.full_name NOT LIKE 'Synthetic%'
            ${targetWhere}
        ),
        eligible AS (
          SELECT user_id, grant_amount FROM calc WHERE grant_amount > 0
        ),
        upd AS (
          UPDATE wallets w
          SET bonus = w.bonus + e.grant_amount, updated_at = NOW()
          FROM eligible e
          WHERE w.user_id = e.user_id
          RETURNING w.user_id, w.balance, w.bonus as new_bonus, e.grant_amount
        ),
        tx_ins AS (
          INSERT INTO wallet_transactions
            (user_id, type, amount, balance_after, reference_code, status, payment_method, description)
          SELECT
            upd.user_id,
            'bonus',
            upd.grant_amount,
            upd.new_bonus,
            'PCT-' || SUBSTRING(upd.user_id::text, 1, 8) || '-' || $${tsIdx}::text,
            'completed',
            'percent_bonus',
            $${descIdx}::text
          FROM upd
          RETURNING user_id
        )
        SELECT upd.user_id, upd.balance, upd.new_bonus, upd.grant_amount FROM upd
      `;

      const updRes = await client.query(finalSql, execParams);
      const recipientCount = updRes.rows.length;
      const totalGranted = Math.round(
        updRes.rows.reduce((s, r) => s + parseFloat(r.grant_amount || '0'), 0) * 100
      ) / 100;

      await client.query(
        `INSERT INTO bonus_rule_audit_logs (admin_username, change_description, created_at) VALUES ($1, $2, NOW())`,
        [adminName, `Granted ${rate}% (${basis}) bonus to ${recipientCount} player(s), total ${totalGranted.toFixed(2)} ETB`]
      );

      return { recipientCount, totalGranted, rows: updRes.rows };
    });

    if (targetMode === 'single' && execResult.rows.length === 1) {
      const r = execResult.rows[0];
      const strId = String(r.user_id);
      const bal = parseFloat(r.balance || '0');
      const bon = parseFloat(r.new_bonus || '0');
      io.to(`user_${strId}`).emit('user_balance_updated', {
        userId: strId,
        balance: bal,
        newBalance: bal,
        bonus: bon,
        reason: `${rate}% Bonus Grant`
      });
    }

    return res.json({
      success: true,
      message: `✅ Granted ${execResult.totalGranted.toFixed(2)} ETB across ${execResult.recipientCount} player(s) at ${rate}%!`,
      recipientCount: execResult.recipientCount,
      totalGranted: execResult.totalGranted
    });
  } catch (error: any) {
    console.error('❌ [Admin Grant Percent Error]:', error);
    return res.status(500).json({ success: false, error: error.message || 'Failed to grant percentage bonus' });
  }
});

/**
 * 11. GET /api/admin/rewards/all-games-history
 * Unified luxury audit history across Bonus Drops, % Grants, Welcome/Referral, Bingo & Fast Keno bonus plays.
 */
adminRewardsRouter.get('/all-games-history', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const filter = String(req.query.filter || 'all');
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const page = Math.max(parseInt(req.query.page as string, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit as string, 10) || 15, 1), 50);
    const offset = (page - 1) * limit;

    const [kpiWalletRes, kpiCreditsRes, kpiKenoRes, kpiBingoRes] = await Promise.all([
      query(`
        SELECT COALESCE(SUM(w.bonus), 0) as active_liability
        FROM wallets w
        JOIN users u ON w.user_id = u.id
        WHERE u.role = 'player' AND (u.is_bot IS NULL OR u.is_bot = false) AND u.full_name NOT LIKE 'Synthetic%'
      `),
      query(`
        SELECT
          COALESCE(SUM(amount) FILTER (WHERE type = 'bonus' OR (type = 'admin_adjustment' AND payment_method = 'admin_bonus' AND amount > 0)), 0) as total_credited,
          COALESCE(SUM(amount) FILTER (WHERE payment_method = 'bonus_drop'), 0) as drops_total,
          COALESCE(SUM(amount) FILTER (WHERE payment_method = 'percent_bonus'), 0) as percent_total
        FROM wallet_transactions
        WHERE status = 'completed'
      `),
      query(`
        SELECT COALESCE(SUM(bet_amount), 0) as keno_bonus_wagered, COUNT(*) as keno_bonus_count
        FROM keno_tickets
        WHERE is_bonus = true
      `),
      query(`
        SELECT COALESCE(SUM(ABS(amount)), 0) as bingo_bonus_wagered, COUNT(*) as bingo_bonus_count
        FROM wallet_transactions
        WHERE type = 'bet' AND (payment_method = 'bonus_wallet' OR (description ILIKE '%bonus%' AND description NOT ILIKE '%keno%'))
      `)
    ]);

    const params: any[] = [];
    let searchClause = '';
    if (search) {
      params.push(`%${search}%`);
      searchClause = `AND (u.full_name ILIKE $1 OR u.phone ILIKE $1 OR u.telegram_username ILIKE $1 OR ev.ref_code ILIKE $1)`;
    }

    let filterClause = '';
    if (filter === 'drops') filterClause = `AND ev.category = 'Bonus Drop'`;
    else if (filter === 'percent') filterClause = `AND ev.category = '% Grant'`;
    else if (filter === 'welcome_ref') filterClause = `AND ev.category IN ('Welcome', 'Referral', 'Admin Adjust')`;
    else if (filter === 'bingo_bonus') filterClause = `AND ev.game = 'Bingo'`;
    else if (filter === 'keno_bonus') filterClause = `AND ev.game = 'Fast Keno'`;

    const unionCte = `
      WITH ev AS (
        SELECT
          wt.id::text as id,
          wt.user_id,
          COALESCE(wt.reference_code, 'TX-' || wt.id::text) as ref_code,
          CASE
            WHEN wt.payment_method = 'bonus_drop' THEN 'Bonus Drop'
            WHEN wt.payment_method = 'percent_bonus' THEN '% Grant'
            WHEN wt.payment_method = 'welcome_reward' THEN 'Welcome'
            WHEN wt.payment_method = 'referral_reward' THEN 'Referral'
            WHEN wt.payment_method = 'admin_bonus' THEN 'Admin Adjust'
            WHEN wt.type = 'bet' THEN 'Bingo Bonus Play'
            ELSE 'Bonus'
          END as category,
          CASE
            WHEN wt.type = 'bet' THEN 'Bingo'
            ELSE 'All Games'
          END as game,
          wt.amount,
          wt.balance_after as after_val,
          wt.description as details,
          wt.status,
          wt.created_at
        FROM wallet_transactions wt
        WHERE wt.type = 'bonus'
           OR (wt.type = 'admin_adjustment' AND wt.payment_method = 'admin_bonus')
           OR (wt.type = 'bet' AND (wt.payment_method = 'bonus_wallet' OR (wt.description ILIKE '%bonus%' AND wt.description NOT ILIKE '%keno%')))

        UNION ALL

        SELECT
          'KT-' || kt.id::text as id,
          kt.user_id,
          'KENO-R' || kt.round_number::text as ref_code,
          'Keno Bonus Play' as category,
          'Fast Keno' as game,
          -kt.bet_amount as amount,
          kt.payout_amount as after_val,
          kt.spot_count::text || '-Spot (' || kt.hit_count::text || ' hits · ' || kt.multiplier::text || 'x)' as details,
          kt.status,
          kt.created_at
        FROM keno_tickets kt
        WHERE kt.is_bonus = true
      )
    `;

    const [countRes, rowsRes] = await Promise.all([
      query(
        `${unionCte} SELECT COUNT(*) as total FROM ev JOIN users u ON ev.user_id = u.id WHERE 1=1 ${filterClause} ${searchClause}`,
        params
      ),
      query(
        `
        ${unionCte}
        SELECT ev.*, u.full_name, u.phone, u.telegram_username
        FROM ev
        JOIN users u ON ev.user_id = u.id
        WHERE 1=1 ${filterClause} ${searchClause}
        ORDER BY ev.created_at DESC
        LIMIT ${limit} OFFSET ${offset}
        `,
        params
      )
    ]);

    const total = parseInt(countRes.rows[0]?.total || '0', 10);

    return res.json({
      success: true,
      kpis: {
        totalCredited: parseFloat(kpiCreditsRes.rows[0]?.total_credited || '0'),
        dropsTotal: parseFloat(kpiCreditsRes.rows[0]?.drops_total || '0'),
        percentTotal: parseFloat(kpiCreditsRes.rows[0]?.percent_total || '0'),
        kenoBonusWagered: parseFloat(kpiKenoRes.rows[0]?.keno_bonus_wagered || '0'),
        kenoBonusCount: parseInt(kpiKenoRes.rows[0]?.keno_bonus_count || '0', 10),
        bingoBonusWagered: parseFloat(kpiBingoRes.rows[0]?.bingo_bonus_wagered || '0'),
        bingoBonusCount: parseInt(kpiBingoRes.rows[0]?.bingo_bonus_count || '0', 10),
        activeLiability: parseFloat(kpiWalletRes.rows[0]?.active_liability || '0')
      },
      items: rowsRes.rows.map(r => ({
        id: r.id,
        userId: r.user_id,
        playerName: r.full_name || 'Player',
        phone: r.telegram_username ? `@${r.telegram_username}` : (r.phone || '—'),
        refCode: r.ref_code,
        category: r.category,
        game: r.game,
        amount: parseFloat(r.amount || '0'),
        afterVal: parseFloat(r.after_val || '0'),
        details: r.details || '—',
        status: r.status || 'completed',
        createdAt: r.created_at
      })),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit))
      }
    });
  } catch (error: any) {
    console.error('❌ [Admin All-Games Bonus History Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to retrieve all-games bonus history' });
  }
});

/**
 * 12. POST /api/admin/rewards/drop/announce
 * Posts active or scheduled Bonus Drop promo to Official Channel / Group, Bot Subscribers, or Both.
 */
adminRewardsRouter.post('/drop/announce', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const {
      target = 'both',
      title,
      messageText,
      photoUrl,
      buttonText = '🎁 Claim Bonus Drop Now',
      pinMessage = false
    } = req.body;

    if (!messageText || !String(messageText).trim()) {
      return res.status(400).json({ success: false, error: 'Announcement message text is required' });
    }

    const cfg = await telegramBotService.getConfig();
    if (!cfg.token) {
      return res.status(400).json({ success: false, error: 'Telegram Bot Token is not configured' });
    }

    const meRes = await telegramBotService.getMe();
    const botUser = meRes.result?.username || 'LomiBingobot';
    const channelPlayUrl = `https://t.me/${botUser}?start=play`;
    const botPlayUrl = cfg.webAppUrl && cfg.webAppUrl.startsWith('http') ? cfg.webAppUrl : channelPlayUrl;
    const cleanTitle = String(title || '🎁 10 ETB All-Games Bonus Drop').trim();
    const cleanText = String(messageText).trim();
    let cleanPhoto = photoUrl && String(photoUrl).trim() ? String(photoUrl).trim() : undefined;
    if (cleanPhoto && cleanPhoto.startsWith('/') && cfg.webAppUrl && cfg.webAppUrl.startsWith('http')) {
      cleanPhoto = `${cfg.webAppUrl.replace(/\/$/, '')}${cleanPhoto}`;
    }

    if (target === 'channel') {
      const r = await telegramBotService.broadcast({
        title: cleanTitle,
        messageText: cleanText,
        photoUrl: cleanPhoto,
        buttonText,
        buttonUrl: channelPlayUrl,
        targetType: 'channel',
        targetId: cfg.channelId,
        pinMessage: Boolean(pinMessage)
      });
      return res.json(r);
    }

    if (target === 'bot') {
      const r = await telegramBotService.broadcast({
        title: cleanTitle,
        messageText: cleanText,
        photoUrl: cleanPhoto,
        buttonText,
        buttonUrl: botPlayUrl,
        targetType: 'all_users',
        crossPostChannel: false
      });
      return res.json(r);
    }

    // Both: Bot subscribers + Cross-post to Official Channel/Group
    const r = await telegramBotService.broadcast({
      title: cleanTitle,
      messageText: cleanText,
      photoUrl: cleanPhoto,
      buttonText,
      buttonUrl: botPlayUrl,
      targetType: 'all_users',
      crossPostChannel: true,
      pinMessage: Boolean(pinMessage)
    });
    return res.json(r);
  } catch (error: any) {
    console.error('❌ [Admin Drop Announce Error]:', error);
    return res.status(500).json({ success: false, error: error.message || 'Failed to announce bonus drop' });
  }
});

/**
 * 13. GET /api/admin/rewards/all-games-rounds
 * Dedicated industry-standard All Games History endpoint (Bingo game_rounds, Keno keno_rounds, Aviator aviator_rounds).
 */
adminRewardsRouter.get('/all-games-rounds', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const rawGame = String(req.query.game || 'bingo');
    const game = rawGame === 'keno' ? 'keno' : rawGame === 'aviator' ? 'aviator' : 'bingo';
    const roomFilter = String(req.query.room || 'all');
    const timeframe = String(req.query.timeframe || 'all');
    const statusFilter = String(req.query.status || 'all');
    const fromParam = typeof req.query.from === 'string' && req.query.from ? req.query.from : '';
    const toParam = typeof req.query.to === 'string' && req.query.to ? req.query.to : '';
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const page = Math.max(parseInt(req.query.page as string, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit as string, 10) || 15, 1), 50);
    const offset = (page - 1) * limit;

    // Resolve time window bounds
    let startIso: string | null = null;
    let endIso: string | null = null;
    const now = new Date();
    if (fromParam || toParam) {
      if (fromParam) startIso = new Date(`${fromParam}T00:00:00.000Z`).toISOString();
      if (toParam) endIso = new Date(`${toParam}T23:59:59.999Z`).toISOString();
    } else if (timeframe === 'today') {
      const start = new Date(now);
      start.setHours(0, 0, 0, 0);
      startIso = start.toISOString();
    } else if (timeframe === '24h') {
      startIso = new Date(now.getTime() - 24 * 3600 * 1000).toISOString();
    } else if (timeframe === 'week') {
      startIso = new Date(now.getTime() - 7 * 24 * 3600 * 1000).toISOString();
    } else if (timeframe === 'month') {
      startIso = new Date(now.getTime() - 30 * 24 * 3600 * 1000).toISOString();
    }

    const buildTimeCond = (col: string, pArr: any[]) => {
      const parts: string[] = [];
      if (startIso) {
        pArr.push(startIso);
        parts.push(`${col} >= $${pArr.length}`);
      }
      if (endIso) {
        pArr.push(endIso);
        parts.push(`${col} <= $${pArr.length}`);
      }
      return parts;
    };

    const bingoKpiParams: any[] = [];
    const bingoKpiTime = buildTimeCond('COALESCE(started_at, created_at)', bingoKpiParams);
    const bingoKpiWhere = bingoKpiTime.length > 0 ? `WHERE ${bingoKpiTime.join(' AND ')}` : '';

    const kenoKpiParams: any[] = [];
    const kenoKpiTime = buildTimeCond('COALESCE(settled_at, started_at)', kenoKpiParams);
    const kenoKpiWhere = kenoKpiTime.length > 0 ? `WHERE ${kenoKpiTime.join(' AND ')}` : '';

    const aviatorKpiParams: any[] = [];
    const aviatorKpiTime = buildTimeCond('COALESCE(crashed_at, started_at)', aviatorKpiParams);
    const aviatorKpiWhere = aviatorKpiTime.length > 0 ? `WHERE ${aviatorKpiTime.join(' AND ')}` : '';

    const [bingoKpiRes, kenoKpiRes, aviatorKpiRes] = await Promise.all([
      query(
        `SELECT
          COUNT(*) as rounds_count,
          COALESCE(SUM(total_pot), 0) as total_pot,
          COALESCE(SUM(platform_fee), 0) as total_fee,
          COALESCE(SUM(winner_payout), 0) as total_payout
        FROM game_rounds ${bingoKpiWhere}`,
        bingoKpiParams
      ),
      query(
        `SELECT
          COUNT(*) as rounds_count,
          COALESCE(SUM(total_wagered), 0) as total_wagered,
          COALESCE(SUM(total_payout), 0) as total_payout,
          COALESCE(SUM(total_bets_count), 0) as total_tickets
        FROM keno_rounds ${kenoKpiWhere}`,
        kenoKpiParams
      ),
      query(
        `SELECT
          COUNT(*) as rounds_count,
          COALESCE(SUM(total_wagered), 0) as total_wagered,
          COALESCE(SUM(total_payout), 0) as total_payout,
          COALESCE(SUM(total_bets_count), 0) as total_bets
        FROM aviator_rounds ${aviatorKpiWhere}`,
        aviatorKpiParams
      )
    ]);

    const bingoPot = parseFloat(bingoKpiRes.rows[0]?.total_pot || '0');
    const bingoFee = parseFloat(bingoKpiRes.rows[0]?.total_fee || '0');
    const bingoPayout = parseFloat(bingoKpiRes.rows[0]?.total_payout || '0');
    const bingoRounds = parseInt(bingoKpiRes.rows[0]?.rounds_count || '0', 10);

    const kenoWagered = parseFloat(kenoKpiRes.rows[0]?.total_wagered || '0');
    const kenoPayout = parseFloat(kenoKpiRes.rows[0]?.total_payout || '0');
    const kenoRounds = parseInt(kenoKpiRes.rows[0]?.rounds_count || '0', 10);
    const kenoTickets = parseInt(kenoKpiRes.rows[0]?.total_tickets || '0', 10);
    const kenoGgr = Math.round((kenoWagered - kenoPayout) * 100) / 100;

    const aviatorWagered = parseFloat(aviatorKpiRes.rows[0]?.total_wagered || '0');
    const aviatorPayout = parseFloat(aviatorKpiRes.rows[0]?.total_payout || '0');
    const aviatorRounds = parseInt(aviatorKpiRes.rows[0]?.rounds_count || '0', 10);
    const aviatorBets = parseInt(aviatorKpiRes.rows[0]?.total_bets || '0', 10);
    const aviatorGgr = Math.round((aviatorWagered - aviatorPayout) * 100) / 100;

    const kpis = {
      bingoRounds,
      bingoPot,
      bingoFee,
      bingoPayout,
      kenoRounds,
      kenoWagered,
      kenoPayout,
      kenoTickets,
      kenoGgr,
      aviatorRounds,
      aviatorWagered,
      aviatorPayout,
      aviatorBets,
      aviatorGgr,
      combinedGgr: Math.round((bingoFee + kenoGgr + aviatorGgr) * 100) / 100
    };

    if (game === 'bingo') {
      const params: any[] = [];
      const conds: string[] = [...buildTimeCond('COALESCE(started_at, created_at)', params)];
      if (roomFilter !== 'all') {
        params.push(roomFilter);
        conds.push(`room_id = $${params.length}`);
      }
      if (statusFilter === 'settled') {
        conds.push(`phase IN ('ended', 'settled', 'completed')`);
      } else if (statusFilter === 'active') {
        conds.push(`phase NOT IN ('ended', 'settled', 'completed')`);
      }
      if (search) {
        params.push(`%${search}%`);
        conds.push(`(CAST(round_number AS TEXT) ILIKE $${params.length} OR COALESCE(winner_names::text, '') ILIKE $${params.length} OR COALESCE(room_id, '') ILIKE $${params.length})`);
      }
      const whereSql = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';

      const [cRes, rRes] = await Promise.all([
        query(`SELECT COUNT(*) as total FROM game_rounds ${whereSql}`, params),
        query(
          `SELECT id, room_id, round_number, phase, drawn_numbers, total_pot, platform_fee, winner_payout, winner_cartelas, winner_names, started_at, ended_at, created_at
           FROM game_rounds ${whereSql}
           ORDER BY COALESCE(started_at, created_at) DESC
           LIMIT ${limit} OFFSET ${offset}`,
          params
        )
      ]);

      const total = parseInt(cRes.rows[0]?.total || '0', 10);
      return res.json({
        success: true,
        game: 'bingo',
        kpis,
        rounds: rRes.rows.map(r => ({
          id: r.id,
          roundNumber: r.round_number,
          roomId: r.room_id,
          phase: r.phase || 'completed',
          drawnCount: Array.isArray(r.drawn_numbers) ? r.drawn_numbers.length : 0,
          totalPot: parseFloat(r.total_pot || '0'),
          platformFee: parseFloat(r.platform_fee || '0'),
          winnerPayout: parseFloat(r.winner_payout || '0'),
          winnerNames: Array.isArray(r.winner_names) ? r.winner_names.join(', ') : (r.winner_names || '—'),
          winnerCartelas: Array.isArray(r.winner_cartelas) ? r.winner_cartelas.join(', ') : (r.winner_cartelas || '—'),
          timestamp: r.ended_at || r.started_at || r.created_at
        })),
        pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) }
      });
    } else if (game === 'keno') {
      const params: any[] = [];
      const conds: string[] = [...buildTimeCond('COALESCE(settled_at, started_at)', params)];
      if (statusFilter === 'settled') {
        conds.push(`status = 'settled'`);
      } else if (statusFilter === 'active') {
        conds.push(`status != 'settled'`);
      }
      if (search) {
        params.push(`%${search}%`);
        conds.push(`(CAST(round_number AS TEXT) ILIKE $${params.length} OR COALESCE(server_seed_hash, '') ILIKE $${params.length} OR COALESCE(status, '') ILIKE $${params.length})`);
      }
      const whereSql = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';

      const [cRes, rRes] = await Promise.all([
        query(`SELECT COUNT(*) as total FROM keno_rounds ${whereSql}`, params),
        query(
          `SELECT id, round_number, status, drawn_numbers, server_seed_hash, total_bets_count, total_wagered, total_payout, started_at, settled_at
           FROM keno_rounds ${whereSql}
           ORDER BY COALESCE(settled_at, started_at) DESC
           LIMIT ${limit} OFFSET ${offset}`,
          params
        )
      ]);

      const total = parseInt(cRes.rows[0]?.total || '0', 10);
      return res.json({
        success: true,
        game: 'keno',
        kpis,
        rounds: rRes.rows.map(r => {
          const w = parseFloat(r.total_wagered || '0');
          const p = parseFloat(r.total_payout || '0');
          return {
            id: r.id,
            roundNumber: r.round_number,
            status: r.status || 'settled',
            drawnNumbers: Array.isArray(r.drawn_numbers) ? r.drawn_numbers : [],
            seedHash: r.server_seed_hash ? `${String(r.server_seed_hash).slice(0, 12)}...` : '—',
            ticketsCount: parseInt(r.total_bets_count || '0', 10),
            totalWagered: w,
            totalPayout: p,
            houseGgr: Math.round((w - p) * 100) / 100,
            timestamp: r.settled_at || r.started_at
          };
        }),
        pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) }
      });
    } else {
      const params: any[] = [];
      const conds: string[] = [...buildTimeCond('COALESCE(crashed_at, started_at)', params)];
      if (statusFilter === 'settled') {
        conds.push(`status = 'crashed'`);
      } else if (statusFilter === 'active') {
        conds.push(`status != 'crashed'`);
      }
      if (search) {
        params.push(`%${search}%`);
        conds.push(`(CAST(round_number AS TEXT) ILIKE $${params.length} OR CAST(crash_point AS TEXT) ILIKE $${params.length} OR COALESCE(server_seed_hash, '') ILIKE $${params.length} OR COALESCE(status, '') ILIKE $${params.length})`);
      }
      const whereSql = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';

      const [cRes, rRes] = await Promise.all([
        query(`SELECT COUNT(*) as total FROM aviator_rounds ${whereSql}`, params),
        query(
          `SELECT id, round_number, status, crash_point, server_seed_hash, total_bets_count, total_wagered, total_payout, started_at, crashed_at
           FROM aviator_rounds ${whereSql}
           ORDER BY COALESCE(crashed_at, started_at) DESC
           LIMIT ${limit} OFFSET ${offset}`,
          params
        )
      ]);

      const total = parseInt(cRes.rows[0]?.total || '0', 10);
      return res.json({
        success: true,
        game: 'aviator',
        kpis,
        rounds: rRes.rows.map(r => {
          const w = parseFloat(r.total_wagered || '0');
          const p = parseFloat(r.total_payout || '0');
          return {
            id: r.id,
            roundNumber: r.round_number,
            status: r.status || 'crashed',
            crashPoint: parseFloat(r.crash_point || '1'),
            seedHash: r.server_seed_hash ? `${String(r.server_seed_hash).slice(0, 12)}...` : '—',
            betsCount: parseInt(r.total_bets_count || '0', 10),
            totalWagered: w,
            totalPayout: p,
            houseGgr: Math.round((w - p) * 100) / 100,
            timestamp: r.crashed_at || r.started_at
          };
        }),
        pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) }
      });
    }
  } catch (error: any) {
    console.error('❌ [Admin All-Games Rounds Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to retrieve all-games rounds history' });
  }
});
