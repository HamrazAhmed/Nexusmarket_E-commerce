import { Router, type Response } from 'express';
import { z } from 'zod';
import { db } from '../config/db.ts';
import { redisStore } from '../config/redis.ts';
import {
  verifyJWT,
  type AuthenticatedRequest,
} from '../middleware/authMiddleware.ts';
import { createRateLimiter } from '../middleware/rateLimiter.ts';
import {
  computeCheckoutSplit,
  type AuthoritativeProductRecord,
} from '../utils/priceCalculator.ts';
import {
  createPaymentSession,
  type PaymentProvider,
} from '../services/paymentService.ts';
import { sanitizeText } from '../utils/sanitizer.ts';

export const cartRouter = Router();

export interface CartVariantSelection {
  name: string;
  value: string;
  priceModifier?: number;
}

export interface StoredCartItem {
  productId: string;
  qty: number;
  unitPriceAtAdd?: number;
  variant?: CartVariantSelection;
}

export interface CheckoutConflictItem {
  productId: string;
  title: string;
  reason: 'PRICE_CHANGED' | 'OUT_OF_STOCK' | 'INSUFFICIENT_STOCK' | 'PRODUCT_UNAVAILABLE';
  previousPrice?: number;
  currentPrice?: number;
  requestedQty?: number;
  availableStock?: number;
}

const CART_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days

async function getOrSeedBuyerCart(userId: string): Promise<StoredCartItem[]> {
  const key = `cart:${userId}`;
  const raw = await redisStore.get(key);
  if (raw) {
    try {
      return JSON.parse(raw) as StoredCartItem[];
    } catch {
      return [];
    }
  }

  // Pre-seed default multi-vendor cart (2 sellers: Apex Tech Hub + Loom & Thread Apparel)
  // on first visit for demo buyer Hamza so the Multi-Vendor Cart & Checkout screens work immediately
  const seededKey = `cart_initialized:${userId}`;
  const wasInitialized = await redisStore.get(seededKey);
  if (!wasInitialized && userId === '65f000000000000000000001') {
    const initialItems: StoredCartItem[] = [
      {
        productId: '65f100000000000000000101',
        qty: 1,
        unitPriceAtAdd: 17900,
        variant: { name: 'Color', value: 'Midnight Black', priceModifier: 0 },
      },
      {
        productId: '65f100000000000000000102',
        qty: 2,
        unitPriceAtAdd: 1400,
        variant: { name: 'Length', value: '2m Braided', priceModifier: 0 },
      },
      {
        productId: '65f100000000000000000103',
        qty: 1,
        unitPriceAtAdd: 5800,
        variant: { name: 'Size', value: 'L • Vintage Charcoal', priceModifier: 0 },
      },
    ];
    await redisStore.set(key, JSON.stringify(initialItems), CART_TTL_SECONDS);
    await redisStore.set(seededKey, 'true', CART_TTL_SECONDS);
    return initialItems;
  }

  return [];
}

function computeEffectiveUnitPrice(prodPrice: number, variant?: CartVariantSelection): number {
  const mod = variant?.priceModifier && Number.isFinite(variant.priceModifier)
    ? Math.round(variant.priceModifier)
    : 0;
  return Math.max(1, prodPrice + mod);
}

async function formatHydratedCart(userId: string) {
  const storedItems = await getOrSeedBuyerCart(userId);
  const items = [];
  let subtotal = 0;

  for (const entry of storedItems) {
    const prod = await db.getProductById(entry.productId);
    if (!prod || !prod.active) continue;
    const seller = await db.getUserById(prod.sellerId);
    if (seller?.suspended) continue;

    // Look up matching variant from authoritative product record if selected
    let resolvedVariant: CartVariantSelection | undefined = entry.variant;
    if (entry.variant && prod.variants && prod.variants.length > 0) {
      const matched = prod.variants.find(
        (v) =>
          (v.name || v.label).toLowerCase() === entry.variant!.name.toLowerCase() &&
          v.value.toLowerCase() === entry.variant!.value.toLowerCase()
      );
      if (matched) {
        resolvedVariant = {
          name: matched.name || matched.label,
          value: matched.value,
          priceModifier: matched.priceModifier || 0,
        };
      }
    }

    const unitPrice = computeEffectiveUnitPrice(prod.price, resolvedVariant);
    const lineTotal = unitPrice * entry.qty;
    subtotal += lineTotal;

    items.push({
      productId: prod._id,
      title: prod.title,
      unitPrice,
      unitPriceAtAdd: entry.unitPriceAtAdd ?? unitPrice,
      qty: entry.qty,
      sellerId: prod.sellerId,
      sellerName:
        seller?.sellerProfile?.storeName ||
        prod.sellerName ||
        seller?.name ||
        'Verified Merchant',
      image: prod.images[0] || '',
      stock: prod.stock,
      sku: prod.sku || `SKU-${prod._id.slice(-6).toUpperCase()}`,
      category: prod.category,
      variant: resolvedVariant,
    });
  }

  return { items, subtotal };
}

// GET /api/cart
cartRouter.get('/', verifyJWT, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const payload = await formatHydratedCart(req.user!.id);
  res.status(200).json(payload);
});

// POST /api/cart/items
cartRouter.post('/items', verifyJWT, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const productId = typeof req.body?.productId === 'string' ? req.body.productId : '';
  const rawQty = req.body?.qty ?? req.body?.quantity;
  const qty = Number(rawQty);

  if (!productId || !Number.isInteger(qty) || qty < 1) {
    res.status(400).json({
      error: 'VALIDATION_ERROR',
      fields: { qty: 'Quantity must be a positive integer' },
    });
    return;
  }

  const prod = await db.getProductById(productId);
  const seller = prod ? await db.getUserById(prod.sellerId) : null;
  if (!prod || !prod.active || seller?.suspended) {
    res.status(404).json({ error: 'PRODUCT_NOT_FOUND' });
    return;
  }

  let variantSelection: CartVariantSelection | undefined;
  if (req.body?.variant && typeof req.body.variant === 'object') {
    const vName = String(req.body.variant.name || req.body.variant.label || '').trim();
    const vValue = String(req.body.variant.value || '').trim();
    if (vName && vValue) {
      const matched = prod.variants?.find(
        (v) =>
          (v.name || v.label).toLowerCase() === vName.toLowerCase() &&
          v.value.toLowerCase() === vValue.toLowerCase()
      );
      variantSelection = {
        name: sanitizeText(matched?.name || matched?.label || vName),
        value: sanitizeText(matched?.value || vValue),
        priceModifier: matched?.priceModifier ?? (Number(req.body.variant.priceModifier) || 0),
      };
    }
  }

  const effectiveUnitPrice = computeEffectiveUnitPrice(prod.price, variantSelection);

  const userId = req.user!.id;
  const current = await getOrSeedBuyerCart(userId);
  await redisStore.set(`cart_initialized:${userId}`, 'true', CART_TTL_SECONDS);

  const existingIdx = current.findIndex((i) => i.productId === productId);
  if (existingIdx >= 0) {
    current[existingIdx].qty = qty;
    current[existingIdx].unitPriceAtAdd = effectiveUnitPrice;
    if (variantSelection) {
      current[existingIdx].variant = variantSelection;
    }
  } else {
    current.push({
      productId,
      qty,
      unitPriceAtAdd: effectiveUnitPrice,
      ...(variantSelection ? { variant: variantSelection } : {}),
    });
  }

  await redisStore.set(`cart:${userId}`, JSON.stringify(current), CART_TTL_SECONDS);
  const payload = await formatHydratedCart(userId);
  res.status(200).json(payload);
});

// POST /api/cart/merge — Merges guest cart items into authenticated user's server-side cart on login (02_APP-FLOW.md §3)
cartRouter.post('/merge', verifyJWT, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const userId = req.user!.id;
  const guestItems = Array.isArray(req.body?.items) ? req.body.items : [];
  const current = await getOrSeedBuyerCart(userId);
  await redisStore.set(`cart_initialized:${userId}`, 'true', CART_TTL_SECONDS);

  for (const raw of guestItems) {
    const productId = typeof raw?.productId === 'string' ? raw.productId : '';
    const qty = Number(raw?.qty ?? raw?.quantity ?? 1);
    if (!productId || !Number.isInteger(qty) || qty < 1) continue;

    const prod = await db.getProductById(productId);
    const seller = prod ? await db.getUserById(prod.sellerId) : null;
    if (!prod || !prod.active || seller?.suspended || prod.stock <= 0) continue;

    let variantSelection: CartVariantSelection | undefined;
    if (raw.variant && typeof raw.variant === 'object') {
      const vName = String(raw.variant.name || raw.variant.label || '').trim();
      const vValue = String(raw.variant.value || '').trim();
      if (vName && vValue) {
        variantSelection = {
          name: sanitizeText(vName),
          value: sanitizeText(vValue),
          priceModifier: Number(raw.variant.priceModifier) || 0,
        };
      }
    }
    const effectiveUnitPrice = computeEffectiveUnitPrice(prod.price, variantSelection);

    const existingIdx = current.findIndex((i) => i.productId === productId);
    if (existingIdx >= 0) {
      current[existingIdx].qty = Math.min(prod.stock, current[existingIdx].qty + qty);
      current[existingIdx].unitPriceAtAdd = effectiveUnitPrice;
      if (variantSelection) {
        current[existingIdx].variant = variantSelection;
      }
    } else {
      current.push({
        productId,
        qty: Math.min(prod.stock, qty),
        unitPriceAtAdd: effectiveUnitPrice,
        ...(variantSelection ? { variant: variantSelection } : {}),
      });
    }
  }

  await redisStore.set(`cart:${userId}`, JSON.stringify(current), CART_TTL_SECONDS);
  const payload = await formatHydratedCart(userId);
  res.status(200).json(payload);
});

// DELETE /api/cart/items/:productId
cartRouter.delete(
  '/items/:productId',
  verifyJWT,
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const userId = req.user!.id;
    const targetId = req.params.productId;
    const current = await getOrSeedBuyerCart(userId);
    await redisStore.set(`cart_initialized:${userId}`, 'true', CART_TTL_SECONDS);

    const filtered = current.filter((i) => i.productId !== targetId);
    await redisStore.set(`cart:${userId}`, JSON.stringify(filtered), CART_TTL_SECONDS);

    const payload = await formatHydratedCart(userId);
    res.status(200).json(payload);
  }
);

// POST /api/cart/clear
cartRouter.post(
  '/clear',
  verifyJWT,
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const userId = req.user!.id;
    await redisStore.set(`cart_initialized:${userId}`, 'true', CART_TTL_SECONDS);
    await redisStore.set(`cart:${userId}`, JSON.stringify([]), CART_TTL_SECONDS);
    res.status(200).json({ items: [], subtotal: 0 });
  }
);

// POST /api/cart/concurrency-test — Executes a live 10-buyer simultaneous atomic stock race against 1 remaining unit
cartRouter.post(
  '/concurrency-test',
  verifyJWT,
  async (_req: AuthenticatedRequest, res: Response): Promise<void> => {
    const tempProductId = db.generateId();
    await db.createProduct({
      _id: tempProductId,
      sellerId: '65f000000000000000000011',
      sellerName: 'Apex Tech Hub',
      title: 'Limited Drop: Apex Quantum DAC (1 Unit Remaining)',
      description: 'Concurrency test SKU with stock = 1',
      category: 'Electronics',
      price: 29900,
      stock: 1,
      images: [],
      variants: [],
      avgRating: 5.0,
      reviewCount: 1,
      active: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const attempts = await Promise.all(
      Array.from({ length: 10 }, async (_, idx) => {
        const decremented = await db.atomicDecrementStock(tempProductId, 1);
        return {
          buyerRequest: idx + 1,
          status: decremented ? 201 : 409,
          outcome: decremented ? 'ORDER_CREATED' : 'CHECKOUT_CONFLICT_INSUFFICIENT_STOCK',
        };
      })
    );

    const finalStock = (await db.getProductById(tempProductId))?.stock ?? 0;
    await db.deleteProductHard(tempProductId);

    res.status(200).json({
      initialStock: 1,
      concurrentBuyers: 10,
      succeeded201: attempts.filter((a) => a.status === 201).length,
      rejected409: attempts.filter((a) => a.status === 409).length,
      finalStock,
      attempts,
    });
  }
);

const checkoutSchema = z.object({
  shippingAddress: z.object({
    fullName: z.string().min(2).max(120).default('Verified Buyer'),
    phone: z.string().min(5).max(40).default('+92 300 0000000'),
    line1: z.string().min(3).max(200),
    line2: z.string().max(200).optional(),
    city: z.string().min(2).max(100),
    postalCode: z.string().min(2).max(30),
    country: z.string().min(2).max(40),
  }),
  paymentMethod: z.enum(['stripe', 'jazzcash', 'easypaisa']).default('stripe'),
});

const checkoutLimiter = createRateLimiter({
  routeName: 'cart_checkout',
  limit: 15,
  windowSeconds: 60,
  keyBy: 'user',
});

// POST /api/cart/checkout
cartRouter.post(
  '/checkout',
  verifyJWT,
  checkoutLimiter,
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const parsed = checkoutSchema.safeParse(req.body);
    if (!parsed.success) {
      const fields: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        fields[issue.path.join('.') || 'shippingAddress'] = issue.message;
      }
      res.status(400).json({ error: 'VALIDATION_ERROR', fields });
      return;
    }

    const userId = req.user!.id;
    const cartItems = await getOrSeedBuyerCart(userId);
    if (cartItems.length === 0) {
      res.status(400).json({
        error: 'VALIDATION_ERROR',
        fields: { cart: 'Your shopping cart is empty' },
      });
      return;
    }

    // Step 1: Verify all products exist, check for PRICE_CHANGED conflicts (04_TRD.md §4.4),
    // and build authoritative product map from DB
    const productMap = new Map<string, AuthoritativeProductRecord>();
    const priceConflicts: CheckoutConflictItem[] = [];

    for (const item of cartItems) {
      const p = await db.getProductById(item.productId);
      const seller = p ? await db.getUserById(p.sellerId) : null;
      if (!p || !p.active || seller?.suspended) {
        res.status(409).json({
          error: 'CHECKOUT_CONFLICT',
          reason: 'PRODUCT_UNAVAILABLE',
          productId: item.productId,
          items: [
            {
              productId: item.productId,
              title: p?.title || 'Unavailable Product',
              reason: 'PRODUCT_UNAVAILABLE',
            },
          ],
        });
        return;
      }

      const currentEffectivePrice = computeEffectiveUnitPrice(p.price, item.variant);
      if (item.unitPriceAtAdd !== undefined && item.unitPriceAtAdd !== currentEffectivePrice) {
        priceConflicts.push({
          productId: p._id,
          title: p.title,
          reason: 'PRICE_CHANGED',
          previousPrice: item.unitPriceAtAdd,
          currentPrice: currentEffectivePrice,
        });
        // Sync cart snapshot to new price so buyer can review updated price and retry
        item.unitPriceAtAdd = currentEffectivePrice;
      }

      productMap.set(p._id, {
        _id: p._id,
        sellerId: p.sellerId,
        sellerName: seller?.sellerProfile?.storeName || p.sellerName || 'Verified Merchant',
        title: p.title,
        price: currentEffectivePrice,
        stock: p.stock,
        active: p.active,
        images: p.images,
      });
    }

    if (priceConflicts.length > 0) {
      await redisStore.set(`cart:${userId}`, JSON.stringify(cartItems), CART_TTL_SECONDS);
      const primary = priceConflicts[0];
      res.status(409).json({
        error: 'CHECKOUT_CONFLICT',
        reason: 'PRICE_CHANGED',
        productId: primary.productId,
        previousPrice: primary.previousPrice,
        currentPrice: primary.currentPrice,
        items: priceConflicts,
      });
      return;
    }

    // Step 2: Atomic Stock Decrement Pattern (03_SYSTEM-DESIGN.md §3.1)
    // Attempt atomic compare-and-decrement on each item. If any fails, roll back prior decrements
    // and return 409 CHECKOUT_CONFLICT with INSUFFICIENT_STOCK and full items details.
    const decremented: { productId: string; qty: number }[] = [];
    for (const item of cartItems) {
      const updated = await db.atomicDecrementStock(item.productId, item.qty);
      if (!updated) {
        // Compensating rollback for any previously decremented items in this batch
        for (const prev of decremented) {
          await db.atomicRestoreStock(prev.productId, prev.qty);
        }
        const prod = await db.getProductById(item.productId);
        const availableStock = prod?.stock ?? 0;
        const conflictItem: CheckoutConflictItem = {
          productId: item.productId,
          title: prod?.title || 'Product',
          reason: availableStock === 0 ? 'OUT_OF_STOCK' : 'INSUFFICIENT_STOCK',
          requestedQty: item.qty,
          availableStock,
        };
        res.status(409).json({
          error: 'CHECKOUT_CONFLICT',
          reason: 'INSUFFICIENT_STOCK',
          productId: item.productId,
          items: [conflictItem],
        });
        return;
      }
      decremented.push({ productId: item.productId, qty: item.qty });
    }

    // Step 3: Server-Side Price Recomputation & Multi-Seller Sub-Order Splitting
    const split = computeCheckoutSplit(cartItems, productMap);
    const now = new Date();
    const orderId = db.generateId();
    const countryCode = parsed.data.shippingAddress.country.slice(0, 2).toUpperCase();

    const cleanShipping = {
      fullName: sanitizeText(parsed.data.shippingAddress.fullName),
      phone: sanitizeText(parsed.data.shippingAddress.phone),
      line1: sanitizeText(parsed.data.shippingAddress.line1),
      ...(parsed.data.shippingAddress.line2
        ? { line2: sanitizeText(parsed.data.shippingAddress.line2) }
        : {}),
      city: sanitizeText(parsed.data.shippingAddress.city),
      postalCode: sanitizeText(parsed.data.shippingAddress.postalCode),
      country: countryCode,
    };

    // Create provider-agnostic payment session (Order begins as paymentStatus: 'pending')
    const paymentSession = await createPaymentSession({
      orderId,
      totalAmountCents: split.totalAmount,
      paymentMethod: parsed.data.paymentMethod as PaymentProvider,
      buyerId: userId,
      buyerEmail: req.user!.email,
    });

    const createdSubOrders = [];
    const subOrderIds: string[] = [];

    for (const group of split.subOrders) {
      const subId = db.generateId();
      subOrderIds.push(subId);
      const subDoc = {
        _id: subId,
        parentOrderId: orderId,
        buyerId: userId,
        sellerId: group.sellerId,
        items: group.items.map((li) => {
          const cartMatch = cartItems.find((ci) => ci.productId === li.productId);
          return {
            productId: li.productId,
            sellerId: li.sellerId,
            titleSnapshot: li.titleSnapshot,
            unitPriceSnapshot: li.unitPriceSnapshot,
            qty: li.qty,
            imageSnapshot: li.imageSnapshot,
            ...(cartMatch?.variant ? { variant: cartMatch.variant } : {}),
          };
        }),
        subtotal: group.subtotal,
        status: 'placed' as const,
        statusHistory: [{ status: 'placed' as const, at: now, actorId: userId }],
        createdAt: now,
        updatedAt: now,
      };
      await db.createSubOrder(subDoc);
      createdSubOrders.push({
        id: subDoc._id,
        _id: subDoc._id,
        sellerId: subDoc.sellerId,
        sellerName: group.sellerName,
        status: subDoc.status,
        subtotal: subDoc.subtotal,
        items: subDoc.items,
      });
    }

    const orderDoc = {
      _id: orderId,
      buyerId: userId,
      items: split.lineItems.map((li) => {
        const cartMatch = cartItems.find((ci) => ci.productId === li.productId);
        return {
          productId: li.productId,
          sellerId: li.sellerId,
          titleSnapshot: li.titleSnapshot,
          unitPriceSnapshot: li.unitPriceSnapshot,
          qty: li.qty,
          imageSnapshot: li.imageSnapshot,
          ...(cartMatch?.variant ? { variant: cartMatch.variant } : {}),
        };
      }),
      totalAmount: split.totalAmount,
      shippingAddress: cleanShipping,
      paymentMethod: parsed.data.paymentMethod,
      paymentStatus: 'pending' as const,
      paymentProviderRef: paymentSession.paymentProviderRef,
      overallStatus: 'placed' as const,
      createdAt: now,
      updatedAt: now,
    };

    await db.createOrder(orderDoc);

    // Persist shipping address into buyer's savedAddresses (deduplicated by line1 + city + postalCode)
    const buyerUser = await db.getUserById(userId);
    if (buyerUser) {
      const existingAddresses = Array.isArray(buyerUser.savedAddresses)
        ? [...buyerUser.savedAddresses]
        : [];
      const alreadySaved = existingAddresses.some(
        (addr) =>
          addr.line1.toLowerCase() === cleanShipping.line1.toLowerCase() &&
          addr.city.toLowerCase() === cleanShipping.city.toLowerCase() &&
          addr.postalCode.toLowerCase() === cleanShipping.postalCode.toLowerCase()
      );
      if (!alreadySaved) {
        existingAddresses.unshift({
          _id: db.generateId(),
          ...cleanShipping,
        });
        await db.updateUser(userId, { savedAddresses: existingAddresses, updatedAt: now });
      }
    }

    // Clear buyer's cart in Redis and invalidate catalog cache
    await redisStore.set(`cart_initialized:${userId}`, 'true', CART_TTL_SECONDS);
    await redisStore.set(`cart:${userId}`, JSON.stringify([]), CART_TTL_SECONDS);
    await redisStore.delByPrefix('catalog:list:');

    res.status(201).json({
      orderId: orderDoc._id,
      paymentSessionUrl: paymentSession.paymentSessionUrl,
      order: {
        _id: orderDoc._id,
        buyerId: orderDoc.buyerId,
        totalAmount: orderDoc.totalAmount,
        paymentStatus: orderDoc.paymentStatus,
        paymentMethod: orderDoc.paymentMethod,
        paymentProviderRef: orderDoc.paymentProviderRef,
        overallStatus: orderDoc.overallStatus,
        shippingAddress: orderDoc.shippingAddress,
        subOrderIds,
        createdAt: orderDoc.createdAt,
      },
      subOrders: createdSubOrders,
      paymentSession: {
        provider: paymentSession.provider,
        paymentProviderRef: paymentSession.paymentProviderRef,
        paymentSessionUrl: paymentSession.paymentSessionUrl,
        clientSecretOrRedirectUrl: paymentSession.paymentSessionUrl,
      },
    });
  }
);
