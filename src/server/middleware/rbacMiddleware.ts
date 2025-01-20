import type { Response, NextFunction } from 'express';
import type { AuthenticatedRequest } from './authMiddleware.ts';

/**
 * Role-Based Access Control Middleware (03_SYSTEM-DESIGN.md §6.2)
 * Must be placed after verifyJWT on every protected route.
 */
export function requireRole(...allowedRoles: ('buyer' | 'seller' | 'admin')[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'UNAUTHORIZED' });
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      res.status(403).json({
        error: 'FORBIDDEN',
        message: `Required role: ${allowedRoles.join(' or ')}`,
      });
      return;
    }
    next();
  };
}
