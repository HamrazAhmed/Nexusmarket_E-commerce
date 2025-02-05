# NexusMarket — Multi-Vendor E-Commerce Marketplace

A full-stack multi-vendor e-commerce platform built with **React 19, TypeScript, Tailwind CSS (Vite)** and **Node.js, Express, MongoDB (Mongoose), and Redis**.

---

## Features

- **Multi-Vendor Storefront:** Buyers can browse products, search/filter, add items from multiple sellers to one cart, and check out in a single flow.
- **Automatic Sub-Order Splitting:** Each checkout creates one parent `Order` and separate `SubOrder` records per seller, with atomic stock checks.
- **Role-Based Dashboards:** Dedicated flows for **Buyers**, **Sellers** (product & order management + image uploads), and **Admins** (seller moderation & flagged review oversight).
- **Order Tracking State Machine:** `placed → confirmed → packed → shipped → delivered` (plus `cancelled` / `returned` with automatic stock restoration).
- **Verified Reviews & Fraud Checks:** Only buyers with delivered orders can leave reviews; suspicious reviews are flagged for admin review.
- **Zero-Config Dev Fallback:** Runs out of the box with a seeded in-memory MongoDB/Redis engine, or connects to your own MongoDB & Redis via `.env`.

---

## How It Works (User Flow)

1. **Buyer** browses or searches products, adds items to the cart, completes checkout, and tracks each seller's sub-order status.
2. **Seller** signs up, lists products with images, and updates sub-order fulfillment (`confirmed → packed → shipped → delivered`).
3. **Admin** monitors the platform, suspends/reinstates sellers if needed, and approves or removes flagged reviews.

---

## Quick Start

```bash
# 1. Install dependencies
npm install

# 2. Create your environment file
cp .env.example .env

# 3. Start the full-stack app (http://localhost:3000)
npm run dev
```

### Using Your Own Database (Optional)
- **Quick testing (no DB setup needed):** Leave `MONGO_URI` and `REDIS_URL` empty in `.env`—the app automatically uses its built-in seeded in-memory engine.
- **Your own MongoDB & Redis:** Set `MONGO_URI` and `REDIS_URL` in `.env` (plus `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` for production).

---

## Environment Variables

See `.env.example` for all options. Key variables:

| Variable | Purpose |
|---|---|
| `MONGO_URI` | Your MongoDB connection string *(optional in dev)* |
| `REDIS_URL` | Your Redis connection string *(optional in dev)* |
| `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` | Auth token secrets *(auto-generated in dev if unset)* |
| `STRIPE_SECRET_KEY` / `JAZZCASH_*` | Payment gateway credentials *(optional)* |
| `RESEND_API_KEY` / `SMTP_*` | Transactional email settings *(falls back to console in dev)* |
| `PORT` | Server port (default: `3000`) |

---

## Commands

```bash
npm run dev     # Start Express + Vite dev server (port 3000)
npm test        # Run unit & integration tests (25 tests across 5 suites)
npm run lint    # TypeScript typecheck
npm run build   # Build production frontend bundle
```

---
