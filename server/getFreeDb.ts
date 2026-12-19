import crypto from 'crypto';
import type Database from 'better-sqlite3';
import { getDb } from './db.ts';
import { ensureGetFreeRewardsTables } from './getFreeRewardsDb.ts';
import { hashToken, validateSafeUrl } from './security.ts';
import {
  bindVideoRecordToEntity,
  ensureVideoTables,
  getVideoRecordById,
  toVideoAdminMeta,
  type DeliveryMode,
  type PreferredDelivery,
  type VideoAdminMeta,
} from './videosDb.ts';

export const SAMPLE_SESSION_TTL_MS = 15_000; // Strict 15-second temporary sample access window
export const POINTS_STORE_SAMPLE_SESSION_TTL_MS = 15_000; // Strict 15-second FREE STORE product sample window

export interface GetFreeSettingsRow {
  id: number;
  access_code: string;
  access_display_code: string;
  telegram_channel_url: string;
  free_storage_url: string;
  support_contact_url: string;
  request_access_enabled: number;
  entry_get_code_enabled: number;
  entry_get_code_url: string;
  channel_enabled: number;
  sample_access_enabled: number;
  sample_access_password_hash: string;
  sample_access_password_display: string;
  screen_watermark_enabled: number;
  screen_capture_detection_enabled: number;
  screen_protected_media_enabled: number;
  free_videos_archive_password: string;
  updated_at: string;
}

export interface GetFreeSettingsAdminView {
  id: number;
  access_code: string;
  access_display_code: string;
  telegram_channel_url: string;
  free_storage_url: string;
  support_contact_url: string;
  request_access_enabled: number;
  entry_get_code_enabled: number;
  entry_get_code_url: string;
  channel_enabled: number;
  sample_access_enabled: number;
  has_sample_password: boolean;
  screen_watermark_enabled: number;
  screen_capture_detection_enabled: number;
  screen_protected_media_enabled: number;
  free_videos_archive_password: string;
  updated_at: string;
}

export interface FreeStoreDashboardCounters {
  users: {
    totalUsers: number;
    newRegistrations24h: number;
    newRegistrations7d: number;
    activeUsers: number;
  };
  pointsAndReferrals: {
    totalPoints: number;
    referralRegistrations: number;
    approvedRewards: number;
    pendingRewards: number;
    rejectedRewards: number;
    manualPointsAdded: number;
  };
  productsAndDownloads: {
    totalProducts: number;
    pointsPurchasesCount: number;
    downloadRequests: number;
    successfulDownloads: number;
  };
  security: {
    suspiciousRegistrations: number;
    duplicateDeviceWarnings: number;
    pendingFraudReviews: number;
    activeSampleSessions: number;
  };
}

export interface GetFreeVideoCodeRow {
  id: number;
  code: string;
  video_url: string;
  video_id: number | null;
  delivery_mode: DeliveryMode;
  preferred_delivery: PreferredDelivery;
  video?: VideoAdminMeta | null;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export interface CloudStorageButtonRow {
  slot: number;
  label: string;
  url: string;
  is_enabled: number;
  updated_at: string;
}

const initializedDbs = new WeakSet<Database.Database>();

function ensureColumn(
  db: Database.Database,
  table: string,
  column: string,
  definition: string
): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

/**
 * Ensures the independent GET FREE tables exist without touching, modifying,
 * or resetting any existing tables or records in the database.
 */
export function ensureGetFreeTables(db: Database.Database): void {
  if (initializedDbs.has(db)) {
    return;
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS get_free_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      access_code TEXT NOT NULL DEFAULT '00000',
      telegram_channel_url TEXT NOT NULL DEFAULT '',
      free_storage_url TEXT NOT NULL DEFAULT '',
      support_contact_url TEXT NOT NULL DEFAULT '',
      request_access_enabled INTEGER NOT NULL DEFAULT 1,
      entry_get_code_enabled INTEGER NOT NULL DEFAULT 0,
      entry_get_code_url TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS get_free_video_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      video_url TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_get_free_video_codes_lower
      ON get_free_video_codes(LOWER(code));

    CREATE TABLE IF NOT EXISTS get_free_cloud_buttons (
      slot INTEGER PRIMARY KEY CHECK (slot BETWEEN 1 AND 5),
      label TEXT NOT NULL DEFAULT '',
      url TEXT NOT NULL DEFAULT '',
      is_enabled INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS get_free_video_download_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      video_code TEXT NOT NULL,
      matched_code_id INTEGER,
      status TEXT NOT NULL CHECK(status IN ('SUCCESS', 'FAILED')),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_gf_video_logs_created
      ON get_free_video_download_logs(created_at DESC);

    CREATE TABLE IF NOT EXISTS get_free_sample_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_token_hash TEXT NOT NULL UNIQUE,
      free_user_id INTEGER,
      fs_user_code TEXT,
      sample_required INTEGER NOT NULL DEFAULT 1,
      created_at_ms INTEGER NOT NULL,
      expires_at_ms INTEGER NOT NULL,
      revoked_at_ms INTEGER,
      ip_hash TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_gf_sample_sessions_exp
      ON get_free_sample_sessions(expires_at_ms, revoked_at_ms);
  `);

  // Non-destructive upgrades for existing databases
  ensureColumn(db, 'get_free_settings', 'support_contact_url', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'get_free_settings', 'request_access_enabled', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn(db, 'get_free_settings', 'entry_get_code_enabled', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'get_free_settings', 'entry_get_code_url', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'get_free_settings', 'channel_enabled', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn(db, 'get_free_settings', 'sample_access_enabled', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'get_free_settings', 'sample_access_password_hash', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'get_free_settings', 'sample_access_password_display', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'get_free_settings', 'screen_watermark_enabled', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn(db, 'get_free_settings', 'screen_capture_detection_enabled', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn(db, 'get_free_settings', 'screen_protected_media_enabled', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn(db, 'get_free_settings', 'access_display_code', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(
    db,
    'get_free_settings',
    'free_videos_archive_password',
    "TEXT NOT NULL DEFAULT 'TikTok#ETEBOXVIP'"
  );
  ensureColumn(db, 'get_free_sample_sessions', 'scope', "TEXT NOT NULL DEFAULT 'SAMPLE_15S'");
  ensureColumn(db, 'get_free_sample_sessions', 'product_id', 'INTEGER');
  ensureColumn(db, 'get_free_sample_sessions', 'entry_token_hash', 'TEXT');
  ensureVideoTables(db);
  ensureColumn(
    db,
    'get_free_video_codes',
    'video_id',
    'INTEGER REFERENCES videos(id) ON DELETE SET NULL'
  );
  ensureColumn(db, 'get_free_video_codes', 'delivery_mode', "TEXT NOT NULL DEFAULT 'link'");
  ensureColumn(
    db,
    'get_free_video_codes',
    'preferred_delivery',
    "TEXT NOT NULL DEFAULT 'video'"
  );

  // Seed default row id = 1 once without overwriting any saved admin configuration.
  // Reads existing telegram_link / support_link purely as initial default fallbacks if available.
  let initialTelegramUrl = 'https://t.me/eteboxvip';
  let initialSupportUrl = '';
  try {
    const existingTg = db
      .prepare(`SELECT value FROM settings WHERE key = 'telegram_link'`)
      .get() as { value?: string } | undefined;
    const safeExisting = existingTg?.value ? validateSafeUrl(existingTg.value, true) : null;
    if (safeExisting) {
      initialTelegramUrl = safeExisting;
    }

    const existingSup = db
      .prepare(`SELECT value FROM settings WHERE key = 'support_link'`)
      .get() as { value?: string } | undefined;
    const safeSup = existingSup?.value ? validateSafeUrl(existingSup.value, true) : null;
    if (safeSup) {
      initialSupportUrl = safeSup;
    }
  } catch {
    // Keep fallback if settings table is unavailable in an isolated unit test
  }

  db.prepare(
    `INSERT OR IGNORE INTO get_free_settings (id, access_code, telegram_channel_url, free_storage_url, support_contact_url, request_access_enabled, entry_get_code_enabled, entry_get_code_url)
     VALUES (1, '00000', ?, '', ?, 1, 0, '')`
  ).run(initialTelegramUrl, initialSupportUrl);

  // Seed 5 Cloud Storage slots non-destructively (reuse existing free_storage_url for Slot 1 if set)
  let initialCloudUrl = '';
  try {
    const gf = db
      .prepare('SELECT free_storage_url FROM get_free_settings WHERE id = 1')
      .get() as { free_storage_url?: string } | undefined;
    const safeCloud = gf?.free_storage_url ? validateSafeUrl(gf.free_storage_url, false) : null;
    if (safeCloud) {
      initialCloudUrl = safeCloud;
    }
  } catch {
    // ignore
  }

  const insertSlot = db.prepare(
    `INSERT OR IGNORE INTO get_free_cloud_buttons (slot, label, url, is_enabled)
     VALUES (?, ?, ?, ?)`
  );
  insertSlot.run(1, 'Cloud Storage 1', initialCloudUrl, initialCloudUrl ? 1 : 0);
  for (let slot = 2; slot <= 5; slot += 1) {
    insertSlot.run(slot, `Cloud Storage ${slot}`, '', 0);
  }

  ensureVideoTables(db);
  initializedDbs.add(db);
}

function getGetFreeDb(): Database.Database {
  const db = getDb();
  ensureGetFreeTables(db);
  ensureVideoTables(db);
  return db;
}

export function getGetFreeSettings(): GetFreeSettingsRow {
  const db = getGetFreeDb();
  const selectSql = `SELECT id, access_code, access_display_code, telegram_channel_url, free_storage_url,
          support_contact_url, request_access_enabled,
          entry_get_code_enabled, entry_get_code_url,
          channel_enabled, sample_access_enabled, sample_access_password_hash,
          sample_access_password_display,
          screen_watermark_enabled, screen_capture_detection_enabled,
          screen_protected_media_enabled, free_videos_archive_password, updated_at
   FROM get_free_settings
   WHERE id = 1`;
  const row = db.prepare(selectSql).get() as GetFreeSettingsRow | undefined;

  if (!row) {
    db.prepare(
      `INSERT OR IGNORE INTO get_free_settings (id, access_code, telegram_channel_url, free_storage_url, support_contact_url, request_access_enabled, entry_get_code_enabled, entry_get_code_url)
       VALUES (1, '00000', 'https://t.me/eteboxvip', '', '', 1, 0, '')`
    ).run();
    return db.prepare(selectSql).get() as GetFreeSettingsRow;
  }

  return row;
}

export function toAdminGetFreeSettings(row: GetFreeSettingsRow): GetFreeSettingsAdminView {
  return {
    id: row.id,
    access_code: row.access_code,
    access_display_code: row.access_display_code || '',
    telegram_channel_url: row.telegram_channel_url,
    free_storage_url: row.free_storage_url,
    support_contact_url: row.support_contact_url,
    request_access_enabled: row.request_access_enabled === 1 ? 1 : 0,
    entry_get_code_enabled: row.entry_get_code_enabled === 1 ? 1 : 0,
    entry_get_code_url: row.entry_get_code_url || '',
    channel_enabled: row.channel_enabled === 1 ? 1 : 0,
    sample_access_enabled: row.sample_access_enabled === 1 ? 1 : 0,
    has_sample_password: Boolean(row.sample_access_password_hash),
    screen_watermark_enabled: row.screen_watermark_enabled === 1 ? 1 : 0,
    screen_capture_detection_enabled: row.screen_capture_detection_enabled === 1 ? 1 : 0,
    screen_protected_media_enabled: row.screen_protected_media_enabled === 1 ? 1 : 0,
    free_videos_archive_password: row.free_videos_archive_password ?? '',
    updated_at: row.updated_at,
  };
}

export function updateGetFreeSettings(input: {
  access_code: string;
  access_display_code?: string;
  telegram_channel_url: string;
  free_storage_url: string;
  support_contact_url?: string;
  request_access_enabled?: number;
  entry_get_code_enabled?: number;
  entry_get_code_url?: string;
  channel_enabled?: number;
  sample_access_enabled?: number;
  sample_access_password_hash?: string;
  sample_access_password_display?: string;
  screen_watermark_enabled?: number;
  screen_capture_detection_enabled?: number;
  screen_protected_media_enabled?: number;
  free_videos_archive_password?: string;
}): GetFreeSettingsRow {
  const db = getGetFreeDb();
  const current = getGetFreeSettings();
  const nextAccessDisplayCode =
    input.access_display_code !== undefined
      ? input.access_display_code
      : current.access_display_code || '';
  const nextSupportUrl =
    input.support_contact_url !== undefined
      ? input.support_contact_url
      : current.support_contact_url;
  const nextEnabled =
    input.request_access_enabled !== undefined
      ? input.request_access_enabled
        ? 1
        : 0
      : current.request_access_enabled;
  const nextEntryGetCodeEnabled =
    input.entry_get_code_enabled !== undefined
      ? input.entry_get_code_enabled
        ? 1
        : 0
      : current.entry_get_code_enabled;
  const nextEntryGetCodeUrl =
    input.entry_get_code_url !== undefined
      ? input.entry_get_code_url
      : current.entry_get_code_url;
  const nextChannelEnabled =
    input.channel_enabled !== undefined
      ? input.channel_enabled
        ? 1
        : 0
      : current.channel_enabled;
  const nextSampleAccessEnabled =
    input.sample_access_enabled !== undefined
      ? input.sample_access_enabled
        ? 1
        : 0
      : current.sample_access_enabled;
  const nextSampleAccessHash =
    input.sample_access_password_hash !== undefined
      ? input.sample_access_password_hash
      : current.sample_access_password_hash;
  const nextSampleAccessDisplay =
    input.sample_access_password_display !== undefined
      ? input.sample_access_password_display
      : current.sample_access_password_display || '';
  const nextWatermarkEnabled =
    input.screen_watermark_enabled !== undefined
      ? input.screen_watermark_enabled
        ? 1
        : 0
      : current.screen_watermark_enabled;
  const nextCaptureDetectionEnabled =
    input.screen_capture_detection_enabled !== undefined
      ? input.screen_capture_detection_enabled
        ? 1
        : 0
      : current.screen_capture_detection_enabled;
  const nextProtectedMediaEnabled =
    input.screen_protected_media_enabled !== undefined
      ? input.screen_protected_media_enabled
        ? 1
        : 0
      : current.screen_protected_media_enabled;
  const nextFreeVideosArchivePassword =
    input.free_videos_archive_password !== undefined
      ? input.free_videos_archive_password
      : current.free_videos_archive_password ?? '';

  db.prepare(
    `UPDATE get_free_settings
     SET access_code = ?,
         access_display_code = ?,
         telegram_channel_url = ?,
         free_storage_url = ?,
         support_contact_url = ?,
         request_access_enabled = ?,
         entry_get_code_enabled = ?,
         entry_get_code_url = ?,
         channel_enabled = ?,
         sample_access_enabled = ?,
         sample_access_password_hash = ?,
         sample_access_password_display = ?,
         screen_watermark_enabled = ?,
         screen_capture_detection_enabled = ?,
         screen_protected_media_enabled = ?,
         free_videos_archive_password = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = 1`
  ).run(
    input.access_code,
    nextAccessDisplayCode,
    input.telegram_channel_url,
    input.free_storage_url,
    nextSupportUrl,
    nextEnabled,
    nextEntryGetCodeEnabled,
    nextEntryGetCodeUrl,
    nextChannelEnabled,
    nextSampleAccessEnabled,
    nextSampleAccessHash,
    nextSampleAccessDisplay,
    nextWatermarkEnabled,
    nextCaptureDetectionEnabled,
    nextProtectedMediaEnabled,
    nextFreeVideosArchivePassword
  );

  return getGetFreeSettings();
}

export function logFreeVideoDownloadAttempt(input: {
  videoCode: string;
  matchedCodeId?: number | null;
  status: 'SUCCESS' | 'FAILED';
}): void {
  try {
    const db = getGetFreeDb();
    db.prepare(
      `INSERT INTO get_free_video_download_logs (video_code, matched_code_id, status)
       VALUES (?, ?, ?)`
    ).run(input.videoCode.slice(0, 64), input.matchedCodeId ?? null, input.status);
  } catch {
    // Non-blocking audit telemetry
  }
}

export function createFreeSampleSession(input: {
  freeUserId?: number | null;
  fsUserCode?: string | null;
  sampleRequired: boolean;
  ipHash?: string | null;
  ttlMs?: number;
}): {
  sessionId: number;
  sampleSessionToken: string;
  createdAtMs: number;
  expiresAtMs: number;
  remainingMs: number;
} {
  const db = getGetFreeDb();
  const ttlMs = Math.min(SAMPLE_SESSION_TTL_MS, Math.max(1000, Number(input.ttlMs || SAMPLE_SESSION_TTL_MS)));
  const rawToken = `fss_${crypto.randomBytes(24).toString('hex')}`;
  const tokenHash = hashToken(rawToken);
  const nowMs = Date.now();
  const expiresAtMs = nowMs + ttlMs;

  // Opportunistically clean up very old expired rows (> 24h)
  try {
    db.prepare('DELETE FROM get_free_sample_sessions WHERE expires_at_ms < ?').run(
      nowMs - 24 * 60 * 60 * 1000
    );
  } catch {
    // Non-blocking cleanup
  }

  const info = db
    .prepare(
      `INSERT INTO get_free_sample_sessions
       (session_token_hash, free_user_id, fs_user_code, sample_required, scope, created_at_ms, expires_at_ms, ip_hash)
       VALUES (?, ?, ?, ?, 'SAMPLE_15S', ?, ?, ?)`
    )
    .run(
      tokenHash,
      input.freeUserId ?? null,
      input.fsUserCode || null,
      input.sampleRequired ? 1 : 0,
      nowMs,
      expiresAtMs,
      input.ipHash || null
    );

  return {
    sessionId: Number(info.lastInsertRowid),
    sampleSessionToken: rawToken,
    createdAtMs: nowMs,
    expiresAtMs,
    remainingMs: ttlMs,
  };
}

export function createPointsStoreSampleSession(input: {
  freeUserId?: number | null;
  fsUserCode?: string | null;
  productId?: number | null;
  entryTokenHash?: string | null;
  sampleRequired: boolean;
  ipHash?: string | null;
  ttlMs?: number;
}): {
  sessionId: number;
  samplesToken: string;
  createdAtMs: number;
  expiresAtMs: number;
  remainingMs: number;
  productId: number | null;
} {
  const db = getGetFreeDb();
  const ttlMs = Math.min(
    POINTS_STORE_SAMPLE_SESSION_TTL_MS,
    Math.max(1000, Number(input.ttlMs || POINTS_STORE_SAMPLE_SESSION_TTL_MS))
  );
  const rawToken = `fps_${crypto.randomBytes(24).toString('hex')}`;
  const tokenHash = hashToken(rawToken);
  const nowMs = Date.now();
  const scopedProductId =
    typeof input.productId === 'number' && Number.isInteger(input.productId) && input.productId > 0
      ? input.productId
      : null;
  const entryTokenHash = (input.entryTokenHash || '').trim() || null;

  if (scopedProductId && entryTokenHash) {
    const activeExisting = db
      .prepare(
        `SELECT id, created_at_ms, expires_at_ms
         FROM get_free_sample_sessions
         WHERE scope = 'POINTS_STORE'
           AND product_id = ?
           AND entry_token_hash = ?
           AND revoked_at_ms IS NULL
           AND expires_at_ms > ?
         ORDER BY id DESC
         LIMIT 1`
      )
      .get(scopedProductId, entryTokenHash, nowMs) as
      | { id: number; created_at_ms: number; expires_at_ms: number }
      | undefined;

    if (activeExisting) {
      db.prepare('UPDATE get_free_sample_sessions SET session_token_hash = ? WHERE id = ?').run(
        tokenHash,
        activeExisting.id
      );
      return {
        sessionId: activeExisting.id,
        samplesToken: rawToken,
        createdAtMs: activeExisting.created_at_ms,
        expiresAtMs: activeExisting.expires_at_ms,
        remainingMs: Math.max(0, activeExisting.expires_at_ms - nowMs),
        productId: scopedProductId,
      };
    }
  }

  const expiresAtMs = nowMs + ttlMs;
  const info = db
    .prepare(
      `INSERT INTO get_free_sample_sessions
       (session_token_hash, free_user_id, fs_user_code, product_id, entry_token_hash, sample_required, scope, created_at_ms, expires_at_ms, ip_hash)
       VALUES (?, ?, ?, ?, ?, ?, 'POINTS_STORE', ?, ?, ?)`
    )
    .run(
      tokenHash,
      input.freeUserId ?? null,
      input.fsUserCode || null,
      scopedProductId,
      entryTokenHash,
      input.sampleRequired ? 1 : 0,
      nowMs,
      expiresAtMs,
      input.ipHash || null
    );

  return {
    sessionId: Number(info.lastInsertRowid),
    samplesToken: rawToken,
    createdAtMs: nowMs,
    expiresAtMs,
    remainingMs: ttlMs,
    productId: scopedProductId,
  };
}

export function validateFreeSampleSession(rawToken: string): {
  valid: boolean;
  expired: boolean;
  sessionId?: number;
  expiresAtMs?: number;
  remainingMs: number;
  fsUserCode?: string | null;
  freeUserId?: number | null;
} {
  const clean = (rawToken || '').trim();
  if (!clean) {
    return { valid: false, expired: true, remainingMs: 0 };
  }
  const db = getGetFreeDb();
  const tokenHash = hashToken(clean);
  const row = db
    .prepare(
      `SELECT id, free_user_id, fs_user_code, expires_at_ms, revoked_at_ms
       FROM get_free_sample_sessions
       WHERE session_token_hash = ? AND scope = 'SAMPLE_15S'`
    )
    .get(tokenHash) as
    | {
        id: number;
        free_user_id: number | null;
        fs_user_code: string | null;
        expires_at_ms: number;
        revoked_at_ms: number | null;
      }
    | undefined;

  if (!row) {
    return { valid: false, expired: true, remainingMs: 0 };
  }
  const nowMs = Date.now();
  if (row.revoked_at_ms !== null || row.expires_at_ms <= nowMs) {
    return {
      valid: false,
      expired: true,
      sessionId: row.id,
      expiresAtMs: row.expires_at_ms,
      remainingMs: 0,
    };
  }

  return {
    valid: true,
    expired: false,
    sessionId: row.id,
    expiresAtMs: row.expires_at_ms,
    remainingMs: Math.max(0, row.expires_at_ms - nowMs),
    fsUserCode: row.fs_user_code,
    freeUserId: row.free_user_id,
  };
}

export function validateFreeSampleSessionById(sessionId: number): boolean {
  if (!Number.isInteger(sessionId) || sessionId <= 0) return false;
  const db = getGetFreeDb();
  const nowMs = Date.now();
  const row = db
    .prepare(
      `SELECT id FROM get_free_sample_sessions
       WHERE id = ? AND scope = 'SAMPLE_15S' AND revoked_at_ms IS NULL AND expires_at_ms > ?`
    )
    .get(sessionId, nowMs);
  return Boolean(row);
}

export function validatePointsStoreSampleSessionById(sessionId: number): boolean {
  if (!Number.isInteger(sessionId) || sessionId <= 0) return false;
  const db = getGetFreeDb();
  const nowMs = Date.now();
  const row = db
    .prepare(
      `SELECT id FROM get_free_sample_sessions
       WHERE id = ? AND scope = 'POINTS_STORE' AND revoked_at_ms IS NULL AND expires_at_ms > ?`
    )
    .get(sessionId, nowMs);
  return Boolean(row);
}

export function validatePointsStoreSampleSession(rawToken: string): {
  valid: boolean;
  expired: boolean;
  sessionId?: number;
  expiresAtMs?: number;
  remainingMs: number;
  fsUserCode?: string | null;
  freeUserId?: number | null;
  productId?: number | null;
} {
  const clean = (rawToken || '').trim();
  if (!clean) {
    return { valid: false, expired: true, remainingMs: 0 };
  }
  const db = getGetFreeDb();
  const tokenHash = hashToken(clean);
  const row = db
    .prepare(
      `SELECT id, free_user_id, fs_user_code, product_id, expires_at_ms, revoked_at_ms
       FROM get_free_sample_sessions
       WHERE session_token_hash = ? AND scope = 'POINTS_STORE'`
    )
    .get(tokenHash) as
    | {
        id: number;
        free_user_id: number | null;
        fs_user_code: string | null;
        product_id: number | null;
        expires_at_ms: number;
        revoked_at_ms: number | null;
      }
    | undefined;

  if (!row) {
    return { valid: false, expired: true, remainingMs: 0 };
  }
  const nowMs = Date.now();
  if (row.revoked_at_ms !== null || row.expires_at_ms <= nowMs) {
    return {
      valid: false,
      expired: true,
      sessionId: row.id,
      expiresAtMs: row.expires_at_ms,
      remainingMs: 0,
      productId: row.product_id,
    };
  }

  return {
    valid: true,
    expired: false,
    sessionId: row.id,
    expiresAtMs: row.expires_at_ms,
    remainingMs: Math.max(0, row.expires_at_ms - nowMs),
    fsUserCode: row.fs_user_code,
    freeUserId: row.free_user_id,
    productId: row.product_id,
  };
}

export function revokeFreeSampleSession(rawToken: string): boolean {
  const clean = (rawToken || '').trim();
  if (!clean) return false;
  const db = getGetFreeDb();
  const tokenHash = hashToken(clean);
  const info = db
    .prepare(
      `UPDATE get_free_sample_sessions
       SET revoked_at_ms = ?
       WHERE session_token_hash = ? AND revoked_at_ms IS NULL`
    )
    .run(Date.now(), tokenHash);
  return info.changes > 0;
}

export function getFreeStoreDashboardCounters(): FreeStoreDashboardCounters {
  const db = getGetFreeDb();
  ensureGetFreeRewardsTables(db);

  const count = (sql: string, ...params: unknown[]): number => {
    const row = db.prepare(sql).get(...params) as { val?: number } | undefined;
    return Number(row?.val || 0);
  };

  const totalUsers = count('SELECT COUNT(*) AS val FROM free_store_users');
  const newRegistrations24h = count(
    "SELECT COUNT(*) AS val FROM free_store_users WHERE datetime(created_at) >= datetime('now', '-24 hours')"
  );
  const newRegistrations7d = count(
    "SELECT COUNT(*) AS val FROM free_store_users WHERE datetime(created_at) >= datetime('now', '-7 days')"
  );
  const activeUsers = count("SELECT COUNT(*) AS val FROM free_store_users WHERE status = 'active'");

  const totalPoints = count('SELECT COALESCE(SUM(points_balance), 0) AS val FROM free_store_users');
  const referralRegistrations = count('SELECT COUNT(*) AS val FROM free_store_referrals');
  const approvedRewards = count(
    "SELECT COUNT(*) AS val FROM free_store_referrals WHERE status = 'CREDITED'"
  );
  const pendingRewards = count(
    "SELECT COUNT(*) AS val FROM free_store_referrals WHERE status = 'PENDING'"
  );
  const rejectedRewards = count(
    "SELECT COUNT(*) AS val FROM free_store_referrals WHERE status IN ('REJECTED', 'BLOCKED_ABUSE')"
  );
  const manualPointsAdded = count(
    "SELECT COALESCE(SUM(points_delta), 0) AS val FROM free_store_points_transactions WHERE tx_type = 'ADMIN_ADJUSTMENT' AND points_delta > 0 AND status = 'COMPLETED'"
  );

  const totalProducts = count('SELECT COUNT(*) AS val FROM get_free_points_products');
  const videoRequests = count('SELECT COUNT(*) AS val FROM get_free_video_download_logs');
  const videoSuccesses = count(
    "SELECT COUNT(*) AS val FROM get_free_video_download_logs WHERE status = 'SUCCESS'"
  );
  const pointsOrderRequests = count('SELECT COUNT(*) AS val FROM free_store_points_purchases');
  const pointsOrderSuccesses = count(
    "SELECT COUNT(*) AS val FROM free_store_points_purchases WHERE status = 'COMPLETED'"
  );

  const suspiciousRegistrations = count(
    "SELECT COUNT(DISTINCT free_user_id) AS val FROM free_store_user_devices WHERE risk_level IN ('MEDIUM', 'HIGH') AND legitimate_override = 0"
  );
  const duplicateDeviceWarnings = count(
    'SELECT COUNT(*) AS val FROM free_store_user_devices WHERE is_flagged_multi_account = 1 AND legitimate_override = 0'
  );
  const pendingFraudReviews = pendingRewards;
  const activeSampleSessions = count(
    'SELECT COUNT(*) AS val FROM get_free_sample_sessions WHERE revoked_at_ms IS NULL AND expires_at_ms > ?',
    Date.now()
  );

  return {
    users: {
      totalUsers,
      newRegistrations24h,
      newRegistrations7d,
      activeUsers,
    },
    pointsAndReferrals: {
      totalPoints,
      referralRegistrations,
      approvedRewards,
      pendingRewards,
      rejectedRewards,
      manualPointsAdded,
    },
    productsAndDownloads: {
      totalProducts,
      pointsPurchasesCount: pointsOrderSuccesses,
      downloadRequests: videoRequests + pointsOrderRequests,
      successfulDownloads: videoSuccesses + pointsOrderSuccesses,
    },
    security: {
      suspiciousRegistrations,
      duplicateDeviceWarnings,
      pendingFraudReviews,
      activeSampleSessions,
    },
  };
}

function hydrateVideoCodeRow(db: Database.Database, row: GetFreeVideoCodeRow): GetFreeVideoCodeRow {
  const videoRec = row.video_id ? getVideoRecordById(db, row.video_id) : undefined;
  return {
    ...row,
    video_id: row.video_id ?? null,
    delivery_mode: (row.delivery_mode || 'link') as DeliveryMode,
    preferred_delivery: (row.preferred_delivery || 'video') as PreferredDelivery,
    video: toVideoAdminMeta(videoRec),
  };
}

export function listGetFreeVideoCodes(): GetFreeVideoCodeRow[] {
  const db = getGetFreeDb();
  const rows = db
    .prepare(
      `SELECT id, code, video_url, video_id, delivery_mode, preferred_delivery, is_active, created_at, updated_at
       FROM get_free_video_codes
       ORDER BY id DESC`
    )
    .all() as GetFreeVideoCodeRow[];
  return rows.map((r) => hydrateVideoCodeRow(db, r));
}

export function findGetFreeVideoCodeByCode(code: string): GetFreeVideoCodeRow | undefined {
  const db = getGetFreeDb();
  const row = db
    .prepare(
      `SELECT id, code, video_url, video_id, delivery_mode, preferred_delivery, is_active, created_at, updated_at
       FROM get_free_video_codes
       WHERE LOWER(code) = LOWER(?)`
    )
    .get(code) as GetFreeVideoCodeRow | undefined;
  return row ? hydrateVideoCodeRow(db, row) : undefined;
}

export function findGetFreeVideoCodeById(id: number): GetFreeVideoCodeRow | undefined {
  const db = getGetFreeDb();
  const row = db
    .prepare(
      `SELECT id, code, video_url, video_id, delivery_mode, preferred_delivery, is_active, created_at, updated_at
       FROM get_free_video_codes
       WHERE id = ?`
    )
    .get(id) as GetFreeVideoCodeRow | undefined;
  return row ? hydrateVideoCodeRow(db, row) : undefined;
}

export function createGetFreeVideoCode(input: {
  code: string;
  video_url: string;
  video_id?: number | null;
  delivery_mode?: DeliveryMode;
  preferred_delivery?: PreferredDelivery;
  playback_enabled?: number;
  download_enabled?: number;
  is_active: number;
}): GetFreeVideoCodeRow {
  const db = getGetFreeDb();
  const deliveryMode: DeliveryMode = input.delivery_mode || 'link';
  const preferredDelivery: PreferredDelivery = input.preferred_delivery || 'video';
  const videoId = deliveryMode === 'link' ? null : input.video_id ?? null;

  const info = db
    .prepare(
      `INSERT INTO get_free_video_codes (code, video_url, video_id, delivery_mode, preferred_delivery, is_active)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.code,
      input.video_url,
      videoId,
      deliveryMode,
      preferredDelivery,
      input.is_active ? 1 : 0
    );

  const newId = Number(info.lastInsertRowid);
  if (videoId) {
    bindVideoRecordToEntity(db, {
      videoId,
      expectedStoreCategory: 'free-store',
      entityType: 'free_video_code',
      entityId: newId,
      playbackEnabled: input.playback_enabled ?? 1,
      downloadEnabled: input.download_enabled ?? 1,
      preferredDelivery,
      deliveryMode,
    });
  }

  return findGetFreeVideoCodeById(newId)!;
}

export function updateGetFreeVideoCode(
  id: number,
  input: {
    code: string;
    video_url: string;
    video_id?: number | null;
    delivery_mode?: DeliveryMode;
    preferred_delivery?: PreferredDelivery;
    playback_enabled?: number;
    download_enabled?: number;
    is_active: number;
  }
): GetFreeVideoCodeRow | undefined {
  const db = getGetFreeDb();
  const existing = findGetFreeVideoCodeById(id);
  if (!existing) return undefined;

  const deliveryMode: DeliveryMode = input.delivery_mode || existing.delivery_mode || 'link';
  const preferredDelivery: PreferredDelivery =
    input.preferred_delivery || existing.preferred_delivery || 'video';
  const nextVideoId =
    deliveryMode === 'link'
      ? null
      : input.video_id !== undefined
      ? input.video_id
      : existing.video_id;

  db.prepare(
    `UPDATE get_free_video_codes
     SET code = ?,
         video_url = ?,
         video_id = ?,
         delivery_mode = ?,
         preferred_delivery = ?,
         is_active = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`
  ).run(
    input.code,
    input.video_url,
    nextVideoId,
    deliveryMode,
    preferredDelivery,
    input.is_active ? 1 : 0,
    id
  );

  if (nextVideoId) {
    bindVideoRecordToEntity(db, {
      videoId: nextVideoId,
      expectedStoreCategory: 'free-store',
      entityType: 'free_video_code',
      entityId: id,
      playbackEnabled: input.playback_enabled ?? existing.video?.playback_enabled ?? 1,
      downloadEnabled: input.download_enabled ?? existing.video?.download_enabled ?? 1,
      preferredDelivery,
      deliveryMode,
    });
  }

  return findGetFreeVideoCodeById(id);
}

export function toggleGetFreeVideoCode(id: number): GetFreeVideoCodeRow | undefined {
  const db = getGetFreeDb();
  const existing = findGetFreeVideoCodeById(id);
  if (!existing) return undefined;

  const nextActive = existing.is_active === 1 ? 0 : 1;
  db.prepare(
    `UPDATE get_free_video_codes
     SET is_active = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`
  ).run(nextActive, id);

  return findGetFreeVideoCodeById(id);
}

export function deleteGetFreeVideoCode(id: number): boolean {
  const db = getGetFreeDb();
  const existing = findGetFreeVideoCodeById(id);
  if (!existing) return false;
  const info = db.prepare(`DELETE FROM get_free_video_codes WHERE id = ?`).run(id);
  return info.changes > 0;
}

export function listCloudStorageButtons(includeDisabled = false): CloudStorageButtonRow[] {
  const db = getGetFreeDb();
  const rows = db
    .prepare(
      `SELECT slot, label, url, is_enabled, updated_at
       FROM get_free_cloud_buttons
       ${includeDisabled ? '' : 'WHERE is_enabled = 1'}
       ORDER BY slot ASC`
    )
    .all() as CloudStorageButtonRow[];

  if (includeDisabled) {
    return rows;
  }

  return rows.filter((row) => {
    const safe = validateSafeUrl(row.url, false);
    return Boolean(safe);
  });
}

export function updateCloudStorageButtons(
  buttons: Array<{ slot: number; label: string; url: string; is_enabled: number }>
): CloudStorageButtonRow[] {
  const db = getGetFreeDb();
  const upsert = db.prepare(
    `INSERT INTO get_free_cloud_buttons (slot, label, url, is_enabled, updated_at)
     VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(slot) DO UPDATE SET
       label = excluded.label,
       url = excluded.url,
       is_enabled = excluded.is_enabled,
       updated_at = CURRENT_TIMESTAMP`
  );
  const tx = db.transaction(() => {
    for (const btn of buttons) {
      upsert.run(btn.slot, btn.label, btn.url, btn.is_enabled ? 1 : 0);
    }
  });
  tx();
  return listCloudStorageButtons(true);
}

