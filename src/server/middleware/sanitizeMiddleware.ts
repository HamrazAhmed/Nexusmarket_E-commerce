import type { Request, Response, NextFunction } from 'express';
import { sanitizeMongoPayload } from '../utils/sanitizer.ts';

/**
 * NoSQL Injection Sanitizer Middleware (03_SYSTEM-DESIGN.md §6.3)
 * Recursively strips keys starting with `$` or containing `.` from req.body, req.query, and req.params.
 */
export function mongoSanitizeMiddleware(
  req: Request,
  _res: Response,
  next: NextFunction
): void {
  if (req.body && typeof req.body === 'object') {
    req.body = sanitizeMongoPayload(req.body);
  }
  if (req.params && typeof req.params === 'object') {
    const cleanParams = sanitizeMongoPayload(req.params);
    for (const key of Object.keys(req.params)) {
      delete req.params[key];
    }
    Object.assign(req.params, cleanParams);
  }
  if (req.query && typeof req.query === 'object') {
    const cleanQuery = sanitizeMongoPayload(req.query);
    for (const key of Object.keys(req.query)) {
      delete req.query[key];
    }
    Object.assign(req.query, cleanQuery);
  }
  next();
}
