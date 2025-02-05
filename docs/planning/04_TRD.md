# Multi-Vendor E-Commerce Marketplace — Technical Requirements Document (TRD)
*Companion to `01_UIUX-FRONTEND-SPEC.md`, `02_APP-FLOW.md`, `03_SYSTEM-DESIGN.md`, `05_DATABASE-SCHEMA.md`.*
*This is the document AI Studio should treat as the backend build contract — exact endpoints, request/response shapes, and non-functional targets.*

## 1. Tech Stack & Versions
| Layer | Technology | Notes |
|---|---|---|
| Frontend | React 18+ (Vite) | Generated structurally by Stitch, wired to this API by AI Studio |
| State mgmt | Zustand | Simpler than Redux for this scope |
| HTTP client | axios, with a refresh-token interceptor (see `02_APP-FLOW.md` §2) | |
| Backend | Node.js 20 LTS + Express 4 | |
| Database | MongoDB (Atlas) via Mongoose 7+ | |
| Cache/session | Redis (Redis Cloud) via ioredis | |
| Auth | jsonwebtoken, argon2 (preferred) or bcrypt (cost ≥12) | |
| Validation | zod or joi | one library, used consistently |
| Security middleware | helmet, express-mongo-sanitize, rate-limiter-flexible (Redis store) | |
| Payments | JazzCash/Easypaisa SDK/API + Stripe (test mode) fallback | |
| Testing | Jest + Supertest | |
| CI/CD | GitHub Actions | |

## 2. Non-Functional Requirements
| Category | Requirement |
|---|---|
| Performance | Checkout completes end-to-end in <2s under normal load |
| Concurrency safety | 0 overselling incidents across 10 simultaneous checkout requests on 1 stock unit |
| Security | 0 critical/high findings on OWASP ZAP baseline scan before demo; 0 unresolved high/critical `npm audit` findings |
| Data integrity | Monetary values stored as integers in smallest currency unit; never floats |
| Availability of auth | Passwords hashed with argon2 (preferred) or bcrypt cost ≥12; never logged, never returned in any API response |
| Transport | HTTPS/TLS on all traffic; no plaintext secrets in repo, logs, or client bundle |
| Auditability | All order/payment status changes and admin actions written to an audit log |

## 3. Environment Variables (`server/.env.example`)
```
MONGO_URI=
REDIS_URL=
JWT_ACCESS_SECRET=
JWT_REFRESH_SECRET=
JWT_ACCESS_EXPIRY=15m
JWT_REFRESH_EXPIRY=7d
STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=
JAZZCASH_MERCHANT_ID=
JAZZCASH_PASSWORD=
JAZZCASH_INTEGRITY_SALT=
CORS_ALLOWED_ORIGINS=https://your-frontend-domain.com
NODE_ENV=production
LOW_STOCK_THRESHOLD=5
```
Never commit real values. `.env` must be in `.gitignore`.

## 4. API Contract

Base URL: `/api`. All request/response bodies are JSON. All authenticated routes require `Authorization: Bearer <accessToken>`.

### 4.1 Auth
**POST `/auth/register`**
```json
// Request
{ "name": "string", "email": "string", "password": "string (min 8)", "role": "buyer | seller" }
// 201 Response
{ "id": "string", "name": "string", "email": "string", "role": "buyer" }
// 409 Response
{ "error": "EMAIL_ALREADY_REGISTERED" }
```

**POST `/auth/login`**
```json
// Request
{ "email": "string", "password": "string" }
// 200 Response
{ "accessToken": "jwt", "refreshToken": "jwt", "user": { "id": "string", "name": "string", "role": "buyer" } }
// 401 Response
{ "error": "INVALID_CREDENTIALS" }
// 429 Response
{ "error": "TOO_MANY_ATTEMPTS", "retryAfterSeconds": 900 }
```

**POST `/auth/refresh`**
```json
// Request
{ "refreshToken": "jwt" }
// 200 Response
{ "accessToken": "jwt", "refreshToken": "jwt" }
// 401 Response
{ "error": "INVALID_OR_EXPIRED_REFRESH_TOKEN" }
```

**POST `/auth/logout`**
```json
// Request
{ "refreshToken": "jwt" }
// 204 No Content
```

### 4.2 Catalog (Public Read)
**GET `/products?category=&minPrice=&maxPrice=&minRating=&sellerId=&search=&sort=&page=&limit=`**
```json
// 200 Response
{
  "items": [ { "id": "string", "title": "string", "price": 150000, "rating": 4.5, "images": ["url"], "sellerId": "string", "stock": 12 } ],
  "page": 1, "totalPages": 5, "totalItems": 98
}
```

**GET `/products/:id`**
```json
// 200 Response
{
  "id": "string", "title": "string", "description": "string", "price": 150000,
  "stock": 12, "category": "string", "images": ["url"],
  "variants": [ { "name": "Size", "value": "M", "priceModifier": 0, "stock": 4 } ],
  "sellerId": "string", "sellerName": "string", "rating": 4.5, "reviewCount": 23,
  "reviewEligible": false
}
// 404 Response
{ "error": "PRODUCT_NOT_FOUND" }
```

### 4.3 Seller — Product CRUD (role: seller)
**POST `/seller/products`**
```json
// Request
{ "title": "string", "description": "string", "category": "string", "price": 150000, "stock": 20,
  "variants": [ { "name": "Size", "value": "M", "priceModifier": 0, "stock": 10 } ], "images": ["url"] }
// 201 Response: created product object
// 400 Response: { "error": "VALIDATION_ERROR", "fields": { "price": "must be >= 0" } }
```

**PUT `/seller/products/:id`** — same body shape, partial updates allowed.
```json
// 200: updated product
// 403: { "error": "NOT_YOUR_PRODUCT" }
```

**DELETE `/seller/products/:id`**
```json
// 204 No Content
// 403: { "error": "NOT_YOUR_PRODUCT" }
```

**GET `/seller/products`** — lists only the authenticated seller's own products; supports `?stock_lt=` for low-stock queries.

### 4.4 Cart & Checkout
**GET `/cart`** → current server-persisted cart, grouped by sellerId, with live price/stock snapshot.

**POST `/cart/items`**
```json
{ "productId": "string", "variant": { "name": "Size", "value": "M" }, "quantity": 2 }
```

**POST `/cart/checkout`** (role: buyer)
```json
// Request
{ "shippingAddress": { "line1": "string", "city": "string", "postalCode": "string", "country": "string" },
  "paymentMethod": "jazzcash | easypaisa | stripe" }
// 200 Response
{ "orderId": "string", "paymentSessionUrl": "string", "subOrders": [ { "id": "string", "sellerId": "string", "status": "placed" } ] }
// 409 Response (stock/price conflict)
{ "error": "CHECKOUT_CONFLICT", "items": [ { "productId": "string", "reason": "OUT_OF_STOCK | PRICE_CHANGED" } ] }
```

### 4.5 Orders
**GET `/orders`** (role: buyer) → buyer's own orders, paginated.

**GET `/orders/:id`** (role: owner) → full order with all sub-orders and their statuses.
```json
{ "id": "string", "buyerId": "string", "totalAmount": 450000, "createdAt": "ISO8601",
  "subOrders": [ { "id": "string", "sellerId": "string", "sellerName": "string", "status": "shipped",
    "items": [ { "productId": "string", "title": "string", "quantity": 1, "price": 150000 } ] } ] }
// 403: { "error": "NOT_YOUR_ORDER" }
```

**PATCH `/seller/orders/:id/status`** (role: seller, owner of sub-order)
```json
// Request
{ "nextStatus": "confirmed | packed | shipped | delivered | cancelled | returned" }
// 200: updated sub-order
// 403: { "error": "NOT_YOUR_SUBORDER" }
// 400: { "error": "INVALID_TRANSITION", "from": "placed", "to": "delivered" }
```

### 4.6 Reviews
**POST `/reviews`** (role: buyer)
```json
// Request
{ "productId": "string", "rating": 5, "text": "string" }
// 201: { "id": "string", "flagged": false }
// 400: { "error": "NOT_ELIGIBLE_TO_REVIEW" }
```

### 4.7 Payments
**POST `/payments/webhook`** (no JWT — signature-verified)
```json
// Request body shape is provider-specific; always includes a signature header the server verifies
// 200 on accepted & processed
// 400 on signature verification failure (event is logged, not trusted)
```

### 4.8 Admin (role: admin)
**GET `/admin/flagged-reviews`**
```json
{ "items": [ { "id": "string", "productId": "string", "productTitle": "string", "reviewerId": "string",
  "rating": 1, "text": "string", "flagReason": "DUPLICATE_TEXT | NEW_ACCOUNT_5STAR | TOO_FAST_AFTER_DELIVERY",
  "createdAt": "ISO8601" } ] }
```

**PATCH `/admin/reviews/:id/approve`** → 200, `flagged: false`.
**DELETE `/admin/reviews/:id`** → 204.
**PATCH `/admin/sellers/:id/suspend`** → 200, `{ "sellerId": "string", "suspended": true }`.
**GET `/admin/metrics`** → `{ "totalOrders": 1200, "totalRevenue": 45000000, "flaggedReviewCount": 7, "activeSellerCount": 34 }`.

## 5. Standard Error Shape
Every error response follows: `{ "error": "MACHINE_READABLE_CODE", "message"?: "human readable (non-sensitive) string", "fields"?: {...} }`. Stack traces are never included in production responses (see System Design §8).

## 6. Rate-Limited Routes
| Route | Limit |
|---|---|
| `POST /auth/login` | 5 attempts / 15 min per IP+email |
| `POST /auth/register` | 10 / hour per IP |
| `POST /cart/checkout` | 10 / hour per user |
| `POST /reviews` | 20 / hour per user |

## 7. Coding Standards
- ESLint + Prettier enforced in CI for both `client` and `server`; CI fails on lint errors.
- One validation library (zod or joi) used for every route — no mixing.
- No controller touches Mongoose models directly for another domain's data — go through that domain's service.
- No ad-hoc role checks — always `requireRole()`.
- No ad-hoc ownership checks — always the `{_id, sellerId/buyerId: req.user.id}` filter pattern from System Design §5.

## 8. Testing Requirements (minimum bar for "done")
| Type | Must cover |
|---|---|
| Unit | Order state machine transitions, fraud heuristics (all 3 rules), price recomputation logic |
| Integration | Full checkout flow; 10-concurrent-request stock-safety test; Seller A → Seller B 403 ownership tests; review-eligibility rejection |
| Security | OWASP ZAP baseline scan; `npm audit --production`; manual IDOR probe |

## 9. Out of Scope for v1 (do not build)
Native mobile apps, real-time buyer-seller chat, multi-currency/multi-language, full logistics/courier API integration.
