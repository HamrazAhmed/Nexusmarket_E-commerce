# NexusMarket — Detailed Architecture & Security Notes

This document preserves the detailed backend architecture, security mechanisms, and specification links for NexusMarket.

## Core Engineering & Security Details

- **Role-Based Access Control (RBAC) & Seller Governance**: Buyer, Seller, and Admin roles enforced via JWT middleware (`verifyJWT`, `requireRole`). Newly registered sellers start active (`suspended: false`) and can list products immediately; Admin governance operates via suspend/reinstate (`PATCH /api/admin/sellers/:id/suspend`), which immediately rejects in-flight JWTs (`403 ACCOUNT_SUSPENDED`), purges Redis refresh sessions, and hides the seller's products (`active: false`).
- **Session & Refresh Token Security**: Short-lived access tokens (`15m`) kept strictly in memory (`src/store/useAppStore.ts`) paired with `httpOnly`, `secure: true`, `sameSite: 'none'`, `path: '/api/auth'` refresh token cookies (`7d`) backed by Redis per-token session tracking (`refresh:<userId>:<tokenId>`) and full token revocation on password change or manual session sign-out.
- **Multi-Seller Checkout & Atomic Inventory**: Single buyer checkout (`POST /api/cart/checkout`) atomically decrements stock using a conditional guard (`stock >= qty`), creates a parent `Order` (`paymentStatus: 'pending'`) and seller-scoped `SubOrder` records (`status: 'placed'`), and rolls back all stock on failure (`409 OUT_OF_STOCK`) or webhook rejection.
- **Provider-Agnostic Payment Abstraction & HMAC-SHA256 Webhooks**: `paymentService.ts` decouples checkout from payment gateways (`stripe`, `jazzcash`, `easypaisa`), verifies `x-webhook-signature` via constant-time `crypto.timingSafeEqual`, validates `amountCents === order.totalAmount`, and advances `Order.paymentStatus` to `'paid'` and `SubOrder.status` to `'confirmed'`.
- **Strict Sub-Order State Machine**: Server-enforced transitions (`placed -> confirmed -> packed -> shipped -> delivered`, `placed|confirmed -> cancelled`, `shipped|delivered -> returned`) with automatic stock restoration on cancellation or return and terminal-state idempotency.
- **Verified Buyer Reviews & Fraud Heuristics**: Buyers can review only products from delivered sub-orders (1 review per product per user); review submissions are evaluated by 3 automated fraud heuristics (`account_age_lt_24h_5star`, `duplicate_comment_text`, `review_submitted_lt_60s_after_delivery`), and admins can approve (`unflag`) or remove (`delete`) flagged reviews with instant `avgRating` and `reviewCount` recalculation.

## Additional Docs

- [ADR-001: Atomic Stock & Sub-Order Splitting](ADRs/ADR-001-atomic-stock-and-suborder-splitting.md)
- [ADR-002: JWT Refresh Rotation & HMAC Webhooks](ADRs/ADR-002-jwt-refresh-rotation-and-hmac-webhooks.md)
- [System Design](planning/03_SYSTEM-DESIGN.md)
- [Technical Requirements (TRD)](planning/04_TRD.md)
- [Database Schema](planning/05_DATABASE-SCHEMA.md)
