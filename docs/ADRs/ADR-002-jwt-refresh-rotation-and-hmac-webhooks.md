# ADR-002: In-Memory Access Tokens, Per-Session Redis Refresh Rotation, and HMAC-Verified Payment Webhooks

- **Status**: Accepted
- **Date**: 2026-11-27
- **Context**: Storing JWT access or refresh tokens in `localStorage` or `sessionStorage` exposes user sessions to XSS token exfiltration. Furthermore, when the frontend SPA and backend API are deployed on separate origins (e.g., Vercel + Render), cookies must work cross-origin while supporting granular multi-device session revocation and password-change invalidation. Similarly, payment state transitions must be protected against forged client callbacks and tampered amounts.

## Decision

1. **In-Memory Access Tokens + Cross-Origin `httpOnly` Refresh Cookies**:
   - Short-lived JWT access tokens (`15m`) are stored exclusively in React memory (`src/store/useAppStore.ts`) and attached via an Axios request interceptor (`Authorization: Bearer <token>`). They are never written to `localStorage` or `sessionStorage`.
   - Long-lived refresh tokens (`7d`) contain a unique `tokenId` (`UUIDv4`) in their JWT payload and are stored in an `httpOnly: true`, `secure: true`, `sameSite: 'none'`, `path: '/api/auth'` cookie (`refreshToken`).
   - CORS is configured with `credentials: true` and an explicit origin allow-list (`CORS_ALLOWED_ORIGINS`), never `*`.

2. **Redis Per-Session Key Namespace (`refresh:{userId}:{tokenId}`)**:
   - Each active session is stored under `refresh:{userId}:{tokenId}` in Redis with JSON metadata (`tokenId`, `token`, `userAgent`, `ip`, `createdAt`).
   - On `POST /api/auth/refresh`, the server verifies that `refresh:{userId}:{tokenId}` exists and matches the presented cookie, deletes the consumed key, issues a new `tokenId` and cookie, and writes the new key (single-use refresh token rotation).
   - Users can inspect and revoke individual sessions via `GET /api/auth/sessions` and `DELETE /api/auth/sessions/:tokenId` (scoped strictly to `refresh:${req.user.id}:${tokenId}`), and `PATCH /api/auth/password` revokes all `refresh:${req.user.id}:*` keys upon password update.

3. **Constant-Time HMAC-SHA256 Payment Verification & Amount Enforcement**:
   - Neither `POST /api/payments/webhook` nor `POST /api/payments/confirm-test-session` marks an order paid without verifying the HMAC-SHA256 signature (`x-webhook-signature`) over the raw JSON payload using `crypto.timingSafeEqual`.
   - Both endpoints verify that the signed payload's `amountCents` equals the authoritative `order.totalAmount` stored at checkout, rejecting tampered amounts with `400 PAYMENT_AMOUNT_MISMATCH`.

## Consequences

- **Positive**: Eliminates XSS token theft from browser storage; supports multi-device session visibility and instant single-session or all-session revocation; prevents forged payment confirmations and amount tampering.
- **Negative**: In-memory access tokens require one silent `POST /api/auth/refresh` round-trip on full page reload (`useAppStore.initAuth` initialization).
