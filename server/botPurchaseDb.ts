import crypto from 'crypto';
import type Database from 'better-sqlite3';
import { getDb } from './db.ts';
import { ensureBalanceTables } from './balanceDb.ts';
import {
  assertTxHashUnclaimedCrossChannelTx,
  collectClaimedTxHashesForMethod,
  CryptoPaymentError,
  fetchCryptoUsdRate,
  getCryptoPaymentSettingsInternal,
  normalizeCryptoNetwork,
  normalizeCryptoTxHash,
  tonAddressToRaw,
  tronAddressToHex,
  usdAmountToRawTokenUnits,
  USDT_TRC20_CONTRACT,
  USDT_TRC20_DECIMALS,
  verifyGramTonTransferOnChain,
  verifyUsdtTrc20TransferOnChain,
} from './cryptoPaymentsDb.ts';
import {
  completeReservedPackageCodeTx,
  deliverAvailablePackageCodeDirectTx,
  ensurePackageCodesTables,
  getPackageCodeSettings,
  PackageCodesError,
  releaseReservedPackageCodeTx,
  reservePackageCodeForChannelTx,
  type PackageCodeRow,
  type PackageCodeSection,
  type UsdtPackageRow,
  VIP_ACCESS_OPTION_DEFINITIONS,
} from './packageCodesDb.ts';
import { decryptSecret, encryptSecret, maskSecretHint, timingSafeEqualStr } from './security.ts';

// Pre-computed salted scrypt hash of initial activation code (never store plaintext default)
const INITIAL_BOT_ADMIN_CODE_HASH =
  'scrypt:538a1acc840ff49682fa09559ce845de:8190b1e51118d435c449d909db942526fdd13f0156a21d19be3100f6a5fe0e263dd6b9c4ec86998e1f7bcf3881c9ef9c676bf2cff5c6c8feb9923eaaa83d5314';

const BOT_ADMIN_AUTH_WINDOW_MS = 15 * 60_000;
const BOT_ADMIN_MAX_ATTEMPTS = 5;
const BOT_ADMIN_GLOBAL_MAX_ATTEMPTS = 15;
const BOT_ADMIN_LOCKOUT_MS = 30 * 60_000;

export type BotOrderCategory = 'STARS' | 'USDT' | 'GRAM' | 'VIP_ACCESS';
export type BotPaymentMethod = 'TELEGRAM_STARS' | 'USDT_TRC20' | 'GRAM_TON';
export type BotConnectionStatus = 'NOT_CONFIGURED' | 'CONNECTED' | 'ERROR';
export type BotOrderReservationStatus = 'NONE' | 'RESERVED' | 'RELEASED' | 'DELIVERED';
export type BotOrderPaymentStatus =
  | 'PENDING'
  | 'CONFIRMED'
  | 'UNDERPAID'
  | 'OVERPAID'
  | 'EXPIRED'
  | 'FAILED'
  | 'MANUAL_REVIEW';
export type BotOrderDeliveryStatus = 'PENDING' | 'DELIVERED' | 'FAILED' | 'RELEASED';

export const BOT_RESERVATION_WINDOW_MS = 15 * 60_000;

export class BotPurchaseError extends Error {
  statusCode: number;
  code: string;
  meta?: Record<string, unknown>;

  constructor(
    message: string,
    statusCode = 400,
    code = 'BOT_PURCHASE_ERROR',
    meta?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'BotPurchaseError';
    this.statusCode = statusCode;
    this.code = code;
    this.meta = meta;
  }
}

export interface BotPurchaseSettingsRow {
  id: number;
  bot_enabled: number;
  bot_token_enc: string;
  bot_token_hint: string;
  bot_username: string;
  bot_id: string;
  connection_status: BotConnectionStatus;
  webhook_enabled: number;
  webhook_url: string;
  webhook_secret_enc: string;
  webhook_secret_hint: string;
  last_connected_at: string | null;
  last_error: string;
  last_update_id: number;
  stars_packages_enabled: number;
  usdt_packages_enabled: number;
  gram_packages_enabled: number;
  vip_access_enabled: number;
  telegram_stars_payment_enabled: number;
  usdt_payment_enabled: number;
  gram_payment_enabled: number;
  support_url: string;
  primary_admin_telegram_id: string;
  primary_admin_username: string;
  primary_admin_registered_at: string | null;
  admin_activation_code_hash: string;
  admin_registration_locked: number;
  updated_at: string;
}

export interface BotPurchaseSettingsPublic {
  bot_enabled: boolean;
  has_bot_token: boolean;
  bot_token_hint: string;
  bot_username: string;
  bot_id: string;
  connection_status: BotConnectionStatus;
  webhook_enabled: boolean;
  webhook_url: string;
  has_webhook_secret: boolean;
  webhook_secret_hint: string;
  last_connected_at: string | null;
  last_error: string;
  stars_packages_enabled: boolean;
  usdt_packages_enabled: boolean;
  gram_packages_enabled: boolean;
  vip_access_enabled: boolean;
  telegram_stars_payment_enabled: boolean;
  usdt_payment_enabled: boolean;
  gram_payment_enabled: boolean;
  support_url: string;
  primary_admin_telegram_id: string;
  primary_admin_username: string;
  primary_admin_registered_at: string | null;
  admin_registration_locked: boolean;
  has_admin_activation_code: boolean;
  updated_at: string;
}

export interface BotAdminSecurityEventRow {
  id: number;
  telegram_user_id: string;
  telegram_username: string;
  event_type: string;
  details: string;
  created_at: string;
}

export interface BotPackageOrderRow {
  id: number;
  order_uid: string;
  telegram_user_id: string;
  telegram_username: string;
  telegram_chat_id: string;
  category: BotOrderCategory;
  section: 'STARS' | 'USDT' | 'VIP_ACCESS';
  package_ref_key: string;
  package_label_snapshot: string;
  payment_method: BotPaymentMethod;
  currency: 'XTR' | 'USDT' | 'GRAM';
  usd_amount: number;
  expected_stars_amount: number;
  expected_amount_display: string;
  expected_amount_raw: string;
  token_decimals: number;
  exchange_rate_usd: number;
  exchange_rate_source: string;
  receiving_wallet_address: string;
  receiving_wallet_canonical: string;
  token_contract_address: string;
  token_contract_raw: string;
  payment_memo: string;
  reserved_code_id: number | null;
  reserved_code_snapshot: string;
  reservation_status: BotOrderReservationStatus;
  payment_status: BotOrderPaymentStatus;
  delivery_status: BotOrderDeliveryStatus;
  telegram_payment_charge_id: string;
  verified_tx_hash: string;
  received_amount_display: string;
  received_amount_raw: string;
  confirmations: number;
  verification_note: string;
  expires_at: string;
  paid_at: string | null;
  verified_at: string | null;
  delivered_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface BotOrderEventRow {
  id: number;
  order_id: number;
  order_uid: string;
  event_type: string;
  actor: string;
  details: string;
  created_at: string;
}

export interface BotCatalogPackageItem {
  category: BotOrderCategory;
  section: 'STARS' | 'USDT' | 'VIP_ACCESS';
  packageRefKey: string;
  name: string;
  subtitle: string;
  usdAmount: number;
  starsAmount: number;
  availableCount: number;
}

const initializedDbs = new WeakSet<Database.Database>();

export function ensureBotPurchaseTables(db: Database.Database): void {
  if (initializedDbs.has(db)) return;

  ensurePackageCodesTables(db);
  ensureBalanceTables(db);

  db.exec(`
    CREATE TABLE IF NOT EXISTS bot_purchase_settings (
      id INTEGER PRIMARY KEY CHECK(id = 1),
      bot_enabled INTEGER NOT NULL DEFAULT 0 CHECK(bot_enabled IN (0, 1)),
      bot_token_enc TEXT NOT NULL DEFAULT '',
      bot_token_hint TEXT NOT NULL DEFAULT '',
      bot_username TEXT NOT NULL DEFAULT '',
      bot_id TEXT NOT NULL DEFAULT '',
      connection_status TEXT NOT NULL DEFAULT 'NOT_CONFIGURED'
        CHECK(connection_status IN ('NOT_CONFIGURED', 'CONNECTED', 'ERROR')),
      webhook_enabled INTEGER NOT NULL DEFAULT 0 CHECK(webhook_enabled IN (0, 1)),
      webhook_url TEXT NOT NULL DEFAULT '',
      webhook_secret_enc TEXT NOT NULL DEFAULT '',
      webhook_secret_hint TEXT NOT NULL DEFAULT '',
      last_connected_at TEXT,
      last_error TEXT NOT NULL DEFAULT '',
      last_update_id INTEGER NOT NULL DEFAULT 0,
      stars_packages_enabled INTEGER NOT NULL DEFAULT 1 CHECK(stars_packages_enabled IN (0, 1)),
      usdt_packages_enabled INTEGER NOT NULL DEFAULT 1 CHECK(usdt_packages_enabled IN (0, 1)),
      gram_packages_enabled INTEGER NOT NULL DEFAULT 1 CHECK(gram_packages_enabled IN (0, 1)),
      vip_access_enabled INTEGER NOT NULL DEFAULT 1 CHECK(vip_access_enabled IN (0, 1)),
      telegram_stars_payment_enabled INTEGER NOT NULL DEFAULT 1 CHECK(telegram_stars_payment_enabled IN (0, 1)),
      usdt_payment_enabled INTEGER NOT NULL DEFAULT 1 CHECK(usdt_payment_enabled IN (0, 1)),
      gram_payment_enabled INTEGER NOT NULL DEFAULT 1 CHECK(gram_payment_enabled IN (0, 1)),
      support_url TEXT NOT NULL DEFAULT '',
      primary_admin_telegram_id TEXT NOT NULL DEFAULT '',
      primary_admin_username TEXT NOT NULL DEFAULT '',
      primary_admin_registered_at TEXT,
      admin_activation_code_hash TEXT NOT NULL DEFAULT '',
      admin_registration_locked INTEGER NOT NULL DEFAULT 0 CHECK(admin_registration_locked IN (0, 1)),
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS bot_package_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_uid TEXT NOT NULL UNIQUE,
      telegram_user_id TEXT NOT NULL,
      telegram_username TEXT NOT NULL DEFAULT '',
      telegram_chat_id TEXT NOT NULL,
      category TEXT NOT NULL CHECK(category IN ('STARS', 'USDT', 'GRAM', 'VIP_ACCESS')),
      section TEXT NOT NULL CHECK(section IN ('STARS', 'USDT', 'VIP_ACCESS')),
      package_ref_key TEXT NOT NULL,
      package_label_snapshot TEXT NOT NULL,
      payment_method TEXT NOT NULL CHECK(payment_method IN ('TELEGRAM_STARS', 'USDT_TRC20', 'GRAM_TON')),
      currency TEXT NOT NULL CHECK(currency IN ('XTR', 'USDT', 'GRAM')),
      usd_amount REAL NOT NULL DEFAULT 0,
      expected_stars_amount INTEGER NOT NULL DEFAULT 0,
      expected_amount_display TEXT NOT NULL,
      expected_amount_raw TEXT NOT NULL,
      token_decimals INTEGER NOT NULL DEFAULT 0,
      exchange_rate_usd REAL NOT NULL DEFAULT 1,
      exchange_rate_source TEXT NOT NULL DEFAULT '',
      receiving_wallet_address TEXT NOT NULL DEFAULT '',
      receiving_wallet_canonical TEXT NOT NULL DEFAULT '',
      token_contract_address TEXT NOT NULL DEFAULT '',
      token_contract_raw TEXT NOT NULL DEFAULT '',
      payment_memo TEXT NOT NULL UNIQUE,
      reserved_code_id INTEGER REFERENCES package_codes(id) ON DELETE SET NULL,
      reserved_code_snapshot TEXT NOT NULL DEFAULT '',
      reservation_status TEXT NOT NULL DEFAULT 'NONE'
        CHECK(reservation_status IN ('NONE', 'RESERVED', 'RELEASED', 'DELIVERED')),
      payment_status TEXT NOT NULL DEFAULT 'PENDING'
        CHECK(payment_status IN ('PENDING', 'CONFIRMED', 'UNDERPAID', 'OVERPAID', 'EXPIRED', 'FAILED', 'MANUAL_REVIEW')),
      delivery_status TEXT NOT NULL DEFAULT 'PENDING'
        CHECK(delivery_status IN ('PENDING', 'DELIVERED', 'FAILED', 'RELEASED')),
      telegram_payment_charge_id TEXT NOT NULL DEFAULT '',
      verified_tx_hash TEXT NOT NULL DEFAULT '',
      received_amount_display TEXT NOT NULL DEFAULT '',
      received_amount_raw TEXT NOT NULL DEFAULT '',
      confirmations INTEGER NOT NULL DEFAULT 0,
      verification_note TEXT NOT NULL DEFAULT '',
      expires_at TEXT NOT NULL,
      paid_at TEXT,
      verified_at TEXT,
      delivered_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_bot_orders_tg_user
      ON bot_package_orders(telegram_user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_bot_orders_status
      ON bot_package_orders(payment_status, delivery_status, expires_at);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_bot_orders_unique_charge_id
      ON bot_package_orders(telegram_payment_charge_id)
      WHERE telegram_payment_charge_id != '';
    CREATE UNIQUE INDEX IF NOT EXISTS idx_bot_orders_unique_tx_hash
      ON bot_package_orders(verified_tx_hash)
      WHERE verified_tx_hash != '';

    CREATE TABLE IF NOT EXISTS bot_order_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES bot_package_orders(id) ON DELETE CASCADE,
      order_uid TEXT NOT NULL,
      event_type TEXT NOT NULL,
      actor TEXT NOT NULL DEFAULT 'SYSTEM',
      details TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_bot_order_events_order
      ON bot_order_events(order_id, id DESC);

    CREATE TABLE IF NOT EXISTS bot_admin_auth_rate_limits (
      rate_key TEXT PRIMARY KEY,
      failed_attempts INTEGER NOT NULL DEFAULT 0,
      window_started_at_ms INTEGER NOT NULL DEFAULT 0,
      locked_until_ms INTEGER NOT NULL DEFAULT 0,
      last_attempt_at_ms INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS bot_admin_security_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      telegram_user_id TEXT NOT NULL DEFAULT '',
      telegram_username TEXT NOT NULL DEFAULT '',
      event_type TEXT NOT NULL,
      details TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_bot_admin_sec_events_id
      ON bot_admin_security_events(id DESC);
  `);

  const settingCols = db.prepare('PRAGMA table_info(bot_purchase_settings)').all() as { name: string }[];
  const colNames = new Set(settingCols.map((c) => c.name));
  if (!colNames.has('primary_admin_telegram_id')) {
    db.exec(`ALTER TABLE bot_purchase_settings ADD COLUMN primary_admin_telegram_id TEXT NOT NULL DEFAULT ''`);
  }
  if (!colNames.has('primary_admin_username')) {
    db.exec(`ALTER TABLE bot_purchase_settings ADD COLUMN primary_admin_username TEXT NOT NULL DEFAULT ''`);
  }
  if (!colNames.has('primary_admin_registered_at')) {
    db.exec(`ALTER TABLE bot_purchase_settings ADD COLUMN primary_admin_registered_at TEXT`);
  }
  if (!colNames.has('admin_activation_code_hash')) {
    db.exec(`ALTER TABLE bot_purchase_settings ADD COLUMN admin_activation_code_hash TEXT NOT NULL DEFAULT ''`);
  }
  if (!colNames.has('admin_registration_locked')) {
    db.exec(
      `ALTER TABLE bot_purchase_settings ADD COLUMN admin_registration_locked INTEGER NOT NULL DEFAULT 0`
    );
  }

  const orderCols = db.prepare('PRAGMA table_info(bot_package_orders)').all() as { name: string }[];
  const orderColNames = new Set(orderCols.map((c) => c.name));
  if (!orderColNames.has('verified_at')) {
    db.exec(`ALTER TABLE bot_package_orders ADD COLUMN verified_at TEXT`);
  }

  db.prepare(`INSERT OR IGNORE INTO bot_purchase_settings (id) VALUES (1)`).run();

  const existingRow = db
    .prepare('SELECT admin_activation_code_hash FROM bot_purchase_settings WHERE id = 1')
    .get() as { admin_activation_code_hash?: string } | undefined;
  if (!existingRow?.admin_activation_code_hash) {
    const envCode = (process.env.BOT_ADMIN_ACTIVATION_CODE || '').trim();
    const initialHash = envCode ? hashBotAdminActivationCode(envCode) : INITIAL_BOT_ADMIN_CODE_HASH;
    db.prepare(
      `UPDATE bot_purchase_settings
       SET admin_activation_code_hash = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = 1 AND admin_activation_code_hash = ''`
    ).run(initialHash);
  }

  initializedDbs.add(db);
}

function getBotDb(explicitDb?: Database.Database): Database.Database {
  const db = explicitDb || getDb();
  ensureBotPurchaseTables(db);
  return db;
}

function logBotOrderEvent(
  db: Database.Database,
  orderId: number,
  orderUid: string,
  eventType: string,
  actor: string,
  details: string
): void {
  db.prepare(
    `INSERT INTO bot_order_events (order_id, order_uid, event_type, actor, details)
     VALUES (?, ?, ?, ?, ?)`
  ).run(orderId, orderUid, eventType, actor.slice(0, 64), details.slice(0, 400));
}

function mapSettingsToPublic(row: BotPurchaseSettingsRow): BotPurchaseSettingsPublic {
  return {
    bot_enabled: row.bot_enabled === 1,
    has_bot_token: Boolean(decryptSecret(row.bot_token_enc)),
    bot_token_hint: row.bot_token_hint || '',
    bot_username: row.bot_username || '',
    bot_id: row.bot_id || '',
    connection_status: row.connection_status || 'NOT_CONFIGURED',
    webhook_enabled: row.webhook_enabled === 1,
    webhook_url: row.webhook_url || '',
    has_webhook_secret: Boolean(decryptSecret(row.webhook_secret_enc)),
    webhook_secret_hint: row.webhook_secret_hint || '',
    last_connected_at: row.last_connected_at || null,
    last_error: row.last_error || '',
    stars_packages_enabled: row.stars_packages_enabled === 1,
    usdt_packages_enabled: row.usdt_packages_enabled === 1,
    gram_packages_enabled: row.gram_packages_enabled === 1,
    vip_access_enabled: row.vip_access_enabled === 1,
    telegram_stars_payment_enabled: row.telegram_stars_payment_enabled === 1,
    usdt_payment_enabled: row.usdt_payment_enabled === 1,
    gram_payment_enabled: row.gram_payment_enabled === 1,
    support_url: row.support_url || '',
    primary_admin_telegram_id: row.primary_admin_telegram_id || '',
    primary_admin_username: row.primary_admin_username || '',
    primary_admin_registered_at: row.primary_admin_registered_at || null,
    admin_registration_locked: row.admin_registration_locked === 1,
    has_admin_activation_code: Boolean(row.admin_activation_code_hash),
    updated_at: row.updated_at,
  };
}

export function getBotPurchaseSettingsPublic(
  explicitDb?: Database.Database
): BotPurchaseSettingsPublic {
  const db = getBotDb(explicitDb);
  const row = db
    .prepare('SELECT * FROM bot_purchase_settings WHERE id = 1')
    .get() as BotPurchaseSettingsRow;
  return mapSettingsToPublic(row);
}

export function getBotPurchaseSettingsInternal(explicitDb?: Database.Database) {
  const db = getBotDb(explicitDb);
  const row = db
    .prepare('SELECT * FROM bot_purchase_settings WHERE id = 1')
    .get() as BotPurchaseSettingsRow;
  return {
    row,
    botToken: decryptSecret(row.bot_token_enc) || '',
    webhookSecret: decryptSecret(row.webhook_secret_enc) || '',
    publicConfig: mapSettingsToPublic(row),
  };
}

export function updateBotPurchaseSettings(
  input: {
    bot_enabled?: boolean;
    bot_token?: string;
    clear_bot_token?: boolean;
    webhook_enabled?: boolean;
    webhook_url?: string;
    webhook_secret?: string;
    clear_webhook_secret?: boolean;
    stars_packages_enabled?: boolean;
    usdt_packages_enabled?: boolean;
    gram_packages_enabled?: boolean;
    vip_access_enabled?: boolean;
    telegram_stars_payment_enabled?: boolean;
    usdt_payment_enabled?: boolean;
    gram_payment_enabled?: boolean;
    support_url?: string;
  },
  explicitDb?: Database.Database
): BotPurchaseSettingsPublic {
  const db = getBotDb(explicitDb);
  const current = db
    .prepare('SELECT * FROM bot_purchase_settings WHERE id = 1')
    .get() as BotPurchaseSettingsRow;

  let nextTokenEnc = current.bot_token_enc;
  let nextTokenHint = current.bot_token_hint;
  let nextBotUsername = current.bot_username;
  let nextBotId = current.bot_id;
  let nextConnStatus: BotConnectionStatus = current.connection_status;

  if (input.clear_bot_token) {
    nextTokenEnc = '';
    nextTokenHint = '';
    nextBotUsername = '';
    nextBotId = '';
    nextConnStatus = 'NOT_CONFIGURED';
  } else if (typeof input.bot_token === 'string' && input.bot_token.trim()) {
    const clean = input.bot_token.trim();
    if (!/^\d{5,16}:[A-Za-z0-9_-]{20,128}$/.test(clean)) {
      throw new BotPurchaseError('Invalid Telegram Bot Token format.', 400, 'INVALID_BOT_TOKEN');
    }
    nextTokenEnc = encryptSecret(clean);
    nextTokenHint = maskSecretHint(clean);
    nextConnStatus = 'NOT_CONFIGURED';
  }

  let nextWebhookSecretEnc = current.webhook_secret_enc;
  let nextWebhookSecretHint = current.webhook_secret_hint;
  if (input.clear_webhook_secret) {
    nextWebhookSecretEnc = '';
    nextWebhookSecretHint = '';
  } else if (typeof input.webhook_secret === 'string' && input.webhook_secret.trim()) {
    const cleanSecret = input.webhook_secret.trim();
    if (!/^[A-Za-z0-9_-]{8,256}$/.test(cleanSecret)) {
      throw new BotPurchaseError(
        'Webhook secret must be 8–256 characters (letters, numbers, "_" or "-").',
        400,
        'INVALID_WEBHOOK_SECRET'
      );
    }
    nextWebhookSecretEnc = encryptSecret(cleanSecret);
    nextWebhookSecretHint = maskSecretHint(cleanSecret);
  }

  let nextWebhookUrl = current.webhook_url;
  if (input.webhook_url !== undefined) {
    const cleanUrl = String(input.webhook_url).trim();
    if (!cleanUrl) {
      nextWebhookUrl = '';
    } else {
      let parsed: URL;
      try {
        parsed = new URL(cleanUrl);
      } catch {
        throw new BotPurchaseError('Invalid Webhook URL.', 400, 'INVALID_WEBHOOK_URL');
      }
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new BotPurchaseError('Webhook URL must use https:// or http://.', 400, 'INVALID_WEBHOOK_URL');
      }
      nextWebhookUrl = parsed.toString();
    }
  }

  const nextWebhookEnabled =
    input.webhook_enabled !== undefined ? (input.webhook_enabled ? 1 : 0) : current.webhook_enabled;
  if (nextWebhookEnabled === 1 && !nextWebhookUrl) {
    throw new BotPurchaseError(
      'Webhook URL is required when Webhook mode is enabled.',
      400,
      'WEBHOOK_URL_REQUIRED'
    );
  }

  let nextSupportUrl = current.support_url;
  if (input.support_url !== undefined) {
    const cleanSup = String(input.support_url).trim();
    if (!cleanSup) {
      nextSupportUrl = '';
    } else {
      let parsed: URL;
      try {
        parsed = new URL(cleanSup);
      } catch {
        throw new BotPurchaseError('Invalid Support URL format.', 400, 'INVALID_SUPPORT_URL');
      }
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new BotPurchaseError('Support URL must start with https:// or http://.', 400, 'INVALID_SUPPORT_URL');
      }
      nextSupportUrl = parsed.toString();
    }
  }

  const nextBotEnabled =
    input.bot_enabled !== undefined ? (input.bot_enabled ? 1 : 0) : current.bot_enabled;
  const hasToken = Boolean(decryptSecret(nextTokenEnc));
  if (nextBotEnabled === 1 && !hasToken) {
    throw new BotPurchaseError(
      'Save a valid Bot Token before enabling the Telegram Bot Package Purchase system.',
      400,
      'BOT_TOKEN_REQUIRED'
    );
  }

  const bFlag = (val: boolean | undefined, fallback: number) =>
    val !== undefined ? (val ? 1 : 0) : fallback;

  db.prepare(
    `UPDATE bot_purchase_settings
     SET bot_enabled = ?,
         bot_token_enc = ?,
         bot_token_hint = ?,
         bot_username = ?,
         bot_id = ?,
         connection_status = ?,
         webhook_enabled = ?,
         webhook_url = ?,
         webhook_secret_enc = ?,
         webhook_secret_hint = ?,
         stars_packages_enabled = ?,
         usdt_packages_enabled = ?,
         gram_packages_enabled = ?,
         vip_access_enabled = ?,
         telegram_stars_payment_enabled = ?,
         usdt_payment_enabled = ?,
         gram_payment_enabled = ?,
         support_url = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = 1`
  ).run(
    nextBotEnabled,
    nextTokenEnc,
    nextTokenHint,
    nextBotUsername,
    nextBotId,
    nextConnStatus,
    nextWebhookEnabled,
    nextWebhookUrl,
    nextWebhookSecretEnc,
    nextWebhookSecretHint,
    bFlag(input.stars_packages_enabled, current.stars_packages_enabled),
    bFlag(input.usdt_packages_enabled, current.usdt_packages_enabled),
    bFlag(input.gram_packages_enabled, current.gram_packages_enabled),
    bFlag(input.vip_access_enabled, current.vip_access_enabled),
    bFlag(input.telegram_stars_payment_enabled, current.telegram_stars_payment_enabled),
    bFlag(input.usdt_payment_enabled, current.usdt_payment_enabled),
    bFlag(input.gram_payment_enabled, current.gram_payment_enabled),
    nextSupportUrl
  );

  return getBotPurchaseSettingsPublic(db);
}

export function updateBotPurchaseConnectionStatus(
  status: BotConnectionStatus,
  lastError: string | null,
  identity?: { username?: string; botId?: number },
  explicitDb?: Database.Database
): void {
  const db = getBotDb(explicitDb);
  const nowIso = new Date().toISOString();
  db.prepare(
    `UPDATE bot_purchase_settings
     SET connection_status = ?,
         last_error = ?,
         last_connected_at = CASE WHEN ? = 'CONNECTED' THEN ? ELSE last_connected_at END,
         bot_username = COALESCE(?, bot_username),
         bot_id = COALESCE(?, bot_id),
         updated_at = CURRENT_TIMESTAMP
     WHERE id = 1`
  ).run(
    status,
    (lastError || '').slice(0, 350),
    status,
    nowIso,
    identity?.username ?? null,
    identity?.botId !== undefined ? String(identity.botId) : null
  );
}

export function getBotPurchasePersistedOffset(explicitDb?: Database.Database): number | undefined {
  const db = getBotDb(explicitDb);
  const row = db
    .prepare('SELECT last_update_id FROM bot_purchase_settings WHERE id = 1')
    .get() as { last_update_id: number } | undefined;
  return row && row.last_update_id > 0 ? row.last_update_id : undefined;
}

export function persistBotPurchaseOffset(offset: number, explicitDb?: Database.Database): void {
  const db = getBotDb(explicitDb);
  db.prepare('UPDATE bot_purchase_settings SET last_update_id = ? WHERE id = 1').run(offset);
}

// ============================================================
// SHARED PACKAGE INVENTORY & RESERVATION EXPIRY
// ============================================================

export function expireStaleBotReservations(explicitDb?: Database.Database): number {
  const db = getBotDb(explicitDb);
  const nowIso = new Date().toISOString();

  const expiredRows = db
    .prepare(
      `SELECT * FROM bot_package_orders
       WHERE payment_status IN ('PENDING', 'UNDERPAID')
         AND delivery_status = 'PENDING'
         AND expires_at <= ?`
    )
    .all(nowIso) as BotPackageOrderRow[];

  if (expiredRows.length === 0) return 0;

  let releasedCount = 0;
  db.transaction(() => {
    for (const ord of expiredRows) {
      let codeReleased = false;
      if (ord.reserved_code_id && ord.reservation_status === 'RESERVED') {
        codeReleased = releaseReservedPackageCodeTx(db, {
          codeId: ord.reserved_code_id,
          orderUid: ord.order_uid,
          reason: `Bot order ${ord.order_uid} expired after 15m payment window without confirmation.`,
          adminUsername: 'BOT_EXPIRY_SWEEP',
        });
      }
      db.prepare(
        `UPDATE bot_package_orders
         SET payment_status = 'EXPIRED',
             reservation_status = CASE WHEN reservation_status = 'RESERVED' THEN 'RELEASED' ELSE reservation_status END,
             delivery_status = 'RELEASED',
             verification_note = CASE
               WHEN verification_note = '' THEN '15-minute reservation window expired before payment confirmation.'
               ELSE verification_note
             END,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND payment_status IN ('PENDING', 'UNDERPAID')`
      ).run(ord.id);

      logBotOrderEvent(
        db,
        ord.id,
        ord.order_uid,
        'RESERVATION_EXPIRED',
        'SYSTEM_EXPIRY',
        codeReleased
          ? `Released reserved code #${ord.reserved_code_id} back to AVAILABLE inventory.`
          : 'Marked expired order as RELEASED.'
      );
      releasedCount += 1;
    }
  }).immediate();

  return releasedCount;
}

function getStockMapForSection(
  db: Database.Database,
  section: 'STARS' | 'USDT' | 'VIP_ACCESS'
): Map<string, number> {
  const rows = db
    .prepare(
      `SELECT package_ref_key, COUNT(*) as available_cnt
       FROM package_codes
       WHERE section = ? AND status = 'AVAILABLE'
       GROUP BY package_ref_key`
    )
    .all(section) as { package_ref_key: string; available_cnt: number }[];
  const map = new Map<string, number>();
  for (const r of rows) {
    map.set(r.package_ref_key, Number(r.available_cnt) || 0);
  }
  return map;
}

export function listBotCatalogPackages(
  category: BotOrderCategory,
  explicitDb?: Database.Database
): BotCatalogPackageItem[] {
  const db = getBotDb(explicitDb);
  expireStaleBotReservations(db);
  const pkgSettings = getPackageCodeSettings(db);

  if (category === 'STARS') {
    const stock = getStockMapForSection(db, 'STARS');
    const rows = db
      .prepare(
        `SELECT id, package_code, name, stars_amount, credited_balance
         FROM topup_packages
         WHERE is_active = 1
         ORDER BY stars_amount ASC, id ASC`
      )
      .all() as {
      id: number;
      package_code: string;
      name: string;
      stars_amount: number;
      credited_balance: number;
    }[];
    return rows.map((r) => {
      const usdAmount =
        Math.round(
          ((r.stars_amount / Math.max(1, pkgSettings.stars_unit_amount)) *
            pkgSettings.usd_per_stars_unit +
            Number.EPSILON) *
            100
        ) / 100;
      return {
        category: 'STARS',
        section: 'STARS',
        packageRefKey: String(r.id),
        name: r.name,
        subtitle: `${r.stars_amount} TG Stars · +${r.credited_balance} Website Stars`,
        usdAmount: Math.max(0.01, usdAmount),
        starsAmount: Math.max(1, Math.round(r.stars_amount)),
        availableCount: stock.get(String(r.id)) || 0,
      };
    });
  }

  if (category === 'USDT' || category === 'GRAM') {
    const stock = getStockMapForSection(db, 'USDT');
    const rows = db
      .prepare(
        `SELECT id, package_code, name, usdt_amount, is_active, sort_order
         FROM usdt_packages
         WHERE is_active = 1
         ORDER BY sort_order ASC, usdt_amount ASC, id ASC`
      )
      .all() as UsdtPackageRow[];
    return rows.map((r) => {
      const starsPrice = Math.max(
        1,
        Math.ceil(
          (r.usdt_amount / Math.max(0.01, pkgSettings.usd_per_stars_unit)) *
            pkgSettings.stars_unit_amount
        )
      );
      return {
        category,
        section: 'USDT',
        packageRefKey: String(r.id),
        name: r.name,
        subtitle: `$${Number(r.usdt_amount).toFixed(2)} USD Package`,
        usdAmount: Number(r.usdt_amount),
        starsAmount: starsPrice,
        availableCount: stock.get(String(r.id)) || 0,
      };
    });
  }

  // VIP_ACCESS
  const stock = getStockMapForSection(db, 'VIP_ACCESS');
  return VIP_ACCESS_OPTION_DEFINITIONS.map((opt) => {
    if (opt.key === 'VIP_200_STARS') {
      const usdAmount =
        Math.round(
          ((pkgSettings.vip_stars_price / Math.max(1, pkgSettings.stars_unit_amount)) *
            pkgSettings.usd_per_stars_unit +
            Number.EPSILON) *
            100
        ) / 100;
      return {
        category: 'VIP_ACCESS',
        section: 'VIP_ACCESS',
        packageRefKey: opt.key,
        name: `VIP ACCESS (${pkgSettings.vip_stars_price} Stars)`,
        subtitle: `${pkgSettings.vip_stars_price} Telegram Stars`,
        usdAmount: Math.max(0.01, usdAmount),
        starsAmount: pkgSettings.vip_stars_price,
        availableCount: stock.get(opt.key) || 0,
      };
    }
    const starsApprox = Math.max(
      1,
      Math.ceil(
        (pkgSettings.vip_usdt_price / Math.max(0.01, pkgSettings.usd_per_stars_unit)) *
          pkgSettings.stars_unit_amount
      )
    );
    return {
      category: 'VIP_ACCESS',
      section: 'VIP_ACCESS',
      packageRefKey: opt.key,
      name: `VIP ACCESS ($${pkgSettings.vip_usdt_price.toFixed(2)} USD)`,
      subtitle: `$${pkgSettings.vip_usdt_price.toFixed(2)} USD (USDT / GRAM)`,
      usdAmount: pkgSettings.vip_usdt_price,
      starsAmount: starsApprox,
      availableCount: stock.get(opt.key) || 0,
    };
  });
}

export function getAvailablePaymentMethodsForPackage(
  category: BotOrderCategory,
  packageRefKey: string,
  explicitDb?: Database.Database
): BotPaymentMethod[] {
  const db = getBotDb(explicitDb);
  const { row: botCfg } = getBotPurchaseSettingsInternal(db);
  const cryptoInternal = getCryptoPaymentSettingsInternal(db);

  const starsEnabled = botCfg.telegram_stars_payment_enabled === 1;
  const usdtEnabled = botCfg.usdt_payment_enabled === 1 && cryptoInternal.usdtReady;
  const gramEnabled = botCfg.gram_payment_enabled === 1 && cryptoInternal.gramReady;

  if (category === 'VIP_ACCESS') {
    if (packageRefKey === 'VIP_200_STARS') {
      return starsEnabled ? ['TELEGRAM_STARS'] : [];
    }
    const out: BotPaymentMethod[] = [];
    if (usdtEnabled) out.push('USDT_TRC20');
    if (gramEnabled) out.push('GRAM_TON');
    return out;
  }

  const methods: BotPaymentMethod[] = [];
  if (category === 'STARS') {
    if (starsEnabled) methods.push('TELEGRAM_STARS');
    if (usdtEnabled) methods.push('USDT_TRC20');
    if (gramEnabled) methods.push('GRAM_TON');
  } else if (category === 'USDT') {
    if (usdtEnabled) methods.push('USDT_TRC20');
    if (gramEnabled) methods.push('GRAM_TON');
    if (starsEnabled) methods.push('TELEGRAM_STARS');
  } else {
    if (gramEnabled) methods.push('GRAM_TON');
    if (usdtEnabled) methods.push('USDT_TRC20');
    if (starsEnabled) methods.push('TELEGRAM_STARS');
  }
  return methods;
}

// ============================================================
// BOT ORDER CREATION & ATOMIC 15-MIN CODE RESERVATION
// ============================================================

export async function createBotPackageOrder(
  input: {
    telegramUserId: string | number;
    telegramUsername?: string;
    telegramChatId: string | number;
    category: BotOrderCategory;
    packageRefKey: string;
    paymentMethod: BotPaymentMethod;
  },
  explicitDb?: Database.Database
): Promise<BotPackageOrderRow> {
  const db = getBotDb(explicitDb);
  expireStaleBotReservations(db);

  const tgUserId = String(input.telegramUserId || '').trim();
  const tgChatId = String(input.telegramChatId || '').trim();
  if (!/^\d{3,20}$/.test(tgUserId)) {
    throw new BotPurchaseError('Invalid Telegram User ID.', 400, 'INVALID_TELEGRAM_USER');
  }

  const { row: botCfg } = getBotPurchaseSettingsInternal(db);
  if (botCfg.bot_enabled !== 1) {
    throw new BotPurchaseError('Telegram Bot store is currently disabled.', 403, 'BOT_DISABLED');
  }

  const catEnabled =
    (input.category === 'STARS' && botCfg.stars_packages_enabled === 1) ||
    (input.category === 'USDT' && botCfg.usdt_packages_enabled === 1) ||
    (input.category === 'GRAM' && botCfg.gram_packages_enabled === 1) ||
    (input.category === 'VIP_ACCESS' && botCfg.vip_access_enabled === 1);
  if (!catEnabled) {
    throw new BotPurchaseError('Selected package category is currently disabled.', 403, 'CATEGORY_DISABLED');
  }

  const allowedMethods = getAvailablePaymentMethodsForPackage(input.category, input.packageRefKey, db);
  if (!allowedMethods.includes(input.paymentMethod)) {
    throw new BotPurchaseError(
      'Selected payment method is not enabled or configured for this package.',
      400,
      'PAYMENT_METHOD_UNAVAILABLE'
    );
  }

  const catalog = listBotCatalogPackages(input.category, db);
  const pkg = catalog.find((p) => p.packageRefKey === String(input.packageRefKey).trim());
  if (!pkg) {
    throw new BotPurchaseError('Selected package was not found.', 404, 'PACKAGE_NOT_FOUND');
  }
  if (pkg.availableCount <= 0) {
    throw new BotPurchaseError('This package is currently out of stock.', 409, 'OUT_OF_STOCK');
  }

  const cryptoInternal = getCryptoPaymentSettingsInternal(db);
  let currency: 'XTR' | 'USDT' | 'GRAM' = 'XTR';
  let expectedStarsAmount = 0;
  let expectedAmountDisplay = '';
  let expectedAmountRaw = '';
  let tokenDecimals = 0;
  let exchangeRateUsd = 1;
  let exchangeRateSource = 'TELEGRAM_STARS_FIXED';
  let receivingWallet = '';
  let receivingCanonical = '';
  let contractAddr = '';
  let contractRaw = '';

  if (input.paymentMethod === 'TELEGRAM_STARS') {
    currency = 'XTR';
    expectedStarsAmount = Math.max(1, Math.round(pkg.starsAmount));
    expectedAmountDisplay = `${expectedStarsAmount} Stars`;
    expectedAmountRaw = String(expectedStarsAmount);
  } else if (input.paymentMethod === 'USDT_TRC20') {
    currency = 'USDT';
    tokenDecimals = USDT_TRC20_DECIMALS;
    const rate = await fetchCryptoUsdRate('USDT');
    exchangeRateUsd = rate.rateUsd;
    exchangeRateSource = rate.source;
    const { expectedRaw, expectedDisplay } = usdAmountToRawTokenUnits(
      pkg.usdAmount,
      rate.rateUsd,
      tokenDecimals
    );
    expectedAmountDisplay = expectedDisplay;
    expectedAmountRaw = expectedRaw;
    receivingWallet = cryptoInternal.row.usdt_wallet_address;
    receivingCanonical =
      cryptoInternal.row.usdt_wallet_hex || tronAddressToHex(receivingWallet) || receivingWallet;
    contractAddr = cryptoInternal.row.usdt_contract_address || USDT_TRC20_CONTRACT;
    contractRaw = tronAddressToHex(contractAddr) || contractAddr;
  } else {
    currency = 'GRAM';
    tokenDecimals = cryptoInternal.row.gram_verified_decimals ?? 9;
    const rate = await fetchCryptoUsdRate('GRAM', cryptoInternal.row.gram_contract_address);
    exchangeRateUsd = rate.rateUsd;
    exchangeRateSource = rate.source;
    const { expectedRaw, expectedDisplay } = usdAmountToRawTokenUnits(
      pkg.usdAmount,
      rate.rateUsd,
      tokenDecimals
    );
    expectedAmountDisplay = expectedDisplay;
    expectedAmountRaw = expectedRaw;
    receivingWallet = cryptoInternal.row.gram_wallet_address;
    receivingCanonical =
      cryptoInternal.row.gram_wallet_raw || tonAddressToRaw(receivingWallet) || receivingWallet;
    contractAddr = cryptoInternal.row.gram_contract_address;
    contractRaw =
      cryptoInternal.row.gram_contract_raw || tonAddressToRaw(contractAddr) || contractAddr;
  }

  const orderUid = `BOT-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
  const paymentMemo = `ETB-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const expiresAtIso = new Date(Date.now() + BOT_RESERVATION_WINDOW_MS).toISOString();

  return db.transaction(() => {
    const reservedCode = reservePackageCodeForChannelTx(db, {
      section: pkg.section,
      packageRefKey: pkg.packageRefKey,
      channel: 'TELEGRAM_BOT',
      orderUid,
      telegramUserId: tgUserId,
      paymentMethod: input.paymentMethod,
      expiresAtIso,
      adminUsername: 'BOT_ORDER_CREATE',
    });

    const info = db
      .prepare(
        `INSERT INTO bot_package_orders (
           order_uid, telegram_user_id, telegram_username, telegram_chat_id,
           category, section, package_ref_key, package_label_snapshot,
           payment_method, currency, usd_amount, expected_stars_amount,
           expected_amount_display, expected_amount_raw, token_decimals,
           exchange_rate_usd, exchange_rate_source,
           receiving_wallet_address, receiving_wallet_canonical,
           token_contract_address, token_contract_raw, payment_memo,
           reserved_code_id, reserved_code_snapshot, reservation_status,
           payment_status, delivery_status, expires_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'RESERVED', 'PENDING', 'PENDING', ?)`
      )
      .run(
        orderUid,
        tgUserId,
        (input.telegramUsername || '').trim().slice(0, 64),
        tgChatId,
        input.category,
        pkg.section,
        pkg.packageRefKey,
        pkg.name,
        input.paymentMethod,
        currency,
        pkg.usdAmount,
        expectedStarsAmount,
        expectedAmountDisplay,
        expectedAmountRaw,
        tokenDecimals,
        exchangeRateUsd,
        exchangeRateSource,
        receivingWallet,
        receivingCanonical,
        contractAddr,
        contractRaw,
        paymentMemo,
        reservedCode.id,
        reservedCode.code,
        expiresAtIso
      );

    const orderId = Number(info.lastInsertRowid);
    logBotOrderEvent(
      db,
      orderId,
      orderUid,
      'ORDER_CREATED',
      `TG:${tgUserId}`,
      `Reserved code #${reservedCode.id} for ${pkg.name} via ${input.paymentMethod} until ${expiresAtIso}.`
    );

    return db.prepare('SELECT * FROM bot_package_orders WHERE id = ?').get(orderId) as BotPackageOrderRow;
  }).immediate();
}

// ============================================================
// TELEGRAM STARS CHECKOUT & IDEMPOTENT DELIVERY
// ============================================================

export function verifyStarsPreCheckoutQuery(
  params: {
    invoicePayload: string;
    telegramUserId: string | number;
    currency: string;
    totalAmount: number;
  },
  explicitDb?: Database.Database
): { ok: true; order: BotPackageOrderRow } | { ok: false; errorMessage: string } {
  const db = getBotDb(explicitDb);
  expireStaleBotReservations(db);

  const payload = (params.invoicePayload || '').trim();
  const tgUserId = String(params.telegramUserId || '').trim();
  const order = db
    .prepare('SELECT * FROM bot_package_orders WHERE order_uid = ?')
    .get(payload) as BotPackageOrderRow | undefined;

  if (!order) {
    return { ok: false, errorMessage: 'Order not found. Please start a new purchase in the bot.' };
  }
  if (order.telegram_user_id !== tgUserId) {
    return { ok: false, errorMessage: 'This invoice belongs to a different Telegram account.' };
  }
  if (order.payment_method !== 'TELEGRAM_STARS' || params.currency !== 'XTR') {
    return { ok: false, errorMessage: 'Invalid payment currency for this order.' };
  }
  if (order.payment_status === 'CONFIRMED' && order.delivery_status === 'DELIVERED') {
    return { ok: false, errorMessage: 'This order was already paid and delivered.' };
  }
  if (order.payment_status === 'EXPIRED' || order.reservation_status !== 'RESERVED' || Date.parse(order.expires_at) <= Date.now()) {
    return { ok: false, errorMessage: 'Your 15-minute reservation expired. Please start a new order.' };
  }
  if (Number(params.totalAmount) !== Number(order.expected_stars_amount)) {
    return { ok: false, errorMessage: 'Invoice amount mismatch. Please create a fresh order.' };
  }

  return { ok: true, order };
}

export function handleStarsSuccessfulPayment(
  params: {
    invoicePayload: string;
    telegramUserId: string | number;
    currency: string;
    totalAmount: number;
    telegramPaymentChargeId: string;
    providerPaymentChargeId?: string;
  },
  explicitDb?: Database.Database
): {
  status: 'DELIVERED' | 'ALREADY_DELIVERED' | 'MANUAL_REVIEW';
  order: BotPackageOrderRow;
  deliveredCode?: string;
  message: string;
} {
  const db = getBotDb(explicitDb);
  expireStaleBotReservations(db);

  const payload = (params.invoicePayload || '').trim();
  const tgUserId = String(params.telegramUserId || '').trim();
  const chargeId = (params.telegramPaymentChargeId || '').trim();

  if (!chargeId) {
    throw new BotPurchaseError('Missing telegram_payment_charge_id.', 400, 'MISSING_CHARGE_ID');
  }

  return db.transaction(() => {
    const existingChargeOrder = db
      .prepare('SELECT * FROM bot_package_orders WHERE telegram_payment_charge_id = ?')
      .get(chargeId) as BotPackageOrderRow | undefined;

    if (existingChargeOrder) {
      return {
        status: 'ALREADY_DELIVERED' as const,
        order: existingChargeOrder,
        deliveredCode:
          existingChargeOrder.delivery_status === 'DELIVERED'
            ? existingChargeOrder.reserved_code_snapshot
            : undefined,
        message: 'Telegram Stars payment already processed idempotently.',
      };
    }

    const order = db
      .prepare('SELECT * FROM bot_package_orders WHERE order_uid = ?')
      .get(payload) as BotPackageOrderRow | undefined;

    if (!order) {
      throw new BotPurchaseError('Bot order not found for successful_payment.', 404, 'ORDER_NOT_FOUND');
    }
    if (order.telegram_user_id !== tgUserId) {
      throw new BotPurchaseError('Telegram account mismatch on successful_payment.', 403, 'USER_MISMATCH');
    }

    const nowIso = new Date().toISOString();
    const amountMatches =
      params.currency === 'XTR' && Number(params.totalAmount) === Number(order.expected_stars_amount);

    if (!amountMatches) {
      const note = `Telegram Stars mismatch: expected ${order.expected_stars_amount} XTR, received ${params.totalAmount} ${params.currency}. Flagged for manual review.`;
      db.prepare(
        `UPDATE bot_package_orders
         SET payment_status = 'MANUAL_REVIEW',
             telegram_payment_charge_id = ?,
             received_amount_display = ?,
             received_amount_raw = ?,
             verification_note = ?,
             paid_at = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`
      ).run(chargeId, `${params.totalAmount} ${params.currency}`, String(params.totalAmount), note, nowIso, order.id);

      logBotOrderEvent(db, order.id, order.order_uid, 'STARS_AMOUNT_MISMATCH', 'TELEGRAM_STARS', note);
      const updated = db.prepare('SELECT * FROM bot_package_orders WHERE id = ?').get(order.id) as BotPackageOrderRow;
      return { status: 'MANUAL_REVIEW' as const, order: updated, message: note };
    }

    if (
      order.payment_status === 'EXPIRED' ||
      order.reservation_status !== 'RESERVED' ||
      !order.reserved_code_id
    ) {
      const note = `Telegram Stars payment received (${chargeId}) after 15-minute reservation expired. Flagged for admin resolution.`;
      db.prepare(
        `UPDATE bot_package_orders
         SET payment_status = 'MANUAL_REVIEW',
             delivery_status = 'PENDING',
             telegram_payment_charge_id = ?,
             received_amount_display = ?,
             received_amount_raw = ?,
             verification_note = ?,
             paid_at = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`
      ).run(chargeId, `${params.totalAmount} XTR`, String(params.totalAmount), note, nowIso, order.id);

      logBotOrderEvent(db, order.id, order.order_uid, 'STARS_LATE_PAYMENT_REVIEW', 'TELEGRAM_STARS', note);
      const updated = db.prepare('SELECT * FROM bot_package_orders WHERE id = ?').get(order.id) as BotPackageOrderRow;
      return { status: 'MANUAL_REVIEW' as const, order: updated, message: note };
    }

    const delivered = completeReservedPackageCodeTx(db, {
      codeId: order.reserved_code_id,
      orderUid: order.order_uid,
      paymentMethod: 'TELEGRAM_STARS',
      paymentReference: chargeId,
      telegramUserId: order.telegram_user_id,
      adminUsername: 'BOT_TELEGRAM_STARS',
      details: `Delivered ${order.package_label_snapshot} code via Telegram Stars (${chargeId}).`,
    });

    db.prepare(
      `UPDATE bot_package_orders
       SET payment_status = 'CONFIRMED',
           reservation_status = 'DELIVERED',
           delivery_status = 'DELIVERED',
           telegram_payment_charge_id = ?,
           received_amount_display = ?,
           received_amount_raw = ?,
           verification_note = ?,
           paid_at = ?,
           delivered_at = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(
      chargeId,
      `${params.totalAmount} XTR`,
      String(params.totalAmount),
      `Confirmed Telegram Stars payment (${chargeId}).`,
      nowIso,
      nowIso,
      order.id
    );

    logBotOrderEvent(
      db,
      order.id,
      order.order_uid,
      'STARS_PAYMENT_DELIVERED',
      'TELEGRAM_STARS',
      `Charge ${chargeId} verified and code #${delivered.id} delivered.`
    );

    const updated = db.prepare('SELECT * FROM bot_package_orders WHERE id = ?').get(order.id) as BotPackageOrderRow;
    return {
      status: 'DELIVERED' as const,
      order: updated,
      deliveredCode: delivered.code,
      message: 'Payment confirmed! Package code delivered.',
    };
  }).immediate();
}

// ============================================================
// BOT CRYPTO VERIFICATION (REUSING VERIFIED TRONGRID / TON CENTER)
// ============================================================

export async function verifyBotCryptoOrderPayment(
  params: {
    orderUid: string;
    telegramUserId?: string;
    isAdmin?: boolean;
    txHashHint?: string;
  },
  explicitDb?: Database.Database
): Promise<{
  verified: boolean;
  message: string;
  order: BotPackageOrderRow;
  deliveredCode?: string;
}> {
  const db = getBotDb(explicitDb);
  expireStaleBotReservations(db);

  const order = db
    .prepare('SELECT * FROM bot_package_orders WHERE order_uid = ?')
    .get((params.orderUid || '').trim()) as BotPackageOrderRow | undefined;

  if (!order) {
    throw new BotPurchaseError('Order not found.', 404, 'ORDER_NOT_FOUND');
  }
  if (!params.isAdmin && String(params.telegramUserId || '').trim() !== order.telegram_user_id) {
    throw new BotPurchaseError('You do not have permission to verify this order.', 403, 'FORBIDDEN');
  }
  if (order.payment_method === 'TELEGRAM_STARS') {
    throw new BotPurchaseError('Telegram Stars orders are verified automatically on checkout.', 400, 'NOT_CRYPTO_ORDER');
  }
  if (order.delivery_status === 'DELIVERED' && order.payment_status === 'CONFIRMED') {
    return {
      verified: true,
      message: 'Payment already confirmed and code delivered.',
      order,
      deliveredCode: order.reserved_code_snapshot,
    };
  }
  if (order.payment_status === 'FAILED') {
    return {
      verified: false,
      message: order.verification_note || 'Order marked failed by administrator.',
      order,
    };
  }

  const cryptoInternal = getCryptoPaymentSettingsInternal(db);
  const paymentMethod = order.payment_method as 'USDT_TRC20' | 'GRAM_TON';
  const network = normalizeCryptoNetwork(
    paymentMethod === 'USDT_TRC20'
      ? cryptoInternal.row.usdt_network
      : cryptoInternal.row.gram_network,
    paymentMethod
  );

  // Global TX hash uniqueness across both Website crypto orders & Bot orders (matched by method & network)
  const usedTxHashes = collectClaimedTxHashesForMethod(db, {
    paymentMethod,
    network,
    excludeOrderUid: order.order_uid,
  });

  const cleanHint = normalizeCryptoTxHash(params.txHashHint || order.verified_tx_hash);
  if (cleanHint && usedTxHashes.has(cleanHint)) {
    throw new BotPurchaseError(
      'This transaction hash has already been claimed by another order.',
      409,
      'TX_ALREADY_USED'
    );
  }

  const createdAtMs = Date.parse(order.created_at) || Date.now() - 3600_000;
  let chainRes;
  try {
    if (order.payment_method === 'USDT_TRC20') {
      if (!cryptoInternal.trongridApiKey) {
        throw new BotPurchaseError('TronGrid API Key is not configured.', 503, 'API_NOT_CONFIGURED');
      }
      chainRes = await verifyUsdtTrc20TransferOnChain({
        trongridApiKey: cryptoInternal.trongridApiKey,
        receivingWalletAddress: order.receiving_wallet_address,
        contractAddress: order.token_contract_address || USDT_TRC20_CONTRACT,
        expectedAmountRaw: order.expected_amount_raw,
        minConfirmations: cryptoInternal.row.usdt_required_confirmations || 19,
        createdAtMs,
        txHashHint: cleanHint || undefined,
        usedTxHashes,
      });
    } else {
      if (!cryptoInternal.toncenterApiKey) {
        throw new BotPurchaseError('TON Center API Key is not configured.', 503, 'API_NOT_CONFIGURED');
      }
      chainRes = await verifyGramTonTransferOnChain({
        toncenterApiKey: cryptoInternal.toncenterApiKey,
        receivingWalletAddress: order.receiving_wallet_address,
        receivingWalletRaw: order.receiving_wallet_canonical,
        gramContractAddress: order.token_contract_address,
        gramContractRaw: order.token_contract_raw,
        tokenDecimals: order.token_decimals,
        expectedAmountRaw: order.expected_amount_raw,
        createdAtMs,
        paymentMemo: order.payment_memo,
        txHashHint: cleanHint || undefined,
        usedTxHashes,
      });
    }
  } catch (err) {
    if (err instanceof CryptoPaymentError) {
      throw new BotPurchaseError(err.message, err.statusCode, err.code, err.meta);
    }
    throw err;
  }

  try {
    return db.transaction(() => {
      const fresh = db
        .prepare('SELECT * FROM bot_package_orders WHERE id = ?')
        .get(order.id) as BotPackageOrderRow;

      if (fresh.delivery_status === 'DELIVERED' && fresh.payment_status === 'CONFIRMED') {
        return {
          verified: true,
          message: 'Payment already confirmed and code delivered.',
          order: fresh,
          deliveredCode: fresh.reserved_code_snapshot,
        };
      }

      if (!chainRes.matched) {
        if (chainRes.classification === 'AMBIGUOUS') {
          db.prepare(
            `UPDATE bot_package_orders
             SET payment_status = 'MANUAL_REVIEW',
                 verification_note = ?,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = ?`
          ).run(chainRes.note, fresh.id);
          logBotOrderEvent(db, fresh.id, fresh.order_uid, 'CRYPTO_AMBIGUOUS', 'BLOCKCHAIN', chainRes.note);
        }
        const updated = db.prepare('SELECT * FROM bot_package_orders WHERE id = ?').get(fresh.id) as BotPackageOrderRow;
        return { verified: false, message: chainRes.note, order: updated };
      }

      const normalizedTxHash = normalizeCryptoTxHash(chainRes.txHash);
      assertTxHashUnclaimedCrossChannelTx(db, {
        txHash: normalizedTxHash,
        paymentMethod: fresh.payment_method as 'USDT_TRC20' | 'GRAM_TON',
        network,
        currentOrderUid: fresh.order_uid,
      });

      if (chainRes.classification === 'PENDING') {
        db.prepare(
          `UPDATE bot_package_orders
           SET verified_tx_hash = CASE WHEN verified_tx_hash = '' THEN ? ELSE verified_tx_hash END,
               received_amount_display = ?,
               received_amount_raw = ?,
               confirmations = ?,
               verification_note = ?,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`
        ).run(
          normalizedTxHash,
          chainRes.receivedDisplay,
          chainRes.receivedRaw,
          chainRes.confirmations,
          chainRes.note,
          fresh.id
        );
        const updated = db.prepare('SELECT * FROM bot_package_orders WHERE id = ?').get(fresh.id) as BotPackageOrderRow;
        return { verified: false, message: chainRes.note, order: updated };
      }

      if (chainRes.classification === 'FAILED') {
        if (fresh.reserved_code_id && fresh.reservation_status === 'RESERVED') {
          releaseReservedPackageCodeTx(db, {
            codeId: fresh.reserved_code_id,
            orderUid: fresh.order_uid,
            reason: `On-chain transfer failed (${normalizedTxHash}); released reserved stock.`,
            adminUsername: 'BLOCKCHAIN_VERIFY',
          });
        }
        db.prepare(
          `UPDATE bot_package_orders
           SET payment_status = 'FAILED',
               reservation_status = CASE WHEN reservation_status = 'RESERVED' THEN 'RELEASED' ELSE reservation_status END,
               delivery_status = 'RELEASED',
               verified_tx_hash = ?,
               received_amount_display = ?,
               received_amount_raw = ?,
               confirmations = ?,
               verification_note = ?,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`
        ).run(
          normalizedTxHash,
          chainRes.receivedDisplay,
          chainRes.receivedRaw,
          chainRes.confirmations,
          chainRes.note,
          fresh.id
        );
        logBotOrderEvent(db, fresh.id, fresh.order_uid, 'CRYPTO_TX_FAILED', 'BLOCKCHAIN', chainRes.note);
        const updated = db.prepare('SELECT * FROM bot_package_orders WHERE id = ?').get(fresh.id) as BotPackageOrderRow;
        return { verified: false, message: chainRes.note, order: updated };
      }

      // Re-check global uniqueness inside exclusive write transaction
      const dupGlobal = db
        .prepare(
          `SELECT id, order_uid FROM crypto_verified_transactions
           WHERE UPPER(TRIM(network)) = ? AND LOWER(TRIM(tx_hash)) = ?`
        )
        .get(network, normalizedTxHash) as { id: number; order_uid: string } | undefined;
      if (dupGlobal && dupGlobal.order_uid !== fresh.order_uid) {
        throw new BotPurchaseError(
          `Transaction ${normalizedTxHash} was already recorded for order ${dupGlobal.order_uid}.`,
          409,
          'TX_ALREADY_USED'
        );
      }

      db.prepare(
        `INSERT OR IGNORE INTO crypto_verified_transactions (
           network, tx_hash, order_id, order_uid, token_contract_raw,
           from_address, to_address, amount_raw, status, raw_summary_json
         ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        network,
        normalizedTxHash,
        fresh.order_uid,
        fresh.token_contract_raw,
        chainRes.fromAddress,
        chainRes.toAddress,
        chainRes.receivedRaw,
        chainRes.classification,
        JSON.stringify(chainRes.rawSummary).slice(0, 2000)
      );

      const nowIso = new Date().toISOString();

      if (chainRes.classification === 'UNDERPAID') {
        db.prepare(
          `UPDATE bot_package_orders
           SET payment_status = 'UNDERPAID',
               verified_tx_hash = ?,
               received_amount_display = ?,
               received_amount_raw = ?,
               confirmations = ?,
               verification_note = ?,
               verified_at = ?,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`
        ).run(
          normalizedTxHash,
          chainRes.receivedDisplay,
          chainRes.receivedRaw,
          chainRes.confirmations,
          chainRes.note,
          nowIso,
          fresh.id
        );
        logBotOrderEvent(db, fresh.id, fresh.order_uid, 'CRYPTO_UNDERPAID', 'BLOCKCHAIN', chainRes.note);
        const updated = db.prepare('SELECT * FROM bot_package_orders WHERE id = ?').get(fresh.id) as BotPackageOrderRow;
        return { verified: false, message: chainRes.note, order: updated };
      }

      if (chainRes.classification === 'OVERPAID') {
        db.prepare(
          `UPDATE bot_package_orders
           SET payment_status = 'OVERPAID',
               verified_tx_hash = ?,
               received_amount_display = ?,
               received_amount_raw = ?,
               confirmations = ?,
               verification_note = ?,
               paid_at = ?,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`
        ).run(
          normalizedTxHash,
          chainRes.receivedDisplay,
          chainRes.receivedRaw,
          chainRes.confirmations,
          chainRes.note,
          nowIso,
          fresh.id
        );
        logBotOrderEvent(db, fresh.id, fresh.order_uid, 'CRYPTO_OVERPAID_REVIEW', 'BLOCKCHAIN', chainRes.note);
        const updated = db.prepare('SELECT * FROM bot_package_orders WHERE id = ?').get(fresh.id) as BotPackageOrderRow;
        return { verified: false, message: chainRes.note, order: updated };
      }

      // Confirmed exact/acceptable payment: if reservation expired/released -> flag MANUAL_REVIEW safely
      const reservedCodeId = fresh.reserved_code_id;
      const isExpired =
        fresh.payment_status === 'EXPIRED' ||
        fresh.reservation_status !== 'RESERVED' ||
        !reservedCodeId ||
        Date.parse(fresh.expires_at) <= Date.now();

      if (isExpired || !reservedCodeId) {
        const expNote = `${chainRes.note} Verified after 15-minute reservation window expired — flagged for admin review.`;
        db.prepare(
          `UPDATE bot_package_orders
           SET payment_status = 'MANUAL_REVIEW',
               delivery_status = 'PENDING',
               verified_tx_hash = ?,
               received_amount_display = ?,
               received_amount_raw = ?,
               confirmations = ?,
               verification_note = ?,
               paid_at = ?,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`
        ).run(
          normalizedTxHash,
          chainRes.receivedDisplay,
          chainRes.receivedRaw,
          chainRes.confirmations,
          expNote,
          nowIso,
          fresh.id
        );
        logBotOrderEvent(db, fresh.id, fresh.order_uid, 'CRYPTO_LATE_PAYMENT_REVIEW', 'BLOCKCHAIN', expNote);
        const updated = db.prepare('SELECT * FROM bot_package_orders WHERE id = ?').get(fresh.id) as BotPackageOrderRow;
        return { verified: false, message: expNote, order: updated };
      }

      const delivered = completeReservedPackageCodeTx(db, {
        codeId: reservedCodeId,
        orderUid: fresh.order_uid,
        paymentMethod: fresh.payment_method,
        paymentReference: normalizedTxHash,
        telegramUserId: fresh.telegram_user_id,
        adminUsername: 'BOT_CRYPTO_AUTO_VERIFY',
        details: `Delivered ${fresh.package_label_snapshot} code via ${fresh.payment_method} TX ${normalizedTxHash}.`,
      });

      db.prepare(
        `UPDATE bot_package_orders
         SET payment_status = 'CONFIRMED',
             reservation_status = 'DELIVERED',
             delivery_status = 'DELIVERED',
             verified_tx_hash = ?,
             received_amount_display = ?,
             received_amount_raw = ?,
             confirmations = ?,
             verification_note = ?,
             paid_at = ?,
             delivered_at = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`
      ).run(
        normalizedTxHash,
        chainRes.receivedDisplay,
        chainRes.receivedRaw,
        chainRes.confirmations,
        chainRes.note,
        nowIso,
        nowIso,
        fresh.id
      );

      logBotOrderEvent(
        db,
        fresh.id,
        fresh.order_uid,
        'CRYPTO_PAYMENT_DELIVERED',
        'BLOCKCHAIN',
        `Verified TX ${normalizedTxHash} and delivered code #${delivered.id}.`
      );

      const updated = db.prepare('SELECT * FROM bot_package_orders WHERE id = ?').get(fresh.id) as BotPackageOrderRow;
      return {
        verified: true,
        message: chainRes.note,
        order: updated,
        deliveredCode: delivered.code,
      };
    }).immediate();
  } catch (err) {
    if (err instanceof CryptoPaymentError) {
      throw new BotPurchaseError(err.message, err.statusCode, err.code, err.meta);
    }
    throw err;
  }
}

// ============================================================
// USER-SCOPED & ADMIN ORDER QUERIES + MANUAL RESOLUTION
// ============================================================

export function listBotOrdersForTelegramUser(
  telegramUserId: string | number,
  limit = 10,
  explicitDb?: Database.Database
): BotPackageOrderRow[] {
  const db = getBotDb(explicitDb);
  expireStaleBotReservations(db);
  const tgId = String(telegramUserId || '').trim();
  if (!/^\d{3,20}$/.test(tgId)) return [];
  return db
    .prepare(
      `SELECT * FROM bot_package_orders
       WHERE telegram_user_id = ?
       ORDER BY id DESC
       LIMIT ?`
    )
    .all(tgId, Math.max(1, Math.min(30, limit))) as BotPackageOrderRow[];
}

export function getBotOrderForTelegramUser(
  orderUid: string,
  telegramUserId: string | number,
  explicitDb?: Database.Database
): BotPackageOrderRow | null {
  const db = getBotDb(explicitDb);
  expireStaleBotReservations(db);
  const tgId = String(telegramUserId || '').trim();
  const row = db
    .prepare(
      `SELECT * FROM bot_package_orders
       WHERE order_uid = ? AND telegram_user_id = ?`
    )
    .get((orderUid || '').trim(), tgId) as BotPackageOrderRow | undefined;
  return row || null;
}

export function listBotPackageOrdersAdmin(
  filters: {
    status?: string;
    paymentMethod?: string;
    category?: string;
    q?: string;
    limit?: number;
  },
  explicitDb?: Database.Database
): BotPackageOrderRow[] {
  const db = getBotDb(explicitDb);
  expireStaleBotReservations(db);

  const clauses: string[] = [];
  const binds: unknown[] = [];

  if (filters.status && filters.status !== 'ALL') {
    clauses.push('payment_status = ?');
    binds.push(filters.status.trim().toUpperCase());
  }
  if (filters.paymentMethod && filters.paymentMethod !== 'ALL') {
    clauses.push('payment_method = ?');
    binds.push(filters.paymentMethod.trim().toUpperCase());
  }
  if (filters.category && filters.category !== 'ALL') {
    clauses.push('category = ?');
    binds.push(filters.category.trim().toUpperCase());
  }
  if (filters.q && filters.q.trim()) {
    const like = `%${filters.q.trim().toLowerCase()}%`;
    clauses.push(
      `(LOWER(order_uid) LIKE ? OR LOWER(telegram_user_id) LIKE ? OR LOWER(telegram_username) LIKE ? OR LOWER(payment_memo) LIKE ? OR LOWER(verified_tx_hash) LIKE ? OR LOWER(telegram_payment_charge_id) LIKE ?)`
    );
    binds.push(like, like, like, like, like, like);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = Math.max(1, Math.min(300, Number(filters.limit) || 150));

  return db
    .prepare(
      `SELECT * FROM bot_package_orders
       ${whereSql}
       ORDER BY id DESC
       LIMIT ?`
    )
    .all(...binds, limit) as BotPackageOrderRow[];
}

export function getBotOrderDetailAdmin(
  orderUid: string,
  explicitDb?: Database.Database
): { order: BotPackageOrderRow; events: BotOrderEventRow[] } | null {
  const db = getBotDb(explicitDb);
  expireStaleBotReservations(db);
  const order = db
    .prepare('SELECT * FROM bot_package_orders WHERE order_uid = ?')
    .get((orderUid || '').trim()) as BotPackageOrderRow | undefined;
  if (!order) return null;
  const events = db
    .prepare('SELECT * FROM bot_order_events WHERE order_id = ? ORDER BY id DESC')
    .all(order.id) as BotOrderEventRow[];
  return { order, events };
}

export function resolveBotOrderManualAdmin(
  input: {
    orderUid: string;
    action: 'DELIVER_VERIFIED_CODE' | 'MARK_FAILED_RELEASE_STOCK';
    note: string;
    adminUsername: string;
  },
  explicitDb?: Database.Database
): BotPackageOrderRow {
  const db = getBotDb(explicitDb);
  const cleanNote = (input.note || '').trim();
  if (!cleanNote || cleanNote.length < 3) {
    throw new BotPurchaseError('Audit resolution note (min 3 chars) is required.', 400, 'NOTE_REQUIRED');
  }

  return db.transaction(() => {
    const order = db
      .prepare('SELECT * FROM bot_package_orders WHERE order_uid = ?')
      .get((input.orderUid || '').trim()) as BotPackageOrderRow | undefined;
    if (!order) {
      throw new BotPurchaseError('Bot order not found.', 404, 'ORDER_NOT_FOUND');
    }
    if (order.delivery_status === 'DELIVERED') {
      throw new BotPurchaseError(
        'This order already has a delivered code.',
        409,
        'ALREADY_DELIVERED'
      );
    }

    const nowIso = new Date().toISOString();

    if (input.action === 'DELIVER_VERIFIED_CODE') {
      const proofRef = order.verified_tx_hash || order.telegram_payment_charge_id;
      if (!proofRef) {
        throw new BotPurchaseError(
          'Cannot deliver code without a verified TX hash or Telegram Stars charge ID.',
          400,
          'MISSING_PAYMENT_PROOF'
        );
      }

      let delivered: PackageCodeRow;
      if (order.reservation_status === 'RESERVED' && order.reserved_code_id) {
        delivered = completeReservedPackageCodeTx(db, {
          codeId: order.reserved_code_id,
          orderUid: order.order_uid,
          paymentMethod: order.payment_method,
          paymentReference: proofRef,
          telegramUserId: order.telegram_user_id,
          adminUsername: input.adminUsername,
          details: `Admin resolved ${order.order_uid}: ${cleanNote}`,
        });
      } else {
        delivered = deliverAvailablePackageCodeDirectTx(db, {
          section: order.section,
          packageRefKey: order.package_ref_key,
          orderUid: order.order_uid,
          paymentMethod: order.payment_method,
          paymentReference: proofRef,
          telegramUserId: order.telegram_user_id,
          adminUsername: input.adminUsername,
          details: `Admin assigned fresh code for ${order.order_uid}: ${cleanNote}`,
        });
      }

      db.prepare(
        `UPDATE bot_package_orders
         SET payment_status = 'CONFIRMED',
             reserved_code_id = ?,
             reserved_code_snapshot = ?,
             reservation_status = 'DELIVERED',
             delivery_status = 'DELIVERED',
             verification_note = ?,
             paid_at = COALESCE(paid_at, ?),
             delivered_at = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`
      ).run(
        delivered.id,
        delivered.code,
        `Resolved by ${input.adminUsername}: ${cleanNote}`,
        nowIso,
        nowIso,
        order.id
      );

      logBotOrderEvent(
        db,
        order.id,
        order.order_uid,
        'ADMIN_DELIVER_VERIFIED_CODE',
        `ADMIN:${input.adminUsername}`,
        cleanNote
      );
    } else {
      if (order.reserved_code_id && order.reservation_status === 'RESERVED') {
        releaseReservedPackageCodeTx(db, {
          codeId: order.reserved_code_id,
          orderUid: order.order_uid,
          reason: `Admin marked failed (${input.adminUsername}): ${cleanNote}`,
          adminUsername: input.adminUsername,
        });
      }
      db.prepare(
        `UPDATE bot_package_orders
         SET payment_status = 'FAILED',
             reservation_status = CASE WHEN reservation_status = 'RESERVED' THEN 'RELEASED' ELSE reservation_status END,
             delivery_status = 'RELEASED',
             verification_note = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`
      ).run(`Marked failed by ${input.adminUsername}: ${cleanNote}`, order.id);

      logBotOrderEvent(
        db,
        order.id,
        order.order_uid,
        'ADMIN_MARKED_FAILED',
        `ADMIN:${input.adminUsername}`,
        cleanNote
      );
    }

    return db.prepare('SELECT * FROM bot_package_orders WHERE id = ?').get(order.id) as BotPackageOrderRow;
  }).immediate();
}

// ============================================================
// TELEGRAM BOT ADMINISTRATOR AUTHENTICATION & SECURITY
// ============================================================

export function hashBotAdminActivationCode(rawCode: string): string {
  const clean = String(rawCode || '').trim();
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(clean, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyBotAdminActivationCode(candidate: string, storedHash: string): boolean {
  const cleanCandidate = String(candidate || '').trim();
  if (!cleanCandidate || !storedHash) return false;
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, saltHex, hashHex] = parts;
  if (!saltHex || !hashHex) return false;
  try {
    const derived = crypto.scryptSync(cleanCandidate, saltHex, 64);
    const expected = Buffer.from(hashHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function logBotAdminSecurityEvent(
  params: {
    telegramUserId?: string | number;
    telegramUsername?: string;
    eventType: string;
    details: string;
  },
  explicitDb?: Database.Database
): void {
  const db = getBotDb(explicitDb);
  db.prepare(
    `INSERT INTO bot_admin_security_events (telegram_user_id, telegram_username, event_type, details)
     VALUES (?, ?, ?, ?)`
  ).run(
    String(params.telegramUserId ?? '').slice(0, 32),
    String(params.telegramUsername ?? '').slice(0, 64),
    String(params.eventType || 'SECURITY_EVENT').slice(0, 64),
    String(params.details || '').slice(0, 350)
  );
}

export function listBotAdminSecurityEvents(
  limit = 30,
  explicitDb?: Database.Database
): BotAdminSecurityEventRow[] {
  const db = getBotDb(explicitDb);
  return db
    .prepare(
      `SELECT id, telegram_user_id, telegram_username, event_type, details, created_at
       FROM bot_admin_security_events
       ORDER BY id DESC
       LIMIT ?`
    )
    .all(Math.max(1, Math.min(100, Number(limit) || 30))) as BotAdminSecurityEventRow[];
}

export function isAuthorizedBotAdmin(
  telegramUserId: string | number,
  explicitDb?: Database.Database
): boolean {
  const cleanId = String(telegramUserId ?? '').trim();
  if (!/^\d{3,20}$/.test(cleanId)) return false;
  const db = getBotDb(explicitDb);
  const row = db
    .prepare(
      `SELECT primary_admin_telegram_id, admin_registration_locked
       FROM bot_purchase_settings WHERE id = 1`
    )
    .get() as
    | { primary_admin_telegram_id: string; admin_registration_locked: number }
    | undefined;

  if (!row || !row.primary_admin_telegram_id || !/^\d{3,20}$/.test(row.primary_admin_telegram_id)) {
    return false;
  }
  return timingSafeEqualStr(cleanId, row.primary_admin_telegram_id);
}

function getRateLimitBucket(
  db: Database.Database,
  rateKey: string,
  nowMs: number
): { failed_attempts: number; window_started_at_ms: number; locked_until_ms: number } {
  const row = db
    .prepare(
      `SELECT failed_attempts, window_started_at_ms, locked_until_ms
       FROM bot_admin_auth_rate_limits WHERE rate_key = ?`
    )
    .get(rateKey) as
    | { failed_attempts: number; window_started_at_ms: number; locked_until_ms: number }
    | undefined;
  if (!row) {
    return { failed_attempts: 0, window_started_at_ms: nowMs, locked_until_ms: 0 };
  }
  if (row.locked_until_ms > nowMs) {
    return row;
  }
  if (nowMs - row.window_started_at_ms > BOT_ADMIN_AUTH_WINDOW_MS) {
    return { failed_attempts: 0, window_started_at_ms: nowMs, locked_until_ms: 0 };
  }
  return row;
}

function recordFailedAdminAuthAttempt(
  db: Database.Database,
  rateKey: string,
  maxAttempts: number,
  nowMs: number
): { lockedUntilMs: number; attempts: number } {
  const bucket = getRateLimitBucket(db, rateKey, nowMs);
  const nextAttempts = bucket.failed_attempts + 1;
  const windowStart = bucket.window_started_at_ms || nowMs;
  const lockedUntil = nextAttempts >= maxAttempts ? nowMs + BOT_ADMIN_LOCKOUT_MS : 0;

  db.prepare(
    `INSERT INTO bot_admin_auth_rate_limits
       (rate_key, failed_attempts, window_started_at_ms, locked_until_ms, last_attempt_at_ms)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(rate_key) DO UPDATE SET
       failed_attempts = excluded.failed_attempts,
       window_started_at_ms = excluded.window_started_at_ms,
       locked_until_ms = excluded.locked_until_ms,
       last_attempt_at_ms = excluded.last_attempt_at_ms`
  ).run(rateKey, nextAttempts, windowStart, lockedUntil, nowMs);

  return { lockedUntilMs: lockedUntil, attempts: nextAttempts };
}

export type BotAdminAuthAttemptResult =
  | { outcome: 'AUTHORIZED_EXISTING' }
  | { outcome: 'REGISTERED_PRIMARY' }
  | { outcome: 'NEEDS_CODE' }
  | { outcome: 'INVALID_CODE'; remainingAttempts: number }
  | { outcome: 'LOCKED_OUT'; retryAfterSeconds: number }
  | { outcome: 'ALREADY_CLAIMED_REJECTED' };

export function attemptBotAdminRegistrationOrAuth(
  params: {
    telegramUserId: string | number;
    telegramUsername?: string;
    providedCode?: string;
  },
  explicitDb?: Database.Database
): BotAdminAuthAttemptResult {
  const db = getBotDb(explicitDb);
  const tgUserId = String(params.telegramUserId ?? '').trim();
  const tgUsername = String(params.telegramUsername || '').trim().slice(0, 64);
  const candidate = String(params.providedCode || '').trim();
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  if (!/^\d{3,20}$/.test(tgUserId)) {
    return { outcome: 'ALREADY_CLAIMED_REJECTED' };
  }

  return db.transaction(() => {
    const settings = db
      .prepare('SELECT * FROM bot_purchase_settings WHERE id = 1')
      .get() as BotPurchaseSettingsRow;

    const userRateKey = `tg:${tgUserId}`;
    const userBucket = getRateLimitBucket(db, userRateKey, nowMs);
    const globalBucket = getRateLimitBucket(db, '__GLOBAL__', nowMs);

    // 1. Primary admin already registered -> strict ID match ONLY (never authenticate by username)
    if (settings.primary_admin_telegram_id) {
      if (timingSafeEqualStr(tgUserId, settings.primary_admin_telegram_id)) {
        logBotAdminSecurityEvent(
          {
            telegramUserId: tgUserId,
            telegramUsername: tgUsername,
            eventType: 'ADMIN_MENU_ACCESS',
            details: 'Primary bot administrator opened admin menu via Telegram User ID match.',
          },
          db
        );
        return { outcome: 'AUTHORIZED_EXISTING' as const };
      }

      if (userBucket.locked_until_ms > nowMs) {
        return {
          outcome: 'LOCKED_OUT' as const,
          retryAfterSeconds: Math.max(1, Math.ceil((userBucket.locked_until_ms - nowMs) / 1000)),
        };
      }

      const failRec = recordFailedAdminAuthAttempt(db, userRateKey, BOT_ADMIN_MAX_ATTEMPTS, nowMs);
      logBotAdminSecurityEvent(
        {
          telegramUserId: tgUserId,
          telegramUsername: tgUsername,
          eventType: failRec.lockedUntilMs > nowMs ? 'ADMIN_RATE_LIMITED' : 'ADMIN_UNAUTHORIZED',
          details: `Unauthorized /admin access rejected while locked to primary admin (attempt #${failRec.attempts}).`,
        },
        db
      );
      if (failRec.lockedUntilMs > nowMs) {
        return {
          outcome: 'LOCKED_OUT' as const,
          retryAfterSeconds: Math.max(1, Math.ceil((failRec.lockedUntilMs - nowMs) / 1000)),
        };
      }
      return { outcome: 'ALREADY_CLAIMED_REJECTED' as const };
    }

    // 2. Check rate limits BEFORE activation code verification
    if (userBucket.locked_until_ms > nowMs) {
      return {
        outcome: 'LOCKED_OUT' as const,
        retryAfterSeconds: Math.max(1, Math.ceil((userBucket.locked_until_ms - nowMs) / 1000)),
      };
    }
    if (globalBucket.locked_until_ms > nowMs) {
      return {
        outcome: 'LOCKED_OUT' as const,
        retryAfterSeconds: Math.max(1, Math.ceil((globalBucket.locked_until_ms - nowMs) / 1000)),
      };
    }

    if (!candidate) {
      return { outcome: 'NEEDS_CODE' as const };
    }

    const codeValid = verifyBotAdminActivationCode(candidate, settings.admin_activation_code_hash);
    if (!codeValid) {
      const userFail = recordFailedAdminAuthAttempt(db, userRateKey, BOT_ADMIN_MAX_ATTEMPTS, nowMs);
      const globalFail = recordFailedAdminAuthAttempt(db, '__GLOBAL__', BOT_ADMIN_GLOBAL_MAX_ATTEMPTS, nowMs);
      const isLocked = userFail.lockedUntilMs > nowMs || globalFail.lockedUntilMs > nowMs;
      logBotAdminSecurityEvent(
        {
          telegramUserId: tgUserId,
          telegramUsername: tgUsername,
          eventType: isLocked ? 'ADMIN_RATE_LIMITED' : 'ADMIN_AUTH_FAILED',
          details: `Failed initial /admin activation attempt #${userFail.attempts} (activation code redacted).`,
        },
        db
      );
      if (isLocked) {
        const lockUntil = Math.max(userFail.lockedUntilMs, globalFail.lockedUntilMs);
        return {
          outcome: 'LOCKED_OUT' as const,
          retryAfterSeconds: Math.max(1, Math.ceil((lockUntil - nowMs) / 1000)),
        };
      }
      return {
        outcome: 'INVALID_CODE' as const,
        remainingAttempts: Math.max(0, BOT_ADMIN_MAX_ATTEMPTS - userFail.attempts),
      };
    }

    // 3. Atomic single-claim lock in SQLite so only ONE initial primary admin can ever register
    const claimRes = db
      .prepare(
        `UPDATE bot_purchase_settings
         SET primary_admin_telegram_id = ?,
             primary_admin_username = ?,
             primary_admin_registered_at = ?,
             admin_registration_locked = 1,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = 1
           AND primary_admin_telegram_id = ''
           AND admin_registration_locked = 0`
      )
      .run(tgUserId, tgUsername, nowIso);

    if (claimRes.changes !== 1) {
      logBotAdminSecurityEvent(
        {
          telegramUserId: tgUserId,
          telegramUsername: tgUsername,
          eventType: 'ADMIN_UNAUTHORIZED',
          details: 'Rejected concurrent initial admin claim after lock.',
        },
        db
      );
      return { outcome: 'ALREADY_CLAIMED_REJECTED' as const };
    }

    db.prepare('DELETE FROM bot_admin_auth_rate_limits WHERE rate_key IN (?, ?)').run(
      userRateKey,
      '__GLOBAL__'
    );
    logBotAdminSecurityEvent(
      {
        telegramUserId: tgUserId,
        telegramUsername: tgUsername,
        eventType: 'ADMIN_REGISTERED',
        details: `Telegram User ID ${tgUserId} registered and locked as the primary bot administrator.`,
      },
      db
    );

    return { outcome: 'REGISTERED_PRIMARY' as const };
  }).immediate();
}

export function rotateBotAdminActivationCode(
  params: { newCode: string; adminUsername: string },
  explicitDb?: Database.Database
): BotPurchaseSettingsPublic {
  const db = getBotDb(explicitDb);
  const cleanCode = String(params.newCode || '')
    .replace(/[\r\n\t\x00-\x1f]/g, '')
    .trim();
  if (cleanCode.length < 6 || cleanCode.length > 64) {
    throw new BotPurchaseError(
      'Activation code must be between 6 and 64 characters.',
      400,
      'INVALID_ACTIVATION_CODE'
    );
  }
  if (/\s/.test(cleanCode)) {
    throw new BotPurchaseError(
      'Activation code must not contain spaces.',
      400,
      'INVALID_ACTIVATION_CODE'
    );
  }

  const nextHash = hashBotAdminActivationCode(cleanCode);
  db.transaction(() => {
    db.prepare(
      `UPDATE bot_purchase_settings
       SET admin_activation_code_hash = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = 1`
    ).run(nextHash);

    db.prepare('DELETE FROM bot_admin_auth_rate_limits').run();

    logBotAdminSecurityEvent(
      {
        telegramUserId: 'WEB_ADMIN',
        telegramUsername: params.adminUsername,
        eventType: 'ADMIN_CODE_ROTATED',
        details: `Website administrator ${params.adminUsername} rotated the bot admin activation code.`,
      },
      db
    );
  }).immediate();

  return getBotPurchaseSettingsPublic(db);
}

export function resetBotPrimaryAdminRegistration(
  params: { adminUsername: string },
  explicitDb?: Database.Database
): BotPurchaseSettingsPublic {
  const db = getBotDb(explicitDb);
  db.transaction(() => {
    const prev = db
      .prepare('SELECT primary_admin_telegram_id FROM bot_purchase_settings WHERE id = 1')
      .get() as { primary_admin_telegram_id?: string } | undefined;

    db.prepare(
      `UPDATE bot_purchase_settings
       SET primary_admin_telegram_id = '',
           primary_admin_username = '',
           primary_admin_registered_at = NULL,
           admin_registration_locked = 0,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = 1`
    ).run();

    db.prepare('DELETE FROM bot_admin_auth_rate_limits').run();

    logBotAdminSecurityEvent(
      {
        telegramUserId: prev?.primary_admin_telegram_id || '',
        telegramUsername: params.adminUsername,
        eventType: 'ADMIN_PRIMARY_RESET_BY_WEB',
        details: `Website administrator ${params.adminUsername} cleared the locked primary Telegram bot administrator so a new primary admin can register.`,
      },
      db
    );
  }).immediate();

  return getBotPurchaseSettingsPublic(db);
}

export function toggleBotFlagByAuthorizedBotAdmin(
  params: {
    telegramUserId: string | number;
    telegramUsername?: string;
    action:
      | { kind: 'BOT_ENABLED' }
      | { kind: 'CATEGORY'; category: BotOrderCategory }
      | { kind: 'PAYMENT'; method: BotPaymentMethod };
  },
  explicitDb?: Database.Database
): BotPurchaseSettingsPublic {
  const db = getBotDb(explicitDb);
  if (!isAuthorizedBotAdmin(params.telegramUserId, db)) {
    throw new BotPurchaseError('Unauthorized bot administrator.', 403, 'BOT_ADMIN_UNAUTHORIZED');
  }

  const current = db
    .prepare('SELECT * FROM bot_purchase_settings WHERE id = 1')
    .get() as BotPurchaseSettingsRow;

  let colName = '';
  let nextVal = 0;
  let actionLabel = '';

  if (params.action.kind === 'BOT_ENABLED') {
    colName = 'bot_enabled';
    nextVal = current.bot_enabled === 1 ? 0 : 1;
    if (nextVal === 1 && !decryptSecret(current.bot_token_enc)) {
      throw new BotPurchaseError('Bot token missing.', 400, 'BOT_TOKEN_REQUIRED');
    }
    actionLabel = `Toggled bot_enabled -> ${nextVal === 1 ? 'ENABLED' : 'PAUSED'}`;
  } else if (params.action.kind === 'CATEGORY') {
    if (params.action.category === 'STARS') {
      colName = 'stars_packages_enabled';
      nextVal = current.stars_packages_enabled === 1 ? 0 : 1;
    } else if (params.action.category === 'USDT') {
      colName = 'usdt_packages_enabled';
      nextVal = current.usdt_packages_enabled === 1 ? 0 : 1;
    } else if (params.action.category === 'GRAM') {
      colName = 'gram_packages_enabled';
      nextVal = current.gram_packages_enabled === 1 ? 0 : 1;
    } else {
      colName = 'vip_access_enabled';
      nextVal = current.vip_access_enabled === 1 ? 0 : 1;
    }
    actionLabel = `Toggled ${params.action.category} category -> ${nextVal === 1 ? 'ON' : 'OFF'}`;
  } else {
    if (params.action.method === 'TELEGRAM_STARS') {
      colName = 'telegram_stars_payment_enabled';
      nextVal = current.telegram_stars_payment_enabled === 1 ? 0 : 1;
    } else if (params.action.method === 'USDT_TRC20') {
      colName = 'usdt_payment_enabled';
      nextVal = current.usdt_payment_enabled === 1 ? 0 : 1;
    } else {
      colName = 'gram_payment_enabled';
      nextVal = current.gram_payment_enabled === 1 ? 0 : 1;
    }
    actionLabel = `Toggled payment method ${params.action.method} -> ${nextVal === 1 ? 'ON' : 'OFF'}`;
  }

  db.prepare(
    `UPDATE bot_purchase_settings SET ${colName} = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1`
  ).run(nextVal);

  logBotAdminSecurityEvent(
    {
      telegramUserId: params.telegramUserId,
      telegramUsername: params.telegramUsername,
      eventType: 'ADMIN_CONFIG_CHANGE',
      details: actionLabel,
    },
    db
  );

  return getBotPurchaseSettingsPublic(db);
}

export function getBotAdminInventoryBreakdown(explicitDb?: Database.Database) {
  const db = getBotDb(explicitDb);
  expireStaleBotReservations(db);

  const sectionRows = db
    .prepare(
      `SELECT section,
              COALESCE(SUM(CASE WHEN status = 'AVAILABLE' THEN 1 ELSE 0 END), 0) as available_cnt,
              COALESCE(SUM(CASE WHEN status = 'RESERVED' THEN 1 ELSE 0 END), 0) as reserved_cnt,
              COALESCE(SUM(CASE WHEN status = 'DELIVERED' THEN 1 ELSE 0 END), 0) as delivered_cnt,
              COALESCE(SUM(CASE WHEN status = 'REDEEMED' THEN 1 ELSE 0 END), 0) as redeemed_cnt,
              COALESCE(SUM(CASE WHEN status = 'DISABLED' THEN 1 ELSE 0 END), 0) as disabled_cnt
       FROM package_codes
       WHERE section IN ('STARS', 'USDT', 'VIP_ACCESS')
       GROUP BY section`
    )
    .all() as Array<{
    section: string;
    available_cnt: number;
    reserved_cnt: number;
    delivered_cnt: number;
    redeemed_cnt: number;
    disabled_cnt: number;
  }>;

  const packageRows = db
    .prepare(
      `SELECT section, package_ref_key, MAX(package_label_snapshot) as label,
              COALESCE(SUM(CASE WHEN status = 'AVAILABLE' THEN 1 ELSE 0 END), 0) as available_cnt,
              COALESCE(SUM(CASE WHEN status = 'RESERVED' THEN 1 ELSE 0 END), 0) as reserved_cnt,
              COALESCE(SUM(CASE WHEN status IN ('DELIVERED', 'REDEEMED') THEN 1 ELSE 0 END), 0) as delivered_cnt
       FROM package_codes
       WHERE section IN ('STARS', 'USDT', 'VIP_ACCESS')
       GROUP BY section, package_ref_key
       ORDER BY section ASC, package_ref_key ASC`
    )
    .all() as Array<{
    section: string;
    package_ref_key: string;
    label: string;
    available_cnt: number;
    reserved_cnt: number;
    delivered_cnt: number;
  }>;

  return { sectionRows, packageRows };
}

export function getBotAdminSalesStatistics(explicitDb?: Database.Database) {
  const db = getBotDb(explicitDb);
  expireStaleBotReservations(db);

  const summary = db
    .prepare(
      `SELECT
         COUNT(*) as total_orders,
         COALESCE(SUM(CASE WHEN payment_status = 'CONFIRMED' THEN 1 ELSE 0 END), 0) as confirmed_orders,
         COALESCE(SUM(CASE WHEN payment_status = 'PENDING' THEN 1 ELSE 0 END), 0) as pending_orders,
         COALESCE(SUM(CASE WHEN payment_status = 'EXPIRED' THEN 1 ELSE 0 END), 0) as expired_orders,
         COALESCE(SUM(CASE WHEN payment_status IN ('MANUAL_REVIEW', 'UNDERPAID', 'OVERPAID') THEN 1 ELSE 0 END), 0) as attention_orders,
         COALESCE(SUM(CASE WHEN payment_status = 'CONFIRMED' AND payment_method = 'TELEGRAM_STARS' THEN expected_stars_amount ELSE 0 END), 0) as stars_revenue_xtr,
         COALESCE(SUM(CASE WHEN payment_status = 'CONFIRMED' AND payment_method = 'USDT_TRC20' THEN usd_amount ELSE 0 END), 0) as usdt_revenue_usd,
         COALESCE(SUM(CASE WHEN payment_status = 'CONFIRMED' AND payment_method = 'GRAM_TON' THEN usd_amount ELSE 0 END), 0) as gram_revenue_usd,
         COALESCE(SUM(CASE WHEN payment_status = 'CONFIRMED' THEN usd_amount ELSE 0 END), 0) as total_usd_value,
         COALESCE(SUM(CASE WHEN created_at >= datetime('now', '-24 hours') THEN 1 ELSE 0 END), 0) as orders_24h,
         COALESCE(SUM(CASE WHEN payment_status = 'CONFIRMED' AND created_at >= datetime('now', '-24 hours') THEN 1 ELSE 0 END), 0) as confirmed_24h
       FROM bot_package_orders`
    )
    .get() as {
    total_orders: number;
    confirmed_orders: number;
    pending_orders: number;
    expired_orders: number;
    attention_orders: number;
    stars_revenue_xtr: number;
    usdt_revenue_usd: number;
    gram_revenue_usd: number;
    total_usd_value: number;
    orders_24h: number;
    confirmed_24h: number;
  };

  return summary;
}

