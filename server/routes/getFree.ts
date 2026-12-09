import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import express from 'express';
import {
  createGetFreeVideoCode,
  deleteGetFreeVideoCode,
  findGetFreeVideoCodeByCode,
  findGetFreeVideoCodeById,
  getFreeStoreDashboardCounters,
  getGetFreeSettings,
  listCloudStorageButtons,
  listGetFreeVideoCodes,
  logFreeVideoDownloadAttempt,
  toAdminGetFreeSettings,
  toggleGetFreeVideoCode,
  updateCloudStorageButtons,
  updateGetFreeSettings,
  updateGetFreeVideoCode,
  type GetFreeSettingsRow,
} from '../getFreeDb.ts';
import { listPointsProducts } from '../getFreeRewardsDb.ts';
import { getDb } from '../db.ts';
import { requireAdmin } from '../middleware.ts';
import {
  createRateLimiter,
  derivePurposeSecret,
  signServerPayload,
  validateSafeUrl,
  verifyServerPayload,
} from '../security.ts';
import { logAdminAudit } from '../securityDb.ts';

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

function getSampleProtectionFlags(settings: GetFreeSettingsRow) {
  const sampleAccessRequired =
    settings.sample_access_enabled === 1 && Boolean(settings.sample_access_password_hash);
  return {
    sampleAccessRequired,
    screenProtection: {
      watermark_enabled: settings.screen_watermark_enabled === 1,
      capture_detection_enabled: settings.screen_capture_detection_enabled === 1,
      protected_media_enabled: settings.screen_protected_media_enabled === 1,
    },
  };
}

function signSampleAccessToken(settings: GetFreeSettingsRow): string {
  return signServerPayload(
    {
      purpose: 'get_free_sample',
      entryDigest: sha256Hex((settings.access_code || '').trim()),
      sampleDigest: sha256Hex(settings.sample_access_password_hash || ''),
    },
    TOKEN_TTL_MS
  );
}

function verifySampleAccessToken(token: string, settings: GetFreeSettingsRow): boolean {
  const parsed = verifyServerPayload(token, 'get_free_sample');
  if (!parsed) return false;
  if (typeof parsed.entryDigest !== 'string' || typeof parsed.sampleDigest !== 'string') {
    return false;
  }
  const expectedEntryDigest = sha256Hex((settings.access_code || '').trim());
  const expectedSampleDigest = sha256Hex(settings.sample_access_password_hash || '');
  return (
    timingSafeCompareCode(parsed.entryDigest, expectedEntryDigest) &&
    timingSafeCompareCode(parsed.sampleDigest, expectedSampleDigest)
  );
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
  const { sampleAccessRequired, screenProtection } = getSampleProtectionFlags(settings);

  res.json({
    ok: true,
    get_code_enabled: getCodeEnabled,
    get_code_url: getCodeEnabled ? safeGetCodeUrl : '',
    channel_enabled: channelEnabled,
    sample_access_required: sampleAccessRequired,
    screen_protection: screenProtection,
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
  const { sampleAccessRequired, screenProtection } = getSampleProtectionFlags(settings);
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
      sample_access_required: sampleAccessRequired ? 1 : 0,
      screen_protection: screenProtection,
      cloud_buttons: cloudButtons,
    },
  });
});

/**
 * Verifies the separate SAMPLE ACCESS password on the server (never exposes plaintext password).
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
  if (!sampleAccessRequired) {
    res.json({
      ok: true,
      sampleRequired: false,
      sampleToken: '',
    });
    return;
  }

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

  const sampleToken = signSampleAccessToken(settings);
  res.json({
    ok: true,
    sampleRequired: true,
    sampleToken,
    expiresInMs: TOKEN_TTL_MS,
  });
});

/**
 * Issues short-lived (5-minute) HMAC-signed URLs for product sample images after verifying
 * FREE STORE entry access AND Sample Access password (when Sample Access protection is enabled).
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

  const { sampleAccessRequired } = getSampleProtectionFlags(settings);
  if (sampleAccessRequired) {
    const sampleFromBody =
      typeof req.body?.sampleToken === 'string' ? req.body.sampleToken : '';
    const sampleFromHeader =
      typeof req.headers['x-sample-access-token'] === 'string'
        ? req.headers['x-sample-access-token']
        : '';
    const sampleToken = sampleFromBody || sampleFromHeader;
    if (!verifySampleAccessToken(sampleToken, settings)) {
      res.status(403).json({
        ok: false,
        sampleLocked: true,
        error: 'Sample Access password is required to view protected samples.',
      });
      return;
    }
  }

  const mediaTtlMs = 5 * 60 * 1000;
  const entryDigest = sha256Hex((settings.access_code || '').trim());
  const sampleDigest = sampleAccessRequired
    ? sha256Hex(settings.sample_access_password_hash || '')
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
          entryDigest,
          sampleDigest,
        },
        mediaTtlMs
      );
      signedUrls[`${product.id}:${slot}`] = `/api/get-free/points-store/products/${product.id}/sample-image/${slot}?mt=${encodeURIComponent(mt)}`;
    }
  }

  res.json({
    ok: true,
    ttlMs: mediaTtlMs,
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
 * Verifies a specific Free Video code against the database.
 * Requires a valid signed GET FREE access token from /verify-access.
 * Never returns any unrelated or default URL when a code is invalid or inactive.
 */
getFreePublicRouter.post('/verify-video', verifyVideoLimiter, (req, res) => {
  const settings = getGetFreeSettings();
  const tokenFromBody = typeof req.body?.token === 'string' ? req.body.token : '';
  const tokenFromHeader =
    typeof req.headers['x-get-free-token'] === 'string'
      ? req.headers['x-get-free-token']
      : '';
  const token = tokenFromBody || tokenFromHeader;

  if (!verifyGetFreeToken(token, (settings.access_code || '').trim())) {
    res.status(401).json({
      ok: false,
      error: 'Your GET FREE access session has expired. Please enter the access code again.',
    });
    return;
  }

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
    res.status(404).json({
      ok: false,
      error: 'Invalid or inactive video code. Please check the code and try again.',
    });
    return;
  }

  const safeDownloadUrl = validateSafeUrl(row.video_url, false);
  if (!safeDownloadUrl) {
    logFreeVideoDownloadAttempt({
      videoCode,
      matchedCodeId: row.id,
      status: 'FAILED',
    });
    res.status(400).json({
      ok: false,
      error: 'This video link is currently unavailable.',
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
    downloadUrl: safeDownloadUrl,
  });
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
  if (typeof req.body?.sample_access_password === 'string' && req.body.sample_access_password.trim() !== '') {
    const validatedSamplePw = validateCodeText(req.body.sample_access_password);
    if (!validatedSamplePw) {
      res.status(400).json({
        error: 'Sample Access Password must be 1 to 64 valid characters.',
      });
      return;
    }
    nextSamplePasswordHash = await bcrypt.hash(validatedSamplePw, 10);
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

  const updated = updateGetFreeSettings({
    access_code: accessCode,
    telegram_channel_url: telegramChannelUrl,
    free_storage_url: freeStorageUrl,
    support_contact_url: supportContactUrl,
    request_access_enabled: requestAccessEnabled,
    entry_get_code_enabled: entryGetCodeEnabled,
    entry_get_code_url: entryGetCodeUrl,
    channel_enabled: channelEnabled,
    sample_access_enabled: sampleAccessEnabled,
    sample_access_password_hash: nextSamplePasswordHash,
    screen_watermark_enabled: screenWatermarkEnabled,
    screen_capture_detection_enabled: screenCaptureDetectionEnabled,
    screen_protected_media_enabled: screenProtectedMediaEnabled,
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

getFreeAdminRouter.get('/video-codes', (_req, res) => {
  const codes = listGetFreeVideoCodes();
  res.json({ codes });
});

getFreeAdminRouter.post('/video-codes', (req, res) => {
  const code = validateCodeText(req.body?.code);
  if (!code) {
    res.status(400).json({
      error: 'Video Code is required (1 to 64 characters).',
    });
    return;
  }

  const videoUrl = validateSafeUrl(String(req.body?.video_url ?? ''), false);
  if (!videoUrl) {
    res.status(400).json({
      error: 'Video URL must be a valid http:// or https:// URL.',
    });
    return;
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

  const videoUrl = validateSafeUrl(String(req.body?.video_url ?? ''), false);
  if (!videoUrl) {
    res.status(400).json({
      error: 'Video URL must be a valid http:// or https:// URL.',
    });
    return;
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

  const updated = updateGetFreeVideoCode(id, {
    code,
    video_url: videoUrl,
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

