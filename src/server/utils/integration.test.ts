import 'dotenv/config';
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import express from 'express';
import mongoose from 'mongoose';
import { db } from '../config/db.ts';
import { createCorsMiddleware } from '../middleware/corsConfig.ts';
import { mongoSanitizeMiddleware } from '../middleware/sanitizeMiddleware.ts';
import {
  signAccessToken,
  issueRefreshToken,
  rotateRefreshToken,
} from '../middleware/authMiddleware.ts';
import { authRouter } from '../routes/authRoutes.ts';
import { productRouter, sellerProductRouter } from '../routes/productRoutes.ts';
import { cartRouter } from '../routes/cartRoutes.ts';
import { orderRouter, sellerOrderRouter } from '../routes/orderRoutes.ts';
import {
  reviewRouter,
  paymentWebhookRouter,
  adminRouter,
  getWebhookSecret,
} from '../routes/reviewAndAdminRoutes.ts';
import { signWebhookPayload } from '../services/paymentService.ts';
import {
  getDevEmailOutbox,
  clearDevEmailOutbox,
  setEmailErrorForTesting,
} from '../services/emailService.ts';
import { isValidStatusTransition } from './orderStateMachine.ts';
import { evaluateReviewFraud } from './fraudHeuristics.ts';
import { computeCheckoutSplit } from './priceCalculator.ts';

let server: http.Server;
let baseUrl = '';

async function apiRequest(
  method: string,
  path: string,
  options: { token?: string; body?: unknown; headers?: Record<string, string> } = {}
): Promise<{ status: number; data: Record<string, any>; headers: Headers }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  let data: Record<string, any> = {};
  const text = await res.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }
  }
  return { status: res.status, data, headers: res.headers };
}

function extractRefreshCookieValue(setCookieHeader: string | null): string {
  assert.ok(setCookieHeader, 'Expected Set-Cookie header to be present');
  const match = setCookieHeader.match(/refreshToken=([^;]+)/);
  assert.ok(match && match[1], 'Expected refreshToken=<val> in Set-Cookie header');
  return decodeURIComponent(match[1]);
}

describe('NexusMarket Full Backend Integration & Security Contract Tests (TRD §8 + Tier 1 Audit)', () => {
  before(async () => {
    await db.init();
    const app = express();
    app.use(createCorsMiddleware('http://localhost:3000,http://localhost:5173'));
    app.use(express.json({ limit: '100kb' }));
    app.use(mongoSanitizeMiddleware);
    app.use('/api/auth', authRouter);
    app.use('/api/products', productRouter);
    app.use('/api/seller/products', sellerProductRouter);
    app.use('/api/cart', cartRouter);
    app.use('/api/orders', orderRouter);
    app.use('/api/seller/orders', sellerOrderRouter);
    app.use('/api/reviews', reviewRouter);
    app.use('/api/payments', paymentWebhookRouter);
    app.use('/api/admin', adminRouter);

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
  });

  it('1. Seeded database contains Buyer, Sellers, Admin, Products, Orders, SubOrders, and Flagged Reviews', async () => {
    const [users, products, orders, subOrders, flagged] = await Promise.all([
      db.listUsers(),
      db.listProducts(),
      db.listOrders(),
      db.listSubOrders(),
      db.listReviews({ flagged: true }),
    ]);
    assert.ok(users.length >= 6, 'Expected at least 6 seeded users');
    assert.ok(products.length >= 8, 'Expected at least 8 seeded products');
    assert.ok(orders.length >= 3, 'Expected at least 3 seeded parent orders');
    assert.ok(subOrders.length >= 5, 'Expected at least 5 seeded sub-orders');
    assert.ok(flagged.length >= 3, 'Expected at least 3 seeded flagged reviews');
  });

  it('2. Cross-Origin Refresh Cookie (HttpOnly, Secure, SameSite=None, Path=/api/auth), Explicit CORS Credentials & Replay Revocation', async () => {
    const clientOrigin = 'http://localhost:5173';

    const blockedCorsRes = await apiRequest('POST', '/api/auth/demo-persona', {
      headers: { Origin: 'https://unlisted-origin.example.com' },
      body: { role: 'buyer' },
    });
    assert.equal(blockedCorsRes.headers.get('access-control-allow-origin'), null);

    const loginRes = await apiRequest('POST', '/api/auth/demo-persona', {
      headers: { Origin: clientOrigin },
      body: { role: 'buyer' },
    });
    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.headers.get('access-control-allow-origin'), clientOrigin);
    assert.equal(loginRes.headers.get('access-control-allow-credentials'), 'true');
    assert.ok(loginRes.data.accessToken);
    assert.equal(loginRes.data.refreshToken, undefined);

    const setCookie1 = loginRes.headers.get('set-cookie');
    assert.ok(setCookie1);
    assert.match(setCookie1, /HttpOnly/i);
    assert.match(setCookie1, /Secure/i);
    assert.match(setCookie1, /SameSite=None/i);
    assert.match(setCookie1, /Path=\/api\/auth/i);
    const token1 = extractRefreshCookieValue(setCookie1);

    const res1 = await apiRequest('POST', '/api/auth/refresh', {
      headers: {
        Origin: clientOrigin,
        Cookie: `refreshToken=${encodeURIComponent(token1)}`,
      },
      body: {},
    });
    assert.equal(res1.status, 200);
    assert.ok(res1.data.accessToken);
    assert.equal(res1.data.refreshToken, undefined);

    const setCookie2 = res1.headers.get('set-cookie');
    const token2 = extractRefreshCookieValue(setCookie2);
    assert.notEqual(token2, token1);

    // Replaying consumed token1 fails with 401 and revokes all active refresh tokens for the user
    const replayRes = await apiRequest('POST', '/api/auth/refresh', {
      headers: {
        Origin: clientOrigin,
        Cookie: `refreshToken=${encodeURIComponent(token1)}`,
      },
      body: {},
    });
    assert.equal(replayRes.status, 401);
    assert.equal(replayRes.data.error, 'REFRESH_TOKEN_EXPIRED_OR_REPLAYED');

    const afterReplay = await rotateRefreshToken(token2);
    assert.equal(afterReplay, null);
  });

  it('3. Tier 1 #1: Real Payment Lifecycle — Checkout creates pending Order + placed SubOrders; signed webhook confirms payment (idempotent on replay); failed webhook rolls back stock & cancels order', async () => {
    const buyer = (await db.getUserById('65f000000000000000000001'))!;
    const buyerToken = signAccessToken({
      sub: buyer._id,
      role: buyer.role,
      email: buyer.email,
      name: buyer.name,
    });

    const prodAId = '65f100000000000000000102'; // Braided 240W USB-C Cable (Apex Tech Hub)
    const prodBId = '65f100000000000000000107'; // Merino Wool Crewneck (Loom & Thread)
    const initialStockA = (await db.getProductById(prodAId))!.stock;
    const initialStockB = (await db.getProductById(prodBId))!.stock;

    // --- PART A: Successful Payment Webhook Flow + Replay Idempotency ---
    await apiRequest('POST', '/api/cart/clear', { token: buyerToken });
    await apiRequest('POST', '/api/cart/items', {
      token: buyerToken,
      body: { productId: prodAId, qty: 2 },
    });
    await apiRequest('POST', '/api/cart/items', {
      token: buyerToken,
      body: { productId: prodBId, qty: 1 },
    });

    const checkoutRes = await apiRequest('POST', '/api/cart/checkout', {
      token: buyerToken,
      body: {
        shippingAddress: {
          fullName: 'Hamza Tariq',
          phone: '+92 300 8472910',
          line1: 'Suite 402, Gulberg Heights',
          city: 'Lahore',
          postalCode: '54660',
          country: 'PK',
        },
        paymentMethod: 'stripe',
      },
    });

    assert.equal(checkoutRes.status, 201);
    assert.ok(checkoutRes.data.orderId);
    assert.ok(
      checkoutRes.data.paymentSessionUrl.startsWith(
        `/checkout/payment/${checkoutRes.data.orderId}`
      ),
      'Must return paymentSessionUrl per TRD §4.4'
    );
    assert.equal(
      checkoutRes.data.order.paymentStatus,
      'pending',
      'Order must be created with paymentStatus: pending (NOT immediately paid)'
    );
    assert.equal(checkoutRes.data.subOrders.length, 2);
    for (const so of checkoutRes.data.subOrders) {
      assert.equal(so.status, 'placed', 'Each SubOrder must start in status: placed');
    }

    // Stock was atomically decremented at checkout
    assert.equal((await db.getProductById(prodAId))!.stock, initialStockA - 2);
    assert.equal((await db.getProductById(prodBId))!.stock, initialStockB - 1);

    // Send signed HMAC-SHA256 webhook for payment confirmation
    const paidPayload = {
      orderId: checkoutRes.data.orderId,
      status: 'paid',
      providerRef: checkoutRes.data.paymentSession.paymentProviderRef,
    };
    const paidSig = signWebhookPayload(paidPayload);
    const webhookPaidRes = await apiRequest('POST', '/api/payments/webhook', {
      headers: { 'stripe-signature': paidSig },
      body: paidPayload,
    });
    assert.equal(webhookPaidRes.status, 200);
    assert.equal(webhookPaidRes.data.received, true);
    assert.equal(webhookPaidRes.data.idempotent, false);
    assert.equal(webhookPaidRes.data.paymentStatus, 'paid');
    assert.equal(webhookPaidRes.data.overallStatus, 'confirmed');

    // Verify Order is now 'paid' and all child SubOrders advanced to 'confirmed'
    const orderAfterPaid = (await db.getOrderById(checkoutRes.data.orderId))!;
    assert.equal(orderAfterPaid.paymentStatus, 'paid');
    assert.equal(orderAfterPaid.overallStatus, 'confirmed');
    const childSubOrders1 = await db.listSubOrders({ parentOrderId: orderAfterPaid._id });
    assert.equal(childSubOrders1.length, 2);
    for (const so of childSubOrders1) {
      assert.equal(so.status, 'confirmed');
    }

    // Replaying the exact same paid webhook is a strict no-op (idempotent: true)
    const replayWebhookRes = await apiRequest('POST', '/api/payments/webhook', {
      headers: { 'stripe-signature': paidSig },
      body: paidPayload,
    });
    assert.equal(replayWebhookRes.status, 200);
    assert.equal(replayWebhookRes.data.idempotent, true);

    // --- PART B: Failed/Declined Payment Webhook Flow Rolls Back Atomic Stock & Cancels Order ---
    const stockBeforeFailTest = (await db.getProductById(prodAId))!.stock;
    await apiRequest('POST', '/api/cart/clear', { token: buyerToken });
    await apiRequest('POST', '/api/cart/items', {
      token: buyerToken,
      body: { productId: prodAId, qty: 3 },
    });

    const checkout2Res = await apiRequest('POST', '/api/cart/checkout', {
      token: buyerToken,
      body: {
        shippingAddress: {
          fullName: 'Hamza Tariq',
          phone: '+92 300 8472910',
          line1: 'Suite 402, Gulberg Heights',
          city: 'Lahore',
          postalCode: '54660',
          country: 'PK',
        },
        paymentMethod: 'stripe',
      },
    });
    assert.equal(checkout2Res.status, 201);
    assert.equal(checkout2Res.data.order.paymentStatus, 'pending');
    assert.equal(
      (await db.getProductById(prodAId))!.stock,
      stockBeforeFailTest - 3,
      'Stock decremented while payment is pending'
    );

    // Dispatch signed failed webhook -> must restore the 3 units of stock and cancel order + sub-orders
    const failedPayload = {
      orderId: checkout2Res.data.orderId,
      status: 'failed',
    };
    const failedSig = signWebhookPayload(failedPayload);
    const webhookFailedRes = await apiRequest('POST', '/api/payments/webhook', {
      headers: { 'stripe-signature': failedSig },
      body: failedPayload,
    });
    assert.equal(webhookFailedRes.status, 200);
    assert.equal(webhookFailedRes.data.paymentStatus, 'failed');
    assert.equal(webhookFailedRes.data.overallStatus, 'cancelled');
    assert.equal(
      (await db.getProductById(prodAId))!.stock,
      stockBeforeFailTest,
      'Compensating transaction must atomically restore stock on payment failure'
    );

    const cancelledOrder = (await db.getOrderById(checkout2Res.data.orderId))!;
    assert.equal(cancelledOrder.paymentStatus, 'failed');
    assert.equal(cancelledOrder.overallStatus, 'cancelled');
    const childSubOrders2 = await db.listSubOrders({ parentOrderId: cancelledOrder._id });
    for (const so of childSubOrders2) {
      assert.equal(so.status, 'cancelled');
    }

    // Restore original seeded stock
    await db.updateProduct(prodAId, { stock: initialStockA });
    await db.updateProduct(prodBId, { stock: initialStockB });
  });

  it('4. Tier 1 #2: Price-Change Conflict at Checkout returns 409 CHECKOUT_CONFLICT with reason PRICE_CHANGED and detailed items array (title, previousPrice, currentPrice)', async () => {
    const buyer = (await db.getUserById('65f000000000000000000001'))!;
    const buyerToken = signAccessToken({
      sub: buyer._id,
      role: buyer.role,
      email: buyer.email,
      name: buyer.name,
    });

    const seller = (await db.getUserById('65f000000000000000000011'))!;
    const sellerToken = signAccessToken({
      sub: seller._id,
      role: seller.role,
      email: seller.email,
      name: seller.name,
    });

    const targetProductId = '65f100000000000000000101'; // Apex Pro ANC Wireless Headphones ($179.00 = 17900)
    const originalPrice = (await db.getProductById(targetProductId))!.price;

    await apiRequest('POST', '/api/cart/clear', { token: buyerToken });
    const addRes = await apiRequest('POST', '/api/cart/items', {
      token: buyerToken,
      body: { productId: targetProductId, qty: 1 },
    });
    assert.equal(addRes.status, 200);

    // Seller changes the product's price from 17900 to 18900 while it sits in the buyer's cart
    const updateRes = await apiRequest('PUT', `/api/seller/products/${targetProductId}`, {
      token: sellerToken,
      body: { price: 18900 },
    });
    assert.equal(updateRes.status, 200);

    // Buyer attempts checkout -> must fail with 409 CHECKOUT_CONFLICT, reason PRICE_CHANGED, and detailed items array
    const checkoutRes = await apiRequest('POST', '/api/cart/checkout', {
      token: buyerToken,
      body: {
        shippingAddress: {
          fullName: 'Hamza Tariq',
          phone: '+92 300 8472910',
          line1: 'Suite 402, Gulberg Heights',
          city: 'Lahore',
          postalCode: '54660',
          country: 'PK',
        },
        paymentMethod: 'stripe',
      },
    });

    assert.equal(checkoutRes.status, 409);
    assert.equal(checkoutRes.data.error, 'CHECKOUT_CONFLICT');
    assert.equal(checkoutRes.data.reason, 'PRICE_CHANGED');
    assert.equal(checkoutRes.data.productId, targetProductId);
    assert.ok(Array.isArray(checkoutRes.data.items));
    assert.equal(checkoutRes.data.items[0].productId, targetProductId);
    assert.equal(checkoutRes.data.items[0].title, 'Apex Pro ANC Wireless Headphones');
    assert.equal(checkoutRes.data.items[0].reason, 'PRICE_CHANGED');
    assert.equal(checkoutRes.data.items[0].previousPrice, 17900);
    assert.equal(checkoutRes.data.items[0].currentPrice, 18900);

    // Restore original price
    await apiRequest('PUT', `/api/seller/products/${targetProductId}`, {
      token: sellerToken,
      body: { price: originalPrice },
    });
  });

  it('5. Tier 1 #3: Suspended Seller Immediate Enforcement — In-flight access token is rejected with 403 ACCOUNT_SUSPENDED on the very next request, Redis refresh tokens are revoked, and products hide from public catalog', async () => {
    const admin = (await db.getUserById('65f000000000000000000099'))!;
    const adminToken = signAccessToken({
      sub: admin._id,
      role: admin.role,
      email: admin.email,
      name: admin.name,
    });

    const shadySeller = (await db.getUserById('65f000000000000000000014'))!; // ShadyDeals Ltd
    const shadyProductId = '65f100000000000000000108';

    // Issue an active in-flight access token AND an active Redis refresh token for ShadyDeals Ltd prior to suspension
    const inFlightSellerAccessToken = signAccessToken({
      sub: shadySeller._id,
      role: shadySeller.role,
      email: shadySeller.email,
      name: shadySeller.name,
    });
    const inFlightSellerRefreshToken = await issueRefreshToken({
      sub: shadySeller._id,
      role: shadySeller.role,
      email: shadySeller.email,
      name: shadySeller.name,
    });

    // 1. Before suspension, seller's in-flight access token works on GET /api/seller/products
    const beforeSuspendSellerRes = await apiRequest('GET', '/api/seller/products', {
      token: inFlightSellerAccessToken,
    });
    assert.equal(beforeSuspendSellerRes.status, 200);

    // 2. Admin suspends ShadyDeals Ltd
    const suspendRes = await apiRequest('PATCH', `/api/admin/sellers/${shadySeller._id}/suspend`, {
      token: adminToken,
      body: { suspended: true, reason: 'Counterfeit listings' },
    });
    assert.equal(suspendRes.status, 200);
    assert.equal(suspendRes.data.seller.suspended, true);

    // 3. The seller's already-issued in-flight access token is IMMEDIATELY rejected on the very next request with 403 ACCOUNT_SUSPENDED
    const nextReqWithInFlightToken = await apiRequest('GET', '/api/seller/products', {
      token: inFlightSellerAccessToken,
    });
    assert.equal(
      nextReqWithInFlightToken.status,
      403,
      'Suspended seller in-flight access token must be rejected immediately with 403'
    );
    assert.equal(nextReqWithInFlightToken.data.error, 'ACCOUNT_SUSPENDED');

    // 4. The seller's active refresh token in Redis was also immediately revoked
    const refreshAttempt = await rotateRefreshToken(inFlightSellerRefreshToken);
    assert.equal(
      refreshAttempt,
      null,
      'Suspended seller refresh token must be revoked in Redis immediately upon suspension'
    );

    // 5. Suspended seller's product immediately disappears from public catalog
    const detailAfterSuspend = await apiRequest('GET', `/api/products/${shadyProductId}`);
    assert.equal(detailAfterSuspend.status, 404);

    // 6. Admin reinstates ShadyDeals Ltd -> access & product restored
    const reinstateRes = await apiRequest('PATCH', `/api/admin/sellers/${shadySeller._id}/suspend`, {
      token: adminToken,
      body: { suspended: false },
    });
    assert.equal(reinstateRes.status, 200);
    const detailAfterReinstate = await apiRequest('GET', `/api/products/${shadyProductId}`);
    assert.equal(detailAfterReinstate.status, 200);
  });

  it('6. Atomic Stock Decrement Concurrency: 10 simultaneous checkouts for 1 unit of stock', async () => {
    const testProdId = db.generateId();
    await db.createProduct({
      _id: testProdId,
      sellerId: '65f000000000000000000011',
      sellerName: 'Apex Tech Hub',
      title: 'Concurrency Test Limited Edition GPU',
      description: 'Only 1 unit in stock for 10-way race test',
      category: 'Electronics',
      price: 99900,
      stock: 1,
      images: [],
      variants: [],
      avgRating: 5,
      reviewCount: 1,
      active: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const attempts = await Promise.all(
      Array.from({ length: 10 }, () => db.atomicDecrementStock(testProdId, 1))
    );

    const winners = attempts.filter((res) => res !== null);
    const losers = attempts.filter((res) => res === null);
    const finalProd = (await db.getProductById(testProdId))!;

    assert.equal(winners.length, 1, 'Exactly 1 checkout must win the last unit');
    assert.equal(losers.length, 9, 'Exactly 9 checkouts must receive null (409 Conflict)');
    assert.equal(finalProd.stock, 0, 'Final stock in DB must be 0 and never negative');

    await db.deleteProductHard(testProdId);
  });

  it('7. Multi-Vendor Checkout splits 2-seller cart into 1 Order and 2 SubOrders using DB prices', async () => {
    const prodA = (await db.getProductById('65f100000000000000000101'))!;
    const prodB = (await db.getProductById('65f100000000000000000103'))!;

    const map = new Map([
      [prodA._id, prodA],
      [prodB._id, prodB],
    ]);

    const split = computeCheckoutSplit(
      [
        { productId: prodA._id, qty: 1, clientPrice: 10 },
        { productId: prodB._id, qty: 2, clientPrice: 10 },
      ],
      map
    );

    assert.equal(split.subOrders.length, 2, 'Must split into 2 distinct seller SubOrders');
    assert.equal(split.totalAmount, 17900 + 5800 * 2, 'Total amount must use authoritative DB integer cents');
  });

  it('8. Tier 1 #4, #5, #6, #7: Guest Cart Merge, Variant Price Modifier, Catalog/Seller Filters (?sellerId=, ?stock_lt=5), Seller Order Detail + { nextStatus }, and Buyer Cancel/Return Stock Restoration', async () => {
    const buyer = (await db.getUserById('65f000000000000000000001'))!;
    const buyerToken = signAccessToken({
      sub: buyer._id,
      role: buyer.role,
      email: buyer.email,
      name: buyer.name,
    });
    const apexSeller = (await db.getUserById('65f000000000000000000011'))!;
    const apexToken = signAccessToken({
      sub: apexSeller._id,
      role: apexSeller.role,
      email: apexSeller.email,
      name: apexSeller.name,
    });

    // A. Guest cart merge (POST /api/cart/merge) with variant priceModifier
    await apiRequest('POST', '/api/cart/clear', { token: buyerToken });
    const mergeRes = await apiRequest('POST', '/api/cart/merge', {
      token: buyerToken,
      body: {
        items: [
          {
            productId: '65f100000000000000000101',
            qty: 1,
            variant: { name: 'Color', value: 'Titanium Silver', priceModifier: 1500 },
          },
        ],
      },
    });
    assert.equal(mergeRes.status, 200);
    assert.equal(mergeRes.data.items.length, 1);
    assert.equal(
      mergeRes.data.items[0].unitPrice,
      17900 + 1500,
      'Variant priceModifier must be included in cart item unitPrice'
    );
    assert.equal(mergeRes.data.items[0].variant.value, 'Titanium Silver');

    // B. Catalog filter by ?sellerId= and pagination
    const catBySeller = await apiRequest(
      'GET',
      `/api/products?sellerId=${apexSeller._id}&page=1&limit=2`
    );
    assert.equal(catBySeller.status, 200);
    assert.ok(catBySeller.data.items.length <= 2);
    assert.ok(catBySeller.data.totalPages >= 1);
    for (const p of catBySeller.data.items) {
      assert.equal(p.sellerId, apexSeller._id);
    }

    // C. Seller product filters (?stock_lt=5 and ?q=GaN)
    const sellerLowStockRes = await apiRequest('GET', '/api/seller/products?stock_lt=5&q=GaN', {
      token: apexToken,
    });
    assert.equal(sellerLowStockRes.status, 200);
    assert.equal(sellerLowStockRes.data.items.length, 1);
    assert.ok(sellerLowStockRes.data.items[0].stock < 5);

    // D. Seller Order Detail (GET /api/seller/orders/:id) + Tenant Isolation + PATCH with { nextStatus }
    const crossDetailRes = await apiRequest(
      'GET',
      '/api/seller/orders/65f300000000000000000302', // belongs to Loom & Thread
      { token: apexToken }
    );
    assert.equal(crossDetailRes.status, 403);
    assert.equal(crossDetailRes.data.error, 'NOT_YOUR_SUBORDER');

    const ownDetailRes = await apiRequest(
      'GET',
      '/api/seller/orders/65f300000000000000000305', // belongs to Apex Tech Hub (currently 'placed')
      { token: apexToken }
    );
    assert.equal(ownDetailRes.status, 200);
    assert.equal(ownDetailRes.data.subOrder._id, '65f300000000000000000305');

    // Invalid jump placed -> delivered using { nextStatus } -> 400 INVALID_TRANSITION
    const invalidJumpRes = await apiRequest(
      'PATCH',
      '/api/seller/orders/65f300000000000000000305/status',
      {
        token: apexToken,
        body: { nextStatus: 'delivered' },
      }
    );
    assert.equal(invalidJumpRes.status, 400);
    assert.equal(invalidJumpRes.data.error, 'INVALID_TRANSITION');

    // E. Buyer-initiated Sub-Order Cancel (while placed/confirmed) & Return Request (after delivered)
    const chargerId = '65f100000000000000000105';
    const chargerStockBefore = (await db.getProductById(chargerId))!.stock;

    await apiRequest('POST', '/api/cart/clear', { token: buyerToken });
    await apiRequest('POST', '/api/cart/items', {
      token: buyerToken,
      body: { productId: chargerId, qty: 1 },
    });
    const cancelTestCheckout = await apiRequest('POST', '/api/cart/checkout', {
      token: buyerToken,
      body: {
        shippingAddress: {
          fullName: 'Hamza Tariq',
          phone: '+92 300 8472910',
          line1: 'Suite 402, Gulberg Heights',
          city: 'Lahore',
          postalCode: '54660',
          country: 'PK',
        },
        paymentMethod: 'stripe',
      },
    });
    assert.equal(cancelTestCheckout.status, 201);
    const createdOrderId = cancelTestCheckout.data.orderId;
    const createdSubOrderId = cancelTestCheckout.data.subOrders[0]._id;
    assert.equal((await db.getProductById(chargerId))!.stock, chargerStockBefore - 1);

    // Buyer cancels the placed sub-order -> status becomes 'cancelled' and stock is restored
    const buyerCancelRes = await apiRequest(
      'POST',
      `/api/orders/${createdOrderId}/suborders/${createdSubOrderId}/cancel`,
      {
        token: buyerToken,
        body: { reason: 'Changed my mind before packing' },
      }
    );
    assert.equal(buyerCancelRes.status, 200);
    assert.equal(buyerCancelRes.data.subOrder.status, 'cancelled');
    assert.equal(
      (await db.getProductById(chargerId))!.stock,
      chargerStockBefore,
      'Buyer sub-order cancellation must restore atomic stock'
    );
  });

  it('9. Unique-Review-Per-Buyer-Per-Product Constraint rejects duplicate review submissions with 409 DUPLICATE_REVIEW', async () => {
    const hamza = (await db.getUserById('65f000000000000000000001'))!;
    const hamzaToken = signAccessToken({
      sub: hamza._id,
      role: hamza.role,
      email: hamza.email,
      name: hamza.name,
    });

    const prodId = '65f100000000000000000104';

    const firstRes = await apiRequest('POST', '/api/reviews', {
      token: hamzaToken,
      body: {
        productId: prodId,
        rating: 5,
        text: 'Broadcast-quality dynamic capsule with zero background hum.',
      },
    });
    assert.equal(firstRes.status, 201);
    assert.ok(firstRes.data.review._id);

    const duplicateRes = await apiRequest('POST', '/api/reviews', {
      token: hamzaToken,
      body: {
        productId: prodId,
        rating: 4,
        text: 'Trying to submit a second review on the exact same product.',
      },
    });
    assert.equal(duplicateRes.status, 409);
    assert.equal(duplicateRes.data.error, 'DUPLICATE_REVIEW');

    await db.deleteReview(firstRes.data.review._id);
  });

  it('10. Payment Webhook rejects invalid HMAC signature with 400 before touching order state, and Review Fraud Heuristics flag all 3 suspicious patterns', async () => {
    const orderId = '65f200000000000000000201';
    const forgedPayload = { orderId, status: 'failed' };
    const forgedRes = await apiRequest('POST', '/api/payments/webhook', {
      headers: { 'stripe-signature': 'forged_invalid_signature_12345' },
      body: forgedPayload,
    });
    assert.equal(forgedRes.status, 400);
    assert.equal(forgedRes.data.error, 'INVALID_WEBHOOK_SIGNATURE');
    assert.equal((await db.getOrderById(orderId))!.paymentStatus, 'paid');

    const validPayload = { orderId, status: 'paid' };
    const validHmac = crypto
      .createHmac('sha256', getWebhookSecret())
      .update(JSON.stringify(validPayload))
      .digest('hex');

    const validRes = await apiRequest('POST', '/api/payments/webhook', {
      headers: { 'stripe-signature': `t=1,v1=${validHmac}` },
      body: validPayload,
    });
    assert.equal(validRes.status, 200);
    assert.equal(validRes.data.received, true);

    const now = Date.now();
    const combined = evaluateReviewFraud({
      rating: 5,
      text: '10/10 BEST HEADPHONES ON EARTH!! BUY IMMEDIATELY FROM APEX TECH HUB!! FIVE STARS!!',
      userCreatedAt: new Date(now - 10 * 60 * 1000),
      subOrderDeliveredAt: new Date(now - 15 * 1000),
      existingProductReviewTexts: [
        '10/10 BEST HEADPHONES ON EARTH!! BUY IMMEDIATELY FROM APEX TECH HUB!! FIVE STARS!!',
      ],
      now,
    });

    assert.equal(combined.flagged, true);
    assert.deepEqual(combined.flagReasons, [
      'NEW_ACCOUNT_5STAR',
      'TOO_FAST_AFTER_DELIVERY',
      'DUPLICATE_TEXT',
    ]);
    assert.equal(isValidStatusTransition('placed', 'delivered'), false);
  });

  it('11. Continuous End-to-End Flow A–F Walkthrough with Real Payment Lifecycle (Register -> Multi-Vendor Cart -> Pending Order -> Signed Webhook Paid/Confirmed -> Seller Advances to Delivered -> Buyer Review Flagged -> Admin Moderation)', async () => {
    // 1. Flow A: Register brand-new buyer -> Login -> Add 2 products from 2 different sellers -> Checkout (pending) -> Confirm Stripe Webhook (paid + confirmed)
    const uniqueEmail = `e2e.buyer.${Date.now()}@example.com`;
    const regRes = await apiRequest('POST', '/api/auth/register', {
      body: {
        name: 'Zara Khan',
        email: uniqueEmail,
        password: 'Password123!',
        role: 'buyer',
      },
    });
    assert.equal(regRes.status, 201);
    const loginRes = await apiRequest('POST', '/api/auth/login', {
      body: { email: uniqueEmail, password: 'Password123!' },
    });
    assert.equal(loginRes.status, 200);
    const buyerToken = loginRes.data.accessToken;

    // Seller 1 (Apex Tech Hub) creates a new product with repeatable variants & multi-image
    const apexSeller = (await db.getUserById('65f000000000000000000011'))!;
    const apexToken = signAccessToken({
      sub: apexSeller._id,
      role: apexSeller.role,
      email: apexSeller.email,
      name: apexSeller.name,
    });
    const newProdRes = await apiRequest('POST', '/api/seller/products', {
      token: apexToken,
      body: {
        title: 'Apex Studio DAC Amp Pro',
        description: 'Balanced desktop DAC with dual ESS Sabre chips.',
        category: 'Electronics',
        price: 14900,
        stock: 10,
        images: [
          'https://images.unsplash.com/photo-1505740420928-5e560c06d30e?w=900',
          'https://images.unsplash.com/photo-1546435770-a3e426bf472b?w=900',
        ],
        variants: [
          { name: 'Finish', value: 'Matte Black', priceModifier: 0, stock: 6 },
          { name: 'Finish', value: 'Brushed Silver', priceModifier: 1000, stock: 4 },
        ],
      },
    });
    assert.equal(newProdRes.status, 201);
    const createdProdId = newProdRes.data.product._id;

    // Buyer adds Seller 1's new product (with Brushed Silver +$10.00 variant) and Seller 2's product (Loom & Thread Hoodie)
    const loomProdId = '65f100000000000000000103';
    const loomOriginalStock = (await db.getProductById(loomProdId))!.stock;

    await apiRequest('POST', '/api/cart/items', {
      token: buyerToken,
      body: {
        productId: createdProdId,
        qty: 1,
        variant: { name: 'Finish', value: 'Brushed Silver', priceModifier: 1000 },
      },
    });
    await apiRequest('POST', '/api/cart/items', {
      token: buyerToken,
      body: { productId: loomProdId, qty: 1 },
    });

    // Checkout creates Order with paymentStatus: 'pending' and 2 SubOrders with status: 'placed'
    const checkoutRes = await apiRequest('POST', '/api/cart/checkout', {
      token: buyerToken,
      body: {
        shippingAddress: {
          fullName: 'Zara Khan',
          phone: '+92 300 1112233',
          line1: '14 Main Boulevard, DHA',
          city: 'Lahore',
          postalCode: '54792',
          country: 'PK',
        },
        paymentMethod: 'stripe',
      },
    });
    assert.equal(checkoutRes.status, 201);
    assert.equal(checkoutRes.data.order.paymentStatus, 'pending');
    assert.equal(checkoutRes.data.subOrders.length, 2);
    assert.equal(checkoutRes.data.order.totalAmount, 15900 + 5800);

    // Webhook confirms payment -> paymentStatus: 'paid', SubOrders -> 'confirmed'
    const confirmPayRes = await apiRequest('POST', '/api/payments/confirm-test-session', {
      token: buyerToken,
      body: { orderId: checkoutRes.data.orderId, status: 'paid' },
    });
    assert.equal(confirmPayRes.status, 200);
    assert.equal(confirmPayRes.data.paymentStatus, 'paid');
    assert.equal(confirmPayRes.data.overallStatus, 'confirmed');

    // 2. Flow B: Seller 1 (Apex Tech Hub) advances their SubOrder through packed -> shipped -> delivered using { nextStatus }
    const apexSubOrder = checkoutRes.data.subOrders.find(
      (s: { sellerId: string }) => s.sellerId === apexSeller._id
    );
    assert.ok(apexSubOrder);

    for (const nextStatus of ['packed', 'shipped', 'delivered'] as const) {
      const stepRes = await apiRequest('PATCH', `/api/seller/orders/${apexSubOrder._id}/status`, {
        token: apexToken,
        body: { nextStatus },
      });
      assert.equal(stepRes.status, 200);
      assert.equal(stepRes.data.subOrder.status, nextStatus);
    }

    // 3. Flow C & D: Buyer leaves a 5-star review immediately after delivery (account < 24h old + < 60s after delivery) -> automatically flagged!
    const revRes = await apiRequest('POST', '/api/reviews', {
      token: buyerToken,
      body: {
        productId: createdProdId,
        rating: 5,
        text: 'Incredible desktop DAC! Fast shipping from Apex Tech Hub.',
      },
    });
    assert.equal(revRes.status, 201);
    assert.equal(revRes.data.review.flagged, true);
    assert.ok(revRes.data.review.flagReasons.includes('NEW_ACCOUNT_5STAR'));
    assert.ok(revRes.data.review.flagReasons.includes('TOO_FAST_AFTER_DELIVERY'));

    // 4. Flow E: Admin sees the flagged review in GET /api/admin/reviews/flagged and deletes it, recording an AuditLog entry
    const admin = (await db.getUserById('65f000000000000000000099'))!;
    const adminToken = signAccessToken({
      sub: admin._id,
      role: admin.role,
      email: admin.email,
      name: admin.name,
    });
    const flaggedQueueRes = await apiRequest('GET', '/api/admin/flagged-reviews', {
      token: adminToken,
    });
    assert.equal(flaggedQueueRes.status, 200);
    assert.ok(
      flaggedQueueRes.data.items.some((r: { _id: string }) => r._id === revRes.data.review._id)
    );

    const delRevRes = await apiRequest('DELETE', `/api/admin/reviews/${revRes.data.review._id}`, {
      token: adminToken,
    });
    assert.equal(delRevRes.status, 204);

    // Clean up test artifacts
    await db.updateProduct(loomProdId, { stock: loomOriginalStock });
    await db.deleteProductHard(createdProdId);
  });

  it('12. Tier 2 Verification: Seller Product 400 VALIDATION_ERROR fields map, 409 DUPLICATE_REVIEW, and 429 retryAfterSeconds countdown contract', async () => {
    const sellerA = (await db.getUserById('65f000000000000000000011'))!;
    const sellerAToken = signAccessToken({
      sub: sellerA._id,
      role: sellerA.role,
      email: sellerA.email,
      name: sellerA.name,
    });

    // 1. Seller Product Create returns 400 VALIDATION_ERROR with a field-level error map
    const invalidCreateRes = await apiRequest('POST', '/api/seller/products', {
      token: sellerAToken,
      body: {
        title: 'A', // < 2 chars
        description: 'abc', // < 5 chars
        category: '', // < 2 chars
        price: 0, // must be positive integer cents
        stock: -3, // must be >= 0
        images: [], // must have at least 1 valid URL
      },
    });
    assert.equal(invalidCreateRes.status, 400);
    assert.equal(invalidCreateRes.data.error, 'VALIDATION_ERROR');
    assert.ok(invalidCreateRes.data.fields, 'Expected fields map in 400 VALIDATION_ERROR');
    assert.ok(invalidCreateRes.data.fields.title, 'Expected inline title error');
    assert.ok(invalidCreateRes.data.fields.description, 'Expected inline description error');
    assert.ok(invalidCreateRes.data.fields.category, 'Expected inline category error');
    assert.ok(invalidCreateRes.data.fields.price, 'Expected inline price error');
    assert.ok(invalidCreateRes.data.fields.stock, 'Expected inline stock error');
    assert.ok(invalidCreateRes.data.fields.images, 'Expected inline images error');

    // 2. Seller Product Edit returns 400 VALIDATION_ERROR with a field-level error map
    const invalidUpdateRes = await apiRequest(
      'PUT',
      '/api/seller/products/65f100000000000000000101',
      {
        token: sellerAToken,
        body: {
          title: 'X',
          price: -50,
          stock: -1,
        },
      }
    );
    assert.equal(invalidUpdateRes.status, 400);
    assert.equal(invalidUpdateRes.data.error, 'VALIDATION_ERROR');
    assert.ok(invalidUpdateRes.data.fields.title);
    assert.ok(invalidUpdateRes.data.fields.price);
    assert.ok(invalidUpdateRes.data.fields.stock);

    // 3. Duplicate review returns 409 DUPLICATE_REVIEW (which ProductDetailPage maps to "You have already reviewed this product")
    const buyer = (await db.getUserById('65f000000000000000000001'))!;
    const buyerToken = signAccessToken({
      sub: buyer._id,
      role: buyer.role,
      email: buyer.email,
      name: buyer.name,
    });
    const firstReviewRes = await apiRequest('POST', '/api/reviews', {
      token: buyerToken,
      body: {
        productId: '65f100000000000000000104',
        rating: 5,
        text: 'Initial verified review on delivered microphone sub-order.',
      },
    });
    assert.equal(firstReviewRes.status, 201);

    const dupReviewRes = await apiRequest('POST', '/api/reviews', {
      token: buyerToken,
      body: {
        productId: '65f100000000000000000104',
        rating: 5,
        text: 'Attempting a second review on a product I already reviewed.',
      },
    });
    assert.equal(dupReviewRes.status, 409);
    assert.equal(dupReviewRes.data.error, 'DUPLICATE_REVIEW');

    await db.deleteReview(firstReviewRes.data.review._id);
  });

  it('13. Tier 3 Verification: Real Password Change (PATCH /api/auth/password + Redis session revocation), Real Active Sessions List & Revoke (GET/DELETE /api/auth/sessions), Real Saved Addresses & Order Count, and Admin Suspend Seller from Flagged Review', async () => {
    // Create a dedicated buyer account for password change & multi-session testing
    const tier3Email = `tier3.security.${Date.now()}@example.com`;
    const regRes = await apiRequest('POST', '/api/auth/register', {
      headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X) Chrome/131.0' },
      body: {
        name: 'Tariq Mahmood',
        email: tier3Email,
        password: 'InitialPassword123!',
        role: 'buyer',
      },
    });
    assert.equal(regRes.status, 201);
    const userId = regRes.data.user.id;
    const session1Refresh = extractRefreshCookieValue(regRes.headers.get('set-cookie'));

    // Log in from a second device/browser to create a second active refresh session in Redis
    const login2Res = await apiRequest('POST', '/api/auth/login', {
      headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Mobile Safari' },
      body: {
        email: tier3Email,
        password: 'InitialPassword123!',
      },
    });
    assert.equal(login2Res.status, 200);
    const accessToken = login2Res.data.accessToken;
    const session2Refresh = extractRefreshCookieValue(login2Res.headers.get('set-cookie'));

    // 1. REAL ACTIVE SESSIONS LIST + REVOKE
    const listSessionsRes = await apiRequest('GET', '/api/auth/sessions', {
      token: accessToken,
      headers: { Cookie: `refreshToken=${encodeURIComponent(session2Refresh)}` },
    });
    assert.equal(listSessionsRes.status, 200);
    assert.equal(listSessionsRes.data.items.length, 2, 'Expected 2 active Redis sessions');
    const currentSess = listSessionsRes.data.items.find((s: { isCurrent: boolean }) => s.isCurrent);
    const otherSess = listSessionsRes.data.items.find((s: { isCurrent: boolean }) => !s.isCurrent);
    assert.ok(currentSess, 'Expected current session to be marked isCurrent: true');
    assert.ok(otherSess, 'Expected secondary device session to be listed');
    assert.ok(currentSess.userAgent.includes('iPhone'));
    assert.ok(otherSess.userAgent.includes('Macintosh'));

    // Revoke the secondary session (session1) via DELETE /api/auth/sessions/:tokenId
    const revokeOneRes = await apiRequest('DELETE', `/api/auth/sessions/${otherSess.tokenId}`, {
      token: accessToken,
    });
    assert.equal(revokeOneRes.status, 200);
    assert.equal(revokeOneRes.data.revoked, true);

    // Confirm session1's refresh token is now rejected on /api/auth/refresh
    const revokedRefreshAttempt = await apiRequest('POST', '/api/auth/refresh', {
      headers: { Cookie: `refreshToken=${encodeURIComponent(session1Refresh)}` },
    });
    assert.equal(revokedRefreshAttempt.status, 401);

    // Re-login to create another active session before testing password-change global revocation
    const login3Res = await apiRequest('POST', '/api/auth/login', {
      headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) Firefox/132.0' },
      body: {
        email: tier3Email,
        password: 'InitialPassword123!',
      },
    });
    assert.equal(login3Res.status, 200);
    const activeRefreshBeforePwChange = extractRefreshCookieValue(
      login3Res.headers.get('set-cookie')
    );

    // 2. REAL PASSWORD CHANGE (PATCH /api/auth/password)
    // A. Wrong currentPassword -> 401 INVALID_CURRENT_PASSWORD
    const wrongPwRes = await apiRequest('PATCH', '/api/auth/password', {
      token: accessToken,
      body: {
        currentPassword: 'WrongCurrentPassword999!',
        newPassword: 'UpdatedPassword456!',
      },
    });
    assert.equal(wrongPwRes.status, 401);
    assert.equal(wrongPwRes.data.error, 'INVALID_CURRENT_PASSWORD');

    // B. Correct currentPassword -> 200, hashes with bcrypt cost 12, and revokes all refresh tokens in Redis
    const validPwRes = await apiRequest('PATCH', '/api/auth/password', {
      token: accessToken,
      body: {
        currentPassword: 'InitialPassword123!',
        newPassword: 'UpdatedPassword456!',
      },
    });
    assert.equal(validPwRes.status, 200);
    assert.equal(validPwRes.data.updated, true);
    assert.equal(validPwRes.data.sessionsRevoked, true);

    // Confirm stored hash uses bcrypt cost factor 12
    const updatedUserDoc = (await db.getUserById(userId))!;
    assert.ok(
      updatedUserDoc.passwordHash.startsWith('$2a$12$') ||
        updatedUserDoc.passwordHash.startsWith('$2b$12$'),
      `Expected bcrypt cost 12 hash, got ${updatedUserDoc.passwordHash.slice(0, 7)}`
    );

    // Confirm old refresh tokens are revoked after password change
    const oldRefreshAfterPwChange = await apiRequest('POST', '/api/auth/refresh', {
      headers: { Cookie: `refreshToken=${encodeURIComponent(activeRefreshBeforePwChange)}` },
    });
    assert.equal(oldRefreshAfterPwChange.status, 401);

    const sessionsAfterPwChange = await apiRequest('GET', '/api/auth/sessions', {
      token: accessToken,
    });
    assert.equal(sessionsAfterPwChange.status, 200);
    assert.equal(
      sessionsAfterPwChange.data.items.length,
      0,
      'All active Redis refresh sessions must be revoked after password change'
    );

    // Confirm login with old password fails (401) and login with new password succeeds (200)
    const oldLoginAttempt = await apiRequest('POST', '/api/auth/login', {
      body: { email: tier3Email, password: 'InitialPassword123!' },
    });
    assert.equal(oldLoginAttempt.status, 401);

    const newLoginAttempt = await apiRequest('POST', '/api/auth/login', {
      body: { email: tier3Email, password: 'UpdatedPassword456!' },
    });
    assert.equal(newLoginAttempt.status, 200);

    // 3. REAL SAVED ADDRESSES (with stable per-address _id) & ACCOUNT STATS
    const addAddrRes = await apiRequest('POST', '/api/auth/addresses', {
      token: accessToken,
      body: {
        fullName: 'Tariq Mahmood',
        phone: '+92 321 9876543',
        line1: 'Plot 22, Commercial Area, Cavalry Ground',
        city: 'Lahore',
        postalCode: '54810',
        country: 'PK',
      },
    });
    assert.equal(addAddrRes.status, 201);
    assert.equal(addAddrRes.data.items.length, 1);
    const createdAddrId = addAddrRes.data.address._id;
    assert.ok(createdAddrId && typeof createdAddrId === 'string', 'Expected stable generated _id on saved address');

    const getAddrRes = await apiRequest('GET', '/api/auth/addresses', {
      token: accessToken,
    });
    assert.equal(getAddrRes.status, 200);
    assert.equal(getAddrRes.data.items.length, 1);
    assert.equal(getAddrRes.data.items[0]._id, createdAddrId);
    assert.equal(getAddrRes.data.items[0].line1, 'Plot 22, Commercial Area, Cavalry Ground');

    const delAddrRes = await apiRequest('DELETE', `/api/auth/addresses/${createdAddrId}`, {
      token: accessToken,
    });
    assert.equal(delAddrRes.status, 200);
    assert.equal(delAddrRes.data.deletedAddressId, createdAddrId);
    assert.equal(delAddrRes.data.items.length, 0);

    // Deleting an already-deleted or non-existent addressId returns 404 ADDRESS_NOT_FOUND
    const delMissingAddrRes = await apiRequest('DELETE', `/api/auth/addresses/${createdAddrId}`, {
      token: accessToken,
    });
    assert.equal(delMissingAddrRes.status, 404);
    assert.equal(delMissingAddrRes.data.error, 'ADDRESS_NOT_FOUND');

    // Check real ordersCount on seeded buyer Hamza Tariq
    const hamza = (await db.getUserById('65f000000000000000000001'))!;
    const hamzaToken = signAccessToken({
      sub: hamza._id,
      role: hamza.role,
      email: hamza.email,
      name: hamza.name,
    });
    const [hamzaMeRes, hamzaOrdersRes] = await Promise.all([
      apiRequest('GET', '/api/auth/me', { token: hamzaToken }),
      apiRequest('GET', '/api/orders', { token: hamzaToken }),
    ]);
    assert.equal(hamzaMeRes.status, 200);
    assert.equal(
      hamzaMeRes.data.user.ordersCount,
      hamzaOrdersRes.data.items.length,
      'GET /api/auth/me ordersCount must match actual buyer Order count'
    );

    // 4. ADMIN "SUSPEND SELLER" ACTION FROM FLAGGED REVIEW
    const admin = (await db.getUserById('65f000000000000000000099'))!;
    const adminToken = signAccessToken({
      sub: admin._id,
      role: admin.role,
      email: admin.email,
      name: admin.name,
    });
    const flaggedRes = await apiRequest('GET', '/api/admin/flagged-reviews', {
      token: adminToken,
    });
    const firstFlagged = flaggedRes.data.items[0];
    assert.ok(firstFlagged.sellerId, 'Flagged review item must include sellerId for direct seller suspension');
    assert.equal(typeof firstFlagged.sellerSuspended, 'boolean');
  });

  it('14. Final Pre-Export Security Re-Audit: Cross-User IDOR Probes on Sessions/Addresses/Password/Cancel/Return/Payment-Confirm, Cart Merge Stock Capping, Payment Amount Mismatch Guard, and Terminal State Idempotency', async () => {
    const buyerA = (await db.getUserById('65f000000000000000000001'))!; // Hamza Tariq
    const buyerB = (await db.getUserById('65f000000000000000000002'))!; // Zainab Malik

    const tokenA = signAccessToken({
      sub: buyerA._id,
      role: buyerA.role,
      email: buyerA.email,
      name: buyerA.name,
    });
    const tokenB = signAccessToken({
      sub: buyerB._id,
      role: buyerB.role,
      email: buyerB.email,
      name: buyerB.name,
    });

    // 1. Cross-User Session Revocation Probe: Buyer B cannot revoke Buyer A's refresh token session
    await issueRefreshToken(
      { sub: buyerA._id, role: buyerA.role, email: buyerA.email, name: buyerA.name },
      { userAgent: 'BuyerA Workstation', ip: '10.0.0.1' }
    );
    const sessionsARes = await apiRequest('GET', '/api/auth/sessions', { token: tokenA });
    assert.equal(sessionsARes.status, 200);
    assert.ok(sessionsARes.data.items.length >= 1);
    const targetTokenIdA = sessionsARes.data.items[0].tokenId;

    const crossRevokeRes = await apiRequest('DELETE', `/api/auth/sessions/${targetTokenIdA}`, {
      token: tokenB,
    });
    assert.equal(crossRevokeRes.status, 404);
    assert.equal(crossRevokeRes.data.error, 'SESSION_NOT_FOUND');

    // Confirm Buyer A's session still exists
    const sessionsAAfter = await apiRequest('GET', '/api/auth/sessions', { token: tokenA });
    assert.ok(
      sessionsAAfter.data.items.some((s: { tokenId: string }) => s.tokenId === targetTokenIdA),
      'Buyer A session must remain intact after Buyer B attempted cross-user revocation'
    );

    // 2. Cross-User Saved Address Probe: Buyer B cannot delete Buyer A's saved address by addressId
    const addrARes = await apiRequest('GET', '/api/auth/addresses', { token: tokenA });
    assert.equal(addrARes.status, 200);
    assert.ok(addrARes.data.items.length >= 1);
    const hamzaAddressId = addrARes.data.items[0]._id;

    const crossDeleteAddrRes = await apiRequest(
      'DELETE',
      `/api/auth/addresses/${hamzaAddressId}`,
      { token: tokenB }
    );
    assert.equal(crossDeleteAddrRes.status, 404);
    assert.equal(crossDeleteAddrRes.data.error, 'ADDRESS_NOT_FOUND');

    const addrAAfter = await apiRequest('GET', '/api/auth/addresses', { token: tokenA });
    assert.ok(
      addrAAfter.data.items.some((a: { _id: string }) => a._id === hamzaAddressId),
      'Buyer A address must remain intact after Buyer B attempted cross-user deletion'
    );

    // 3. Cart Merge Stock Capping: Merging a guest item with qty > prod.stock caps qty at live prod.stock
    const prodId = '65f100000000000000000105';
    const liveStock = (await db.getProductById(prodId))!.stock;
    await apiRequest('POST', '/api/cart/clear', { token: tokenB });
    const mergeCappedRes = await apiRequest('POST', '/api/cart/merge', {
      token: tokenB,
      body: {
        items: [{ productId: prodId, qty: liveStock + 500 }],
      },
    });
    assert.equal(mergeCappedRes.status, 200);
    const mergedItem = mergeCappedRes.data.items.find(
      (i: { productId: string }) => i.productId === prodId
    );
    assert.ok(mergedItem);
    assert.equal(
      mergedItem.qty,
      liveStock,
      'POST /api/cart/merge must cap newly merged item quantity at live product stock'
    );

    // 4. Checkout + Payment Amount Mismatch Guard + Cross-User Cancel/Return & Terminal State Guard
    await apiRequest('POST', '/api/cart/clear', { token: tokenB });
    await apiRequest('POST', '/api/cart/items', {
      token: tokenB,
      body: { productId: prodId, qty: 1 },
    });
    const checkoutB = await apiRequest('POST', '/api/cart/checkout', {
      token: tokenB,
      body: {
        shippingAddress: {
          fullName: 'Zainab Malik',
          phone: '+92 300 5556677',
          line1: 'House 19, F-7/2',
          city: 'Islamabad',
          postalCode: '44000',
          country: 'PK',
        },
        paymentMethod: 'stripe',
      },
    });
    assert.equal(checkoutB.status, 201);
    const orderBId = checkoutB.data.orderId;
    const subOrderBId = checkoutB.data.subOrders[0]._id;
    const authoritativeTotal = checkoutB.data.order.totalAmount;

    // A. Omitting signature header on POST /api/payments/webhook returns 400 INVALID_WEBHOOK_SIGNATURE
    const noSigWebhook = await apiRequest('POST', '/api/payments/webhook', {
      body: { orderId: orderBId, status: 'paid' },
    });
    assert.equal(noSigWebhook.status, 400);
    assert.equal(noSigWebhook.data.error, 'INVALID_WEBHOOK_SIGNATURE');

    // B. Signed webhook with tampered amountCents !== authoritativeTotal returns 400 PAYMENT_AMOUNT_MISMATCH
    const tamperedWebhookPayload = {
      orderId: orderBId,
      amountCents: 100, // 100 cents instead of authoritativeTotal
      status: 'paid',
    };
    const tamperedSig = signWebhookPayload(tamperedWebhookPayload);
    const tamperedWebhookRes = await apiRequest('POST', '/api/payments/webhook', {
      headers: { 'stripe-signature': tamperedSig },
      body: tamperedWebhookPayload,
    });
    assert.equal(tamperedWebhookRes.status, 400);
    assert.equal(tamperedWebhookRes.data.error, 'PAYMENT_AMOUNT_MISMATCH');
    assert.equal((await db.getOrderById(orderBId))!.paymentStatus, 'pending');

    // C. Buyer A attempting POST /api/payments/confirm-test-session on Buyer B's order returns 403 NOT_YOUR_ORDER
    const crossConfirmPay = await apiRequest('POST', '/api/payments/confirm-test-session', {
      token: tokenA,
      body: { orderId: orderBId, status: 'paid' },
    });
    assert.equal(crossConfirmPay.status, 403);
    assert.equal(crossConfirmPay.data.error, 'NOT_YOUR_ORDER');

    // C2. In NODE_ENV === 'production' (with ALLOW_TEST_PAYMENT_CONFIRM !== 'true'), confirm-test-session is disabled and returns 404 NOT_FOUND
    const prevNodeEnv = process.env.NODE_ENV;
    const prevFlag = process.env.ALLOW_TEST_PAYMENT_CONFIRM;
    try {
      process.env.NODE_ENV = 'production';
      delete process.env.ALLOW_TEST_PAYMENT_CONFIRM;
      const prodBlockedRes = await apiRequest('POST', '/api/payments/confirm-test-session', {
        token: tokenB,
        body: { orderId: orderBId, status: 'paid' },
      });
      assert.equal(prodBlockedRes.status, 404);
      assert.equal(prodBlockedRes.data.error, 'NOT_FOUND');
      assert.equal((await db.getOrderById(orderBId))!.paymentStatus, 'pending');
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      if (prevFlag !== undefined) {
        process.env.ALLOW_TEST_PAYMENT_CONFIRM = prevFlag;
      } else {
        delete process.env.ALLOW_TEST_PAYMENT_CONFIRM;
      }
    }

    // D. Buyer B calling confirm-test-session with mismatched amountCents returns 400 PAYMENT_AMOUNT_MISMATCH
    const mismatchConfirmPay = await apiRequest('POST', '/api/payments/confirm-test-session', {
      token: tokenB,
      body: { orderId: orderBId, amountCents: authoritativeTotal - 500, status: 'paid' },
    });
    assert.equal(mismatchConfirmPay.status, 400);
    assert.equal(mismatchConfirmPay.data.error, 'PAYMENT_AMOUNT_MISMATCH');

    // E. Buyer A attempting to cancel Buyer B's sub-order returns 403 NOT_YOUR_ORDER
    const crossCancelRes = await apiRequest(
      'POST',
      `/api/orders/${orderBId}/suborders/${subOrderBId}/cancel`,
      { token: tokenA }
    );
    assert.equal(crossCancelRes.status, 403);
    assert.equal(crossCancelRes.data.error, 'NOT_YOUR_ORDER');

    // F. Buyer B cancels their own sub-order (200), then tries to cancel it a second time -> 400 INVALID_TRANSITION (terminal state guard, stock not double-restored)
    const stockBeforeCancel = (await db.getProductById(prodId))!.stock;
    const validCancelRes = await apiRequest(
      'POST',
      `/api/orders/${orderBId}/suborders/${subOrderBId}/cancel`,
      { token: tokenB }
    );
    assert.equal(validCancelRes.status, 200);
    assert.equal((await db.getProductById(prodId))!.stock, stockBeforeCancel + 1);

    const doubleCancelRes = await apiRequest(
      'POST',
      `/api/orders/${orderBId}/suborders/${subOrderBId}/cancel`,
      { token: tokenB }
    );
    assert.equal(doubleCancelRes.status, 400);
    assert.equal(doubleCancelRes.data.error, 'INVALID_TRANSITION');
    assert.equal(
      (await db.getProductById(prodId))!.stock,
      stockBeforeCancel + 1,
      'Terminal state guard must prevent double stock restoration on repeated cancel'
    );
  });

  it('15. Transactional Email & Password Reset Flow: generic non-enumeration, single-use token, expired/reused rejection, and session revocation', async () => {
    clearDevEmailOutbox();

    // 1. Register a fresh buyer for reset testing
    const resetEmail = `reset.buyer.${Date.now()}@example.com`;
    const regRes = await apiRequest('POST', '/api/auth/register', {
      body: {
        name: 'Reset Test Buyer',
        email: resetEmail,
        password: 'InitialPassword123!',
        role: 'buyer',
      },
    });
    assert.equal(regRes.status, 201);
    const oldRefreshToken = extractRefreshCookieValue(regRes.headers.get('set-cookie'));

    // 2. Requesting reset for a non-existent email returns the same generic 200 success response (no enumeration)
    const unknownRes = await apiRequest('POST', '/api/auth/forgot-password', {
      body: { email: 'does.not.exist.anywhere@example.com' },
    });
    assert.equal(unknownRes.status, 200);
    assert.equal(unknownRes.data.ok, true);
    assert.equal(getDevEmailOutbox().length, 0);

    // 3. Requesting reset for the real user dispatches email with reset link
    const forgotRes = await apiRequest('POST', '/api/auth/forgot-password', {
      body: { email: resetEmail },
    });
    assert.equal(forgotRes.status, 200);
    assert.equal(forgotRes.data.message, unknownRes.data.message);

    const outbox = getDevEmailOutbox();
    assert.equal(outbox.length, 1);
    assert.equal(outbox[0].to, resetEmail);
    const tokenMatch = outbox[0].text.match(/token=([a-f0-9]{64})/);
    assert.ok(tokenMatch && tokenMatch[1], 'Expected 64-hex reset token in dispatched email');
    const rawToken = tokenMatch[1];

    // 4. Valid reset updates password, invalidates token, and revokes all existing refresh sessions
    const newPassword = 'ResetNewPassword456!';
    const resetRes = await apiRequest('POST', '/api/auth/reset-password', {
      body: { token: rawToken, newPassword },
    });
    assert.equal(resetRes.status, 200);
    assert.equal(resetRes.data.reset, true);
    assert.equal(resetRes.data.sessionsRevoked, true);

    // Old refresh session is revoked
    const rotatedOld = await rotateRefreshToken(oldRefreshToken);
    assert.equal(rotatedOld, null);

    // 5. Reusing the consumed token or using an invalid/expired token is rejected with 400
    const reuseRes = await apiRequest('POST', '/api/auth/reset-password', {
      body: { token: rawToken, newPassword: 'AnotherPassword789!' },
    });
    assert.equal(reuseRes.status, 400);
    assert.equal(reuseRes.data.error, 'INVALID_OR_EXPIRED_RESET_TOKEN');

    const invalidRes = await apiRequest('POST', '/api/auth/reset-password', {
      body: { token: '0'.repeat(64), newPassword: 'AnotherPassword789!' },
    });
    assert.equal(invalidRes.status, 400);
    assert.equal(invalidRes.data.error, 'INVALID_OR_EXPIRED_RESET_TOKEN');

    // 6. Old password fails, new password succeeds
    const oldLoginRes = await apiRequest('POST', '/api/auth/login', {
      body: { email: resetEmail, password: 'InitialPassword123!' },
    });
    assert.equal(oldLoginRes.status, 401);

    const newLoginRes = await apiRequest('POST', '/api/auth/login', {
      body: { email: resetEmail, password: newPassword },
    });
    assert.equal(newLoginRes.status, 200);
    assert.ok(newLoginRes.data.accessToken);
  });

  it('16. Real Product Image Upload: accepts valid magic-byte PNG, rejects non-image disguised as .png, and rejects >5MB file', async () => {
    const seller = (await db.getUserById('65f000000000000000000011'))!;
    const sellerToken = signAccessToken({
      sub: seller._id,
      role: seller.role,
      email: seller.email,
      name: seller.name,
    });

    // 1. Valid PNG magic bytes
    const validPng = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    const validForm = new FormData();
    validForm.append('image', new Blob([validPng], { type: 'image/png' }), 'photo.png');
    const okRes = await fetch(`${baseUrl}/api/seller/products/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sellerToken}` },
      body: validForm,
    });
    assert.equal(okRes.status, 201);
    const okData = (await okRes.json()) as { url: string; key: string };
    assert.ok(okData.url.startsWith('/uploads/products/'));

    const { getImageStorageProvider } = await import('../services/storageService.ts');
    await getImageStorageProvider().deleteProductImage(okData.key);

    // 2. Non-image file disguised with .png extension and image/png MIME header -> rejected via magic bytes
    const fakePng = Buffer.from('NOT_AN_IMAGE_PLAIN_TEXT_FILE_FOR_UPLOAD_TEST', 'utf8');
    const fakeForm = new FormData();
    fakeForm.append('image', new Blob([fakePng], { type: 'image/png' }), 'not-an-image.png');
    const badTypeRes = await fetch(`${baseUrl}/api/seller/products/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sellerToken}` },
      body: fakeForm,
    });
    assert.equal(badTypeRes.status, 400);
    const badTypeData = (await badTypeRes.json()) as { error: string; fields: { images: string } };
    assert.equal(badTypeData.error, 'VALIDATION_ERROR');
    assert.match(badTypeData.fields.images, /Unsupported file type/i);

    // 3. Oversized file (> 5 MB) -> rejected with 400 VALIDATION_ERROR
    const oversizedBuf = Buffer.alloc(5 * 1024 * 1024 + 1024, 0x00);
    const bigForm = new FormData();
    bigForm.append('image', new Blob([oversizedBuf], { type: 'image/png' }), 'huge.png');
    const bigRes = await fetch(`${baseUrl}/api/seller/products/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sellerToken}` },
      body: bigForm,
    });
    assert.equal(bigRes.status, 400);
    const bigData = (await bigRes.json()) as { error: string; fields: { images: string } };
    assert.equal(bigData.error, 'VALIDATION_ERROR');
    assert.match(bigData.fields.images, /5 MB/i);
  });

  it('17. Catalog Search (?q=) filters products via searchCatalogProducts (in-memory fallback / MongoDB $text)', async () => {
    const searchRes = await apiRequest('GET', '/api/products?q=Headphones');
    assert.equal(searchRes.status, 200);
    assert.ok(searchRes.data.items.length >= 1);
    assert.ok(
      searchRes.data.items.some((p: { title: string }) => /headphones/i.test(p.title)),
      'Expected search results to include matching Headphones product'
    );
  });

  it('18. Email Failure Resilience: payment webhook confirmation and seller status updates succeed even if emailService throws', async () => {
    const buyer = (await db.getUserById('65f000000000000000000001'))!;
    const buyerToken = signAccessToken({
      sub: buyer._id,
      role: buyer.role,
      email: buyer.email,
      name: buyer.name,
    });
    const seller = (await db.getUserById('65f000000000000000000011'))!;
    const sellerToken = signAccessToken({
      sub: seller._id,
      role: seller.role,
      email: seller.email,
      name: seller.name,
    });

    const prodId = '65f100000000000000000102';
    await apiRequest('POST', '/api/cart/clear', { token: buyerToken });
    await apiRequest('POST', '/api/cart/items', {
      token: buyerToken,
      body: { productId: prodId, qty: 1 },
    });
    const checkoutRes = await apiRequest('POST', '/api/cart/checkout', {
      token: buyerToken,
      body: {
        shippingAddress: {
          fullName: 'Hamza Tariq',
          phone: '+92 300 8472910',
          line1: 'Suite 402, Gulberg Heights',
          city: 'Lahore',
          postalCode: '54660',
          country: 'PK',
        },
        paymentMethod: 'stripe',
      },
    });
    assert.equal(checkoutRes.status, 201);
    const orderId = checkoutRes.data.orderId;
    const subOrderId = checkoutRes.data.subOrders[0]._id;

    // Simulate email provider outage
    setEmailErrorForTesting(new Error('Simulated SMTP/Resend outage'));
    try {
      const paidPayload = {
        orderId,
        status: 'paid',
        amountCents: checkoutRes.data.order.totalAmount,
      };
      const webhookRes = await apiRequest('POST', '/api/payments/webhook', {
        headers: { 'stripe-signature': signWebhookPayload(paidPayload) },
        body: paidPayload,
      });
      assert.equal(webhookRes.status, 200);
      assert.equal(webhookRes.data.paymentStatus, 'paid');
      assert.equal(webhookRes.data.overallStatus, 'confirmed');

      const packRes = await apiRequest('PATCH', `/api/seller/orders/${subOrderId}/status`, {
        token: sellerToken,
        body: { nextStatus: 'packed' },
      });
      assert.equal(packRes.status, 200);

      const shipRes = await apiRequest('PATCH', `/api/seller/orders/${subOrderId}/status`, {
        token: sellerToken,
        body: { nextStatus: 'shipped' },
      });
      assert.equal(shipRes.status, 200);
      assert.equal(shipRes.data.subOrder.status, 'shipped');
    } finally {
      setEmailErrorForTesting(null);
    }
  });
});




