import { Router, Response } from 'express';
import { query, withTransaction } from '../db.ts';
import { requireAuth, AuthenticatedRequest } from '../middleware/auth.ts';
import { io } from '../io.ts';

export const bonusDropRouter = Router();

/**
 * GET /api/wallet/bonus-drop/status
 * Non-blocking status check for the currently active scheduled bonus drop campaign.
 */
bonusDropRouter.get('/status', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.user!.id;
    const campRes = await query(
      `SELECT * FROM bonus_drop_campaigns WHERE id = 1 LIMIT 1`
    );
    if (campRes.rows.length === 0) {
      return res.json({ success: true, active: false, canClaim: false });
    }

    const c = campRes.rows[0];
    const now = Date.now();
    const winStart = c.window_start ? new Date(c.window_start).getTime() : null;
    const winEnd = c.window_end ? new Date(c.window_end).getTime() : null;
    const inWindow =
      Boolean(c.is_active) &&
      (winStart === null || now >= winStart) &&
      (winEnd === null || now <= winEnd);

    if (!inWindow || parseFloat(c.amount || '0') <= 0) {
      return res.json({
        success: true,
        active: false,
        canClaim: false
      });
    }

    const intervalHours = Math.max(0, parseInt(c.claim_interval_hours ?? '24', 10));
    const lastClaimRes = await query(
      `SELECT claimed_at FROM bonus_drop_claims WHERE campaign_id = $1 AND user_id = $2 ORDER BY claimed_at DESC LIMIT 1`,
      [c.id, userId]
    );

    let canClaim = true;
    let nextClaimAt: string | null = null;

    if (lastClaimRes.rows.length > 0) {
      const lastClaimMs = new Date(lastClaimRes.rows[0].claimed_at).getTime();
      if (intervalHours === 0) {
        // 0 = one-time per campaign
        canClaim = false;
      } else {
        const nextAllowedMs = lastClaimMs + intervalHours * 3600 * 1000;
        if (now < nextAllowedMs) {
          canClaim = false;
          nextClaimAt = new Date(nextAllowedMs).toISOString();
        }
      }
    }

    return res.json({
      success: true,
      active: true,
      canClaim,
      nextClaimAt,
      campaign: {
        id: c.id,
        title: c.title,
        amount: parseFloat(c.amount),
        claimIntervalHours: intervalHours,
        eligibleGames: c.eligible_games || 'all',
        windowEnd: c.window_end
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
      const campRes = await client.query(
        `SELECT * FROM bonus_drop_campaigns WHERE id = 1 FOR UPDATE`
      );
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

      // Lock player's wallet row first to serialize concurrent double-taps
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

      if (lastClaimRes.rows.length > 0) {
        const lastMs = new Date(lastClaimRes.rows[0].claimed_at).getTime();
        if (intervalHours === 0) {
          throw new Error('You have already claimed this bonus drop');
        }
        const nextAllowedMs = lastMs + intervalHours * 3600 * 1000;
        if (now < nextAllowedMs) {
          const minsLeft = Math.ceil((nextAllowedMs - now) / 60000);
          throw new Error(`Please wait ${minsLeft} minute(s) before your next claim`);
        }
      }

      const currentBalance = parseFloat(walRes.rows[0].balance || '0');
      const currentBonus = parseFloat(walRes.rows[0].bonus || '0');
      const newBonus = Math.round((currentBonus + amount) * 100) / 100;

      await client.query(
        `UPDATE wallets SET bonus = $1, updated_at = NOW() WHERE user_id = $2`,
        [newBonus, userId]
      );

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
        [
          userId,
          amount,
          newBonus,
          refCode,
          `${c.title} (${amount.toFixed(2)} ETB - Usable on Bingo & Fast Keno)`
        ]
      );

      return {
        amount,
        currentBalance,
        newBonus,
        title: c.title
      };
    });

    // Safe socket emission: NEVER include `amount` so WalletContext never adds it onto cash balance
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
    const status = error.message?.includes('wait') || error.message?.includes('already') || error.message?.includes('closed') ? 400 : 500;
    return res.status(status).json({ success: false, error: error.message || 'Failed to claim bonus drop' });
  }
});
