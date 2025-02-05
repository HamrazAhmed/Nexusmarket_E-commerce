import cors, { type CorsOptions } from 'cors';

/**
 * Explicit CORS Origin Allow-List Configuration (03_SYSTEM-DESIGN.md §6.3 & 04_TRD.md §3)
 *
 * SECURITY INVARIANT:
 * - Credentials (`credentials: true`) are required for cross-origin `SameSite=None; Secure; HttpOnly`
 *   refresh token cookies between a separately hosted SPA (Vercel/Render) and API (Render/Railway).
 * - Wildcard origin (`*`) is strictly forbidden with `credentials: true`.
 * - Every cross-origin request is validated against `CORS_ALLOWED_ORIGINS`.
 */
export function getAllowedOrigins(envOverride?: string): string[] {
  const raw =
    envOverride ??
    process.env.CORS_ALLOWED_ORIGINS ??
    'http://localhost:3000,http://localhost:5173,http://127.0.0.1:3000,http://127.0.0.1:5173';

  const list = raw
    .split(',')
    .map((o) => o.trim())
    .filter((o) => o.length > 0 && o !== '*');

  if (process.env.APP_URL) {
    const appUrl = process.env.APP_URL.trim().replace(/\/$/, '');
    if (appUrl && !list.includes(appUrl)) {
      list.push(appUrl);
    }
  }

  return list;
}

export function buildCorsOptions(envOverride?: string): CorsOptions {
  const allowedOrigins = getAllowedOrigins(envOverride);

  return {
    origin: (requestOrigin, callback) => {
      // Allow same-origin / server-to-server requests with no Origin header
      if (!requestOrigin) {
        callback(null, true);
        return;
      }

      if (allowedOrigins.includes(requestOrigin)) {
        // Echo the exact matched origin (never '*')
        callback(null, requestOrigin);
        return;
      }

      // Disallow unlisted cross-origin domains
      callback(null, false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'stripe-signature', 'x-webhook-signature'],
  };
}

export function createCorsMiddleware(envOverride?: string) {
  return cors(buildCorsOptions(envOverride));
}
