import crypto from 'crypto';
import type Database from 'better-sqlite3';
import { getDb } from './db.ts';
import { ensureBalanceTables } from './balanceDb.ts';
import { decryptSecret, encryptSecret, maskSecretHint } from './security.ts';

export type PackageCodeSection = 'STARS' | 'USDT' | 'VIP_ACCESS' | 'FREE_ACCESS';
export type PackageAutoGenSection = 'STARS' | 'USDT' | 'VIP_ACCESS';
export type PackageCodeStatus =
  | 'AVAILABLE'
  | 'RESERVED'
  | 'SOLD'
  | 'DELIVERED'
  | 'REDEEMED'
  | 'EXPIRED'
  | 'DISABLED';
export type PackageAutoGenStatus =
  | 'IDLE'
  | 'GENERATED'
  | 'AT_TARGET'
  | 'PACKAGE_DISABLED'
  | 'ERROR';
export type UsdtRoundingMode = 'EXACT_2DP' | 'FLOOR' | 'ROUND';
export type AppConnectionStatus = 'NOT_CONNECTED' | 'CONNECTED' | 'ERROR';

export const VIP_ACCESS_OPTION_DEFINITIONS = [
  {
    key: 'VIP_200_STARS',
    label: 'VIP ACCESS — 200 Telegram Stars',
    paymentMethod: 'TELEGRAM_STARS',
    defaultAmountLabel: '200 Telegram Stars',
  },
  {
    key: 'VIP_USDT_2_55',
    label: 'VIP ACCESS — $2.55 USD (USDT)',
    paymentMethod: 'USDT',
    defaultAmountLabel: '$2.55 USD',
  },
] as const;

export const FREE_ACCESS_REF_KEY = 'FREE_APP_REGISTRATION';

export class PackageCodesError extends Error {
  statusCode: number;
  code: string;

  constructor(message: string, statusCode = 400, code = 'PACKAGE_CODES_ERROR') {
    super(message);
    this.name = 'PackageCodesError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface PackageCodeSettingsRow {
  id: number;
  stars_unit_amount: number;
  usd_per_stars_unit: number;
  usdt_rounding_mode: UsdtRoundingMode;
  vip_stars_price: number;
  vip_usdt_price: number;
  free_store_app_verification_enabled: number;
  free_app_code_ttl_minutes: number;
  updated_at: string;
}

export interface UsdtPackageRow {
  id: number;
  package_code: string;
  name: string;
  usdt_amount: number;
  is_active: number;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface PackageCodeBatchRow {
  id: number;
  batch_uid: string;
  section: PackageCodeSection;
  package_ref_key: string;
  package_label_snapshot: string;
  code_count: number;
  note: string;
  created_by_admin: string;
  created_at: string;
}

export interface PackageCodeRow {
  id: number;
  section: PackageCodeSection;
  package_ref_key: string;
  package_label_snapshot: string;
  batch_id: number | null;
  code: string;
  code_norm: string;
  code_hash: string;
  status: PackageCodeStatus;
  payment_method: string;
  payment_reference: string;
  assigned_customer_id: number | null;
  assigned_customer_code: string;
  telegram_user_id: string;
  credit_balance_value?: number;
  generation_source?: string;
  reserved_at: string | null;
  delivered_at: string | null;
  redeemed_at: string | null;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface PackageCodeHistoryRow {
  id: number;
  code_id: number | null;
  section: string;
  package_ref_key: string;
  batch_id: number | null;
  action: string;
  customer_id: number | null;
  customer_code: string;
  telegram_user_id: string;
  payment_method: string;
  payment_reference: string;
  admin_username: string;
  details: string;
  created_at: string;
}

export interface AppConnectionPublicRow {
  api_base_url: string;
  has_api_secret: boolean;
  api_secret_hint: string;
  connection_status: AppConnectionStatus;
  auto_sync_enabled: boolean;
  last_sync_at: string | null;
  last_error: string;
  updated_at: string;
}

export interface FreeAppRegistrationCodeRow {
  id: number;
  code_id: number | null;
  code_hash: string;
  code_hint: string;
  code_source: 'FUTURE_APP' | 'ADMIN_BATCH';
  telegram_user_id: string;
  status: 'AVAILABLE' | 'RESERVED' | 'REDEEMED' | 'EXPIRED' | 'DISABLED';
  expires_at: string;
  created_at: string;
  redeemed_at: string | null;
  resulting_free_user_id: number | null;
  resulting_free_user_code: string;
  note: string;
}

export interface SectionInventoryStats {
  total: number;
  available: number;
  reserved: number;
  delivered: number;
  redeemed: number;
  expired: number;
  disabled: number;
}

export interface PackageAutoGenerationSettingRow {
  id: number;
  section: PackageAutoGenSection;
  package_ref_key: string;
  auto_generate_enabled: number;
  target_available_count: number;
  last_generated_at: string | null;
  last_generation_status: PackageAutoGenStatus;
  last_generation_note: string;
  created_at: string;
  updated_at: string;
}

export interface PackageCodeGenerationLogRow {
  id: number;
  section: PackageAutoGenSection;
  package_ref_key: string;
  package_label_snapshot: string;
  trigger_reason: string;
  previous_available_count: number;
  target_count: number;
  generated_count: number;
  available_after_count: number;
  status: string;
  note: string;
  created_at: string;
}

export interface PerPackageInventoryStat {
  section: PackageAutoGenSection;
  package_ref_key: string;
  package_label: string;
  is_active: boolean;
  available: number;
  reserved: number;
  sold_delivered: number;
  redeemed: number;
  disabled: number;
  auto_generate_enabled: boolean;
  target_available_count: number;
  last_generated_at: string | null;
  last_generation_status: PackageAutoGenStatus;
  last_generation_note: string;
}

const initializedDbs = new WeakSet<Database.Database>();

export function normalizeCodeValue(raw: string): string {
  return (raw || '').trim().toUpperCase();
}

export function hashCodeValue(rawNormalized: string): string {
  return crypto.createHash('sha256').update(normalizeCodeValue(rawNormalized), 'utf8').digest('hex');
}

export function sanitizeCodeInput(raw: unknown, minLen = 4, maxLen = 128): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed.length < minLen || trimmed.length > maxLen) return null;
  if (/[\r\n\t\x00-\x1f]/.test(trimmed)) return null;
  return trimmed;
}

export function validateNumericTelegramUserId(raw: unknown): string | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const cleaned = String(raw).trim();
  if (!/^\d{3,20}$/.test(cleaned)) return null;
  return cleaned;
}

export function maskTelegramId(raw: string): string {
  const s = (raw || '').trim();
  if (!s) return '';
  if (s.length <= 4) return '••••';
  return `${s.slice(0, 2)}••••${s.slice(-2)}`;
}

export function generateSecureAppRegistrationCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const part = (len: number) => {
    const bytes = crypto.randomBytes(len);
    let out = '';
    for (let i = 0; i < len; i++) {
      out += alphabet[bytes[i] % alphabet.length];
    }
    return out;
  };
  return `FSAPP-${part(4)}-${part(4)}-${part(4)}`;
}

export function computeWebsiteStarsFromUsdt(
  usdtAmount: number,
  starsUnitAmount = 100,
  usdPerStarsUnit = 1.6,
  roundingMode: UsdtRoundingMode = 'EXACT_2DP'
): number {
  if (!Number.isFinite(usdtAmount) || usdtAmount <= 0) return 0;
  if (!Number.isFinite(starsUnitAmount) || starsUnitAmount <= 0) return 0;
  if (!Number.isFinite(usdPerStarsUnit) || usdPerStarsUnit <= 0) return 0;
  const rawStars = (usdtAmount / usdPerStarsUnit) * starsUnitAmount;
  if (roundingMode === 'FLOOR') {
    return Math.floor(rawStars);
  }
  if (roundingMode === 'ROUND') {
    return Math.round(rawStars);
  }
  return Math.round((rawStars + Number.EPSILON) * 100) / 100;
}

export function ensurePackageCodesTables(db: Database.Database): void {
  if (initializedDbs.has(db)) return;

  db.exec(`
    CREATE TABLE IF NOT EXISTS package_code_settings (
      id INTEGER PRIMARY KEY CHECK(id = 1),
      stars_unit_amount INTEGER NOT NULL DEFAULT 100,
      usd_per_stars_unit REAL NOT NULL DEFAULT 1.60,
      usdt_rounding_mode TEXT NOT NULL DEFAULT 'EXACT_2DP'
        CHECK(usdt_rounding_mode IN ('EXACT_2DP', 'FLOOR', 'ROUND')),
      vip_stars_price INTEGER NOT NULL DEFAULT 200,
      vip_usdt_price REAL NOT NULL DEFAULT 2.55,
      free_store_app_verification_enabled INTEGER NOT NULL DEFAULT 0
        CHECK(free_store_app_verification_enabled IN (0, 1)),
      free_app_code_ttl_minutes INTEGER NOT NULL DEFAULT 30,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS usdt_packages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      package_code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      usdt_amount REAL NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0, 1)),
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS package_code_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_uid TEXT NOT NULL UNIQUE,
      section TEXT NOT NULL CHECK(section IN ('STARS', 'USDT', 'VIP_ACCESS', 'FREE_ACCESS')),
      package_ref_key TEXT NOT NULL,
      package_label_snapshot TEXT NOT NULL,
      code_count INTEGER NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      created_by_admin TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_pkg_batches_section
      ON package_code_batches(section, created_at DESC);

    CREATE TABLE IF NOT EXISTS package_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      section TEXT NOT NULL CHECK(section IN ('STARS', 'USDT', 'VIP_ACCESS', 'FREE_ACCESS')),
      package_ref_key TEXT NOT NULL,
      package_label_snapshot TEXT NOT NULL,
      batch_id INTEGER REFERENCES package_code_batches(id) ON DELETE SET NULL,
      code TEXT NOT NULL,
      code_norm TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'AVAILABLE'
        CHECK(status IN ('AVAILABLE', 'RESERVED', 'SOLD', 'DELIVERED', 'REDEEMED', 'EXPIRED', 'DISABLED')),
      payment_method TEXT NOT NULL DEFAULT '',
      payment_reference TEXT NOT NULL DEFAULT '',
      assigned_customer_id INTEGER,
      assigned_customer_code TEXT NOT NULL DEFAULT '',
      telegram_user_id TEXT NOT NULL DEFAULT '',
      reserved_at TEXT,
      delivered_at TEXT,
      redeemed_at TEXT,
      expires_at TEXT,
      reserved_channel TEXT NOT NULL DEFAULT '',
      reserved_order_uid TEXT NOT NULL DEFAULT '',
      credit_balance_value REAL NOT NULL DEFAULT 0,
      generation_source TEXT NOT NULL DEFAULT 'MANUAL',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(section, code_norm)
    );
    CREATE INDEX IF NOT EXISTS idx_pkg_codes_lookup
      ON package_codes(section, package_ref_key, status);
    CREATE INDEX IF NOT EXISTS idx_pkg_codes_hash
      ON package_codes(code_hash);
    CREATE INDEX IF NOT EXISTS idx_pkg_codes_payment_ref
      ON package_codes(section, payment_reference);

    CREATE TABLE IF NOT EXISTS package_auto_generation_settings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      section TEXT NOT NULL CHECK(section IN ('STARS', 'USDT', 'VIP_ACCESS')),
      package_ref_key TEXT NOT NULL,
      auto_generate_enabled INTEGER NOT NULL DEFAULT 0 CHECK(auto_generate_enabled IN (0, 1)),
      target_available_count INTEGER NOT NULL DEFAULT 0 CHECK(target_available_count >= 0),
      last_generated_at TEXT,
      last_generation_status TEXT NOT NULL DEFAULT 'IDLE'
        CHECK(last_generation_status IN ('IDLE', 'GENERATED', 'AT_TARGET', 'PACKAGE_DISABLED', 'ERROR')),
      last_generation_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(section, package_ref_key)
    );

    CREATE TABLE IF NOT EXISTS package_code_generation_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      section TEXT NOT NULL CHECK(section IN ('STARS', 'USDT', 'VIP_ACCESS')),
      package_ref_key TEXT NOT NULL,
      package_label_snapshot TEXT NOT NULL DEFAULT '',
      trigger_reason TEXT NOT NULL,
      previous_available_count INTEGER NOT NULL DEFAULT 0,
      target_count INTEGER NOT NULL DEFAULT 0,
      generated_count INTEGER NOT NULL DEFAULT 0,
      available_after_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_pkg_gen_logs_sec
      ON package_code_generation_logs(section, package_ref_key, id DESC);

    CREATE TABLE IF NOT EXISTS package_code_delivery_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code_id INTEGER REFERENCES package_codes(id) ON DELETE SET NULL,
      section TEXT NOT NULL,
      package_ref_key TEXT NOT NULL,
      batch_id INTEGER,
      action TEXT NOT NULL,
      customer_id INTEGER,
      customer_code TEXT NOT NULL DEFAULT '',
      telegram_user_id TEXT NOT NULL DEFAULT '',
      payment_method TEXT NOT NULL DEFAULT '',
      payment_reference TEXT NOT NULL DEFAULT '',
      admin_username TEXT NOT NULL DEFAULT '',
      details TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_pkg_history_section
      ON package_code_delivery_history(section, created_at DESC);

    CREATE TABLE IF NOT EXISTS app_connection_settings (
      id INTEGER PRIMARY KEY CHECK(id = 1),
      api_base_url TEXT NOT NULL DEFAULT '',
      api_secret_enc TEXT NOT NULL DEFAULT '',
      api_secret_hint TEXT NOT NULL DEFAULT '',
      connection_status TEXT NOT NULL DEFAULT 'NOT_CONNECTED'
        CHECK(connection_status IN ('NOT_CONNECTED', 'CONNECTED', 'ERROR')),
      auto_sync_enabled INTEGER NOT NULL DEFAULT 0 CHECK(auto_sync_enabled IN (0, 1)),
      last_sync_at TEXT,
      last_error TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS app_connection_nonces (
      nonce TEXT PRIMARY KEY,
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS free_app_registration_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code_id INTEGER REFERENCES package_codes(id) ON DELETE SET NULL,
      code_hash TEXT NOT NULL UNIQUE,
      code_hint TEXT NOT NULL,
      code_source TEXT NOT NULL DEFAULT 'ADMIN_BATCH'
        CHECK(code_source IN ('FUTURE_APP', 'ADMIN_BATCH')),
      telegram_user_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'AVAILABLE'
        CHECK(status IN ('AVAILABLE', 'RESERVED', 'REDEEMED', 'EXPIRED', 'DISABLED')),
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      redeemed_at TEXT,
      resulting_free_user_id INTEGER,
      resulting_free_user_code TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_free_app_codes_tg
      ON free_app_registration_codes(telegram_user_id, status);
  `);

  // Lossless migration: add 'SOLD' CHECK status and credit_balance_value / generation_source if older schema
  const pkgTableRow = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'package_codes'")
    .get() as { sql: string } | undefined;
  const pkgTableSql = pkgTableRow?.sql || '';
  if (pkgTableSql && !pkgTableSql.includes("'SOLD'")) {
    const prevFk = (db.pragma('foreign_keys', { simple: true }) as number) === 1;
    if (prevFk) db.pragma('foreign_keys = OFF');
    try {
      const migratePkgTx = db.transaction(() => {
        const existingCols = new Set(
          (db.prepare('PRAGMA table_info(package_codes)').all() as { name: string }[]).map((c) => c.name)
        );
        const selReservedChannel = existingCols.has('reserved_channel') ? 'reserved_channel' : "''";
        const selReservedOrderUid = existingCols.has('reserved_order_uid') ? 'reserved_order_uid' : "''";
        const selCreditVal = existingCols.has('credit_balance_value') ? 'credit_balance_value' : '0';
        const selGenSource = existingCols.has('generation_source') ? 'generation_source' : "'MANUAL'";

        db.exec(`
          CREATE TABLE package_codes_v2 (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            section TEXT NOT NULL CHECK(section IN ('STARS', 'USDT', 'VIP_ACCESS', 'FREE_ACCESS')),
            package_ref_key TEXT NOT NULL,
            package_label_snapshot TEXT NOT NULL,
            batch_id INTEGER REFERENCES package_code_batches(id) ON DELETE SET NULL,
            code TEXT NOT NULL,
            code_norm TEXT NOT NULL,
            code_hash TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'AVAILABLE'
              CHECK(status IN ('AVAILABLE', 'RESERVED', 'SOLD', 'DELIVERED', 'REDEEMED', 'EXPIRED', 'DISABLED')),
            payment_method TEXT NOT NULL DEFAULT '',
            payment_reference TEXT NOT NULL DEFAULT '',
            assigned_customer_id INTEGER,
            assigned_customer_code TEXT NOT NULL DEFAULT '',
            telegram_user_id TEXT NOT NULL DEFAULT '',
            reserved_at TEXT,
            delivered_at TEXT,
            redeemed_at TEXT,
            expires_at TEXT,
            reserved_channel TEXT NOT NULL DEFAULT '',
            reserved_order_uid TEXT NOT NULL DEFAULT '',
            credit_balance_value REAL NOT NULL DEFAULT 0,
            generation_source TEXT NOT NULL DEFAULT 'MANUAL',
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(section, code_norm)
          );
          INSERT INTO package_codes_v2 (
            id, section, package_ref_key, package_label_snapshot, batch_id,
            code, code_norm, code_hash, status, payment_method, payment_reference,
            assigned_customer_id, assigned_customer_code, telegram_user_id,
            reserved_at, delivered_at, redeemed_at, expires_at,
            reserved_channel, reserved_order_uid, credit_balance_value, generation_source,
            created_at, updated_at
          )
          SELECT
            id, section, package_ref_key, package_label_snapshot, batch_id,
            code, code_norm, code_hash, status, payment_method, payment_reference,
            assigned_customer_id, assigned_customer_code, telegram_user_id,
            reserved_at, delivered_at, redeemed_at, expires_at,
            ${selReservedChannel}, ${selReservedOrderUid}, ${selCreditVal}, ${selGenSource},
            created_at, updated_at
          FROM package_codes;
          DROP TABLE package_codes;
          ALTER TABLE package_codes_v2 RENAME TO package_codes;
          CREATE INDEX IF NOT EXISTS idx_pkg_codes_lookup
            ON package_codes(section, package_ref_key, status);
          CREATE INDEX IF NOT EXISTS idx_pkg_codes_hash
            ON package_codes(code_hash);
          CREATE INDEX IF NOT EXISTS idx_pkg_codes_payment_ref
            ON package_codes(section, payment_reference);
          CREATE INDEX IF NOT EXISTS idx_pkg_codes_reserved_order
            ON package_codes(reserved_channel, reserved_order_uid);
        `);
      });
      migratePkgTx.immediate();
    } finally {
      if (prevFk) db.pragma('foreign_keys = ON');
    }
  } else {
    const pkgCols = db.prepare('PRAGMA table_info(package_codes)').all() as { name: string }[];
    const pkgColNames = new Set(pkgCols.map((c) => c.name));
    if (!pkgColNames.has('reserved_channel')) {
      db.exec(`ALTER TABLE package_codes ADD COLUMN reserved_channel TEXT NOT NULL DEFAULT ''`);
    }
    if (!pkgColNames.has('reserved_order_uid')) {
      db.exec(`ALTER TABLE package_codes ADD COLUMN reserved_order_uid TEXT NOT NULL DEFAULT ''`);
    }
    if (!pkgColNames.has('credit_balance_value')) {
      db.exec(`ALTER TABLE package_codes ADD COLUMN credit_balance_value REAL NOT NULL DEFAULT 0`);
    }
    if (!pkgColNames.has('generation_source')) {
      db.exec(`ALTER TABLE package_codes ADD COLUMN generation_source TEXT NOT NULL DEFAULT 'MANUAL'`);
    }
    db.exec(
      `CREATE INDEX IF NOT EXISTS idx_pkg_codes_reserved_order
       ON package_codes(reserved_channel, reserved_order_uid)`
    );
  }

  db.prepare(
    `INSERT OR IGNORE INTO package_code_settings
     (id, stars_unit_amount, usd_per_stars_unit, usdt_rounding_mode, vip_stars_price, vip_usdt_price,
      free_store_app_verification_enabled, free_app_code_ttl_minutes)
     VALUES (1, 100, 1.60, 'EXACT_2DP', 200, 2.55, 0, 30)`
  ).run();

  db.prepare(
    `INSERT OR IGNORE INTO app_connection_settings
     (id, api_base_url, api_secret_enc, api_secret_hint, connection_status, auto_sync_enabled, last_error)
     VALUES (1, '', '', '', 'NOT_CONNECTED', 0, '')`
  ).run();

  const usdtCount = (
    db.prepare('SELECT COUNT(*) as cnt FROM usdt_packages').get() as { cnt: number }
  ).cnt;
  if (usdtCount === 0) {
    const defaults = [
      { code: 'USDT_5', name: '$5 USDT Package', amount: 5, sort: 1 },
      { code: 'USDT_10', name: '$10 USDT Package', amount: 10, sort: 2 },
      { code: 'USDT_20', name: '$20 USDT Package', amount: 20, sort: 3 },
      { code: 'USDT_50', name: '$50 USDT Package', amount: 50, sort: 4 },
      { code: 'USDT_100', name: '$100 USDT Package', amount: 100, sort: 5 },
    ];
    const insertUsdt = db.prepare(
      `INSERT INTO usdt_packages (package_code, name, usdt_amount, is_active, sort_order)
       VALUES (?, ?, ?, 1, ?)`
    );
    const seedTx = db.transaction(() => {
      for (const item of defaults) {
        insertUsdt.run(item.code, item.name, item.amount, item.sort);
      }
    });
    seedTx();
  }

  initializedDbs.add(db);
}

function getPkgDb(explicitDb?: Database.Database): Database.Database {
  const db = explicitDb || getDb();
  ensurePackageCodesTables(db);
  return db;
}

export function getPackageCodeSettings(explicitDb?: Database.Database): PackageCodeSettingsRow {
  const db = getPkgDb(explicitDb);
  return db.prepare('SELECT * FROM package_code_settings WHERE id = 1').get() as PackageCodeSettingsRow;
}

export function getFreeStoreAppVerificationRequired(explicitDb?: Database.Database): boolean {
  const settings = getPackageCodeSettings(explicitDb);
  return settings.free_store_app_verification_enabled === 1;
}

export function setFreeStoreAppVerificationEnabled(
  enabled: boolean,
  explicitDb?: Database.Database
): PackageCodeSettingsRow {
  const db = getPkgDb(explicitDb);
  db.prepare(
    `UPDATE package_code_settings
     SET free_store_app_verification_enabled = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = 1`
  ).run(enabled ? 1 : 0);
  return getPackageCodeSettings(db);
}

export function updatePackageCodeSettings(
  input: {
    stars_unit_amount?: number;
    usd_per_stars_unit?: number;
    usdt_rounding_mode?: UsdtRoundingMode;
    vip_stars_price?: number;
    vip_usdt_price?: number;
    free_app_code_ttl_minutes?: number;
  },
  explicitDb?: Database.Database
): PackageCodeSettingsRow {
  const db = getPkgDb(explicitDb);
  const current = getPackageCodeSettings(db);

  const starsUnitAmount =
    input.stars_unit_amount !== undefined
      ? Number(input.stars_unit_amount)
      : current.stars_unit_amount;
  const usdPerStarsUnit =
    input.usd_per_stars_unit !== undefined
      ? Number(input.usd_per_stars_unit)
      : current.usd_per_stars_unit;
  const roundingMode = input.usdt_rounding_mode ?? current.usdt_rounding_mode;
  const vipStarsPrice =
    input.vip_stars_price !== undefined ? Number(input.vip_stars_price) : current.vip_stars_price;
  const vipUsdtPrice =
    input.vip_usdt_price !== undefined ? Number(input.vip_usdt_price) : current.vip_usdt_price;
  const ttlMinutes =
    input.free_app_code_ttl_minutes !== undefined
      ? Number(input.free_app_code_ttl_minutes)
      : current.free_app_code_ttl_minutes;

  if (!Number.isInteger(starsUnitAmount) || starsUnitAmount <= 0 || starsUnitAmount > 100000) {
    throw new PackageCodesError('Stars unit amount must be a positive integer.', 400, 'INVALID_SETTINGS');
  }
  if (!Number.isFinite(usdPerStarsUnit) || usdPerStarsUnit <= 0 || usdPerStarsUnit > 10000) {
    throw new PackageCodesError('USD per Stars unit must be greater than 0.', 400, 'INVALID_SETTINGS');
  }
  if (roundingMode !== 'EXACT_2DP' && roundingMode !== 'FLOOR' && roundingMode !== 'ROUND') {
    throw new PackageCodesError('Invalid rounding mode.', 400, 'INVALID_SETTINGS');
  }
  if (!Number.isInteger(vipStarsPrice) || vipStarsPrice <= 0 || vipStarsPrice > 1000000) {
    throw new PackageCodesError('VIP Telegram Stars price must be a positive integer.', 400, 'INVALID_SETTINGS');
  }
  if (!Number.isFinite(vipUsdtPrice) || vipUsdtPrice <= 0 || vipUsdtPrice > 100000) {
    throw new PackageCodesError('VIP USDT price must be greater than 0.', 400, 'INVALID_SETTINGS');
  }
  if (!Number.isInteger(ttlMinutes) || ttlMinutes < 1 || ttlMinutes > 1440) {
    throw new PackageCodesError('Code expiration minutes must be between 1 and 1440.', 400, 'INVALID_SETTINGS');
  }

  db.prepare(
    `UPDATE package_code_settings
     SET stars_unit_amount = ?,
         usd_per_stars_unit = ?,
         usdt_rounding_mode = ?,
         vip_stars_price = ?,
         vip_usdt_price = ?,
         free_app_code_ttl_minutes = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = 1`
  ).run(
    starsUnitAmount,
    Math.round(usdPerStarsUnit * 10000) / 10000,
    roundingMode,
    vipStarsPrice,
    Math.round(vipUsdtPrice * 100) / 100,
    ttlMinutes
  );

  return getPackageCodeSettings(db);
}

export function listUsdtPackages(explicitDb?: Database.Database) {
  const db = getPkgDb(explicitDb);
  const settings = getPackageCodeSettings(db);
  const rows = db
    .prepare('SELECT * FROM usdt_packages ORDER BY sort_order ASC, usdt_amount ASC, id ASC')
    .all() as UsdtPackageRow[];

  return rows.map((row) => ({
    ...row,
    computed_website_stars: computeWebsiteStarsFromUsdt(
      row.usdt_amount,
      settings.stars_unit_amount,
      settings.usd_per_stars_unit,
      settings.usdt_rounding_mode
    ),
  }));
}

export function createUsdtPackage(
  input: { name: string; usdt_amount: number; sort_order?: number },
  explicitDb?: Database.Database
) {
  const db = getPkgDb(explicitDb);
  const name = (input.name || '').trim();
  const amount = Math.round(Number(input.usdt_amount) * 100) / 100;
  const sortOrder = Number.isInteger(input.sort_order) ? Number(input.sort_order) : 99;

  if (!name || name.length > 80) {
    throw new PackageCodesError('Package name is required (max 80 chars).', 400, 'INVALID_USDT_PACKAGE');
  }
  if (!Number.isFinite(amount) || amount <= 0 || amount > 100000) {
    throw new PackageCodesError('USDT amount must be greater than 0.', 400, 'INVALID_USDT_PACKAGE');
  }

  const pkgCode = `USDT_${String(amount).replace('.', '_')}_${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const info = db
    .prepare(
      `INSERT INTO usdt_packages (package_code, name, usdt_amount, is_active, sort_order)
       VALUES (?, ?, ?, 1, ?)`
    )
    .run(pkgCode, name, amount, sortOrder);

  return listUsdtPackages(db).find((p) => p.id === Number(info.lastInsertRowid))!;
}

export function updateUsdtPackage(
  id: number,
  input: { name?: string; usdt_amount?: number; sort_order?: number; is_active?: number },
  explicitDb?: Database.Database
) {
  const db = getPkgDb(explicitDb);
  const existing = db.prepare('SELECT * FROM usdt_packages WHERE id = ?').get(id) as UsdtPackageRow | undefined;
  if (!existing) {
    throw new PackageCodesError('USDT package not found.', 404, 'USDT_PACKAGE_NOT_FOUND');
  }

  const name = input.name !== undefined ? String(input.name).trim() : existing.name;
  const amount =
    input.usdt_amount !== undefined ? Math.round(Number(input.usdt_amount) * 100) / 100 : existing.usdt_amount;
  const sortOrder = input.sort_order !== undefined ? Number(input.sort_order) : existing.sort_order;
  const isActive = input.is_active !== undefined ? (input.is_active ? 1 : 0) : existing.is_active;

  if (!name || name.length > 80) {
    throw new PackageCodesError('Package name is required (max 80 chars).', 400, 'INVALID_USDT_PACKAGE');
  }
  if (!Number.isFinite(amount) || amount <= 0 || amount > 100000) {
    throw new PackageCodesError('USDT amount must be greater than 0.', 400, 'INVALID_USDT_PACKAGE');
  }

  db.prepare(
    `UPDATE usdt_packages
     SET name = ?, usdt_amount = ?, sort_order = ?, is_active = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`
  ).run(name, amount, Number.isInteger(sortOrder) ? sortOrder : existing.sort_order, isActive, id);

  return listUsdtPackages(db).find((p) => p.id === id)!;
}

export function deleteUsdtPackage(id: number, explicitDb?: Database.Database): void {
  const db = getPkgDb(explicitDb);
  const existing = db.prepare('SELECT * FROM usdt_packages WHERE id = ?').get(id) as UsdtPackageRow | undefined;
  if (!existing) {
    throw new PackageCodesError('USDT package not found.', 404, 'USDT_PACKAGE_NOT_FOUND');
  }
  const hasCodes = (
    db
      .prepare(`SELECT COUNT(*) as cnt FROM package_codes WHERE section = 'USDT' AND package_ref_key = ?`)
      .get(String(id)) as { cnt: number }
  ).cnt;
  if (hasCodes > 0) {
    throw new PackageCodesError(
      'Cannot delete a USDT package that already has stored codes. Disable it instead to preserve code history.',
      409,
      'USDT_PACKAGE_HAS_CODES'
    );
  }
  db.prepare('DELETE FROM usdt_packages WHERE id = ?').run(id);
}

function expireStaleFreeAppCodesInternal(_db: Database.Database): void {
  // Free Store registration codes no longer expire automatically (Part 7).
  // Kept as a no-op helper for call-site compatibility.
}

export function getSectionStats(
  section?: PackageCodeSection,
  explicitDb?: Database.Database
): SectionInventoryStats {
  const db = getPkgDb(explicitDb);
  expireStaleFreeAppCodesInternal(db);

  const sql = section
    ? `SELECT
         COUNT(*) as total,
         COALESCE(SUM(CASE WHEN status = 'AVAILABLE' THEN 1 ELSE 0 END), 0) as available,
         COALESCE(SUM(CASE WHEN status = 'RESERVED' THEN 1 ELSE 0 END), 0) as reserved,
         COALESCE(SUM(CASE WHEN status IN ('DELIVERED', 'SOLD') THEN 1 ELSE 0 END), 0) as delivered,
         COALESCE(SUM(CASE WHEN status = 'REDEEMED' THEN 1 ELSE 0 END), 0) as redeemed,
         COALESCE(SUM(CASE WHEN status = 'EXPIRED' THEN 1 ELSE 0 END), 0) as expired,
         COALESCE(SUM(CASE WHEN status = 'DISABLED' THEN 1 ELSE 0 END), 0) as disabled
       FROM package_codes WHERE section = ?`
    : `SELECT
         COUNT(*) as total,
         COALESCE(SUM(CASE WHEN status = 'AVAILABLE' THEN 1 ELSE 0 END), 0) as available,
         COALESCE(SUM(CASE WHEN status = 'RESERVED' THEN 1 ELSE 0 END), 0) as reserved,
         COALESCE(SUM(CASE WHEN status IN ('DELIVERED', 'SOLD') THEN 1 ELSE 0 END), 0) as delivered,
         COALESCE(SUM(CASE WHEN status = 'REDEEMED' THEN 1 ELSE 0 END), 0) as redeemed,
         COALESCE(SUM(CASE WHEN status = 'EXPIRED' THEN 1 ELSE 0 END), 0) as expired,
         COALESCE(SUM(CASE WHEN status = 'DISABLED' THEN 1 ELSE 0 END), 0) as disabled
       FROM package_codes`;

  const row = (section ? db.prepare(sql).get(section) : db.prepare(sql).get()) as SectionInventoryStats;
  return row;
}

const AUTO_GEN_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function randomAutoGenChunk(len: number): string {
  const bytes = crypto.randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i++) {
    out += AUTO_GEN_ALPHABET[bytes[i] % AUTO_GEN_ALPHABET.length];
  }
  return out;
}

function generateUniquePackageCodeForSection(
  db: Database.Database,
  section: PackageAutoGenSection
): string {
  const prefix =
    section === 'STARS' ? 'ETB-STR' : section === 'USDT' ? 'ETB-USD' : 'ETB-VIP';
  const hasTopupCodes = Boolean(
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'topup_recharge_codes'").get()
  );
  const hasFreeAppCodes = Boolean(
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'free_app_registration_codes'").get()
  );
  const hasProductPurchases = Boolean(
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'product_purchases'").get()
  );
  const hasTopupPkgs = Boolean(
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'topup_packages'").get()
  );

  for (let attempt = 0; attempt < 50; attempt++) {
    const candidate = `${prefix}-${randomAutoGenChunk(4)}-${randomAutoGenChunk(4)}-${randomAutoGenChunk(4)}`;
    const norm = normalizeCodeValue(candidate);
    const hash = hashCodeValue(norm);

    const dupPkgCode = db
      .prepare('SELECT id FROM package_codes WHERE code_norm = ?')
      .get(norm);
    if (dupPkgCode) continue;

    if (hasTopupCodes && db.prepare('SELECT id FROM topup_recharge_codes WHERE UPPER(code) = ?').get(norm)) {
      continue;
    }
    if (hasFreeAppCodes && db.prepare('SELECT id FROM free_app_registration_codes WHERE code_hash = ?').get(hash)) {
      continue;
    }
    if (hasProductPurchases && db.prepare('SELECT id FROM product_purchases WHERE UPPER(product_code) = ?').get(norm)) {
      continue;
    }
    if (hasTopupPkgs && db.prepare('SELECT id FROM topup_packages WHERE UPPER(package_code) = ?').get(norm)) {
      continue;
    }
    return candidate;
  }

  return `${prefix}-${randomAutoGenChunk(6)}-${randomAutoGenChunk(6)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
}

function resolveAutoGenPackageMetadata(
  db: Database.Database,
  section: PackageAutoGenSection,
  packageRefKey: string
): { exists: boolean; isActive: boolean; label: string; creditBalanceValue: number } {
  const settings = getPackageCodeSettings(db);
  if (section === 'STARS') {
    const id = Number(packageRefKey);
    if (!Number.isInteger(id) || id <= 0) {
      return { exists: false, isActive: false, label: packageRefKey, creditBalanceValue: 0 };
    }
    const pkg = db
      .prepare('SELECT id, name, stars_amount, credited_balance, is_active FROM topup_packages WHERE id = ?')
      .get(id) as
      | { id: number; name: string; stars_amount: number; credited_balance: number; is_active: number }
      | undefined;
    if (!pkg) {
      return { exists: false, isActive: false, label: `Stars #${packageRefKey}`, creditBalanceValue: 0 };
    }
    return {
      exists: true,
      isActive: pkg.is_active === 1,
      label: `${pkg.name} (${pkg.stars_amount} TG Stars -> ${pkg.credited_balance} Website Stars)`,
      creditBalanceValue: Math.round((Number(pkg.credited_balance) + Number.EPSILON) * 100) / 100,
    };
  }

  if (section === 'USDT') {
    const id = Number(packageRefKey);
    if (!Number.isInteger(id) || id <= 0) {
      return { exists: false, isActive: false, label: packageRefKey, creditBalanceValue: 0 };
    }
    const pkg = db
      .prepare('SELECT id, name, usdt_amount, is_active FROM usdt_packages WHERE id = ?')
      .get(id) as { id: number; name: string; usdt_amount: number; is_active: number } | undefined;
    if (!pkg) {
      return { exists: false, isActive: false, label: `USDT #${packageRefKey}`, creditBalanceValue: 0 };
    }
    const starsValue = computeWebsiteStarsFromUsdt(
      pkg.usdt_amount,
      settings.stars_unit_amount,
      settings.usd_per_stars_unit,
      settings.usdt_rounding_mode
    );
    return {
      exists: true,
      isActive: pkg.is_active === 1,
      label: `${pkg.name} ($${pkg.usdt_amount} USD)`,
      creditBalanceValue: starsValue,
    };
  }

  const opt = VIP_ACCESS_OPTION_DEFINITIONS.find((o) => o.key === packageRefKey);
  if (!opt) {
    return { exists: false, isActive: false, label: packageRefKey, creditBalanceValue: 0 };
  }
  const label =
    opt.key === 'VIP_200_STARS'
      ? `VIP ACCESS (${settings.vip_stars_price} Telegram Stars)`
      : `VIP ACCESS ($${settings.vip_usdt_price.toFixed(2)} USD via USDT)`;
  return {
    exists: true,
    isActive: true,
    label,
    creditBalanceValue: 0,
  };
}

/**
 * Atomically checks AVAILABLE inventory count for a single package inside an active transaction
 * and generates only the missing codes needed to restore AVAILABLE count to target_available_count.
 * Counts ONLY status = 'AVAILABLE'. Never generates for disabled or missing packages.
 */
export function replenishPackageCodesIfNeededTx(
  db: Database.Database,
  section: PackageAutoGenSection | PackageCodeSection,
  packageRefKey: string,
  triggerReason: string
): {
  generatedCount: number;
  availableBefore: number;
  availableAfter: number;
  status: PackageAutoGenStatus;
  note: string;
} {
  ensurePackageCodesTables(db);
  if (section !== 'STARS' && section !== 'USDT' && section !== 'VIP_ACCESS') {
    return { generatedCount: 0, availableBefore: 0, availableAfter: 0, status: 'IDLE', note: '' };
  }

  const cleanRef = String(packageRefKey || '').trim();
  const setting = db
    .prepare(
      `SELECT * FROM package_auto_generation_settings
       WHERE section = ? AND package_ref_key = ?`
    )
    .get(section, cleanRef) as PackageAutoGenerationSettingRow | undefined;

  const availableBefore = (
    db
      .prepare(
        `SELECT COUNT(*) as cnt FROM package_codes
         WHERE section = ? AND package_ref_key = ? AND status = 'AVAILABLE'`
      )
      .get(section, cleanRef) as { cnt: number }
  ).cnt;

  if (!setting || setting.auto_generate_enabled !== 1 || setting.target_available_count <= 0) {
    return {
      generatedCount: 0,
      availableBefore,
      availableAfter: availableBefore,
      status: 'IDLE',
      note: 'Auto-generation disabled or target is 0.',
    };
  }

  const pkgMeta = resolveAutoGenPackageMetadata(db, section, cleanRef);
  if (!pkgMeta.exists || !pkgMeta.isActive) {
    const note = pkgMeta.exists
      ? 'Package is currently disabled — skipped automatic code generation.'
      : 'Package does not exist — skipped automatic code generation.';
    db.prepare(
      `UPDATE package_auto_generation_settings
       SET last_generation_status = 'PACKAGE_DISABLED',
           last_generation_note = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(note, setting.id);
    db.prepare(
      `INSERT INTO package_code_generation_logs
       (section, package_ref_key, package_label_snapshot, trigger_reason, previous_available_count,
        target_count, generated_count, available_after_count, status, note)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, 'PACKAGE_DISABLED', ?)`
    ).run(
      section,
      cleanRef,
      pkgMeta.label,
      triggerReason,
      availableBefore,
      setting.target_available_count,
      availableBefore,
      note
    );
    return {
      generatedCount: 0,
      availableBefore,
      availableAfter: availableBefore,
      status: 'PACKAGE_DISABLED',
      note,
    };
  }

  const target = Math.min(5000, Math.max(0, Math.trunc(setting.target_available_count)));
  const deficit = Math.max(0, target - availableBefore);
  if (deficit === 0) {
    const note = `Stock at target (${availableBefore}/${target} AVAILABLE).`;
    db.prepare(
      `UPDATE package_auto_generation_settings
       SET last_generation_status = 'AT_TARGET',
           last_generation_note = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(note, setting.id);
    return {
      generatedCount: 0,
      availableBefore,
      availableAfter: availableBefore,
      status: 'AT_TARGET',
      note,
    };
  }

  const nowIso = new Date().toISOString();
  const batchUid = `AUTO-${section}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const batchNote = `Auto-generated +${deficit} code(s) (${triggerReason}) to maintain target ${target}.`;
  const batchInfo = db
    .prepare(
      `INSERT INTO package_code_batches
       (batch_uid, section, package_ref_key, package_label_snapshot, code_count, note, created_by_admin)
       VALUES (?, ?, ?, ?, ?, ?, 'AUTO_GENERATOR')`
    )
    .run(batchUid, section, cleanRef, pkgMeta.label, deficit, batchNote);
  const batchId = Number(batchInfo.lastInsertRowid);

  const insertStmt = db.prepare(
    `INSERT INTO package_codes
     (section, package_ref_key, package_label_snapshot, batch_id, code, code_norm, code_hash,
      status, credit_balance_value, generation_source)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'AVAILABLE', ?, 'AUTO')`
  );
  const histStmt = db.prepare(
    `INSERT INTO package_code_delivery_history
     (code_id, section, package_ref_key, batch_id, action, admin_username, details)
     VALUES (?, ?, ?, ?, 'AUTO_GENERATED', 'AUTO_GENERATOR', ?)`
  );

  let insertedCount = 0;
  for (let i = 0; i < deficit; i++) {
    const rawCode = generateUniquePackageCodeForSection(db, section);
    const norm = normalizeCodeValue(rawCode);
    const hash = hashCodeValue(norm);
    const info = insertStmt.run(
      section,
      cleanRef,
      pkgMeta.label,
      batchId,
      rawCode,
      norm,
      hash,
      pkgMeta.creditBalanceValue
    );
    const codeId = Number(info.lastInsertRowid);
    histStmt.run(
      codeId,
      section,
      cleanRef,
      batchId,
      `Auto-generated code in ${batchUid} (${triggerReason}).`
    );
    insertedCount++;
  }

  if (insertedCount !== deficit) {
    throw new PackageCodesError(
      `Failed to generate expected batch size (${insertedCount}/${deficit}).`,
      500,
      'GENERATION_COUNT_MISMATCH'
    );
  }

  const availableAfter = (
    db
      .prepare(
        `SELECT COUNT(*) as cnt FROM package_codes
         WHERE section = ? AND package_ref_key = ? AND status = 'AVAILABLE'`
      )
      .get(section, cleanRef) as { cnt: number }
  ).cnt;

  const note = `Generated +${insertedCount} code(s) (${availableBefore} -> ${availableAfter}, target=${target}).`;
  db.prepare(
    `UPDATE package_auto_generation_settings
     SET last_generated_at = ?,
         last_generation_status = 'GENERATED',
         last_generation_note = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`
  ).run(nowIso, note, setting.id);

  db.prepare(
    `INSERT INTO package_code_generation_logs
     (section, package_ref_key, package_label_snapshot, trigger_reason, previous_available_count,
      target_count, generated_count, available_after_count, status, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'GENERATED', ?)`
  ).run(
    section,
    cleanRef,
    pkgMeta.label,
    triggerReason,
    availableBefore,
    target,
    insertedCount,
    availableAfter,
    note
  );

  return {
    generatedCount: insertedCount,
    availableBefore,
    availableAfter,
    status: 'GENERATED',
    note,
  };
}

export function replenishPackageCodesIfNeeded(
  section: PackageAutoGenSection,
  packageRefKey: string,
  triggerReason: string,
  explicitDb?: Database.Database
) {
  const db = getPkgDb(explicitDb);
  return db
    .transaction(() => replenishPackageCodesIfNeededTx(db, section, packageRefKey, triggerReason))
    .immediate();
}

export function getPackageAutoGenerationSettings(
  explicitDb?: Database.Database
): PackageAutoGenerationSettingRow[] {
  const db = getPkgDb(explicitDb);
  return db
    .prepare('SELECT * FROM package_auto_generation_settings ORDER BY section ASC, id ASC')
    .all() as PackageAutoGenerationSettingRow[];
}

export function updatePackageAutoGenerationSetting(
  input: {
    section: PackageAutoGenSection;
    packageRefKey: string;
    autoGenerateEnabled: boolean;
    targetAvailableCount: number;
    adminUsername?: string;
  },
  explicitDb?: Database.Database
) {
  const db = getPkgDb(explicitDb);
  if (input.section !== 'STARS' && input.section !== 'USDT' && input.section !== 'VIP_ACCESS') {
    throw new PackageCodesError('Invalid auto-generation section.', 400, 'INVALID_SECTION');
  }

  const targetCount = Math.trunc(Number(input.targetAvailableCount));
  if (!Number.isInteger(targetCount) || targetCount < 0 || targetCount > 5000) {
    throw new PackageCodesError(
      'Target available quantity must be an integer between 0 and 5000.',
      400,
      'INVALID_TARGET_COUNT'
    );
  }

  const target = resolvePackageTarget(db, input.section, input.packageRefKey);

  return db.transaction(() => {
    db.prepare(
      `INSERT INTO package_auto_generation_settings
       (section, package_ref_key, auto_generate_enabled, target_available_count, last_generation_status, last_generation_note, updated_at)
       VALUES (?, ?, ?, ?, 'IDLE', '', CURRENT_TIMESTAMP)
       ON CONFLICT(section, package_ref_key) DO UPDATE SET
         auto_generate_enabled = excluded.auto_generate_enabled,
         target_available_count = excluded.target_available_count,
         updated_at = CURRENT_TIMESTAMP`
    ).run(input.section, target.refKey, input.autoGenerateEnabled ? 1 : 0, targetCount);

    const replenishResult = replenishPackageCodesIfNeededTx(
      db,
      input.section,
      target.refKey,
      `ADMIN_CONFIG_SAVE:${input.adminUsername || 'admin'}`
    );

    const setting = db
      .prepare(
        `SELECT * FROM package_auto_generation_settings WHERE section = ? AND package_ref_key = ?`
      )
      .get(input.section, target.refKey) as PackageAutoGenerationSettingRow;

    return {
      setting,
      replenishResult,
    };
  }).immediate();
}

export function listPackageCodeGenerationLogs(
  params: { section?: PackageAutoGenSection; limit?: number } = {},
  explicitDb?: Database.Database
): PackageCodeGenerationLogRow[] {
  const db = getPkgDb(explicitDb);
  const limit = Math.max(1, Math.min(300, Number(params.limit) || 100));
  if (params.section) {
    return db
      .prepare(
        'SELECT * FROM package_code_generation_logs WHERE section = ? ORDER BY id DESC LIMIT ?'
      )
      .all(params.section, limit) as PackageCodeGenerationLogRow[];
  }
  return db
    .prepare('SELECT * FROM package_code_generation_logs ORDER BY id DESC LIMIT ?')
    .all(limit) as PackageCodeGenerationLogRow[];
}

export function getPerPackageInventoryStats(
  sectionFilter?: PackageAutoGenSection,
  explicitDb?: Database.Database
): PerPackageInventoryStat[] {
  const db = getPkgDb(explicitDb);
  ensureBalanceTables(db);
  const settings = getPackageCodeSettings(db);
  const autoGenRows = getPackageAutoGenerationSettings(db);
  const autoGenMap = new Map<string, PackageAutoGenerationSettingRow>();
  for (const row of autoGenRows) {
    autoGenMap.set(`${row.section}:${row.package_ref_key}`, row);
  }

  const countRows = db
    .prepare(
      `SELECT section, package_ref_key,
              COALESCE(SUM(CASE WHEN status = 'AVAILABLE' THEN 1 ELSE 0 END), 0) as available,
              COALESCE(SUM(CASE WHEN status = 'RESERVED' THEN 1 ELSE 0 END), 0) as reserved,
              COALESCE(SUM(CASE WHEN status IN ('SOLD', 'DELIVERED') THEN 1 ELSE 0 END), 0) as sold_delivered,
              COALESCE(SUM(CASE WHEN status = 'REDEEMED' THEN 1 ELSE 0 END), 0) as redeemed,
              COALESCE(SUM(CASE WHEN status = 'DISABLED' THEN 1 ELSE 0 END), 0) as disabled
       FROM package_codes
       WHERE section IN ('STARS', 'USDT', 'VIP_ACCESS')
       GROUP BY section, package_ref_key`
    )
    .all() as {
      section: PackageAutoGenSection;
      package_ref_key: string;
      available: number;
      reserved: number;
      sold_delivered: number;
      redeemed: number;
      disabled: number;
    }[];

  const countMap = new Map<string, (typeof countRows)[number]>();
  for (const r of countRows) {
    countMap.set(`${r.section}:${r.package_ref_key}`, r);
  }

  const items: PerPackageInventoryStat[] = [];
  const buildItem = (
    sec: PackageAutoGenSection,
    refKey: string,
    label: string,
    isActive: boolean
  ): PerPackageInventoryStat => {
    const key = `${sec}:${refKey}`;
    const c = countMap.get(key);
    const ag = autoGenMap.get(key);
    return {
      section: sec,
      package_ref_key: refKey,
      package_label: label,
      is_active: isActive,
      available: c?.available || 0,
      reserved: c?.reserved || 0,
      sold_delivered: c?.sold_delivered || 0,
      redeemed: c?.redeemed || 0,
      disabled: c?.disabled || 0,
      auto_generate_enabled: ag?.auto_generate_enabled === 1,
      target_available_count: ag?.target_available_count || 0,
      last_generated_at: ag?.last_generated_at || null,
      last_generation_status: ag?.last_generation_status || 'IDLE',
      last_generation_note: ag?.last_generation_note || '',
    };
  };

  if (!sectionFilter || sectionFilter === 'STARS') {
    const starsPkgs = db
      .prepare('SELECT id, name, stars_amount, credited_balance, is_active FROM topup_packages ORDER BY sort_order ASC, id ASC')
      .all() as { id: number; name: string; stars_amount: number; credited_balance: number; is_active: number }[];
    for (const p of starsPkgs) {
      items.push(
        buildItem(
          'STARS',
          String(p.id),
          `${p.name} (${p.stars_amount} TG Stars → ${p.credited_balance} Website Stars)`,
          p.is_active === 1
        )
      );
    }
  }

  if (!sectionFilter || sectionFilter === 'USDT') {
    const usdtPkgs = db
      .prepare('SELECT id, name, usdt_amount, is_active FROM usdt_packages ORDER BY sort_order ASC, id ASC')
      .all() as { id: number; name: string; usdt_amount: number; is_active: number }[];
    for (const p of usdtPkgs) {
      const stars = computeWebsiteStarsFromUsdt(
        p.usdt_amount,
        settings.stars_unit_amount,
        settings.usd_per_stars_unit,
        settings.usdt_rounding_mode
      );
      items.push(
        buildItem(
          'USDT',
          String(p.id),
          `${p.name} ($${p.usdt_amount} USDT → ${stars} Website Stars)`,
          p.is_active === 1
        )
      );
    }
  }

  if (!sectionFilter || sectionFilter === 'VIP_ACCESS') {
    for (const def of VIP_ACCESS_OPTION_DEFINITIONS) {
      const label =
        def.key === 'VIP_200_STARS'
          ? `VIP ACCESS — ${settings.vip_stars_price} Telegram Stars`
          : `VIP ACCESS — $${settings.vip_usdt_price.toFixed(2)} USD (USDT)`;
      items.push(buildItem('VIP_ACCESS', def.key, label, true));
    }
  }

  return items;
}

function resolvePackageTarget(
  db: Database.Database,
  section: PackageCodeSection,
  packageRefKey: string
): { refKey: string; label: string } {
  const trimmedKey = (packageRefKey || '').trim();
  if (section === 'STARS') {
    const id = Number(trimmedKey);
    if (!Number.isInteger(id) || id <= 0) {
      throw new PackageCodesError('Please select a valid Stars package.', 400, 'INVALID_PACKAGE_TARGET');
    }
    const pkg = db
      .prepare('SELECT id, name, package_code, stars_amount, credited_balance FROM topup_packages WHERE id = ?')
      .get(id) as
      | { id: number; name: string; package_code: string; stars_amount: number; credited_balance: number }
      | undefined;
    if (!pkg) {
      throw new PackageCodesError('Selected Stars package does not exist.', 404, 'PACKAGE_NOT_FOUND');
    }
    return {
      refKey: String(pkg.id),
      label: `${pkg.name} (${pkg.stars_amount} TG Stars -> ${pkg.credited_balance} Website Stars)`,
    };
  }

  if (section === 'USDT') {
    const id = Number(trimmedKey);
    if (!Number.isInteger(id) || id <= 0) {
      throw new PackageCodesError('Please select a valid USDT package.', 400, 'INVALID_PACKAGE_TARGET');
    }
    const pkg = db.prepare('SELECT id, name, usdt_amount FROM usdt_packages WHERE id = ?').get(id) as
      | { id: number; name: string; usdt_amount: number }
      | undefined;
    if (!pkg) {
      throw new PackageCodesError('Selected USDT package does not exist.', 404, 'PACKAGE_NOT_FOUND');
    }
    return {
      refKey: String(pkg.id),
      label: `${pkg.name} ($${pkg.usdt_amount} USD)`,
    };
  }

  if (section === 'VIP_ACCESS') {
    const opt = VIP_ACCESS_OPTION_DEFINITIONS.find((o) => o.key === trimmedKey);
    if (!opt) {
      throw new PackageCodesError(
        'VIP Access target must be VIP_200_STARS or VIP_USDT_2_55.',
        400,
        'INVALID_VIP_OPTION'
      );
    }
    const settings = getPackageCodeSettings(db);
    const label =
      opt.key === 'VIP_200_STARS'
        ? `VIP ACCESS (${settings.vip_stars_price} Telegram Stars)`
        : `VIP ACCESS ($${settings.vip_usdt_price.toFixed(2)} USD via USDT)`;
    return { refKey: opt.key, label };
  }

  return {
    refKey: FREE_ACCESS_REF_KEY,
    label: 'FREE STORE APP REGISTRATION CODE',
  };
}

/**
 * Atomically generates an exact number of unique codes for a single VIP package
 * (STARS, USDT, or VIP_ACCESS) inside an immediate SQLite transaction.
 * Ensures zero duplicates, zero partial batches, strict package isolation,
 * and immediate inventory counter & generation log updates.
 */
export function generatePackageCodesBatch(
  input: {
    section: PackageAutoGenSection;
    packageRefKey: string;
    count: number;
    note?: string;
    adminUsername: string;
  },
  explicitDb?: Database.Database
) {
  const db = getPkgDb(explicitDb);
  if (input.section !== 'STARS' && input.section !== 'USDT' && input.section !== 'VIP_ACCESS') {
    throw new PackageCodesError(
      'Code generation is supported for STARS, USDT, and VIP_ACCESS packages only.',
      400,
      'INVALID_SECTION'
    );
  }

  const count = Number(input.count);
  if (!Number.isInteger(count) || count < 1 || count > 500) {
    throw new PackageCodesError(
      'Number of codes to generate must be an integer between 1 and 500.',
      400,
      'INVALID_GENERATION_COUNT'
    );
  }

  const target = resolvePackageTarget(db, input.section, input.packageRefKey);
  const pkgMeta = resolveAutoGenPackageMetadata(db, input.section, target.refKey);
  if (!pkgMeta.exists) {
    throw new PackageCodesError('Selected package does not exist.', 404, 'PACKAGE_NOT_FOUND');
  }
  if (!pkgMeta.isActive) {
    throw new PackageCodesError(
      'Selected package is currently disabled. Activate it before generating codes.',
      409,
      'PACKAGE_DISABLED'
    );
  }

  const note = (input.note || '').trim().slice(0, 200);
  const adminUsername = (input.adminUsername || 'admin').trim() || 'admin';

  return db
    .transaction(() => {
      const availableBefore = (
        db
          .prepare(
            `SELECT COUNT(*) as cnt FROM package_codes
             WHERE section = ? AND package_ref_key = ? AND status = 'AVAILABLE'`
          )
          .get(input.section, target.refKey) as { cnt: number }
      ).cnt;

      const batchUid = `GEN-${input.section}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
      const batchNote = note || `Generated +${count} unique code(s) for ${target.label}.`;
      const batchInfo = db
        .prepare(
          `INSERT INTO package_code_batches
           (batch_uid, section, package_ref_key, package_label_snapshot, code_count, note, created_by_admin)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          batchUid,
          input.section,
          target.refKey,
          target.label,
          count,
          batchNote,
          adminUsername
        );
      const batchId = Number(batchInfo.lastInsertRowid);

      const insertStmt = db.prepare(
        `INSERT INTO package_codes
         (section, package_ref_key, package_label_snapshot, batch_id, code, code_norm, code_hash,
          status, credit_balance_value, generation_source)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'AVAILABLE', ?, 'MANUAL')`
      );
      const histStmt = db.prepare(
        `INSERT INTO package_code_delivery_history
         (code_id, section, package_ref_key, batch_id, action, admin_username, details)
         VALUES (?, ?, ?, ?, 'BATCH_GENERATED', ?, ?)`
      );
      const selectCodeStmt = db.prepare(
        `SELECT id, section, package_ref_key, package_label_snapshot, batch_id, code, status,
                payment_method, payment_reference, assigned_customer_id, assigned_customer_code,
                telegram_user_id, reserved_at, delivered_at, redeemed_at, expires_at, created_at, updated_at
         FROM package_codes WHERE id = ?`
      );

      const batchNorms = new Set<string>();
      const insertedCodes: Omit<PackageCodeRow, 'code_norm' | 'code_hash'>[] = [];

      for (let i = 0; i < count; i++) {
        let rawCode = '';
        let norm = '';
        for (let attempt = 0; attempt < 25; attempt++) {
          const candidate = generateUniquePackageCodeForSection(db, input.section);
          const candidateNorm = normalizeCodeValue(candidate);
          if (!batchNorms.has(candidateNorm)) {
            rawCode = candidate;
            norm = candidateNorm;
            break;
          }
        }
        if (!rawCode || !norm) {
          throw new PackageCodesError(
            'Unable to allocate a unique code without collision.',
            500,
            'CODE_GENERATION_COLLISION'
          );
        }
        batchNorms.add(norm);
        const hash = hashCodeValue(norm);

        const info = insertStmt.run(
          input.section,
          target.refKey,
          target.label,
          batchId,
          rawCode,
          norm,
          hash,
          pkgMeta.creditBalanceValue
        );
        const codeId = Number(info.lastInsertRowid);
        histStmt.run(
          codeId,
          input.section,
          target.refKey,
          batchId,
          adminUsername,
          `Generated unique code for ${target.label} (${batchUid}).`
        );
        insertedCodes.push(
          selectCodeStmt.get(codeId) as Omit<PackageCodeRow, 'code_norm' | 'code_hash'>
        );
      }

      if (insertedCodes.length !== count) {
        throw new PackageCodesError(
          `Generated batch count mismatch (${insertedCodes.length}/${count}).`,
          500,
          'GENERATION_COUNT_MISMATCH'
        );
      }

      const availableAfter = (
        db
          .prepare(
            `SELECT COUNT(*) as cnt FROM package_codes
             WHERE section = ? AND package_ref_key = ? AND status = 'AVAILABLE'`
          )
          .get(input.section, target.refKey) as { cnt: number }
      ).cnt;

      if (availableAfter !== availableBefore + count) {
        throw new PackageCodesError(
          'Inventory verification mismatch after code generation.',
          500,
          'INVENTORY_VERIFICATION_FAILED'
        );
      }

      db.prepare(
        `INSERT INTO package_code_generation_logs
         (section, package_ref_key, package_label_snapshot, trigger_reason, previous_available_count,
          target_count, generated_count, available_after_count, status, note)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'GENERATED', ?)`
      ).run(
        input.section,
        target.refKey,
        target.label,
        `ADMIN_GENERATE:${adminUsername}`,
        availableBefore,
        availableAfter,
        count,
        availableAfter,
        `Generated +${count} code(s) (${availableBefore} -> ${availableAfter}).`
      );

      const batch = db
        .prepare('SELECT * FROM package_code_batches WHERE id = ?')
        .get(batchId) as PackageCodeBatchRow;

      return {
        batch,
        codes: insertedCodes,
        generatedCount: insertedCodes.length,
        availableBefore,
        availableAfter,
        packageRefKey: target.refKey,
        packageLabel: target.label,
      };
    })
    .immediate();
}

export function addPackageCodeBatch(
  input: {
    section: PackageCodeSection;
    packageRefKey: string;
    rawCodes: string[];
    note?: string;
    adminUsername: string;
    telegramUserId?: string;
    ttlMinutes?: number;
  },
  explicitDb?: Database.Database
) {
  const db = getPkgDb(explicitDb);
  const maxBatchSize =
    input.section === 'STARS' || input.section === 'USDT' ? 5 : 10;

  if (!Array.isArray(input.rawCodes)) {
    throw new PackageCodesError('Codes array is required.', 400, 'INVALID_BATCH');
  }

  const cleanedCodes: string[] = [];
  for (const item of input.rawCodes) {
    if (typeof item === 'string' && !item.trim()) continue;
    const minLen = input.section === 'FREE_ACCESS' ? 8 : 4;
    const clean = sanitizeCodeInput(item, minLen, 128);
    if (!clean) {
      throw new PackageCodesError(
        input.section === 'FREE_ACCESS'
          ? 'Each FREE STORE verification code must be at least 8 valid non-control characters.'
          : 'Each code must be between 4 and 128 valid characters without control characters.',
        400,
        'INVALID_CODE_FORMAT'
      );
    }
    cleanedCodes.push(clean);
  }

  if (cleanedCodes.length === 0) {
    throw new PackageCodesError('Please enter at least one valid code to save.', 400, 'EMPTY_BATCH');
  }
  if (cleanedCodes.length > maxBatchSize) {
    throw new PackageCodesError(
      `At most ${maxBatchSize} codes can be saved in a single batch for ${input.section}.`,
      400,
      'BATCH_LIMIT_EXCEEDED'
    );
  }

  let validatedTgUserId = '';
  if (input.section === 'FREE_ACCESS' && input.telegramUserId !== undefined && String(input.telegramUserId).trim() !== '') {
    const tg = validateNumericTelegramUserId(input.telegramUserId);
    if (!tg) {
      throw new PackageCodesError(
        'If specified, Telegram User ID must be 3-20 numeric digits.',
        400,
        'INVALID_TELEGRAM_USER_ID'
      );
    }
    validatedTgUserId = tg;
  }

  // Reject duplicates within the batch (case-insensitive trimmed)
  const seen = new Set<string>();
  for (const code of cleanedCodes) {
    const norm = normalizeCodeValue(code);
    if (seen.has(norm)) {
      throw new PackageCodesError(
        `Duplicate code detected inside batch: "${code}".`,
        409,
        'DUPLICATE_CODE_IN_BATCH'
      );
    }
    seen.add(norm);
  }

  const target = resolvePackageTarget(db, input.section, input.packageRefKey);
  const note = (input.note || '').trim().slice(0, 200);
  const creditBalanceValue =
    input.section === 'STARS' || input.section === 'USDT' || input.section === 'VIP_ACCESS'
      ? resolveAutoGenPackageMetadata(db, input.section, target.refKey).creditBalanceValue
      : 0;
  // Part 7: Free Store registration codes never auto-expire
  const expiresAtIso: string | null = null;

  const result = db.transaction(() => {
    // Reject duplicates already present anywhere in this section (including delivered/redeemed history)
    const checkDupStmt = db.prepare(
      'SELECT id, status FROM package_codes WHERE section = ? AND code_norm = ?'
    );
    for (const code of cleanedCodes) {
      const existing = checkDupStmt.get(input.section, normalizeCodeValue(code)) as
        | { id: number; status: string }
        | undefined;
      if (existing) {
        throw new PackageCodesError(
          `Code "${code}" already exists in ${input.section} (${existing.status}). Duplicate codes are rejected.`,
          409,
          'DUPLICATE_CODE_IN_INVENTORY'
        );
      }
      if (input.section === 'FREE_ACCESS') {
        const dupApp = db
          .prepare('SELECT id FROM free_app_registration_codes WHERE code_hash = ?')
          .get(hashCodeValue(code));
        if (dupApp) {
          throw new PackageCodesError(
            `Verification code "${code}" already exists.`,
            409,
            'DUPLICATE_CODE_IN_INVENTORY'
          );
        }
      }
    }

    const batchUid = `BATCH-${input.section}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const batchInfo = db
      .prepare(
        `INSERT INTO package_code_batches
         (batch_uid, section, package_ref_key, package_label_snapshot, code_count, note, created_by_admin)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        batchUid,
        input.section,
        target.refKey,
        target.label,
        cleanedCodes.length,
        note,
        input.adminUsername
      );
    const batchId = Number(batchInfo.lastInsertRowid);

    const insertCodeStmt = db.prepare(
      `INSERT INTO package_codes
       (section, package_ref_key, package_label_snapshot, batch_id, code, code_norm, code_hash,
        status, telegram_user_id, expires_at, credit_balance_value, generation_source)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'AVAILABLE', ?, ?, ?, 'MANUAL')`
    );
    const insertAppCodeStmt = db.prepare(
      `INSERT INTO free_app_registration_codes
       (code_id, code_hash, code_hint, code_source, telegram_user_id, status, expires_at, note)
       VALUES (?, ?, ?, 'ADMIN_BATCH', ?, 'AVAILABLE', '', ?)`
    );
    const insertHistStmt = db.prepare(
      `INSERT INTO package_code_delivery_history
       (code_id, section, package_ref_key, batch_id, action, telegram_user_id, admin_username, details)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );

    const insertedCodes: PackageCodeRow[] = [];
    for (const rawCode of cleanedCodes) {
      const norm = normalizeCodeValue(rawCode);
      const hash = hashCodeValue(norm);
      const info = insertCodeStmt.run(
        input.section,
        target.refKey,
        target.label,
        batchId,
        rawCode,
        norm,
        hash,
        validatedTgUserId,
        expiresAtIso,
        creditBalanceValue
      );
      const codeId = Number(info.lastInsertRowid);

      if (input.section === 'FREE_ACCESS') {
        insertAppCodeStmt.run(
          codeId,
          hash,
          maskSecretHint(rawCode),
          validatedTgUserId,
          note
        );
      }

      insertHistStmt.run(
        codeId,
        input.section,
        target.refKey,
        batchId,
        input.section === 'FREE_ACCESS' ? 'APP_CODE_POOL_ADDED' : 'BATCH_ADDED',
        validatedTgUserId,
        input.adminUsername,
        input.section === 'FREE_ACCESS'
          ? `Added non-expiring FREE STORE verification code to pool in ${batchUid}.`
          : `Added code to ${target.label} (${batchUid}).`
      );

      insertedCodes.push(
        db.prepare('SELECT * FROM package_codes WHERE id = ?').get(codeId) as PackageCodeRow
      );
    }

    const batch = db
      .prepare('SELECT * FROM package_code_batches WHERE id = ?')
      .get(batchId) as PackageCodeBatchRow;
    return { batch, codes: insertedCodes };
  }).immediate();

  return result;
}

export function issueFreeAppRegistrationCode(
  input: {
    telegramUserId: string;
    source: 'FUTURE_APP' | 'ADMIN_BATCH';
    ttlMinutes?: number;
    customCode?: string;
    adminUsername?: string;
    note?: string;
  },
  explicitDb?: Database.Database
) {
  const db = getPkgDb(explicitDb);
  const tg = validateNumericTelegramUserId(input.telegramUserId);
  if (!tg) {
    throw new PackageCodesError(
      'Valid numeric Telegram User ID (3-20 digits) is required.',
      400,
      'INVALID_TELEGRAM_USER_ID'
    );
  }

  const rawCode = input.customCode
    ? sanitizeCodeInput(input.customCode, 8, 128)
    : generateSecureAppRegistrationCode();
  if (!rawCode) {
    throw new PackageCodesError('Code must be at least 8 characters.', 400, 'INVALID_CODE_FORMAT');
  }

  // Free Store registration codes never expire automatically (Part 7).
  const expiresAt = '';
  const norm = normalizeCodeValue(rawCode);
  const hash = hashCodeValue(norm);
  const note = (input.note || '').trim().slice(0, 200);

  return db.transaction(() => {
    const dup = db
      .prepare("SELECT id FROM package_codes WHERE section = 'FREE_ACCESS' AND code_norm = ?")
      .get(norm);
    const dupApp = db
      .prepare('SELECT id FROM free_app_registration_codes WHERE code_hash = ?')
      .get(hash);
    if (dup || dupApp) {
      throw new PackageCodesError('Generated or provided verification code already exists.', 409, 'DUPLICATE_CODE');
    }

    const codeInfo = db
      .prepare(
        `INSERT INTO package_codes
         (section, package_ref_key, package_label_snapshot, code, code_norm, code_hash, status, telegram_user_id, expires_at)
         VALUES ('FREE_ACCESS', ?, 'FREE STORE APP REGISTRATION CODE', ?, ?, ?, 'AVAILABLE', ?, NULL)`
      )
      .run(FREE_ACCESS_REF_KEY, rawCode, norm, hash, tg);
    const codeId = Number(codeInfo.lastInsertRowid);

    const appInfo = db
      .prepare(
        `INSERT INTO free_app_registration_codes
         (code_id, code_hash, code_hint, code_source, telegram_user_id, status, expires_at, note)
         VALUES (?, ?, ?, ?, ?, 'AVAILABLE', ?, ?)`
      )
      .run(codeId, hash, maskSecretHint(rawCode), input.source, tg, expiresAt, note);

    db.prepare(
      `INSERT INTO package_code_delivery_history
       (code_id, section, package_ref_key, action, telegram_user_id, admin_username, details)
       VALUES (?, 'FREE_ACCESS', ?, 'APP_CODE_ISSUED', ?, ?, ?)`
    ).run(
      codeId,
      FREE_ACCESS_REF_KEY,
      tg,
      input.adminUsername || input.source,
      `Issued single-use Telegram-bound code (${input.source}, non-expiring).`
    );

    const record = db
      .prepare('SELECT * FROM free_app_registration_codes WHERE id = ?')
      .get(Number(appInfo.lastInsertRowid)) as FreeAppRegistrationCodeRow;

    return {
      code: rawCode,
      record,
    };
  }).immediate();
}

/**
 * Strictly issues at most ONE Free Store registration code per Telegram User ID from the shared
 * FREE_ACCESS inventory pool. Repeated requests from the same Telegram User ID return the exact
 * previously assigned code (and never issue a second code).
 */
export function issueFreeStoreRegistrationCodeForTelegramUser(
  telegramUserIdInput: string,
  explicitDb?: Database.Database
):
  | {
      ok: true;
      alreadyIssued: boolean;
      code: string;
      status: string;
      telegramUserId: string;
    }
  | {
      ok: false;
      reason: 'INVALID_TELEGRAM_USER_ID' | 'NO_CODES_AVAILABLE';
      message: string;
    } {
  const db = getPkgDb(explicitDb);
  const tg = validateNumericTelegramUserId(telegramUserIdInput);
  if (!tg) {
    return {
      ok: false,
      reason: 'INVALID_TELEGRAM_USER_ID',
      message: 'A valid numeric Telegram User ID is required.',
    };
  }

  return db.transaction(() => {
    // 1. Strict 1-code-per-Telegram-ID check: return exact existing code if already issued (even if already redeemed)
    const existingPkg = db
      .prepare(
        `SELECT id, code, status
         FROM package_codes
         WHERE section = 'FREE_ACCESS' AND telegram_user_id = ?
         ORDER BY id ASC
         LIMIT 1`
      )
      .get(tg) as { id: number; code: string; status: string } | undefined;

    if (existingPkg) {
      return {
        ok: true as const,
        alreadyIssued: true,
        code: existingPkg.code,
        status: existingPkg.status,
        telegramUserId: tg,
      };
    }

    // 2. Claim the earliest unassigned AVAILABLE code from the shared FREE_ACCESS pool
    const candidate = db
      .prepare(
        `SELECT * FROM package_codes
         WHERE section = 'FREE_ACCESS'
           AND status = 'AVAILABLE'
           AND (telegram_user_id = '' OR telegram_user_id IS NULL)
         ORDER BY id ASC
         LIMIT 1`
      )
      .get() as PackageCodeRow | undefined;

    if (!candidate) {
      return {
        ok: false as const,
        reason: 'NO_CODES_AVAILABLE' as const,
        message: 'No Free Store registration codes are currently available. Please try again later.',
      };
    }

    const nowIso = new Date().toISOString();
    const upd = db
      .prepare(
        `UPDATE package_codes
         SET telegram_user_id = ?,
             delivered_at = COALESCE(delivered_at, ?),
             expires_at = NULL,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status = 'AVAILABLE' AND (telegram_user_id = '' OR telegram_user_id IS NULL)`
      )
      .run(tg, nowIso, candidate.id);

    if (upd.changes !== 1) {
      throw new PackageCodesError('Concurrent Free Store code claim conflict.', 409, 'CLAIM_CONFLICT');
    }

    const existingAppRow = db
      .prepare('SELECT id FROM free_app_registration_codes WHERE code_id = ?')
      .get(candidate.id) as { id: number } | undefined;
    if (existingAppRow) {
      db.prepare(
        `UPDATE free_app_registration_codes
         SET telegram_user_id = ?, expires_at = ''
         WHERE id = ?`
      ).run(tg, existingAppRow.id);
    } else {
      db.prepare(
        `INSERT INTO free_app_registration_codes
         (code_id, code_hash, code_hint, code_source, telegram_user_id, status, expires_at, note)
         VALUES (?, ?, ?, 'ADMIN_BATCH', ?, 'AVAILABLE', '', 'Bot pool issuance')`
      ).run(candidate.id, candidate.code_hash, maskSecretHint(candidate.code), tg);
    }

    db.prepare(
      `INSERT INTO package_code_delivery_history
       (code_id, section, package_ref_key, batch_id, action, telegram_user_id, admin_username, details)
       VALUES (?, 'FREE_ACCESS', ?, ?, 'BOT_FREE_CODE_ISSUED', ?, 'TELEGRAM_BOT', ?)`
    ).run(
      candidate.id,
      FREE_ACCESS_REF_KEY,
      candidate.batch_id,
      tg,
      `Bot assigned single-use Free Store registration code to Telegram user ${tg}.`
    );

    return {
      ok: true as const,
      alreadyIssued: false,
      code: candidate.code,
      status: 'AVAILABLE',
      telegramUserId: tg,
    };
  }).immediate();
}

/**
 * Atomically verifies and consumes a single-use Telegram-bound FREE STORE app verification code
 * inside an active transaction (called directly within registerFreeStoreUser).
 */
export function consumeFreeAppRegistrationCodeTx(
  db: Database.Database,
  params: {
    rawCode: string;
    telegramUserId?: string;
    freeUserId: number;
    freeUserCode: string;
  }
): { codeId: number | null; appCodeRecordId: number; telegramUserId: string } {
  ensurePackageCodesTables(db);

  const cleanCode = sanitizeCodeInput(params.rawCode, 4, 128);
  if (!cleanCode) {
    throw new PackageCodesError(
      'Please enter your Free Store registration code.',
      400,
      'MISSING_APP_VERIFICATION_CODE'
    );
  }

  const codeHash = hashCodeValue(cleanCode);
  let row = db
    .prepare('SELECT * FROM free_app_registration_codes WHERE code_hash = ?')
    .get(codeHash) as FreeAppRegistrationCodeRow | undefined;

  if (!row) {
    const pkgRow = db
      .prepare(
        `SELECT * FROM package_codes WHERE section = 'FREE_ACCESS' AND code_hash = ?`
      )
      .get(codeHash) as PackageCodeRow | undefined;
    if (pkgRow) {
      const ins = db
        .prepare(
          `INSERT INTO free_app_registration_codes
           (code_id, code_hash, code_hint, code_source, telegram_user_id, status, expires_at, note)
           VALUES (?, ?, ?, 'ADMIN_BATCH', ?, ?, '', 'Synced from pool')`
        )
        .run(
          pkgRow.id,
          pkgRow.code_hash,
          maskSecretHint(pkgRow.code),
          pkgRow.telegram_user_id || '',
          pkgRow.status === 'REDEEMED' ? 'REDEEMED' : pkgRow.status === 'DISABLED' ? 'DISABLED' : 'AVAILABLE'
        );
      row = db
        .prepare('SELECT * FROM free_app_registration_codes WHERE id = ?')
        .get(Number(ins.lastInsertRowid)) as FreeAppRegistrationCodeRow;
    }
  }

  if (!row) {
    throw new PackageCodesError(
      'Invalid FREE STORE registration code.',
      400,
      'INVALID_APP_VERIFICATION_CODE'
    );
  }

  if (row.status === 'REDEEMED') {
    throw new PackageCodesError(
      'This verification code has already been used.',
      409,
      'APP_VERIFICATION_CODE_USED'
    );
  }
  if (row.status === 'DISABLED') {
    throw new PackageCodesError(
      'This verification code has been disabled.',
      403,
      'APP_VERIFICATION_CODE_DISABLED'
    );
  }
  if (row.status !== 'AVAILABLE') {
    throw new PackageCodesError(
      'This verification code is no longer available.',
      409,
      'APP_VERIFICATION_CODE_UNAVAILABLE'
    );
  }

  // Must have been issued by Telegram bot (or Future App / explicit TG binding) before signup redemption
  const issuedTg = validateNumericTelegramUserId(row.telegram_user_id);
  if (!issuedTg) {
    throw new PackageCodesError(
      'This registration code has not been issued via the Telegram bot yet. Please click GET FREE REGISTRATION CODE first.',
      403,
      'APP_VERIFICATION_CODE_NOT_ISSUED'
    );
  }

  // If caller explicitly supplied telegramUserId (legacy clients/API), verify constant-time match
  const optionalTgRaw = String(params.telegramUserId || '').trim();
  if (optionalTgRaw) {
    const providedTg = validateNumericTelegramUserId(optionalTgRaw);
    if (!providedTg) {
      throw new PackageCodesError(
        'If provided, Telegram User ID must be numeric (3-20 digits).',
        400,
        'INVALID_TELEGRAM_USER_ID'
      );
    }
    const expectedBuf = Buffer.from(issuedTg, 'utf8');
    const providedBuf = Buffer.from(providedTg, 'utf8');
    if (expectedBuf.length !== providedBuf.length || !crypto.timingSafeEqual(expectedBuf, providedBuf)) {
      throw new PackageCodesError(
        'This verification code does not match the provided Telegram User ID.',
        403,
        'TELEGRAM_USER_ID_MISMATCH'
      );
    }
  }

  const nowIso = new Date().toISOString();
  const updateInfo = db
    .prepare(
      `UPDATE free_app_registration_codes
       SET status = 'REDEEMED',
           redeemed_at = ?,
           resulting_free_user_id = ?,
           resulting_free_user_code = ?
       WHERE id = ? AND status = 'AVAILABLE'`
    )
    .run(nowIso, params.freeUserId, params.freeUserCode, row.id);

  if (updateInfo.changes !== 1) {
    throw new PackageCodesError(
      'This verification code has already been redeemed.',
      409,
      'APP_VERIFICATION_CODE_USED'
    );
  }

  if (row.code_id) {
    db.prepare(
      `UPDATE package_codes
       SET status = 'REDEEMED',
           assigned_customer_id = ?,
           assigned_customer_code = ?,
           redeemed_at = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(params.freeUserId, params.freeUserCode, nowIso, row.code_id);
  }

  db.prepare(
    `INSERT INTO package_code_delivery_history
     (code_id, section, package_ref_key, action, customer_id, customer_code, telegram_user_id, details)
     VALUES (?, 'FREE_ACCESS', ?, 'APP_CODE_CONSUMED', ?, ?, ?, ?)`
  ).run(
    row.code_id,
    FREE_ACCESS_REF_KEY,
    params.freeUserId,
    params.freeUserCode,
    issuedTg,
    `Consumed single-use bot-issued verification code to create FREE STORE account ${params.freeUserCode} (0 points).`
  );

  return {
    codeId: row.code_id,
    appCodeRecordId: row.id,
    telegramUserId: issuedTg,
  };
}

export function listPackageCodes(
  params: {
    section?: PackageCodeSection;
    packageRefKey?: string;
    status?: string;
    q?: string;
    limit?: number;
  },
  explicitDb?: Database.Database
) {
  const db = getPkgDb(explicitDb);
  expireStaleFreeAppCodesInternal(db);

  const clauses: string[] = [];
  const binds: unknown[] = [];

  if (params.section) {
    clauses.push('section = ?');
    binds.push(params.section);
  }
  if (params.packageRefKey) {
    clauses.push('package_ref_key = ?');
    binds.push(params.packageRefKey.trim());
  }
  if (params.status && params.status !== 'ALL') {
    clauses.push('status = ?');
    binds.push(params.status.trim().toUpperCase());
  }
  if (params.q && params.q.trim()) {
    const like = `%${params.q.trim().toLowerCase()}%`;
    clauses.push(
      `(LOWER(code) LIKE ? OR LOWER(assigned_customer_code) LIKE ? OR LOWER(payment_reference) LIKE ? OR LOWER(telegram_user_id) LIKE ? OR LOWER(package_label_snapshot) LIKE ?)`
    );
    binds.push(like, like, like, like, like);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = Math.max(1, Math.min(500, Number(params.limit) || 200));

  return db
    .prepare(
      `SELECT id, section, package_ref_key, package_label_snapshot, batch_id, code, status,
              payment_method, payment_reference, assigned_customer_id, assigned_customer_code,
              telegram_user_id, reserved_at, delivered_at, redeemed_at, expires_at, created_at, updated_at
       FROM package_codes
       ${whereSql}
       ORDER BY id DESC
       LIMIT ?`
    )
    .all(...binds, limit) as Omit<PackageCodeRow, 'code_norm' | 'code_hash'>[];
}

export function listPackageBatches(section?: PackageCodeSection, explicitDb?: Database.Database) {
  const db = getPkgDb(explicitDb);
  if (section) {
    return db
      .prepare('SELECT * FROM package_code_batches WHERE section = ? ORDER BY id DESC LIMIT 100')
      .all(section) as PackageCodeBatchRow[];
  }
  return db
    .prepare('SELECT * FROM package_code_batches ORDER BY id DESC LIMIT 150')
    .all() as PackageCodeBatchRow[];
}

export function listPackageDeliveryHistory(
  params: { section?: PackageCodeSection; limit?: number },
  explicitDb?: Database.Database
) {
  const db = getPkgDb(explicitDb);
  const limit = Math.max(1, Math.min(500, Number(params.limit) || 150));
  if (params.section) {
    return db
      .prepare(
        'SELECT * FROM package_code_delivery_history WHERE section = ? ORDER BY id DESC LIMIT ?'
      )
      .all(params.section, limit) as PackageCodeHistoryRow[];
  }
  return db
    .prepare('SELECT * FROM package_code_delivery_history ORDER BY id DESC LIMIT ?')
    .all(limit) as PackageCodeHistoryRow[];
}

export function listFreeAppVerificationLogs(limit = 150, explicitDb?: Database.Database) {
  const db = getPkgDb(explicitDb);
  expireStaleFreeAppCodesInternal(db);
  return db
    .prepare(
      `SELECT id, code_id, code_hint, code_source, telegram_user_id, status, expires_at,
              created_at, redeemed_at, resulting_free_user_id, resulting_free_user_code, note
       FROM free_app_registration_codes
       ORDER BY id DESC
       LIMIT ?`
    )
    .all(Math.max(1, Math.min(500, limit))) as Omit<FreeAppRegistrationCodeRow, 'code_hash'>[];
}

export function togglePackageCodeDisabledStatus(
  codeId: number,
  adminUsername: string,
  explicitDb?: Database.Database
) {
  const db = getPkgDb(explicitDb);
  return db.transaction(() => {
    const existing = db.prepare('SELECT * FROM package_codes WHERE id = ?').get(codeId) as
      | PackageCodeRow
      | undefined;
    if (!existing) {
      throw new PackageCodesError('Package code not found.', 404, 'CODE_NOT_FOUND');
    }
    if (existing.status === 'DELIVERED' || existing.status === 'REDEEMED') {
      throw new PackageCodesError(
        `Delivered or redeemed codes (${existing.status}) are permanently preserved in history and cannot be altered or deleted.`,
        409,
        'PROTECTED_HISTORICAL_CODE'
      );
    }
    if (existing.status === 'RESERVED' || existing.status === 'EXPIRED') {
      throw new PackageCodesError(
        `Cannot toggle code in status ${existing.status}.`,
        409,
        'INVALID_STATUS_TRANSITION'
      );
    }

    const nextStatus: PackageCodeStatus = existing.status === 'AVAILABLE' ? 'DISABLED' : 'AVAILABLE';
    db.prepare('UPDATE package_codes SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(
      nextStatus,
      codeId
    );
    if (existing.section === 'FREE_ACCESS') {
      db.prepare('UPDATE free_app_registration_codes SET status = ? WHERE code_id = ?').run(
        nextStatus,
        codeId
      );
    }
    db.prepare(
      `INSERT INTO package_code_delivery_history
       (code_id, section, package_ref_key, batch_id, action, admin_username, details)
       VALUES (?, ?, ?, ?, 'STATUS_CHANGED', ?, ?)`
    ).run(
      codeId,
      existing.section,
      existing.package_ref_key,
      existing.batch_id,
      adminUsername,
      `Changed code status from ${existing.status} to ${nextStatus}.`
    );

    if (nextStatus === 'DISABLED') {
      replenishPackageCodesIfNeededTx(
        db,
        existing.section,
        existing.package_ref_key,
        'ADMIN_CODE_DISABLED'
      );
    }

    return db.prepare('SELECT * FROM package_codes WHERE id = ?').get(codeId) as PackageCodeRow;
  }).immediate();
}

function resolveVipCustomer(
  db: Database.Database,
  customerIdentifier: string
): { id: number; user_code: string; username: string; status: string } {
  const clean = (customerIdentifier || '').trim();
  if (!clean) {
    throw new PackageCodesError('VIP customer ID or 7-digit user code is required.', 400, 'INVALID_CUSTOMER');
  }
  const byCode = db
    .prepare('SELECT id, user_code, username, status FROM users WHERE user_code = ?')
    .get(clean) as { id: number; user_code: string; username: string; status: string } | undefined;
  const user =
    byCode ||
    (/^\d+$/.test(clean)
      ? (db
          .prepare('SELECT id, user_code, username, status FROM users WHERE id = ?')
          .get(Number(clean)) as
          | { id: number; user_code: string; username: string; status: string }
          | undefined)
      : undefined);
  if (!user) {
    throw new PackageCodesError('VIP customer account not found.', 404, 'CUSTOMER_NOT_FOUND');
  }
  if (user.status === 'blocked') {
    throw new PackageCodesError('VIP customer account is blocked.', 403, 'CUSTOMER_BLOCKED');
  }
  return user;
}

/**
 * Atomically assigns and delivers one AVAILABLE VIP ACCESS code upon verified payment.
 * Prevents duplicate delivery per payment reference and records full delivery history.
 */
export function assignVerifiedVipAccessCode(
  input: {
    optionKey: string;
    customerIdentifier: string;
    paymentReference: string;
    adminUsername: string;
    note?: string;
  },
  explicitDb?: Database.Database
) {
  const db = getPkgDb(explicitDb);
  const opt = VIP_ACCESS_OPTION_DEFINITIONS.find((o) => o.key === (input.optionKey || '').trim());
  if (!opt) {
    throw new PackageCodesError(
      'Invalid VIP Access option. Must be VIP_200_STARS or VIP_USDT_2_55.',
      400,
      'INVALID_VIP_OPTION'
    );
  }

  const paymentRef = sanitizeCodeInput(input.paymentReference, 3, 128);
  if (!paymentRef) {
    throw new PackageCodesError(
      'A valid verified payment reference is required.',
      400,
      'MISSING_PAYMENT_REFERENCE'
    );
  }

  return db.transaction(() => {
    const customer = resolveVipCustomer(db, input.customerIdentifier);

    const existingDelivery = db
      .prepare(
        `SELECT id, assigned_customer_code FROM package_codes
         WHERE section = 'VIP_ACCESS' AND payment_reference = ?`
      )
      .get(paymentRef) as { id: number; assigned_customer_code: string } | undefined;
    if (existingDelivery) {
      throw new PackageCodesError(
        `Payment reference "${paymentRef}" has already been delivered a VIP ACCESS code (User ${existingDelivery.assigned_customer_code}).`,
        409,
        'DUPLICATE_PAYMENT_DELIVERY'
      );
    }

    const candidate = db
      .prepare(
        `SELECT * FROM package_codes
         WHERE section = 'VIP_ACCESS' AND package_ref_key = ? AND status = 'AVAILABLE'
         ORDER BY id ASC LIMIT 1`
      )
      .get(opt.key) as PackageCodeRow | undefined;

    if (!candidate) {
      throw new PackageCodesError(
        `No available VIP ACCESS codes remaining for ${opt.label}. Please add a batch first.`,
        409,
        'NO_CODES_AVAILABLE'
      );
    }

    const nowIso = new Date().toISOString();
    const upd = db
      .prepare(
        `UPDATE package_codes
         SET status = 'DELIVERED',
             payment_method = ?,
             payment_reference = ?,
             assigned_customer_id = ?,
             assigned_customer_code = ?,
             delivered_at = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status = 'AVAILABLE'`
      )
      .run(opt.paymentMethod, paymentRef, customer.id, customer.user_code, nowIso, candidate.id);

    if (upd.changes !== 1) {
      throw new PackageCodesError('Concurrent assignment conflict. Please retry.', 409, 'ASSIGN_CONFLICT');
    }

    db.prepare(
      `INSERT INTO package_code_delivery_history
       (code_id, section, package_ref_key, batch_id, action, customer_id, customer_code,
        payment_method, payment_reference, admin_username, details)
       VALUES (?, 'VIP_ACCESS', ?, ?, 'VIP_PAYMENT_ASSIGNED', ?, ?, ?, ?, ?, ?)`
    ).run(
      candidate.id,
      opt.key,
      candidate.batch_id,
      customer.id,
      customer.user_code,
      opt.paymentMethod,
      paymentRef,
      input.adminUsername,
      input.note
        ? `Assigned VIP code to ${customer.user_code}: ${input.note.trim().slice(0, 140)}`
        : `Assigned VIP code to ${customer.user_code} (${opt.label}).`
    );

    replenishPackageCodesIfNeededTx(db, 'VIP_ACCESS', opt.key, 'ADMIN_VIP_DELIVERED');

    const updated = db
      .prepare('SELECT * FROM package_codes WHERE id = ?')
      .get(candidate.id) as PackageCodeRow;

    return {
      code: updated.code,
      record: updated,
      customer: {
        id: customer.id,
        user_code: customer.user_code,
        username: customer.username,
      },
    };
  }).immediate();
}

/**
 * Atomically delivers (and optionally redeems for Website Stars) one AVAILABLE Stars or USDT package code.
 */
export function deliverVerifiedPackageCode(
  input: {
    section: 'STARS' | 'USDT';
    packageRefKey: string;
    customerIdentifier: string;
    paymentReference: string;
    adminUsername: string;
    creditStarsImmediately?: boolean;
  },
  explicitDb?: Database.Database
) {
  const db = getPkgDb(explicitDb);
  const target = resolvePackageTarget(db, input.section, input.packageRefKey);
  const paymentRef = sanitizeCodeInput(input.paymentReference, 3, 128);
  if (!paymentRef) {
    throw new PackageCodesError('A verified payment reference is required.', 400, 'MISSING_PAYMENT_REFERENCE');
  }
  const paymentMethod = input.section === 'STARS' ? 'TELEGRAM_STARS' : 'USDT';

  return db.transaction(() => {
    const customer = resolveVipCustomer(db, input.customerIdentifier);

    const existingDelivery = db
      .prepare(
        `SELECT id, assigned_customer_code FROM package_codes
         WHERE section = ? AND payment_reference = ?`
      )
      .get(input.section, paymentRef) as { id: number; assigned_customer_code: string } | undefined;
    if (existingDelivery) {
      throw new PackageCodesError(
        `Payment reference "${paymentRef}" already delivered a ${input.section} code.`,
        409,
        'DUPLICATE_PAYMENT_DELIVERY'
      );
    }

    const candidate = db
      .prepare(
        `SELECT * FROM package_codes
         WHERE section = ? AND package_ref_key = ? AND status = 'AVAILABLE'
         ORDER BY id ASC LIMIT 1`
      )
      .get(input.section, target.refKey) as PackageCodeRow | undefined;

    if (!candidate) {
      throw new PackageCodesError(
        `No available ${input.section} codes remaining for ${target.label}.`,
        409,
        'NO_CODES_AVAILABLE'
      );
    }

    const nowIso = new Date().toISOString();
    const settings = getPackageCodeSettings(db);
    let creditedStars = 0;

    if (input.creditStarsImmediately) {
      if (input.section === 'STARS') {
        const pkg = db
          .prepare('SELECT credited_balance FROM topup_packages WHERE id = ?')
          .get(Number(target.refKey)) as { credited_balance: number } | undefined;
        creditedStars = pkg?.credited_balance || 0;
      } else {
        const pkg = db
          .prepare('SELECT usdt_amount FROM usdt_packages WHERE id = ?')
          .get(Number(target.refKey)) as { usdt_amount: number } | undefined;
        creditedStars = computeWebsiteStarsFromUsdt(
          pkg?.usdt_amount || 0,
          settings.stars_unit_amount,
          settings.usd_per_stars_unit,
          settings.usdt_rounding_mode
        );
      }
      creditedStars = Math.round((creditedStars + Number.EPSILON) * 100) / 100;
    }

    const nextStatus: PackageCodeStatus = input.creditStarsImmediately && creditedStars > 0 ? 'REDEEMED' : 'DELIVERED';
    const upd = db
      .prepare(
        `UPDATE package_codes
         SET status = ?,
             payment_method = ?,
             payment_reference = ?,
             assigned_customer_id = ?,
             assigned_customer_code = ?,
             delivered_at = ?,
             redeemed_at = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status = 'AVAILABLE'`
      )
      .run(
        nextStatus,
        paymentMethod,
        paymentRef,
        customer.id,
        customer.user_code,
        nowIso,
        nextStatus === 'REDEEMED' ? nowIso : null,
        candidate.id
      );

    if (upd.changes !== 1) {
      throw new PackageCodesError('Concurrent package code assignment conflict.', 409, 'ASSIGN_CONFLICT');
    }

    let balanceAfter: number | null = null;
    if (nextStatus === 'REDEEMED' && creditedStars > 0) {
      ensureBalanceTables(db);
      db.prepare(
        `INSERT INTO user_balances (user_id, balance, updated_at)
         VALUES (?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(user_id) DO UPDATE SET
           balance = ROUND(balance + excluded.balance, 2),
           updated_at = CURRENT_TIMESTAMP`
      ).run(customer.id, creditedStars);

      const balRow = db
        .prepare('SELECT balance FROM user_balances WHERE user_id = ?')
        .get(customer.id) as { balance: number };
      balanceAfter = Math.round((balRow.balance + Number.EPSILON) * 100) / 100;

      const txUid = `TXN-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
      db.prepare(
        `INSERT INTO balance_transactions (
          tx_uid, user_id, user_code_snapshot, username_snapshot,
          tx_type, amount_added, amount_deducted, balance_after,
          related_order_id, note, status
        ) VALUES (?, ?, ?, ?, 'TOP-UP CREDIT', ?, 0, ?, ?, ?, 'COMPLETED')`
      ).run(
        txUid,
        customer.id,
        customer.user_code,
        customer.username,
        creditedStars,
        balanceAfter,
        `PKGCODE-${candidate.id}`,
        `${input.section} package code ${candidate.code} redeemed (${target.label})`
      );
    }

    db.prepare(
      `INSERT INTO package_code_delivery_history
       (code_id, section, package_ref_key, batch_id, action, customer_id, customer_code,
        payment_method, payment_reference, admin_username, details)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      candidate.id,
      input.section,
      target.refKey,
      candidate.batch_id,
      nextStatus,
      customer.id,
      customer.user_code,
      paymentMethod,
      paymentRef,
      input.adminUsername,
      nextStatus === 'REDEEMED'
        ? `Delivered & credited ${creditedStars} Website Stars to ${customer.user_code}.`
        : `Delivered code for ${target.label} to ${customer.user_code}.`
    );

    replenishPackageCodesIfNeededTx(db, input.section, target.refKey, 'ADMIN_VERIFIED_DELIVERY');

    const updated = db.prepare('SELECT * FROM package_codes WHERE id = ?').get(candidate.id) as PackageCodeRow;
    return {
      code: updated.code,
      record: updated,
      creditedStars,
      balanceAfter,
    };
  }).immediate();
}

export function getAppConnectionPublicConfig(explicitDb?: Database.Database): AppConnectionPublicRow {
  const db = getPkgDb(explicitDb);
  const row = db.prepare('SELECT * FROM app_connection_settings WHERE id = 1').get() as {
    api_base_url: string;
    api_secret_enc: string;
    api_secret_hint: string;
    connection_status: AppConnectionStatus;
    auto_sync_enabled: number;
    last_sync_at: string | null;
    last_error: string;
    updated_at: string;
  };
  const decrypted = decryptSecret(row.api_secret_enc);
  return {
    api_base_url: row.api_base_url || '',
    has_api_secret: Boolean(decrypted),
    api_secret_hint: row.api_secret_hint || '',
    connection_status: row.connection_status || 'NOT_CONNECTED',
    auto_sync_enabled: row.auto_sync_enabled === 1,
    last_sync_at: row.last_sync_at || null,
    last_error: row.last_error || '',
    updated_at: row.updated_at,
  };
}

export function getDecryptedAppConnectionSecret(explicitDb?: Database.Database): string {
  const db = getPkgDb(explicitDb);
  const row = db
    .prepare('SELECT api_secret_enc FROM app_connection_settings WHERE id = 1')
    .get() as { api_secret_enc: string } | undefined;
  return decryptSecret(row?.api_secret_enc) || '';
}

export function updateAppConnectionConfig(
  input: {
    api_base_url?: string;
    api_secret?: string;
    clear_api_secret?: boolean;
    auto_sync_enabled?: boolean;
  },
  explicitDb?: Database.Database
): AppConnectionPublicRow {
  const db = getPkgDb(explicitDb);
  const current = db.prepare('SELECT * FROM app_connection_settings WHERE id = 1').get() as {
    api_base_url: string;
    api_secret_enc: string;
    api_secret_hint: string;
    connection_status: AppConnectionStatus;
    auto_sync_enabled: number;
    last_sync_at: string | null;
    last_error: string;
  };

  let nextUrl = current.api_base_url;
  if (input.api_base_url !== undefined) {
    const trimmed = String(input.api_base_url).trim();
    if (!trimmed) {
      nextUrl = '';
    } else {
      let parsed: URL;
      try {
        parsed = new URL(trimmed);
      } catch {
        throw new PackageCodesError('Invalid API Base URL format.', 400, 'INVALID_API_BASE_URL');
      }
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new PackageCodesError('API Base URL must use https:// or http://.', 400, 'INVALID_API_BASE_URL');
      }
      nextUrl = parsed.toString().replace(/\/+$/, '');
    }
  }

  let nextSecretEnc = current.api_secret_enc;
  let nextSecretHint = current.api_secret_hint;
  if (input.clear_api_secret) {
    nextSecretEnc = '';
    nextSecretHint = '';
  } else if (typeof input.api_secret === 'string' && input.api_secret.trim()) {
    const rawSecret = input.api_secret.trim();
    if (rawSecret.length < 16 || rawSecret.length > 256) {
      throw new PackageCodesError(
        'API secret must be between 16 and 256 characters.',
        400,
        'INVALID_API_SECRET'
      );
    }
    nextSecretEnc = encryptSecret(rawSecret);
    nextSecretHint = maskSecretHint(rawSecret);
  }

  const nextAutoSync =
    input.auto_sync_enabled !== undefined ? (input.auto_sync_enabled ? 1 : 0) : current.auto_sync_enabled;
  const hasSecret = Boolean(decryptSecret(nextSecretEnc));
  const nextStatus: AppConnectionStatus =
    !nextUrl || !hasSecret ? 'NOT_CONNECTED' : current.connection_status;

  db.prepare(
    `UPDATE app_connection_settings
     SET api_base_url = ?,
         api_secret_enc = ?,
         api_secret_hint = ?,
         connection_status = ?,
         auto_sync_enabled = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = 1`
  ).run(nextUrl, nextSecretEnc, nextSecretHint, nextStatus, nextAutoSync);

  return getAppConnectionPublicConfig(db);
}

export function recordAppConnectionTestOutcome(
  input: {
    status: AppConnectionStatus;
    errorMessage: string;
    syncedAt?: string | null;
  },
  explicitDb?: Database.Database
): AppConnectionPublicRow {
  const db = getPkgDb(explicitDb);
  db.prepare(
    `UPDATE app_connection_settings
     SET connection_status = ?,
         last_error = ?,
         last_sync_at = COALESCE(?, last_sync_at),
         updated_at = CURRENT_TIMESTAMP
     WHERE id = 1`
  ).run(input.status, (input.errorMessage || '').slice(0, 400), input.syncedAt ?? null);
  return getAppConnectionPublicConfig(db);
}

export function recordAppConnectionNonce(
  nonce: string,
  ttlMs = 120_000,
  explicitDb?: Database.Database
): boolean {
  const db = getPkgDb(explicitDb);
  const nowIso = new Date().toISOString();
  db.prepare('DELETE FROM app_connection_nonces WHERE expires_at <= ?').run(nowIso);
  const expiresAt = new Date(Date.now() + ttlMs).toISOString();
  try {
    db.prepare('INSERT INTO app_connection_nonces (nonce, expires_at) VALUES (?, ?)').run(
      nonce,
      expiresAt
    );
    return true;
  } catch {
    return false;
  }
}

export function reservePackageCodeForChannelTx(
  db: Database.Database,
  params: {
    section: 'STARS' | 'USDT' | 'VIP_ACCESS';
    packageRefKey: string;
    channel: 'TELEGRAM_BOT' | 'WEBSITE';
    orderUid: string;
    telegramUserId?: string;
    paymentMethod: string;
    expiresAtIso: string;
    adminUsername?: string;
  }
): PackageCodeRow {
  ensurePackageCodesTables(db);
  const candidate = db
    .prepare(
      `SELECT * FROM package_codes
       WHERE section = ? AND package_ref_key = ? AND status = 'AVAILABLE'
       ORDER BY id ASC LIMIT 1`
    )
    .get(params.section, params.packageRefKey) as PackageCodeRow | undefined;

  if (!candidate) {
    throw new PackageCodesError(
      'No available codes remaining in stock for this package.',
      409,
      'NO_CODES_AVAILABLE'
    );
  }

  const nowIso = new Date().toISOString();
  const upd = db
    .prepare(
      `UPDATE package_codes
       SET status = 'RESERVED',
           payment_method = ?,
           payment_reference = ?,
           telegram_user_id = ?,
           reserved_at = ?,
           expires_at = ?,
           reserved_channel = ?,
           reserved_order_uid = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND status = 'AVAILABLE'`
    )
    .run(
      params.paymentMethod,
      params.orderUid,
      params.telegramUserId || '',
      nowIso,
      params.expiresAtIso,
      params.channel,
      params.orderUid,
      candidate.id
    );

  if (upd.changes !== 1) {
    throw new PackageCodesError('Concurrent reservation conflict. Please retry.', 409, 'RESERVE_CONFLICT');
  }

  db.prepare(
    `INSERT INTO package_code_delivery_history
     (code_id, section, package_ref_key, batch_id, action, telegram_user_id, payment_method, payment_reference, admin_username, details)
     VALUES (?, ?, ?, ?, 'RESERVED_FOR_ORDER', ?, ?, ?, ?, ?)`
  ).run(
    candidate.id,
    params.section,
    params.packageRefKey,
    candidate.batch_id,
    params.telegramUserId || '',
    params.paymentMethod,
    params.orderUid,
    params.adminUsername || params.channel,
    `Reserved code #${candidate.id} for ${params.channel} order ${params.orderUid} until ${params.expiresAtIso}.`
  );

  replenishPackageCodesIfNeededTx(
    db,
    params.section,
    params.packageRefKey,
    `${params.channel}_RESERVATION`
  );

  return db.prepare('SELECT * FROM package_codes WHERE id = ?').get(candidate.id) as PackageCodeRow;
}

export function releaseReservedPackageCodeTx(
  db: Database.Database,
  params: {
    codeId: number;
    orderUid: string;
    reason: string;
    adminUsername?: string;
  }
): boolean {
  ensurePackageCodesTables(db);
  const existing = db.prepare('SELECT * FROM package_codes WHERE id = ?').get(params.codeId) as
    | PackageCodeRow
    | undefined;
  if (!existing) return false;

  const upd = db
    .prepare(
      `UPDATE package_codes
       SET status = 'AVAILABLE',
           payment_method = '',
           payment_reference = '',
           telegram_user_id = '',
           reserved_at = NULL,
           expires_at = NULL,
           reserved_channel = '',
           reserved_order_uid = '',
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND status = 'RESERVED' AND reserved_order_uid = ?`
    )
    .run(params.codeId, params.orderUid);

  if (upd.changes !== 1) return false;

  db.prepare(
    `INSERT INTO package_code_delivery_history
     (code_id, section, package_ref_key, batch_id, action, telegram_user_id, payment_reference, admin_username, details)
     VALUES (?, ?, ?, ?, 'RESERVATION_RELEASED', ?, ?, ?, ?)`
  ).run(
    existing.id,
    existing.section,
    existing.package_ref_key,
    existing.batch_id,
    existing.telegram_user_id || '',
    params.orderUid,
    params.adminUsername || 'SYSTEM_EXPIRY',
    params.reason.slice(0, 240)
  );

  return true;
}

export function completeReservedPackageCodeTx(
  db: Database.Database,
  params: {
    codeId: number;
    orderUid: string;
    paymentMethod: string;
    paymentReference: string;
    telegramUserId?: string;
    customerId?: number | null;
    customerCode?: string;
    adminUsername?: string;
    details?: string;
  }
): PackageCodeRow {
  ensurePackageCodesTables(db);
  const nowIso = new Date().toISOString();
  const upd = db
    .prepare(
      `UPDATE package_codes
       SET status = 'DELIVERED',
           payment_method = ?,
           payment_reference = ?,
           telegram_user_id = ?,
           assigned_customer_id = ?,
           assigned_customer_code = ?,
           delivered_at = ?,
           expires_at = NULL,
           reserved_channel = '',
           reserved_order_uid = '',
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND status = 'RESERVED' AND reserved_order_uid = ?`
    )
    .run(
      params.paymentMethod,
      params.paymentReference,
      params.telegramUserId || '',
      params.customerId ?? null,
      params.customerCode || '',
      nowIso,
      params.codeId,
      params.orderUid
    );

  if (upd.changes !== 1) {
    throw new PackageCodesError(
      'Reserved package code is no longer reserved for this order.',
      409,
      'RESERVATION_LOST'
    );
  }

  const delivered = db.prepare('SELECT * FROM package_codes WHERE id = ?').get(params.codeId) as PackageCodeRow;
  db.prepare(
    `INSERT INTO package_code_delivery_history
     (code_id, section, package_ref_key, batch_id, action, customer_id, customer_code,
      telegram_user_id, payment_method, payment_reference, admin_username, details)
     VALUES (?, ?, ?, ?, 'BOT_CODE_DELIVERED', ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    delivered.id,
    delivered.section,
    delivered.package_ref_key,
    delivered.batch_id,
    params.customerId ?? null,
    params.customerCode || '',
    params.telegramUserId || '',
    params.paymentMethod,
    params.paymentReference,
    params.adminUsername || 'BOT_AUTO_DELIVERY',
    (params.details || `Delivered code for order ${params.orderUid}.`).slice(0, 240)
  );

  replenishPackageCodesIfNeededTx(
    db,
    delivered.section,
    delivered.package_ref_key,
    'BOT_ORDER_DELIVERED'
  );

  return delivered;
}

export function deliverAvailablePackageCodeDirectTx(
  db: Database.Database,
  params: {
    section: 'STARS' | 'USDT' | 'VIP_ACCESS';
    packageRefKey: string;
    orderUid: string;
    paymentMethod: string;
    paymentReference: string;
    telegramUserId?: string;
    customerId?: number | null;
    customerCode?: string;
    adminUsername?: string;
    details?: string;
  }
): PackageCodeRow {
  ensurePackageCodesTables(db);
  const candidate = db
    .prepare(
      `SELECT * FROM package_codes
       WHERE section = ? AND package_ref_key = ? AND status = 'AVAILABLE'
       ORDER BY id ASC LIMIT 1`
    )
    .get(params.section, params.packageRefKey) as PackageCodeRow | undefined;

  if (!candidate) {
    throw new PackageCodesError(
      'No available codes remaining in stock for this package.',
      409,
      'NO_CODES_AVAILABLE'
    );
  }

  const nowIso = new Date().toISOString();
  const upd = db
    .prepare(
      `UPDATE package_codes
       SET status = 'DELIVERED',
           payment_method = ?,
           payment_reference = ?,
           telegram_user_id = ?,
           assigned_customer_id = ?,
           assigned_customer_code = ?,
           delivered_at = ?,
           expires_at = NULL,
           reserved_channel = '',
           reserved_order_uid = '',
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND status = 'AVAILABLE'`
    )
    .run(
      params.paymentMethod,
      params.paymentReference,
      params.telegramUserId || '',
      params.customerId ?? null,
      params.customerCode || '',
      nowIso,
      candidate.id
    );

  if (upd.changes !== 1) {
    throw new PackageCodesError('Concurrent code delivery conflict.', 409, 'ASSIGN_CONFLICT');
  }

  const delivered = db.prepare('SELECT * FROM package_codes WHERE id = ?').get(candidate.id) as PackageCodeRow;
  db.prepare(
    `INSERT INTO package_code_delivery_history
     (code_id, section, package_ref_key, batch_id, action, customer_id, customer_code,
      telegram_user_id, payment_method, payment_reference, admin_username, details)
     VALUES (?, ?, ?, ?, 'BOT_CODE_DELIVERED', ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    delivered.id,
    delivered.section,
    delivered.package_ref_key,
    delivered.batch_id,
    params.customerId ?? null,
    params.customerCode || '',
    params.telegramUserId || '',
    params.paymentMethod,
    params.paymentReference,
    params.adminUsername || 'BOT_ADMIN_RESOLVE',
    (params.details || `Delivered code directly for order ${params.orderUid}.`).slice(0, 240)
  );

  replenishPackageCodesIfNeededTx(
    db,
    delivered.section,
    delivered.package_ref_key,
    'BOT_DIRECT_DELIVERY'
  );

  return delivered;
}

