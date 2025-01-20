import type { Response, NextFunction } from 'express';
import type { AuthenticatedRequest } from './authMiddleware.ts';
import { redisStore } from '../config/redis.ts';

/**
 * Redis-Backed Sliding Window Rate Limiter (04_TRD.md §5)
 *
 * Route policies:
 * - POST /api/auth/login    -> 10 req / 15 min per IP
 * - POST /api/auth/register -> 5 req / 60 min per IP
 * - POST /api/cart/checkout -> 15 req / 1 min per userId
 * - POST /api/reviews       -> 10 req / 60 min per userId
 * - All other /api/*        -> 120 req / 1 min per IP
 */
export function createRateLimiter(options: {
  routeName: string;
  limit: number;
  windowSeconds: number;
  keyBy: 'ip' | 'user';
}) {
  return async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const identifier =
        options.keyBy === 'user' && req.user?.id
          ? req.user.id
          : req.ip || req.socket.remoteAddress || 'anon';
      const key = `rl:${options.routeName}:${identifier}`;
      const { count, ttlSeconds } = await redisStore.incrWithWindow(
        key,
        options.windowSeconds
      );

      res.setHeader('X-RateLimit-Limit', String(options.limit));
      res.setHeader(
        'X-RateLimit-Remaining',
        String(Math.max(0, options.limit - count))
      );

      if (count > options.limit) {
        res.status(429).json({
          error: 'TOO_MANY_ATTEMPTS',
          retryAfterSeconds: ttlSeconds,
        });
        return;
      }
      next();
    } catch {
      next();
    }
  };
}
