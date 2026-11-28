import { Router, Response } from 'express';
import { query, withTransaction } from '../db.ts';
import { requireAuth, AuthenticatedRequest } from '../middleware/auth.ts';
import { io } from '../io.ts';

export const bonusDropRouter = Router();

/**
 * GET /api/wallet/bonus-drop/status
 * Non-blocking status check returning live countdown timestamps, claim count, and optional play-to-unlock progress.
 */
bonusDropRouter.get('/status', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.user!.id;
    const campRes = await query(`SELECT * FROM bonus_drop_campaigns WHERE id = 1 LIMIT 1`);
    if (campRes.rows.length === 0) {
      return res.json({ success: true, active: false, canClaim: false });
    }

    const c = campRes.rows[0];
    const now = Date.now();
    const winStart = c.window_start ? new Date(c.window_start).getTime() : null;
    const winEnd = c.window_end ? new Date(c.window_end).getTime() : null;
    const amount = parseFloat(c.amount || '0');

    if (!c.is_active || amount <= 0 || (winEnd !== null && now > winEnd)) {
      return res.json({
        success: true,
        active: false,
        canClaim: false
      });
    }

    const intervalHours = Math.max(0, parseInt(c.claim_interval_hours ?? '24', 10));
    const minBetEtb = Math.max(0, parseFloat(c.min_bet_etb || '0'));

    // Upcoming scheduled drop (before window_start) -> show live "DROPS IN HH:MM:SS" tension banner!
    if (winStart !== null && now < winStart) {
      return res.json({
        success: true,
        active: true,
        state: 'upcoming',
        canClaim: false,
        serverNow: new Date(now).toISOString(),
        nextClaimAt: new Date(winStart).toISOString(),
        campaign: {
          id: c.id,
          title: c.title,
          amount,
          claimIntervalHours: intervalHours,
          eligibleGames: c.eligible_games || 'all',
          windowStart: c.window_start,
          windowEnd: c.window_end,
          totalClaims: parseInt(c.total_claims || '0', 10),
          minBetEtb,
          bannerImageUrl: c.banner_image_url || null
        }
      });
    }

    const lastClaimRes = await query(
      `SELECT claimed_at FROM bonus_drop_claims WHERE campaign_id = $1 AND user_id = $2 ORDER BY claimed_at DESC LIMIT 1`,
      [c.id, userId]
    );

    let canClaim = true;
    let state: 'claimable' | 'cooldown' | 'wager_locked' = 'claimable';
    let nextClaimAt: string | null = null;
    const lastClaimAt = lastClaimRes.rows[0]?.claimed_at || null;

    if (lastClaimAt) {
      const lastClaimMs = new Date(lastClaimAt).getTime();
      if (intervalHours === 0) {
        canClaim = false;
        state = 'cooldown';
      } else {
        const nextAllowedMs = lastClaimMs + intervalHours * 3600 * 1000;
        if (now < nextAllowedMs) {
          canClaim = false;
          state = 'cooldown';
          nextClaimAt = new Date(nextAllowedMs).toISOString();
        }
      }
    }

    let recentWageredEtb = 0;
    if (canClaim && minBetEtb > 0) {
      const sinceIso = lastClaimAt
        ? new Date(lastClaimAt).toISOString()
        : new Date(winStart || now - 24 * 3600 * 1000).toISOString();
      const wagerRes = await query(
        `
        SELECT
          COALESCE((SELECT SUM(ABS(amount)) FROM wallet_transactions WHERE user_id = $1 AND type = 'bet' AND created_at >= $2), 0)
          +
          COALESCE((SELECT SUM(bet_amount) FROM keno_tickets WHERE user_id = $1 AND created_at >= $2), 0) AS total_wagered
        `,
        [userId, sinceIso]
      );
      recentWageredEtb = parseFloat(wagerRes.rows[0]?.total_wagered || '0');
      if (recentWageredEtb < minBetEtb) {
        canClaim = false;
        state = 'wager_locked';
      }
    }

    return res.json({
      success: true,
      active: true,
      state,
      canClaim,
      serverNow: new Date(now).toISOString(),
      nextClaimAt,
      recentWageredEtb,
      campaign: {
        id: c.id,
        title: c.title,
        amount,
        claimIntervalHours: intervalHours,
        eligibleGames: c.eligible_games || 'all',
        windowStart: c.window_start,
        windowEnd: c.window_end,
        totalClaims: parseInt(c.total_claims || '0', 10),
        minBetEtb,
        bannerImageUrl: c.banner_image_url || null
      }
    });
  } catch (error: any) {
    console.warn('⚠️ [Bonus Drop Status Error]:', error?.message);
    return res.json({ success: true, active: false, canClaim: false });
  }
});

/**
 * POST /api/wallet/bonus-drop/claim
 * Atomic FOR UPDATE claim into wallets.bonus (usable across Bingo & Fast Keno).
 */
bonusDropRouter.post('/claim', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.user!.id;

    const result = await withTransaction(async (client) => {
      const campRes = await client.query(`SELECT * FROM bonus_drop_campaigns WHERE id = 1 FOR UPDATE`);
      if (campRes.rows.length === 0) {
        throw new Error('No active bonus drop campaign');
      }
      const c = campRes.rows[0];
      const now = Date.now();
      const winStart = c.window_start ? new Date(c.window_start).getTime() : null;
      const winEnd = c.window_end ? new Date(c.window_end).getTime() : null;

      if (!c.is_active || (winStart !== null && now < winStart) || (winEnd !== null && now > winEnd)) {
        throw new Error('Bonus drop claim window is currently closed');
      }

      const amount = parseFloat(c.amount || '0');
      if (amount <= 0) {
        throw new Error('Bonus drop amount must be positive');
      }

      const walRes = await client.query(
        `SELECT balance, bonus FROM wallets WHERE user_id = $1 FOR UPDATE`,
        [userId]
      );
      if (walRes.rows.length === 0) {
        throw new Error('Player wallet not found');
      }

      const intervalHours = Math.max(0, parseInt(c.claim_interval_hours ?? '24', 10));
      const lastClaimRes = await client.query(
        `SELECT claimed_at FROM bonus_drop_claims WHERE campaign_id = $1 AND user_id = $2 ORDER BY claimed_at DESC LIMIT 1`,
        [c.id, userId]
      );
      const lastClaimAt = lastClaimRes.rows[0]?.claimed_at || null;

      if (lastClaimAt) {
        const lastMs = new Date(lastClaimAt).getTime();
        if (intervalHours === 0) {
          throw new Error('You have already claimed this bonus drop');
        }
        const nextAllowedMs = lastMs + intervalHours * 3600 * 1000;
        if (now < nextAllowedMs) {
          const minsLeft = Math.ceil((nextAllowedMs - now) / 60000);
          throw new Error(`Please wait ${minsLeft} minute(s) before your next claim`);
        }
      }

      const minBetEtb = Math.max(0, parseFloat(c.min_bet_etb || '0'));
      if (minBetEtb > 0) {
        const sinceIso = lastClaimAt
          ? new Date(lastClaimAt).toISOString()
          : new Date(winStart || now - 24 * 3600 * 1000).toISOString();
        const wagerRes = await client.query(
          `
          SELECT
            COALESCE((SELECT SUM(ABS(amount)) FROM wallet_transactions WHERE user_id = $1 AND type = 'bet' AND created_at >= $2), 0)
            +
            COALESCE((SELECT SUM(bet_amount) FROM keno_tickets WHERE user_id = $1 AND created_at >= $2), 0) AS total_wagered
          `,
          [userId, sinceIso]
        );
        const wagered = parseFloat(wagerRes.rows[0]?.total_wagered || '0');
        if (wagered < minBetEtb) {
          throw new Error(`Play at least ${minBetEtb.toFixed(0)} ETB in Bingo or Fast Keno to unlock this drop!`);
        }
      }

      const currentBalance = parseFloat(walRes.rows[0].balance || '0');
      const currentBonus = parseFloat(walRes.rows[0].bonus || '0');
      const newBonus = Math.round((currentBonus + amount) * 100) / 100;

      await client.query(`UPDATE wallets SET bonus = $1, updated_at = NOW() WHERE user_id = $2`, [newBonus, userId]);
      await client.query(
        `INSERT INTO bonus_drop_claims (campaign_id, user_id, amount, claimed_at) VALUES ($1, $2, $3, NOW())`,
        [c.id, userId, amount]
      );
      await client.query(
        `UPDATE bonus_drop_campaigns SET total_claims = total_claims + 1, total_distributed = total_distributed + $1, updated_at = NOW() WHERE id = $2`,
        [amount, c.id]
      );

      const refCode = `DROP-CLM-${String(userId).slice(0, 8)}-${Date.now().toString().slice(-6)}`;
      await client.query(
        `INSERT INTO wallet_transactions (user_id, type, amount, balance_after, reference_code, status, payment_method, description)
         VALUES ($1, 'bonus', $2, $3, $4, 'completed', 'bonus_drop', $5)`,
        [userId, amount, newBonus, refCode, `${c.title} (${amount.toFixed(2)} ETB - Usable on Bingo & Fast Keno)`]
      );

      return { amount, currentBalance, newBonus, title: c.title };
    });

    const strId = String(userId);
    const payload = {
      userId: strId,
      balance: result.currentBalance,
      newBalance: result.currentBalance,
      bonus: result.newBonus,
      reason: result.title
    };
    io.to(`user_${strId}`).emit('user_balance_updated', payload);
    io.emit('user_balance_updated', payload);

    return res.json({
      success: true,
      message: `🎉 Claimed ${result.amount.toFixed(2)} ETB bonus! Usable across Bingo & Fast Keno.`,
      amount: result.amount,
      bonus: result.newBonus
    });
  } catch (error: any) {
    const status =
      error.message?.includes('wait') ||
      error.message?.includes('already') ||
      error.message?.includes('closed') ||
      error.message?.includes('Play at least')
        ? 400
        : 500;
    return res.status(status).json({ success: false, error: error.message || 'Failed to claim bonus drop' });
  }
});
