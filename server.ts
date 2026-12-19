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
import { ensurePackageCodesTables } from './server/packageCodesDb.ts';
import { ensureCryptoPaymentsTables } from './server/cryptoPaymentsDb.ts';
import { ensureBotPurchaseTables } from './server/botPurchaseDb.ts';
import { botPurchaseManager, isEmbeddedPurchaseBotDisabled } from './server/botPurchaseManager.ts';
import { botPurchaseAdminRouter, botPurchaseWebhookRouter } from './server/routes/botPurchase.ts';
import {
  futureAppPublicRouter,
  packageCodesAdminRouter,
  type RequestWithRawBody,
} from './server/routes/packageCodes.ts';
import paymentsRouter from './server/routes/payments.ts';
import storeRouter from './server/routes/store.ts';
import {
  supportAdminRouter,
  supportFreeUserRouter,
  supportUserRouter,
  supportVipRequestRouter,
} from './server/routes/support.ts';
import { ensureSupportTables } from './server/supportDb.ts';
import { ensureVideoTables } from './server/videosDb.ts';
import { ensureEmailTables } from './server/emailDb.ts';
import { emailQueueManager } from './server/emailQueue.ts';
import { emailAdminRouter, emailPublicRouter } from './server/routes/email.ts';
import {
  blockSensitivePathsMiddleware,
  corsMiddleware,
  csrfProtection,
  getClientIp,
  isRequestSecure,
  parseTrustProxy,
  wafInspectionMiddleware,
} from './server/security.ts';
import { ensureSecurityTables, logSecurityEvent } from './server/securityDb.ts';

async function startServer() {
  // Initialize SQLite database, run migrations, and seed initial catalog
  const db = getDb();
  ensureSecurityTables(db);
  ensureGetFreeRewardsTables(db);
  ensurePackageCodesTables(db);
  ensureCryptoPaymentsTables(db);
  ensureBotPurchaseTables(db);
  ensureSupportTables(db);
  ensureVideoTables(db);
  ensureEmailTables(db);
  emailQueueManager.start(db);
  // Start embedded single-instance Delivery Bot if configured & not disabled for separate VPS process
  if (process.env.DISABLE_EMBEDDED_DELIVERY_BOT !== 'true') {
    void deliveryBotManager.startIfConfigured();
  }
  if (!isEmbeddedPurchaseBotDisabled()) {
    void botPurchaseManager.startIfConfigured();
  }

  const app = express();
  const PORT = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === 'production';

  app.set('trust proxy', parseTrustProxy());
  app.disable('x-powered-by');

  const cspDirectives = [
    "default-src 'self'",
    isProd
      ? "script-src 'self' 'unsafe-inline'"
      : "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');

  // Security headers (preserves iframe preview embedding; no X-Frame-Options)
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Permissions-Policy',
      'geolocation=(), microphone=(), camera=(), payment=(), usb=()'
    );
    res.setHeader('Content-Security-Policy', cspDirectives);
    if (isProd && isRequestSecure(req)) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  const securityHook = ({
    req,
    eventType,
    severity,
    details,
  }: {
    req: express.Request;
    eventType: string;
    severity: 'info' | 'warning' | 'high';
    details: string;
  }) => {
    logSecurityEvent(db, {
      severity,
      eventType,
      actorType: req.admin ? 'admin' : req.user ? 'user' : req.freeUser ? 'free_user' : 'anonymous',
      actorIdentifier: req.admin?.username || req.user?.user_code || req.freeUser?.user_code,
      ipAddress: getClientIp(req),
      path: req.originalUrl,
      details,
    });
  };

  // Block path traversal, dotfiles, database files, backups, private storage, and server source paths
  app.use(blockSensitivePathsMiddleware({ isProd, onSecurityEvent: securityHook }));

  app.use(cookieParser());
  app.use('/api', corsMiddleware);
  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        (req as RequestWithRawBody).rawBody = buf.toString('utf8');
      },
    })
  );
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));

  // Application-layer WAF payload inspection on API endpoints
  app.use('/api', wafInspectionMiddleware({ onSecurityEvent: securityHook }));

  // Prevent intermediate caching of authenticated API responses
  app.use(
    [
      '/api/admin',
      '/api/auth',
      '/api/balance',
      '/api/support',
      '/api/get-free/auth',
      '/api/get-free/rewards',
      '/api/get-free/points-store/my-purchases',
      '/api/future-app',
      '/api/admin/bot-purchase',
    ],
    (_req, res, next) => {
      res.setHeader('Cache-Control', 'no-store');
      next();
    }
  );

  // CSRF validation for all state-changing API routes
  app.use('/api', csrfProtection);

  // API Routes
  app.use('/api/auth', authRouter);
  app.use('/api', storeRouter);
  app.use('/api/support/vip-request', supportVipRequestRouter);
  app.use('/api/support/free', supportFreeUserRouter);
  app.use('/api/support', supportUserRouter);
  app.use('/api/payments', paymentsRouter);
  app.use('/api/balance', balanceUserRouter);
  app.use('/api/admin/balance', balanceAdminRouter);
  app.use('/api/admin/delivery-bot', deliveryAdminRouter);
  app.use('/api/admin/bot-purchase', botPurchaseAdminRouter);
  app.use('/api/admin/package-codes', packageCodesAdminRouter);
  app.use('/api/admin/get-free/rewards', getFreeRewardsAdminRouter);
  app.use('/api/admin/get-free', getFreeAdminRouter);
  app.use('/api/admin/support', supportAdminRouter);
  app.use('/api/admin/email', emailAdminRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/bot-purchase', botPurchaseWebhookRouter);
  app.use('/api/future-app', futureAppPublicRouter);
  app.use('/api/email', emailPublicRouter);
  app.use('/api/get-free', getFreePublicRouter);
  app.use('/api/get-free', getFreeRewardsRouter);

  // Explicit 404 JSON fallback for unknown API endpoints
  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  // Multer, malformed JSON, & API error handler (sanitized in production)
  app.use(
    (
      err: Error & { code?: string; status?: number; type?: string },
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (req.path.startsWith('/api/')) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          res.status(400).json({ error: 'Uploaded file exceeds the maximum allowed size.' });
          return;
        }
        if (err.type === 'entity.parse.failed' || err instanceof SyntaxError) {
          res.status(400).json({ error: 'Malformed JSON request body.' });
          return;
        }
        const safeMsg = isProd ? 'Invalid request.' : err.message || 'Invalid request.';
        res.status(err.status && err.status >= 400 && err.status < 500 ? err.status : 400).json({
          error: safeMsg,
        });
        return;
      }
      next(err);
    }
  );

  // Serve Vite middleware in dev, or built dist/ in production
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
  httpServer.requestTimeout = 30 * 60 * 1000;
  httpServer.headersTimeout = 60_000;

  const shutdown = () => {
    emailQueueManager.stop();
    void deliveryBotManager.stop();
    void botPurchaseManager.stop();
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
