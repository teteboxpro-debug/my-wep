import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import type Database from 'better-sqlite3';
import {
  decodeChannelMessageRef,
  extractDeliveryReferenceFromInput,
  normalizeBotUsername,
  parseTelegramChannelLink,
} from '../bot/channelLinkParser.ts';
import { getDb } from './db.ts';
import {
  decryptSecret,
  encryptSecret,
  maskSecretHint,
  timingSafeEqualStr,
  validateSafeUrl,
} from './security.ts';

// Pre-computed bcrypt hash (cost 12) for the initial Delivery Bot administrator registration code.
// Can be overridden securely via server-side process.env.DELIVERY_BOT_ADMIN_REG_CODE.
// Never exposed publicly or logged.
const INITIAL_ADMIN_REG_CODE_HASH =
  '$2b$12$gnOGMzOQJRo/YDEiDduuMOKQII39Qe7MG.PfiA6KuTfqAf8vwxt8u';

export interface DeliveryBotSettingsPublic {
  botUsername: string;
  botId: string;
  hasToken: boolean;
  tokenHint: string;
  connectionStatus: 'NOT_CONFIGURED' | 'CONNECTED' | 'ERROR';
  lastVerifiedAt: string | null;
  lastError: string | null;
  adminRegistered: boolean;
  adminRegisteredAt: string | null;
  updatedAt: string | null;
}

export interface DeliveryBotConfigInternal {
  botUsername: string;
  botId: number | null;
  botToken: string;
  registeredAdminTelegramId: string;
  registeredAdminUsername: string;
  connectionStatus: string;
  updatedAt: string;
}

export interface DeliveryReferenceRow {
  id: number;
  ref_code: string;
  channel_id: string;
  message_id: number;
  file_type: string;
  file_meta: string | null;
  file_id: number | null;
  file_name?: string | null;
  status: 'ACTIVE' | 'REVOKED';
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface DeliveryLogRow {
  id: number;
  ref_code: string | null;
  telegram_user_id: string | null;
  telegram_username: string | null;
  action: string;
  status: string;
  details: string | null;
  created_at: string;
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
 * Safe, additive database setup for:
 * - Central Delivery Bot Settings (delivery_bot_settings)
 * - Permanent Bot-Independent Product Delivery References (delivery_references)
 * - Delivery Bot Audit Logs (delivery_logs)
 * Preserves all existing columns and records across upgrades.
 */
export function ensureDeliveryTables(db: Database.Database): void {
  if (initializedDbs.has(db)) return;

  db.exec(`
    CREATE TABLE IF NOT EXISTS delivery_bot_settings (
      id INTEGER PRIMARY KEY CHECK(id = 1),
      bot_username TEXT NOT NULL DEFAULT '',
      bot_token_enc TEXT,
      bot_token_hint TEXT NOT NULL DEFAULT '',
      admin_telegram_ids TEXT NOT NULL DEFAULT '',
      default_channel_id TEXT NOT NULL DEFAULT '',
      connection_status TEXT NOT NULL DEFAULT 'NOT_CONFIGURED'
        CHECK(connection_status IN ('NOT_CONFIGURED', 'CONNECTED', 'ERROR')),
      last_verified_at TEXT,
      last_error TEXT,
      previous_config_enc TEXT,
      previous_bot_username TEXT,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    INSERT OR IGNORE INTO delivery_bot_settings (id) VALUES (1);

    CREATE TABLE IF NOT EXISTS delivery_references (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ref_code TEXT NOT NULL UNIQUE,
      channel_id TEXT NOT NULL,
      message_id INTEGER NOT NULL,
      file_type TEXT NOT NULL DEFAULT 'message',
      file_meta TEXT,
      file_id INTEGER REFERENCES files(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE', 'REVOKED')),
      created_by TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_delivery_refs_code ON delivery_references(ref_code);
    CREATE INDEX IF NOT EXISTS idx_delivery_refs_channel_msg ON delivery_references(channel_id, message_id);
    CREATE INDEX IF NOT EXISTS idx_delivery_refs_file_id ON delivery_references(file_id);

    CREATE TABLE IF NOT EXISTS delivery_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ref_code TEXT,
      telegram_user_id TEXT,
      telegram_username TEXT,
      action TEXT NOT NULL,
      status TEXT NOT NULL,
      details TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_delivery_logs_created ON delivery_logs(created_at DESC);
  `);

  // Safe additive columns for permanent Telegram User ID admin registration & bot ID tracking
  ensureColumn(db, 'delivery_bot_settings', 'bot_id', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(
    db,
    'delivery_bot_settings',
    'registered_admin_telegram_id',
    "TEXT NOT NULL DEFAULT ''"
  );
  ensureColumn(
    db,
    'delivery_bot_settings',
    'registered_admin_username',
    "TEXT NOT NULL DEFAULT ''"
  );
  ensureColumn(db, 'delivery_bot_settings', 'admin_registered_at', 'TEXT');

  initializedDbs.add(db);
}

export function getDeliveryDb(): Database.Database {
  const db = getDb();
  ensureDeliveryTables(db);
  return db;
}

// ============================================================
// SECURE TELEGRAM ADMINISTRATOR REGISTRATION
// ============================================================

/**
 * Verifies the /admin registration code securely on the server.
 * Supports process.env.DELIVERY_BOT_ADMIN_REG_CODE override; otherwise validates against
 * the pre-computed bcrypt hash. Never leaks the code in errors or logs.
 */
export function verifyAdminRegistrationCode(candidate: string): boolean {
  const clean = (candidate || '').trim();
  if (!clean || clean.length > 128) return false;

  const envCode = (process.env.DELIVERY_BOT_ADMIN_REG_CODE || '').trim();
  if (envCode) {
    return timingSafeEqualStr(clean, envCode);
  }

  return bcrypt.compareSync(clean, INITIAL_ADMIN_REG_CODE_HASH);
}

export function getRegisteredBotAdmin(): {
  telegramId: string;
  username: string;
  registeredAt: string | null;
} | null {
  const db = getDeliveryDb();
  const row = db
    .prepare(
      `SELECT registered_admin_telegram_id, registered_admin_username, admin_registered_at
       FROM delivery_bot_settings
       WHERE id = 1`
    )
    .get() as
    | {
        registered_admin_telegram_id: string;
        registered_admin_username: string;
        admin_registered_at: string | null;
      }
    | undefined;

  const tid = (row?.registered_admin_telegram_id || '').trim();
  if (!tid) return null;

  return {
    telegramId: tid,
    username: (row?.registered_admin_username || '').trim(),
    registeredAt: row?.admin_registered_at || null,
  };
}

/**
 * Permanently registers the authorized Telegram administrator by numeric Telegram User ID.
 * Atomically locks registration once claimed so other users cannot hijack admin access
 * even if they know the command format. Preserved across bot restarts and token replacements.
 */
export function registerBotAdminTelegramId(
  telegramUserId: number | string,
  telegramUsername?: string | null
):
  | { ok: true; alreadyRegistered: boolean; telegramId: string }
  | { ok: false; error: string } {
  const cleanId = String(telegramUserId || '').trim();
  if (!/^\d{3,20}$/.test(cleanId)) {
    return { ok: false, error: 'Invalid Telegram User ID.' };
  }
  const cleanUsername = (telegramUsername || '').trim().replace(/^@+/, '').slice(0, 64);

  const db = getDeliveryDb();
  const tx = db.transaction(() => {
    const row = db
      .prepare(
        `SELECT registered_admin_telegram_id
         FROM delivery_bot_settings
         WHERE id = 1`
      )
      .get() as { registered_admin_telegram_id: string } | undefined;

    const existingId = (row?.registered_admin_telegram_id || '').trim();
    if (existingId) {
      if (existingId === cleanId) {
        if (cleanUsername) {
          db.prepare(
            `UPDATE delivery_bot_settings
             SET registered_admin_username = ?, updated_at = CURRENT_TIMESTAMP
             WHERE id = 1`
          ).run(cleanUsername);
        }
        return { ok: true as const, alreadyRegistered: true, telegramId: cleanId };
      }
      return {
        ok: false as const,
        error: 'Access denied. An administrator is already registered for this Delivery Bot.',
      };
    }

    db.prepare(
      `UPDATE delivery_bot_settings
       SET registered_admin_telegram_id = ?,
           registered_admin_username = ?,
           admin_registered_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = 1`
    ).run(cleanId, cleanUsername);

    return { ok: true as const, alreadyRegistered: false, telegramId: cleanId };
  });

  return tx.immediate();
}

// ============================================================
// DELIVERY BOT SETTINGS (ENCRYPTED TOKEN, PRESERVING ADMIN & REFS)
// ============================================================

export function getDeliveryBotSettingsPublic(): DeliveryBotSettingsPublic {
  const db = getDeliveryDb();
  const row = db
    .prepare(
      `SELECT bot_username, bot_id, bot_token_enc, bot_token_hint,
              connection_status, last_verified_at, last_error,
              registered_admin_telegram_id, admin_registered_at, updated_at
       FROM delivery_bot_settings
       WHERE id = 1`
    )
    .get() as
    | {
        bot_username: string;
        bot_id: string;
        bot_token_enc: string | null;
        bot_token_hint: string;
        connection_status: 'NOT_CONFIGURED' | 'CONNECTED' | 'ERROR';
        last_verified_at: string | null;
        last_error: string | null;
        registered_admin_telegram_id: string;
        admin_registered_at: string | null;
        updated_at: string | null;
      }
    | undefined;

  if (!row) {
    return {
      botUsername: '',
      botId: '',
      hasToken: false,
      tokenHint: '',
      connectionStatus: 'NOT_CONFIGURED',
      lastVerifiedAt: null,
      lastError: null,
      adminRegistered: false,
      adminRegisteredAt: null,
      updatedAt: null,
    };
  }

  return {
    botUsername: row.bot_username || '',
    botId: row.bot_id || '',
    hasToken: Boolean(row.bot_token_enc),
    tokenHint: row.bot_token_hint || '',
    connectionStatus: row.connection_status || 'NOT_CONFIGURED',
    lastVerifiedAt: row.last_verified_at || null,
    lastError: row.last_error || null,
    adminRegistered: Boolean((row.registered_admin_telegram_id || '').trim()),
    adminRegisteredAt: row.admin_registered_at || null,
    updatedAt: row.updated_at || null,
  };
}

/**
 * Backend/Bot-only accessor that decrypts the active bot token.
 * NEVER return this object to any HTTP response!
 */
export function getDeliveryBotConfigInternal(): DeliveryBotConfigInternal | null {
  const db = getDeliveryDb();
  const row = db
    .prepare(
      `SELECT bot_username, bot_id, bot_token_enc,
              registered_admin_telegram_id, registered_admin_username,
              connection_status, updated_at
       FROM delivery_bot_settings
       WHERE id = 1`
    )
    .get() as
    | {
        bot_username: string;
        bot_id: string;
        bot_token_enc: string | null;
        registered_admin_telegram_id: string;
        registered_admin_username: string;
        connection_status: string;
        updated_at: string;
      }
    | undefined;

  const decryptedToken =
    decryptSecret(row?.bot_token_enc) || (process.env.DELIVERY_BOT_TOKEN || '').trim();
  const botUsername = normalizeBotUsername(
    row?.bot_username || process.env.DELIVERY_BOT_USERNAME || ''
  );
  const parsedBotId = Number(row?.bot_id);

  if (!decryptedToken) {
    return null;
  }

  return {
    botUsername,
    botId: Number.isInteger(parsedBotId) && parsedBotId > 0 ? parsedBotId : null,
    botToken: decryptedToken,
    registeredAdminTelegramId: (row?.registered_admin_telegram_id || '').trim(),
    registeredAdminUsername: (row?.registered_admin_username || '').trim(),
    connectionStatus: row?.connection_status || 'NOT_CONFIGURED',
    updatedAt: row?.updated_at || '',
  };
}

export function getActiveDeliveryBotUsername(): string {
  const db = getDeliveryDb();
  const row = db
    .prepare('SELECT bot_username FROM delivery_bot_settings WHERE id = 1')
    .get() as { bot_username: string } | undefined;
  return normalizeBotUsername(row?.bot_username || process.env.DELIVERY_BOT_USERNAME || '');
}

/**
 * Saves or replaces the verified Delivery Bot Token and auto-detected bot username/ID.
 * Strictly preserves:
 *  - Registered Telegram Administrator (registered_admin_telegram_id)
 *  - All delivery_references & product short links
 *  - All products, users, balances, and orders
 *  - Encrypted snapshot backup of previous bot token
 */
export function saveDeliveryBotToken(input: {
  botToken: string;
  botUsername: string;
  botId?: number | string | null;
}): DeliveryBotSettingsPublic {
  const db = getDeliveryDb();
  const cleanToken = (input.botToken || '').trim();
  const cleanUsername = normalizeBotUsername(input.botUsername);
  const cleanBotId = input.botId ? String(input.botId).trim() : '';

  const tx = db.transaction(() => {
    const current = db
      .prepare(
        `SELECT bot_username, bot_token_enc, bot_token_hint,
                previous_config_enc, previous_bot_username
         FROM delivery_bot_settings
         WHERE id = 1`
      )
      .get() as
      | {
          bot_username: string;
          bot_token_enc: string | null;
          bot_token_hint: string;
          previous_config_enc: string | null;
          previous_bot_username: string | null;
        }
      | undefined;

    const effectiveTokenEnc = encryptSecret(cleanToken);
    const effectiveTokenHint = maskSecretHint(cleanToken);

    let nextPrevEnc = current?.previous_config_enc || null;
    let nextPrevUsername = current?.previous_bot_username || null;
    if (current?.bot_token_enc) {
      nextPrevEnc = encryptSecret(
        JSON.stringify({
          bot_username: current.bot_username,
          bot_token_enc: current.bot_token_enc,
          bot_token_hint: current.bot_token_hint,
          backed_up_at: new Date().toISOString(),
        })
      );
      nextPrevUsername = current.bot_username || null;
    }

    db.prepare(
      `UPDATE delivery_bot_settings
       SET bot_username = ?,
           bot_id = ?,
           bot_token_enc = ?,
           bot_token_hint = ?,
           connection_status = 'CONNECTED',
           last_verified_at = CURRENT_TIMESTAMP,
           last_error = NULL,
           previous_config_enc = ?,
           previous_bot_username = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = 1`
    ).run(
      cleanUsername,
      cleanBotId,
      effectiveTokenEnc,
      effectiveTokenHint,
      nextPrevEnc,
      nextPrevUsername
    );
  });

  tx.immediate();
  return getDeliveryBotSettingsPublic();
}

export function updateDeliveryBotStatus(
  status: 'NOT_CONFIGURED' | 'CONNECTED' | 'ERROR',
  errorMessage: string | null,
  botIdentity?: { username?: string; botId?: number | string }
): void {
  const db = getDeliveryDb();
  const cleanUsername = botIdentity?.username ? normalizeBotUsername(botIdentity.username) : null;
  const cleanBotId = botIdentity?.botId ? String(botIdentity.botId).trim() : null;

  db.prepare(
    `UPDATE delivery_bot_settings
     SET connection_status = ?,
         bot_username = COALESCE(?, bot_username),
         bot_id = COALESCE(?, bot_id),
         last_verified_at = CASE WHEN ? = 'CONNECTED' THEN CURRENT_TIMESTAMP ELSE last_verified_at END,
         last_error = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = 1`
  ).run(status, cleanUsername, cleanBotId, status, errorMessage);
}

// ============================================================
// PERMANENT BOT-INDEPENDENT DELIVERY REFERENCES
// ============================================================

function generateOpaqueShortRefCode(): string {
  // 10-character unambiguous alphanumeric short code (opaque — never leaks storage chat IDs)
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(10);
  let out = '';
  for (let i = 0; i < 10; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

export function registerDeliveryReference(input: {
  channelId: string;
  messageId: number;
  refCode?: string;
  fileType?: string;
  fileMeta?: Record<string, unknown> | string | null;
  fileId?: number | null;
  createdBy?: string | null;
}): DeliveryReferenceRow {
  const db = getDeliveryDb();
  const cleanChannelId = input.channelId.trim();
  const cleanMsgId = Math.trunc(input.messageId);
  const metaStr =
    typeof input.fileMeta === 'string'
      ? input.fileMeta
      : input.fileMeta
      ? JSON.stringify(input.fileMeta)
      : null;

  // Reuse existing permanent reference for the exact same (channel_id, message_id)
  if (!input.refCode) {
    const existingByMsg = db
      .prepare(
        `SELECT * FROM delivery_references
         WHERE channel_id = ? AND message_id = ?`
      )
      .get(cleanChannelId, cleanMsgId) as DeliveryReferenceRow | undefined;

    if (existingByMsg) {
      db.prepare(
        `UPDATE delivery_references
         SET file_type = COALESCE(?, file_type),
             file_meta = COALESCE(?, file_meta),
             file_id = COALESCE(?, file_id),
             status = 'ACTIVE',
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`
      ).run(
        input.fileType || null,
        metaStr,
        input.fileId ?? null,
        existingByMsg.id
      );
      return db
        .prepare('SELECT * FROM delivery_references WHERE id = ?')
        .get(existingByMsg.id) as DeliveryReferenceRow;
    }
  }

  let refCode = (input.refCode || '').trim();
  if (!refCode) {
    // Generate a unique, permanent, short opaque delivery code
    refCode = generateOpaqueShortRefCode();
    while (db.prepare('SELECT id FROM delivery_references WHERE ref_code = ?').get(refCode)) {
      refCode = generateOpaqueShortRefCode();
    }
  }

  db.prepare(
    `INSERT INTO delivery_references (
      ref_code, channel_id, message_id, file_type, file_meta, file_id, status, created_by
    ) VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?)
    ON CONFLICT(ref_code) DO UPDATE SET
      channel_id = excluded.channel_id,
      message_id = excluded.message_id,
      file_type = excluded.file_type,
      file_meta = COALESCE(excluded.file_meta, delivery_references.file_meta),
      file_id = COALESCE(excluded.file_id, delivery_references.file_id),
      updated_at = CURRENT_TIMESTAMP`
  ).run(
    refCode,
    cleanChannelId,
    cleanMsgId,
    input.fileType || 'message',
    metaStr,
    input.fileId ?? null,
    input.createdBy ?? null
  );

  return db
    .prepare('SELECT * FROM delivery_references WHERE ref_code = ?')
    .get(refCode) as DeliveryReferenceRow;
}

/**
 * Automatically associates a product's existing `download_link` field with `delivery_references`
 * whenever an admin saves a Format 1 short reference or Format 2 Telegram bot delivery URL.
 */
export function syncProductDeliveryReference(fileId: number, rawDownloadLink: string): void {
  const db = getDeliveryDb();
  const extracted = extractDeliveryReferenceFromInput(rawDownloadLink);
  if (!extracted) return;

  const existing = db
    .prepare('SELECT id FROM delivery_references WHERE ref_code = ?')
    .get(extracted.refCode) as { id: number } | undefined;

  if (existing) {
    db.prepare(
      `UPDATE delivery_references
       SET file_id = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(fileId, existing.id);
    return;
  }

  if (extracted.decoded) {
    registerDeliveryReference({
      refCode: extracted.refCode,
      channelId: extracted.decoded.channelId,
      messageId: extracted.decoded.messageId,
      fileId,
      fileType: 'message',
      createdBy: 'product_sync',
    });
  }
}

export function findDeliveryReferenceByCode(refCode: string): DeliveryReferenceRow | null {
  const db = getDeliveryDb();
  const clean = (refCode || '').trim();
  if (!clean) return null;

  const row = db
    .prepare('SELECT * FROM delivery_references WHERE ref_code = ?')
    .get(clean) as DeliveryReferenceRow | undefined;

  if (row) return row;

  // Backward compatibility: if ref_code decodes cleanly to legacy "<channelId>:<messageId>"
  // and matches an existing product download_link, resolve and persist safely
  const decoded = decodeChannelMessageRef(clean);
  if (decoded) {
    const matchedProduct = db
      .prepare(
        `SELECT id FROM files
         WHERE download_link = ?
            OR download_link LIKE ?
            OR download_link LIKE ?`
      )
      .get(clean, `%/${clean}`, `%start=${clean}`) as { id: number } | undefined;

    if (matchedProduct) {
      return registerDeliveryReference({
        refCode: clean,
        channelId: decoded.channelId,
        messageId: decoded.messageId,
        fileId: matchedProduct.id,
        createdBy: 'auto_resolved',
      });
    }
  }

  return null;
}

export function listDeliveryReferences(limit = 100): DeliveryReferenceRow[] {
  const db = getDeliveryDb();
  return db
    .prepare(
      `SELECT r.*, f.name AS file_name
       FROM delivery_references r
       LEFT JOIN files f ON f.id = r.file_id
       ORDER BY r.id DESC
       LIMIT ?`
    )
    .all(Math.min(500, Math.max(1, limit))) as DeliveryReferenceRow[];
}

export function listDistinctStorageChats(limit = 20): string[] {
  const db = getDeliveryDb();
  const rows = db
    .prepare(
      `SELECT DISTINCT channel_id
       FROM delivery_references
       WHERE status = 'ACTIVE' AND channel_id IS NOT NULL AND channel_id != ''
       LIMIT ?`
    )
    .all(Math.min(50, Math.max(1, limit))) as { channel_id: string }[];
  return rows.map((r) => r.channel_id);
}

export function setDeliveryReferenceStatus(
  id: number,
  status: 'ACTIVE' | 'REVOKED'
): DeliveryReferenceRow | null {
  const db = getDeliveryDb();
  const res = db
    .prepare(
      `UPDATE delivery_references
       SET status = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    )
    .run(status, id);
  if (res.changes === 0) return null;
  return db
    .prepare(
      `SELECT r.*, f.name AS file_name
       FROM delivery_references r
       LEFT JOIN files f ON f.id = r.file_id
       WHERE r.id = ?`
    )
    .get(id) as DeliveryReferenceRow;
}

export function setDeliveryReferenceStatusByCode(
  refCode: string,
  status: 'ACTIVE' | 'REVOKED'
): DeliveryReferenceRow | null {
  const db = getDeliveryDb();
  const res = db
    .prepare(
      `UPDATE delivery_references
       SET status = ?, updated_at = CURRENT_TIMESTAMP
       WHERE ref_code = ?`
    )
    .run(status, refCode.trim());
  if (res.changes === 0) return null;
  return db
    .prepare('SELECT * FROM delivery_references WHERE ref_code = ?')
    .get(refCode.trim()) as DeliveryReferenceRow;
}

export function logDeliveryEvent(input: {
  refCode?: string | null;
  telegramUserId?: string | number | null;
  telegramUsername?: string | null;
  action: 'DELIVER' | 'ADDLINK' | 'ADMIN' | 'STATUS' | 'ERROR';
  status: 'SUCCESS' | 'DENIED' | 'NOT_FOUND' | 'REVOKED' | 'FAILED';
  details?: string | null;
}): void {
  const db = getDeliveryDb();
  db.prepare(
    `INSERT INTO delivery_logs (ref_code, telegram_user_id, telegram_username, action, status, details)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    input.refCode ?? null,
    input.telegramUserId !== undefined && input.telegramUserId !== null
      ? String(input.telegramUserId)
      : null,
    input.telegramUsername ?? null,
    input.action,
    input.status,
    input.details ? input.details.slice(0, 400) : null
  );
}

export function listDeliveryLogs(limit = 50): DeliveryLogRow[] {
  const db = getDeliveryDb();
  return db
    .prepare(
      `SELECT id, ref_code, telegram_user_id, telegram_username, action, status, details, created_at
       FROM delivery_logs
       ORDER BY id DESC
       LIMIT ?`
    )
    .all(Math.min(200, Math.max(1, limit))) as DeliveryLogRow[];
}

export function getDeliveryStats(): {
  totalReferences: number;
  activeReferences: number;
  totalDeliveries: number;
} {
  const db = getDeliveryDb();
  const totalReferences = (
    db.prepare('SELECT COUNT(*) AS c FROM delivery_references').get() as { c: number }
  ).c;
  const activeReferences = (
    db
      .prepare("SELECT COUNT(*) AS c FROM delivery_references WHERE status = 'ACTIVE'")
      .get() as { c: number }
  ).c;
  const totalDeliveries = (
    db
      .prepare(
        "SELECT COUNT(*) AS c FROM delivery_logs WHERE action = 'DELIVER' AND status = 'SUCCESS'"
      )
      .get() as { c: number }
  ).c;
  return { totalReferences, activeReferences, totalDeliveries };
}

// ============================================================
// DYNAMIC BOT-INDEPENDENT DOWNLOAD URL RESOLUTION
// ============================================================

/**
 * Resolves a product's stored `download_link` dynamically using the active Delivery Bot username.
 * Existing product short links remain completely unchanged when the bot token is replaced.
 */
export function resolveProductDownloadUrl(
  rawDownloadLink: string,
  overrideBotUsername?: string
): {
  resolvedUrl: string | null;
  isDeliveryReference: boolean;
  refCode: string | null;
  error?: string;
} {
  const trimmed = (rawDownloadLink || '').trim();
  if (!trimmed) {
    return {
      resolvedUrl: null,
      isDeliveryReference: false,
      refCode: null,
      error: 'Download link is empty.',
    };
  }

  const activeBot = normalizeBotUsername(
    overrideBotUsername !== undefined ? overrideBotUsername : getActiveDeliveryBotUsername()
  );

  const extracted = extractDeliveryReferenceFromInput(trimmed);

  // Format 1: Short reference directly stored in files.download_link
  if (extracted && extracted.sourceFormat === 'short_ref') {
    if (!activeBot) {
      return {
        resolvedUrl: null,
        isDeliveryReference: true,
        refCode: extracted.refCode,
        error:
          'Active delivery bot is not configured yet. Please configure DELIVERY BOT TOKEN in Admin Dashboard > DELIVERY BOT SETTINGS.',
      };
    }
    return {
      resolvedUrl: `https://t.me/${activeBot}?start=${encodeURIComponent(extracted.refCode)}`,
      isDeliveryReference: true,
      refCode: extracted.refCode,
    };
  }

  // Format 2: Full Telegram bot URL with delivery reference payload
  if (extracted && extracted.sourceFormat === 'telegram_bot_url') {
    const db = getDeliveryDb();
    const isKnownRef =
      Boolean(extracted.decoded) ||
      Boolean(
        db
          .prepare('SELECT id FROM delivery_references WHERE ref_code = ?')
          .get(extracted.refCode)
      );

    if (isKnownRef && activeBot) {
      return {
        resolvedUrl: `https://t.me/${activeBot}?start=${encodeURIComponent(extracted.refCode)}`,
        isDeliveryReference: true,
        refCode: extracted.refCode,
      };
    }
  }

  // Standard external or legacy URL (preserved untouched)
  const safeUrl = validateSafeUrl(trimmed, false);
  return {
    resolvedUrl: safeUrl,
    isDeliveryReference: false,
    refCode: null,
    error: safeUrl ? undefined : 'Download link is not a valid URL or delivery reference.',
  };
}

/**
 * Helper for registering a reference from a Telegram channel/group message link.
 */
export function registerReferenceFromChannelLink(input: {
  rawLink: string;
  fileId?: number | null;
  createdBy?: string | null;
}):
  | { ok: true; reference: DeliveryReferenceRow; deliveryUrl: string | null }
  | { ok: false; error: string } {
  const parsed = parseTelegramChannelLink(input.rawLink);
  if (!parsed) {
    return {
      ok: false,
      error:
        'Invalid Telegram channel or group message link. Use format https://t.me/c/<id>/<message_id> or https://t.me/<username>/<message_id>.',
    };
  }

  const reference = registerDeliveryReference({
    channelId: parsed.channelId,
    messageId: parsed.messageId,
    fileId: input.fileId ?? null,
    fileType: 'message',
    fileMeta: { sourceLink: input.rawLink.trim() },
    createdBy: input.createdBy ?? null,
  });

  const activeBot = getActiveDeliveryBotUsername();
  const deliveryUrl = activeBot
    ? `https://t.me/${activeBot}?start=${encodeURIComponent(reference.ref_code)}`
    : null;

  return { ok: true, reference, deliveryUrl };
}
