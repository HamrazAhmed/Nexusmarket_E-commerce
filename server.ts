import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import helmet from 'helmet';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { createCorsMiddleware } from './src/server/middleware/corsConfig.ts';
import { db } from './src/server/config/db.ts';
import { redisStore } from './src/server/config/redis.ts';
import { mongoSanitizeMiddleware } from './src/server/middleware/sanitizeMiddleware.ts';
import { createRateLimiter } from './src/server/middleware/rateLimiter.ts';
import { authRouter } from './src/server/routes/authRoutes.ts';
import { productRouter, sellerProductRouter } from './src/server/routes/productRoutes.ts';
import { cartRouter } from './src/server/routes/cartRoutes.ts';
import { orderRouter, sellerOrderRouter } from './src/server/routes/orderRoutes.ts';
import {
  reviewRouter,
  paymentWebhookRouter,
  adminRouter,
} from './src/server/routes/reviewAndAdminRoutes.ts';

async function startServer() {
  await db.init();

  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  // 1. Security Headers (Helmet — disabled CSP frame-ancestors block for AI Studio preview iframe compatibility)
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      frameguard: false,
    })
  );

  // 2. Explicit CORS Allow-List with credentials: true (03_SYSTEM-DESIGN.md §6.3)
  app.use(createCorsMiddleware());

  // 3. Body Size Limit (100kb) & NoSQL Injection Sanitization
  app.use(express.json({ limit: '100kb' }));
  app.use(mongoSanitizeMiddleware);

  // Serve uploaded product images statically
  app.use('/uploads', express.static(path.resolve(process.cwd(), 'public', 'uploads')));

  // 4. General API Rate Limiter (120 req / 1 min per IP — 04_TRD.md §5)
  const generalApiLimiter = createRateLimiter({
    routeName: 'general_api',
    limit: 120,
    windowSeconds: 60,
    keyBy: 'ip',
  });
  app.use('/api', generalApiLimiter);

  // 5. Health Check (Step 1 acceptance criteria: GET /api/health returns 200 { status: "ok" })
  app.get('/api/health', (_req: Request, res: Response) => {
    res.status(200).json({
      status: 'ok',
      dbMode: db.useMongoose ? 'mongodb' : 'in-memory-seeded',
      cacheMode: redisStore.getMode(),
    });
  });

  // 6. API Domain Routers (04_TRD.md §4)
  app.use('/api/auth', authRouter);
  app.use('/api/products', productRouter);
  app.use('/api/seller/products', sellerProductRouter);
  app.use('/api/cart', cartRouter);
  app.use('/api/orders', orderRouter);
  app.use('/api/seller/orders', sellerOrderRouter);
  app.use('/api/reviews', reviewRouter);
  app.use('/api/payments', paymentWebhookRouter);
  app.use('/api/admin', adminRouter);

  // 7. Catch-all 404 for unknown /api/* endpoints
  app.use('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'ENDPOINT_NOT_FOUND' });
  });

  // 8. Global Error Handler (Never leaks stack traces or internal DB details — 03_SYSTEM-DESIGN.md §6.3)
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[Server Error]', err.message);
    res.status(500).json({
      error: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected error occurred while processing the request.',
    });
  });

  // 9. Vite Dev Middleware / Production Static Asset Serving
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[NexusMarket] Full-stack server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start NexusMarket server:', err);
  process.exit(1);
});
