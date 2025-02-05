# ADR-001: Multi-Seller Order Splitting and Atomic Stock Reservation

- **Status**: Accepted
- **Date**: 2026-11-27
- **Context**: In a multi-vendor marketplace, a single buyer cart frequently contains items from multiple independent sellers. Additionally, concurrent buyers attempting to purchase the last remaining unit(s) of a product must never cause negative inventory (overselling), and payment failures must cleanly release reserved stock.

## Decision

1. **Parent `Order` + Seller-Scoped `SubOrder` Split**:
   - At checkout (`POST /api/cart/checkout`), cart items are grouped by `sellerId`.
   - A single parent `Order` document records the buyer-facing transaction (`totalAmount`, `shippingAddress`, `paymentStatus: 'pending'`, `subOrderIds`).
   - One `SubOrder` document is created per distinct `sellerId` with `status: 'placed'`, containing only that seller's items and `subtotal`.
   - Every seller query and mutation (`GET /api/seller/orders`, `GET /api/seller/orders/:id`, `PATCH /api/seller/orders/:id/status`) filters strictly by `{ _id, sellerId: req.user.id }`, ensuring sellers never see or mutate other sellers' sub-orders within the same parent order.

2. **Conditional Atomic Stock Decrement with Compensating Rollback**:
   - Stock is decremented at checkout using an atomic conditional check (`stock >= qty`, mapped to `findOneAndUpdate({ _id: productId, stock: { $gte: qty }, active: true }, { $inc: { stock: -qty } })` in MongoDB and `db.atomicDecrementStock(productId, qty)` in the transactional store).
   - While decrementing across multiple cart items, each successful decrement is pushed to a `reserved: Array<{ productId, qty }>` ledger.
   - If any item fails the `stock >= qty` guard, all prior decrements in `reserved` are immediately restored via `db.restoreStock` before returning `409 OUT_OF_STOCK`.
   - If a payment webhook reports `payment.failed` (or a buyer/seller cancels or returns a sub-order), `db.restoreStock` restores stock once and sets a terminal status (`cancelled` / `returned` / `paymentStatus: 'failed'`) with an idempotency guard to prevent double-restoration.

## Consequences

- **Positive**: Zero overselling under concurrent checkout load (verified by `Promise.all` concurrency tests); complete data isolation between sellers sharing a parent buyer order; deterministic inventory recovery on payment failure, cancellation, or return.
- **Negative**: Stock is reserved when the checkout session is created (`paymentStatus: 'pending'`), requiring webhook failure handling or buyer cancellation to release stock if payment is abandoned.
