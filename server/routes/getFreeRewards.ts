import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { Router } from 'express';
import multer from 'multer';
import { getDb } from '../db.ts';
import {
  addManualFreeStorePointsByAdmin,
  adjustUserPointsByAdmin,
  approveReferralRewardByAdmin,
  authenticateFreeStoreUser,
  createPointsProduct,
  deletePointsProduct,
  getAdminDeviceFraudDashboard,
  getAdminGetFreeRewardsDashboard,
  getAdminUserRewardsDetail,
  getPointsProductById,
  GetFreeRewardsError,
  getRelatedAccountsForDevice,
  getUserRewardsOverview,
  hashSignal,
  isPointsProductSampleReferenced,
  linkDeviceOnFreeStoreLogin,
  listManualFreeStorePointsHistory,
  listPointsProducts,
  lookupFreeStoreUserByCodeForAdmin,
  markFreeStoreRegistrationLegitimate,
  purchasePointsProduct,
  recordClientFraudAttempt,
  registerFreeStoreUser,
  rejectReferralRewardByAdmin,
  setDeviceReferralRestrictionByAdmin,
  setFreeStoreUserStatusByAdmin,
  setPointsProductSampleImage,
  startVideoAdWatchSession,
  syncDeviceIdentityRecord,
  updateAdSettingsFromAdmin,
  updateGetFreeAdSlot,
  updatePointsProduct,
  verifyAndCreditAdPostback,
  verifyPointsPurchaseDownloadCode,
} from '../getFreeRewardsDb.ts';
import { getBotPurchaseSettingsPublic } from '../botPurchaseDb.ts';
import { getFreeStoreAppVerificationRequired, PackageCodesError } from '../packageCodesDb.ts';
import {
  getGetFreeSettings,
  validateFreeSampleSessionById,
  validatePointsStoreSampleSessionById,
} from '../getFreeDb.ts';
import {
  ADMIN_COOKIE_NAME,
  createFreeStoreSession,
  DEVICE_COOKIE_NAME,
  DEVICE_COOKIE_TTL_MS,
  FREE_STORE_COOKIE_NAME,
  FREE_STORE_SESSION_TTL_MS,
  requireAdmin,
  requireAuthenticatedFreeUser,
  revokeAllFreeUserSessions,
  revokeFreeStoreSessionToken,
  signDeviceToken,
  verifySignedDeviceToken,
} from '../middleware.ts';
import {
  clearSessionCookie,
  createRateLimiter,
  getClientIp,
  hashToken,
  resolveSafeStoragePath,
  setSessionCookie,
  STORAGE_DIR,
  timingSafeEqualStr,
  validateImageMagicBytes,
  validateSafeUrl,
  verifyServerPayload,
} from '../security.ts';
import {
  logAdminAudit,
  logSecurityEvent,
  trackFailedAttemptSignal,
  verifyAdminReauthOrRespond,
} from '../securityDb.ts';
import {
  createVideoUploadMiddleware,
  getVideoRecordById,
  normalizeBoolInt,
  normalizeDeliveryMode,
  normalizePreferredDelivery,
  normalizeUploadSource,
  saveUploadedVideoFromMulter,
  streamVideoWithRange,
  toVideoAdminMeta,
} from '../videosDb.ts';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024, // 5 MB max per sample image
    files: 3, // Up to 3 sample images per product
  },
});

const freeAuthLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 25,
  keyPrefix: 'fs_user_auth',
});

const freeRegisterLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 12,
  keyPrefix: 'fs_user_register',
});

const adStartLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 20,
  keyPrefix: 'gf_ad_start',
});

const purchaseLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 20,
  keyPrefix: 'gf_points_buy',
});

const postbackLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 120,
  keyPrefix: 'gf_ad_postback',
});

const deviceSyncLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 60,
  keyPrefix: 'gf_device_sync',
});

function parsePositiveId(raw: string): number | null {
  const num = Number(raw);
  if (!Number.isInteger(num) || num <= 0) return null;
  return num;
}

function getClientCountry(req: import('express').Request): string | null {
  const raw =
    req.headers['cf-ipcountry'] ||
    req.headers['x-appengine-country'] ||
    req.headers['x-country-code'] ||
    '';
  const str = String(raw || '').trim().toUpperCase();
  return /^[A-Z]{2}$/.test(str) ? str : null;
}

// ============================================================
// PUBLIC & USER-AUTHENTICATED GET FREE REWARDS ROUTER
// Mount at: /api/get-free
// ============================================================
export const getFreeRewardsRouter = Router();

// ================= ISOLATED FREE STORE AUTH ROUTES =================

getFreeRewardsRouter.post('/device/sync', deviceSyncLimiter, (req, res) => {
  try {
    const rawCookie = req.cookies?.[DEVICE_COOKIE_NAME] as string | undefined;
    const tokenRes = verifySignedDeviceToken(rawCookie);
    const clientDeviceId =
      typeof req.body?.clientDeviceId === 'string' ? req.body.clientDeviceId : null;
    const browserFingerprint =
      typeof req.body?.browserFingerprint === 'string' ? req.body.browserFingerprint : null;

    const synced = syncDeviceIdentityRecord({
      cookieRawDeviceId: tokenRes.valid ? tokenRes.rawDeviceId : null,
      cookieTampered: tokenRes.tampered,
      clientDeviceIdRaw: clientDeviceId,
      browserFingerprintRaw: browserFingerprint,
      ip: getClientIp(req),
      userAgent: String(req.headers['user-agent'] || ''),
    });

    if (synced.issueNewCookieRawId) {
      setSessionCookie(
        res,
        req,
        DEVICE_COOKIE_NAME,
        signDeviceToken(synced.issueNewCookieRawId),
        DEVICE_COOKIE_TTL_MS
      );
    }

    res.json({ ok: true, synced: true });
  } catch {
    res.status(500).json({ error: 'Unable to synchronize device verification.' });
  }
});

getFreeRewardsRouter.get('/auth/me', requireAuthenticatedFreeUser, (req, res) => {
  res.json({ user: req.freeUser });
});

getFreeRewardsRouter.post('/auth/register', freeRegisterLimiter, (_req, res) => {
  res.status(410).json({
    ok: false,
    disabled: true,
    error: 'New FREE STORE registration has been disabled. Please sign in with your existing account.',
  });
});

getFreeRewardsRouter.get('/auth/config', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const db = getDb();
  const appVerificationRequired = getFreeStoreAppVerificationRequired(db);
  const botCfg = getBotPurchaseSettingsPublic(db);
  const rawUsername = String(botCfg.bot_username || '').trim().replace(/^@+/, '');
  const validUsername = /^[A-Za-z0-9_]{3,64}$/.test(rawUsername) ? rawUsername : '';
  res.json({
    ok: true,
    app_verification_required: appVerificationRequired,
    telegram_bot_enabled: Boolean(botCfg.bot_enabled),
    telegram_bot_url: validUsername ? `https://t.me/${validUsername}?start=freecode` : '',
  });
});

getFreeRewardsRouter.post('/auth/login', freeAuthLimiter, async (req, res) => {
  try {
    const identifier =
      typeof req.body?.identifier === 'string' ? req.body.identifier.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!identifier || !password) {
      res.status(400).json({ error: 'Login identifier and password are required.' });
      return;
    }

    const authRes = await authenticateFreeStoreUser({ identifier, password });
    if (!authRes.ok) {
      res.status(authRes.statusCode).json({
        ok: false,
        blocked: Boolean(authRes.blocked),
        error: authRes.error,
      });
      return;
    }

    const clientIp = getClientIp(req);
    const rawDeviceCookie = req.cookies?.[DEVICE_COOKIE_NAME] as string | undefined;
    const deviceCookieCheck = verifySignedDeviceToken(rawDeviceCookie);
    try {
      const linkRes = linkDeviceOnFreeStoreLogin({
        freeUserId: authRes.user.id,
        cookieRawDeviceId: deviceCookieCheck.valid ? deviceCookieCheck.rawDeviceId : null,
        cookieTampered: deviceCookieCheck.tampered,
        clientDeviceIdRaw:
          typeof req.body?.clientDeviceId === 'string' ? req.body.clientDeviceId : null,
        browserFingerprintRaw:
          typeof req.body?.browserFingerprint === 'string' ? req.body.browserFingerprint : null,
        ip: clientIp,
        userAgent: String(req.headers['user-agent'] || ''),
      });
      if (linkRes.issueNewCookieRawId) {
        setSessionCookie(
          res,
          req,
          DEVICE_COOKIE_NAME,
          signDeviceToken(linkRes.issueNewCookieRawId),
          DEVICE_COOKIE_TTL_MS
        );
      }
    } catch {
      // Do not fail valid sign-in if device linking throws non-fatally
    }

    const { token, expiresAt } = createFreeStoreSession(
      authRes.user.id,
      FREE_STORE_SESSION_TTL_MS,
      clientIp
    );
    setSessionCookie(res, req, FREE_STORE_COOKIE_NAME, token, FREE_STORE_SESSION_TTL_MS);

    res.json({
      ok: true,
      user: {
        id: authRes.user.id,
        user_code: authRes.user.user_code,
        username: authRes.user.username,
        contact_type: authRes.user.contact_type,
        contact_value: authRes.user.contact_value,
        referral_code: authRes.user.referral_code,
        points_balance: authRes.user.points_balance,
        status: authRes.user.status,
        last_login: authRes.user.last_login,
        created_at: authRes.user.created_at,
        session_expires_at: expiresAt,
      },
    });
  } catch {
    res.status(500).json({ error: 'Unable to sign in to FREE STORE right now.' });
  }
});

getFreeRewardsRouter.post('/auth/logout', (req, res) => {
  const rawToken = req.cookies?.[FREE_STORE_COOKIE_NAME] as string | undefined;
  revokeFreeStoreSessionToken(rawToken);
  clearSessionCookie(res, req, FREE_STORE_COOKIE_NAME);
  res.json({ ok: true });
});

/**
 * Trusted server-to-server video ad completion callback/postback.
 * Supports GET or POST from an approved video advertising network.
 * Never trusts client-side claims; always verifies cryptographic secret/signature.
 */
getFreeRewardsRouter.all('/ads/postback', postbackLimiter, (req, res) => {
  const src: Record<string, unknown> = {
    ...(req.query as Record<string, unknown>),
    ...(typeof req.body === 'object' && req.body ? (req.body as Record<string, unknown>) : {}),
  };

  const userIdentifier = String(
    src.userID || src.userId || src.user_id || src.uid || ''
  ).trim();
  const externalTxId = String(
    src.transactionID || src.transaction_id || src.tx_id || src.txId || src.conversion_id || ''
  ).trim();
  const sessionToken = String(
    src.subid || src.sub_id || src.sessionToken || src.session_token || ''
  ).trim();
  const providedSecret = String(
    src.secret || req.headers['x-postback-secret'] || ''
  ).trim();
  const providedHash = String(src.hash || src.signature || src.sig || '').trim();
  const ip = String(src.ip || src.user_ip || '').trim();
  const revenue = src.revenue !== undefined ? String(src.revenue) : '';
  const currencyReward =
    src.currencyReward !== undefined
      ? String(src.currencyReward)
      : src.reward !== undefined
      ? String(src.reward)
      : '';
  const mediaFormat = String(
    src.offer_type || src.format || src.media_type || src.ad_type || ''
  ).trim();

  const result = verifyAndCreditAdPostback({
    userIdentifier,
    externalTxId,
    sessionToken: sessionToken || undefined,
    providedSecret: providedSecret || undefined,
    providedHash: providedHash || undefined,
    ip,
    revenue,
    currencyReward,
    mediaFormat: mediaFormat || undefined,
    rawMetadata: src,
  });

  if (!result.ok) {
    if (result.status === 'INVALID_SIGNATURE' || result.status === 'REJECTED_NON_VIDEO') {
      logSecurityEvent(getDb(), {
        severity: 'warning',
        eventType: `AD_POSTBACK_${result.status}`,
        actorType: 'postback',
        actorIdentifier: userIdentifier || 'unknown',
        ipAddress: getClientIp(req),
        path: req.originalUrl,
        details: result.error || result.status,
      });
    }
    const code =
      result.status === 'INVALID_SIGNATURE' || result.status === 'SECRET_NOT_CONFIGURED'
        ? 401
        : result.status === 'LIMIT_REACHED'
        ? 429
        : 400;
    res.status(code).json(result);
    return;
  }

  res.status(200).json(result);
});

/**
 * Public catalog for the PAY WITH POINTS store (never exposes download URLs).
 */
getFreeRewardsRouter.get('/points-store/products', (_req, res) => {
  const products = listPointsProducts(false);
  res.json({ ok: true, products });
});

function hasValidAdminCookie(req: import('express').Request): boolean {
  const rawAdminToken = req.cookies?.[ADMIN_COOKIE_NAME] as string | undefined;
  if (!rawAdminToken) return false;
  try {
    const db = getDb();
    const row = db
      .prepare(
        `SELECT s.subject_id
         FROM sessions s
         JOIN admins a ON a.id = s.subject_id
         WHERE s.token_hash = ? AND s.role = 'admin' AND s.expires_at > ?`
      )
      .get(hashToken(rawAdminToken), new Date().toISOString()) as
      | { subject_id: number }
      | undefined;
    return Boolean(row);
  } catch {
    return false;
  }
}

function sha256HexLocal(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

/**
 * Serves sample images for PAY WITH POINTS products safely from STORAGE_DIR.
 * When Sample Access Protection or Protected Media Access is enabled,
 * direct permanent unauthenticated URLs are blocked and require a short-lived signed ?mt= token
 * (or a valid Admin session cookie for dashboard previews).
 */
getFreeRewardsRouter.get('/points-store/products/:id/sample-image/:slot', (req, res) => {
  const productId = parsePositiveId(req.params.id);
  const slot = Number(req.params.slot);
  if (!productId || (slot !== 1 && slot !== 2 && slot !== 3)) {
    res.status(400).json({ error: 'Invalid sample image request.' });
    return;
  }

  const product = getPointsProductById(productId);
  if (!product) {
    res.status(404).json({ error: 'Product not found.' });
    return;
  }

  const isAdminViewer = hasValidAdminCookie(req);
  if (!isAdminViewer && product.is_enabled !== 1) {
    res.status(404).json({ error: 'Product not found.' });
    return;
  }

  const settings = getGetFreeSettings();
  const sampleRequired =
    settings.sample_access_enabled === 1 && Boolean(settings.sample_access_password_hash);

  if (!isAdminViewer) {
    const rawMt = typeof req.query.mt === 'string' ? req.query.mt : '';
    const parsedTemp = verifyServerPayload(rawMt, 'get_free_sample_media');
    const parsedStore = !parsedTemp ? verifyServerPayload(rawMt, 'get_free_points_sample_media') : null;
    const parsed = parsedTemp || parsedStore;

    if (!parsed) {
      res.status(401).json({ error: 'Protected media token missing or expired.' });
      return;
    }

    const sessionId = Number(parsed.sampleSessionId);
    const sessionValid =
      Number.isInteger(sessionId) && sessionId > 0
        ? parsedTemp
          ? validateFreeSampleSessionById(sessionId)
          : validatePointsStoreSampleSessionById(sessionId)
        : false;
    if (!sessionValid) {
      res.status(403).json({
        error: parsedTemp
          ? 'Temporary 15-second sample viewing session has expired.'
          : 'Points Store samples session has expired. Please enter the Samples Access Code again.',
        expired: true,
      });
      return;
    }

    const expectedEntryDigest = sha256HexLocal((settings.access_code || '').trim());
    const expectedSampleDigest = sampleRequired
      ? sha256HexLocal(settings.sample_access_password_hash || '')
      : '';

    const tokenMatchesMedia =
      Number(parsed.productId) === productId &&
      Number(parsed.slot) === slot &&
      typeof parsed.entryDigest === 'string' &&
      timingSafeEqualStr(parsed.entryDigest, expectedEntryDigest) &&
      (!sampleRequired ||
        (typeof parsed.sampleDigest === 'string' &&
          timingSafeEqualStr(parsed.sampleDigest, expectedSampleDigest)));

    if (!tokenMatchesMedia) {
      res.status(403).json({ error: 'Protected media access denied.' });
      return;
    }
  }

  const filename =
    slot === 1
      ? product.sample_image_1
      : slot === 2
      ? product.sample_image_2
      : product.sample_image_3;

  if (!filename) {
    res.status(404).json({ error: 'Sample image not found.' });
    return;
  }

  const resolved = resolveSafeStoragePath(filename);
  if (!resolved || !fs.existsSync(resolved)) {
    res.status(404).json({ error: 'Sample image file missing.' });
    return;
  }

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.sendFile(resolved);
});

/**
 * User rewards overview (balance, referral ID & link, ad window state, transactions, purchases, and support request link).
 * Strictly requires an authenticated FREE STORE user session.
 */
getFreeRewardsRouter.get('/rewards/overview', requireAuthenticatedFreeUser, (req, res) => {
  try {
    const overview = getUserRewardsOverview(req.freeUser!.id);
    const products = listPointsProducts(false);
    const gfSettings = getGetFreeSettings();
    const safeSupportUrl = validateSafeUrl(gfSettings.support_contact_url, true) || '';
    res.json({
      ok: true,
      ...overview,
      products,
      requestAccessSupport: {
        enabled: gfSettings.request_access_enabled === 1 && Boolean(safeSupportUrl),
        supportContactUrl: safeSupportUrl,
      },
    });
  } catch (err) {
    if (err instanceof GetFreeRewardsError) {
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }
    res.status(500).json({ error: 'Failed to load GET FREE rewards overview.' });
  }
});

/**
 * Creates a server-side watch intent session ONLY if a video-only provider is configured,
 * enabled, and the user has remaining ads inside their rolling 12-hour window.
 * Does NOT award points — points are only awarded upon verified S2S postback.
 */
getFreeRewardsRouter.post('/ads/start', requireAuthenticatedFreeUser, adStartLimiter, (req, res) => {
  try {
    const result = startVideoAdWatchSession({
      freeUserId: req.freeUser!.id,
      countryCode: getClientCountry(req),
      ipHash: hashSignal(getClientIp(req)),
    });

    if (!result.available) {
      const status =
        result.reason === 'LIMIT_REACHED'
          ? 429
          : !result.configured
          ? 503
          : 404;
      res.status(status).json({ ok: false, ...result });
      return;
    }

    res.json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof GetFreeRewardsError) {
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }
    res.status(500).json({ error: 'Unable to start advertisement session.' });
  }
});

/**
 * Atomic purchase in the PAY WITH POINTS store.
 */
getFreeRewardsRouter.post(
  '/points-store/purchase',
  requireAuthenticatedFreeUser,
  purchaseLimiter,
  (req, res) => {
    try {
      const productId = parsePositiveId(String(req.body?.productId ?? ''));
      if (!productId) {
        res.status(400).json({ error: 'Invalid product ID.' });
        return;
      }

      const clientRequestId =
        typeof req.body?.clientRequestId === 'string' ? req.body.clientRequestId.trim() : undefined;

      const result = purchasePointsProduct({
        freeUserId: req.freeUser!.id,
        productId,
        clientRequestId,
      });

      res.status(result.alreadyProcessed ? 200 : 201).json({
        ok: true,
        ...result,
      });
    } catch (err) {
      if (err instanceof GetFreeRewardsError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      res.status(500).json({ error: 'Unable to complete points purchase.' });
    }
  }
);

getFreeRewardsRouter.get('/points-store/my-purchases', requireAuthenticatedFreeUser, (req, res) => {
  try {
    const overview = getUserRewardsOverview(req.freeUser!.id);
    res.json({
      ok: true,
      purchases: overview.purchases,
      pointsBalance: overview.profile.points_balance,
    });
  } catch (err) {
    if (err instanceof GetFreeRewardsError) {
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }
    res.status(500).json({ error: 'Failed to load purchases.' });
  }
});

const verifyDownloadCodeLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 45,
  keyPrefix: 'gf-verify-download-code',
});

/**
 * Verifies the user-entered product Download Code on the server and returns
 * the resolved download URL only for that specific verified purchase.
 */
getFreeRewardsRouter.post(
  '/points-store/purchases/:orderUid/verify-download',
  requireAuthenticatedFreeUser,
  verifyDownloadCodeLimiter,
  (req, res) => {
    try {
      const orderUid = String(req.params.orderUid || '').trim();
      const downloadCode =
        typeof req.body?.downloadCode === 'string' ? req.body.downloadCode : '';

      const result = verifyPointsPurchaseDownloadCode({
        freeUserId: req.freeUser!.id,
        orderUid,
        downloadCode,
      });

      res.json(result);
    } catch (err) {
      if (err instanceof GetFreeRewardsError) {
        if (err.code === 'INVALID_DOWNLOAD_CODE') {
          const clientIp = getClientIp(req);
          const spike = trackFailedAttemptSignal(
            `gf_dl_code_fail:${req.freeUser!.id}:${clientIp}`,
            10 * 60_000,
            6
          );
          if (spike.thresholdReached) {
            logSecurityEvent(getDb(), {
              severity: 'warning',
              eventType: 'REPEATED_PRODUCT_DOWNLOAD_CODE_FAILURE',
              actorType: 'free_user',
              actorIdentifier: req.freeUser!.user_code,
              ipAddress: clientIp,
              path: req.originalUrl,
              details: `Repeated invalid Points Store Download Code attempts (${spike.count} in 10m).`,
            });
          }
        }
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      res.status(500).json({ error: 'Unable to verify download code.' });
    }
  }
);

function handlePointsStoreVideoRequest(
  req: import('express').Request,
  res: import('express').Response,
  asAttachment: boolean
): void {
  const productId = parsePositiveId(req.params.productId);
  if (!productId) {
    res.status(400).json({ error: 'Invalid product ID.' });
    return;
  }

  const product = getPointsProductById(productId);
  if (!product || !product.video_id) {
    res.status(404).json({ error: 'Video not found for this Points Shop product.' });
    return;
  }

  const deliveryMode = normalizeDeliveryMode(product.delivery_mode, 'link');
  if (deliveryMode !== 'video' && deliveryMode !== 'both') {
    res.status(404).json({ error: 'Direct video delivery is not enabled for this product.' });
    return;
  }

  const db = getDb();
  const record = getVideoRecordById(db, product.video_id);
  if (!record) {
    res.status(404).json({ error: 'Video file not found in Video Library.' });
    return;
  }

  if (!asAttachment && record.playback_enabled !== 1) {
    res.status(403).json({ error: 'Direct video playback is disabled for this product.' });
    return;
  }
  if (asAttachment && record.download_enabled !== 1) {
    res.status(403).json({ error: 'Direct video download is disabled for this product.' });
    return;
  }

  const rawPt = typeof req.query.pt === 'string' ? req.query.pt : '';
  const parsed = rawPt ? verifyServerPayload(rawPt, 'points_video_access') : null;
  const tokenValid =
    parsed !== null &&
    Number(parsed.freeUserId) === req.freeUser!.id &&
    Number(parsed.productId) === productId &&
    Number(parsed.videoId) === record.id;

  let purchaseValid = false;
  if (!tokenValid) {
    const purchased = db
      .prepare(
        `SELECT id FROM free_store_points_purchases
         WHERE free_user_id = ? AND product_id = ? AND status = 'COMPLETED'
         LIMIT 1`
      )
      .get(req.freeUser!.id, productId);
    purchaseValid = Boolean(purchased);
  }

  if (!tokenValid && !purchaseValid) {
    res.status(403).json({ error: 'Completed purchase or Download Code verification is required.' });
    return;
  }

  streamVideoWithRange(req, res, {
    record,
    asAttachment,
    downloadDisplayName: record.original_display_name || `${product.name}.mp4`,
  });
}

getFreeRewardsRouter.get(
  '/points-store/videos/:productId/stream',
  requireAuthenticatedFreeUser,
  (req, res) => {
    handlePointsStoreVideoRequest(req, res, false);
  }
);

getFreeRewardsRouter.get(
  '/points-store/videos/:productId/download',
  requireAuthenticatedFreeUser,
  (req, res) => {
    handlePointsStoreVideoRequest(req, res, true);
  }
);

// ============================================================
// ADMIN GET FREE MANAGEMENT ROUTER (REWARDS / ADS / STORE / USERS)
// Mount at: /api/admin/get-free/rewards
// ============================================================
export const getFreeRewardsAdminRouter = Router();
getFreeRewardsAdminRouter.use(requireAdmin);

getFreeRewardsAdminRouter.get('/overview', (_req, res) => {
  try {
    const data = getAdminGetFreeRewardsDashboard();
    res.json({ ok: true, ...data });
  } catch {
    res.status(500).json({ error: 'Failed to load GET FREE rewards management data.' });
  }
});

getFreeRewardsAdminRouter.post(
  '/products/upload-video',
  createVideoUploadMiddleware('points-store'),
  (req, res) => {
    try {
      const db = getDb();
      const record = saveUploadedVideoFromMulter(db, {
        storeCategory: 'points-store',
        file: req.file,
        playbackEnabled: normalizeBoolInt(req.body?.playbackEnabled ?? req.body?.playback_enabled, 1),
        downloadEnabled: normalizeBoolInt(req.body?.downloadEnabled ?? req.body?.download_enabled, 1),
        preferredDelivery: normalizePreferredDelivery(
          req.body?.preferredDelivery ?? req.body?.preferred_delivery,
          'video'
        ),
        deliveryMode: normalizeDeliveryMode(req.body?.deliveryMode ?? req.body?.delivery_mode, 'video'),
        uploadSource: normalizeUploadSource(req.body?.uploadSource ?? req.body?.upload_source, 'PHONE'),
      });
      res.status(201).json({ ok: true, video: toVideoAdminMeta(record) });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to upload MP4 video file.',
      });
    }
  }
);

getFreeRewardsAdminRouter.post('/products', (req, res) => {
  try {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const description =
      typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    const pointsPrice = Number(req.body?.points_price);
    const downloadUrl =
      typeof req.body?.download_url === 'string' ? req.body.download_url.trim() : '';
    const downloadCode =
      typeof req.body?.download_code === 'string' ? req.body.download_code.trim() : '';
    const deliveryMode = normalizeDeliveryMode(
      req.body?.delivery_mode ?? req.body?.deliveryMode,
      'link'
    );
    const preferredDelivery = normalizePreferredDelivery(
      req.body?.preferred_delivery ?? req.body?.preferredDelivery,
      'video'
    );
    const rawVideoId = req.body?.video_id ?? req.body?.videoId;
    const videoId =
      rawVideoId !== undefined && rawVideoId !== null && rawVideoId !== ''
        ? Number(rawVideoId)
        : null;
    const playbackEnabled = normalizeBoolInt(
      req.body?.playback_enabled ?? req.body?.playbackEnabled,
      1
    );
    const downloadEnabled = normalizeBoolInt(
      req.body?.download_enabled ?? req.body?.downloadEnabled,
      1
    );
    const isAvailable =
      req.body?.is_available === false || req.body?.is_available === 0 ? 0 : 1;
    const isEnabled =
      req.body?.is_enabled === false || req.body?.is_enabled === 0 ? 0 : 1;

    if (!name || name.length > 150) {
      res.status(400).json({ error: 'Product name is required (max 150 characters).' });
      return;
    }
    if (description.length > 1000) {
      res.status(400).json({ error: 'Description must be 1000 characters or fewer.' });
      return;
    }
    if (!Number.isInteger(pointsPrice) || pointsPrice <= 0 || pointsPrice > 1_000_000) {
      res.status(400).json({ error: 'Points price must be a positive whole number.' });
      return;
    }
    if ((deliveryMode === 'link' || deliveryMode === 'both') && !downloadUrl) {
      res.status(400).json({ error: 'Download URL or delivery reference is required.' });
      return;
    }
    if (!downloadCode || downloadCode.length > 128) {
      res.status(400).json({ error: 'Product Download Code is required (max 128 characters).' });
      return;
    }

    const product = createPointsProduct({
      name,
      description,
      points_price: pointsPrice,
      download_url: downloadUrl,
      download_code: downloadCode,
      video_id: videoId,
      delivery_mode: deliveryMode,
      preferred_delivery: preferredDelivery,
      playback_enabled: playbackEnabled,
      download_enabled: downloadEnabled,
      is_available: isAvailable,
      is_enabled: isEnabled,
    });
    res.status(201).json({ ok: true, product });
  } catch (err) {
    if (err instanceof GetFreeRewardsError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(500).json({ error: 'Failed to create points product.' });
  }
});

getFreeRewardsAdminRouter.put('/products/:id', (req, res) => {
  try {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid product ID.' });
      return;
    }

    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const description =
      typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    const pointsPrice = Number(req.body?.points_price);
    const downloadUrl =
      typeof req.body?.download_url === 'string' ? req.body.download_url.trim() : '';
    const downloadCode =
      typeof req.body?.download_code === 'string' ? req.body.download_code.trim() : undefined;
    const deliveryMode = normalizeDeliveryMode(
      req.body?.delivery_mode ?? req.body?.deliveryMode,
      'link'
    );
    const preferredDelivery = normalizePreferredDelivery(
      req.body?.preferred_delivery ?? req.body?.preferredDelivery,
      'video'
    );
    const rawVideoIdProvided =
      req.body?.video_id !== undefined || req.body?.videoId !== undefined;
    const rawVideoId = req.body?.video_id ?? req.body?.videoId;
    const videoId = rawVideoIdProvided
      ? rawVideoId !== null && rawVideoId !== ''
        ? Number(rawVideoId)
        : null
      : undefined;
    const playbackEnabled =
      req.body?.playback_enabled !== undefined || req.body?.playbackEnabled !== undefined
        ? normalizeBoolInt(req.body?.playback_enabled ?? req.body?.playbackEnabled, 1)
        : undefined;
    const downloadEnabled =
      req.body?.download_enabled !== undefined || req.body?.downloadEnabled !== undefined
        ? normalizeBoolInt(req.body?.download_enabled ?? req.body?.downloadEnabled, 1)
        : undefined;
    const isAvailable =
      req.body?.is_available === false || req.body?.is_available === 0 ? 0 : 1;
    const isEnabled =
      req.body?.is_enabled === false || req.body?.is_enabled === 0 ? 0 : 1;

    if (!name || name.length > 150) {
      res.status(400).json({ error: 'Product name is required (max 150 characters).' });
      return;
    }
    if (!Number.isInteger(pointsPrice) || pointsPrice <= 0 || pointsPrice > 1_000_000) {
      res.status(400).json({ error: 'Points price must be a positive whole number.' });
      return;
    }
    if (downloadCode !== undefined && (!downloadCode || downloadCode.length > 128)) {
      res.status(400).json({ error: 'Product Download Code is required (max 128 characters).' });
      return;
    }

    const product = updatePointsProduct(id, {
      name,
      description,
      points_price: pointsPrice,
      download_url: downloadUrl,
      download_code: downloadCode,
      video_id: videoId,
      delivery_mode: deliveryMode,
      preferred_delivery: preferredDelivery,
      playback_enabled: playbackEnabled,
      download_enabled: downloadEnabled,
      is_available: isAvailable,
      is_enabled: isEnabled,
    });
    res.json({ ok: true, product });
  } catch (err) {
    if (err instanceof GetFreeRewardsError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(500).json({ error: 'Failed to update points product.' });
  }
});

getFreeRewardsAdminRouter.delete('/products/:id', (req, res) => {
  try {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid product ID.' });
      return;
    }
    const removed = deletePointsProduct(id);
    if (!removed) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }

    const db = getDb();
    for (const fname of [removed.sample_image_1, removed.sample_image_2, removed.sample_image_3]) {
      if (fname && !isPointsProductSampleReferenced(db, fname)) {
        const p = resolveSafeStoragePath(fname);
        if (p && fs.existsSync(p)) {
          fs.unlinkSync(p);
        }
      }
    }

    res.json({ ok: true });
  } catch (err) {
    if (err instanceof GetFreeRewardsError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(500).json({ error: 'Failed to delete points product.' });
  }
});

getFreeRewardsAdminRouter.post(
  '/products/:id/sample-images',
  upload.fields([
    { name: 'slot1', maxCount: 1 },
    { name: 'slot2', maxCount: 1 },
    { name: 'slot3', maxCount: 1 },
  ]),
  (req, res) => {
    try {
      const id = parsePositiveId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid product ID.' });
        return;
      }
      const existing = getPointsProductById(id);
      if (!existing) {
        res.status(404).json({ error: 'Points product not found.' });
        return;
      }

      const fileMap = req.files as Record<string, Express.Multer.File[]> | undefined;
      const slots: (1 | 2 | 3)[] = [1, 2, 3];
      const uploadedSlots: number[] = [];

      fs.mkdirSync(STORAGE_DIR, { recursive: true });
      const db = getDb();

      for (const slot of slots) {
        const picked = fileMap?.[`slot${slot}`]?.[0];
        if (!picked) continue;

        const magic = validateImageMagicBytes(picked.buffer, picked.mimetype);
        if (!magic.valid) {
          res.status(400).json({
            error: `Sample image ${slot} must be a valid JPEG, PNG, WEBP, or GIF file.`,
          });
          return;
        }

        const safeName = `gf_prod_${id}_s${slot}_${crypto.randomBytes(8).toString('hex')}${magic.ext}`;
        const destPath = path.resolve(STORAGE_DIR, safeName);
        if (!destPath.startsWith(STORAGE_DIR + path.sep)) {
          res.status(400).json({ error: 'Invalid upload destination.' });
          return;
        }
        fs.writeFileSync(destPath, picked.buffer);

        const { previousFilename } = setPointsProductSampleImage(id, slot, safeName);
        if (
          previousFilename &&
          previousFilename !== safeName &&
          !isPointsProductSampleReferenced(db, previousFilename)
        ) {
          const oldPath = resolveSafeStoragePath(previousFilename);
          if (oldPath && fs.existsSync(oldPath)) {
            fs.unlinkSync(oldPath);
          }
        }
        uploadedSlots.push(slot);
      }

      if (uploadedSlots.length === 0) {
        res.status(400).json({ error: 'Please choose at least one sample image to upload.' });
        return;
      }

      res.json({ ok: true, uploadedSlots, product: getPointsProductById(id) });
    } catch {
      res.status(500).json({ error: 'Failed to upload sample images.' });
    }
  }
);

getFreeRewardsAdminRouter.delete('/products/:id/sample-image', (req, res) => {
  try {
    const id = parsePositiveId(req.params.id);
    const slot = Number(req.query.slot);
    if (!id || (slot !== 1 && slot !== 2 && slot !== 3)) {
      res.status(400).json({ error: 'Invalid product ID or image slot.' });
      return;
    }

    const { previousFilename } = setPointsProductSampleImage(id, slot, null);
    const db = getDb();
    if (previousFilename && !isPointsProductSampleReferenced(db, previousFilename)) {
      const oldPath = resolveSafeStoragePath(previousFilename);
      if (oldPath && fs.existsSync(oldPath)) {
        fs.unlinkSync(oldPath);
      }
    }

    res.json({ ok: true });
  } catch (err) {
    if (err instanceof GetFreeRewardsError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(500).json({ error: 'Failed to remove sample image.' });
  }
});

getFreeRewardsAdminRouter.put('/ad-settings', async (req, res) => {
  try {
    if (!(await verifyAdminReauthOrRespond(req, res))) return;

    const providerName = String(req.body?.provider_name || 'none').trim();
    if (!['none', 'lootably', 'custom_video_postback'].includes(providerName)) {
      res.status(400).json({ error: 'Unsupported advertising provider selection.' });
      return;
    }

    const rawPlayerUrl = String(req.body?.provider_video_player_url || '').trim();
    const validatedPlayerUrl = validateSafeUrl(rawPlayerUrl, true);
    if (validatedPlayerUrl === null) {
      res.status(400).json({
        error: 'Video Ad Player URL must be a valid http:// or https:// URL.',
      });
      return;
    }

    const allowedCountries = String(req.body?.allowed_countries || '')
      .toUpperCase()
      .replace(/[^A-Z,]/g, '');

    const updated = updateAdSettingsFromAdmin({
      provider_name: providerName,
      ads_enabled: req.body?.ads_enabled === true || req.body?.ads_enabled === 1 ? 1 : 0,
      video_only_confirmed:
        req.body?.video_only_confirmed === true || req.body?.video_only_confirmed === 1 ? 1 : 0,
      allowed_countries: allowedCountries,
      provider_publisher_id: String(req.body?.provider_publisher_id || '').trim().slice(0, 128),
      provider_placement_id: String(req.body?.provider_placement_id || '').trim().slice(0, 128),
      provider_video_player_url: validatedPlayerUrl,
      provider_api_key:
        typeof req.body?.provider_api_key === 'string' ? req.body.provider_api_key : undefined,
      postback_secret:
        typeof req.body?.postback_secret === 'string' ? req.body.postback_secret : undefined,
    });

    logAdminAudit(getDb(), {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: 'GET_FREE_AD_SETTINGS_UPDATED',
      targetType: 'ad_settings',
      targetId: providerName,
      details: `Updated video ad provider settings (enabled=${updated.ads_enabled}).`,
      req,
    });

    res.json({ ok: true, adSettings: updated });
  } catch (err) {
    if (err instanceof GetFreeRewardsError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(500).json({ error: 'Failed to save advertisement settings.' });
  }
});

getFreeRewardsAdminRouter.put('/ad-slots/:slotNumber', (req, res) => {
  try {
    const slotNum = Number(req.params.slotNumber);
    if (!Number.isInteger(slotNum) || slotNum < 1 || slotNum > 10) {
      res.status(400).json({ error: 'Ad slot number must be between 1 and 10.' });
      return;
    }

    const rawUrl = String(req.body?.video_embed_url || '').trim();
    const safeUrl = validateSafeUrl(rawUrl, true);
    if (safeUrl === null) {
      res.status(400).json({ error: 'Slot video URL must be a valid http:// or https:// URL.' });
      return;
    }

    const slot = updateGetFreeAdSlot(slotNum, {
      title: String(req.body?.title || `Video Ad Slot #${slotNum}`).trim().slice(0, 120),
      provider_ad_unit_id: String(req.body?.provider_ad_unit_id || '').trim().slice(0, 128),
      video_embed_url: safeUrl,
      is_active: req.body?.is_active === false || req.body?.is_active === 0 ? 0 : 1,
    });

    res.json({ ok: true, slot });
  } catch {
    res.status(500).json({ error: 'Failed to update advertisement slot.' });
  }
});

getFreeRewardsAdminRouter.get('/users/:id', (req, res) => {
  try {
    const userId = parsePositiveId(req.params.id);
    if (!userId) {
      res.status(400).json({ error: 'Invalid user ID.' });
      return;
    }
    const detail = getAdminUserRewardsDetail(userId);
    res.json({ ok: true, ...detail });
  } catch (err) {
    if (err instanceof GetFreeRewardsError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(500).json({ error: 'Failed to load user rewards detail.' });
  }
});

getFreeRewardsAdminRouter.post('/users/:id/adjust-points', async (req, res) => {
  try {
    if (!(await verifyAdminReauthOrRespond(req, res))) return;

    const userId = parsePositiveId(req.params.id);
    if (!userId) {
      res.status(400).json({ error: 'Invalid user ID.' });
      return;
    }

    const delta = Number(req.body?.delta);
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : '';

    const result = adjustUserPointsByAdmin({
      targetUserId: userId,
      delta,
      reason,
      adminId: req.admin!.id,
      adminUsername: req.admin!.username,
    });

    const db = getDb();
    logAdminAudit(db, {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: 'GET_FREE_POINTS_ADJUSTED',
      targetType: 'free_store_user',
      targetId: userId,
      details: `Adjusted points by ${delta}${reason ? ` (${reason.slice(0, 80)})` : ''}`,
      req,
    });
    if (Math.abs(delta) >= 1000) {
      logSecurityEvent(db, {
        severity: 'high',
        eventType: 'UNUSUAL_BALANCE_OR_POINTS_CHANGE',
        actorType: 'admin',
        actorIdentifier: req.admin?.username || 'admin',
        ipAddress: getClientIp(req),
        path: req.originalUrl,
        details: `Large FREE STORE points adjustment (${delta >= 0 ? '+' : ''}${delta} pts) on user #${userId}.`,
      });
    }

    res.json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof GetFreeRewardsError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(500).json({ error: 'Failed to adjust user points.' });
  }
});

getFreeRewardsAdminRouter.post('/users/:id/status', (req, res) => {
  try {
    const userId = parsePositiveId(req.params.id);
    if (!userId) {
      res.status(400).json({ error: 'Invalid user ID.' });
      return;
    }
    const status = typeof req.body?.status === 'string' ? req.body.status.trim() : '';
    if (status !== 'active' && status !== 'blocked') {
      res.status(400).json({ error: 'Status must be "active" or "blocked".' });
      return;
    }

    const updated = setFreeStoreUserStatusByAdmin({
      targetUserId: userId,
      status,
    });

    logAdminAudit(getDb(), {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: 'FREE_STORE_USER_STATUS_UPDATED',
      targetType: 'free_store_user',
      targetId: userId,
      details: `Updated FREE STORE user ${updated.user_code} status to ${status}`,
      req,
    });

    res.json({
      ok: true,
      user: {
        id: updated.id,
        user_code: updated.user_code,
        status: updated.status,
      },
    });
  } catch (err) {
    if (err instanceof GetFreeRewardsError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(500).json({ error: 'Failed to update FREE STORE user status.' });
  }
});

getFreeRewardsAdminRouter.post('/users/:id/revoke-sessions', (req, res) => {
  try {
    const userId = parsePositiveId(req.params.id);
    if (!userId) {
      res.status(400).json({ error: 'Invalid user ID.' });
      return;
    }
    const detail = getAdminUserRewardsDetail(userId);
    revokeAllFreeUserSessions(userId);

    const db = getDb();
    logAdminAudit(db, {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: 'ADMIN_REVOKED_FREE_USER_SESSIONS',
      targetType: 'free_store_user',
      targetId: userId,
      details: `Revoked all active FREE STORE sessions for user ${detail.user.user_code}`,
      req,
    });
    logSecurityEvent(db, {
      severity: 'info',
      eventType: 'ADMIN_REVOKED_FREE_USER_SESSIONS',
      actorType: 'admin',
      actorIdentifier: req.admin?.username || 'admin',
      ipAddress: getClientIp(req),
      path: req.originalUrl,
      details: `Revoked active FREE STORE sessions for user ${detail.user.user_code}`,
    });

    res.json({ ok: true });
  } catch (err) {
    if (err instanceof GetFreeRewardsError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(500).json({ error: 'Failed to revoke FREE STORE user sessions.' });
  }
});

// ================= ADMIN DEVICE & REFERRAL FRAUD PROTECTION =================

getFreeRewardsAdminRouter.get('/fraud/overview', (_req, res) => {
  try {
    const data = getAdminDeviceFraudDashboard();
    res.json({ ok: true, ...data });
  } catch {
    res.status(500).json({ error: 'Failed to load device and referral fraud protection data.' });
  }
});

getFreeRewardsAdminRouter.get('/fraud/devices/:deviceId/accounts', (req, res) => {
  try {
    const deviceId = parsePositiveId(req.params.deviceId);
    if (!deviceId) {
      res.status(400).json({ error: 'Invalid device ID.' });
      return;
    }
    const detail = getRelatedAccountsForDevice(deviceId);
    res.json({ ok: true, ...detail });
  } catch (err) {
    if (err instanceof GetFreeRewardsError) {
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }
    res.status(500).json({ error: 'Failed to load related accounts for device.' });
  }
});

getFreeRewardsAdminRouter.post('/fraud/referrals/:referralId/approve', (req, res) => {
  try {
    const referralId = parsePositiveId(req.params.referralId);
    if (!referralId) {
      res.status(400).json({ error: 'Invalid referral ID.' });
      return;
    }
    const result = approveReferralRewardByAdmin({
      referralId,
      adminUsername: req.admin!.username,
    });

    logAdminAudit(getDb(), {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: 'FRAUD_REFERRAL_APPROVED',
      targetType: 'free_store_referral',
      targetId: referralId,
      details: `Approved referral #${referralId} (+${result.points_awarded} pts to ${result.referrer_user_code})`,
      req,
    });

    res.json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof GetFreeRewardsError) {
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }
    res.status(500).json({ error: 'Failed to approve referral reward.' });
  }
});

getFreeRewardsAdminRouter.post('/fraud/referrals/:referralId/reject', (req, res) => {
  try {
    const referralId = parsePositiveId(req.params.referralId);
    if (!referralId) {
      res.status(400).json({ error: 'Invalid referral ID.' });
      return;
    }
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : '';
    const result = rejectReferralRewardByAdmin({
      referralId,
      reason,
      adminUsername: req.admin!.username,
    });

    logAdminAudit(getDb(), {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: 'FRAUD_REFERRAL_REJECTED',
      targetType: 'free_store_referral',
      targetId: referralId,
      details: `Rejected referral #${referralId} (${result.referred_user_code})`,
      req,
    });

    res.json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof GetFreeRewardsError) {
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }
    res.status(500).json({ error: 'Failed to reject referral reward.' });
  }
});

getFreeRewardsAdminRouter.post('/fraud/users/:freeUserId/mark-legitimate', (req, res) => {
  try {
    const freeUserId = parsePositiveId(req.params.freeUserId);
    if (!freeUserId) {
      res.status(400).json({ error: 'Invalid FREE STORE user ID.' });
      return;
    }
    const result = markFreeStoreRegistrationLegitimate({
      freeUserId,
      adminUsername: req.admin!.username,
    });

    logAdminAudit(getDb(), {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: 'FRAUD_REGISTRATION_MARKED_LEGITIMATE',
      targetType: 'free_store_user',
      targetId: freeUserId,
      details: `Marked FREE STORE registration ${result.user_code} as legitimate`,
      req,
    });

    res.json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof GetFreeRewardsError) {
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }
    res.status(500).json({ error: 'Failed to mark registration as legitimate.' });
  }
});

getFreeRewardsAdminRouter.post('/fraud/devices/:deviceId/restrict', (req, res) => {
  try {
    const deviceId = parsePositiveId(req.params.deviceId);
    if (!deviceId) {
      res.status(400).json({ error: 'Invalid device ID.' });
      return;
    }
    const restricted =
      req.body?.restricted === true || req.body?.restricted === 1 || req.body?.restricted === 'true';
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : '';

    const result = setDeviceReferralRestrictionByAdmin({
      deviceId,
      restricted,
      reason,
      adminUsername: req.admin!.username,
    });

    logAdminAudit(getDb(), {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: restricted ? 'FRAUD_DEVICE_RESTRICTED' : 'FRAUD_DEVICE_UNRESTRICTED',
      targetType: 'free_store_device',
      targetId: deviceId,
      details: `${restricted ? 'Restricted' : 'Unrestricted'} referral eligibility for ${
        result.masked_device_id
      }`,
      req,
    });

    res.json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof GetFreeRewardsError) {
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }
    res.status(500).json({ error: 'Failed to update device referral restriction.' });
  }
});

// ================= ADMIN FREE STORE POINTS MANAGEMENT (FREE STORE ONLY) =================

getFreeRewardsAdminRouter.get('/points-management/lookup', (req, res) => {
  try {
    const userCode = typeof req.query.userCode === 'string' ? req.query.userCode.trim() : '';
    const data = lookupFreeStoreUserByCodeForAdmin(userCode);
    res.json({ ok: true, ...data });
  } catch (err) {
    if (err instanceof GetFreeRewardsError) {
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }
    res.status(500).json({ error: 'Failed to look up FREE STORE user.' });
  }
});

getFreeRewardsAdminRouter.get('/points-management/history', (req, res) => {
  try {
    const limit = Number(req.query.limit || 100);
    const userCode = typeof req.query.userCode === 'string' ? req.query.userCode.trim() : undefined;
    const history = listManualFreeStorePointsHistory(limit, userCode);
    res.json({ ok: true, history });
  } catch (err) {
    if (err instanceof GetFreeRewardsError) {
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }
    res.status(500).json({ error: 'Failed to load manual points additions history.' });
  }
});

getFreeRewardsAdminRouter.post('/points-management/add', (req, res) => {
  try {
    const userCode = typeof req.body?.userCode === 'string' ? req.body.userCode.trim() : '';
    const amount = Number(req.body?.amount);
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    const clientRequestId =
      typeof req.body?.clientRequestId === 'string' ? req.body.clientRequestId.trim() : '';

    if (!Number.isInteger(amount) || amount <= 0) {
      res.status(400).json({
        error: 'Points amount must be a positive whole number greater than 0.',
        code: 'INVALID_POINTS_AMOUNT',
      });
      return;
    }

    const result = addManualFreeStorePointsByAdmin({
      userCode,
      amount,
      reason,
      adminId: req.admin!.id,
      adminUsername: req.admin!.username,
      clientRequestId: clientRequestId || undefined,
    });

    if (!result.alreadyProcessed) {
      const db = getDb();
      logAdminAudit(db, {
        adminId: req.admin?.id,
        adminUsername: req.admin?.username || 'admin',
        action: 'FREE_STORE_MANUAL_POINTS_ADDED',
        targetType: 'free_store_user',
        targetId: result.user_id,
        details: `Added +${result.points_added} points to FREE STORE user ${result.user_code} (balance: ${result.points_before} -> ${result.points_balance})${
          reason ? ` · Note: ${reason.slice(0, 80)}` : ''
        }`,
        req,
      });
      if (result.points_added >= 1000) {
        logSecurityEvent(db, {
          severity: 'high',
          eventType: 'UNUSUAL_BALANCE_OR_POINTS_CHANGE',
          actorType: 'admin',
          actorIdentifier: req.admin?.username || 'admin',
          ipAddress: getClientIp(req),
          path: req.originalUrl,
          details: `Large manual FREE STORE points addition (+${result.points_added} pts) on user ${result.user_code}.`,
        });
      }
    }

    const refreshed = lookupFreeStoreUserByCodeForAdmin(result.user_code);

    res.status(result.alreadyProcessed ? 200 : 201).json({
      ok: true,
      alreadyProcessed: result.alreadyProcessed,
      user: refreshed.user,
      previousBalance: result.points_before,
      pointsAdded: result.points_added,
      newBalance: result.points_balance,
      historyItem: result.historyItem,
    });
  } catch (err) {
    if (err instanceof GetFreeRewardsError) {
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }
    res.status(500).json({ error: 'Failed to add FREE STORE points.' });
  }
});

