import 'dotenv/config';
import cookieParser from 'cookie-parser';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { getDb } from './server/db.ts';
import { deliveryBotManager } from './server/deliveryBotManager.ts';
import adminRouter from './server/routes/admin.ts';
import authRouter from './server/routes/auth.ts';
import { balanceAdminRouter, balanceUserRouter } from './server/routes/balance.ts';
import deliveryAdminRouter from './server/routes/delivery.ts';
import { getFreeAdminRouter, getFreePublicRouter } from './server/routes/getFree.ts';
import { ensureGetFreeRewardsTables } from './server/getFreeRewardsDb.ts';
import { getFreeRewardsAdminRouter, getFreeRewardsRouter } from './server/routes/getFreeRewards.ts';
import paymentsRouter from './server/routes/payments.ts';
import storeRouter from './server/routes/store.ts';
import { csrfProtection } from './server/security.ts';

async function startServer() {
  // Initialize SQLite database, run migrations, and seed initial catalog
  const db = getDb();
  ensureGetFreeRewardsTables(db);
  // Start embedded single-instance Delivery Bot if a token is already saved
  void deliveryBotManager.startIfConfigured();

  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Security headers (preserve iframe compatibility; no X-Frame-Options)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  app.use(cookieParser());
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));

  // CSRF validation for all state-changing API routes
  app.use('/api', csrfProtection);

  // API Routes
  app.use('/api/auth', authRouter);
  app.use('/api', storeRouter);
  app.use('/api/payments', paymentsRouter);
  app.use('/api/balance', balanceUserRouter);
  app.use('/api/admin/balance', balanceAdminRouter);
  app.use('/api/admin/delivery-bot', deliveryAdminRouter);
  app.use('/api/admin/get-free/rewards', getFreeRewardsAdminRouter);
  app.use('/api/admin/get-free', getFreeAdminRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/get-free', getFreePublicRouter);
  app.use('/api/get-free', getFreeRewardsRouter);

  // Multer & API error handler
  app.use(
    (
      err: Error & { code?: string },
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (req.path.startsWith('/api/')) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          res.status(400).json({ error: 'Uploaded image exceeds the 5 MB maximum size.' });
          return;
        }
        res.status(400).json({ error: err.message || 'Invalid request.' });
        return;
      }
      next(err);
    }
  );

  // Serve Vite middleware in dev, or built dist/ in production
  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(process.cwd(), 'dist');
  let viteServer: { close: () => Promise<void> } | null = null;

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    viteServer = vite;
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir, { index: false }));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'API route not found.' });
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const httpServer = app.listen(PORT, '0.0.0.0', () => {
    console.log(`ETEBOX VIP FOR MOVIES server listening on http://0.0.0.0:${PORT}`);
  });

  const shutdown = () => {
    void deliveryBotManager.stop();
    httpServer.close(() => {
      if (viteServer) {
        void viteServer.close().finally(() => process.exit(0));
      } else {
        process.exit(0);
      }
    });
    setTimeout(() => process.exit(0), 2000).unref();
  };

  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
