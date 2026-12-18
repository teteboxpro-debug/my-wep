import bcrypt from 'bcryptjs';
import fs from 'fs';
import { Router } from 'express';
import { verifyUserProductPurchaseCode } from '../balanceDb.ts';
import { getBotPurchaseSettingsPublic } from '../botPurchaseDb.ts';
import { getDb, getSettingsMap } from '../db.ts';
import { resolveProductDownloadUrl } from '../deliveryDb.ts';
import {
  requireUser,
  revokeAllSubjectSessions,
  USER_COOKIE_NAME,
} from '../middleware.ts';
import { getProductSampleImages, getSampleSlotsMap } from '../productEnhancementsDb.ts';
import {
  clearSessionCookie,
  createRateLimiter,
  generateRandomToken,
  hashToken,
  resolveSafeStoragePath,
  signServerPayload,
  verifyServerPayload,
} from '../security.ts';
import {
  getVideoRecordById,
  normalizeDeliveryMode,
  normalizePreferredDelivery,
  streamVideoWithRange,
  toVideoPublicMeta,
  type DeliveryMode,
  type PreferredDelivery,
} from '../videosDb.ts';

const router = Router();

const verifyLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 30,
  keyPrefix: 'store_verify',
});

// Public store contact/support/social links for footer & support buttons
router.get('/settings/public', (_req, res) => {
  const db = getDb();
  const settings = getSettingsMap(db);
  let activeBotUrl = '';
  try {
    const botCfg = getBotPurchaseSettingsPublic(db);
    const cleanUser = String(botCfg.bot_username || '').trim().replace(/^@+/, '');
    if (/^[A-Za-z0-9_]{3,64}$/.test(cleanUser)) {
      activeBotUrl = `https://t.me/${cleanUser}`;
    }
  } catch {
    // ignore if bot_purchase_settings not yet initialized
  }
  const resolvedVipBotUrl =
    (settings.vip_bot_url || '').trim() ||
    (settings.vip_support_contact_url || '').trim() ||
    activeBotUrl ||
    (settings.support_link || '').trim() ||
    (settings.telegram_link || '').trim() ||
    '';

  res.json({
    settings: {
      telegram_link: settings.telegram_link || '',
      whatsapp_link: settings.whatsapp_link || '',
      support_link: settings.support_link || '',
      vip_support_contact_url: settings.vip_support_contact_url || '',
      vip_request_button_enabled: settings.vip_request_button_enabled === '0' ? '0' : '1',
      vip_bot_redirect_enabled: settings.vip_bot_redirect_enabled === '0' ? '0' : '1',
      vip_bot_url: settings.vip_bot_url || '',
      vip_bot_disabled_message:
        settings.vip_bot_disabled_message || 'VIP code requests are temporarily unavailable.',
      resolved_vip_bot_url: resolvedVipBotUrl,
      existing_telegram_bot_url: activeBotUrl,
      payment_url: settings.payment_url || '',
      instagram_link: settings.instagram_link || '',
      twitter_link: settings.twitter_link || '',
      youtube_link: settings.youtube_link || '',
      store_contact_info: settings.store_contact_info || '',
      android_app_url: settings.android_app_url || '',
      android_app_enabled: settings.android_app_enabled === '1' ? '1' : '0',
      apple_app_url: settings.apple_app_url || '',
      apple_app_enabled: settings.apple_app_enabled === '1' ? '1' : '0',
    },
  });
});

// List all categories dynamically from DB
router.get('/categories', requireUser, (_req, res) => {
  const db = getDb();
  const categories = db
    .prepare(
      `SELECT c.id, c.name, c.sample_password_display, c.sort_order, c.created_at,
              COUNT(f.id) as file_count
       FROM categories c
       LEFT JOIN files f ON f.category_id = c.id
       GROUP BY c.id
       ORDER BY c.sort_order ASC, c.id ASC`
    )
    .all();

  res.json({ categories });
});

// Paginated files inside a category (NEVER exposes download_code_hash, download_link, or image_url path)
router.get('/categories/:id/files', requireUser, (req, res) => {
  const categoryId = Number(req.params.id);
  if (!Number.isInteger(categoryId) || categoryId <= 0) {
    res.status(400).json({ error: 'Invalid category ID.' });
    return;
  }

  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(24, Math.max(1, Number(req.query.limit) || 6));
  const offset = (page - 1) * limit;

  const db = getDb();
  const category = db
    .prepare(
      'SELECT id, name, sample_password_display, sort_order FROM categories WHERE id = ?'
    )
    .get(categoryId) as
    | { id: number; name: string; sample_password_display: string; sort_order: number }
    | undefined;

  if (!category) {
    res.status(404).json({ error: 'Category not found.' });
    return;
  }

  const totalRow = db
    .prepare('SELECT COUNT(*) as total FROM files WHERE category_id = ?')
    .get(categoryId) as { total: number };

  const rawFiles = db
    .prepare(
      `SELECT id, category_id, name, price, '' AS buy_link,
              video_id, delivery_mode, preferred_delivery,
              CASE WHEN image_url IS NOT NULL AND image_url != '' THEN 1 ELSE 0 END AS has_sample_image,
              created_at
       FROM files
       WHERE category_id = ?
       ORDER BY id ASC
       LIMIT ? OFFSET ?`
    )
    .all(categoryId, limit, offset) as {
    id: number;
    category_id: number;
    name: string;
    price: string;
    buy_link: string;
    video_id: number | null;
    delivery_mode: DeliveryMode;
    preferred_delivery: PreferredDelivery;
    has_sample_image: number;
    created_at: string;
  }[];

  const slotsMap = getSampleSlotsMap(db);
  const files = rawFiles.map((f) => {
    const slots = slotsMap.get(f.id) || [];
    const mode = normalizeDeliveryMode(f.delivery_mode, 'link');
    const hasVideo = Boolean(f.video_id && (mode === 'video' || mode === 'both'));
    return {
      id: f.id,
      category_id: f.category_id,
      name: f.name,
      price: f.price,
      buy_link: f.buy_link,
      delivery_mode: mode,
      preferred_delivery: normalizePreferredDelivery(f.preferred_delivery, 'video'),
      has_video: hasVideo ? 1 : 0,
      has_sample_image: slots.length > 0 ? 1 : f.has_sample_image,
      sample_image_count: slots.length,
      created_at: f.created_at,
    };
  });

  const totalPages = Math.max(1, Math.ceil(totalRow.total / limit));

  res.json({
    category,
    files,
    pagination: {
      page,
      limit,
      total: totalRow.total,
      totalPages,
      hasNext: page < totalPages,
      hasPrev: page > 1,
    },
  });
});

// Verify sample password on server and issue short-lived single-file sample image token
router.post('/files/:id/verify-sample', requireUser, verifyLimiter, async (req, res) => {
  try {
    const fileId = Number(req.params.id);
    const password = typeof req.body?.password === 'string' ? req.body.password.trim() : '';

    if (!Number.isInteger(fileId) || fileId <= 0 || !password) {
      res.status(400).json({ error: 'Sample password is required.' });
      return;
    }

    const db = getDb();
    const row = db
      .prepare(
        `SELECT f.id, f.name, f.image_url, c.sample_password_hash
         FROM files f
         JOIN categories c ON c.id = f.category_id
         WHERE f.id = ?`
      )
      .get(fileId) as
      | { id: number; name: string; image_url: string | null; sample_password_hash: string }
      | undefined;

    if (!row) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }

    const valid = await bcrypt.compare(password, row.sample_password_hash);
    if (!valid) {
      res.status(403).json({ ok: false, error: 'Incorrect sample password.' });
      return;
    }

    const sampleImages = getProductSampleImages(db, row.id);
    if (sampleImages.length === 0) {
      res.status(404).json({
        ok: false,
        error: 'No sample image has been uploaded for this file yet.',
      });
      return;
    }

    const sampleToken = generateRandomToken(24);
    const expiresAt = new Date(Date.now() + 45_000).toISOString();

    db.prepare('DELETE FROM sample_tokens WHERE expires_at <= ?').run(
      new Date().toISOString()
    );
    db.prepare(
      'INSERT INTO sample_tokens (token_hash, user_id, file_id, expires_at) VALUES (?, ?, ?, ?)'
    ).run(hashToken(sampleToken), req.user!.id, row.id, expiresAt);

    res.json({
      ok: true,
      sampleToken,
      fileName: row.name,
      durationSeconds: 25,
      sampleSlots: sampleImages.map((img) => img.slot),
    });
  } catch {
    res.status(500).json({ error: 'Failed to verify sample password.' });
  }
});

// Stream private sample image (slot 1, 2, or 3) strictly after server-side sample password verification
router.get('/files/:id/sample-image', requireUser, (req, res) => {
  const fileId = Number(req.params.id);
  const token = typeof req.query.token === 'string' ? req.query.token : '';

  if (!Number.isInteger(fileId) || fileId <= 0 || !token) {
    res.status(403).json({ error: 'Valid sample authorization token required.' });
    return;
  }

  const db = getDb();
  const now = new Date().toISOString();
  const validToken = db
    .prepare(
      `SELECT token_hash FROM sample_tokens
       WHERE token_hash = ? AND user_id = ? AND file_id = ? AND expires_at > ?`
    )
    .get(hashToken(token), req.user!.id, fileId, now);

  if (!validToken) {
    res.status(403).json({ error: 'Sample view token has expired or is invalid.' });
    return;
  }

  const images = getProductSampleImages(db, fileId);
  if (images.length === 0) {
    res.status(404).json({ error: 'Sample image not available.' });
    return;
  }

  const requestedSlot = req.query.slot ? Number(req.query.slot) : null;
  const target =
    requestedSlot !== null
      ? images.find((img) => img.slot === requestedSlot)
      : images[0];

  if (!target) {
    res.status(404).json({ error: 'Requested sample image slot not available.' });
    return;
  }

  const safePath = resolveSafeStoragePath(target.filename);
  if (!safePath || !fs.existsSync(safePath)) {
    res.status(404).json({ error: 'Sample image file not found on server.' });
    return;
  }

  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.sendFile(safePath);
});

// Download code verification with exact 5-stage persistent lockout system
router.post('/files/:id/verify-download', requireUser, verifyLimiter, async (req, res) => {
  try {
    const fileId = Number(req.params.id);
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';

    if (!Number.isInteger(fileId) || fileId <= 0 || !code) {
      res.status(400).json({ error: 'Download code is required.' });
      return;
    }

    const db = getDb();
    const user = db
      .prepare('SELECT id, username, contact_value, status, failed_attempts FROM users WHERE id = ?')
      .get(req.user!.id) as
      | {
          id: number;
          username: string;
          contact_value: string;
          status: string;
          failed_attempts: number;
        }
      | undefined;

    const settings = getSettingsMap(db);
    const supportLink = settings.support_link || settings.telegram_link || '';

    if (!user || user.status === 'blocked') {
      revokeAllSubjectSessions('user', req.user!.id);
      clearSessionCookie(res, req, USER_COOKIE_NAME);
      res.status(403).json({
        ok: false,
        blocked: true,
        stage: 5,
        attemptsRemaining: 0,
        showSupport: true,
        supportLink,
        message: 'Your account has been permanently blocked. Please contact support.',
      });
      return;
    }

    const file = db
      .prepare(
        'SELECT id, name, download_code_hash, download_link, video_id, delivery_mode, preferred_delivery FROM files WHERE id = ?'
      )
      .get(fileId) as
      | {
          id: number;
          name: string;
          download_code_hash: string;
          download_link: string;
          video_id: number | null;
          delivery_mode: DeliveryMode;
          preferred_delivery: PreferredDelivery;
        }
      | undefined;

    if (!file) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }

    const isExistingCodeMatch = await bcrypt.compare(code, file.download_code_hash);
    const isPurchasedProductCodeMatch =
      !isExistingCodeMatch && verifyUserProductPurchaseCode(user.id, file.id, code);
    if (isExistingCodeMatch || isPurchasedProductCodeMatch) {
      db.prepare('UPDATE users SET failed_attempts = 0 WHERE id = ?').run(user.id);
      const deliveryMode = normalizeDeliveryMode(file.delivery_mode, 'link');
      const preferredDelivery = normalizePreferredDelivery(file.preferred_delivery, 'video');

      let resolvedDownloadUrl = '';
      let linkResolveError = '';
      if (deliveryMode === 'link' || deliveryMode === 'both') {
        const resolved = resolveProductDownloadUrl(file.download_link);
        if (resolved.resolvedUrl) {
          resolvedDownloadUrl = resolved.resolvedUrl;
        } else {
          linkResolveError = resolved.error || '';
        }
      }

      let videoPayload: (ReturnType<typeof toVideoPublicMeta> & {
        streamUrl: string;
        downloadEndpointUrl: string;
      }) | null = null;
      if ((deliveryMode === 'video' || deliveryMode === 'both') && file.video_id) {
        const videoRec = getVideoRecordById(db, file.video_id);
        const meta = toVideoPublicMeta(videoRec);
        if (videoRec && videoRec.store_category === 'vip-store' && meta) {
          const vt = signServerPayload(
            {
              purpose: 'vip_video_access',
              userId: user.id,
              fileId: file.id,
              videoId: videoRec.id,
            },
            4 * 60 * 60 * 1000
          );
          const q = `?vt=${encodeURIComponent(vt)}`;
          videoPayload = {
            ...meta,
            streamUrl: `/api/videos/${file.id}/stream${q}`,
            downloadEndpointUrl: `/api/videos/${file.id}/download${q}`,
          };
        }
      }

      if (!resolvedDownloadUrl && !videoPayload) {
        res.status(503).json({
          ok: false,
          error:
            linkResolveError ||
            'Product delivery is temporarily unavailable. Please contact support.',
        });
        return;
      }

      res.json({
        ok: true,
        deliveryMode,
        preferredDelivery,
        downloadUrl: resolvedDownloadUrl,
        video: videoPayload,
        fileName: file.name,
      });
      return;
    }

    // Increment failed attempts atomically on server
    const nextAttempts = user.failed_attempts + 1;

    if (nextAttempts >= 5) {
      const tx = db.transaction(() => {
        db.prepare(
          `UPDATE users
           SET failed_attempts = ?,
               previous_status = CASE WHEN status != 'blocked' THEN status ELSE previous_status END,
               status = 'blocked'
           WHERE id = ?`
        ).run(nextAttempts, user.id);

        db.prepare(
          `INSERT INTO notifications (type, message, is_read)
           VALUES ('blocked_user', ?, 0)`
        ).run(
          `User ${user.username} (${user.contact_value}) was permanently blocked after 5 failed download code attempts on "${file.name}".`
        );
      });
      tx();

      revokeAllSubjectSessions('user', user.id);
      clearSessionCookie(res, req, USER_COOKIE_NAME);

      res.status(403).json({
        ok: false,
        blocked: true,
        stage: 5,
        failedAttempts: nextAttempts,
        attemptsRemaining: 0,
        showSupport: true,
        supportLink,
        message: 'Your account has been permanently blocked. Please contact support.',
      });
      return;
    }

    db.prepare('UPDATE users SET failed_attempts = ? WHERE id = ?').run(
      nextAttempts,
      user.id
    );

    let message = 'Invalid code. Please try again.';
    let showSupport = false;

    if (nextAttempts === 3) {
      message =
        'Invalid code. You have 2 attempts remaining. Your account will be blocked if you fail again.';
      showSupport = true;
    } else if (nextAttempts === 4) {
      message =
        'Invalid code. Second warning. You have 1 attempt remaining. Your next failure will block your account.';
      showSupport = true;
    }

    res.status(403).json({
      ok: false,
      blocked: false,
      stage: nextAttempts,
      failedAttempts: nextAttempts,
      attemptsRemaining: 5 - nextAttempts,
      showSupport,
      supportLink: showSupport ? supportLink : '',
      message,
    });
  } catch {
    res.status(500).json({ error: 'Failed to verify download code.' });
  }
});

function handleVipVideoRequest(
  req: import('express').Request,
  res: import('express').Response,
  asAttachment: boolean
): void {
  const fileId = Number(req.params.fileId);
  if (!Number.isInteger(fileId) || fileId <= 0) {
    res.status(400).json({ error: 'Invalid product ID.' });
    return;
  }

  const db = getDb();
  const file = db
    .prepare('SELECT id, name, video_id, delivery_mode FROM files WHERE id = ?')
    .get(fileId) as
    | { id: number; name: string; video_id: number | null; delivery_mode: DeliveryMode }
    | undefined;

  if (!file || !file.video_id) {
    res.status(404).json({ error: 'Video not found for this product.' });
    return;
  }

  const deliveryMode = normalizeDeliveryMode(file.delivery_mode, 'link');
  if (deliveryMode !== 'video' && deliveryMode !== 'both') {
    res.status(404).json({ error: 'Video delivery is not enabled for this product.' });
    return;
  }

  const record = getVideoRecordById(db, file.video_id);
  if (!record || record.store_category !== 'vip-store') {
    res.status(403).json({ error: 'Video does not belong to VIP Store.' });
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

  const rawVt = typeof req.query.vt === 'string' ? req.query.vt : '';
  const parsedToken = rawVt ? verifyServerPayload(rawVt, 'vip_video_access') : null;
  const tokenValid =
    parsedToken !== null &&
    Number(parsedToken.userId) === req.user!.id &&
    Number(parsedToken.fileId) === file.id &&
    Number(parsedToken.videoId) === record.id;

  let purchaseValid = false;
  if (!tokenValid) {
    const purchased = db
      .prepare(
        `SELECT id FROM product_purchases
         WHERE user_id = ? AND file_id = ? AND status = 'COMPLETED'
         LIMIT 1`
      )
      .get(req.user!.id, file.id);
    purchaseValid = Boolean(purchased);
  }

  if (!tokenValid && !purchaseValid) {
    res.status(403).json({ error: 'Valid download code or completed VIP purchase is required.' });
    return;
  }

  streamVideoWithRange(req, res, {
    record,
    asAttachment,
    downloadDisplayName: record.original_display_name || `${file.name}.mp4`,
  });
}

router.get('/videos/:fileId/stream', requireUser, (req, res) => {
  handleVipVideoRequest(req, res, false);
});

router.get('/videos/:fileId/download', requireUser, (req, res) => {
  handleVipVideoRequest(req, res, true);
});

export default router;
