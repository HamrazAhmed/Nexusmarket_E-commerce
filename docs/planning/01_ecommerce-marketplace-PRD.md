# Multi-Vendor E-Commerce Marketplace — Product Requirements & Engineering Document

## Document Control

| Field | Value |
|---|---|
| Version | 2.0 (Final) |
| Status | Approved for Development |
| Stack | MongoDB, Express, React, Node.js (MERN) + Redis + Payment Gateway |
| Prepared by | Engineering (Requirements + Architecture) |

| Version | Date | Change |
|---|---|---|
| 1.0 | Sep 2026 | Initial PRD draft |
| 2.0 | Sep 2026 | Added security architecture, WBS, risk register, testing strategy, CI/CD, directory structure |

---

## 1. Executive Summary

A multi-vendor online marketplace (Daraz/Amazon-style) where independent sellers list and manage products, buyers browse and purchase across multiple sellers in a single cart, and platform admins oversee the whole ecosystem. The core engineering challenge is correctly modeling multi-seller orders, inventory consistency under concurrency, trustworthy reviews, and a security posture that assumes the platform will be actively probed (payment tampering, IDOR, injection).

## 2. Problem Statement

Small and medium sellers need a shared storefront with built-in trust mechanisms without each building their own e-commerce stack. Buyers need a single checkout experience even when an order spans multiple sellers. A marketplace also concentrates payment data and PII, which makes it a realistic attack target — the design must treat security as a first-class requirement, not a post-launch patch.

## 3. Goals & Success Metrics

| Goal | Success Metric |
|---|---|
| Multi-seller checkout works reliably | 0 overselling incidents under concurrent-checkout load test (10 simultaneous requests on 1 stock unit) |
| Trustworthy reviews | At least 1 fraud heuristic demonstrably catches a seeded fake-review scenario |
| Secure by design | 0 critical/high findings on OWASP ZAP baseline scan before demo |
| Seller usability | Seller can list a product and see an order end-to-end in under 5 actions |

## 4. Stakeholders & Roles (RACI)

| Activity | Developer (You) | Product Owner (You) | Reviewer/Interviewer |
|---|---|---|---|
| Requirements definition | R/A | R/A | I |
| Architecture decisions | R/A | C | I |
| Security review | R/A | A | I |
| Final demo/sign-off | R | A | C |

*Note: as a solo build, you hold every role — this table exists so you practice thinking in the role separation a real team would use, which is exactly what gets probed in interviews.*

## 5. Scope

### 5.1 In Scope (v1)
- Buyer, Seller, Admin roles with distinct dashboards
- Product catalog with categories, variants, search & filters
- Cart, checkout, order splitting across sellers
- Order state machine with seller fulfillment actions
- Review/rating system with fraud flagging
- Local payment gateway integration (JazzCash/Easypaisa) + card fallback (Stripe test mode)
- Seller inventory dashboard with low-stock alerts
- Security hardening: RBAC, input validation, rate limiting, secure headers

### 5.2 Out of Scope (v1)
- Native mobile apps
- Real-time buyer-seller chat
- Multi-currency/multi-language
- Full logistics/courier API integration

## 6. Personas

| Persona | Needs | Primary Risk If Ignored |
|---|---|---|
| **Buyer** | Trustworthy reviews, fast checkout | Fraud, payment tampering |
| **Seller** | Reliable order/inventory visibility | Order theft via IDOR (seeing another seller's data) |
| **Admin** | Platform health, dispute resolution | Privilege escalation to admin functions |

## 7. Functional Requirements (MoSCoW-prioritized)

| ID | Requirement | Priority |
|---|---|---|
| FR-1 | Register/login as Buyer or Seller; Admin seeded only | Must |
| FR-2 | JWT auth with short-lived access + rotating refresh tokens | Must |
| FR-3 | Sellers CRUD products with variants, images, stock | Must |
| FR-4 | Buyers search/filter by category, price, rating, seller | Must |
| FR-5 | Cart supports multi-seller items; checkout splits into sub-orders under one payment | Must |
| FR-6 | Stock decremented atomically at order placement | Must |
| FR-7 | Order state machine enforced server-side, no illegal transitions | Must |
| FR-8 | Sellers act only on their own sub-orders (ownership-checked) | Must |
| FR-9 | Reviews restricted to buyers with a delivered order | Must |
| FR-10 | Fraud heuristics flag suspicious reviews | Should |
| FR-11 | Payment gateway integration with webhook confirmation | Must |
| FR-12 | Admin views flagged reviews, suspends sellers, sees metrics | Should |
| FR-13 | Rate limiting on auth, checkout, and review endpoints | Must |
| FR-14 | Audit trail of order/payment status changes | Could |

## 8. Non-Functional Requirements

- Checkout completes in <2s under normal load.
- Stock decrement safe under concurrency (MongoDB transactions or atomic `findOneAndUpdate` with quantity guards).
- Passwords hashed with **argon2** (preferred) or bcrypt (cost factor ≥12).
- Monetary values stored as integers (smallest currency unit).
- All traffic over HTTPS/TLS; no plaintext secrets in repo or logs.

## 9. Security Architecture & Threat Model

This system handles payment data and PII, so it is designed assuming active adversarial probing, not just accidental misuse.

### 9.1 OWASP Top 10 Mapping

| OWASP Category | Specific Risk Here | Mitigation |
|---|---|---|
| A01 Broken Access Control | Seller A accessing Seller B's orders/products (IDOR) | Every mutation checks `resource.sellerId === req.user.id` server-side; never trust client-supplied IDs alone |
| A02 Cryptographic Failures | Weak password hashing, secrets in repo | argon2/bcrypt hashing, `.env` + secrets manager, `.gitignore` enforced, TLS everywhere |
| A03 Injection | NoSQL injection via unsanitized query objects (`{"$gt": ""}` style payloads) | Use Mongoose schema validation, `express-mongo-sanitize` middleware, disable `$where`, never build queries from raw `req.body` |
| A04 Insecure Design | Client-supplied price/stock trusted at checkout | Recompute price and validate stock **server-side only**; client-sent price is never used for the actual charge |
| A05 Security Misconfiguration | Default error pages leaking stack traces; permissive CORS | Custom error handler (no stack traces in prod), CORS allow-list of known origins only |
| A06 Vulnerable Components | Outdated npm packages with known CVEs | `npm audit` / Snyk scan in CI, blocks merge on high/critical findings |
| A07 Auth Failures | Brute-force login, session fixation | Rate limit login (e.g., 5 attempts/15 min per IP+account), rotate refresh tokens, invalidate on logout |
| A08 Software/Data Integrity | Unsigned/unverified payment webhook payloads | Verify webhook signatures from payment provider before trusting payment-success events |
| A09 Logging/Monitoring Failures | No visibility into abuse patterns | Log auth failures, checkout anomalies, and admin actions (never log full card data or passwords) |
| A10 SSRF | N/A (no server-side URL fetching from user input) in v1 | If added later, allow-list outbound destinations |

### 9.2 Additional Hardening
- **Helmet.js** for secure headers (CSP, X-Frame-Options, X-Content-Type-Options, HSTS).
- **CSRF**: SameSite=Strict cookies for session data; JSON API uses bearer tokens, not cookies, to sidestep classic CSRF where possible.
- **XSS**: sanitize all user-generated text (product descriptions, reviews) with a server-side sanitizer (e.g., DOMPurify on the server) before storage and again escape on render.
- **File uploads** (product images): validate by magic bytes not extension, cap file size, store in isolated bucket/folder with randomized keys, no executable extensions served.
- **Rate limiting**: Redis-backed rate limiter (`rate-limiter-flexible`) on `/auth/*`, `/checkout`, `/reviews`.
- **Dependency hygiene**: automated `npm audit --production` in CI; fail build on high/critical.

## 10. Tech Stack & Justification

| Layer | Choice | Why |
|---|---|---|
| Frontend | React + Zustand/Redux | Component reuse across buyer/seller/admin dashboards |
| Backend | Node.js + Express | Matches MERN requirement, mature ecosystem, strong middleware support for security |
| Database | MongoDB | Flexible schema for variants; document model fits catalog + order data |
| Cache | Redis | Sessions, cart caching, rate limiting store |
| Payments | JazzCash/Easypaisa + Stripe (test) | Local relevance + universal fallback |
| Security libs | Helmet, express-rate-limit/rate-limiter-flexible, express-mongo-sanitize, argon2 | Directly implement the mitigations above |

## 11. System Architecture

```mermaid
flowchart TD
    A[React Client] -->|HTTPS/TLS| WAF[Helmet + Rate Limiter Middleware]
    WAF --> B[Express API Gateway]
    B --> C[Auth Service]
    B --> D[Catalog Service]
    B --> E[Order Service]
    B --> F[Review Service]
    B --> G[Payment Service]
    D --> H[(MongoDB - Products)]
    E --> I[(MongoDB - Orders)]
    F --> J[(MongoDB - Reviews)]
    C --> K[(Redis - Sessions/Rate Limits)]
    G --> L[JazzCash/Easypaisa/Stripe API]
    L -->|Signed Webhook| G
    B --> M[Audit Logger]
    M --> I
```

## 12. Data Model (ERD)

```mermaid
erDiagram
    USER ||--o{ ORDER : places
    USER ||--o{ PRODUCT : sells
    USER ||--o{ REVIEW : writes
    ORDER ||--|{ SUB_ORDER : contains
    SUB_ORDER }o--|| USER : "fulfilled by seller"
    SUB_ORDER ||--|{ ORDER_ITEM : has
    ORDER_ITEM }o--|| PRODUCT : references
    PRODUCT ||--o{ REVIEW : receives

    USER {
        string id
        string role
        string name
        string email
        string passwordHash
    }
    PRODUCT {
        string id
        string sellerId
        string title
        number price
        number stock
    }
    ORDER {
        string id
        string buyerId
        string status
        number totalAmount
    }
    SUB_ORDER {
        string id
        string sellerId
        string status
    }
    REVIEW {
        string id
        string productId
        string buyerId
        number rating
        boolean flagged
    }
```

## 13. Project Directory Structure

```
ecommerce-marketplace/
├── client/                          # React frontend
│   ├── src/
│   │   ├── components/
│   │   ├── pages/
│   │   │   ├── buyer/
│   │   │   ├── seller/
│   │   │   └── admin/
│   │   ├── hooks/
│   │   ├── store/                   # Zustand/Redux state
│   │   ├── services/                # API client wrappers
│   │   └── utils/
│   └── package.json
├── server/                          # Express backend
│   ├── src/
│   │   ├── config/                  # env, db, redis config
│   │   ├── middleware/              # auth, rbac, rateLimiter, sanitize, errorHandler
│   │   ├── models/                  # Mongoose schemas
│   │   ├── controllers/
│   │   ├── routes/
│   │   ├── services/                 # orderService, fraudService, paymentService
│   │   ├── validators/               # zod/joi input schemas
│   │   └── utils/
│   ├── tests/
│   │   ├── unit/
│   │   └── integration/
│   └── package.json
├── .github/
│   └── workflows/
│       └── ci.yml                    # lint, test, audit, build
├── docs/
│   ├── architecture-diagram.png
│   └── ADRs/
├── .env.example
└── README.md
```

## 14. Work Breakdown Structure

```mermaid
graph TD
    P[E-Commerce Marketplace] --> P0[Phase 0: Setup]
    P --> P1[Phase 1: Auth and RBAC]
    P --> P2[Phase 2: Catalog]
    P --> P3[Phase 3: Cart and Checkout]
    P --> P4[Phase 4: Orders and Seller Dashboard]
    P --> P5[Phase 5: Reviews and Fraud Detection]
    P --> P6[Phase 6: Security Hardening and Deploy]

    P0 --> P0a[Repo, ESLint, CI skeleton]
    P0 --> P0b[MongoDB Atlas and Redis provisioning]
    P0 --> P0c[Env and secrets config]

    P1 --> P1a[User model with roles]
    P1 --> P1b[JWT auth plus refresh rotation]
    P1 --> P1c[RBAC middleware]
    P1 --> P1d[Login rate limiting]

    P2 --> P2a[Product CRUD]
    P2 --> P2b[Search and filter with indexes]
    P2 --> P2c[Image upload validation]

    P3 --> P3a[Cart state management]
    P3 --> P3b[Atomic stock decrement]
    P3 --> P3c[Payment gateway integration]
    P3 --> P3d[Server-side price recomputation]

    P4 --> P4a[Order state machine]
    P4 --> P4b[Seller dashboard]
    P4 --> P4c[Buyer order tracking]
    P4 --> P4d[Ownership checks on sub-orders]

    P5 --> P5a[Review eligibility check]
    P5 --> P5b[Fraud heuristics engine]
    P5 --> P5c[Admin moderation queue]

    P6 --> P6a[OWASP checklist pass]
    P6 --> P6b[Helmet, rate limits, sanitization]
    P6 --> P6c[CI security scan and deploy]
```

## 15. Core User Flows

### 15.1 Checkout Flow

```mermaid
sequenceDiagram
    participant B as Buyer
    participant F as Frontend
    participant API as Order Service
    participant DB as MongoDB
    participant P as Payment Gateway

    B->>F: Click "Checkout"
    F->>API: POST /orders (cart items)
    API->>API: Recompute prices server-side (ignore client price)
    API->>DB: Begin transaction, verify stock
    DB-->>API: Stock OK
    API->>DB: Decrement stock, create Order + SubOrders
    API->>P: Create payment intent
    P-->>API: Payment link/token
    API-->>F: Return payment session
    F->>P: Redirect to pay
    P-->>API: Signed webhook: payment success
    API->>API: Verify webhook signature
    API->>DB: Update order status -> confirmed
```

### 15.2 Failed Login Lockout Flow (Security)

```mermaid
sequenceDiagram
    participant U as User
    participant API as Auth Service
    participant R as Redis

    U->>API: POST /login (wrong password)
    API->>R: Increment failure count for (ip+email)
    R-->>API: Count = 5 (threshold hit)
    API-->>U: 429 Too Many Attempts, retry after 15 min
    Note over API,R: Counter auto-expires after window, no permanent lockout without admin review
```

## 16. API Design Overview

| Method | Endpoint | Purpose | Auth Required | Rate Limited |
|---|---|---|---|---|
| POST | /api/auth/register | Register buyer/seller | No | Yes |
| POST | /api/auth/login | Login, returns JWT | No | Yes |
| GET | /api/products?filters | Browse/search products | No | No |
| POST | /api/seller/products | Seller creates product | Yes (Seller) | No |
| POST | /api/cart/checkout | Create order from cart | Yes (Buyer) | Yes |
| GET | /api/orders/:id | Get order + sub-order status | Yes (Owner) | No |
| PATCH | /api/seller/orders/:id/status | Seller updates sub-order status | Yes (Seller, own order only) | No |
| POST | /api/reviews | Submit review | Yes (Buyer, delivered order only) | Yes |
| POST | /api/payments/webhook | Payment gateway callback | Signature-verified | No |
| GET | /api/admin/flagged-reviews | Admin review queue | Yes (Admin) | No |

## 17. Build Roadmap — Step by Step

**Phase 0 — Setup (Day 1 morning)**
1. Initialize repos, ESLint/Prettier, TypeScript config if used.
2. Provision MongoDB Atlas + Redis instance.
3. Set up GitHub repo + CI skeleton (lint + test on push).

**Phase 1 — Auth & RBAC**
4. Build User model with role field; registration/login with argon2/bcrypt hashing.
5. Implement JWT issuance with short-lived access tokens + rotating refresh tokens.
6. Build RBAC middleware; add Redis-backed rate limiting on login.

**Phase 2 — Catalog**
7. Build Product model + seller CRUD endpoints with input validation (zod/joi).
8. Build search/filter endpoints with indexes on category, price.
9. Build buyer-facing catalog UI.

**Phase 3 — Cart & Checkout**
10. Build cart state, persisted server-side on login.
11. Build checkout endpoint: server-side price/stock recompute, atomic stock decrement, order + sub-order creation.
12. Integrate payment gateway sandbox; verify webhook signatures before trusting events.

**Phase 4 — Order Lifecycle & Seller Dashboard**
13. Implement order state machine with server-side transition validation.
14. Build seller dashboard with ownership checks; buyer order tracking view.

**Phase 5 — Reviews & Fraud Detection**
15. Build review submission restricted to delivered orders.
16. Implement fraud heuristics (timing, duplicate text, account-age).
17. Build admin moderation queue.

**Phase 6 — Security Hardening & Deploy**
18. Add Helmet, CORS allow-list, express-mongo-sanitize, sanitize review/product text against XSS.
19. Run `npm audit`/Snyk, fix high/critical findings.
20. Run OWASP ZAP baseline scan against local instance; fix findings.
21. Write integration tests for checkout + order flow (highest-risk path).
22. Deploy (Render/Railway + MongoDB Atlas), write README + ADRs, record demo.

## 18. Risk Register

| ID | Risk | Probability | Impact | Mitigation | Owner |
|---|---|---|---|---|---|
| R1 | Overselling under concurrent checkout | Medium | High | Atomic stock decrement with transaction/quantity guard | Dev |
| R2 | IDOR exposing another seller's orders | Medium | High | Server-side ownership checks on every mutation | Dev |
| R3 | Payment webhook spoofing | Low | High | Verify provider signature before trusting event | Dev |
| R4 | XSS via product/review text | Medium | Medium | Server-side sanitization + CSP headers | Dev |
| R5 | Payment sandbox integration delays | Medium | Medium | Have a mock payment fallback ready before demo day | Dev |

## 19. Testing Strategy

| Type | Scope | Tooling |
|---|---|---|
| Unit | Fraud heuristics, price recomputation, state machine transitions | Jest |
| Integration | Checkout flow end-to-end, concurrent-checkout stock safety | Jest + Supertest, artificial concurrency test |
| Security | OWASP ZAP baseline scan, `npm audit`, manual IDOR test (try accessing another seller's order) | ZAP, Snyk/npm audit |
| Manual | Full buyer/seller/admin walkthrough before demo | — |

## 20. CI/CD Pipeline

```mermaid
flowchart LR
    A[Push to GitHub] --> B[Lint and Type Check]
    B --> C[Unit Tests]
    C --> D[Integration Tests]
    D --> E[Dependency Security Scan]
    E --> F[Build]
    F --> G[Deploy to Staging]
    G --> H[Smoke Test]
    H --> I[Deploy to Production]
```

## 21. Milestones & Timeline

```mermaid
gantt
    title E-Commerce Marketplace Build Timeline
    dateFormat YYYY-MM-DD
    section Setup and Auth
    Phase 0-1        :a1, 2026-09-07, 1d
    section Catalog and Checkout
    Phase 2-3        :a2, after a1, 1d
    section Orders and Reviews
    Phase 4-5        :a3, after a2, 1d
    section Security and Deploy
    Phase 6          :a4, after a3, 1d
```

## 22. Definition of Done

- Buyer can complete a multi-seller checkout with a real (sandbox) payment; server-side price/stock validated, not client-trusted.
- Sellers cannot access another seller's orders or products (explicitly tested).
- At least one fraud-flagging rule demonstrably works with a seeded test case.
- Helmet, rate limiting, and input sanitization are active; `npm audit` shows no unresolved high/critical issues.
- README, architecture diagram, WBS, risk register, and 2 ADRs complete and pushed.
