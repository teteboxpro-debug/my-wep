import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import express from 'express';
import {
  POINTS_STORE_SAMPLE_SESSION_TTL_MS,
  SAMPLE_SESSION_TTL_MS,
  createFreeSampleSession,
  createGetFreeVideoCode,
  createPointsStoreSampleSession,
  deleteGetFreeVideoCode,
  findGetFreeVideoCodeByCode,
  findGetFreeVideoCodeById,
  getFreeStoreDashboardCounters,
  getGetFreeSettings,
  listCloudStorageButtons,
  listGetFreeVideoCodes,
  logFreeVideoDownloadAttempt,
  revokeFreeSampleSession,
  toAdminGetFreeSettings,
  toggleGetFreeVideoCode,
  updateCloudStorageButtons,
  updateGetFreeSettings,
  updateGetFreeVideoCode,
  validateFreeSampleSession,
  validatePointsStoreSampleSession,
  type GetFreeSettingsRow,
} from '../getFreeDb.ts';
import { getPointsProductById, hashSignal, listPointsProducts } from '../getFreeRewardsDb.ts';
import { getFreeStoreAppVerificationRequired } from '../packageCodesDb.ts';
import { getDb } from '../db.ts';
import { FREE_STORE_COOKIE_NAME, requireAdmin } from '../middleware.ts';
import {
  createRateLimiter,
  derivePurposeSecret,
  getClientIp,
  hashToken,
  signServerPayload,
  validateSafeUrl,
  verifyServerPayload,
} from '../security.ts';
import { logAdminAudit, logSecurityEvent, trackFailedAttemptSignal } from '../securityDb.ts';
import {
  createVideoUploadMiddleware,
  getVideoRecordById,
  normalizeBoolInt,
  normalizeDeliveryMode,
  normalizePreferredDelivery,
  normalizeUploadSource,
  saveUploadedVideoFromMulter,
  STORE_VIDEO_MAX_BYTES,
  STORE_VIDEO_MAX_MB,
  streamVideoWithRange,
  toVideoAdminMeta,
  toVideoPublicMeta,
} from '../videosDb.ts';

const TOKEN_TTL_MS = 3 * 60 * 60 * 1000; // 3 hours
const TOKEN_SIGNING_KEY: string | Buffer =
  process.env.GET_FREE_TOKEN_SECRET?.trim() || derivePurposeSecret('get_free_token');

interface GetFreeTokenPayload {
  scope: 'get_free';
  iat: number;
  exp: number;
  codeDigest: string;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function timingSafeCompareCode(provided: string, expected: string): boolean {
  const digestA = crypto.createHash('sha256').update(provided, 'utf8').digest();
  const digestB = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

function signGetFreeToken(accessCode: string): string {
  const now = Date.now();
  const payload: GetFreeTokenPayload = {
    scope: 'get_free',
    iat: now,
    exp: now + TOKEN_TTL_MS,
    codeDigest: sha256Hex(accessCode),
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', TOKEN_SIGNING_KEY)
    .update(payloadB64)
    .digest('base64url');
  return `${payloadB64}.${sig}`;
}

function verifyGetFreeToken(token: string, currentAccessCode: string): boolean {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payloadB64, providedSig] = parts;
  if (!payloadB64 || !providedSig) return false;

  const expectedSig = crypto
    .createHmac('sha256', TOKEN_SIGNING_KEY)
    .update(payloadB64)
    .digest('base64url');

  const sigBufA = Buffer.from(providedSig, 'utf8');
  const sigBufB = Buffer.from(expectedSig, 'utf8');
  if (sigBufA.length !== sigBufB.length || !crypto.timingSafeEqual(sigBufA, sigBufB)) {
    return false;
  }

  try {
    const decoded = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8')
    ) as Partial<GetFreeTokenPayload>;
    if (decoded.scope !== 'get_free') return false;
    if (typeof decoded.exp !== 'number' || decoded.exp <= Date.now()) return false;
    if (typeof decoded.codeDigest !== 'string') return false;
    const expectedDigest = sha256Hex(currentAccessCode);
    const digA = Buffer.from(decoded.codeDigest, 'utf8');
    const digB = Buffer.from(expectedDigest, 'utf8');
    return digA.length === digB.length && crypto.timingSafeEqual(digA, digB);
  } catch {
    return false;
  }
}

function validateCodeText(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64) return null;
  if (/[\r\n\t\x00-\x1f]/.test(trimmed)) return null;
  return trimmed;
}

function validateOptionalArchivePassword(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed.length > 128) return null;
  if (/[\r\n\t\x00-\x1f]/.test(trimmed)) return null;
  return trimmed;
}

function getSampleProtectionFlags(settings: GetFreeSettingsRow) {
  const sampleCodeConfigured = Boolean(settings.sample_access_password_hash);
  const sampleAccessRequired =
    settings.sample_access_enabled === 1 && sampleCodeConfigured;
  return {
    sampleCodeConfigured,
    sampleAccessRequired,
    screenProtection: {
      watermark_enabled: settings.screen_watermark_enabled === 1,
      capture_detection_enabled: settings.screen_capture_detection_enabled === 1,
      protected_media_enabled: settings.screen_protected_media_enabled === 1,
    },
  };
}

function resolveAuthenticatedFreeUserFromCookie(req: express.Request): {
  freeUserId: number | null;
  fsUserCode: string | null;
} {
  const rawToken = req.cookies?.[FREE_STORE_COOKIE_NAME] as string | undefined;
  if (!rawToken) return { freeUserId: null, fsUserCode: null };
  try {
    const row = getDb()
      .prepare(
        `SELECT u.id as free_user_id, u.user_code
         FROM free_store_sessions s
         JOIN free_store_users u ON u.id = s.free_user_id
         WHERE s.token_hash = ? AND s.expires_at > ? AND u.status = 'active'`
      )
      .get(hashToken(rawToken), new Date().toISOString()) as
      | { free_user_id: number; user_code: string }
      | undefined;
    if (!row) return { freeUserId: null, fsUserCode: null };
    return { freeUserId: row.free_user_id, fsUserCode: row.user_code };
  } catch {
    return { freeUserId: null, fsUserCode: null };
  }
}

function buildSessionBoundSampleUrls(params: {
  settings: GetFreeSettingsRow;
  sampleSessionId: number;
  remainingMs: number;
  sampleAccessRequired: boolean;
}): Record<string, string> {
  const ttlMs = Math.max(1000, Math.min(SAMPLE_SESSION_TTL_MS, params.remainingMs));
  const entryDigest = sha256Hex((params.settings.access_code || '').trim());
  const sampleDigest = params.sampleAccessRequired
    ? sha256Hex(params.settings.sample_access_password_hash || '')
    : '';
  const products = listPointsProducts(false);
  const signedUrls: Record<string, string> = {};
  for (const product of products) {
    for (const slot of product.sample_slots) {
      const mt = signServerPayload(
        {
          purpose: 'get_free_sample_media',
          productId: product.id,
          slot,
          sampleSessionId: params.sampleSessionId,
          entryDigest,
          sampleDigest,
        },
        ttlMs
      );
      signedUrls[`${product.id}:${slot}`] =
        `/api/get-free/points-store/products/${product.id}/sample-image/${slot}?mt=${encodeURIComponent(mt)}`;
    }
  }
  return signedUrls;
}

function buildPointsStoreSampleUrls(params: {
  settings: GetFreeSettingsRow;
  sampleSessionId: number;
  remainingMs: number;
  sampleAccessRequired: boolean;
  productId?: number;
}): Record<string, string> {
  const ttlMs = Math.max(
    1000,
    Math.min(POINTS_STORE_SAMPLE_SESSION_TTL_MS, params.remainingMs)
  );
  const entryDigest = sha256Hex((params.settings.access_code || '').trim());
  const sampleDigest = params.sampleAccessRequired
    ? sha256Hex(params.settings.sample_access_password_hash || '')
    : '';
  const products = listPointsProducts(false);
  const scopedProducts =
    typeof params.productId === 'number' && Number.isInteger(params.productId) && params.productId > 0
      ? products.filter((p) => p.id === params.productId)
      : products;
  const signedUrls: Record<string, string> = {};
  for (const product of scopedProducts) {
    for (const slot of product.sample_slots) {
      const mt = signServerPayload(
        {
          purpose: 'get_free_points_sample_media',
          productId: product.id,
          slot,
          sampleSessionId: params.sampleSessionId,
          entryDigest,
          sampleDigest,
        },
        ttlMs
      );
      signedUrls[`${product.id}:${slot}`] =
        `/api/get-free/points-store/products/${product.id}/sample-image/${slot}?mt=${encodeURIComponent(mt)}`;
    }
  }
  return signedUrls;
}

function parsePositiveId(raw: string): number | null {
  const num = Number(raw);
  if (!Number.isInteger(num) || num <= 0) return null;
  return num;
}

const verifyAccessLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 40,
  keyPrefix: 'get-free-access',
});

const verifyVideoLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 80,
  keyPrefix: 'get-free-video',
});

// ============================================================
// PUBLIC GET FREE ROUTER (/api/get-free)
// ============================================================
export const getFreePublicRouter = express.Router();

/**
 * Public FREE STORE health check & entry GET ACCESS CODE button configuration.
 * Never exposes the general entry access password, storage URLs, or video links.
 */
getFreePublicRouter.get('/public', (_req, res) => {
  const settings = getGetFreeSettings();
  const safeGetCodeUrl =
    settings.entry_get_code_enabled === 1
      ? validateSafeUrl(settings.entry_get_code_url, false) || ''
      : '';
  const getCodeEnabled = settings.entry_get_code_enabled === 1 && Boolean(safeGetCodeUrl);
  const safeTelegramUrl = validateSafeUrl(settings.telegram_channel_url, true) || '';
  const channelEnabled = settings.channel_enabled === 1 && Boolean(safeTelegramUrl);
  const { sampleCodeConfigured, sampleAccessRequired, screenProtection } =
    getSampleProtectionFlags(settings);
  const rawDisplayCode = (settings.access_display_code || '').trim();
  const activeAccessCode = (settings.access_code || '').trim();
  const displayCode =
    rawDisplayCode && rawDisplayCode === activeAccessCode ? rawDisplayCode : '';

  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.json({
    ok: true,
    display_code: displayCode,
    get_code_enabled: getCodeEnabled,
    get_code_url: getCodeEnabled ? safeGetCodeUrl : '',
    channel_enabled: channelEnabled,
    sample_code_configured: sampleCodeConfigured,
    sample_access_required: sampleAccessRequired,
    screen_protection: screenProtection,
    free_videos_archive_password: (settings.free_videos_archive_password ?? '').trim(),
    app_verification_required: getFreeStoreAppVerificationRequired(getDb()),
  });
});

/**
 * Verifies the general FREE STORE access code on the server.
 * Issues a signed session token and returns the free content metadata only after verification.
 */
getFreePublicRouter.post('/verify-access', verifyAccessLimiter, (req, res) => {
  const providedCode = validateCodeText(req.body?.code);
  if (!providedCode) {
    res.status(400).json({
      ok: false,
      error: 'Please enter the access code.',
    });
    return;
  }

  const settings = getGetFreeSettings();
  const expectedCode = (settings.access_code || '').trim();
  if (!expectedCode || !timingSafeCompareCode(providedCode, expectedCode)) {
    const clientIp = getClientIp(req);
    const spike = trackFailedAttemptSignal(`gf_access_fail:${clientIp}`, 10 * 60_000, 5);
    if (spike.thresholdReached) {
      logSecurityEvent(getDb(), {
        severity: spike.count >= 10 ? 'high' : 'warning',
        eventType: 'REPEATED_ACCESS_CODE_FAILURE',
        actorType: 'anonymous',
        ipAddress: clientIp,
        path: req.originalUrl,
        details: `Repeated failed FREE STORE entry password attempts (${spike.count} in 10m).`,
      });
    }
    res.status(401).json({
      ok: false,
      error: 'Incorrect access code. Please check your code and try again.',
    });
    return;
  }

  const token = signGetFreeToken(expectedCode);
  const safeTelegramUrl = validateSafeUrl(settings.telegram_channel_url, true) || '';
  const channelEnabled = settings.channel_enabled === 1 && Boolean(safeTelegramUrl);
  const safeStorageUrl = validateSafeUrl(settings.free_storage_url, true) || '';
  const safeSupportUrl = validateSafeUrl(settings.support_contact_url, true) || '';
  const { sampleCodeConfigured, sampleAccessRequired, screenProtection } =
    getSampleProtectionFlags(settings);
  const cloudButtons = listCloudStorageButtons(false).map((btn) => ({
    slot: btn.slot,
    label: btn.label,
    url: validateSafeUrl(btn.url, false) || '',
  })).filter((btn) => Boolean(btn.url));

  res.json({
    ok: true,
    token,
    content: {
      telegram_channel_url: channelEnabled ? safeTelegramUrl : '',
      channel_enabled: channelEnabled ? 1 : 0,
      free_storage_url: safeStorageUrl,
      support_contact_url: safeSupportUrl,
      request_access_enabled: settings.request_access_enabled === 1 ? 1 : 0,
      sample_code_configured: sampleCodeConfigured ? 1 : 0,
      sample_access_required: sampleAccessRequired ? 1 : 0,
      sample_access_password_display: (settings.sample_access_password_display || '').trim(),
      screen_protection: screenProtection,
      cloud_buttons: cloudButtons,
    },
  });
});

/**
 * Verifies SAMPLE ACCESS password (when enabled) and creates a strict server-side
 * 15-second temporary sample viewing session + session-bound media URLs.
 */
getFreePublicRouter.post('/verify-sample-access', verifyAccessLimiter, async (req, res) => {
  const settings = getGetFreeSettings();
  const tokenFromBody = typeof req.body?.token === 'string' ? req.body.token : '';
  const tokenFromHeader =
    typeof req.headers['x-get-free-token'] === 'string'
      ? req.headers['x-get-free-token']
      : '';
  const entryToken = tokenFromBody || tokenFromHeader;

  if (!verifyGetFreeToken(entryToken, (settings.access_code || '').trim())) {
    res.status(401).json({
      ok: false,
      error: 'Your FREE STORE access session has expired. Please enter the access code again.',
    });
    return;
  }

  const { sampleAccessRequired } = getSampleProtectionFlags(settings);
  if (sampleAccessRequired) {
    const providedPassword = validateCodeText(req.body?.samplePassword);
    if (!providedPassword) {
      res.status(400).json({
        ok: false,
        error: 'Please enter the Sample Access password.',
      });
      return;
    }

    const matched = await bcrypt.compare(providedPassword, settings.sample_access_password_hash);
    if (!matched) {
      res.status(401).json({
        ok: false,
        error: 'Incorrect Sample Access password. Please check and try again.',
      });
      return;
    }
  }

  const freeUser = resolveAuthenticatedFreeUserFromCookie(req);
  const sampleSession = createFreeSampleSession({
    freeUserId: freeUser.freeUserId,
    fsUserCode: freeUser.fsUserCode,
    sampleRequired: sampleAccessRequired,
    ipHash: hashSignal(getClientIp(req)),
    ttlMs: SAMPLE_SESSION_TTL_MS,
  });

  const signedUrls = buildSessionBoundSampleUrls({
    settings,
    sampleSessionId: sampleSession.sessionId,
    remainingMs: sampleSession.remainingMs,
    sampleAccessRequired,
  });

  res.json({
    ok: true,
    sampleRequired: sampleAccessRequired,
    sampleToken: sampleSession.sampleSessionToken,
    sampleSessionToken: sampleSession.sampleSessionToken,
    expiresAtMs: sampleSession.expiresAtMs,
    remainingMs: sampleSession.remainingMs,
    ttlMs: SAMPLE_SESSION_TTL_MS,
    serverNowMs: Date.now(),
    signedUrls,
  });
});

/**
 * Returns the configured shared Sample Access Password ONLY for an authenticated FREE STORE session.
 */
getFreePublicRouter.get('/points-store/sample-info', (req, res) => {
  const settings = getGetFreeSettings();
  const token =
    typeof req.headers['x-get-free-token'] === 'string'
      ? req.headers['x-get-free-token']
      : '';
  if (!verifyGetFreeToken(token, (settings.access_code || '').trim())) {
    res.status(401).json({
      ok: false,
      code: 'ENTRY_SESSION_EXPIRED',
      error: 'Your FREE STORE access session has expired. Please enter the access code again.',
    });
    return;
  }

  const { sampleCodeConfigured, sampleAccessRequired } = getSampleProtectionFlags(settings);
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.json({
    ok: true,
    sample_access_password_display: (settings.sample_access_password_display || '').trim(),
    sample_code_configured: sampleCodeConfigured,
    sample_access_required: sampleAccessRequired,
  });
});

/**
 * Shared Sample Access Code verification inside FREE STORE POINTS SHOP.
 * When productId is supplied, verifies the password and returns signed sample URLs ONLY for that product.
 */
getFreePublicRouter.post('/points-store/verify-samples-code', verifyAccessLimiter, async (req, res) => {
  const settings = getGetFreeSettings();
  const tokenFromBody = typeof req.body?.token === 'string' ? req.body.token : '';
  const tokenFromHeader =
    typeof req.headers['x-get-free-token'] === 'string'
      ? req.headers['x-get-free-token']
      : '';
  const entryToken = tokenFromBody || tokenFromHeader;

  if (!verifyGetFreeToken(entryToken, (settings.access_code || '').trim())) {
    res.status(401).json({
      ok: false,
      code: 'ENTRY_SESSION_EXPIRED',
      error: 'Your FREE STORE access session has expired. Please enter the access code again.',
    });
    return;
  }

  let scopedProductId: number | undefined;
  if (req.body?.productId !== undefined && req.body?.productId !== null && req.body?.productId !== '') {
    const parsedProductId = parsePositiveId(String(req.body.productId));
    if (!parsedProductId) {
      res.status(400).json({
        ok: false,
        error: 'Invalid product ID.',
      });
      return;
    }
    const targetProduct = getPointsProductById(parsedProductId);
    if (!targetProduct || targetProduct.is_enabled !== 1) {
      res.status(404).json({
        ok: false,
        error: 'Product not found.',
      });
      return;
    }
    scopedProductId = parsedProductId;
  }

  const { sampleCodeConfigured, sampleAccessRequired } = getSampleProtectionFlags(settings);
  if (!sampleCodeConfigured) {
    res.status(400).json({
      ok: false,
      notConfigured: true,
      code: 'SAMPLE_CODE_NOT_CONFIGURED',
      error: 'Sample Access Code has not been configured yet.',
    });
    return;
  }

  const rawCodeField = req.body?.samplePassword ?? req.body?.code;
  const hasExplicitCodeSubmission = rawCodeField !== undefined;
  if (sampleAccessRequired || hasExplicitCodeSubmission) {
    const providedCode = validateCodeText(rawCodeField);
    if (!providedCode) {
      res.status(400).json({
        ok: false,
        code: 'SAMPLE_CODE_REQUIRED',
        error: 'Please enter the Sample Access Code.',
      });
      return;
    }

    const matched = await bcrypt.compare(providedCode, settings.sample_access_password_hash);
    if (!matched) {
      const clientIp = getClientIp(req);
      const spike = trackFailedAttemptSignal(`gf_points_sample_fail:${clientIp}`, 10 * 60_000, 6);
      if (spike.thresholdReached) {
        logSecurityEvent(getDb(), {
          severity: 'warning',
          eventType: 'REPEATED_SAMPLE_ACCESS_FAILURE',
          actorType: 'anonymous',
          ipAddress: clientIp,
          path: req.originalUrl,
          details: `Repeated invalid Points Store Samples Access Code guesses (${spike.count} in 10m).`,
        });
      }
      res.status(401).json({
        ok: false,
        code: 'INVALID_SAMPLE_CODE',
        error: 'Incorrect Sample Access Code. Please check and try again.',
      });
      return;
    }
  }

  const freeUser = resolveAuthenticatedFreeUserFromCookie(req);
  const storeSampleSession = createPointsStoreSampleSession({
    freeUserId: freeUser.freeUserId,
    fsUserCode: freeUser.fsUserCode,
    productId: scopedProductId ?? null,
    entryTokenHash: hashToken(entryToken),
    sampleRequired: sampleAccessRequired,
    ipHash: hashSignal(getClientIp(req)),
    ttlMs: SAMPLE_SESSION_TTL_MS,
  });

  const signedUrls = buildPointsStoreSampleUrls({
    settings,
    sampleSessionId: storeSampleSession.sessionId,
    remainingMs: storeSampleSession.remainingMs,
    sampleAccessRequired,
    productId: scopedProductId,
  });

  const samplesGuard = signServerPayload(
    {
      purpose: 'points_store_sample_guard',
      sampleSessionId: storeSampleSession.sessionId,
      productId: scopedProductId ?? null,
      entryDigest: sha256Hex((settings.access_code || '').trim()),
      sampleDigest: sha256Hex(settings.sample_access_password_hash || ''),
      freeUserId: freeUser.freeUserId ?? null,
    },
    storeSampleSession.remainingMs
  );

  res.json({
    ok: true,
    productId: scopedProductId ?? null,
    sampleRequired: sampleAccessRequired,
    samplesToken: storeSampleSession.samplesToken,
    samplesGuard,
    expiresAtMs: storeSampleSession.expiresAtMs,
    remainingMs: storeSampleSession.remainingMs,
    ttlMs: SAMPLE_SESSION_TTL_MS,
    serverNowMs: Date.now(),
    signedUrls,
  });
});

/**
 * Validates and restores an existing authorized Points Store sample session for the active user session.
 */
getFreePublicRouter.post('/points-store/samples-session/status', (req, res) => {
  const settings = getGetFreeSettings();
  const tokenFromBody = typeof req.body?.token === 'string' ? req.body.token : '';
  const tokenFromHeader =
    typeof req.headers['x-get-free-token'] === 'string'
      ? req.headers['x-get-free-token']
      : '';
  const entryToken = tokenFromBody || tokenFromHeader;

  if (!verifyGetFreeToken(entryToken, (settings.access_code || '').trim())) {
    res.status(401).json({
      ok: false,
      valid: false,
      expired: true,
      code: 'ENTRY_SESSION_EXPIRED',
      error: 'Your FREE STORE access session has expired. Please enter the access code again.',
    });
    return;
  }

  const { sampleCodeConfigured, sampleAccessRequired } = getSampleProtectionFlags(settings);
  if (!sampleCodeConfigured) {
    res.status(400).json({
      ok: false,
      valid: false,
      notConfigured: true,
      code: 'SAMPLE_CODE_NOT_CONFIGURED',
      error: 'Sample Access Code has not been configured yet.',
    });
    return;
  }

  const rawSamplesToken = String(
    req.body?.samplesToken || req.headers['x-points-samples-token'] || ''
  ).trim();
  const rawSamplesGuard = String(req.body?.samplesGuard || '').trim();

  const check = validatePointsStoreSampleSession(rawSamplesToken);
  if (!check.valid || !check.sessionId) {
    res.status(403).json({
      ok: false,
      valid: false,
      expired: true,
      error: 'Points Store sample authorization has expired.',
    });
    return;
  }

  const parsedGuard = verifyServerPayload(rawSamplesGuard, 'points_store_sample_guard');
  const freeUser = resolveAuthenticatedFreeUserFromCookie(req);
  const expectedEntryDigest = sha256Hex((settings.access_code || '').trim());
  const expectedSampleDigest = sha256Hex(settings.sample_access_password_hash || '');

  const guardMatches =
    parsedGuard !== null &&
    Number(parsedGuard.sampleSessionId) === check.sessionId &&
    typeof parsedGuard.entryDigest === 'string' &&
    timingSafeCompareCode(parsedGuard.entryDigest, expectedEntryDigest) &&
    typeof parsedGuard.sampleDigest === 'string' &&
    timingSafeCompareCode(parsedGuard.sampleDigest, expectedSampleDigest) &&
    (parsedGuard.freeUserId ?? null) === (freeUser.freeUserId ?? null);

  if (!guardMatches) {
    res.status(403).json({
      ok: false,
      valid: false,
      expired: true,
      error: 'Points Store sample authorization is no longer valid.',
    });
    return;
  }

  const scopedId = check.productId ?? (parsedGuard.productId ? Number(parsedGuard.productId) : undefined);
  const signedUrls = buildPointsStoreSampleUrls({
    settings,
    sampleSessionId: check.sessionId,
    remainingMs: check.remainingMs,
    sampleAccessRequired,
    productId: scopedId || undefined,
  });

  res.json({
    ok: true,
    valid: true,
    expired: false,
    productId: scopedId ?? null,
    expiresAtMs: check.expiresAtMs,
    remainingMs: check.remainingMs,
    serverNowMs: Date.now(),
    signedUrls,
  });
});

getFreePublicRouter.post('/points-store/samples-session/expire', (req, res) => {
  const rawSamplesToken = String(
    req.body?.samplesToken || req.headers['x-points-samples-token'] || ''
  ).trim();
  const revoked = revokeFreeSampleSession(rawSamplesToken);
  res.json({ ok: true, revoked });
});

/**
 * Checks whether an active 15-second temporary sample viewing session is still valid.
 * Never resets or extends the 15-second deadline.
 */
getFreePublicRouter.post('/sample-session/status', (req, res) => {
  const settings = getGetFreeSettings();
  const tokenFromBody = typeof req.body?.token === 'string' ? req.body.token : '';
  const tokenFromHeader =
    typeof req.headers['x-get-free-token'] === 'string'
      ? req.headers['x-get-free-token']
      : '';
  const entryToken = tokenFromBody || tokenFromHeader;

  if (!verifyGetFreeToken(entryToken, (settings.access_code || '').trim())) {
    res.status(401).json({
      ok: false,
      expired: true,
      error: 'Your FREE STORE access session has expired. Please enter the access code again.',
    });
    return;
  }

  const rawSampleToken = String(
    req.body?.sampleSessionToken ||
      req.body?.sampleToken ||
      req.headers['x-sample-access-token'] ||
      ''
  ).trim();

  const check = validateFreeSampleSession(rawSampleToken);
  if (!check.valid) {
    res.status(403).json({
      ok: false,
      valid: false,
      expired: true,
      remainingMs: 0,
      error: 'Your temporary 15-second sample viewing session has expired.',
    });
    return;
  }

  res.json({
    ok: true,
    valid: true,
    expired: false,
    expiresAtMs: check.expiresAtMs,
    remainingMs: check.remainingMs,
    serverNowMs: Date.now(),
  });
});

/**
 * Immediately revokes an active temporary sample session on close/navigation away.
 */
getFreePublicRouter.post('/sample-session/expire', (req, res) => {
  const rawSampleToken = String(
    req.body?.sampleSessionToken ||
      req.body?.sampleToken ||
      req.headers['x-sample-access-token'] ||
      ''
  ).trim();
  const revoked = revokeFreeSampleSession(rawSampleToken);
  res.json({ ok: true, revoked });
});

/**
 * Issues short-lived (strictly <= 15s remaining session lifetime) HMAC-signed URLs
 * for product sample images bound to an active persistent 15-second sample session.
 */
getFreePublicRouter.post('/sample-media-urls', (req, res) => {
  const settings = getGetFreeSettings();
  const tokenFromBody = typeof req.body?.token === 'string' ? req.body.token : '';
  const tokenFromHeader =
    typeof req.headers['x-get-free-token'] === 'string'
      ? req.headers['x-get-free-token']
      : '';
  const entryToken = tokenFromBody || tokenFromHeader;

  if (!verifyGetFreeToken(entryToken, (settings.access_code || '').trim())) {
    res.status(401).json({
      ok: false,
      error: 'Your FREE STORE access session has expired. Please enter the access code again.',
    });
    return;
  }

  const rawSampleToken = String(
    req.body?.sampleSessionToken ||
      req.body?.sampleToken ||
      req.headers['x-sample-access-token'] ||
      ''
  ).trim();

  const sessionCheck = validateFreeSampleSession(rawSampleToken);
  if (!sessionCheck.valid || !sessionCheck.sessionId) {
    res.status(403).json({
      ok: false,
      sampleLocked: true,
      expired: true,
      error: 'Your temporary 15-second sample session is missing or has expired.',
    });
    return;
  }

  const { sampleAccessRequired } = getSampleProtectionFlags(settings);
  const signedUrls = buildSessionBoundSampleUrls({
    settings,
    sampleSessionId: sessionCheck.sessionId,
    remainingMs: sessionCheck.remainingMs,
    sampleAccessRequired,
  });

  res.json({
    ok: true,
    ttlMs: sessionCheck.remainingMs,
    expiresAtMs: sessionCheck.expiresAtMs,
    remainingMs: sessionCheck.remainingMs,
    signedUrls,
  });
});

/**
 * Returns active Cloud Storage buttons ONLY for a valid signed FREE STORE session token.
 */
getFreePublicRouter.get('/cloud-buttons', (req, res) => {
  const settings = getGetFreeSettings();
  const token =
    typeof req.headers['x-get-free-token'] === 'string'
      ? req.headers['x-get-free-token']
      : '';
  if (!verifyGetFreeToken(token, (settings.access_code || '').trim())) {
    res.status(401).json({
      ok: false,
      error: 'Your FREE STORE access session has expired. Please enter the access code again.',
    });
    return;
  }

  const cloudButtons = listCloudStorageButtons(false)
    .map((btn) => ({
      slot: btn.slot,
      label: btn.label,
      url: validateSafeUrl(btn.url, false) || '',
    }))
    .filter((btn) => Boolean(btn.url));

  res.json({ ok: true, cloud_buttons: cloudButtons });
});

/**
 * Verifies a specific Free Video code against the database from the homepage.
 * Never returns any unrelated or default URL when a code is invalid or inactive.
 */
getFreePublicRouter.post('/verify-video', verifyVideoLimiter, (req, res) => {
  const videoCode = validateCodeText(req.body?.videoCode);
  if (!videoCode) {
    res.status(400).json({
      ok: false,
      error: 'Please enter a video code.',
    });
    return;
  }

  const row = findGetFreeVideoCodeByCode(videoCode);
  if (!row || row.is_active !== 1) {
    logFreeVideoDownloadAttempt({
      videoCode,
      matchedCodeId: row?.id ?? null,
      status: 'FAILED',
    });
    const clientIp = getClientIp(req);
    const spike = trackFailedAttemptSignal(`gf_video_fail:${clientIp}`, 10 * 60_000, 8);
    if (spike.thresholdReached) {
      logSecurityEvent(getDb(), {
        severity: 'warning',
        eventType: 'REPEATED_VIDEO_CODE_FAILURE',
        actorType: 'anonymous',
        ipAddress: clientIp,
        path: req.originalUrl,
        details: `Repeated invalid FREE VIDEOS download code guesses (${spike.count} in 10m).`,
      });
    }
    res.status(404).json({
      ok: false,
      error: 'Invalid or expired code.',
    });
    return;
  }

  const deliveryMode = normalizeDeliveryMode(row.delivery_mode, 'link');
  const preferredDelivery = normalizePreferredDelivery(row.preferred_delivery, 'video');

  let safeDownloadUrl = '';
  if (deliveryMode === 'link' || deliveryMode === 'both') {
    safeDownloadUrl = validateSafeUrl(row.video_url, false) || '';
  }

  let videoPayload: (ReturnType<typeof toVideoPublicMeta> & {
    streamUrl: string;
    downloadEndpointUrl: string;
  }) | null = null;
  if ((deliveryMode === 'video' || deliveryMode === 'both') && row.video_id) {
    const db = getDb();
    const videoRec = getVideoRecordById(db, row.video_id);
    const meta = toVideoPublicMeta(videoRec);
    if (videoRec && meta) {
      const ft = signServerPayload(
        {
          purpose: 'free_video_code_access',
          codeId: row.id,
          videoId: videoRec.id,
        },
        4 * 60 * 60 * 1000
      );
      const q = `?ft=${encodeURIComponent(ft)}`;
      videoPayload = {
        ...meta,
        streamUrl: `/api/get-free/free-videos/${row.id}/stream${q}`,
        downloadEndpointUrl: `/api/get-free/free-videos/${row.id}/download${q}`,
      };
    }
  }

  if (!safeDownloadUrl && !videoPayload) {
    logFreeVideoDownloadAttempt({
      videoCode,
      matchedCodeId: row.id,
      status: 'FAILED',
    });
    res.status(400).json({
      ok: false,
      error: 'This video is currently unavailable.',
    });
    return;
  }

  logFreeVideoDownloadAttempt({
    videoCode: row.code,
    matchedCodeId: row.id,
    status: 'SUCCESS',
  });

  res.json({
    ok: true,
    code: row.code,
    deliveryMode,
    preferredDelivery,
    downloadUrl: safeDownloadUrl,
    video: videoPayload,
  });
});

function handleFreeVideoStreamRequest(
  req: express.Request,
  res: express.Response,
  asAttachment: boolean
): void {
  const codeId = parsePositiveId(req.params.codeId);
  const rawFt = typeof req.query.ft === 'string' ? req.query.ft : '';
  if (!codeId || !rawFt) {
    res.status(401).json({ error: 'Valid FREE VIDEOS access token is required.' });
    return;
  }

  const parsed = verifyServerPayload(rawFt, 'free_video_code_access');
  if (!parsed || Number(parsed.codeId) !== codeId) {
    res.status(403).json({ error: 'FREE VIDEOS access token has expired or is invalid.' });
    return;
  }

  const row = findGetFreeVideoCodeById(codeId);
  if (!row || row.is_active !== 1 || !row.video_id) {
    res.status(404).json({ error: 'Video code is inactive or video unavailable.' });
    return;
  }

  const deliveryMode = normalizeDeliveryMode(row.delivery_mode, 'link');
  if (deliveryMode !== 'video' && deliveryMode !== 'both') {
    res.status(404).json({ error: 'Direct video delivery is not enabled for this code.' });
    return;
  }

  const record = getVideoRecordById(getDb(), row.video_id);
  if (!record || record.id !== Number(parsed.videoId)) {
    res.status(403).json({ error: 'Video does not match this FREE VIDEOS code.' });
    return;
  }

  if (!asAttachment && record.playback_enabled !== 1) {
    res.status(403).json({ error: 'Direct playback is disabled for this video.' });
    return;
  }
  if (asAttachment && record.download_enabled !== 1) {
    res.status(403).json({ error: 'Direct download is disabled for this video.' });
    return;
  }

  streamVideoWithRange(req, res, {
    record,
    asAttachment,
    downloadDisplayName: record.original_display_name || `${row.code}.mp4`,
  });
}

getFreePublicRouter.get('/free-videos/:codeId/stream', (req, res) => {
  handleFreeVideoStreamRequest(req, res, false);
});

getFreePublicRouter.get('/free-videos/:codeId/download', (req, res) => {
  handleFreeVideoStreamRequest(req, res, true);
});

// ============================================================
// ADMIN GET FREE ROUTER (/api/admin/get-free)
// ============================================================
export const getFreeAdminRouter = express.Router();
getFreeAdminRouter.use(requireAdmin);

getFreeAdminRouter.get('/settings', (_req, res) => {
  const settings = getGetFreeSettings();
  const counters = getFreeStoreDashboardCounters();
  res.json({ settings: toAdminGetFreeSettings(settings), counters });
});

getFreeAdminRouter.get('/counters', (_req, res) => {
  const counters = getFreeStoreDashboardCounters();
  res.json({ ok: true, counters });
});

getFreeAdminRouter.put('/settings', async (req, res) => {
  const accessCode = validateCodeText(req.body?.access_code);
  if (!accessCode) {
    res.status(400).json({
      error: 'General Access Code is required (1 to 64 characters).',
    });
    return;
  }

  const telegramChannelUrl = validateSafeUrl(String(req.body?.telegram_channel_url ?? ''), true);
  if (telegramChannelUrl === null) {
    res.status(400).json({
      error: 'Telegram Channel URL must be a valid http:// or https:// URL.',
    });
    return;
  }

  const freeStorageUrl = validateSafeUrl(String(req.body?.free_storage_url ?? ''), true);
  if (freeStorageUrl === null) {
    res.status(400).json({
      error: 'Free Storage Cloud URL must be a valid http:// or https:// URL.',
    });
    return;
  }

  let supportContactUrl: string | undefined;
  if (req.body?.support_contact_url !== undefined) {
    const validatedSupport = validateSafeUrl(
      String(req.body.support_contact_url ?? ''),
      true
    );
    if (validatedSupport === null) {
      res.status(400).json({
        error: 'GET FREE Support Contact URL must be a valid http:// or https:// URL.',
      });
      return;
    }
    supportContactUrl = validatedSupport;
  }

  const parseBoolFlag = (raw: unknown): number =>
    raw === true || raw === 1 || raw === '1' || raw === 'true' ? 1 : 0;

  const requestAccessEnabled =
    req.body?.request_access_enabled !== undefined
      ? parseBoolFlag(req.body.request_access_enabled)
      : undefined;

  const entryGetCodeEnabled =
    req.body?.entry_get_code_enabled !== undefined
      ? parseBoolFlag(req.body.entry_get_code_enabled)
      : undefined;

  let entryGetCodeUrl: string | undefined;
  if (req.body?.entry_get_code_url !== undefined) {
    const validatedGetCode = validateSafeUrl(String(req.body.entry_get_code_url ?? ''), true);
    if (validatedGetCode === null) {
      res.status(400).json({
        error: 'GET ACCESS CODE URL must be a valid http:// or https:// URL.',
      });
      return;
    }
    entryGetCodeUrl = validatedGetCode;
  }

  const channelEnabled =
    req.body?.channel_enabled !== undefined
      ? parseBoolFlag(req.body.channel_enabled)
      : undefined;

  const sampleAccessEnabled =
    req.body?.sample_access_enabled !== undefined
      ? parseBoolFlag(req.body.sample_access_enabled)
      : undefined;

  const screenWatermarkEnabled =
    req.body?.screen_watermark_enabled !== undefined
      ? parseBoolFlag(req.body.screen_watermark_enabled)
      : undefined;

  const screenCaptureDetectionEnabled =
    req.body?.screen_capture_detection_enabled !== undefined
      ? parseBoolFlag(req.body.screen_capture_detection_enabled)
      : undefined;

  const screenProtectedMediaEnabled =
    req.body?.screen_protected_media_enabled !== undefined
      ? parseBoolFlag(req.body.screen_protected_media_enabled)
      : undefined;

  const currentSettings = getGetFreeSettings();

  let finalAccessCode = accessCode;
  let nextAccessDisplayCode = (currentSettings.access_display_code || '').trim();
  if (req.body?.access_display_code !== undefined) {
    const rawDisplay = String(req.body.access_display_code ?? '').trim();
    if (!rawDisplay) {
      nextAccessDisplayCode = '';
    } else {
      const validatedDisplay = validateCodeText(rawDisplay);
      if (!validatedDisplay) {
        res.status(400).json({
          error: 'FREE STORE Access Display Code must be 1 to 64 valid characters.',
        });
        return;
      }
      if (validatedDisplay !== (currentSettings.access_display_code || '').trim()) {
        nextAccessDisplayCode = validatedDisplay;
        finalAccessCode = validatedDisplay;
      } else if (accessCode !== (currentSettings.access_code || '').trim()) {
        nextAccessDisplayCode = accessCode;
        finalAccessCode = accessCode;
      } else {
        nextAccessDisplayCode = validatedDisplay;
        finalAccessCode = validatedDisplay;
      }
    }
  } else if (nextAccessDisplayCode && accessCode !== (currentSettings.access_code || '').trim()) {
    nextAccessDisplayCode = accessCode;
  }

  const finalGetCodeEnabled =
    entryGetCodeEnabled !== undefined
      ? entryGetCodeEnabled
      : currentSettings.entry_get_code_enabled;
  const finalGetCodeUrl =
    entryGetCodeUrl !== undefined ? entryGetCodeUrl : currentSettings.entry_get_code_url;

  if (finalGetCodeEnabled === 1 && !validateSafeUrl(finalGetCodeUrl, false)) {
    res.status(400).json({
      error: 'GET ACCESS CODE button is enabled and requires a valid http:// or https:// URL.',
    });
    return;
  }

  let nextSamplePasswordHash: string | undefined;
  let nextSamplePasswordDisplay: string | undefined;
  if (typeof req.body?.sample_access_password === 'string' && req.body.sample_access_password.trim() !== '') {
    const validatedSamplePw = validateCodeText(req.body.sample_access_password);
    if (!validatedSamplePw) {
      res.status(400).json({
        error: 'Sample Access Password must be 1 to 64 valid characters.',
      });
      return;
    }
    nextSamplePasswordHash = await bcrypt.hash(validatedSamplePw, 10);
    nextSamplePasswordDisplay = validatedSamplePw;
  }

  const finalSampleEnabled =
    sampleAccessEnabled !== undefined
      ? sampleAccessEnabled
      : currentSettings.sample_access_enabled;
  const finalHasSamplePassword = Boolean(
    nextSamplePasswordHash ?? currentSettings.sample_access_password_hash
  );

  if (finalSampleEnabled === 1 && !finalHasSamplePassword) {
    res.status(400).json({
      error: 'Please enter a Sample Access Password before enabling Sample Access Protection.',
    });
    return;
  }

  let nextArchivePassword: string | undefined;
  if (req.body?.free_videos_archive_password !== undefined) {
    const validatedArchivePw = validateOptionalArchivePassword(
      req.body.free_videos_archive_password
    );
    if (validatedArchivePw === null) {
      res.status(400).json({
        error: 'FREE VIDEOS Archive Password must be 128 characters or fewer.',
      });
      return;
    }
    nextArchivePassword = validatedArchivePw;
  }

  const updated = updateGetFreeSettings({
    access_code: finalAccessCode,
    access_display_code: nextAccessDisplayCode,
    telegram_channel_url: telegramChannelUrl,
    free_storage_url: freeStorageUrl,
    support_contact_url: supportContactUrl,
    request_access_enabled: requestAccessEnabled,
    entry_get_code_enabled: entryGetCodeEnabled,
    entry_get_code_url: entryGetCodeUrl,
    channel_enabled: channelEnabled,
    sample_access_enabled: sampleAccessEnabled,
    sample_access_password_hash: nextSamplePasswordHash,
    sample_access_password_display: nextSamplePasswordDisplay,
    screen_watermark_enabled: screenWatermarkEnabled,
    screen_capture_detection_enabled: screenCaptureDetectionEnabled,
    screen_protected_media_enabled: screenProtectedMediaEnabled,
    free_videos_archive_password: nextArchivePassword,
  });

  logAdminAudit(getDb(), {
    adminId: req.admin?.id,
    adminUsername: req.admin?.username || 'admin',
    action: 'GET_FREE_SETTINGS_UPDATED',
    targetType: 'get_free_settings',
    targetId: 1,
    details: 'Updated FREE STORE settings, Sample Access protection, Channel visibility, and Screen Protection toggles.',
    req,
  });

  res.json({
    ok: true,
    settings: toAdminGetFreeSettings(updated),
    counters: getFreeStoreDashboardCounters(),
  });
});

getFreeAdminRouter.put('/archive-password', (req, res) => {
  const validatedArchivePw = validateOptionalArchivePassword(
    req.body?.free_videos_archive_password ?? ''
  );
  if (validatedArchivePw === null) {
    res.status(400).json({
      error: 'FREE VIDEOS Archive Password must be 128 characters or fewer.',
    });
    return;
  }

  const current = getGetFreeSettings();
  const updated = updateGetFreeSettings({
    access_code: current.access_code,
    telegram_channel_url: current.telegram_channel_url,
    free_storage_url: current.free_storage_url,
    free_videos_archive_password: validatedArchivePw,
  });

  logAdminAudit(getDb(), {
    adminId: req.admin?.id,
    adminUsername: req.admin?.username || 'admin',
    action: 'GET_FREE_ARCHIVE_PASSWORD_UPDATED',
    targetType: 'get_free_settings',
    targetId: 1,
    details: validatedArchivePw
      ? 'Updated FREE VIDEOS archive password.'
      : 'Deleted/cleared FREE VIDEOS archive password.',
    req,
  });

  res.json({
    ok: true,
    free_videos_archive_password: updated.free_videos_archive_password ?? '',
    settings: toAdminGetFreeSettings(updated),
  });
});

getFreeAdminRouter.get('/video-codes', (_req, res) => {
  const codes = listGetFreeVideoCodes();
  res.json({ codes });
});

getFreeAdminRouter.post(
  '/video-codes/upload-video',
  createVideoUploadMiddleware('free-store'),
  (req, res) => {
    try {
      const db = getDb();
      const record = saveUploadedVideoFromMulter(db, {
        storeCategory: 'free-store',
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

getFreeAdminRouter.post('/video-codes', (req, res) => {
  const code = validateCodeText(req.body?.code);
  if (!code) {
    res.status(400).json({
      error: 'Video Code is required (1 to 64 characters).',
    });
    return;
  }

  const deliveryMode = normalizeDeliveryMode(
    req.body?.delivery_mode ?? req.body?.deliveryMode,
    'link'
  );
  const preferredDelivery = normalizePreferredDelivery(
    req.body?.preferred_delivery ?? req.body?.preferredDelivery,
    'video'
  );
  const rawVideoId = req.body?.video_id ?? req.body?.videoId;
  const parsedVideoId =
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

  const rawUrl = String(req.body?.video_url ?? '').trim();
  const videoUrl = validateSafeUrl(rawUrl, deliveryMode === 'video');
  if (videoUrl === null || ((deliveryMode === 'link' || deliveryMode === 'both') && !videoUrl)) {
    res.status(400).json({
      error: 'Video URL must be a valid http:// or https:// URL.',
    });
    return;
  }

  const finalVideoId = deliveryMode === 'link' ? null : parsedVideoId;
  if (deliveryMode === 'video' || deliveryMode === 'both') {
    const db = getDb();
    const rec = finalVideoId ? getVideoRecordById(db, finalVideoId) : undefined;
    if (!rec) {
      res.status(400).json({
        error: 'Please upload or select a valid MP4 video from the Video Library.',
      });
      return;
    }
    if (rec.file_size_bytes > STORE_VIDEO_MAX_BYTES['free-store']) {
      res.status(400).json({
        ok: false,
        code: 'VIDEO_TOO_LARGE',
        error: `Selected video exceeds the ${STORE_VIDEO_MAX_MB['free-store']} MB limit for FREE VIDEOS.`,
      });
      return;
    }
  }

  const existing = findGetFreeVideoCodeByCode(code);
  if (existing) {
    res.status(409).json({
      error: `Video code "${code}" already exists. Each video code must be unique.`,
    });
    return;
  }

  const isActive = req.body?.is_active === false || req.body?.is_active === 0 ? 0 : 1;
  const created = createGetFreeVideoCode({
    code,
    video_url: videoUrl,
    video_id: finalVideoId,
    delivery_mode: deliveryMode,
    preferred_delivery: preferredDelivery,
    playback_enabled: playbackEnabled,
    download_enabled: downloadEnabled,
    is_active: isActive,
  });

  res.status(201).json({ ok: true, videoCode: created });
});

getFreeAdminRouter.put('/video-codes/:id', (req, res) => {
  const id = parsePositiveId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid video code ID.' });
    return;
  }

  const existing = findGetFreeVideoCodeById(id);
  if (!existing) {
    res.status(404).json({ error: 'Video code not found.' });
    return;
  }

  const code = validateCodeText(req.body?.code);
  if (!code) {
    res.status(400).json({
      error: 'Video Code is required (1 to 64 characters).',
    });
    return;
  }

  const deliveryMode = normalizeDeliveryMode(
    req.body?.delivery_mode ?? req.body?.deliveryMode,
    normalizeDeliveryMode(existing.delivery_mode, 'link')
  );
  const preferredDelivery = normalizePreferredDelivery(
    req.body?.preferred_delivery ?? req.body?.preferredDelivery,
    normalizePreferredDelivery(existing.preferred_delivery, 'video')
  );

  const rawVideoIdProvided =
    req.body?.video_id !== undefined || req.body?.videoId !== undefined;
  const rawVideoId = req.body?.video_id ?? req.body?.videoId;
  const requestedVideoId = rawVideoIdProvided
    ? rawVideoId !== null && rawVideoId !== ''
      ? Number(rawVideoId)
      : null
    : existing.video_id ?? null;

  const rawUrl = req.body?.video_url !== undefined ? String(req.body.video_url ?? '').trim() : existing.video_url;
  const videoUrl = validateSafeUrl(rawUrl, deliveryMode === 'video');
  if (videoUrl === null || ((deliveryMode === 'link' || deliveryMode === 'both') && !videoUrl)) {
    res.status(400).json({
      error: 'Video URL must be a valid http:// or https:// URL.',
    });
    return;
  }

  const nextVideoId = deliveryMode === 'link' ? null : requestedVideoId;
  if (deliveryMode === 'video' || deliveryMode === 'both') {
    const db = getDb();
    const rec = nextVideoId ? getVideoRecordById(db, nextVideoId) : undefined;
    if (!rec) {
      res.status(400).json({
        error: 'Please upload or select a valid MP4 video from the Video Library.',
      });
      return;
    }
    if (rec.file_size_bytes > STORE_VIDEO_MAX_BYTES['free-store']) {
      res.status(400).json({
        ok: false,
        code: 'VIDEO_TOO_LARGE',
        error: `Selected video exceeds the ${STORE_VIDEO_MAX_MB['free-store']} MB limit for FREE VIDEOS.`,
      });
      return;
    }
  }

  const duplicate = findGetFreeVideoCodeByCode(code);
  if (duplicate && duplicate.id !== id) {
    res.status(409).json({
      error: `Video code "${code}" is already used by another entry.`,
    });
    return;
  }

  const isActive =
    req.body?.is_active === undefined
      ? existing.is_active
      : req.body.is_active === true || req.body.is_active === 1
      ? 1
      : 0;

  const playbackEnabled = normalizeBoolInt(
    req.body?.playback_enabled ?? req.body?.playbackEnabled,
    existing.video?.playback_enabled ?? 1
  );
  const downloadEnabled = normalizeBoolInt(
    req.body?.download_enabled ?? req.body?.downloadEnabled,
    existing.video?.download_enabled ?? 1
  );

  const updated = updateGetFreeVideoCode(id, {
    code,
    video_url: videoUrl,
    video_id: nextVideoId,
    delivery_mode: deliveryMode,
    preferred_delivery: preferredDelivery,
    playback_enabled: playbackEnabled,
    download_enabled: downloadEnabled,
    is_active: isActive,
  });

  res.json({ ok: true, videoCode: updated });
});

getFreeAdminRouter.patch('/video-codes/:id/toggle', (req, res) => {
  const id = parsePositiveId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid video code ID.' });
    return;
  }

  const updated = toggleGetFreeVideoCode(id);
  if (!updated) {
    res.status(404).json({ error: 'Video code not found.' });
    return;
  }

  res.json({ ok: true, videoCode: updated });
});

getFreeAdminRouter.delete('/video-codes/:id', (req, res) => {
  const id = parsePositiveId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid video code ID.' });
    return;
  }

  const deleted = deleteGetFreeVideoCode(id);
  if (!deleted) {
    res.status(404).json({ error: 'Video code not found.' });
    return;
  }

  res.json({ ok: true });
});

getFreeAdminRouter.get('/cloud-buttons', (_req, res) => {
  const buttons = listCloudStorageButtons(true);
  res.json({ buttons });
});

getFreeAdminRouter.put('/cloud-buttons', (req, res) => {
  const rawButtons = req.body?.buttons;
  if (!Array.isArray(rawButtons) || rawButtons.length !== 5) {
    res.status(400).json({
      error: 'Exactly 5 Cloud Storage button entries (slots 1 to 5) are required.',
    });
    return;
  }

  const seenSlots = new Set<number>();
  const sanitized: Array<{ slot: number; label: string; url: string; is_enabled: number }> = [];

  for (const item of rawButtons) {
    const slot = Number(item?.slot);
    if (!Number.isInteger(slot) || slot < 1 || slot > 5 || seenSlots.has(slot)) {
      res.status(400).json({ error: 'Invalid Cloud Storage slot number (must be 1 to 5).' });
      return;
    }
    seenSlots.add(slot);

    const label = String(item?.label ?? '')
      .replace(/[\r\n\t\x00-\x1f]/g, ' ')
      .trim()
      .slice(0, 60);
    const isEnabled =
      item?.is_enabled === true || item?.is_enabled === 1 || item?.is_enabled === '1' ? 1 : 0;

    if (!label) {
      res.status(400).json({
        error: `Cloud Storage Button ${slot} name cannot be empty.`,
      });
      return;
    }

    const validatedUrl = validateSafeUrl(String(item?.url ?? ''), true);
    if (validatedUrl === null) {
      res.status(400).json({
        error: `Cloud Storage Button ${slot} URL must be a valid http:// or https:// URL.`,
      });
      return;
    }

    if (isEnabled === 1 && !validatedUrl) {
      res.status(400).json({
        error: `Cloud Storage Button ${slot} is enabled and requires a valid destination URL.`,
      });
      return;
    }

    sanitized.push({
      slot,
      label,
      url: validatedUrl,
      is_enabled: isEnabled,
    });
  }

  sanitized.sort((a, b) => a.slot - b.slot);
  const updated = updateCloudStorageButtons(sanitized);

  logAdminAudit(getDb(), {
    adminId: req.admin?.id,
    adminUsername: req.admin?.username || 'admin',
    action: 'GET_FREE_CLOUD_BUTTONS_UPDATED',
    targetType: 'get_free_cloud_buttons',
    targetId: 1,
    details: `Updated 5 Cloud Storage buttons (${updated.filter((b) => b.is_enabled === 1).length} enabled).`,
    req,
  });

  res.json({ ok: true, buttons: updated });
});

