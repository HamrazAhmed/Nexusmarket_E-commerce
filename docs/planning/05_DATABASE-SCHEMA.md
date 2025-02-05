# Multi-Vendor E-Commerce Marketplace — Database Schema
*Companion to `01_UIUX-FRONTEND-SPEC.md`, `02_APP-FLOW.md`, `03_SYSTEM-DESIGN.md`, `04_TRD.md`.*
*MongoDB via Mongoose. Monetary fields are integers in the smallest currency unit (e.g., paisa). Every schema below is ready to paste into `server/src/models/`.*

## 1. Entity Relationship Overview

```mermaid
erDiagram
    USER ||--o{ PRODUCT : sells
    USER ||--o{ ORDER : places
    USER ||--o{ REVIEW : writes
    ORDER ||--|{ SUB_ORDER : contains
    SUB_ORDER }o--|| USER : "fulfilled by seller"
    SUB_ORDER ||--|{ ORDER_ITEM : has
    ORDER_ITEM }o--|| PRODUCT : references
    PRODUCT ||--o{ REVIEW : receives
    USER ||--o{ AUDIT_LOG : triggers
```

## 2. Collections

### 2.1 `users`
```js
const UserSchema = new Schema({
  name:         { type: String, required: true, trim: true },
  email:        { type: String, required: true, unique: true, index: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true, select: false }, // never returned by default
  role:         { type: String, enum: ['buyer', 'seller', 'admin'], default: 'buyer', index: true },
  suspended:    { type: Boolean, default: false, index: true },
  createdAt:    { type: Date, default: Date.now }
});
```
**Indexes**: `email` (unique), `role`, `suspended`.
**Rules**: `passwordHash` must have `select: false` so it is never returned unless explicitly requested server-side. `role` is only ever set to `admin` via seed script, never via `/auth/register`.

### 2.2 `products`
```js
const VariantSchema = new Schema({
  name:          { type: String, required: true },   // e.g. "Size"
  value:         { type: String, required: true },   // e.g. "M"
  priceModifier: { type: Number, default: 0 },        // integer, smallest unit, can be negative
  stock:         { type: Number, required: true, min: 0 }
}, { _id: false });

const ProductSchema = new Schema({
  sellerId:    { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  title:       { type: String, required: true, trim: true },
  description: { type: String, required: true },       // sanitized server-side before save
  category:    { type: String, required: true, index: true },
  price:       { type: Number, required: true, min: 0 }, // integer, smallest currency unit
  stock:       { type: Number, required: true, min: 0, default: 0 },
  variants:    { type: [VariantSchema], default: [] },
  images:      { type: [String], default: [] },          // URLs to stored, randomized-key files
  rating:      { type: Number, default: 0 },              // denormalized average, recomputed on new review
  reviewCount: { type: Number, default: 0 },
  active:      { type: Boolean, default: true },          // false if seller suspended, for fast exclusion
  createdAt:   { type: Date, default: Date.now }
});
ProductSchema.index({ category: 1, price: 1 });
ProductSchema.index({ title: 'text', description: 'text' }); // search
```
**Indexes**: `sellerId`, `category`, compound `(category, price)`, text index on `title`+`description`.
**Rules**: `price`/`stock` never negative (schema-level `min: 0` + application-level validation layer per TRD §4.3). `active=false` is set automatically when the owning seller is suspended, and all catalog queries must filter `active: true`.

### 2.3 `orders` (parent order — one payment, one buyer)
```js
const OrderSchema = new Schema({
  buyerId:          { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  totalAmount:      { type: Number, required: true }, // integer, sum of all sub-orders
  shippingAddress:  {
    line1: String, city: String, postalCode: String, country: String
  },
  paymentMethod:    { type: String, enum: ['jazzcash', 'easypaisa', 'stripe'], required: true },
  paymentStatus:    { type: String, enum: ['pending', 'paid', 'failed'], default: 'pending', index: true },
  paymentReference: { type: String }, // provider's transaction/session id
  createdAt:        { type: Date, default: Date.now }
});
```
**Indexes**: `buyerId`, `paymentStatus`.

### 2.4 `suborders` (one per seller within a parent order)
```js
const OrderItemSchema = new Schema({
  productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
  title:     { type: String, required: true },       // snapshot at time of purchase
  variant:   { name: String, value: String },
  quantity:  { type: Number, required: true, min: 1 },
  price:     { type: Number, required: true }          // server-recomputed price at purchase time, snapshot
}, { _id: false });

const SubOrderSchema = new Schema({
  orderId:   { type: Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
  sellerId:  { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  buyerId:   { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true }, // denormalized for fast buyer lookups
  items:     { type: [OrderItemSchema], required: true },
  subtotal:  { type: Number, required: true },
  status:    {
    type: String,
    enum: ['placed', 'confirmed', 'packed', 'shipped', 'delivered', 'cancelled', 'returned'],
    default: 'placed',
    index: true
  },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
});
SubOrderSchema.index({ sellerId: 1, status: 1 });
```
**Indexes**: `orderId`, `sellerId`, `buyerId`, compound `(sellerId, status)` for the seller dashboard's fast filtered views.
**Rules**: every mutating query against this collection must filter by `sellerId: req.user.id` for seller-initiated actions (see System Design §5). Status transitions only via the state-machine map in the TRD/System Design — never a direct field write from a route handler.

### 2.5 `reviews`
```js
const ReviewSchema = new Schema({
  productId:  { type: Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
  buyerId:    { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  rating:     { type: Number, required: true, min: 1, max: 5 },
  text:       { type: String, required: true },   // sanitized server-side before save
  flagged:    { type: Boolean, default: false, index: true },
  flagReason: { type: String, enum: [null, 'DUPLICATE_TEXT', 'NEW_ACCOUNT_5STAR', 'TOO_FAST_AFTER_DELIVERY'], default: null },
  createdAt:  { type: Date, default: Date.now }
});
ReviewSchema.index({ productId: 1, buyerId: 1 }, { unique: true }); // one review per buyer per product
```
**Indexes**: `productId`, `buyerId`, `flagged`, unique compound `(productId, buyerId)`.
**Rules**: a write to this collection must be preceded by a direct query confirming a `SubOrder` exists with `{ buyerId, 'items.productId': productId, status: 'delivered' }` — never trust a client-supplied eligibility flag (see App Flow §6).

### 2.6 `auditlogs`
```js
const AuditLogSchema = new Schema({
  actorId:    { type: Schema.Types.ObjectId, ref: 'User' },
  action:     { type: String, required: true }, // e.g. "LOGIN_FAILED", "SUBORDER_STATUS_CHANGED", "SELLER_SUSPENDED"
  targetType: { type: String }, // "SubOrder" | "User" | "Review" | ...
  targetId:   { type: Schema.Types.ObjectId },
  metadata:   { type: Schema.Types.Mixed }, // e.g. { from: 'packed', to: 'shipped' } — never card data or passwords
  createdAt:  { type: Date, default: Date.now, index: true }
});
```
**Indexes**: `createdAt` (for time-range queries by admins/ops).

## 3. Sample Documents

**Product**
```json
{
  "_id": "665f1a...",
  "sellerId": "665e9b...",
  "title": "Wireless Mechanical Keyboard",
  "category": "Electronics",
  "price": 899900,
  "stock": 14,
  "variants": [{ "name": "Color", "value": "Black", "priceModifier": 0, "stock": 9 }],
  "images": ["https://cdn.example.com/products/abc123.jpg"],
  "rating": 4.6,
  "reviewCount": 31,
  "active": true
}
```

**Order + SubOrder pair (two sellers in one checkout)**
```json
{
  "_id": "ord_001", "buyerId": "buy_001", "totalAmount": 1799800,
  "paymentMethod": "stripe", "paymentStatus": "paid"
}
```
```json
[
  { "_id": "sub_001", "orderId": "ord_001", "sellerId": "sel_A", "status": "shipped",
    "items": [{ "productId": "prod_1", "title": "Keyboard", "quantity": 1, "price": 899900 }], "subtotal": 899900 },
  { "_id": "sub_002", "orderId": "ord_001", "sellerId": "sel_B", "status": "confirmed",
    "items": [{ "productId": "prod_2", "title": "Mouse", "quantity": 1, "price": 899900 }], "subtotal": 899900 }
]
```

## 4. Data Integrity Rules Summary
| Rule | Enforced where |
|---|---|
| Price/stock never negative | Mongoose `min: 0` + request validation schema |
| No seller can mutate another seller's Product/SubOrder | Query filter `{ _id, sellerId: req.user.id }` in every seller-scoped service call |
| One review per buyer per product | Unique compound index `(productId, buyerId)` |
| Monetary values are integers | Validation schema rejects non-integer `price`/`priceModifier` |
| Status transitions follow the state machine | `canTransition()` check before any `SubOrder.status` write — see System Design §4/App Flow §5 |
| Suspended seller's products disappear from catalog | `active: false` set on suspension; all public catalog queries filter `active: true` |
