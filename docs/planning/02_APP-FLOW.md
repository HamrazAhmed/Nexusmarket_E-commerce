# Multi-Vendor E-Commerce Marketplace — Application Flow Document
*Companion to `01_UIUX-FRONTEND-SPEC.md`, `03_SYSTEM-DESIGN.md`, `04_TRD.md`, `05_DATABASE-SCHEMA.md`.*
*Purpose: every end-to-end journey a user can take, with the exact screen → API → state transitions at each step, so AI Studio wires screens to endpoints correctly instead of guessing.*

---

## 1. Registration & Login Flow

```mermaid
flowchart TD
    A[Visitor lands on site] --> B{Has account?}
    B -- No --> C[/register]
    C --> D[Select role: Buyer or Seller]
    D --> E[Submit form]
    E --> F[POST /api/auth/register]
    F -->|201| G[Redirect to /login with success message]
    F -->|409 duplicate email| H[Inline error: email already registered]
    B -- Yes --> I[/login]
    I --> J[POST /api/auth/login]
    J -->|200| K[Store access token in memory, refresh token handling per TRD]
    K --> L{role?}
    L -- buyer --> M[Redirect to / or last page]
    L -- seller --> N[Redirect to /seller/dashboard]
    L -- admin --> O[Redirect to /admin/dashboard]
    J -->|401| P[Generic 'invalid credentials' message]
    J -->|429| Q[Rate-limited message with retry-after countdown]
```

**Edge cases the frontend must handle explicitly:**
- 401 and "account doesn't exist" must look identical to the user (no enumeration).
- 429 must show the server's `retry-after` value, counting down, not a static message.
- Admin accounts are never created via `/register` — there is no "Admin" option in the role selector.

---

## 2. Session / Token Refresh Flow (runs silently in the background)

```mermaid
sequenceDiagram
    participant UI as Frontend
    participant API as Auth Service
    participant R as Redis

    UI->>API: Request with expired access token
    API-->>UI: 401 Unauthorized
    UI->>API: POST /api/auth/refresh (refresh token)
    API->>R: Validate refresh token exists & matches
    R-->>API: Valid
    API->>R: Invalidate old refresh token, store new one
    API-->>UI: New access + refresh token pair
    UI->>UI: Retry original request with new access token
```

**Frontend rule**: implement this as a single interceptor (e.g., axios interceptor) so every API call benefits automatically — do not duplicate refresh logic per page. If refresh itself fails (token already rotated/expired), force logout and redirect to `/login`.

---

## 3. Browse → Add to Cart Flow

```mermaid
flowchart TD
    A[/products] --> B[Apply filters/search]
    B --> C[GET /api/products?filters]
    C --> D[Render grid]
    D --> E[Click product]
    E --> F[/products/:id]
    F --> G[GET /api/products/:id]
    G --> H[Select variant + quantity]
    H --> I[Click Add to Cart]
    I --> J[Cart updated client-side AND persisted server-side if logged in]
    J --> K[Toast: Added to cart]
```

**Note**: cart must be persisted server-side once the user is authenticated (per PRD FR/NFR), so a guest cart should be merged into the server-side cart at login time if the user added items before logging in.

---

## 4. Multi-Seller Checkout Flow (the core, highest-risk flow)

```mermaid
sequenceDiagram
    participant B as Buyer
    participant F as Frontend
    participant API as Order Service
    participant DB as MongoDB
    participant P as Payment Gateway

    B->>F: Review cart (grouped by seller), click Checkout
    F->>API: GET /api/cart (revalidate before showing checkout form)
    API-->>F: Current prices/stock snapshot
    F->>B: Show checkout form (address + payment method)
    B->>F: Submit
    F->>API: POST /api/cart/checkout {address, paymentMethod}
    API->>API: Recompute every item's price server-side (ignore any client price)
    API->>DB: Begin transaction; verify stock per item
    alt Stock insufficient or price mismatch surfaced to user
        API-->>F: 409 with specific item(s) that failed
        F->>B: Show precise inline error, do not clear cart
    else Stock OK
        DB-->>API: Stock verified
        API->>DB: Atomically decrement stock, create Order + one SubOrder per seller
        API->>P: Create payment intent/session
        P-->>API: Payment redirect URL/token
        API-->>F: Return payment session
        F->>P: Redirect buyer to pay
        P-->>API: Signed webhook: payment success/failure
        API->>API: Verify webhook signature before trusting it
        API->>DB: Update Order + all SubOrders status -> confirmed (or cancelled+restock on failure)
        F->>B: Poll or redirect to /orders/:id showing confirmation
    end
```

**Critical implementation rules for AI Studio:**
1. The client-submitted price is **never** used to charge the buyer — server recomputes from the current `Product.price`.
2. Stock check + decrement must be one atomic operation (transaction or `findOneAndUpdate` with a quantity guard) to survive the 10-simultaneous-request concurrency test defined in the PRD.
3. If payment fails or times out, stock must be restored (compensating transaction) and the order marked `cancelled`.
4. One `Order` always produces **N `SubOrder`s**, one per distinct seller in the cart, all linked to the same payment.

---

## 5. Seller Order Fulfillment Flow

```mermaid
flowchart TD
    A[Seller opens /seller/orders] --> B[GET /api/seller/orders - own sub-orders only]
    B --> C[Table shows status per sub-order]
    C --> D[Seller clicks the single valid next-status action]
    D --> E[PATCH /api/seller/orders/:id/status]
    E --> F{Ownership check: subOrder.sellerId == req.user.id?}
    F -- No --> G[403 Forbidden]
    F -- Yes --> H{canTransition current->next?}
    H -- No --> I[400 Invalid transition]
    H -- Yes --> J[Update sub-order status, write audit log entry]
    J --> K[Buyer's order tracking page reflects new status]
```

Allowed path: `placed → confirmed → packed → shipped → delivered`, with `cancelled`/`returned` reachable only from non-terminal states, never from `delivered` backward.

---

## 6. Review Submission & Fraud Flagging Flow

```mermaid
flowchart TD
    A[Buyer on /products/:id, Reviews tab] --> B[Backend tells frontend: eligible=true/false]
    B -->|eligible=false| C[Write a review button hidden]
    B -->|eligible=true| D[Show review form]
    D --> E[Submit rating + text]
    E --> F[POST /api/reviews]
    F --> G{Has a SubOrder for this product with status=delivered?}
    G -- No --> H[400 - not eligible, re-check failed server-side too]
    G -- Yes --> I[Sanitize text server-side, strip HTML/script]
    I --> J[Save review]
    J --> K[fraudService runs automatically]
    K --> L{New account <24h AND 5-star? OR <60s after delivery? OR >90% text similarity to existing review?}
    L -- Any true --> M[flagged=true, reason logged]
    L -- All false --> N[flagged=false, review goes live immediately]
    M --> O[Review still visible to buyer who wrote it, but queued for admin]
```

**Frontend behavior note**: eligibility is always decided server-side; the UI only reflects what the API says. Never compute "has the buyer ordered this" on the client.

---

## 7. Admin Moderation Flow

```mermaid
flowchart TD
    A[Admin opens /admin/flagged-reviews] --> B[GET /api/admin/flagged-reviews]
    B --> C[Table: reviewer, product, text, flag reason]
    C --> D{Decision}
    D -- Approve --> E[PATCH unflag review]
    D -- Remove --> F[DELETE review]
    D -- Pattern indicates bad-faith seller --> G[Suspend seller: PATCH /api/admin/sellers/:id/suspend]
    G --> H[Suspended seller's products immediately excluded from /api/products results]
    G --> I[Suspended seller's login still succeeds but write actions are blocked / or login itself is blocked - decide and document in ADR]
```

---

## 8. Low-Stock Alert Flow (Seller-side, passive)
1. Seller dashboard calls `GET /api/seller/products?stock_lt=THRESHOLD` (or computes client-side from the already-fetched product list).
2. Any product at/below threshold (default 5, configurable) renders in a dedicated "Low Stock" panel on `/seller/dashboard`.
3. No push notifications in v1 — this is a pull/dashboard-only alert.

---

## 9. Error & Empty-State Flow Summary (applies across all flows above)
| Situation | Required UI behavior |
|---|---|
| Any 401 | Attempt silent refresh once (see Flow 2); if that fails, redirect to `/login` |
| Any 403 | Show "You don't have access to this" page/toast — never a blank screen or console-only error |
| Any 429 | Show retry-after countdown |
| Any 409 (checkout) | Show the specific conflicting item(s), keep the rest of the cart intact |
| Network/5xx | Toast with a retry action; never silently fail a checkout or review submission |
