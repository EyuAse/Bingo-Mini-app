import { Router, Request, Response } from 'express';
import { withTransaction } from '../db.ts';
import { requireAuth, AuthenticatedRequest } from '../middleware/auth.ts';
import { triggerRegistrationCommission } from '../services/affiliateCommissionService.ts';
import { consumeVerifiedNewSignup } from '../services/affiliateEventObserver.ts';

export const publicAffiliatesRouter = Router();

function normalizePhone(raw: string): string {
  const clean = String(raw || '').trim().replace(/^\+?251/, '0').replace(/[\s\-()]/g, '');
  if (!clean) return '';
  return clean.startsWith('0') ? clean : `0${clean}`;
}

/**
 * GET /api/affiliates/invite/:token
 * Invite registration links are disabled (Admin-only affiliate onboarding).
 */
publicAffiliatesRouter.get('/invite/:token', async (_req: Request, res: Response) => {
  return res.status(403).json({
    success: false,
    error: 'Affiliate invite registration links are disabled. Affiliates are registered directly by Admin.'
  });
});

/**
 * POST /api/affiliates/register
 * Disabled (Admin-only affiliate onboarding).
 */
publicAffiliatesRouter.post('/register', async (_req: Request, res: Response) => {
  return res.status(403).json({
    success: false,
    error: 'Self-registration is disabled. Please ask Admin to register your affiliate account.'
  });
});

/**
 * POST /api/affiliates/attribute-player
 * Standalone, zero-auth-touch attribution hook invoked silently after a new player logs in via ?ref=aff_...
 * Enforces single-affiliate lock, new-player window (<= 30m), and self-referral protection.
 */
publicAffiliatesRouter.post('/attribute-player', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.user?.id;
    const rawCode = String(req.body?.affiliateCode || '').trim();
    if (!userId || !rawCode) {
      return res.json({ success: true, attributed: false });
    }

    const normalizedCode = rawCode.replace(/^aff[_-]?/i, '').trim().toUpperCase();
    if (!normalizedCode) {
      return res.json({ success: true, attributed: false });
    }

    const result = await withTransaction(async (client) => {
      const userRes = await client.query(
        `SELECT id, phone, affiliate_id, referred_by, created_at, last_login_at,
                (last_login_at > created_at + INTERVAL '2 seconds') AS has_repeat_login
         FROM users WHERE id = $1 FOR UPDATE`,
        [userId]
      );
      if (userRes.rows.length === 0) {
        return { attributed: false, reason: 'user_not_found' };
      }

      const u = userRes.rows[0];
      if (u.affiliate_id || u.referred_by) {
        return { attributed: false, alreadyAttributed: true };
      }

      // Industry-standard signup-only attribution: require fresh brand-new signup signal & zero prior history
      const isFreshSignupEvent = consumeVerifiedNewSignup(userId);
      const isRestartFallback =
        !isFreshSignupEvent &&
        process.uptime() < 30 &&
        Date.now() - new Date(u.created_at).getTime() <= 30 * 1000;

      if ((!isFreshSignupEvent && !isRestartFallback) || u.has_repeat_login) {
        return { attributed: false, reason: 'existing_account' };
      }

      const historyRes = await client.query(
        `SELECT
           EXISTS(SELECT 1 FROM deposit_requests WHERE user_id = $1) AS has_deposits,
           EXISTS(SELECT 1 FROM game_tickets WHERE user_id = $1) AS has_bingo_tickets,
           EXISTS(SELECT 1 FROM keno_tickets WHERE user_id = $1) AS has_keno_tickets,
           EXISTS(SELECT 1 FROM aviator_bets WHERE user_id = $1) AS has_aviator_bets,
           EXISTS(SELECT 1 FROM wallet_transactions WHERE user_id = $1 AND type <> 'bonus') AS has_non_bonus_tx`,
        [userId]
      );
      const history = historyRes.rows[0];
      if (
        history?.has_deposits ||
        history?.has_bingo_tickets ||
        history?.has_keno_tickets ||
        history?.has_aviator_bets ||
        history?.has_non_bonus_tx
      ) {
        return { attributed: false, reason: 'existing_account' };
      }

      const affRes = await client.query(
        `SELECT id, affiliate_code, phone, status, approval_status
         FROM affiliates
         WHERE UPPER(affiliate_code) = $1 AND status = 'active' AND approval_status = 'approved'
         LIMIT 1`,
        [normalizedCode]
      );
      if (affRes.rows.length === 0) {
        return { attributed: false, reason: 'affiliate_not_found' };
      }

      const aff = affRes.rows[0];
      if (u.phone && aff.phone && normalizePhone(u.phone) === normalizePhone(aff.phone)) {
        return { attributed: false, reason: 'self_referral_blocked' };
      }

      await client.query(
        `UPDATE users SET affiliate_id = $1 WHERE id = $2 AND affiliate_id IS NULL`,
        [aff.id, userId]
      );

      return { attributed: true, affiliateId: aff.id, affiliateCode: aff.affiliate_code };
    });

    if (result.attributed && result.affiliateId) {
      triggerRegistrationCommission(userId, result.affiliateId).catch((err) => {
        console.warn('⚠️ [Affiliate Attribution Reg Commission Error]:', err?.message || err);
      });
    }

    return res.json({ success: true, ...result });
  } catch (err: any) {
    console.warn('⚠️ [Affiliate Attribute Player Warning]:', err?.message || err);
    return res.json({ success: true, attributed: false });
  }
});
