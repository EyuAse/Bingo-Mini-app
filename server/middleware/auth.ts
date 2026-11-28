import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { query } from '../db.ts';

const JWT_SECRET = process.env.JWT_SECRET || 'lomi_bingo_super_secret_production_key_2026_et';

export interface AuthUser {
  id: string;
  telegramId?: number;
  telegramUsername?: string;
  phone?: string;
  fullName: string;
  role: 'player' | 'cashier' | 'admin';
  status?: string;
  suspendReason?: string;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
}

// 10-second RAM status cache for near-instant suspension enforcement without hammering Neon DB
const userStatusCache = new Map<string, { status: string; reason?: string; checkedAt: number }>();
const STATUS_CACHE_TTL_MS = 10_000;

export function markUserSuspended(
  userId: string,
  reason?: string,
  ...extraIds: (string | number | undefined | null)[]
) {
  const ids = [userId, ...extraIds];
  for (const id of ids) {
    if (!id) continue;
    userStatusCache.set(String(id), {
      status: 'suspended',
      reason,
      checkedAt: Date.now()
    });
  }
}

export function markUserActive(
  userId: string,
  ...extraIds: (string | number | undefined | null)[]
) {
  const ids = [userId, ...extraIds];
  for (const id of ids) {
    if (!id) continue;
    const key = String(id);
    userStatusCache.delete(key);
    userStatusCache.set(key, {
      status: 'active',
      checkedAt: Date.now()
    });
  }
}

export function clearUserStatusCache(userId?: string) {
  if (userId) {
    userStatusCache.delete(String(userId));
  } else {
    userStatusCache.clear();
  }
}

/**
 * Verify JWT Bearer Token Middleware & Enforce Active Account Status
 * Fail-safe: transient DB blips warn cleanly without logging out active players.
 */
export async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ success: false, error: 'Authentication required. Please log in.' });
  }

  const token = authHeader.split(' ')[1];
  let decoded: AuthUser;
  try {
    decoded = jwt.verify(token, JWT_SECRET) as AuthUser;
    req.user = decoded;
  } catch {
    return res.status(401).json({ success: false, error: 'Invalid or expired session. Please log in again.' });
  }

  // Enforce suspension strictly on non-admin/non-cashier accounts
  if (decoded.role !== 'admin' && decoded.role !== 'cashier' && decoded.id) {
    const cached = userStatusCache.get(String(decoded.id));
    const isFresh = cached && (Date.now() - cached.checkedAt < STATUS_CACHE_TTL_MS);

    let isSuspended = false;
    let suspendReason = 'Account suspended by compliance.';

    if (cached && isFresh) {
      if (cached.status === 'suspended' || cached.status === 'banned') {
        isSuspended = true;
        suspendReason = cached.reason || suspendReason;
      }
    } else {
      try {
        const statusRes = await query(
          'SELECT status, suspend_reason FROM users WHERE id::text = $1 OR telegram_id::text = $1 LIMIT 1',
          [String(decoded.id)]
        );
        if (statusRes.rows.length > 0) {
          const row = statusRes.rows[0];
          const st = row.status || 'active';
          userStatusCache.set(String(decoded.id), {
            status: st,
            reason: row.suspend_reason || undefined,
            checkedAt: Date.now()
          });
          if (st === 'suspended' || st === 'banned') {
            isSuspended = true;
            suspendReason = row.suspend_reason || suspendReason;
          }
        }
      } catch (dbErr: any) {
        console.warn('⚠️ [Auth Suspension Check Warning]:', dbErr?.message || dbErr);
      }
    }

    if (isSuspended) {
      return res.status(403).json({
        success: false,
        error: 'ACCOUNT_SUSPENDED',
        message: 'Your account has been suspended. Suspending blocks play, deposits, and withdrawals.',
        reason: suspendReason
      });
    }
  }

  next();
}

/**
 * Require Admin or Cashier Role
 */
export function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  void requireAuth(req, res, () => {
    if (req.user?.role !== 'admin' && req.user?.role !== 'cashier') {
      return res.status(403).json({ success: false, error: 'Access denied: Admin/Cashier privilege required.' });
    }
    next();
  });
}

export async function checkIfUserSuspended(userId: string): Promise<{ suspended: boolean; reason?: string }> {
  if (!userId) return { suspended: false };
  const strId = String(userId);
  const cached = userStatusCache.get(strId);
  const isFresh = cached && (Date.now() - cached.checkedAt < STATUS_CACHE_TTL_MS);

  if (cached && isFresh) {
    if (cached.status === 'suspended' || cached.status === 'banned') {
      return { suspended: true, reason: cached.reason || 'Account suspended by compliance.' };
    }
    return { suspended: false };
  }

  try {
    const statusRes = await query(
      `SELECT status, suspend_reason FROM users
       WHERE id::text = $1 OR telegram_id::text = $1 OR phone = $1
       LIMIT 1`,
      [strId]
    );
    if (statusRes.rows.length > 0) {
      const row = statusRes.rows[0];
      const st = row.status || 'active';
      userStatusCache.set(strId, {
        status: st,
        reason: row.suspend_reason || undefined,
        checkedAt: Date.now()
      });
      if (st === 'suspended' || st === 'banned') {
        return { suspended: true, reason: row.suspend_reason || 'Account suspended by compliance.' };
      }
    }
  } catch (err: any) {
    console.warn('⚠️ [Socket Suspension Check Warning]:', err?.message || err);
  }
  return { suspended: false };
}

export function generateToken(user: AuthUser): string {
  return jwt.sign(user, JWT_SECRET, { expiresIn: '30d' });
}
