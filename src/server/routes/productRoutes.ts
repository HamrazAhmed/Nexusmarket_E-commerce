import { Router, type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { db, type ProductDoc, type ProductVariantDoc, type UserDoc } from '../config/db.ts';
import { redisStore } from '../config/redis.ts';
import {
  verifyJWT,
  optionalJWT,
  type AuthenticatedRequest,
} from '../middleware/authMiddleware.ts';
import { requireRole } from '../middleware/rbacMiddleware.ts';
import { sanitizeText } from '../utils/sanitizer.ts';
import {
  detectImageExtensionFromMagicBytes,
  getImageStorageProvider,
} from '../services/storageService.ts';

export const productRouter = Router();
export const sellerProductRouter = Router();

const variantSchema = z.object({
  label: z.string().min(1).optional(),
  name: z.string().min(1).optional(),
  value: z.string().min(1),
  priceModifier: z.number().int().default(0).optional(),
  stock: z.number().int().min(0).optional(),
});

const productPayloadSchema = z.object({
  title: z.string().min(3, 'Product title must be at least 3 characters').max(200),
  description: z.string().min(5, 'Description must be at least 5 characters').max(5000),
  category: z.string().min(2, 'Category is required').max(100),
  price: z.number().int().min(1, 'Price must be at least $0.01 (1 cent)'),
  stock: z.number().int().min(0, 'Stock quantity cannot be negative'),
  images: z
    .array(z.string().min(1, 'Image URL cannot be empty'))
    .min(1, 'At least one product image URL is required')
    .max(8),
  variants: z.array(variantSchema).default([]),
  sku: z.string().optional(),
});

function normalizeVariants(
  rawVariants: z.infer<typeof variantSchema>[],
  defaultStock: number
): ProductVariantDoc[] {
  return rawVariants
    .map((v) => {
      const cleanName = sanitizeText(v.name || v.label || 'Option');
      const cleanVal = sanitizeText(v.value);
      return {
        label: cleanName,
        name: cleanName,
        value: cleanVal,
        priceModifier: typeof v.priceModifier === 'number' ? Math.round(v.priceModifier) : 0,
        stock: typeof v.stock === 'number' ? Math.max(0, Math.round(v.stock)) : defaultStock,
      };
    })
    .filter((v) => v.value.length > 0);
}

function formatProductForClient(p: ProductDoc, seller?: UserDoc | null) {
  const normalizedVariants = (p.variants || []).map((v) => ({
    label: v.name || v.label || 'Variant',
    name: v.name || v.label || 'Variant',
    value: v.value,
    priceModifier: v.priceModifier ?? 0,
    stock: v.stock ?? p.stock,
  }));
  return {
    id: p._id,
    _id: p._id,
    sellerId: p.sellerId,
    sellerName:
      seller?.sellerProfile?.storeName || p.sellerName || seller?.name || 'Verified Seller',
    title: p.title,
    description: p.description,
    category: p.category,
    price: p.price,
    stock: p.stock,
    images: p.images,
    variants: normalizedVariants,
    avgRating: p.avgRating,
    rating: p.avgRating,
    reviewCount: p.reviewCount,
    active: p.active,
    sku: p.sku || `SKU-${p._id.slice(-6).toUpperCase()}`,
    createdAt: p.createdAt,
  };
}

// GET /api/products
productRouter.get('/', async (req: Request, res: Response): Promise<void> => {
  const rawQuery =
    typeof req.query.q === 'string'
      ? req.query.q
      : typeof req.query.search === 'string'
        ? req.query.search
        : '';
  const q = rawQuery.trim().toLowerCase();
  const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';
  const sellerId = typeof req.query.sellerId === 'string' ? req.query.sellerId.trim() : '';
  const minPrice = req.query.minPrice ? Number(req.query.minPrice) : undefined;
  const maxPrice = req.query.maxPrice ? Number(req.query.maxPrice) : undefined;
  const minRating = req.query.minRating ? Number(req.query.minRating) : undefined;
  const sort = typeof req.query.sort === 'string' ? req.query.sort : 'newest';
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));

  const queryHash = JSON.stringify({
    q,
    category,
    sellerId,
    minPrice,
    maxPrice,
    minRating,
    sort,
    page,
    limit,
  });
  const cacheKey = `catalog:list:${queryHash}`;
  const cached = await redisStore.get(cacheKey);
  if (cached) {
    res.status(200).json(JSON.parse(cached));
    return;
  }

  const allSellers = await db.listUsers({ role: 'seller' });
  const sellerMap = new Map(allSellers.map((s) => [s._id, s]));
  const activeSellerIds = allSellers.filter((u) => !u.suspended).map((u) => u._id);

  const { items, total } = await db.searchCatalogProducts({
    q: rawQuery.trim() || undefined,
    category: category || undefined,
    sellerId: sellerId || undefined,
    activeSellerIds,
    minPrice,
    maxPrice,
    minRating,
    sort,
    page,
    limit,
  });

  const totalPages = Math.max(1, Math.ceil(total / limit));
  const paged = items.map((p) => formatProductForClient(p, sellerMap.get(p.sellerId)));

  const activeSellers = allSellers
    .filter((u) => !u.suspended)
    .map((u) => ({
      id: u._id,
      sellerId: u._id,
      storeName: u.sellerProfile?.storeName || u.name,
      sellerName: u.sellerProfile?.storeName || u.name,
    }));

  const responsePayload = {
    items: paged,
    page,
    limit,
    total,
    totalItems: total,
    totalPages,
    sellers: activeSellers,
  };

  await redisStore.set(cacheKey, JSON.stringify(responsePayload), 60);
  res.status(200).json(responsePayload);
});

// GET /api/products/:id
productRouter.get(
  '/:id',
  optionalJWT,
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const productId = req.params.id;
    const prod = await db.getProductById(productId);
    const seller = prod ? await db.getUserById(prod.sellerId) : null;
    if (!prod || !prod.active || seller?.suspended) {
      res.status(404).json({ error: 'PRODUCT_NOT_FOUND' });
      return;
    }

    // Fetch non-removed reviews for this product
    const rawReviews = await db.listReviews({ productId });
    rawReviews.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    const productReviews = await Promise.all(
      rawReviews.map(async (r) => {
        const author = await db.getUserById(r.userId);
        return {
          _id: r._id,
          productId: r.productId,
          userId: r.userId,
          userName: author?.name || 'Verified Buyer',
          subOrderId: r.subOrderId,
          rating: r.rating,
          text: r.text,
          flagged: r.flagged,
          flagReasons: r.flagReasons,
          createdAt: r.createdAt,
        };
      })
    );

    // Server-side review eligibility computation (02_APP-FLOW.md §6 & 04_TRD.md §4.2):
    // Buyer is eligible if they have at least one delivered SubOrder containing this productId
    // AND have not already submitted a review for this product.
    let reviewEligible = false;
    if (req.user) {
      const [deliveredSubOrder, existingReview] = await Promise.all([
        db.findDeliveredSubOrderForProduct(req.user.id, productId),
        db.findReviewByProductAndUser(productId, req.user.id),
      ]);
      reviewEligible = Boolean(deliveredSubOrder) && !existingReview;
    }

    res.status(200).json({
      product: formatProductForClient(prod, seller),
      reviews: productReviews,
      reviewEligible,
    });
  }
);

// ============================================================================
// Seller Product Management Routes (/api/seller/products)
// CRITICAL SECURITY INVARIANT (03_SYSTEM-DESIGN.md §3.2):
// Every query MUST filter by { sellerId: req.user.id } server-side.
// ============================================================================

const MAX_IMAGE_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB
const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_UPLOAD_BYTES },
});

// POST /api/seller/products/upload — Multipart product image upload with magic-byte validation
sellerProductRouter.post(
  '/upload',
  verifyJWT,
  requireRole('seller'),
  (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    imageUpload.single('image')(req, res, (err: unknown) => {
      if (err) {
        if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
          res.status(400).json({
            error: 'VALIDATION_ERROR',
            fields: { images: 'Image file must be 5 MB or smaller.' },
          });
          return;
        }
        res.status(400).json({
          error: 'VALIDATION_ERROR',
          fields: { images: (err as Error).message || 'Invalid multipart upload.' },
        });
        return;
      }
      next();
    });
  },
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    if (!req.file || !req.file.buffer) {
      res.status(400).json({
        error: 'VALIDATION_ERROR',
        fields: { images: 'Please select an image file to upload.' },
      });
      return;
    }

    const extension = detectImageExtensionFromMagicBytes(req.file.buffer);
    if (!extension) {
      res.status(400).json({
        error: 'VALIDATION_ERROR',
        fields: { images: 'Unsupported file type. Only valid JPEG, PNG, WebP, or GIF images are allowed.' },
      });
      return;
    }

    const stored = await getImageStorageProvider().saveProductImage({
      buffer: req.file.buffer,
      extension,
      sellerId: req.user!.id,
    });

    res.status(201).json({
      url: stored.url,
      key: stored.key,
    });
  }
);

// GET /api/seller/products — Lists authenticated seller's own products; supports ?stock_lt= and ?q= / ?search=
sellerProductRouter.get(
  '/',
  verifyJWT,
  requireRole('seller'),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const sellerId = req.user!.id;
    const defaultThreshold = Number(process.env.LOW_STOCK_THRESHOLD) || 5;
    const stockLtParam =
      req.query.stock_lt !== undefined && req.query.stock_lt !== ''
        ? Number(req.query.stock_lt)
        : undefined;
    const rawSearch =
      typeof req.query.q === 'string'
        ? req.query.q
        : typeof req.query.search === 'string'
          ? req.query.search
          : '';
    const q = rawSearch.trim().toLowerCase();

    const [myProducts, seller] = await Promise.all([
      db.listProducts({ active: true, sellerId }),
      db.getUserById(sellerId),
    ]);

    const allMyProducts = myProducts
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .map((p) => ({
        ...formatProductForClient(p, seller),
        lowStock: p.stock < defaultThreshold,
      }));

    const lowStockCount = allMyProducts.filter((p) => p.lowStock).length;

    let filtered = allMyProducts;
    if (stockLtParam !== undefined && !Number.isNaN(stockLtParam)) {
      filtered = filtered.filter((p) => p.stock < stockLtParam);
    }
    if (q) {
      filtered = filtered.filter(
        (p) =>
          p.title.toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q) ||
          (p.sku && p.sku.toLowerCase().includes(q))
      );
    }

    res.status(200).json({
      items: filtered,
      total: filtered.length,
      lowStockCount,
      lowStockThreshold: defaultThreshold,
    });
  }
);

// POST /api/seller/products
sellerProductRouter.post(
  '/',
  verifyJWT,
  requireRole('seller'),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const parsed = productPayloadSchema.safeParse(req.body);
    if (!parsed.success) {
      const fields: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const fullKey = issue.path.join('.') || 'form';
        fields[fullKey] = issue.message;
        const topKey = String(issue.path[0] || 'form');
        if (!fields[topKey]) fields[topKey] = issue.message;
      }
      res.status(400).json({ error: 'VALIDATION_ERROR', fields });
      return;
    }

    const seller = await db.getUserById(req.user!.id);
    const now = new Date();
    const newProduct: ProductDoc = {
      _id: db.generateId(),
      sellerId: req.user!.id, // Always taken from verified JWT, never from req.body
      sellerName: seller?.sellerProfile?.storeName || seller?.name || 'Verified Seller',
      title: sanitizeText(parsed.data.title),
      description: sanitizeText(parsed.data.description),
      category: sanitizeText(parsed.data.category),
      price: parsed.data.price,
      stock: parsed.data.stock,
      images:
        parsed.data.images.length > 0
          ? parsed.data.images.map((url) => url.trim()).filter(Boolean)
          : [
            'https://images.unsplash.com/photo-1523275335684-37898b6baf30?auto=format&fit=crop&w=900&q=85',
          ],
      variants: normalizeVariants(parsed.data.variants, parsed.data.stock),
      avgRating: 0,
      reviewCount: 0,
      active: true,
      sku: parsed.data.sku ? sanitizeText(parsed.data.sku) : undefined,
      createdAt: now,
      updatedAt: now,
    };

    const created = await db.createProduct(newProduct);

    await redisStore.delByPrefix('catalog:list:');

    res.status(201).json({ product: formatProductForClient(created, seller) });
  }
);

// PUT /api/seller/products/:id
sellerProductRouter.put(
  '/:id',
  verifyJWT,
  requireRole('seller'),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const productId = req.params.id;
    const existing = await db.getProductById(productId);
    if (!existing) {
      res.status(404).json({ error: 'PRODUCT_NOT_FOUND' });
      return;
    }

    // Tenant Isolation Ownership Filter (03_SYSTEM-DESIGN.md §3.2 & 04_TRD.md §4.3)
    if (existing.sellerId !== req.user!.id) {
      res.status(403).json({ error: 'NOT_YOUR_PRODUCT' });
      return;
    }

    const parsed = productPayloadSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      const fields: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const fullKey = issue.path.join('.') || 'form';
        fields[fullKey] = issue.message;
        const topKey = String(issue.path[0] || 'form');
        if (!fields[topKey]) fields[topKey] = issue.message;
      }
      res.status(400).json({ error: 'VALIDATION_ERROR', fields });
      return;
    }

    const patch: Partial<ProductDoc> = { updatedAt: new Date() };
    if (parsed.data.title !== undefined) patch.title = sanitizeText(parsed.data.title);
    if (parsed.data.description !== undefined)
      patch.description = sanitizeText(parsed.data.description);
    if (parsed.data.category !== undefined) patch.category = sanitizeText(parsed.data.category);
    if (parsed.data.price !== undefined) patch.price = parsed.data.price;
    if (parsed.data.stock !== undefined) patch.stock = parsed.data.stock;
    if (parsed.data.images !== undefined) {
      patch.images = parsed.data.images.map((url) => url.trim()).filter(Boolean);
    }
    if (parsed.data.variants !== undefined) {
      patch.variants = normalizeVariants(
        parsed.data.variants,
        patch.stock !== undefined ? patch.stock : existing.stock
      );
    }
    if (parsed.data.sku !== undefined) patch.sku = sanitizeText(parsed.data.sku);

    const updated = (await db.updateProduct(productId, patch, req.user!.id)) || existing;
    const seller = await db.getUserById(req.user!.id);

    await redisStore.delByPrefix('catalog:list:');
    await redisStore.del(`product:${productId}`);

    res.status(200).json({ product: formatProductForClient(updated, seller) });
  }
);

// DELETE /api/seller/products/:id
sellerProductRouter.delete(
  '/:id',
  verifyJWT,
  requireRole('seller'),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const productId = req.params.id;
    const existing = await db.getProductById(productId);
    if (!existing) {
      res.status(404).json({ error: 'PRODUCT_NOT_FOUND' });
      return;
    }

    // Tenant Isolation Ownership Filter
    if (existing.sellerId !== req.user!.id) {
      res.status(403).json({ error: 'NOT_YOUR_PRODUCT' });
      return;
    }

    await db.updateProduct(productId, { active: false, updatedAt: new Date() }, req.user!.id);

    await db.recordAuditLog({
      actorId: req.user!.id,
      actorRole: 'seller',
      action: 'PRODUCT_DELETED',
      targetType: 'Product',
      targetId: productId,
      metadata: { title: existing.title },
    });

    await redisStore.delByPrefix('catalog:list:');
    await redisStore.del(`product:${productId}`);

    res.status(204).send();
  }
);
