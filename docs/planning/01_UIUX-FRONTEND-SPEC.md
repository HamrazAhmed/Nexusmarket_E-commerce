# Multi-Vendor E-Commerce Marketplace — UI/UX & Frontend Specification
*Feed this document into Google Stitch first. It is the single source of truth for every screen, component, and state Stitch needs to generate. Once Stitch produces the frontend, zip the output and hand it to AI Studio together with the other documents in this set.*

## Document Control
| Field | Value |
|---|---|
| Companion docs | `02_APP-FLOW.md`, `03_SYSTEM-DESIGN.md`, `04_TRD.md`, `05_DATABASE-SCHEMA.md` |
| Scope | All Buyer, Seller, and Admin screens for v1 |
| Platform | Responsive web app (desktop-first, mobile-usable down to 375px) |

---

## 1. Product Framing (for context, not for Stitch to design)
A Daraz/Amazon-style multi-vendor marketplace. Three roles share one codebase but see entirely different dashboards: **Buyer** (browse/buy), **Seller** (list/fulfill), **Admin** (moderate/oversee). Design must read as a **trustworthy, professional commerce platform** — not a demo or admin-panel template.

## 2. Design System

### 2.1 Visual Identity
| Token | Value / Direction | Notes |
|---|---|---|
| Primary color | A single confident brand color (e.g., deep indigo or emerald — pick one, use consistently) | Used for primary CTAs, active nav state, links |
| Secondary/accent | A warm accent (e.g., amber/orange) | Used sparingly for "Sale", badges, urgency (low stock) |
| Neutral scale | 8–10 step gray scale (#FFFFFF → #0F172A style) | Backgrounds, borders, body text |
| Success | Green | Order confirmed, delivered, in-stock |
| Warning | Amber | Low stock, pending review |
| Danger | Red | Out of stock, suspended, rejected, cancelled |
| Typography | One geometric sans for headings, one humanist sans for body (or a single well-weighted family with 4–5 weights) | Avoid default system font look |
| Corner radius | Consistent, one scale (e.g., 8px cards, 6px inputs, full-round pills for badges) | |
| Elevation | 2–3 shadow levels max (card, modal, dropdown) | No arbitrary shadows |
| Spacing scale | 4px base unit (4/8/12/16/24/32/48/64) | |

### 2.2 Core Reusable Components (Stitch should generate these once, reuse everywhere)
- **Button**: primary, secondary, danger, ghost, icon-only — each with default/hover/active/disabled/loading states
- **Input / Select / Textarea**: default/focus/error/disabled states, with inline validation message slot
- **Card**: product card, order card, review card, metric card variants
- **Badge/Pill**: status badges (Placed, Confirmed, Packed, Shipped, Delivered, Cancelled, Returned), role badges, "Flagged" badge
- **Modal/Dialog**: confirm action (e.g., "Suspend seller?"), image zoom
- **Toast/Notification**: success, error, warning
- **Table**: sortable, paginated, with row-level actions (seller product table, admin review queue)
- **Rating stars**: display (read-only) and input (interactive) variants
- **Navbar**: role-aware — different nav items render depending on logged-in role
- **Sidebar**: for Seller and Admin dashboards (collapsible)
- **Empty state**: illustration/icon + message + CTA (empty cart, no products yet, no flagged reviews)
- **Skeleton loaders**: for product grid, order list, table rows

### 2.3 States Every Data View Must Have
Every screen that lists or loads data must have four explicit states designed: **loading (skeleton)**, **empty**, **error (with retry)**, and **populated**. Stitch should produce all four for list-heavy screens (catalog, orders, reviews, admin queue).

---

## 3. Information Architecture (Sitemap by Role)

```
Public (unauthenticated)
├── / (Home / Landing)
├── /products (Catalog + search + filters)
├── /products/:id (Product Detail)
├── /cart
├── /login
└── /register

Buyer (authenticated, role=buyer)
├── /checkout
├── /orders (Order History)
├── /orders/:id (Order Detail / Tracking)
├── /profile
└── /products/:id → "Write a review" (only if eligible)

Seller (authenticated, role=seller)
├── /seller/dashboard (overview: metrics + low-stock alerts)
├── /seller/products (list, own products only)
├── /seller/products/new
├── /seller/products/:id/edit
├── /seller/orders (own sub-orders only)
└── /seller/orders/:id

Admin (authenticated, role=admin)
├── /admin/dashboard (platform metrics)
├── /admin/flagged-reviews
├── /admin/sellers (suspend/reinstate)
└── /admin/orders (read-only oversight, optional v1)
```

---

## 4. Page-by-Page Specification

For each page: **Purpose**, **Key sections**, **Primary actions**, **Edge/empty states**.

### 4.1 Home / Landing (`/`)
- **Purpose**: entry point, build trust, drive into catalog.
- **Sections**: hero banner (value prop, search bar), featured categories grid, trending/best-selling products carousel, trust strip (secure payments, verified sellers, easy returns), footer.
- **Primary actions**: search, browse category, view product.
- **Empty/edge**: if no featured products yet, hide the carousel gracefully (no broken empty box).

### 4.2 Product Catalog (`/products`)
- **Purpose**: browse/search/filter across all sellers.
- **Sections**: left filter sidebar (category, price range slider, min rating, seller), sort dropdown (price, rating, newest), responsive product grid, pagination or infinite scroll.
- **Primary actions**: apply filters, add to cart (quick-add from card), open product.
- **Edge/empty**: "No products match your filters" with a clear-filters CTA; skeleton grid while loading.

### 4.3 Product Detail (`/products/:id`)
- **Purpose**: convert browse → cart.
- **Sections**: image gallery (zoom), title/price/rating summary, seller name + link, variant selector (size/color etc.), stock indicator ("Only 3 left" below threshold), quantity stepper, Add to Cart / Buy Now, description tab, reviews tab (list + rating distribution + "Write a review" button shown only if buyer is eligible — backend decides eligibility, UI just hides/shows based on an `eligible` flag returned by the API).
- **Primary actions**: select variant, add to cart, submit review (if eligible).
- **Edge/empty**: out-of-stock state disables Add to Cart and shows "Out of stock, notify me" (notify is out-of-scope for v1, button can be disabled/omitted); no reviews yet → "Be the first to review."

### 4.4 Cart (`/cart`)
- **Purpose**: review items before checkout, grouped by seller.
- **Sections**: items grouped visually by seller (since checkout splits into sub-orders), per-item quantity edit/remove, subtotal per seller, grand total, promo/coupon field (optional, can be stubbed), "Proceed to Checkout" CTA.
- **Primary actions**: update quantity, remove item, checkout.
- **Edge/empty**: empty cart illustration + "Continue shopping" CTA; if an item became out-of-stock since adding, show inline warning on that item and block checkout until resolved.

### 4.5 Checkout (`/checkout`)
- **Purpose**: capture shipping + trigger payment.
- **Sections**: shipping address form, order summary (split by seller/sub-order, same as cart), payment method selector (JazzCash/Easypaisa, Card via Stripe), place order CTA, security reassurance microcopy ("Your payment is encrypted").
- **Primary actions**: submit order, redirect to payment gateway.
- **Edge/empty**: server-side price/stock revalidation can reject at this step — show a clear, specific error ("Price for X changed" / "Y is now out of stock") rather than a generic failure; loading state while payment session is created.

### 4.6 Order Confirmation (`/orders/:id` right after payment)
- **Sections**: success banner, order number, per-seller sub-order breakdown with individual status badges, estimated next steps.

### 4.7 Order History (`/orders`) — Buyer
- **Sections**: list of past orders (card per order) showing date, total, combined status chip, link into detail.
- **Edge/empty**: "You haven't placed any orders yet" + Browse CTA.

### 4.8 Order Detail / Tracking (`/orders/:id`) — Buyer
- **Sections**: one unified view of the parent order with **each sub-order's own status** rendered as a mini-timeline/stepper (Placed → Confirmed → Packed → Shipped → Delivered), seller name per sub-order, items per sub-order.
- This page must visually communicate that **one order can have multiple independent delivery timelines** — this is the signature UX challenge of the product; design it clearly (e.g., one card per sub-order, each with its own stepper).

### 4.9 Login / Register (`/login`, `/register`)
- **Sections**: simple centered form, role toggle on register (Buyer / Seller — Admin is seeded, never self-registered), password strength hint, link to switch between login/register.
- **Edge/error**: generic "invalid credentials" message on failed login (never reveal which field was wrong); rate-limit lockout shows a friendly countdown message, not a raw error.

### 4.10 Profile (`/profile`) — any role
- **Sections**: name/email (editable), password change, role badge (read-only), for sellers a link to their storefront/products.

### 4.11 Seller Dashboard (`/seller/dashboard`)
- **Sections**: metric cards (total products, pending sub-orders, revenue this month), low-stock alert list (products below threshold, with quick link to edit), recent sub-orders mini-table.
- **Edge/empty**: new seller with zero products sees an onboarding empty state: "List your first product" CTA.

### 4.12 Seller Product List (`/seller/products`)
- **Sections**: table (image, title, category, price, stock, status), search/filter own products, "Add Product" CTA, row actions (edit/delete), stock column visually flags low/out-of-stock rows.
- Must only ever show the logged-in seller's own products (enforced server-side; UI has no "view other sellers" path here).

### 4.13 Seller Product Create/Edit (`/seller/products/new`, `/:id/edit`)
- **Sections**: form — title, description (rich text optional), category select, price, stock, variants (repeatable rows: name/value/price-modifier/stock), image upload (drag-drop, multi-image, preview, remove).
- **Edge/error**: inline field-level validation (no negative price/stock), upload rejects non-image files and oversized files with a clear message.

### 4.14 Seller Orders (`/seller/orders`, `/seller/orders/:id`)
- **Sections**: table of the seller's own sub-orders only, status badge, "Advance status" action restricted to the single valid next state (the UI should only ever offer the one legal next transition as a button — e.g., if status is "packed," the only button shown is "Mark as Shipped," not a free-form status dropdown).
- **Edge/empty**: "No orders yet."

### 4.15 Admin Dashboard (`/admin/dashboard`)
- **Sections**: platform-wide metric cards (total orders, total revenue, active sellers, flagged review count), simple trend chart (orders over time) — optional nice-to-have.

### 4.16 Admin Flagged Reviews (`/admin/flagged-reviews`)
- **Sections**: table — reviewer, product, rating, review text (truncated, expandable), **flag reason** (surfaced plainly: "duplicate text," "new account + 5-star," "submitted <60s after delivery"), actions: Approve (unflag) / Remove, link to suspend the associated seller if the pattern warrants it.
- **Edge/empty**: "No flagged reviews — queue is clean" positive empty state.

### 4.17 Admin Sellers (`/admin/sellers`)
- **Sections**: table of sellers, status (active/suspended), suspend/reinstate toggle with a confirm modal explaining the effect ("This hides all of this seller's products from search immediately").

---

## 5. Cross-Cutting UX Rules
- **Role-aware navigation**: the navbar/sidebar must render different items per role; never show a disabled/greyed link to a page the role can't access — omit it entirely.
- **Never trust client state for permissions**: if an API call returns 403, the UI must redirect to a clear "not authorized" state, not a blank screen.
- **Status badges must use one consistent color mapping** across buyer order tracking, seller orders, and admin views (e.g., Placed=gray, Confirmed=blue, Packed=amber, Shipped=indigo, Delivered=green, Cancelled/Returned=red).
- **Forms always show server-side validation errors**, not just client-side — assume the client check can be bypassed.
- **Currency formatting**: display monetary values formatted for the locale even though they're stored as integers (smallest unit) on the backend — format at the presentation layer only.
- **Loading ≠ blank**: every async action (add to cart, place order, suspend seller) shows a button-level loading spinner and disables the button to prevent double-submit (critical for checkout, to avoid duplicate orders).

## 6. Accessibility Baseline
- Color contrast ≥ WCAG AA for text and interactive elements.
- All interactive elements keyboard-reachable and have visible focus states.
- Form inputs have associated `<label>`s; error messages are programmatically associated with their field.
- Status conveyed by color is always paired with text/icon (never color alone) — important for the status badges above.

## 7. Responsive Breakpoints
| Breakpoint | Width | Behavior |
|---|---|---|
| Mobile | <640px | Single column, filter sidebar becomes a slide-over/bottom sheet, tables become stacked cards |
| Tablet | 640–1024px | 2-column product grid, sidebar visible but narrower |
| Desktop | >1024px | Full multi-column layout, persistent sidebar for seller/admin |

## 8. Naming Convention for Stitch → Code Handoff
To make AI Studio's job easier when it receives Stitch's zip, name frames/components in Stitch using the route and component names used in this document and in `05_DATABASE-SCHEMA.md` (e.g., `ProductCard`, `OrderStatusBadge`, `SellerOrdersTable`) so generated class/component names map predictably onto the backend's data shapes.
