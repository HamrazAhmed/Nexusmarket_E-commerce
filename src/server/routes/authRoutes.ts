import { Router, type Request, type Response, type CookieOptions } from 'express';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { db, type UserDoc } from '../config/db.ts';
import { redisStore } from '../config/redis.ts';
import { sendPasswordResetEmail } from '../services/emailService.ts';
import {
  signAccessToken,
  issueRefreshToken,
  rotateRefreshToken,
  revokeRefreshToken,
  listUserSessions,
  revokeUserSessionById,
  verifyJWT,
  type AuthenticatedRequest,
} from '../middleware/authMiddleware.ts';
import { createRateLimiter } from '../middleware/rateLimiter.ts';
import { sanitizeText } from '../utils/sanitizer.ts';

export const authRouter = Router();

/**
 * Cross-Origin Refresh Token Cookie Configuration (04_TRD.md §4.1 & 03_SYSTEM-DESIGN.md §6.1)
 *
 * - httpOnly: true -> Inaccessible to client-side JavaScript (document.cookie)
 * - secure: true   -> Mandatory when sameSite is 'none'; transmitted only over HTTPS (and localhost)
 * - sameSite: 'none' -> Required so the browser attaches the cookie on cross-origin
 *   POST /api/auth/refresh requests from the frontend domain (Vercel/Render) to the API domain (Render/Railway)
 * - path: '/api/auth' -> Scoped strictly to auth endpoints, never sent on general API traffic
 */
export const REFRESH_COOKIE_OPTIONS: CookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: 'none',
  path: '/api/auth',
  maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
};

export const CLEAR_REFRESH_COOKIE_OPTIONS: CookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: 'none',
  path: '/api/auth',
};

function getSessionMeta(req: Request): { userAgent: string; ip: string } {
  const ua = req.headers['user-agent'];
  return {
    userAgent: typeof ua === 'string' && ua.trim() ? ua.trim() : 'Web Browser Session',
    ip: req.ip || '127.0.0.1',
  };
}

async function getBuyerOrdersCount(userId: string): Promise<number> {
  return db.countOrdersByBuyer(userId);
}

export function extractRefreshTokenFromRequest(req: Request): string | null {
  const cookieHeader = req.headers.cookie;
  if (cookieHeader && typeof cookieHeader === 'string') {
    const pairs = cookieHeader.split(';');
    for (const pair of pairs) {
      const eqIdx = pair.indexOf('=');
      if (eqIdx === -1) continue;
      const key = pair.slice(0, eqIdx).trim();
      const val = pair.slice(eqIdx + 1).trim();
      if (key === 'refreshToken' && val) {
        try {
          return decodeURIComponent(val);
        } catch {
          return val;
        }
      }
    }
  }
  return null;
}

const registerSchema = z.object({
  email: z.string().email().max(160),
  password: z.string().min(8).max(128),
  name: z.string().min(2).max(120),
  role: z.enum(['buyer', 'seller']).default('buyer'),
  storeName: z.string().max(120).optional(),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const passwordChangeSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required'),
  newPassword: z.string().min(8, 'New password must be at least 8 characters').max(128),
});

const addressPayloadSchema = z.object({
  fullName: z.string().min(2, 'Full name is required').max(120),
  phone: z.string().min(5, 'Phone number is required').max(40),
  line1: z.string().min(3, 'Street address is required').max(200),
  line2: z.string().max(200).optional(),
  city: z.string().min(2, 'City is required').max(100),
  postalCode: z.string().min(2, 'Postal code is required').max(30),
  country: z.string().min(2, 'Country code is required').max(40),
});

const registerLimiter = createRateLimiter({
  routeName: 'auth_register',
  limit: 5,
  windowSeconds: 3600,
  keyBy: 'ip',
});

const loginLimiter = createRateLimiter({
  routeName: 'auth_login',
  limit: 10,
  windowSeconds: 900,
  keyBy: 'ip',
});

const forgotPasswordLimiter = createRateLimiter({
  routeName: 'auth_forgot_password',
  limit: 5,
  windowSeconds: 900,
  keyBy: 'ip',
});

const forgotPasswordSchema = z.object({
  email: z.string().email('Please enter a valid email address'),
});

const resetPasswordSchema = z.object({
  token: z.string().min(10, 'Reset token is required'),
  newPassword: z.string().min(8, 'New password must be at least 8 characters').max(128),
});

const RESET_TOKEN_TTL_SECONDS = 30 * 60; // 30 minutes

// POST /api/auth/register
authRouter.post('/register', registerLimiter, async (req: Request, res: Response): Promise<void> => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const pathKey = issue.path.join('.') || 'form';
      fields[pathKey] = issue.message;
    }
    res.status(400).json({ error: 'VALIDATION_ERROR', fields });
    return;
  }

  const email = parsed.data.email.toLowerCase().trim();
  const existing = await db.getUserByEmail(email);
  if (existing) {
    res.status(409).json({ error: 'EMAIL_ALREADY_REGISTERED' });
    return;
  }

  const passwordHash = await bcrypt.hash(parsed.data.password, 12);
  const cleanName = sanitizeText(parsed.data.name);
  const now = new Date();
  const newUser: UserDoc = {
    _id: db.generateId(),
    email,
    passwordHash,
    name: cleanName,
    role: parsed.data.role,
    suspended: false,
    savedAddresses: [],
    ...(parsed.data.role === 'seller'
      ? {
        sellerProfile: {
          storeName: sanitizeText(parsed.data.storeName || `${cleanName} Store`),
          description: 'Verified NexusMarket Merchant',
        },
      }
      : {}),
    createdAt: now,
    updatedAt: now,
  };

  await db.createUser(newUser);

  const tokenPayload = {
    sub: newUser._id,
    role: newUser.role,
    email: newUser.email,
    name: newUser.name,
  };
  const accessToken = signAccessToken(tokenPayload);
  const refreshToken = await issueRefreshToken(tokenPayload, getSessionMeta(req));

  res.cookie('refreshToken', refreshToken, REFRESH_COOKIE_OPTIONS);
  res.status(201).json({
    user: {
      id: newUser._id,
      email: newUser.email,
      name: newUser.name,
      role: newUser.role,
      sellerProfile: newUser.sellerProfile,
    },
    accessToken,
  });
});

// POST /api/auth/login
authRouter.post('/login', loginLimiter, async (req: Request, res: Response): Promise<void> => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(401).json({ error: 'INVALID_CREDENTIALS' });
    return;
  }

  const email = parsed.data.email.toLowerCase().trim();
  const user = await db.getUserByEmail(email);
  if (!user) {
    // Generic error to prevent user enumeration (PRD §9 A07)
    res.status(401).json({ error: 'INVALID_CREDENTIALS' });
    return;
  }

  const validPassword = await bcrypt.compare(parsed.data.password, user.passwordHash);
  if (!validPassword) {
    res.status(401).json({ error: 'INVALID_CREDENTIALS' });
    return;
  }

  if (user.suspended) {
    res.status(403).json({
      error: 'ACCOUNT_SUSPENDED',
      message: 'This merchant/buyer account has been suspended by Platform Trust & Governance.',
    });
    return;
  }

  const tokenPayload = {
    sub: user._id,
    role: user.role,
    email: user.email,
    name: user.name,
  };
  const accessToken = signAccessToken(tokenPayload);
  const refreshToken = await issueRefreshToken(tokenPayload, getSessionMeta(req));

  res.cookie('refreshToken', refreshToken, REFRESH_COOKIE_OPTIONS);
  res.status(200).json({
    user: {
      id: user._id,
      email: user.email,
      name: user.name,
      role: user.role,
      sellerProfile: user.sellerProfile,
    },
    accessToken,
  });
});

// POST /api/auth/refresh
authRouter.post('/refresh', async (req: Request, res: Response): Promise<void> => {
  const refreshToken = extractRefreshTokenFromRequest(req);
  if (!refreshToken) {
    res.clearCookie('refreshToken', CLEAR_REFRESH_COOKIE_OPTIONS);
    res.status(401).json({ error: 'INVALID_OR_EXPIRED_REFRESH_TOKEN' });
    return;
  }

  const rotated = await rotateRefreshToken(refreshToken, getSessionMeta(req));
  if (!rotated) {
    res.clearCookie('refreshToken', CLEAR_REFRESH_COOKIE_OPTIONS);
    res.status(401).json({ error: 'REFRESH_TOKEN_EXPIRED_OR_REPLAYED' });
    return;
  }

  res.cookie('refreshToken', rotated.refreshToken, REFRESH_COOKIE_OPTIONS);
  res.status(200).json({
    accessToken: rotated.accessToken,
  });
});

// POST /api/auth/logout
authRouter.post('/logout', verifyJWT, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const refreshToken = extractRefreshTokenFromRequest(req);
  if (req.user) {
    await revokeRefreshToken(req.user.id, refreshToken || undefined);
  }
  res.clearCookie('refreshToken', CLEAR_REFRESH_COOKIE_OPTIONS);
  res.status(204).send();
});

// PATCH /api/auth/password — Real password change with bcrypt verification & refresh token revocation
authRouter.patch('/password', verifyJWT, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const user = req.user ? await db.getUserById(req.user.id) : null;
  if (!user) {
    res.status(401).json({ error: 'UNAUTHORIZED' });
    return;
  }

  const parsed = passwordChangeSchema.safeParse(req.body);
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const pathKey = issue.path.join('.') || 'newPassword';
      fields[pathKey] = issue.message;
    }
    res.status(400).json({ error: 'VALIDATION_ERROR', fields });
    return;
  }

  const validCurrent = await bcrypt.compare(parsed.data.currentPassword, user.passwordHash);
  if (!validCurrent) {
    res.status(401).json({
      error: 'INVALID_CURRENT_PASSWORD',
      message: 'Your current password is incorrect.',
    });
    return;
  }

  // Hash new password with bcrypt cost factor 12 (same as registration)
  const newPasswordHash = await bcrypt.hash(parsed.data.newPassword, 12);
  await db.updateUser(user._id, {
    passwordHash: newPasswordHash,
    updatedAt: new Date(),
  });

  // Revoke all existing refresh tokens for this user across all devices/sessions
  await revokeRefreshToken(user._id);
  res.clearCookie('refreshToken', CLEAR_REFRESH_COOKIE_OPTIONS);

  res.status(200).json({
    updated: true,
    sessionsRevoked: true,
    message: 'Password updated and all active refresh sessions revoked.',
  });
});

// POST /api/auth/forgot-password — Single-use 30m reset token stored hashed in Redis; no user enumeration
authRouter.post(
  '/forgot-password',
  forgotPasswordLimiter,
  async (req: Request, res: Response): Promise<void> => {
    const parsed = forgotPasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      const fields: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        fields[issue.path.join('.') || 'email'] = issue.message;
      }
      res.status(400).json({ error: 'VALIDATION_ERROR', fields });
      return;
    }

    const email = parsed.data.email.toLowerCase().trim();
    const user = await db.getUserByEmail(email);

    if (user && !user.suspended) {
      const rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
      await redisStore.set(
        `pwd_reset:${tokenHash}`,
        JSON.stringify({ userId: user._id, email: user.email }),
        RESET_TOKEN_TTL_SECONDS
      );

      const baseUrl =
        process.env.APP_BASE_URL?.trim() ||
        (typeof req.headers.origin === 'string' && req.headers.origin.trim()) ||
        'http://localhost:3000';
      const resetUrl = `${baseUrl.replace(/\/+$/, '')}/reset-password?token=${rawToken}`;

      try {
        await sendPasswordResetEmail(user.email, user.name, resetUrl);
      } catch (err) {
        console.error('[Auth] Failed to dispatch password reset email:', (err as Error).message);
      }
    }

    res.status(200).json({
      ok: true,
      message: 'If an account with that email exists, a password reset link has been sent.',
    });
  }
);

// POST /api/auth/reset-password — Validates single-use hashed token, updates password, revokes all sessions
authRouter.post(
  '/reset-password',
  forgotPasswordLimiter,
  async (req: Request, res: Response): Promise<void> => {
    const parsed = resetPasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      const fields: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        fields[issue.path.join('.') || 'newPassword'] = issue.message;
      }
      res.status(400).json({ error: 'VALIDATION_ERROR', fields });
      return;
    }

    const tokenHash = crypto
      .createHash('sha256')
      .update(parsed.data.token.trim())
      .digest('hex');
    const redisKey = `pwd_reset:${tokenHash}`;
    const stored = await redisStore.get(redisKey);

    if (!stored) {
      res.status(400).json({
        error: 'INVALID_OR_EXPIRED_RESET_TOKEN',
        message: 'This password reset link is invalid or has expired.',
      });
      return;
    }

    // Consume token immediately so it is strictly single-use
    await redisStore.del(redisKey);

    let userId = '';
    try {
      const parsedTokenData = JSON.parse(stored) as { userId?: string };
      userId = parsedTokenData.userId || '';
    } catch {
      userId = '';
    }

    const user = userId ? await db.getUserById(userId) : null;
    if (!user || user.suspended) {
      res.status(400).json({
        error: 'INVALID_OR_EXPIRED_RESET_TOKEN',
        message: 'This password reset link is invalid or has expired.',
      });
      return;
    }

    const newPasswordHash = await bcrypt.hash(parsed.data.newPassword, 12);
    await db.updateUser(user._id, {
      passwordHash: newPasswordHash,
      updatedAt: new Date(),
    });

    await revokeRefreshToken(user._id);
    res.clearCookie('refreshToken', CLEAR_REFRESH_COOKIE_OPTIONS);

    res.status(200).json({
      reset: true,
      sessionsRevoked: true,
      message: 'Password has been reset and all active sessions revoked.',
    });
  }
);

// GET /api/auth/sessions — Lists real active refresh token sessions stored in Redis
authRouter.get('/sessions', verifyJWT, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  if (!req.user) {
    res.status(401).json({ error: 'UNAUTHORIZED' });
    return;
  }
  const currentRefresh = extractRefreshTokenFromRequest(req) || undefined;
  const sessions = await listUserSessions(req.user.id, currentRefresh);
  res.status(200).json({ items: sessions });
});

// DELETE /api/auth/sessions/:tokenId — Revokes a specific refresh token session in Redis
authRouter.delete('/sessions/:tokenId', verifyJWT, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  if (!req.user) {
    res.status(401).json({ error: 'UNAUTHORIZED' });
    return;
  }
  const tokenId = req.params.tokenId;
  if (!tokenId) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Session tokenId is required' });
    return;
  }

  const currentRefresh = extractRefreshTokenFromRequest(req) || undefined;
  if (tokenId === 'other') {
    const sessions = await listUserSessions(req.user.id, currentRefresh);
    let revokedCount = 0;
    for (const s of sessions) {
      if (!s.isCurrent) {
        await revokeUserSessionById(req.user.id, s.tokenId);
        revokedCount += 1;
      }
    }
    res.status(200).json({ revoked: true, revokedCount });
    return;
  }

  const sessionsBefore = await listUserSessions(req.user.id, currentRefresh);
  const targetSession = sessionsBefore.find((s) => s.tokenId === tokenId);
  const removed = await revokeUserSessionById(req.user.id, tokenId);
  if (!removed) {
    res.status(404).json({ error: 'SESSION_NOT_FOUND' });
    return;
  }
  if (targetSession?.isCurrent) {
    res.clearCookie('refreshToken', CLEAR_REFRESH_COOKIE_OPTIONS);
  }
  res.status(200).json({ revoked: true, tokenId });
});

// GET /api/auth/addresses — Lists buyer's real saved shipping addresses
authRouter.get('/addresses', verifyJWT, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const user = req.user ? await db.getUserById(req.user.id) : null;
  if (!user) {
    res.status(401).json({ error: 'UNAUTHORIZED' });
    return;
  }
  res.status(200).json({ items: user.savedAddresses || [] });
});

// POST /api/auth/addresses — Adds a new saved shipping address to buyer's user document
authRouter.post('/addresses', verifyJWT, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const user = req.user ? await db.getUserById(req.user.id) : null;
  if (!user) {
    res.status(401).json({ error: 'UNAUTHORIZED' });
    return;
  }
  const parsed = addressPayloadSchema.safeParse(req.body);
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      fields[issue.path.join('.') || 'line1'] = issue.message;
    }
    res.status(400).json({ error: 'VALIDATION_ERROR', fields });
    return;
  }

  const cleanAddress = {
    _id: db.generateId(),
    fullName: sanitizeText(parsed.data.fullName),
    phone: sanitizeText(parsed.data.phone),
    line1: sanitizeText(parsed.data.line1),
    ...(parsed.data.line2 ? { line2: sanitizeText(parsed.data.line2) } : {}),
    city: sanitizeText(parsed.data.city),
    postalCode: sanitizeText(parsed.data.postalCode),
    country: sanitizeText(parsed.data.country).slice(0, 2).toUpperCase(),
  };

  const existing = Array.isArray(user.savedAddresses) ? [...user.savedAddresses] : [];
  existing.push(cleanAddress);
  await db.updateUser(user._id, { savedAddresses: existing, updatedAt: new Date() });

  res.status(201).json({ items: existing, address: cleanAddress });
});

// DELETE /api/auth/addresses/:addressId — Deletes a saved shipping address by its stable _id
authRouter.delete('/addresses/:addressId', verifyJWT, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const user = req.user ? await db.getUserById(req.user.id) : null;
  if (!user) {
    res.status(401).json({ error: 'UNAUTHORIZED' });
    return;
  }
  const addressId = req.params.addressId?.trim();
  const existing = Array.isArray(user.savedAddresses) ? [...user.savedAddresses] : [];
  const targetIdx = existing.findIndex((addr) => addr._id === addressId);
  if (!addressId || targetIdx === -1) {
    res.status(404).json({ error: 'ADDRESS_NOT_FOUND' });
    return;
  }
  existing.splice(targetIdx, 1);
  await db.updateUser(user._id, { savedAddresses: existing, updatedAt: new Date() });

  res.status(200).json({ items: existing, deletedAddressId: addressId });
});

// GET /api/auth/me
authRouter.get('/me', verifyJWT, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const user = req.user ? await db.getUserById(req.user.id) : null;
  if (!user) {
    res.status(401).json({ error: 'UNAUTHORIZED' });
    return;
  }
  res.status(200).json({
    user: {
      id: user._id,
      email: user.email,
      name: user.name,
      role: user.role,
      sellerProfile: user.sellerProfile,
      savedAddresses: user.savedAddresses || [],
      ordersCount: await getBuyerOrdersCount(user._id),
      createdAt: user.createdAt,
    },
  });
});

// PUT /api/auth/profile
authRouter.put('/profile', verifyJWT, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const user = req.user ? await db.getUserById(req.user.id) : null;
  if (!user) {
    res.status(401).json({ error: 'UNAUTHORIZED' });
    return;
  }
  const { name, storeName, description } = req.body || {};
  if (typeof name === 'string' && name.trim().length >= 2) {
    user.name = sanitizeText(name);
  }
  if (user.role === 'seller' && user.sellerProfile) {
    if (typeof storeName === 'string' && storeName.trim()) {
      user.sellerProfile.storeName = sanitizeText(storeName);
    }
    if (typeof description === 'string') {
      user.sellerProfile.description = sanitizeText(description);
    }
  }
  user.updatedAt = new Date();

  await db.updateUser(user._id, {
    name: user.name,
    sellerProfile: user.sellerProfile,
    updatedAt: user.updatedAt,
  });

  res.status(200).json({
    user: {
      id: user._id,
      email: user.email,
      name: user.name,
      role: user.role,
      sellerProfile: user.sellerProfile,
      savedAddresses: user.savedAddresses || [],
      ordersCount: await getBuyerOrdersCount(user._id),
    },
  });
});

// POST /api/auth/demo-persona — Issues real signed JWT access token + HttpOnly SameSite=None refresh cookie
authRouter.post('/demo-persona', async (req: Request, res: Response): Promise<void> => {
  const role = req.body?.role as 'buyer' | 'seller' | 'admin' | undefined;
  const emailMap: Record<'buyer' | 'seller' | 'admin', string> = {
    buyer: 'hamza@example.com',
    seller: 'seller@apextech.com',
    admin: 'admin@nexusmarket.com',
  };
  const targetEmail = emailMap[role || 'buyer'] || emailMap.buyer;
  const user = await db.getUserByEmail(targetEmail);
  if (!user) {
    res.status(404).json({ error: 'DEMO_USER_NOT_FOUND' });
    return;
  }
  if ((user.role === 'admin' || user.email === 'seller@apextech.com') && user.suspended) {
    user.suspended = false;
    await db.updateUser(user._id, { suspended: false });
  }

  const tokenPayload = {
    sub: user._id,
    role: user.role,
    email: user.email,
    name: user.name,
  };
  const accessToken = signAccessToken(tokenPayload);
  const refreshToken = await issueRefreshToken(tokenPayload, getSessionMeta(req));

  res.cookie('refreshToken', refreshToken, REFRESH_COOKIE_OPTIONS);
  res.status(200).json({
    user: {
      id: user._id,
      email: user.email,
      name: user.name,
      role: user.role,
      sellerProfile: user.sellerProfile,
    },
    accessToken,
  });
});
