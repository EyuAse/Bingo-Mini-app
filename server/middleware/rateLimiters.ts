import crypto from 'crypto';
import { Request, Router } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';

function firstHeaderValue(headerVal: string | string[] | undefined): string {
  if (!headerVal) return '';
  const raw = Array.isArray(headerVal) ? headerVal[0] : headerVal;
  return String(raw || '').split(',')[0].trim();
}

function normalizeRawIp(rawIp: string): string {
  let clean = String(rawIp || '').trim();
  if (!clean) return '0.0.0.0';
  clean = clean.replace(/^::ffff:/i, '');
  // Strip port from IPv4:port while leaving IPv6 addresses intact
  if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(clean)) {
    clean = clean.split(':')[0];
  }
  return clean || '0.0.0.0';
}

/**
 * Extracts the true client IP behind Cloudflare + Render multi-hop reverse proxies.
 * Falls back to ipKeyGenerator so IPv6 subnets and express-rate-limit v8 stay compliant.
 */
export function getRealClientIpKey(req: Request): string {
  const cfIp = firstHeaderValue(req.headers['cf-connecting-ip']);
  const trueClientIp = firstHeaderValue(req.headers['true-client-ip']);
  const xffFirst = firstHeaderValue(req.headers['x-forwarded-for']);
  const xRealIp = firstHeaderValue(req.headers['x-real-ip']);
  const candidate = cfIp || trueClientIp || xffFirst || xRealIp || req.ip || req.socket?.remoteAddress || '0.0.0.0';
  const normalized = normalizeRawIp(candidate);
  try {
    return ipKeyGenerator(normalized);
  } catch {
    return normalized;
  }
}

function getBearerTokenHash(req: Request): string {
  const auth = req.headers.authorization;
  if (!auth || typeof auth !== 'string') return '';
  const token = auth.replace(/^Bearer\s+/i, '').trim();
  if (!token) return '';
  return crypto.createHash('sha256').update(token).digest('hex').slice(0, 16);
}

/**
 * Strict Admin PIN brute-force limiter: 12 attempts / 5 min per real client IP.
 */
export const adminLoginLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  limit: 12,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `admin:${getRealClientIpKey(req)}`,
  validate: { keyGeneratorIpFallback: false },
  message: { success: false, error: 'Too many authentication attempts. Please try again in 5 minutes.' }
});

/**
 * Credential login & phone registration brute-force limiter: 25 attempts / 10 min per phone + client IP.
 */
export const credentialAuthLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 25,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => {
    const ipKey = getRealClientIpKey(req);
    const phone = String(req.body?.phone || '').replace(/[^\d+]/g, '').slice(-12);
    return phone ? `cred:${phone}:${ipKey}` : `cred:${ipKey}`;
  },
  validate: { keyGeneratorIpFallback: false },
  message: { success: false, error: 'Too many authentication attempts. Please try again shortly.' }
});

/**
 * Telegram Mini App 1-click auth limiter: 60 req / 5 min scoped per telegramId + real client IP
 * so players behind shared Ethio Telecom / Cloudflare IPs never exhaust each other's quota.
 */
export const telegramAuthLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => {
    const ipKey = getRealClientIpKey(req);
    const tgId = req.body?.telegramId ? String(req.body.telegramId).replace(/[^\d]/g, '').slice(0, 20) : '';
    return tgId ? `tg:${tgId}:${ipKey}` : `tg:${ipKey}`;
  },
  validate: { keyGeneratorIpFallback: false },
  message: { success: false, error: 'Too many authentication attempts. Please wait a moment and try again.' }
});

/**
 * Auth session/status read limiter (/me, /status, /check-telegram/:id, /profile):
 * 120 req / 1 min per bearer session (or query userId/telegramId + real client IP).
 */
export const authSessionLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => {
    const ipKey = getRealClientIpKey(req);
    const tokenHash = getBearerTokenHash(req);
    if (tokenHash) return `sess:tok:${tokenHash}`;
    const qUserId = typeof req.query?.userId === 'string' ? req.query.userId.slice(0, 48) : '';
    const qTgId =
      typeof req.query?.telegramId === 'string'
        ? req.query.telegramId.slice(0, 24)
        : typeof req.params?.telegramId === 'string'
          ? req.params.telegramId.slice(0, 24)
          : '';
    if (qUserId || qTgId) return `sess:usr:${qUserId || qTgId}:${ipKey}`;
    return `sess:ip:${ipKey}`;
  },
  validate: { keyGeneratorIpFallback: false },
  message: { success: false, error: 'Too many session checks. Please slow down.' }
});

/**
 * Wallet endpoints limiter: 150 req / 1 min per bearer session or real client IP.
 */
export const walletLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 150,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => {
    const tokenHash = getBearerTokenHash(req);
    const ipKey = getRealClientIpKey(req);
    return tokenHash ? `wallet:tok:${tokenHash}` : `wallet:ip:${ipKey}`;
  },
  validate: { keyGeneratorIpFallback: false },
  message: { success: false, error: 'Too many requests. Please slow down.' }
});

/**
 * Single-pass router assigning exactly one rate-limiter bucket per /api/auth/* endpoint.
 */
export const authRateLimitRouter = Router();
authRateLimitRouter.use('/admin-login', adminLoginLimiter);
authRateLimitRouter.use('/login', credentialAuthLimiter);
authRateLimitRouter.use('/register', credentialAuthLimiter);
authRateLimitRouter.use('/telegram', telegramAuthLimiter);
authRateLimitRouter.use((req, res, next) => {
  if (
    req.path === '/admin-login' ||
    req.path === '/login' ||
    req.path === '/register' ||
    req.path === '/telegram'
  ) {
    return next();
  }
  return authSessionLimiter(req, res, next);
});
