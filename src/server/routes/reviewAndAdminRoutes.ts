import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { db, type ReviewDoc } from '../config/db.ts';
import { redisStore } from '../config/redis.ts';
import {
  verifyJWT,
  revokeRefreshToken,
  type AuthenticatedRequest,
} from '../middleware/authMiddleware.ts';
import { requireRole } from '../middleware/rbacMiddleware.ts';
import { createRateLimiter } from '../middleware/rateLimiter.ts';
import { evaluateReviewFraud } from '../utils/fraudHeuristics.ts';
import { sanitizeText } from '../utils/sanitizer.ts';
import {
  getWebhookSecret,
  verifyWebhookSignature,
  signWebhookPayload,
  processVerifiedPaymentWebhook,
} from '../services/paymentService.ts';

export { getWebhookSecret, verifyWebhookSignature, signWebhookPayload };

export const reviewRouter = Router();
export const paymentWebhookRouter = Router();
export const adminRouter = Router();

const reviewSchema = z.object({
  productId: z.string().min(1),
  rating: z.number().int().min(1).max(5),
  text: z.string().min(5).max(2000),
  // Optional simulation override so testers can trigger specific fraud heuristics from UI
  simulateFastDelivery: z.boolean().optional(),
  simulateNewAccount: z.boolean().optional(),
});

const reviewLimiter = createRateLimiter({
  routeName: 'reviews_create',
  limit: 10,
  windowSeconds: 3600,
  keyBy: 'user',
});

// POST /api/reviews (04_TRD.md §4.5)
reviewRouter.post(
  '/',
  verifyJWT,
  reviewLimiter,
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const parsed = reviewSchema.safeParse(req.body);
    if (!parsed.success) {
      const fields: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        fields[issue.path.join('.') || 'review'] = issue.message;
      }
      res.status(400).json({ error: 'VALIDATION_ERROR', fields });
      return;
    }

    const userId = req.user!.id;
    const { productId, rating, text, simulateFastDelivery, simulateNewAccount } = parsed.data;

    const product = await db.getProductById(productId);
    if (!product || !product.active) {
      res.status(404).json({ error: 'PRODUCT_NOT_FOUND' });
      return;
    }

    // Server-Side Verified-Buyer Eligibility Gate (02_APP-FLOW.md §6 & 04_TRD.md §4.5):
    // Buyer must have at least one delivered SubOrder containing productId.
    const deliveredSubOrder = await db.findDeliveredSubOrderForProduct(userId, productId);

    if (!deliveredSubOrder) {
      res.status(403).json({ error: 'NOT_ELIGIBLE_TO_REVIEW' });
      return;
    }

    // Enforce unique-review-per-buyer-per-product constraint ({ productId: 1, userId: 1 }, unique: true)
    const existingReview = await db.findReviewByProductAndUser(productId, userId);
    if (existingReview) {
      res.status(409).json({
        error: 'DUPLICATE_REVIEW',
        message: 'Only one review per buyer per product is permitted.',
      });
      return;
    }

    const cleanText = sanitizeText(text);
    const [user, existingProductReviews] = await Promise.all([
      db.getUserById(userId),
      db.listReviews({ productId }),
    ]);
    const existingProductReviewTexts = existingProductReviews.map((r) => r.text);

    const now = new Date();
    const effectiveUserCreatedAt = simulateNewAccount
      ? new Date(now.getTime() - 30 * 60 * 1000) // 30 mins ago (< 24h)
      : user?.createdAt || now;

    const effectiveDeliveredAt = simulateFastDelivery
      ? new Date(now.getTime() - 20 * 1000) // 20 seconds ago (< 60s)
      : deliveredSubOrder.deliveredAt || deliveredSubOrder.updatedAt;

    const fraudResult = evaluateReviewFraud({
      rating,
      text: cleanText,
      userCreatedAt: effectiveUserCreatedAt,
      subOrderDeliveredAt: effectiveDeliveredAt,
      existingProductReviewTexts,
      now,
    });

    const reviewDoc: ReviewDoc = {
      _id: db.generateId(),
      productId,
      userId,
      subOrderId: deliveredSubOrder._id,
      rating,
      text: cleanText,
      flagged: fraudResult.flagged,
      flagReasons: fraudResult.flagReasons,
      createdAt: now,
      updatedAt: now,
    };

    await db.createReview(reviewDoc);

    await db.recomputeProductRating(productId);
    await redisStore.del(`product:${productId}`);
    await redisStore.delByPrefix('catalog:list:');

    res.status(201).json({
      review: {
        _id: reviewDoc._id,
        productId: reviewDoc.productId,
        userId: reviewDoc.userId,
        userName: user?.name || 'Verified Buyer',
        rating: reviewDoc.rating,
        text: reviewDoc.text,
        flagged: reviewDoc.flagged,
        flagReasons: reviewDoc.flagReasons,
        createdAt: reviewDoc.createdAt,
      },
    });
  }
);

// ============================================================================
// Payment Gateway Webhook & Stripe Test Mode Settlement Routes (/api/payments/*)
// Verifies cryptographic HMAC-SHA256 signature BEFORE touching Order/SubOrder state.
// ============================================================================
paymentWebhookRouter.post('/webhook', async (req: Request, res: Response): Promise<void> => {
  const signature =
    (req.headers['stripe-signature'] as string) ||
    (req.headers['x-jazzcash-signature'] as string) ||
    (req.headers['x-webhook-signature'] as string) ||
    '';

  const payloadString = JSON.stringify(req.body || {});
  if (!verifyWebhookSignature(payloadString, signature)) {
    res.status(400).json({ error: 'INVALID_WEBHOOK_SIGNATURE' });
    return;
  }

  const { orderId, paymentProviderRef, status } = req.body || {};
  const rawAmount = req.body?.amountCents ?? req.body?.totalAmount ?? req.body?.amount;
  const amountCents = rawAmount !== undefined ? Number(rawAmount) : undefined;

  if (status !== 'paid' && status !== 'failed') {
    res.status(400).json({ error: 'INVALID_PAYMENT_STATUS' });
    return;
  }

  const outcome = await processVerifiedPaymentWebhook({
    orderId,
    paymentProviderRef,
    amountCents,
    status,
  });

  if (!outcome.found) {
    res.status(200).json({ received: true, note: 'Order not found, ignored idempotently' });
    return;
  }

  if (outcome.amountMismatch) {
    res.status(400).json({
      error: 'PAYMENT_AMOUNT_MISMATCH',
      expectedAmount: outcome.expectedAmount,
      receivedAmount: outcome.receivedAmount,
    });
    return;
  }

  res.status(200).json({
    received: true,
    idempotent: outcome.idempotent,
    orderId: outcome.orderId,
    paymentStatus: outcome.paymentStatus,
    overallStatus: outcome.overallStatus,
  });
});

// POST /api/payments/confirm-test-session
// Dispatches a cryptographically signed Stripe/JazzCash/Easypaisa test-mode webhook event
// from the in-app payment checkout screen, verifying HMAC-SHA256 and authoritative order amount before updating Order/SubOrder state.
// Disabled (404) when NODE_ENV === 'production' unless ALLOW_TEST_PAYMENT_CONFIRM === 'true'.
paymentWebhookRouter.post(
  '/confirm-test-session',
  verifyJWT,
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    if (
      process.env.NODE_ENV === 'production' &&
      process.env.ALLOW_TEST_PAYMENT_CONFIRM !== 'true'
    ) {
      res.status(404).json({
        error: 'NOT_FOUND',
        message: 'Test payment confirmation endpoint is disabled in production.',
      });
      return;
    }

    const orderId = typeof req.body?.orderId === 'string' ? req.body.orderId : '';
    const status: 'paid' | 'failed' = req.body?.status === 'failed' ? 'failed' : 'paid';

    const order = await db.getOrderById(orderId);
    if (!order) {
      res.status(404).json({ error: 'ORDER_NOT_FOUND' });
      return;
    }

    if (order.buyerId !== req.user!.id && req.user!.role !== 'admin') {
      res.status(403).json({ error: 'NOT_YOUR_ORDER' });
      return;
    }

    // If caller supplies an amount/totalAmount/amountCents, reject immediately if it differs from order.totalAmount
    const rawClientAmount = req.body?.amountCents ?? req.body?.totalAmount ?? req.body?.amount;
    if (rawClientAmount !== undefined && Number(rawClientAmount) !== order.totalAmount) {
      res.status(400).json({
        error: 'PAYMENT_AMOUNT_MISMATCH',
        expectedAmount: order.totalAmount,
        receivedAmount: Number(rawClientAmount),
      });
      return;
    }

    const webhookPayload = {
      orderId: order._id,
      paymentProviderRef: order.paymentProviderRef,
      amountCents: order.totalAmount,
      status,
    };
    const payloadString = JSON.stringify(webhookPayload);
    const signatureHeader = signWebhookPayload(payloadString);

    if (!verifyWebhookSignature(payloadString, signatureHeader)) {
      res.status(400).json({ error: 'INVALID_WEBHOOK_SIGNATURE' });
      return;
    }

    const outcome = await processVerifiedPaymentWebhook(webhookPayload);

    res.status(200).json({
      received: true,
      idempotent: outcome.idempotent,
      orderId: outcome.orderId,
      paymentStatus: outcome.paymentStatus,
      overallStatus: outcome.overallStatus,
    });
  }
);

// ============================================================================
// Admin Moderation, Seller Compliance & Operational Metrics Routes (/api/admin/*)
// Protected by verifyJWT + requireRole('admin')
// ============================================================================

// GET /api/admin/flagged-reviews (04_TRD.md §4.7)
adminRouter.get(
  '/flagged-reviews',
  verifyJWT,
  requireRole('admin'),
  async (_req: AuthenticatedRequest, res: Response): Promise<void> => {
    const [flaggedReviews, allProducts, allUsers] = await Promise.all([
      db.listReviews({ flagged: true }),
      db.listProducts(),
      db.listUsers(),
    ]);
    const productMap = new Map(allProducts.map((p) => [p._id, p]));
    const userMap = new Map(allUsers.map((u) => [u._id, u]));

    const flaggedItems = flaggedReviews
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .map((r) => {
        const product = productMap.get(r.productId);
        const author = userMap.get(r.userId);
        const seller = product ? userMap.get(product.sellerId) : undefined;
        return {
          _id: r._id,
          productId: r.productId,
          productTitle: product?.title || 'Catalog Product',
          productSku: product?.sku || `SKU-${r.productId.slice(-6).toUpperCase()}`,
          productImage: product?.images[0] || '',
          sellerId: product?.sellerId || '',
          sellerName: seller?.sellerProfile?.storeName || product?.sellerName || 'Merchant',
          sellerSuspended: Boolean(seller?.suspended),
          userId: r.userId,
          userName: author?.name || 'Buyer Account',
          userEmail: author?.email || 'buyer@example.com',
          userCreatedAt: author?.createdAt,
          subOrderId: r.subOrderId,
          rating: r.rating,
          text: r.text,
          flagged: r.flagged,
          flagReasons: r.flagReasons,
          createdAt: r.createdAt,
        };
      });

    res.status(200).json({ items: flaggedItems, total: flaggedItems.length });
  }
);

// PATCH /api/admin/reviews/:id/approve (04_TRD.md §4.7)
adminRouter.patch(
  '/reviews/:id/approve',
  verifyJWT,
  requireRole('admin'),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const reviewId = req.params.id;
    const review = await db.getReviewById(reviewId);
    if (!review) {
      res.status(404).json({ error: 'REVIEW_NOT_FOUND' });
      return;
    }

    await db.updateReview(reviewId, {
      flagged: false,
      flagReasons: [],
      updatedAt: new Date(),
    });

    await db.recordAuditLog({
      actorId: req.user!.id,
      actorRole: 'admin',
      action: 'REVIEW_APPROVED',
      targetType: 'Review',
      targetId: review._id,
      metadata: { productId: review.productId },
    });

    res.status(200).json({
      review: {
        _id: review._id,
        flagged: false,
        flagReasons: [],
      },
    });
  }
);

// DELETE /api/admin/reviews/:id (04_TRD.md §4.7)
adminRouter.delete(
  '/reviews/:id',
  verifyJWT,
  requireRole('admin'),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const reviewId = req.params.id;
    const review = await db.getReviewById(reviewId);
    if (!review) {
      res.status(404).json({ error: 'REVIEW_NOT_FOUND' });
      return;
    }

    const productId = review.productId;
    await db.deleteReview(reviewId);

    await db.recomputeProductRating(productId);
    await db.recordAuditLog({
      actorId: req.user!.id,
      actorRole: 'admin',
      action: 'REVIEW_REMOVED',
      targetType: 'Review',
      targetId: reviewId,
      metadata: { productId, flagReasons: review.flagReasons },
    });

    res.status(204).send();
  }
);

// GET /api/admin/sellers — Lists all sellers for Admin Merchant Compliance Directory
adminRouter.get(
  '/sellers',
  verifyJWT,
  requireRole('admin'),
  async (_req: AuthenticatedRequest, res: Response): Promise<void> => {
    const [sellerUsers, allProducts, allSubOrders, flaggedReviews] = await Promise.all([
      db.listUsers({ role: 'seller' }),
      db.listProducts(),
      db.listSubOrders(),
      db.listReviews({ flagged: true }),
    ]);

    const sellers = sellerUsers.map((s) => {
      const sellerProducts = allProducts.filter((p) => p.sellerId === s._id);
      const sellerSubOrders = allSubOrders.filter((so) => so.sellerId === s._id);
      const gmvCents = sellerSubOrders.reduce((acc, so) => acc + so.subtotal, 0);
      const sellerProductIds = new Set(sellerProducts.map((p) => p._id));
      const flaggedReviewCount = flaggedReviews.filter((r) =>
        sellerProductIds.has(r.productId)
      ).length;

      return {
        _id: s._id,
        email: s.email,
        name: s.name,
        storeName: s.sellerProfile?.storeName || s.name,
        description: s.sellerProfile?.description || '',
        suspended: s.suspended,
        activeProductsCount: sellerProducts.filter((p) => p.active).length,
        totalProductsCount: sellerProducts.length,
        subOrdersCount: sellerSubOrders.length,
        gmvCents,
        flaggedReviewCount,
        createdAt: s.createdAt,
      };
    });

    res.status(200).json({ items: sellers, total: sellers.length });
  }
);

// PATCH /api/admin/sellers/:id/suspend (04_TRD.md §4.7)
adminRouter.patch(
  '/sellers/:id/suspend',
  verifyJWT,
  requireRole('admin'),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const sellerId = req.params.id;
    const suspended = Boolean(req.body?.suspended);
    const reason = typeof req.body?.reason === 'string' ? sanitizeText(req.body.reason) : '';

    const seller = await db.getUserById(sellerId);
    if (!seller || seller.role !== 'seller') {
      res.status(404).json({ error: 'SELLER_NOT_FOUND' });
      return;
    }

    const updatedAt = new Date();
    await db.updateUser(sellerId, { suspended, updatedAt });
    // Hide or restore seller's products from public catalog searches (02_APP-FLOW.md §7.B)
    await db.updateProductsBySeller(sellerId, { active: !suspended, updatedAt });

    // Immediate session revocation: purge all active refresh tokens for the suspended seller in Redis
    if (suspended) {
      await revokeRefreshToken(sellerId);
    }

    await redisStore.delByPrefix('catalog:list:');

    await db.recordAuditLog({
      actorId: req.user!.id,
      actorRole: 'admin',
      action: suspended ? 'SELLER_SUSPENDED' : 'SELLER_REINSTATED',
      targetType: 'User',
      targetId: sellerId,
      metadata: {
        storeName: seller.sellerProfile?.storeName || seller.name,
        reason: reason || (suspended ? 'Compliance violation' : 'Merchant reinstated'),
      },
    });

    res.status(200).json({
      seller: {
        _id: seller._id,
        suspended,
        storeName: seller.sellerProfile?.storeName || seller.name,
      },
    });
  }
);

// GET /api/admin/metrics — Operational Control Dashboard KPIs & Audit Logs
adminRouter.get(
  '/metrics',
  verifyJWT,
  requireRole('admin'),
  async (_req: AuthenticatedRequest, res: Response): Promise<void> => {
    const [allOrders, allSubOrders, allProducts, flaggedReviews, allUsers, recentLogs] =
      await Promise.all([
        db.listOrders(),
        db.listSubOrders(),
        db.listProducts(),
        db.listReviews({ flagged: true }),
        db.listUsers(),
        db.listRecentAuditLogs(15),
      ]);

    const userMap = new Map(allUsers.map((u) => [u._id, u]));

    const totalGmvCents = allOrders
      .filter((o) => o.paymentStatus === 'paid')
      .reduce((acc, o) => acc + o.totalAmount, 0);

    const activeSellers = allUsers.filter((u) => u.role === 'seller' && !u.suspended).length;
    const suspendedSellers = allUsers.filter((u) => u.role === 'seller' && u.suspended).length;

    const statusCounts: Record<string, number> = {
      placed: 0,
      confirmed: 0,
      packed: 0,
      shipped: 0,
      delivered: 0,
      cancelled: 0,
      returned: 0,
    };
    for (const so of allSubOrders) {
      statusCounts[so.status] = (statusCounts[so.status] || 0) + 1;
    }

    const recentAuditLogs = recentLogs.map((log) => {
      const actor = userMap.get(log.actorId);
      return {
        ...log,
        actorName: actor?.name || 'System Actor',
      };
    });

    res.status(200).json({
      totalGmvCents,
      totalOrders: allOrders.length,
      totalSubOrders: allSubOrders.length,
      activeProducts: allProducts.filter((p) => p.active).length,
      activeSellers,
      suspendedSellers,
      flaggedReviewsCount: flaggedReviews.length,
      statusCounts,
      recentAuditLogs,
    });
  }
);
