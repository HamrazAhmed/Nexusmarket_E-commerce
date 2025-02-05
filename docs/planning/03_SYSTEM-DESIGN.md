# Multi-Vendor E-Commerce Marketplace — System Design Document
*Companion to `01_UIUX-FRONTEND-SPEC.md`, `02_APP-FLOW.md`, `04_TRD.md`, `05_DATABASE-SCHEMA.md`.*

## 1. Architectural Goals
- Correctness under concurrency for the checkout path (no overselling).
- Strict tenant isolation between sellers (no IDOR across seller data).
- Defense-in-depth security posture appropriate for a system holding PII and payment data.
- A codebase a single developer can build and reason about in distinct phases, while still reflecting real service boundaries.

## 2. High-Level Component Architecture

```mermaid
flowchart TD
    subgraph Client
        A[React SPA - Buyer/Seller/Admin views]
    end

    A -->|HTTPS/TLS| EDGE[Edge: Helmet security headers + CORS allow-list + Redis-backed rate limiter]
    EDGE --> GW[Express API Gateway / Router layer]

    GW --> AUTH[Auth Service]
    GW --> CAT[Catalog Service]
    GW --> ORD[Order Service]
    GW --> REV[Review Service]
    GW --> PAY[Payment Service]
    GW --> ADM[Admin Service]

    AUTH --> REDIS[(Redis: refresh tokens, rate-limit counters)]
    CAT --> MDB1[(MongoDB: products)]
    ORD --> MDB2[(MongoDB: orders, sub-orders)]
    REV --> MDB3[(MongoDB: reviews)]
    ADM --> MDB2
    ADM --> MDB3

    PAY --> GATEWAY[JazzCash / Easypaisa / Stripe]
    GATEWAY -->|Signed webhook| PAY
    PAY --> MDB2

    GW --> AUDIT[Audit Logger]
    AUDIT --> MDB2
```

**Why "services" inside one Express app, not microservices**: at this scale, a modular monolith (separate service/controller modules per domain, one deployable) gives the architectural clarity of service boundaries without the operational overhead of distributed systems — the right trade-off for a v1 build. Each "service" box above is a folder of cohesive modules (`services/orderService.js`, `services/paymentService.js`, etc.), not a separate process.

## 3. Request Lifecycle (every authenticated write request)
1. **TLS termination** at the hosting platform.
2. **Helmet** sets security headers on the response.
3. **CORS** middleware rejects any origin not on the allow-list before touching business logic.
4. **express-mongo-sanitize** strips any `$`/`.`-prefixed keys from `req.body`/`req.query`/`req.params`.
5. **Rate limiter** (Redis-backed) checks the IP/account bucket for sensitive routes (`/auth/*`, `/checkout`, `/reviews`).
6. **authMiddleware** verifies the JWT access token, attaches `req.user = {id, role}`.
7. **rbacMiddleware** (`requireRole(...)`) checks `req.user.role` against the route's allowed roles.
8. **Validation layer** (zod/joi schema) rejects malformed bodies before they reach a controller.
9. **Controller** calls into the relevant service; the service is the only layer allowed to touch Mongoose models directly for that domain, and every mutation re-checks resource ownership server-side (`resource.sellerId === req.user.id`) regardless of what the client claims.
10. **Audit logger** records security-relevant actions (login failures, status transitions, admin actions, payment status changes) — never full card data or passwords.

## 4. Critical Path: Checkout Under Concurrency
The PRD's success metric is zero overselling across 10 simultaneous requests against 1 stock unit. Design to satisfy this:

```mermaid
flowchart TD
    A[10 concurrent POST /cart/checkout for same product, stock=1] --> B[Each request opens a MongoDB session/transaction]
    B --> C["findOneAndUpdate({_id, stock: {$gte: qty}}, {$inc: {stock: -qty}})"]
    C --> D{Matched document?}
    D -- Yes, exactly one winner --> E[Proceed: create Order + SubOrder for the winner]
    D -- No, for the other 9 --> F[409 Conflict: out of stock, no order created, no stock touched]
```
This single atomic `findOneAndUpdate` with a quantity guard is the mechanism — not an application-level lock, not a read-then-write pattern (which is the classic race condition this system must avoid). If multiple items from different sellers are in one checkout, each item's stock decrement is its own atomic operation inside the same MongoDB transaction, and the whole transaction aborts (restoring any already-decremented items) if any single item fails its guard.

## 5. Tenant Isolation Model (Seller ↔ Seller)
Every Product, SubOrder, and seller-scoped query includes `sellerId` as a mandatory filter, enforced in the **service layer**, not trusted from the route/query string:
```js
// Pattern used everywhere a seller touches their own data
Product.findOneAndUpdate({ _id: productId, sellerId: req.user.id }, update)
```
If the document doesn't match (because it belongs to another seller), the query returns null → controller returns 403, never a Mongoose-level "not found" that could be confused with "doesn't exist." This single pattern is the entire IDOR mitigation for seller data and must be used identically across products, sub-orders, and any future seller-scoped resource.

## 6. Payment Integration Design
- **Abstraction layer**: `paymentService.js` exposes `createPaymentSession(order)` and `verifyWebhookSignature(payload, signature)` behind a single interface, with a provider-specific adapter underneath (JazzCash/Easypaisa primary, Stripe test-mode fallback). This lets the rest of the app stay provider-agnostic.
- **Webhook trust boundary**: the webhook endpoint is public (no JWT), but every payload is rejected unless its signature verifies against the provider's shared secret/public key. No order status is ever changed from an unverified webhook call.
- **Idempotency**: webhook handling must be idempotent — a retried webhook for an already-confirmed order is a no-op, not a double-fulfillment.

## 7. Caching & Session Strategy (Redis)
| Key pattern | Purpose | TTL |
|---|---|---|
| `refresh:{userId}:{tokenId}` | Valid refresh tokens, rotated on use | 7 days |
| `ratelimit:login:{ip}:{email}` | Login attempt counter | 15 min sliding |
| `ratelimit:checkout:{userId}` | Checkout abuse guard | configurable |
| `ratelimit:reviews:{userId}` | Review-spam guard | configurable |
| `cart:{userId}` (optional) | Server-persisted cart if not stored in MongoDB | session-length |

Redis is a cache/ephemeral store, not system of record — orders, products, and reviews always live in MongoDB.

## 8. Security Architecture (expands PRD §9)
- **AuthN**: short-lived access JWT (15 min) + rotating refresh JWT (7 days) stored server-side in Redis for revocability; access tokens are never persisted anywhere revocable, which is why they're kept short-lived.
- **AuthZ**: single `requireRole()` middleware + the ownership-filter pattern in §5 — no ad-hoc checks anywhere else in the codebase.
- **Input integrity**: all request bodies validated against explicit schemas (zod/joi); Mongoose schema-level validation as a second layer; `express-mongo-sanitize` as a third layer against operator injection.
- **Output integrity**: all user-generated text (product descriptions, reviews) sanitized server-side on write and escaped again on render — two layers because either one failing shouldn't be catastrophic.
- **Transport/secrets**: TLS everywhere, secrets only via environment variables/platform secret manager, never committed.
- **Dependency hygiene**: `npm audit`/Snyk gate in CI, blocking on high/critical.
- **Logging**: structured audit log for auth failures, status transitions, admin actions, payment events — explicitly excludes passwords and full card/payment-instrument data.

## 9. Deployment Topology

```mermaid
flowchart LR
    DEV[Developer] -->|git push| GH[GitHub]
    GH --> CI[GitHub Actions CI/CD]
    CI -->|client build| VERCEL[Vercel/Render static hosting]
    CI -->|server build| RENDER[Render/Railway Node service]
    RENDER --> ATLAS[(MongoDB Atlas)]
    RENDER --> REDISCLOUD[(Redis Cloud)]
    RENDER --> GATEWAY[Payment Gateway APIs]
    VERCEL -->|HTTPS| USERS[End users]
    USERS -->|HTTPS API calls| RENDER
```

## 10. Scaling Notes (beyond v1, noted for completeness)
- MongoDB indexes on `category`, `price`, `sellerId` (catalog) and `buyerId`, `sellerId`, `status` (orders) are required at v1 scale already — see `05_DATABASE-SCHEMA.md`.
- Stateless Express instances behind a load balancer would allow horizontal scaling later; Redis already externalizes session/rate-limit state so this requires no redesign, only infra changes.
- Read-heavy catalog browsing could later move to a read replica or a search-specific index (e.g., Atlas Search) — out of scope for v1 but the service-layer separation in §2 makes this a localized change.
