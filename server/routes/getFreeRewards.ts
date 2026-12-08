import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { Router } from 'express';
import multer from 'multer';
import { getDb } from '../db.ts';
import {
  adjustUserPointsByAdmin,
  createPointsProduct,
  deletePointsProduct,
  getAdminGetFreeRewardsDashboard,
  getAdminUserRewardsDetail,
  getPointsProductById,
  GetFreeRewardsError,
  getUserRewardsOverview,
  hashSignal,
  isPointsProductSampleReferenced,
  listPointsProducts,
  purchasePointsProduct,
  setPointsProductSampleImage,
  startVideoAdWatchSession,
  updateAdSettingsFromAdmin,
  updateGetFreeAdSlot,
  updatePointsProduct,
  verifyAndCreditAdPostback,
} from '../getFreeRewardsDb.ts';
import { requireAdmin, requireAuthenticatedUser } from '../middleware.ts';
import {
  createRateLimiter,
  resolveSafeStoragePath,
  STORAGE_DIR,
  validateImageMagicBytes,
  validateSafeUrl,
} from '../security.ts';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024, // 5 MB max per sample image
    files: 3, // Up to 3 sample images per product
  },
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

function parsePositiveId(raw: string): number | null {
  const num = Number(raw);
  if (!Number.isInteger(num) || num <= 0) return null;
  return num;
}

function getClientIp(req: import('express').Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.ip || 'unknown';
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

/**
 * Serves sample images for enabled PAY WITH POINTS products safely from STORAGE_DIR.
 */
getFreeRewardsRouter.get('/points-store/products/:id/sample-image/:slot', (req, res) => {
  const productId = parsePositiveId(req.params.id);
  const slot = Number(req.params.slot);
  if (!productId || (slot !== 1 && slot !== 2 && slot !== 3)) {
    res.status(400).json({ error: 'Invalid sample image request.' });
    return;
  }

  const product = getPointsProductById(productId);
  if (!product || product.is_enabled !== 1) {
    res.status(404).json({ error: 'Product not found.' });
    return;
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

  res.setHeader('Cache-Control', 'public, max-age=300');
  res.sendFile(resolved);
});

/**
 * User rewards overview (balance, referral ID & link, ad window state, transactions, purchases).
 * Requires authenticated user session (works for both GET FREE registered users & VIP store users).
 */
getFreeRewardsRouter.get('/rewards/overview', requireAuthenticatedUser, (req, res) => {
  try {
    const overview = getUserRewardsOverview(req.user!.id);
    const products = listPointsProducts(false);
    res.json({ ok: true, ...overview, products });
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
getFreeRewardsRouter.post('/ads/start', requireAuthenticatedUser, adStartLimiter, (req, res) => {
  try {
    const result = startVideoAdWatchSession({
      userId: req.user!.id,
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
  } catch {
    res.status(500).json({ error: 'Unable to start advertisement session.' });
  }
});

/**
 * Atomic purchase in the PAY WITH POINTS store.
 */
getFreeRewardsRouter.post(
  '/points-store/purchase',
  requireAuthenticatedUser,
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
        userId: req.user!.id,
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

getFreeRewardsRouter.get('/points-store/my-purchases', requireAuthenticatedUser, (req, res) => {
  const overview = getUserRewardsOverview(req.user!.id);
  res.json({
    ok: true,
    purchases: overview.purchases,
    pointsBalance: overview.profile.points_balance,
  });
});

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

getFreeRewardsAdminRouter.post('/products', (req, res) => {
  try {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const description =
      typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    const pointsPrice = Number(req.body?.points_price);
    const downloadUrl =
      typeof req.body?.download_url === 'string' ? req.body.download_url.trim() : '';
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
    if (!downloadUrl) {
      res.status(400).json({ error: 'Download URL or delivery reference is required.' });
      return;
    }

    const product = createPointsProduct({
      name,
      description,
      points_price: pointsPrice,
      download_url: downloadUrl,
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

    const product = updatePointsProduct(id, {
      name,
      description,
      points_price: pointsPrice,
      download_url: downloadUrl,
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

getFreeRewardsAdminRouter.put('/ad-settings', (req, res) => {
  try {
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

getFreeRewardsAdminRouter.post('/users/:id/adjust-points', (req, res) => {
  try {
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

    res.json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof GetFreeRewardsError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(500).json({ error: 'Failed to adjust user points.' });
  }
});
