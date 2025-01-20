import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { Request, Response, NextFunction } from 'express';
import { db } from '../config/db.ts';
import { redisStore } from '../config/redis.ts';

// Load from process.env or generate ephemeral 384-bit cryptographic secrets at startup in dev
const ACCESS_SECRET =
  process.env.JWT_ACCESS_SECRET?.trim() ||
  crypto.randomBytes(48).toString('hex');
const REFRESH_SECRET =
  process.env.JWT_REFRESH_SECRET?.trim() ||
  crypto.randomBytes(48).toString('hex');

const ACCESS_EXPIRES_IN = (process.env.JWT_ACCESS_EXPIRES_IN?.trim() || '15m') as jwt.SignOptions['expiresIn'];
const REFRESH_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days

export interface AuthTokenPayload {
  sub: string;
  role: 'buyer' | 'seller' | 'admin';
  email: string;
  name: string;
  jti?: string;
}

export interface AuthenticatedRequest extends Request {
  user?: {
    id: string;
    role: 'buyer' | 'seller' | 'admin';
    email: string;
    name: string;
  };
}

export function signAccessToken(payload: Omit<AuthTokenPayload, 'jti'>): string {
  return jwt.sign(payload, ACCESS_SECRET, {
    expiresIn: ACCESS_EXPIRES_IN,
  });
}

export interface RefreshSessionMetadata {
  userAgent?: string;
  ip?: string;
}

export interface StoredRefreshSession {
  userId: string;
  tokenId: string;
  issuedAt: string;
  userAgent: string;
  ip?: string;
}

export async function issueRefreshToken(
  payload: Omit<AuthTokenPayload, 'jti'>,
  meta?: RefreshSessionMetadata
): Promise<string> {
  const tokenId = crypto.randomUUID();
  const token = jwt.sign({ ...payload, jti: tokenId }, REFRESH_SECRET, {
    expiresIn: '7d',
  });
  const sessionRecord: StoredRefreshSession = {
    userId: payload.sub,
    tokenId,
    issuedAt: new Date().toISOString(),
    userAgent: meta?.userAgent?.trim() || 'Web Browser Session',
    ip: meta?.ip?.trim() || '127.0.0.1',
  };
  await redisStore.set(
    `refresh:${payload.sub}:${tokenId}`,
    JSON.stringify(sessionRecord),
    REFRESH_TTL_SECONDS
  );
  return token;
}

export async function rotateRefreshToken(
  oldRefreshToken: string,
  meta?: RefreshSessionMetadata
): Promise<{ accessToken: string; refreshToken: string } | null> {
  try {
    const decoded = jwt.verify(oldRefreshToken, REFRESH_SECRET) as AuthTokenPayload;
    if (!decoded.sub || !decoded.jti) return null;

    const redisKey = `refresh:${decoded.sub}:${decoded.jti}`;
    const stored = await redisStore.get(redisKey);
    if (!stored) {
      // Token replay or revoked token: invalidate all refresh tokens for this user
      await redisStore.delByPrefix(`refresh:${decoded.sub}:`);
      return null;
    }

    let previousMeta: Partial<StoredRefreshSession> = {};
    try {
      previousMeta = JSON.parse(stored) as Partial<StoredRefreshSession>;
    } catch {
      previousMeta = {};
    }

    // Consume single-use refresh token
    await redisStore.del(redisKey);

    const user = await db.getUserById(decoded.sub);
    if (!user || user.suspended) {
      return null;
    }

    const tokenPayload = {
      sub: user._id,
      role: user.role,
      email: user.email,
      name: user.name,
    };

    const accessToken = signAccessToken(tokenPayload);
    const refreshToken = await issueRefreshToken(tokenPayload, {
      userAgent: meta?.userAgent || previousMeta.userAgent,
      ip: meta?.ip || previousMeta.ip,
    });
    return { accessToken, refreshToken };
  } catch {
    return null;
  }
}

export async function revokeRefreshToken(
  userId: string,
  refreshToken?: string
): Promise<void> {
  if (refreshToken) {
    try {
      const decoded = jwt.verify(refreshToken, REFRESH_SECRET) as AuthTokenPayload;
      if (decoded.jti) {
        await redisStore.del(`refresh:${userId}:${decoded.jti}`);
        return;
      }
    } catch {
      // Fall through to prefix purge
    }
  }
  await redisStore.delByPrefix(`refresh:${userId}:`);
}

export function extractRefreshTokenId(refreshToken?: string): string | null {
  if (!refreshToken) return null;
  try {
    const decoded = jwt.verify(refreshToken, REFRESH_SECRET) as AuthTokenPayload;
    return decoded.jti || null;
  } catch {
    return null;
  }
}

export async function listUserSessions(
  userId: string,
  currentRefreshToken?: string
): Promise<Array<StoredRefreshSession & { isCurrent: boolean }>> {
  const currentTokenId = extractRefreshTokenId(currentRefreshToken);
  const prefix = `refresh:${userId}:`;
  const entries = await redisStore.entriesByPrefix(prefix);
  const sessions: Array<StoredRefreshSession & { isCurrent: boolean }> = [];

  for (const entry of entries) {
    const tokenIdFromKey = entry.key.slice(prefix.length);
    try {
      const parsed = JSON.parse(entry.value) as Partial<StoredRefreshSession>;
      const tokenId = parsed.tokenId || tokenIdFromKey;
      const issuedAt =
        typeof parsed.issuedAt === 'number'
          ? new Date(parsed.issuedAt).toISOString()
          : parsed.issuedAt || new Date().toISOString();
      sessions.push({
        userId,
        tokenId,
        issuedAt,
        userAgent: parsed.userAgent || 'Web Browser Session',
        ip: parsed.ip || '127.0.0.1',
        isCurrent: Boolean(currentTokenId && tokenId === currentTokenId),
      });
    } catch {
      sessions.push({
        userId,
        tokenId: tokenIdFromKey,
        issuedAt: new Date().toISOString(),
        userAgent: 'Web Browser Session',
        ip: '127.0.0.1',
        isCurrent: Boolean(currentTokenId && tokenIdFromKey === currentTokenId),
      });
    }
  }

  return sessions.sort((a, b) => {
    if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1;
    return new Date(b.issuedAt).getTime() - new Date(a.issuedAt).getTime();
  });
}

export async function revokeUserSessionById(
  userId: string,
  tokenId: string
): Promise<boolean> {
  const key = `refresh:${userId}:${tokenId}`;
  const existing = await redisStore.get(key);
  if (!existing) return false;
  await redisStore.del(key);
  return true;
}

export async function verifyJWT(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'UNAUTHORIZED', message: 'Missing or invalid Bearer token' });
    return;
  }

  const token = authHeader.slice(7).trim();
  try {
    const decoded = jwt.verify(token, ACCESS_SECRET) as AuthTokenPayload;
    const user = await db.getUserById(decoded.sub);
    if (!user) {
      res.status(401).json({ error: 'UNAUTHORIZED', message: 'Account not found' });
      return;
    }
    if (user.suspended) {
      res.status(403).json({ error: 'ACCOUNT_SUSPENDED', message: 'This account has been suspended' });
      return;
    }
    req.user = {
      id: user._id,
      role: user.role,
      email: user.email,
      name: user.name,
    };
    next();
  } catch {
    res.status(401).json({ error: 'TOKEN_EXPIRED_OR_INVALID' });
  }
}

export async function optionalJWT(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    try {
      const decoded = jwt.verify(token, ACCESS_SECRET) as AuthTokenPayload;
      const user = await db.getUserById(decoded.sub);
      if (user && !user.suspended) {
        req.user = {
          id: user._id,
          role: user.role,
          email: user.email,
          name: user.name,
        };
      }
    } catch {
      // Ignore expired token on optional public route
    }
  }
  next();
}
