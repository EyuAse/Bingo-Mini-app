/**
 * server/routes/aviator.ts
 * Isolated HTTP REST Endpoints for Aviator (Neon Database Backed).
 */

import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { query } from '../db.ts';
import { aviatorEngine } from '../game/AviatorGameEngine.ts';
import { aviatorWalletAdapter } from '../db/AviatorWalletAdapter.ts';
import { evaluateGameAccess } from '../services/featureFlags.ts';
import type { AuthUser } from '../middleware/auth.ts';

const router = Router();
const JWT_SECRET = process.env.JWT_SECRET || 'lomi_bingo_super_secret_production_key_2026_et';

function getOptionalAuthUser(authHeader?: string): AuthUser | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  try {
    return jwt.verify(authHeader.slice(7).trim(), JWT_SECRET) as AuthUser;
  } catch {
    return null;
  }
}

router.get('/feature-flag', async (req, res) => {
  try {
    const authUser = getOptionalAuthUser(req.headers.authorization);
    const decision = await evaluateGameAccess('aviator', authUser?.id || null, authUser?.telegramId || null);
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    return res.json({ success: true, ...decision });
  } catch (err: any) {
    console.error('⚠️ [API] Failed to evaluate Aviator feature flag:', err?.message || err);
    return res.json({
      success: true,
      visible: false,
      playable: false,
      status: 'disabled',
      minBet: 1,
      maxBet: 10000,
      maxPayoutPerTicket: 100000
    });
  }
});

router.get('/state', async (req, res) => {
  try {
    const authUser = getOptionalAuthUser(req.headers.authorization);
    let resolvedId: string | undefined;
    if (authUser?.id) {
      resolvedId = await aviatorWalletAdapter.resolveUserId(authUser.id).catch(() => authUser.id);
    }
    return res.json({ success: true, state: aviatorEngine.getPublicState(resolvedId) });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Failed to load Aviator state' });
  }
});

router.get('/history', (_req, res) => {
  return res.json({ success: true, history: aviatorEngine.getRecentHistory() });
});

router.get('/my-bets', async (req, res) => {
  try {
    const authUser = getOptionalAuthUser(req.headers.authorization);
    if (!authUser?.id) {
      return res.json({ success: true, bets: [], hasMore: false });
    }
    const limit = Math.min(50, Math.max(1, parseInt(String(req.query.limit || '10'), 10) || 10));
    const offset = Math.max(0, parseInt(String(req.query.offset || '0'), 10) || 0);
    const resolvedId = await aviatorWalletAdapter.resolveUserId(authUser.id);
    const dbRes = await query<any>(
      `SELECT b.id, b.round_number, b.slot_index, b.bet_amount, b.auto_cashout, b.cashout_multiplier,
              b.payout_amount, b.status, b.created_at, b.cashed_out_at,
              r.crash_point, r.server_seed_hash, r.client_seed, r.nonce,
              CASE WHEN r.status = 'crashed' THEN r.server_seed ELSE NULL END AS server_seed
       FROM aviator_bets b
       LEFT JOIN aviator_rounds r ON r.id = b.round_id
       WHERE b.user_id = $1
       ORDER BY b.created_at DESC
       LIMIT $2 OFFSET $3`,
      [resolvedId, limit + 1, offset]
    );
    const hasMore = dbRes.rows.length > limit;
    const bets = hasMore ? dbRes.rows.slice(0, limit) : dbRes.rows;
    return res.json({ success: true, bets, hasMore });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Failed to load Aviator bets' });
  }
});

router.get('/top-bets', async (req, res) => {
  try {
    const metric = String(req.query.metric || 'x');
    const period = String(req.query.period || 'day');
    const interval = period === 'year' ? '365 days' : period === 'month' ? '30 days' : '1 day';

    if (metric === 'rounds') {
      const rRes = await query<any>(
        `SELECT round_number, crash_point, crashed_at
         FROM aviator_rounds
         WHERE status = 'crashed' AND crashed_at >= NOW() - $1::interval
         ORDER BY crash_point DESC
         LIMIT 20`,
        [interval]
      );
      return res.json({ success: true, metric, period, rows: rRes.rows });
    }

    const orderCol = metric === 'win' ? 'b.payout_amount' : 'b.cashout_multiplier';
    const bRes = await query<any>(
      `SELECT b.id, b.bet_amount, b.cashout_multiplier, b.payout_amount, b.created_at,
              COALESCE(u.telegram_id::text, u.phone, u.id::text, 'Player') AS player_identifier
       FROM aviator_bets b
       LEFT JOIN users u ON u.id = b.user_id
       WHERE b.status = 'cashed_out' AND b.created_at >= NOW() - $1::interval
       ORDER BY ${orderCol} DESC NULLS LAST, b.created_at DESC
       LIMIT 20`,
      [interval]
    );
    const rows = bRes.rows.map((r: any) => {
      const rawId = String(r.player_identifier || 'Player').replace(/\D/g, '') || String(r.player_identifier || 'Player');
      const masked = rawId.length >= 2 ? `${rawId.slice(0, 1)}***${rawId.slice(-1)}` : `${rawId}***`;
      return {
        ...r,
        player_name: masked
      };
    });
    return res.json({ success: true, metric, period, rows });
  } catch (err: any) {
    console.error('❌ [API /aviator/top-bets Error]:', err?.message || err);
    return res.status(500).json({ success: false, error: err?.message || 'Failed to load top bets' });
  }
});

export default router;
