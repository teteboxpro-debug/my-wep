import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import type Database from 'better-sqlite3';
import { getDb } from './db.ts';
import { resolveProductDownloadUrl } from './deliveryDb.ts';
import {
  decryptSecret,
  derivePurposeSecret,
  encryptSecret,
  generateSevenDigitUserId,
  maskSecretHint,
  normalizeContact,
  signServerPayload,
  timingSafeEqualStr,
  validateDownloadLinkOrRef,
  validateSafeUrl,
} from './security.ts';
import {
  bindVideoRecordToEntity,
  ensureVideoTables,
  getVideoRecordById,
  STORE_VIDEO_MAX_BYTES,
  STORE_VIDEO_MAX_MB,
  toVideoAdminMeta,
  toVideoPublicMeta,
  type DeliveryMode,
  type PreferredDelivery,
  type VideoAdminMeta,
  type VideoPublicMeta,
} from './videosDb.ts';
import {
  consumeFreeAppRegistrationCodeTx,
  getFreeStoreAppVerificationRequired,
  sanitizeCodeInput,
  validateNumericTelegramUserId,
} from './packageCodesDb.ts';

export type FraudRiskLevel = 'LOW' | 'MEDIUM' | 'HIGH';

export const REWARD_POINTS_PER_REFERRAL = 2;
export const REWARD_POINTS_PER_VIDEO_AD = 2;
export const MAX_ADS_PER_12H = 10;
export const MAX_AD_POINTS_PER_12H = 20;
export const AD_WINDOW_MS = 12 * 60 * 60 * 1000; // Rolling 12 hours
export const MAX_MANUAL_POINTS_ADD = 100_000; // Safe single-operation upper bound for admin manual points addition

export interface FreeStoreUserRow {
  id: number;
  user_code: string;
  username: string;
  contact_type: 'telegram' | 'whatsapp' | 'email';
  contact_value: string;
  password_hash: string;
  activation_code_id: number | null;
  activation_code_used: string | null;
  referral_code: string;
  points_balance: number;
  total_referral_count: number;
  total_referral_points: number;
  total_ads_watched: number;
  total_ad_points: number;
  status: 'active' | 'blocked';
  login_failed_attempts: number;
  registration_ip_hash: string | null;
  registration_ua_hash: string | null;
  last_login: string | null;
  created_at: string;
  updated_at: string;
}

export interface FreeStoreActivationCodeRow {
  id: number;
  code: string;
  is_active: number;
  single_use: number;
  used_count: number;
  used_at: string | null;
  used_by_free_user_id: number | null;
  expires_at: string | null;
  note: string;
  created_at: string;
  updated_at: string;
  used_by_user_code?: string | null;
  used_by_username?: string | null;
}

export interface GetFreeAdSettingsPublicAdmin {
  provider_name: string;
  ads_enabled: number;
  video_only_confirmed: number;
  allowed_countries: string;
  provider_publisher_id: string;
  provider_placement_id: string;
  provider_video_player_url: string;
  has_api_key: boolean;
  api_key_hint: string;
  has_postback_secret: boolean;
  postback_secret_hint: string;
  is_configured: boolean;
  updated_at: string;
}

export interface GetFreeAdSlotRow {
  id: number;
  slot_number: number;
  title: string;
  provider_ad_unit_id: string;
  video_embed_url: string;
  is_active: number;
  updated_at: string;
}

export interface GetFreePointsProductRow {
  id: number;
  name: string;
  description: string;
  points_price: number;
  download_url: string;
  download_code: string;
  video_id: number | null;
  delivery_mode: DeliveryMode;
  preferred_delivery: PreferredDelivery;
  is_available: number;
  is_enabled: number;
  sample_image_1: string | null;
  sample_image_2: string | null;
  sample_image_3: string | null;
  created_at: string;
  updated_at: string;
}

export interface FreeStorePointsPurchaseRow {
  id: number;
  order_uid: string;
  free_user_id: number;
  user_code: string;
  product_id: number;
  product_name_snapshot: string;
  points_spent: number;
  download_url_snapshot: string;
  client_request_id: string | null;
  status: 'COMPLETED' | 'REFUNDED';
  created_at: string;
}

export class GetFreeRewardsError extends Error {
  statusCode: number;
  code: string;
  meta?: Record<string, unknown>;

  constructor(
    message: string,
    statusCode = 400,
    code = 'GET_FREE_REWARDS_ERROR',
    meta?: Record<string, unknown>
  ) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.meta = meta;
  }
}

const initializedDbs = new WeakSet<Database.Database>();

export function ensureGetFreeRewardsTables(db: Database.Database): void {
  if (initializedDbs.has(db)) return;

  db.exec(`
    CREATE TABLE IF NOT EXISTS free_store_activation_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      is_active INTEGER NOT NULL DEFAULT 1,
      single_use INTEGER NOT NULL DEFAULT 1,
      used_count INTEGER NOT NULL DEFAULT 0,
      used_at TEXT,
      used_by_free_user_id INTEGER,
      expires_at TEXT,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_fs_activation_codes_lower
      ON free_store_activation_codes(LOWER(code));

    CREATE TABLE IF NOT EXISTS free_store_users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_code TEXT NOT NULL UNIQUE,
      username TEXT NOT NULL,
      contact_type TEXT NOT NULL CHECK(contact_type IN ('telegram', 'whatsapp', 'email')),
      contact_value TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      activation_code_id INTEGER REFERENCES free_store_activation_codes(id) ON DELETE SET NULL,
      activation_code_used TEXT,
      referral_code TEXT NOT NULL UNIQUE,
      points_balance INTEGER NOT NULL DEFAULT 0 CHECK(points_balance >= 0),
      total_referral_count INTEGER NOT NULL DEFAULT 0,
      total_referral_points INTEGER NOT NULL DEFAULT 0,
      total_ads_watched INTEGER NOT NULL DEFAULT 0,
      total_ad_points INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'blocked')),
      login_failed_attempts INTEGER NOT NULL DEFAULT 0,
      registration_ip_hash TEXT,
      registration_ua_hash TEXT,
      last_login TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_fs_users_contact_lower
      ON free_store_users(LOWER(contact_value));
    CREATE INDEX IF NOT EXISTS idx_fs_users_code
      ON free_store_users(user_code);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_fs_users_ref_lower
      ON free_store_users(LOWER(referral_code));

    CREATE TABLE IF NOT EXISTS free_store_sessions (
      token_hash TEXT PRIMARY KEY,
      free_user_id INTEGER NOT NULL REFERENCES free_store_users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      ip_address TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_fs_sessions_user
      ON free_store_sessions(free_user_id, expires_at);

    CREATE TABLE IF NOT EXISTS free_store_devices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      device_uid TEXT NOT NULL UNIQUE,
      cookie_hash TEXT UNIQUE,
      client_id_hash TEXT,
      fingerprint_hash TEXT,
      last_ip_hash TEXT,
      last_ip_subnet_hash TEXT,
      last_ua_hash TEXT,
      referral_reward_claimed INTEGER NOT NULL DEFAULT 0,
      first_rewarded_free_user_id INTEGER REFERENCES free_store_users(id) ON DELETE SET NULL,
      first_rewarded_referral_id INTEGER,
      referral_restricted INTEGER NOT NULL DEFAULT 0,
      restriction_reason TEXT,
      accounts_count INTEGER NOT NULL DEFAULT 0,
      risk_level TEXT NOT NULL DEFAULT 'LOW' CHECK(risk_level IN ('LOW', 'MEDIUM', 'HIGH')),
      last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_fs_devices_client_hash
      ON free_store_devices(client_id_hash);
    CREATE INDEX IF NOT EXISTS idx_fs_devices_fp_hash
      ON free_store_devices(fingerprint_hash);

    CREATE TABLE IF NOT EXISTS free_store_device_aliases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      device_id INTEGER NOT NULL REFERENCES free_store_devices(id) ON DELETE CASCADE,
      alias_type TEXT NOT NULL CHECK(alias_type IN ('cookie', 'client_id', 'fingerprint')),
      alias_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(alias_type, alias_hash)
    );
    CREATE INDEX IF NOT EXISTS idx_fs_device_aliases_dev
      ON free_store_device_aliases(device_id);

    CREATE TABLE IF NOT EXISTS free_store_user_devices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      free_user_id INTEGER NOT NULL REFERENCES free_store_users(id) ON DELETE CASCADE,
      device_id INTEGER NOT NULL REFERENCES free_store_devices(id) ON DELETE CASCADE,
      link_source TEXT NOT NULL CHECK(link_source IN ('registration', 'login', 'sync')),
      is_flagged_multi_account INTEGER NOT NULL DEFAULT 0,
      risk_level TEXT NOT NULL DEFAULT 'LOW' CHECK(risk_level IN ('LOW', 'MEDIUM', 'HIGH')),
      risk_flags TEXT NOT NULL DEFAULT '[]',
      legitimate_override INTEGER NOT NULL DEFAULT 0,
      ip_hash TEXT,
      ua_hash TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(free_user_id, device_id)
    );
    CREATE INDEX IF NOT EXISTS idx_fs_user_devices_dev
      ON free_store_user_devices(device_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS free_store_fraud_attempts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      free_user_id INTEGER REFERENCES free_store_users(id) ON DELETE SET NULL,
      free_user_code TEXT,
      device_id INTEGER REFERENCES free_store_devices(id) ON DELETE SET NULL,
      referrer_free_user_id INTEGER REFERENCES free_store_users(id) ON DELETE SET NULL,
      referrer_user_code TEXT,
      attempt_type TEXT NOT NULL,
      risk_level TEXT NOT NULL CHECK(risk_level IN ('LOW', 'MEDIUM', 'HIGH')),
      details TEXT NOT NULL,
      ip_hash TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_fs_fraud_attempts_dev
      ON free_store_fraud_attempts(device_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_fs_fraud_attempts_user
      ON free_store_fraud_attempts(free_user_id, id DESC);

    CREATE TABLE IF NOT EXISTS free_store_referrals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      referrer_free_user_id INTEGER NOT NULL REFERENCES free_store_users(id) ON DELETE CASCADE,
      referrer_user_code TEXT NOT NULL,
      referred_free_user_id INTEGER NOT NULL UNIQUE REFERENCES free_store_users(id) ON DELETE CASCADE,
      referred_user_code TEXT NOT NULL,
      points_awarded INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'CREDITED' CHECK(status IN ('CREDITED', 'BLOCKED_ABUSE', 'PENDING', 'REJECTED')),
      rejection_reason TEXT,
      client_ip_hash TEXT,
      device_id INTEGER REFERENCES free_store_devices(id) ON DELETE SET NULL,
      risk_level TEXT NOT NULL DEFAULT 'LOW' CHECK(risk_level IN ('LOW', 'MEDIUM', 'HIGH')),
      reviewed_by_admin TEXT,
      reviewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_fs_referrals_referrer
      ON free_store_referrals(referrer_free_user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_fs_referrals_ip
      ON free_store_referrals(client_ip_hash, created_at DESC);

    CREATE TABLE IF NOT EXISTS get_free_ad_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      provider_name TEXT NOT NULL DEFAULT 'none',
      ads_enabled INTEGER NOT NULL DEFAULT 0,
      video_only_confirmed INTEGER NOT NULL DEFAULT 0,
      allowed_countries TEXT NOT NULL DEFAULT '',
      provider_publisher_id TEXT NOT NULL DEFAULT '',
      provider_placement_id TEXT NOT NULL DEFAULT '',
      provider_video_player_url TEXT NOT NULL DEFAULT '',
      provider_api_key_enc TEXT,
      provider_api_key_hint TEXT NOT NULL DEFAULT '',
      postback_secret_enc TEXT,
      postback_secret_hint TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS get_free_ad_slots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slot_number INTEGER NOT NULL UNIQUE CHECK(slot_number >= 1 AND slot_number <= 10),
      title TEXT NOT NULL DEFAULT '',
      provider_ad_unit_id TEXT NOT NULL DEFAULT '',
      video_embed_url TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS free_store_ad_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_token TEXT NOT NULL UNIQUE,
      free_user_id INTEGER NOT NULL REFERENCES free_store_users(id) ON DELETE CASCADE,
      slot_number INTEGER NOT NULL,
      provider_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING', 'COMPLETED', 'EXPIRED', 'REJECTED')),
      ip_hash TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      expires_at_ms INTEGER NOT NULL,
      completed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_fs_ad_sessions_user
      ON free_store_ad_sessions(free_user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS free_store_ad_completions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      free_user_id INTEGER NOT NULL REFERENCES free_store_users(id) ON DELETE CASCADE,
      user_code TEXT NOT NULL,
      ad_session_id INTEGER REFERENCES free_store_ad_sessions(id) ON DELETE SET NULL,
      slot_number INTEGER NOT NULL,
      provider_name TEXT NOT NULL,
      external_tx_id TEXT NOT NULL UNIQUE,
      points_awarded INTEGER NOT NULL DEFAULT 2,
      status TEXT NOT NULL DEFAULT 'CREDITED' CHECK(status IN ('CREDITED', 'REJECTED_LIMIT', 'REJECTED_DUPLICATE')),
      raw_metadata TEXT,
      completed_at TEXT NOT NULL,
      completed_at_ms INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_fs_ad_completions_window
      ON free_store_ad_completions(free_user_id, status, completed_at_ms DESC);

    CREATE TABLE IF NOT EXISTS free_store_points_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tx_uid TEXT NOT NULL UNIQUE,
      free_user_id INTEGER NOT NULL REFERENCES free_store_users(id) ON DELETE CASCADE,
      user_code TEXT NOT NULL,
      tx_type TEXT NOT NULL CHECK(tx_type IN ('AD_REWARD', 'REFERRAL_REWARD', 'POINTS_PURCHASE', 'ADMIN_ADJUSTMENT')),
      points_delta INTEGER NOT NULL,
      balance_after INTEGER NOT NULL CHECK(balance_after >= 0),
      status TEXT NOT NULL DEFAULT 'COMPLETED' CHECK(status IN ('COMPLETED', 'FAILED', 'REJECTED')),
      reference_uid TEXT,
      admin_id INTEGER REFERENCES admins(id) ON DELETE SET NULL,
      admin_username TEXT,
      reason TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_fs_points_tx_user
      ON free_store_points_transactions(free_user_id, id DESC);

    CREATE TABLE IF NOT EXISTS get_free_points_products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      points_price INTEGER NOT NULL CHECK(points_price > 0),
      download_url TEXT NOT NULL,
      download_code TEXT NOT NULL DEFAULT '',
      is_available INTEGER NOT NULL DEFAULT 1,
      is_enabled INTEGER NOT NULL DEFAULT 1,
      sample_image_1 TEXT,
      sample_image_2 TEXT,
      sample_image_3 TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS free_store_points_purchases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_uid TEXT NOT NULL UNIQUE,
      free_user_id INTEGER NOT NULL REFERENCES free_store_users(id) ON DELETE CASCADE,
      user_code TEXT NOT NULL,
      product_id INTEGER NOT NULL REFERENCES get_free_points_products(id) ON DELETE RESTRICT,
      product_name_snapshot TEXT NOT NULL,
      points_spent INTEGER NOT NULL CHECK(points_spent > 0),
      download_url_snapshot TEXT NOT NULL,
      client_request_id TEXT,
      status TEXT NOT NULL DEFAULT 'COMPLETED' CHECK(status IN ('COMPLETED', 'REFUNDED')),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(free_user_id, client_request_id)
    );
    CREATE INDEX IF NOT EXISTS idx_fs_points_purchases_user
      ON free_store_points_purchases(free_user_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_fs_points_purchases_product
      ON free_store_points_purchases(product_id, id DESC);
  `);

  // Safely migrate existing free_store_referrals table if REJECTED status or new columns are absent
  const refTableMeta = db
    .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'free_store_referrals'`)
    .get() as { sql?: string } | undefined;

  if (refTableMeta?.sql && !refTableMeta.sql.includes("'REJECTED'")) {
    const migrateReferrals = db.transaction(() => {
      db.exec(`
        ALTER TABLE free_store_referrals RENAME TO free_store_referrals_old;
        CREATE TABLE free_store_referrals (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          referrer_free_user_id INTEGER NOT NULL REFERENCES free_store_users(id) ON DELETE CASCADE,
          referrer_user_code TEXT NOT NULL,
          referred_free_user_id INTEGER NOT NULL UNIQUE REFERENCES free_store_users(id) ON DELETE CASCADE,
          referred_user_code TEXT NOT NULL,
          points_awarded INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'CREDITED' CHECK(status IN ('CREDITED', 'BLOCKED_ABUSE', 'PENDING', 'REJECTED')),
          rejection_reason TEXT,
          client_ip_hash TEXT,
          device_id INTEGER REFERENCES free_store_devices(id) ON DELETE SET NULL,
          risk_level TEXT NOT NULL DEFAULT 'LOW' CHECK(risk_level IN ('LOW', 'MEDIUM', 'HIGH')),
          reviewed_by_admin TEXT,
          reviewed_at TEXT,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        INSERT INTO free_store_referrals (
          id, referrer_free_user_id, referrer_user_code,
          referred_free_user_id, referred_user_code,
          points_awarded, status, rejection_reason, client_ip_hash, created_at
        )
        SELECT
          id, referrer_free_user_id, referrer_user_code,
          referred_free_user_id, referred_user_code,
          points_awarded, status, rejection_reason, client_ip_hash, created_at
        FROM free_store_referrals_old;
        DROP TABLE free_store_referrals_old;
        CREATE INDEX IF NOT EXISTS idx_fs_referrals_referrer
          ON free_store_referrals(referrer_free_user_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_fs_referrals_ip
          ON free_store_referrals(client_ip_hash, created_at DESC);
      `);
    });
    migrateReferrals();
  } else {
    const refCols = db.prepare(`PRAGMA table_info(free_store_referrals)`).all() as { name: string }[];
    const colNames = new Set(refCols.map((c) => c.name));
    if (!colNames.has('device_id')) {
      db.exec(
        'ALTER TABLE free_store_referrals ADD COLUMN device_id INTEGER REFERENCES free_store_devices(id) ON DELETE SET NULL'
      );
    }
    if (!colNames.has('risk_level')) {
      db.exec("ALTER TABLE free_store_referrals ADD COLUMN risk_level TEXT NOT NULL DEFAULT 'LOW'");
    }
    if (!colNames.has('reviewed_by_admin')) {
      db.exec('ALTER TABLE free_store_referrals ADD COLUMN reviewed_by_admin TEXT');
    }
    if (!colNames.has('reviewed_at')) {
      db.exec('ALTER TABLE free_store_referrals ADD COLUMN reviewed_at TEXT');
    }
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_fs_referrals_device
      ON free_store_referrals(device_id, created_at DESC);
  `);

  const txCols = db
    .prepare(`PRAGMA table_info(free_store_points_transactions)`)
    .all() as { name: string }[];
  if (!txCols.some((c) => c.name === 'idempotency_key')) {
    db.exec('ALTER TABLE free_store_points_transactions ADD COLUMN idempotency_key TEXT');
  }
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_fs_points_tx_idem
      ON free_store_points_transactions(idempotency_key)
      WHERE idempotency_key IS NOT NULL;
  `);

  const prodCols = db
    .prepare(`PRAGMA table_info(get_free_points_products)`)
    .all() as { name: string }[];
  if (!prodCols.some((c) => c.name === 'download_code')) {
    db.exec("ALTER TABLE get_free_points_products ADD COLUMN download_code TEXT NOT NULL DEFAULT ''");
  }

  db.prepare(
    `INSERT OR IGNORE INTO get_free_ad_settings (id, provider_name, ads_enabled, video_only_confirmed)
     VALUES (1, 'none', 0, 0)`
  ).run();

  const upsertSlot = db.prepare(
    `INSERT OR IGNORE INTO get_free_ad_slots (slot_number, title, is_active)
     VALUES (?, ?, 1)`
  );
  for (let slot = 1; slot <= 10; slot++) {
    upsertSlot.run(slot, `Video Ad Slot #${slot}`);
  }

  ensureVideoTables(db);
  initializedDbs.add(db);
}

function getRewardsDb(): Database.Database {
  const db = getDb();
  ensureGetFreeRewardsTables(db);
  ensureVideoTables(db);
  return db;
}

function randomCode(len: number): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

function generateTxUid(prefix: string): string {
  const d = new Date();
  const stamp = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(
    d.getUTCDate()
  ).padStart(2, '0')}`;
  return `${prefix}-${stamp}-${randomCode(6)}`;
}

export function hashSignal(raw: string): string {
  return crypto
    .createHash('sha256')
    .update(raw || 'unknown', 'utf8')
    .digest('hex')
    .slice(0, 32);
}

export function hashDeviceIdentifier(raw: string): string {
  return crypto
    .createHmac('sha256', derivePurposeSecret('device_identity'))
    .update(`dev:${raw}`, 'utf8')
    .digest('hex');
}

export function extractIpSubnet(ip: string): string {
  const clean = (ip || '').trim().replace(/^::ffff:/i, '');
  if (!clean || clean === 'unknown') return 'unknown';
  const v4 = clean.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.\d{1,3}$/);
  if (v4) {
    return `${v4[1]}.${v4[2]}.${v4[3]}.0/24`;
  }
  const v6Parts = clean.split(':').filter(Boolean);
  if (v6Parts.length >= 3) {
    return `${v6Parts.slice(0, 3).join(':')}::/48`;
  }
  return clean;
}

export function maskDeviceUid(uid: string | null | undefined): string {
  if (!uid) return '—';
  const clean = uid.trim();
  if (clean.length <= 8) return `${clean.slice(0, 3)}••••`;
  return `${clean.slice(0, 7)}••••${clean.slice(-4)}`;
}

export function sanitizeClientDeviceId(raw?: string | null): {
  provided: boolean;
  valid: boolean;
  value: string | null;
} {
  if (raw === undefined || raw === null) {
    return { provided: false, valid: false, value: null };
  }
  if (typeof raw !== 'string') {
    return { provided: true, valid: false, value: null };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { provided: false, valid: false, value: null };
  }
  if (!/^[A-Za-z0-9_-]{16,80}$/.test(trimmed)) {
    return { provided: true, valid: false, value: null };
  }
  return { provided: true, valid: true, value: trimmed };
}

export function sanitizeBrowserFingerprint(raw?: string | null): {
  provided: boolean;
  valid: boolean;
  value: string | null;
} {
  if (raw === undefined || raw === null) {
    return { provided: false, valid: false, value: null };
  }
  if (typeof raw !== 'string') {
    return { provided: true, valid: false, value: null };
  }
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) {
    return { provided: false, valid: false, value: null };
  }
  if (!/^[a-f0-9]{32,64}$/.test(trimmed)) {
    return { provided: true, valid: false, value: null };
  }
  return { provided: true, valid: true, value: trimmed };
}

interface DeviceRow {
  id: number;
  device_uid: string;
  cookie_hash: string | null;
  client_id_hash: string | null;
  fingerprint_hash: string | null;
  last_ip_hash: string | null;
  last_ip_subnet_hash: string | null;
  last_ua_hash: string | null;
  referral_reward_claimed: number;
  first_rewarded_free_user_id: number | null;
  first_rewarded_referral_id: number | null;
  referral_restricted: number;
  restriction_reason: string | null;
  accounts_count: number;
  risk_level: FraudRiskLevel;
  last_seen_at: string;
  created_at: string;
  updated_at: string;
}

function generateUniqueDeviceUid(db: Database.Database): string {
  for (let i = 0; i < 30; i++) {
    const candidate = `DEV-${randomCode(12)}`;
    const exists = db.prepare('SELECT id FROM free_store_devices WHERE device_uid = ?').get(candidate);
    if (!exists) return candidate;
  }
  return `DEV-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
}

function findDeviceByAlias(
  db: Database.Database,
  aliasType: 'cookie' | 'client_id',
  aliasHash: string | null
): DeviceRow | undefined {
  if (!aliasHash) return undefined;
  const aliasRow = db
    .prepare(
      `SELECT d.* FROM free_store_device_aliases a
       JOIN free_store_devices d ON d.id = a.device_id
       WHERE a.alias_type = ? AND a.alias_hash = ?
       LIMIT 1`
    )
    .get(aliasType, aliasHash) as DeviceRow | undefined;
  if (aliasRow) return aliasRow;

  const col = aliasType === 'cookie' ? 'cookie_hash' : 'client_id_hash';
  return db
    .prepare(`SELECT * FROM free_store_devices WHERE ${col} = ? LIMIT 1`)
    .get(aliasHash) as DeviceRow | undefined;
}

function findFingerprintCollisionDevice(
  db: Database.Database,
  fpHash: string | null,
  excludeDeviceId?: number
): DeviceRow | undefined {
  if (!fpHash) return undefined;
  const rows = db
    .prepare(
      `SELECT * FROM free_store_devices
       WHERE fingerprint_hash = ?
       ORDER BY referral_reward_claimed DESC, accounts_count DESC, id ASC`
    )
    .all(fpHash) as DeviceRow[];
  return rows.find((r) => r.id !== excludeDeviceId);
}

function recordDeviceAliasSafe(
  db: Database.Database,
  deviceId: number,
  aliasType: 'cookie' | 'client_id' | 'fingerprint',
  aliasHash: string | null
): void {
  if (!aliasHash) return;
  db.prepare(
    `INSERT OR IGNORE INTO free_store_device_aliases (device_id, alias_type, alias_hash)
     VALUES (?, ?, ?)`
  ).run(deviceId, aliasType, aliasHash);
}

export function recordClientFraudAttempt(params: {
  attemptType: string;
  riskLevel: FraudRiskLevel;
  details: string;
  ipHash?: string;
  freeUserId?: number | null;
  freeUserCode?: string | null;
  deviceId?: number | null;
}): void {
  const db = getRewardsDb();
  db.prepare(
    `INSERT INTO free_store_fraud_attempts
     (free_user_id, free_user_code, device_id, attempt_type, risk_level, details, ip_hash)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    params.freeUserId || null,
    params.freeUserCode || null,
    params.deviceId || null,
    params.attemptType,
    params.riskLevel,
    params.details.slice(0, 500),
    params.ipHash || null
  );
}

export function syncDeviceIdentityRecord(params: {
  cookieRawDeviceId: string | null;
  cookieTampered: boolean;
  clientDeviceIdRaw?: string | null;
  browserFingerprintRaw?: string | null;
  ip?: string;
  userAgent?: string;
}): {
  issueNewCookieRawId: string | null;
  deviceId: number;
} {
  const db = getRewardsDb();
  const clientIdCheck = sanitizeClientDeviceId(params.clientDeviceIdRaw);
  const fpCheck = sanitizeBrowserFingerprint(params.browserFingerprintRaw);
  const cookieHash = params.cookieRawDeviceId
    ? hashDeviceIdentifier(`cookie:${params.cookieRawDeviceId}`)
    : null;
  const clientIdHash = clientIdCheck.valid && clientIdCheck.value
    ? hashDeviceIdentifier(`client:${clientIdCheck.value}`)
    : null;
  const fpHash = fpCheck.valid && fpCheck.value
    ? hashDeviceIdentifier(`fp:${fpCheck.value}`)
    : null;
  const ipHash = hashSignal(params.ip || 'unknown');
  const ipSubnetHash = hashSignal(extractIpSubnet(params.ip || 'unknown'));
  const uaHash = hashSignal(params.userAgent || '');

  const tx = db.transaction(() => {
    let device = findDeviceByAlias(db, 'cookie', cookieHash);
    if (!device && clientIdHash) {
      device = findDeviceByAlias(db, 'client_id', clientIdHash);
    }

    let issueNewCookieRawId: string | null = null;
    let activeCookieHash = cookieHash;

    if (!cookieHash || params.cookieTampered) {
      issueNewCookieRawId = crypto.randomBytes(24).toString('hex');
      activeCookieHash = hashDeviceIdentifier(`cookie:${issueNewCookieRawId}`);
    }

    if (!device) {
      const deviceUid = generateUniqueDeviceUid(db);
      const info = db
        .prepare(
          `INSERT INTO free_store_devices
           (device_uid, cookie_hash, client_id_hash, fingerprint_hash, last_ip_hash, last_ip_subnet_hash, last_ua_hash, risk_level)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          deviceUid,
          activeCookieHash,
          clientIdHash,
          fpHash,
          ipHash,
          ipSubnetHash,
          uaHash,
          params.cookieTampered ? 'HIGH' : 'LOW'
        );
      const newDeviceId = Number(info.lastInsertRowid);
      recordDeviceAliasSafe(db, newDeviceId, 'cookie', activeCookieHash);
      recordDeviceAliasSafe(db, newDeviceId, 'client_id', clientIdHash);
      recordDeviceAliasSafe(db, newDeviceId, 'fingerprint', fpHash);
      if (params.cookieTampered) {
        db.prepare(
          `INSERT INTO free_store_fraud_attempts
           (device_id, attempt_type, risk_level, details, ip_hash)
           VALUES (?, 'TAMPERED_DEVICE_COOKIE', 'HIGH', ?, ?)`
        ).run(newDeviceId, 'Tampered or invalid first-party device cookie detected during sync.', ipHash);
      }
      return { issueNewCookieRawId, deviceId: newDeviceId };
    }

    db.prepare(
      `UPDATE free_store_devices
       SET cookie_hash = COALESCE(cookie_hash, ?),
           client_id_hash = COALESCE(client_id_hash, ?),
           fingerprint_hash = COALESCE(?, fingerprint_hash),
           last_ip_hash = ?,
           last_ip_subnet_hash = ?,
           last_ua_hash = ?,
           last_seen_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(activeCookieHash, clientIdHash, fpHash, ipHash, ipSubnetHash, uaHash, device.id);

    recordDeviceAliasSafe(db, device.id, 'cookie', activeCookieHash);
    recordDeviceAliasSafe(db, device.id, 'client_id', clientIdHash);
    recordDeviceAliasSafe(db, device.id, 'fingerprint', fpHash);

    if (params.cookieTampered) {
      db.prepare(
        `INSERT INTO free_store_fraud_attempts
         (device_id, attempt_type, risk_level, details, ip_hash)
         VALUES (?, 'TAMPERED_DEVICE_COOKIE', 'HIGH', ?, ?)`
      ).run(device.id, 'Tampered or forged device cookie replaced cleanly on sync.', ipHash);
    }

    return { issueNewCookieRawId, deviceId: device.id };
  });

  return tx.immediate();
}

export function linkDeviceOnFreeStoreLogin(params: {
  freeUserId: number;
  cookieRawDeviceId: string | null;
  cookieTampered: boolean;
  clientDeviceIdRaw?: string | null;
  browserFingerprintRaw?: string | null;
  ip?: string;
  userAgent?: string;
}): { issueNewCookieRawId: string | null } {
  const db = getRewardsDb();
  const synced = syncDeviceIdentityRecord({
    cookieRawDeviceId: params.cookieRawDeviceId,
    cookieTampered: params.cookieTampered,
    clientDeviceIdRaw: params.clientDeviceIdRaw,
    browserFingerprintRaw: params.browserFingerprintRaw,
    ip: params.ip,
    userAgent: params.userAgent,
  });

  const ipHash = hashSignal(params.ip || 'unknown');
  const uaHash = hashSignal(params.userAgent || '');

  db.prepare(
    `INSERT INTO free_store_user_devices
     (free_user_id, device_id, link_source, is_flagged_multi_account, risk_level, risk_flags, ip_hash, ua_hash)
     VALUES (?, ?, 'login', 0, 'LOW', '[]', ?, ?)
     ON CONFLICT(free_user_id, device_id) DO UPDATE SET
       last_seen_at = CURRENT_TIMESTAMP,
       ip_hash = excluded.ip_hash,
       ua_hash = excluded.ua_hash`
  ).run(params.freeUserId, synced.deviceId, ipHash, uaHash);

  return { issueNewCookieRawId: synced.issueNewCookieRawId };
}

function normalizeEmailForAbuseCheck(email: string): string {
  const cleaned = email.trim().toLowerCase();
  const atIdx = cleaned.indexOf('@');
  if (atIdx <= 0) return cleaned;
  let local = cleaned.slice(0, atIdx);
  const domain = cleaned.slice(atIdx + 1);
  const plusIdx = local.indexOf('+');
  if (plusIdx > 0) local = local.slice(0, plusIdx);
  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    local = local.replace(/\./g, '');
  }
  return `${local}@${domain}`;
}

function generateFreeStoreUserCode(db: Database.Database): string {
  for (let i = 0; i < 40; i++) {
    const candidate = `FS${generateSevenDigitUserId()}`;
    const exists = db
      .prepare('SELECT id FROM free_store_users WHERE user_code = ?')
      .get(candidate);
    if (!exists) return candidate;
  }
  return `FS${crypto.randomInt(10000000, 99999999)}`;
}

function generateFreeStoreReferralCode(db: Database.Database): string {
  for (let i = 0; i < 40; i++) {
    const candidate = `FSR${randomCode(7)}`;
    const exists = db
      .prepare('SELECT id FROM free_store_users WHERE LOWER(referral_code) = LOWER(?)')
      .get(candidate);
    if (!exists) return candidate;
  }
  return `FSR${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
}

function parseFreeStoreLoginIdentifier(
  rawInput: string
):
  | { method: 'user_code'; value: string }
  | { method: 'whatsapp'; value: string }
  | { method: 'telegram'; value: string }
  | { method: 'email'; value: string }
  | null {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) return null;

  // 1. FREE STORE User ID (FS + 7-8 digits)
  if (/^FS\d{7,8}$/i.test(trimmed)) {
    return { method: 'user_code', value: trimmed.toUpperCase() };
  }

  // Reject bare 7-digit VIP User IDs so VIP IDs can never resolve in FREE STORE
  if (/^\d{7}$/.test(trimmed)) {
    return null;
  }

  // 2. Email
  if (trimmed.includes('@') && !trimmed.startsWith('@')) {
    const emailRes = normalizeContact('email', trimmed);
    if (emailRes.ok) {
      return { method: 'email', value: emailRes.value };
    }
  }

  // 3. International WhatsApp phone number
  const strippedPhone = trimmed.replace(/[\s\-().]/g, '');
  if (
    strippedPhone.startsWith('+') ||
    strippedPhone.startsWith('00') ||
    /^\d{8,16}$/.test(strippedPhone)
  ) {
    let e164 = strippedPhone;
    if (e164.startsWith('00')) {
      e164 = '+' + e164.slice(2);
    } else if (!e164.startsWith('+')) {
      e164 = '+' + e164;
    }
    if (/^\+[1-9]\d{6,15}$/.test(e164)) {
      return { method: 'whatsapp', value: e164 };
    }
  }

  // 4. Telegram username
  const tgClean = trimmed
    .replace(/^https?:\/\/(www\.)?(t\.me|telegram\.me)\//i, '')
    .replace(/^@+/, '')
    .replace(/\/.*$/, '')
    .trim()
    .toLowerCase();

  if (/^[a-z0-9_]{4,32}$/.test(tgClean)) {
    return { method: 'telegram', value: `@${tgClean}` };
  }

  return null;
}

// ============================================================
// FREE STORE USER REGISTRATION, LOGIN & REFERRALS (ISOLATED)
// ============================================================

function maxRisk(a: FraudRiskLevel, b: FraudRiskLevel): FraudRiskLevel {
  const rank: Record<FraudRiskLevel, number> = { LOW: 1, MEDIUM: 2, HIGH: 3 };
  return rank[a] >= rank[b] ? a : b;
}

function processFreeStoreRegistrationReferral(
  db: Database.Database,
  params: {
    newFreeUser: FreeStoreUserRow;
    rawReferralCode?: string | null;
    actorFreeSessionUserId?: number | null;
    ipHash?: string;
    device: DeviceRow;
    deviceRiskLevel: FraudRiskLevel;
    deviceRiskFlags: string[];
    cookieWasMissing: boolean;
    cookieTampered: boolean;
    fpCollisionClaimedDevice: DeviceRow | undefined;
    rapidIpBurst: boolean;
  }
): { applied: boolean; status: string; pointsAwarded: number } {
  const code = (params.rawReferralCode || '').trim();
  if (!code || code.length > 64) {
    return { applied: false, status: 'NONE', pointsAwarded: 0 };
  }

  const referrer = db
    .prepare(
      `SELECT * FROM free_store_users
       WHERE LOWER(referral_code) = LOWER(?) OR UPPER(user_code) = UPPER(?)`
    )
    .get(code, code) as FreeStoreUserRow | undefined;

  if (!referrer) {
    return { applied: false, status: 'INVALID_CODE', pointsAwarded: 0 };
  }
  if (referrer.status === 'blocked') {
    return { applied: false, status: 'REFERRER_UNAVAILABLE', pointsAwarded: 0 };
  }

  const alreadyReferred = db
    .prepare('SELECT id FROM free_store_referrals WHERE referred_free_user_id = ?')
    .get(params.newFreeUser.id);
  if (alreadyReferred) {
    return { applied: false, status: 'DUPLICATE_REFERRED', pointsAwarded: 0 };
  }

  const insertAttempt = (attemptType: string, riskLevel: FraudRiskLevel, details: string) => {
    db.prepare(
      `INSERT INTO free_store_fraud_attempts
       (free_user_id, free_user_code, device_id, referrer_free_user_id, referrer_user_code, attempt_type, risk_level, details, ip_hash)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      params.newFreeUser.id,
      params.newFreeUser.user_code,
      params.device.id,
      referrer.id,
      referrer.user_code,
      attemptType,
      riskLevel,
      details,
      params.ipHash || null
    );
  };

  let hardBlockReason: string | null = null;
  let blockAttemptType = 'DUPLICATE_DEVICE_REFERRAL';

  // 1. Self-referral protections
  if (referrer.id === params.newFreeUser.id) {
    hardBlockReason = 'Self-referral blocked (same account).';
    blockAttemptType = 'SELF_REFERRAL';
  } else if (
    params.actorFreeSessionUserId &&
    params.actorFreeSessionUserId === referrer.id
  ) {
    hardBlockReason = 'Self-referral blocked (same active FREE STORE session).';
    blockAttemptType = 'SELF_REFERRAL';
  } else if (
    referrer.contact_value.toLowerCase() === params.newFreeUser.contact_value.toLowerCase()
  ) {
    hardBlockReason = 'Self-referral blocked (matching contact).';
    blockAttemptType = 'SELF_REFERRAL';
  } else if (
    params.newFreeUser.contact_type === 'email' &&
    referrer.contact_type === 'email' &&
    normalizeEmailForAbuseCheck(referrer.contact_value) ===
      normalizeEmailForAbuseCheck(params.newFreeUser.contact_value)
  ) {
    hardBlockReason = 'Self-referral blocked (matching normalized email address).';
    blockAttemptType = 'SELF_REFERRAL';
  }

  // 2. Referrer owns or previously registered on the exact same device
  if (!hardBlockReason) {
    const referrerSameDevice = db
      .prepare(
        `SELECT id FROM free_store_user_devices
         WHERE free_user_id = ? AND device_id = ? LIMIT 1`
      )
      .get(referrer.id, params.device.id);
    if (referrerSameDevice) {
      hardBlockReason = 'Self-referral blocked (referrer and new account share the same device).';
      blockAttemptType = 'SELF_REFERRAL_SAME_DEVICE';
    }
  }

  // 3. Admin-restricted device
  if (!hardBlockReason && params.device.referral_restricted === 1) {
    hardBlockReason =
      params.device.restriction_reason ||
      'Device referral eligibility has been restricted by an administrator.';
    blockAttemptType = 'DEVICE_RESTRICTED';
  }

  // 4. STRICT ONE-DEVICE-ONE-REFERRAL-REWARD ENFORCEMENT
  if (!hardBlockReason && params.device.referral_reward_claimed === 1) {
    hardBlockReason =
      'One-device-one-referral-reward policy: this device has already earned a referral reward on an earlier account.';
    blockAttemptType = 'DUPLICATE_DEVICE_REFERRAL';
  }

  if (hardBlockReason) {
    insertAttempt(blockAttemptType, 'HIGH', hardBlockReason);
    db.prepare(
      `INSERT INTO free_store_referrals
       (referrer_free_user_id, referrer_user_code, referred_free_user_id, referred_user_code,
        points_awarded, status, rejection_reason, client_ip_hash, device_id, risk_level)
       VALUES (?, ?, ?, ?, 0, 'BLOCKED_ABUSE', ?, ?, ?, 'HIGH')`
    ).run(
      referrer.id,
      referrer.user_code,
      params.newFreeUser.id,
      params.newFreeUser.user_code,
      hardBlockReason,
      params.ipHash || null,
      params.device.id
    );
    return { applied: false, status: 'BLOCKED_ABUSE', pointsAwarded: 0 };
  }

  // 5. Suspicious risk checks -> PENDING for Admin Review (never auto-credit!)
  // NOTE: Two distinct devices on the same Wi-Fi IP (valid distinct device cookies + distinct fingerprints)
  // are NOT rejected solely for sharing an IP.
  const pendingReasons: string[] = [];
  let effectiveRisk = params.deviceRiskLevel;

  if (params.cookieTampered) {
    pendingReasons.push('Tampered first-party device cookie detected');
    effectiveRisk = maxRisk(effectiveRisk, 'HIGH');
  }
  if (params.cookieWasMissing) {
    pendingReasons.push('First-party device cookie missing or cleared before registration');
    effectiveRisk = maxRisk(effectiveRisk, params.fpCollisionClaimedDevice ? 'HIGH' : 'MEDIUM');
  }
  if (params.fpCollisionClaimedDevice) {
    pendingReasons.push(
      `Browser signal collision with previously rewarded device ${maskDeviceUid(
        params.fpCollisionClaimedDevice.device_uid
      )}`
    );
    effectiveRisk = 'HIGH';
  }
  if (params.rapidIpBurst) {
    pendingReasons.push('Rapid multi-account registration burst from this network within 1 hour');
    effectiveRisk = 'HIGH';
  }
  if (params.device.accounts_count > 1) {
    pendingReasons.push(`Multiple accounts (${params.device.accounts_count}) detected on this device`);
    effectiveRisk = maxRisk(effectiveRisk, 'HIGH');
  }

  if (pendingReasons.length > 0) {
    const reasonText = `Held for admin review: ${pendingReasons.join('; ')}.`;
    insertAttempt('SUSPICIOUS_REFERRAL_HELD', effectiveRisk, reasonText);
    db.prepare(
      `INSERT INTO free_store_referrals
       (referrer_free_user_id, referrer_user_code, referred_free_user_id, referred_user_code,
        points_awarded, status, rejection_reason, client_ip_hash, device_id, risk_level)
       VALUES (?, ?, ?, ?, 0, 'PENDING', ?, ?, ?, ?)`
    ).run(
      referrer.id,
      referrer.user_code,
      params.newFreeUser.id,
      params.newFreeUser.user_code,
      reasonText,
      params.ipHash || null,
      params.device.id,
      effectiveRisk
    );
    return { applied: false, status: 'PENDING', pointsAwarded: 0 };
  }

  // 6. Atomic claim on device_id so concurrent requests can NEVER credit twice on the same device
  const claimDevice = db
    .prepare(
      `UPDATE free_store_devices
       SET referral_reward_claimed = 1,
           first_rewarded_free_user_id = COALESCE(first_rewarded_free_user_id, ?),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND referral_reward_claimed = 0 AND referral_restricted = 0`
    )
    .run(params.newFreeUser.id, params.device.id);

  if (claimDevice.changes !== 1) {
    const raceReason = 'Referral blocked by atomic one-device-one-reward lock.';
    insertAttempt('DUPLICATE_DEVICE_REFERRAL_RACE', 'HIGH', raceReason);
    db.prepare(
      `INSERT INTO free_store_referrals
       (referrer_free_user_id, referrer_user_code, referred_free_user_id, referred_user_code,
        points_awarded, status, rejection_reason, client_ip_hash, device_id, risk_level)
       VALUES (?, ?, ?, ?, 0, 'BLOCKED_ABUSE', ?, ?, ?, 'HIGH')`
    ).run(
      referrer.id,
      referrer.user_code,
      params.newFreeUser.id,
      params.newFreeUser.user_code,
      raceReason,
      params.ipHash || null,
      params.device.id
    );
    return { applied: false, status: 'BLOCKED_ABUSE', pointsAwarded: 0 };
  }

  const refInsert = db
    .prepare(
      `INSERT INTO free_store_referrals
       (referrer_free_user_id, referrer_user_code, referred_free_user_id, referred_user_code,
        points_awarded, status, client_ip_hash, device_id, risk_level)
       VALUES (?, ?, ?, ?, ?, 'CREDITED', ?, ?, ?)`
    )
    .run(
      referrer.id,
      referrer.user_code,
      params.newFreeUser.id,
      params.newFreeUser.user_code,
      REWARD_POINTS_PER_REFERRAL,
      params.ipHash || null,
      params.device.id,
      effectiveRisk
    );

  db.prepare(
    `UPDATE free_store_devices
     SET first_rewarded_referral_id = COALESCE(first_rewarded_referral_id, ?)
     WHERE id = ?`
  ).run(Number(refInsert.lastInsertRowid), params.device.id);

  db.prepare(
    `UPDATE free_store_users
     SET points_balance = points_balance + ?,
         total_referral_count = total_referral_count + 1,
         total_referral_points = total_referral_points + ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`
  ).run(REWARD_POINTS_PER_REFERRAL, REWARD_POINTS_PER_REFERRAL, referrer.id);

  const updatedReferrer = db
    .prepare('SELECT points_balance FROM free_store_users WHERE id = ?')
    .get(referrer.id) as { points_balance: number };

  db.prepare(
    `INSERT INTO free_store_points_transactions
     (tx_uid, free_user_id, user_code, tx_type, points_delta, balance_after, status, reference_uid, reason)
     VALUES (?, ?, ?, 'REFERRAL_REWARD', ?, ?, 'COMPLETED', ?, ?)`
  ).run(
    generateTxUid('FS-REF'),
    referrer.id,
    referrer.user_code,
    REWARD_POINTS_PER_REFERRAL,
    updatedReferrer.points_balance,
    params.newFreeUser.user_code,
    `Verified FREE STORE referral registration: User ID ${params.newFreeUser.user_code}`
  );

  return {
    applied: true,
    status: 'CREDITED',
    pointsAwarded: REWARD_POINTS_PER_REFERRAL,
  };
}

export async function registerFreeStoreUser(params: {
  activationCode?: string;
  appRegistrationCode?: string;
  telegramUserId?: string;
  contactType: string;
  contactValue: string;
  username?: string;
  password: string;
  confirmPassword: string;
  rawReferralCode?: string;
  actorFreeSessionUserId?: number | null;
  ip?: string;
  ipHash?: string;
  uaHash?: string;
  cookieRawDeviceId?: string | null;
  cookieWasMissing?: boolean;
  cookieTampered?: boolean;
  clientDeviceIdRaw?: string | null;
  browserFingerprintRaw?: string | null;
}) {
  const db = getRewardsDb();
  const appVerificationRequired = getFreeStoreAppVerificationRequired(db);
  if (appVerificationRequired) {
    if (params.telegramUserId && String(params.telegramUserId).trim()) {
      const validTg = validateNumericTelegramUserId(params.telegramUserId);
      if (!validTg) {
        throw new GetFreeRewardsError(
          'If provided, Telegram User ID must be numeric (3-20 digits).',
          400,
          'INVALID_TELEGRAM_USER_ID'
        );
      }
    }
    const validCode = sanitizeCodeInput(params.appRegistrationCode, 4, 128);
    if (!validCode) {
      throw new GetFreeRewardsError(
        'Free Store registration code is required. Please obtain your code from the Telegram bot.',
        400,
        'MISSING_APP_VERIFICATION_CODE'
      );
    }
  }

  if (params.contactType === 'whatsapp') {
    const stripped = (params.contactValue || '').trim().replace(/[\s\-().]/g, '');
    if (!stripped.startsWith('+') && !stripped.startsWith('00')) {
      throw new GetFreeRewardsError(
        'WhatsApp phone number must include the international country calling code (e.g. +967, +966, +971, +20).',
        400,
        'WHATSAPP_COUNTRY_CODE_REQUIRED'
      );
    }
  }

  const normalized = normalizeContact(params.contactType, params.contactValue);
  if (!normalized.ok) {
    throw new GetFreeRewardsError(normalized.error, 400, 'INVALID_CONTACT');
  }

  if (!params.password || params.password.length < 6 || params.password.length > 128) {
    throw new GetFreeRewardsError(
      'Password must be between 6 and 128 characters.',
      400,
      'INVALID_PASSWORD'
    );
  }
  if (params.password !== params.confirmPassword) {
    throw new GetFreeRewardsError('Passwords do not match.', 400, 'PASSWORD_MISMATCH');
  }

  const username = (params.username || '').trim() || normalized.value.slice(0, 50);
  if (username.length < 2 || username.length > 50) {
    throw new GetFreeRewardsError(
      'Display name must be between 2 and 50 characters.',
      400,
      'INVALID_USERNAME'
    );
  }

  const clientIdCheck = sanitizeClientDeviceId(params.clientDeviceIdRaw);
  const fpCheck = sanitizeBrowserFingerprint(params.browserFingerprintRaw);
  if (clientIdCheck.provided && !clientIdCheck.valid) {
    recordClientFraudAttempt({
      attemptType: 'INVALID_CLIENT_DEVICE_ID',
      riskLevel: 'HIGH',
      details: 'Rejected registration payload containing malformed client device identifier.',
      ipHash: params.ipHash,
    });
    throw new GetFreeRewardsError(
      'Invalid client device signal submitted.',
      400,
      'INVALID_DEVICE_SIGNAL'
    );
  }
  if (fpCheck.provided && !fpCheck.valid) {
    recordClientFraudAttempt({
      attemptType: 'INVALID_FINGERPRINT_FORMAT',
      riskLevel: 'HIGH',
      details: 'Rejected registration payload containing malformed browser fingerprint.',
      ipHash: params.ipHash,
    });
    throw new GetFreeRewardsError(
      'Invalid browser verification signal submitted.',
      400,
      'INVALID_DEVICE_SIGNAL'
    );
  }

  const existingContact = db
    .prepare('SELECT id FROM free_store_users WHERE LOWER(contact_value) = LOWER(?)')
    .get(normalized.value);
  if (existingContact) {
    throw new GetFreeRewardsError(
      normalized.type === 'whatsapp'
        ? 'This WhatsApp phone number is already registered in FREE STORE.'
        : normalized.type === 'email'
        ? 'This email address is already registered in FREE STORE.'
        : 'This Telegram username is already registered in FREE STORE.',
      409,
      'DUPLICATE_CONTACT'
    );
  }

  // Normalized email check (prevents gmail dot/+tag variants creating duplicate accounts)
  if (normalized.type === 'email') {
    const normEmail = normalizeEmailForAbuseCheck(normalized.value);
    const allEmailUsers = db
      .prepare(`SELECT contact_value FROM free_store_users WHERE contact_type = 'email'`)
      .all() as { contact_value: string }[];
    if (allEmailUsers.some((u) => normalizeEmailForAbuseCheck(u.contact_value) === normEmail)) {
      throw new GetFreeRewardsError(
        'This email address is already registered in FREE STORE.',
        409,
        'DUPLICATE_CONTACT'
      );
    }
  }

  const passwordHash = await bcrypt.hash(params.password, 12);
  const now = new Date().toISOString();

  const incomingCookieHash = params.cookieRawDeviceId
    ? hashDeviceIdentifier(`cookie:${params.cookieRawDeviceId}`)
    : null;
  const clientIdHash =
    clientIdCheck.valid && clientIdCheck.value
      ? hashDeviceIdentifier(`client:${clientIdCheck.value}`)
      : null;
  const fpHash =
    fpCheck.valid && fpCheck.value ? hashDeviceIdentifier(`fp:${fpCheck.value}`) : null;
  const ipHash = params.ipHash || hashSignal(params.ip || 'unknown');
  const ipSubnetHash = hashSignal(extractIpSubnet(params.ip || 'unknown'));
  const uaHash = params.uaHash || null;

  const tx = db.transaction(() => {
    const userCode = generateFreeStoreUserCode(db);
    const referralCode = generateFreeStoreReferralCode(db);

    const inserted = db
      .prepare(
        `INSERT INTO free_store_users
         (user_code, username, contact_type, contact_value, password_hash,
          activation_code_id, activation_code_used, referral_code, points_balance,
          status, login_failed_attempts, registration_ip_hash, registration_ua_hash, last_login)
         VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, 0, 'active', 0, ?, ?, ?)`
      )
      .run(
        userCode,
        username,
        normalized.type,
        normalized.value,
        passwordHash,
        referralCode,
        ipHash,
        uaHash,
        now
      );

    const freeUserId = Number(inserted.lastInsertRowid);
    if (getFreeStoreAppVerificationRequired(db)) {
      consumeFreeAppRegistrationCodeTx(db, {
        rawCode: params.appRegistrationCode || '',
        telegramUserId: params.telegramUserId || '',
        freeUserId,
        freeUserCode: userCode,
      });
    }
    const newFreeUser = db
      .prepare('SELECT * FROM free_store_users WHERE id = ?')
      .get(freeUserId) as FreeStoreUserRow;

    // Resolve or create first-party device record
    let device = findDeviceByAlias(db, 'cookie', incomingCookieHash);
    let matchedViaCookieReset = false;
    if (!device && clientIdHash) {
      device = findDeviceByAlias(db, 'client_id', clientIdHash);
      if (device && (params.cookieWasMissing || params.cookieTampered)) {
        matchedViaCookieReset = true;
      }
    }

    let issueNewCookieRawId: string | null = null;
    let activeCookieHash = incomingCookieHash;
    if (!activeCookieHash || params.cookieTampered) {
      issueNewCookieRawId = crypto.randomBytes(24).toString('hex');
      activeCookieHash = hashDeviceIdentifier(`cookie:${issueNewCookieRawId}`);
    }

    const riskFlags: string[] = [];
    let deviceRiskLevel: FraudRiskLevel = 'LOW';

    if (params.cookieTampered) {
      riskFlags.push('TAMPERED_DEVICE_COOKIE');
      deviceRiskLevel = 'HIGH';
    } else if (params.cookieWasMissing) {
      riskFlags.push('COOKIE_MISSING_OR_CLEARED');
      deviceRiskLevel = maxRisk(deviceRiskLevel, 'MEDIUM');
    }
    if (matchedViaCookieReset) {
      riskFlags.push('COOKIE_RESET_STORAGE_MATCH');
      deviceRiskLevel = 'HIGH';
    }

    if (!device) {
      const deviceUid = generateUniqueDeviceUid(db);
      const devInfo = db
        .prepare(
          `INSERT INTO free_store_devices
           (device_uid, cookie_hash, client_id_hash, fingerprint_hash,
            last_ip_hash, last_ip_subnet_hash, last_ua_hash, accounts_count, risk_level)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`
        )
        .run(
          deviceUid,
          activeCookieHash,
          clientIdHash,
          fpHash,
          ipHash,
          ipSubnetHash,
          uaHash,
          deviceRiskLevel
        );
      const newDevId = Number(devInfo.lastInsertRowid);
      recordDeviceAliasSafe(db, newDevId, 'cookie', activeCookieHash);
      recordDeviceAliasSafe(db, newDevId, 'client_id', clientIdHash);
      recordDeviceAliasSafe(db, newDevId, 'fingerprint', fpHash);
      device = db
        .prepare('SELECT * FROM free_store_devices WHERE id = ?')
        .get(newDevId) as DeviceRow;
    } else {
      const nextCount = (device.accounts_count || 0) + 1;
      if (nextCount > 1) {
        riskFlags.push('MULTI_ACCOUNT_DEVICE');
        deviceRiskLevel = maxRisk(deviceRiskLevel, nextCount >= 3 ? 'HIGH' : 'MEDIUM');
      }
      db.prepare(
        `UPDATE free_store_devices
         SET cookie_hash = COALESCE(cookie_hash, ?),
             client_id_hash = COALESCE(client_id_hash, ?),
             fingerprint_hash = COALESCE(?, fingerprint_hash),
             last_ip_hash = ?,
             last_ip_subnet_hash = ?,
             last_ua_hash = ?,
             accounts_count = accounts_count + 1,
             risk_level = CASE
               WHEN risk_level = 'HIGH' OR ? = 'HIGH' THEN 'HIGH'
               WHEN risk_level = 'MEDIUM' OR ? = 'MEDIUM' THEN 'MEDIUM'
               ELSE 'LOW'
             END,
             last_seen_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`
      ).run(
        activeCookieHash,
        clientIdHash,
        fpHash,
        ipHash,
        ipSubnetHash,
        uaHash,
        deviceRiskLevel,
        deviceRiskLevel,
        device.id
      );
      recordDeviceAliasSafe(db, device.id, 'cookie', activeCookieHash);
      recordDeviceAliasSafe(db, device.id, 'client_id', clientIdHash);
      recordDeviceAliasSafe(db, device.id, 'fingerprint', fpHash);
      device = db
        .prepare('SELECT * FROM free_store_devices WHERE id = ?')
        .get(device.id) as DeviceRow;
    }

    // Check fingerprint collision across distinct devices ONLY when cookie or clientId was cleared/missing/new
    const fpCollisionDevice = findFingerprintCollisionDevice(db, fpHash, device.id);
    const fpCollisionClaimedDevice =
      fpCollisionDevice &&
      (fpCollisionDevice.referral_reward_claimed === 1 ||
        fpCollisionDevice.referral_restricted === 1) &&
      (Boolean(params.cookieWasMissing) ||
        Boolean(params.cookieTampered) ||
        device.accounts_count === 1)
        ? // Only treat fingerprint collision as suspicious if either cookies/storage were cleared OR another device with claimed reward shares exact fp+subnet/UA
          Boolean(params.cookieWasMissing) ||
          Boolean(params.cookieTampered) ||
          fpCollisionDevice.last_ip_subnet_hash === ipSubnetHash
          ? fpCollisionDevice
          : undefined
        : undefined;

    if (fpCollisionClaimedDevice) {
      riskFlags.push('FINGERPRINT_COLLISION');
      deviceRiskLevel = 'HIGH';
    }

    // Check rapid IP burst (>= 12 registrations from same IP within 1 hour, or >= 5 without pre-synced cookie)
    const oneHourAgoIso = new Date(Date.now() - 60 * 60 * 1000)
      .toISOString()
      .replace('T', ' ')
      .slice(0, 19);
    const recentIpAccounts = (
      db
        .prepare(
          `SELECT COUNT(*) as cnt FROM free_store_users
           WHERE registration_ip_hash = ? AND created_at >= ?`
        )
        .get(ipHash, oneHourAgoIso) as { cnt: number }
    ).cnt;
    const rapidIpBurst =
      recentIpAccounts >= 12 || (recentIpAccounts >= 5 && Boolean(params.cookieWasMissing));
    if (rapidIpBurst) {
      riskFlags.push('RAPID_IP_BURST');
      deviceRiskLevel = 'HIGH';
    }

    const isFlaggedMulti = device.accounts_count > 1 ? 1 : 0;
    db.prepare(
      `INSERT INTO free_store_user_devices
       (free_user_id, device_id, link_source, is_flagged_multi_account, risk_level, risk_flags, ip_hash, ua_hash)
       VALUES (?, ?, 'registration', ?, ?, ?, ?, ?)
       ON CONFLICT(free_user_id, device_id) DO UPDATE SET
         is_flagged_multi_account = excluded.is_flagged_multi_account,
         risk_level = excluded.risk_level,
         risk_flags = excluded.risk_flags,
         last_seen_at = CURRENT_TIMESTAMP`
    ).run(
      freeUserId,
      device.id,
      isFlaggedMulti,
      deviceRiskLevel,
      JSON.stringify(riskFlags),
      ipHash,
      uaHash
    );

    if (isFlaggedMulti && !params.rawReferralCode?.trim()) {
      db.prepare(
        `INSERT INTO free_store_fraud_attempts
         (free_user_id, free_user_code, device_id, attempt_type, risk_level, details, ip_hash)
         VALUES (?, ?, ?, 'MULTI_ACCOUNT_DEVICE', ?, ?, ?)`
      ).run(
        freeUserId,
        newFreeUser.user_code,
        device.id,
        deviceRiskLevel,
        `Multiple FREE STORE accounts registered on same device (account #${device.accounts_count}).`,
        ipHash
      );
    } else if (matchedViaCookieReset || params.cookieTampered) {
      db.prepare(
        `INSERT INTO free_store_fraud_attempts
         (free_user_id, free_user_code, device_id, attempt_type, risk_level, details, ip_hash)
         VALUES (?, ?, ?, ?, 'HIGH', ?, ?)`
      ).run(
        freeUserId,
        newFreeUser.user_code,
        device.id,
        params.cookieTampered ? 'TAMPERED_DEVICE_COOKIE' : 'COOKIE_RESET_DETECTED',
        params.cookieTampered
          ? 'Tampered first-party device cookie submitted during registration.'
          : 'Device cookies were cleared before registration; matched via persistent storage identifier.',
        ipHash
      );
    }

    const referralResult = processFreeStoreRegistrationReferral(db, {
      newFreeUser,
      rawReferralCode: params.rawReferralCode,
      actorFreeSessionUserId: params.actorFreeSessionUserId,
      ipHash,
      device,
      deviceRiskLevel,
      deviceRiskFlags: riskFlags,
      cookieWasMissing: Boolean(params.cookieWasMissing),
      cookieTampered: Boolean(params.cookieTampered),
      fpCollisionClaimedDevice,
      rapidIpBurst,
    });

    return {
      user: newFreeUser,
      referralResult,
      issueNewCookieRawId,
    };
  });

  return tx.immediate();
}

export async function authenticateFreeStoreUser(params: {
  identifier: string;
  password: string;
}): Promise<
  | { ok: true; user: FreeStoreUserRow }
  | { ok: false; statusCode: number; error: string; blocked?: boolean }
> {
  const db = getRewardsDb();
  const parsed = parseFreeStoreLoginIdentifier(params.identifier);

  let user: FreeStoreUserRow | undefined;
  if (parsed) {
    if (parsed.method === 'user_code') {
      user = db
        .prepare('SELECT * FROM free_store_users WHERE UPPER(user_code) = UPPER(?)')
        .get(parsed.value) as FreeStoreUserRow | undefined;
    } else if (parsed.method === 'whatsapp') {
      user = db
        .prepare(
          `SELECT * FROM free_store_users
           WHERE contact_type = 'whatsapp' AND contact_value = ?`
        )
        .get(parsed.value) as FreeStoreUserRow | undefined;
    } else if (parsed.method === 'email') {
      user = db
        .prepare(
          `SELECT * FROM free_store_users
           WHERE contact_type = 'email' AND LOWER(contact_value) = LOWER(?)`
        )
        .get(parsed.value) as FreeStoreUserRow | undefined;
    } else if (parsed.method === 'telegram') {
      user = db
        .prepare(
          `SELECT * FROM free_store_users
           WHERE contact_type = 'telegram' AND LOWER(contact_value) = LOWER(?)`
        )
        .get(parsed.value) as FreeStoreUserRow | undefined;
    }
  }

  if (!user) {
    return {
      ok: false,
      statusCode: 401,
      error: 'Incorrect FREE STORE credentials. Please check your User ID, contact, and password.',
    };
  }

  if (user.status === 'blocked') {
    return {
      ok: false,
      statusCode: 403,
      blocked: true,
      error: 'YOUR FREE STORE ACCOUNT HAS BEEN BLOCKED. Please contact support.',
    };
  }

  const valid = await bcrypt.compare(params.password, user.password_hash);
  if (!valid) {
    const nextAttempts = (user.login_failed_attempts || 0) + 1;
    const willBlock = nextAttempts >= 5;
    if (willBlock) {
      db.prepare(
        `UPDATE free_store_users
         SET login_failed_attempts = ?, status = 'blocked', updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`
      ).run(nextAttempts, user.id);
      db.prepare('DELETE FROM free_store_sessions WHERE free_user_id = ?').run(user.id);
      return {
        ok: false,
        statusCode: 403,
        blocked: true,
        error: 'YOUR FREE STORE ACCOUNT HAS BEEN BLOCKED after 5 failed login attempts.',
      };
    }

    db.prepare(
      `UPDATE free_store_users
       SET login_failed_attempts = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(nextAttempts, user.id);
    const remaining = 5 - nextAttempts;
    return {
      ok: false,
      statusCode: 401,
      error: `Incorrect password. You have ${remaining} ${remaining === 1 ? 'attempt' : 'attempts'} remaining.`,
    };
  }

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE free_store_users
     SET login_failed_attempts = 0, last_login = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`
  ).run(now, user.id);

  const refreshed = db
    .prepare('SELECT * FROM free_store_users WHERE id = ?')
    .get(user.id) as FreeStoreUserRow;

  return { ok: true, user: refreshed };
}

export function getFreeStoreUserById(db: Database.Database, freeUserId: number): FreeStoreUserRow {
  ensureGetFreeRewardsTables(db);
  const row = db
    .prepare('SELECT * FROM free_store_users WHERE id = ?')
    .get(freeUserId) as FreeStoreUserRow | undefined;
  if (!row) {
    throw new GetFreeRewardsError('FREE STORE account not found.', 404, 'FREE_USER_NOT_FOUND');
  }
  return row;
}

// ============================================================
// ADVERTISEMENT PROVIDER CONFIGURATION & S2S VERIFICATION
// ============================================================

export function getAdSettingsForAdmin(): GetFreeAdSettingsPublicAdmin {
  const db = getRewardsDb();
  const row = db
    .prepare('SELECT * FROM get_free_ad_settings WHERE id = 1')
    .get() as {
    provider_name: string;
    ads_enabled: number;
    video_only_confirmed: number;
    allowed_countries: string;
    provider_publisher_id: string;
    provider_placement_id: string;
    provider_video_player_url: string;
    provider_api_key_enc: string | null;
    provider_api_key_hint: string;
    postback_secret_enc: string | null;
    postback_secret_hint: string;
    updated_at: string;
  };

  const hasSecret = Boolean(row.postback_secret_enc);
  const safePlayer = validateSafeUrl(row.provider_video_player_url, false);
  const isConfigured =
    row.ads_enabled === 1 &&
    row.video_only_confirmed === 1 &&
    row.provider_name !== 'none' &&
    hasSecret &&
    Boolean(safePlayer);

  return {
    provider_name: row.provider_name,
    ads_enabled: row.ads_enabled,
    video_only_confirmed: row.video_only_confirmed,
    allowed_countries: row.allowed_countries,
    provider_publisher_id: row.provider_publisher_id,
    provider_placement_id: row.provider_placement_id,
    provider_video_player_url: row.provider_video_player_url,
    has_api_key: Boolean(row.provider_api_key_enc),
    api_key_hint: row.provider_api_key_hint || '',
    has_postback_secret: hasSecret,
    postback_secret_hint: row.postback_secret_hint || '',
    is_configured: isConfigured,
    updated_at: row.updated_at,
  };
}

export function updateAdSettingsFromAdmin(input: {
  provider_name: string;
  ads_enabled: number;
  video_only_confirmed: number;
  allowed_countries: string;
  provider_publisher_id: string;
  provider_placement_id: string;
  provider_video_player_url: string;
  provider_api_key?: string;
  postback_secret?: string;
}): GetFreeAdSettingsPublicAdmin {
  const db = getRewardsDb();
  const current = db
    .prepare(
      'SELECT provider_api_key_enc, provider_api_key_hint, postback_secret_enc, postback_secret_hint FROM get_free_ad_settings WHERE id = 1'
    )
    .get() as {
    provider_api_key_enc: string | null;
    provider_api_key_hint: string;
    postback_secret_enc: string | null;
    postback_secret_hint: string;
  };

  let apiKeyEnc = current.provider_api_key_enc;
  let apiKeyHint = current.provider_api_key_hint;
  if (typeof input.provider_api_key === 'string' && input.provider_api_key.trim()) {
    const clean = input.provider_api_key.trim();
    apiKeyEnc = encryptSecret(clean);
    apiKeyHint = maskSecretHint(clean);
  }

  let secretEnc = current.postback_secret_enc;
  let secretHint = current.postback_secret_hint;
  if (typeof input.postback_secret === 'string' && input.postback_secret.trim()) {
    const clean = input.postback_secret.trim();
    secretEnc = encryptSecret(clean);
    secretHint = maskSecretHint(clean);
  }

  if (input.ads_enabled === 1) {
    if (input.provider_name === 'none') {
      throw new GetFreeRewardsError(
        'Select an advertising provider before enabling video ads.',
        400,
        'AD_PROVIDER_REQUIRED'
      );
    }
    if (input.video_only_confirmed !== 1) {
      throw new GetFreeRewardsError(
        'Video-Only confirmation is required before enabling advertisements. Surveys and offerwalls are disabled.',
        400,
        'VIDEO_ONLY_REQUIRED'
      );
    }
    if (!secretEnc) {
      throw new GetFreeRewardsError(
        'Server-to-server Postback Secret is required before enabling advertisements.',
        400,
        'POSTBACK_SECRET_REQUIRED'
      );
    }
    if (!validateSafeUrl(input.provider_video_player_url, false)) {
      throw new GetFreeRewardsError(
        'A valid https:// Video Ad Player URL from the approved provider is required.',
        400,
        'PLAYER_URL_REQUIRED'
      );
    }
  }

  db.prepare(
    `UPDATE get_free_ad_settings
     SET provider_name = ?,
         ads_enabled = ?,
         video_only_confirmed = ?,
         allowed_countries = ?,
         provider_publisher_id = ?,
         provider_placement_id = ?,
         provider_video_player_url = ?,
         provider_api_key_enc = ?,
         provider_api_key_hint = ?,
         postback_secret_enc = ?,
         postback_secret_hint = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = 1`
  ).run(
    input.provider_name,
    input.ads_enabled ? 1 : 0,
    input.video_only_confirmed ? 1 : 0,
    input.allowed_countries,
    input.provider_publisher_id,
    input.provider_placement_id,
    input.provider_video_player_url,
    apiKeyEnc,
    apiKeyHint,
    secretEnc,
    secretHint
  );

  return getAdSettingsForAdmin();
}

export function listGetFreeAdSlots(): GetFreeAdSlotRow[] {
  const db = getRewardsDb();
  return db
    .prepare('SELECT * FROM get_free_ad_slots ORDER BY slot_number ASC')
    .all() as GetFreeAdSlotRow[];
}

export function updateGetFreeAdSlot(
  slotNumber: number,
  input: { title: string; provider_ad_unit_id: string; video_embed_url: string; is_active: number }
): GetFreeAdSlotRow {
  const db = getRewardsDb();
  db.prepare(
    `UPDATE get_free_ad_slots
     SET title = ?,
         provider_ad_unit_id = ?,
         video_embed_url = ?,
         is_active = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE slot_number = ?`
  ).run(
    input.title,
    input.provider_ad_unit_id,
    input.video_embed_url,
    input.is_active ? 1 : 0,
    slotNumber
  );

  return db
    .prepare('SELECT * FROM get_free_ad_slots WHERE slot_number = ?')
    .get(slotNumber) as GetFreeAdSlotRow;
}

export function getRolling12hAdWindowState(
  db: Database.Database,
  freeUserId: number,
  nowMs = Date.now()
) {
  const cutoffMs = nowMs - AD_WINDOW_MS;
  const rows = db
    .prepare(
      `SELECT id, slot_number, completed_at, completed_at_ms
       FROM free_store_ad_completions
       WHERE free_user_id = ? AND status = 'CREDITED' AND completed_at_ms > ?
       ORDER BY completed_at_ms ASC`
    )
    .all(freeUserId, cutoffMs) as {
    id: number;
    slot_number: number;
    completed_at: string;
    completed_at_ms: number;
  }[];

  const completedInWindow = rows.length;
  const remainingAds = Math.max(0, MAX_ADS_PER_12H - completedInWindow);
  const pointsEarnedInWindow = Math.min(
    MAX_AD_POINTS_PER_12H,
    completedInWindow * REWARD_POINTS_PER_VIDEO_AD
  );
  const nextAvailableAt =
    remainingAds === 0 && rows.length > 0
      ? new Date(rows[0].completed_at_ms + AD_WINDOW_MS).toISOString()
      : null;

  return {
    completedInWindow,
    remainingAds,
    maxAds: MAX_ADS_PER_12H,
    pointsEarnedInWindow,
    maxPoints: MAX_AD_POINTS_PER_12H,
    nextAvailableAt,
  };
}

export function startVideoAdWatchSession(params: {
  freeUserId: number;
  countryCode?: string | null;
  ipHash?: string;
}): {
  available: boolean;
  configured: boolean;
  reason?: string;
  message?: string;
  sessionToken?: string;
  slotNumber?: number;
  launchUrl?: string;
  nextAvailableAt?: string | null;
} {
  const db = getRewardsDb();
  const freeUser = getFreeStoreUserById(db, params.freeUserId);
  if (freeUser.status === 'blocked') {
    throw new GetFreeRewardsError('FREE STORE account is blocked.', 403, 'ACCOUNT_BLOCKED');
  }

  const settings = db
    .prepare('SELECT * FROM get_free_ad_settings WHERE id = 1')
    .get() as {
    provider_name: string;
    ads_enabled: number;
    video_only_confirmed: number;
    allowed_countries: string;
    provider_publisher_id: string;
    provider_placement_id: string;
    provider_video_player_url: string;
    postback_secret_enc: string | null;
  };

  if (
    settings.ads_enabled !== 1 ||
    settings.video_only_confirmed !== 1 ||
    settings.provider_name === 'none' ||
    !settings.postback_secret_enc ||
    !validateSafeUrl(settings.provider_video_player_url, false)
  ) {
    return {
      available: false,
      configured: false,
      reason: 'PROVIDER_NOT_CONFIGURED',
      message: 'Video advertising is not configured yet. Please check back later.',
    };
  }

  const allowedList = (settings.allowed_countries || '')
    .split(',')
    .map((c) => c.trim().toUpperCase())
    .filter(Boolean);
  if (allowedList.length > 0) {
    const visitorCountry = (params.countryCode || '').trim().toUpperCase();
    if (!visitorCountry || !allowedList.includes(visitorCountry)) {
      return {
        available: false,
        configured: true,
        reason: 'NO_INVENTORY_COUNTRY',
        message: 'No advertisements are available right now. Please try again later.',
      };
    }
  }

  const nowMs = Date.now();
  const windowState = getRolling12hAdWindowState(db, params.freeUserId, nowMs);
  if (windowState.remainingAds <= 0) {
    return {
      available: false,
      configured: true,
      reason: 'LIMIT_REACHED',
      message: 'You have reached the 10-ad (20 points) limit for the current 12-hour window.',
      nextAvailableAt: windowState.nextAvailableAt,
    };
  }

  const slots = listGetFreeAdSlots().filter((s) => s.is_active === 1);
  if (slots.length === 0) {
    return {
      available: false,
      configured: true,
      reason: 'NO_SLOTS_AVAILABLE',
      message: 'No advertisements are available right now. Please try again later.',
    };
  }
  const targetNum = Math.min(10, windowState.completedInWindow + 1);
  const chosenSlot = slots.find((s) => s.slot_number === targetNum) || slots[0];

  const rawTemplate =
    validateSafeUrl(chosenSlot.video_embed_url, false) ||
    validateSafeUrl(settings.provider_video_player_url, false)!;

  const sessionToken = `fsad_${crypto.randomBytes(18).toString('hex')}`;
  const expiresAtMs = nowMs + 15 * 60 * 1000;

  db.prepare(
    `INSERT INTO free_store_ad_sessions
     (session_token, free_user_id, slot_number, provider_name, status, ip_hash, expires_at_ms)
     VALUES (?, ?, ?, ?, 'PENDING', ?, ?)`
  ).run(
    sessionToken,
    params.freeUserId,
    chosenSlot.slot_number,
    settings.provider_name,
    params.ipHash || null,
    expiresAtMs
  );

  const launchUrl = rawTemplate
    .replace(/\{userId\}/gi, encodeURIComponent(freeUser.user_code))
    .replace(/\{sessionToken\}/gi, encodeURIComponent(sessionToken))
    .replace(/\{publisherId\}/gi, encodeURIComponent(settings.provider_publisher_id || ''))
    .replace(
      /\{placementId\}/gi,
      encodeURIComponent(chosenSlot.provider_ad_unit_id || settings.provider_placement_id || '')
    );

  const parsedLaunch = validateSafeUrl(launchUrl, false);
  if (!parsedLaunch) {
    return {
      available: false,
      configured: false,
      reason: 'INVALID_PLAYER_URL',
      message: 'No advertisements are available right now. Please try again later.',
    };
  }

  return {
    available: true,
    configured: true,
    sessionToken,
    slotNumber: chosenSlot.slot_number,
    launchUrl: parsedLaunch,
  };
}

export function verifyAndCreditAdPostback(params: {
  userIdentifier: string;
  externalTxId: string;
  sessionToken?: string;
  providedSecret?: string;
  providedHash?: string;
  ip?: string;
  revenue?: string;
  currencyReward?: string;
  mediaFormat?: string;
  rawMetadata?: Record<string, unknown>;
}): { ok: boolean; duplicate?: boolean; status: string; pointsAwarded: number; error?: string } {
  const db = getRewardsDb();
  const settings = db
    .prepare('SELECT * FROM get_free_ad_settings WHERE id = 1')
    .get() as {
    provider_name: string;
    ads_enabled: number;
    video_only_confirmed: number;
    postback_secret_enc: string | null;
  };

  if (settings.ads_enabled !== 1 || settings.video_only_confirmed !== 1) {
    return {
      ok: false,
      status: 'ADS_DISABLED',
      pointsAwarded: 0,
      error: 'Video advertising is not active.',
    };
  }

  const secret = decryptSecret(settings.postback_secret_enc);
  if (!secret) {
    return {
      ok: false,
      status: 'SECRET_NOT_CONFIGURED',
      pointsAwarded: 0,
      error: 'Postback secret is not configured.',
    };
  }

  if (params.mediaFormat && params.mediaFormat.trim()) {
    const fmt = params.mediaFormat.trim().toLowerCase();
    if (!['video', 'video_ad', 'rewarded_video'].includes(fmt)) {
      return {
        ok: false,
        status: 'REJECTED_NON_VIDEO',
        pointsAwarded: 0,
        error: 'Only verified video advertisements are eligible for rewards.',
      };
    }
  }

  const userIdClean = (params.userIdentifier || '').trim();
  const txIdClean = (params.externalTxId || '').trim();
  if (!userIdClean || !txIdClean || txIdClean.length > 128) {
    return {
      ok: false,
      status: 'INVALID_PARAMETERS',
      pointsAwarded: 0,
      error: 'Missing required user or transaction identifier.',
    };
  }

  let verified = false;
  if (params.providedSecret && timingSafeEqualStr(params.providedSecret.trim(), secret)) {
    verified = true;
  } else if (params.providedHash && /^[a-f0-9]{64}$/i.test(params.providedHash.trim())) {
    const h = params.providedHash.trim().toLowerCase();
    const candidates = [
      crypto
        .createHash('sha256')
        .update(
          `${userIdClean}${params.ip || ''}${params.revenue || ''}${params.currencyReward || ''}${secret}`,
          'utf8'
        )
        .digest('hex'),
      crypto
        .createHash('sha256')
        .update(`${txIdClean}${userIdClean}${secret}`, 'utf8')
        .digest('hex'),
      crypto
        .createHmac('sha256', secret)
        .update(`${txIdClean}:${userIdClean}`, 'utf8')
        .digest('hex'),
    ];
    for (const c of candidates) {
      if (timingSafeEqualStr(h, c)) {
        verified = true;
        break;
      }
    }
  }

  if (!verified) {
    return {
      ok: false,
      status: 'INVALID_SIGNATURE',
      pointsAwarded: 0,
      error: 'Invalid server-to-server verification signature.',
    };
  }

  // Strictly resolve FREE STORE account ONLY (never VIP users)
  const freeUserRow = db
    .prepare(
      `SELECT id, user_code, status
       FROM free_store_users
       WHERE UPPER(user_code) = UPPER(?) OR id = ?`
    )
    .get(userIdClean, /^\d+$/.test(userIdClean) ? Number(userIdClean) : -1) as
    | { id: number; user_code: string; status: string }
    | undefined;

  if (!freeUserRow || freeUserRow.status === 'blocked') {
    return {
      ok: false,
      status: 'USER_NOT_ELIGIBLE',
      pointsAwarded: 0,
      error: 'Target FREE STORE user not found or ineligible.',
    };
  }

  const tx = db.transaction(() => {
    const existingTx = db
      .prepare('SELECT id FROM free_store_ad_completions WHERE external_tx_id = ?')
      .get(txIdClean);
    if (existingTx) {
      return { ok: true, duplicate: true, status: 'DUPLICATE_IGNORED', pointsAwarded: 0 };
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    let sessionId: number | null = null;
    let slotNumber = 1;
    if (params.sessionToken) {
      const sess = db
        .prepare('SELECT * FROM free_store_ad_sessions WHERE session_token = ?')
        .get(params.sessionToken.trim()) as
        | {
            id: number;
            free_user_id: number;
            slot_number: number;
            status: string;
            expires_at_ms: number;
          }
        | undefined;
      if (
        !sess ||
        sess.free_user_id !== freeUserRow.id ||
        sess.status !== 'PENDING' ||
        sess.expires_at_ms < nowMs
      ) {
        return {
          ok: false,
          status: 'SESSION_INVALID',
          pointsAwarded: 0,
          error: 'Watch session is missing, expired, or already completed.',
        };
      }
      sessionId = sess.id;
      slotNumber = sess.slot_number;
      db.prepare(
        `UPDATE free_store_ad_sessions
         SET status = 'COMPLETED', completed_at = ?
         WHERE id = ?`
      ).run(nowIso, sess.id);
    } else {
      const win = getRolling12hAdWindowState(db, freeUserRow.id, nowMs);
      slotNumber = Math.min(10, win.completedInWindow + 1);
    }

    const windowState = getRolling12hAdWindowState(db, freeUserRow.id, nowMs);
    if (windowState.remainingAds <= 0) {
      db.prepare(
        `INSERT INTO free_store_ad_completions
         (free_user_id, user_code, ad_session_id, slot_number, provider_name, external_tx_id, points_awarded, status, raw_metadata, completed_at, completed_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, 0, 'REJECTED_LIMIT', ?, ?, ?)`
      ).run(
        freeUserRow.id,
        freeUserRow.user_code,
        sessionId,
        slotNumber,
        settings.provider_name,
        txIdClean,
        params.rawMetadata ? JSON.stringify(params.rawMetadata).slice(0, 1000) : null,
        nowIso,
        nowMs
      );
      return {
        ok: false,
        status: 'LIMIT_REACHED',
        pointsAwarded: 0,
        error: '12-hour advertisement reward limit (10 ads) reached.',
      };
    }

    db.prepare(
      `INSERT INTO free_store_ad_completions
       (free_user_id, user_code, ad_session_id, slot_number, provider_name, external_tx_id, points_awarded, status, raw_metadata, completed_at, completed_at_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'CREDITED', ?, ?, ?)`
    ).run(
      freeUserRow.id,
      freeUserRow.user_code,
      sessionId,
      slotNumber,
      settings.provider_name,
      txIdClean,
      REWARD_POINTS_PER_VIDEO_AD,
      params.rawMetadata ? JSON.stringify(params.rawMetadata).slice(0, 1000) : null,
      nowIso,
      nowMs
    );

    db.prepare(
      `UPDATE free_store_users
       SET points_balance = points_balance + ?,
           total_ads_watched = total_ads_watched + 1,
           total_ad_points = total_ad_points + ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(REWARD_POINTS_PER_VIDEO_AD, REWARD_POINTS_PER_VIDEO_AD, freeUserRow.id);

    const updated = db
      .prepare('SELECT points_balance FROM free_store_users WHERE id = ?')
      .get(freeUserRow.id) as { points_balance: number };

    db.prepare(
      `INSERT INTO free_store_points_transactions
       (tx_uid, free_user_id, user_code, tx_type, points_delta, balance_after, status, reference_uid, reason)
       VALUES (?, ?, ?, 'AD_REWARD', ?, ?, 'COMPLETED', ?, ?)`
    ).run(
      generateTxUid('FS-AD'),
      freeUserRow.id,
      freeUserRow.user_code,
      REWARD_POINTS_PER_VIDEO_AD,
      updated.points_balance,
      txIdClean,
      `Verified video ad reward (Slot #${slotNumber}, ${settings.provider_name})`
    );

    return {
      ok: true,
      status: 'CREDITED',
      pointsAwarded: REWARD_POINTS_PER_VIDEO_AD,
    };
  });

  return tx();
}

// ============================================================
// FREE STORE USER REWARDS OVERVIEW & POINTS STORE
// ============================================================

export function getUserRewardsOverview(freeUserId: number) {
  const db = getRewardsDb();
  const freeUser = getFreeStoreUserById(db, freeUserId);
  const adWindow = getRolling12hAdWindowState(db, freeUserId);
  const adSettings = getAdSettingsForAdmin();
  const activeSlotCount = (
    db.prepare('SELECT COUNT(*) as cnt FROM get_free_ad_slots WHERE is_active = 1').get() as {
      cnt: number;
    }
  ).cnt;

  const referrals = db
    .prepare(
      `SELECT id, referrer_user_code, referred_user_code, points_awarded, status, created_at
       FROM free_store_referrals
       WHERE referrer_free_user_id = ?
       ORDER BY id DESC
       LIMIT 100`
    )
    .all(freeUserId);

  const transactions = db
    .prepare(
      `SELECT id, tx_uid, tx_type, points_delta, balance_after, status, reference_uid, admin_username, reason, created_at
       FROM free_store_points_transactions
       WHERE free_user_id = ?
       ORDER BY id DESC
       LIMIT 100`
    )
    .all(freeUserId);

  const purchases = db
    .prepare(
      `SELECT p.id, p.order_uid, p.free_user_id, p.user_code, p.product_id,
              p.product_name_snapshot, p.points_spent, p.status, p.created_at,
              pr.download_code as product_download_code
       FROM free_store_points_purchases p
       LEFT JOIN get_free_points_products pr ON pr.id = p.product_id
       WHERE p.free_user_id = ?
       ORDER BY p.id DESC
       LIMIT 100`
    )
    .all(freeUserId) as Array<{
    id: number;
    order_uid: string;
    free_user_id: number;
    user_code: string;
    product_id: number;
    product_name_snapshot: string;
    points_spent: number;
    status: 'COMPLETED' | 'REFUNDED';
    created_at: string;
    product_download_code: string | null;
  }>;

  // Never expose download URLs before per-product Download Code verification
  const safePurchases = purchases.map((p) => ({
    id: p.id,
    order_uid: p.order_uid,
    free_user_id: p.free_user_id,
    user_code: p.user_code,
    product_id: p.product_id,
    product_name_snapshot: p.product_name_snapshot,
    points_spent: p.points_spent,
    status: p.status,
    created_at: p.created_at,
    product_download_code: p.status === 'COMPLETED' ? p.product_download_code || '' : '',
  }));

  return {
    profile: {
      user_id: freeUser.id,
      user_code: freeUser.user_code,
      referral_code: freeUser.referral_code,
      points_balance: freeUser.points_balance,
      total_referral_count: freeUser.total_referral_count,
      total_referral_points: freeUser.total_referral_points,
      total_ads_watched: freeUser.total_ads_watched,
      total_ad_points: freeUser.total_ad_points,
    },
    ads: {
      ...adWindow,
      configured: adSettings.is_configured,
      enabled: adSettings.ads_enabled === 1,
      videoOnlyConfirmed: adSettings.video_only_confirmed === 1,
      available: adSettings.is_configured && activeSlotCount > 0,
      providerName: adSettings.provider_name,
    },
    referrals,
    transactions,
    purchases: safePurchases,
  };
}

export function listPointsProducts(includeDisabled = false) {
  const db = getRewardsDb();
  const where = includeDisabled ? '' : 'WHERE is_enabled = 1';
  const rows = db
    .prepare(`SELECT * FROM get_free_points_products ${where} ORDER BY id DESC`)
    .all() as GetFreePointsProductRow[];

  return rows.map((r) => {
    const slots: number[] = [];
    if (r.sample_image_1) slots.push(1);
    if (r.sample_image_2) slots.push(2);
    if (r.sample_image_3) slots.push(3);
    const mode: DeliveryMode = (r.delivery_mode || 'link') as DeliveryMode;
    const preferred: PreferredDelivery = (r.preferred_delivery || 'video') as PreferredDelivery;
    const videoRecord =
      r.video_id && (mode === 'video' || mode === 'both')
        ? getVideoRecordById(db, r.video_id)
        : r.video_id && includeDisabled
        ? getVideoRecordById(db, r.video_id)
        : undefined;
    const videoAdmin: VideoAdminMeta | null = includeDisabled
      ? toVideoAdminMeta(videoRecord)
      : null;
    const hasVideo = Boolean(videoRecord && (mode === 'video' || mode === 'both'));
    return {
      id: r.id,
      name: r.name,
      description: r.description,
      points_price: r.points_price,
      is_available: r.is_available,
      is_enabled: r.is_enabled,
      sample_slots: slots,
      delivery_mode: mode,
      preferred_delivery: preferred,
      has_video: hasVideo ? 1 : 0,
      created_at: r.created_at,
      updated_at: r.updated_at,
      ...(includeDisabled
        ? {
            download_url: r.download_url,
            download_code: r.download_code || '',
            video_id: r.video_id ?? null,
            video: videoAdmin,
          }
        : {}),
    };
  });
}

export function getPointsProductById(id: number): GetFreePointsProductRow | undefined {
  const db = getRewardsDb();
  return db
    .prepare('SELECT * FROM get_free_points_products WHERE id = ?')
    .get(id) as GetFreePointsProductRow | undefined;
}

export function createPointsProduct(input: {
  name: string;
  description: string;
  points_price: number;
  download_url: string;
  download_code?: string;
  video_id?: number | null;
  delivery_mode?: DeliveryMode;
  preferred_delivery?: PreferredDelivery;
  playback_enabled?: number;
  download_enabled?: number;
  is_available: number;
  is_enabled: number;
}) {
  const db = getRewardsDb();
  const deliveryMode: DeliveryMode = input.delivery_mode || 'link';
  const preferredDelivery: PreferredDelivery = input.preferred_delivery || 'video';
  const videoId = deliveryMode === 'link' ? null : input.video_id ?? null;

  let safeDownload = '';
  if (deliveryMode === 'link' || deliveryMode === 'both') {
    const validated = validateDownloadLinkOrRef(input.download_url);
    if (!validated) {
      throw new GetFreeRewardsError(
        'Download URL must be a valid http:// or https:// URL or Telegram delivery reference.',
        400,
        'INVALID_DOWNLOAD_URL'
      );
    }
    safeDownload = validated;
  } else if (input.download_url && input.download_url.trim()) {
    safeDownload = validateDownloadLinkOrRef(input.download_url) || '';
  }

  if (deliveryMode === 'video' || deliveryMode === 'both') {
    const rec = videoId ? getVideoRecordById(db, videoId) : undefined;
    if (!rec) {
      throw new GetFreeRewardsError(
        'Please upload or select a valid MP4 video for this Points Shop product.',
        400,
        'VIDEO_REQUIRED'
      );
    }
    if (rec.file_size_bytes > STORE_VIDEO_MAX_BYTES['points-store']) {
      throw new GetFreeRewardsError(
        `Selected video exceeds the ${STORE_VIDEO_MAX_MB['points-store']} MB limit for FREE STORE POINTS SHOP.`,
        400,
        'VIDEO_TOO_LARGE'
      );
    }
  }

  const cleanDownloadCode = String(input.download_code ?? '')
    .replace(/[\r\n\t\x00-\x1f]/g, '')
    .trim();
  if (cleanDownloadCode.length > 128) {
    throw new GetFreeRewardsError(
      'Download code must be 128 characters or fewer.',
      400,
      'INVALID_DOWNLOAD_CODE'
    );
  }
  const info = db
    .prepare(
      `INSERT INTO get_free_points_products
       (name, description, points_price, download_url, download_code, video_id, delivery_mode, preferred_delivery, is_available, is_enabled)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.name.trim(),
      input.description.trim(),
      input.points_price,
      safeDownload,
      cleanDownloadCode,
      videoId,
      deliveryMode,
      preferredDelivery,
      input.is_available ? 1 : 0,
      input.is_enabled ? 1 : 0
    );

  const newId = Number(info.lastInsertRowid);
  if (videoId) {
    bindVideoRecordToEntity(db, {
      videoId,
      expectedStoreCategory: 'points-store',
      entityType: 'points_product',
      entityId: newId,
      playbackEnabled: input.playback_enabled ?? 1,
      downloadEnabled: input.download_enabled ?? 1,
      preferredDelivery,
      deliveryMode,
    });
  }

  return getPointsProductById(newId)!;
}

export function updatePointsProduct(
  id: number,
  input: {
    name: string;
    description: string;
    points_price: number;
    download_url: string;
    download_code?: string;
    video_id?: number | null;
    delivery_mode?: DeliveryMode;
    preferred_delivery?: PreferredDelivery;
    playback_enabled?: number;
    download_enabled?: number;
    is_available: number;
    is_enabled: number;
  }
) {
  const db = getRewardsDb();
  const existing = getPointsProductById(id);
  if (!existing) {
    throw new GetFreeRewardsError('Points product not found.', 404, 'PRODUCT_NOT_FOUND');
  }

  const deliveryMode: DeliveryMode =
    input.delivery_mode || (existing.delivery_mode as DeliveryMode) || 'link';
  const preferredDelivery: PreferredDelivery =
    input.preferred_delivery || (existing.preferred_delivery as PreferredDelivery) || 'video';
  const nextVideoId =
    deliveryMode === 'link'
      ? null
      : input.video_id !== undefined
      ? input.video_id
      : existing.video_id;

  let safeDownload = '';
  if (deliveryMode === 'link' || deliveryMode === 'both') {
    const validated = validateDownloadLinkOrRef(input.download_url);
    if (!validated) {
      throw new GetFreeRewardsError(
        'Download URL must be a valid http:// or https:// URL or Telegram delivery reference.',
        400,
        'INVALID_DOWNLOAD_URL'
      );
    }
    safeDownload = validated;
  } else if (input.download_url && input.download_url.trim()) {
    safeDownload = validateDownloadLinkOrRef(input.download_url) || '';
  }

  if (deliveryMode === 'video' || deliveryMode === 'both') {
    const rec = nextVideoId ? getVideoRecordById(db, nextVideoId) : undefined;
    if (!rec) {
      throw new GetFreeRewardsError(
        'Please upload or select a valid MP4 video for this Points Shop product.',
        400,
        'VIDEO_REQUIRED'
      );
    }
    if (rec.file_size_bytes > STORE_VIDEO_MAX_BYTES['points-store']) {
      throw new GetFreeRewardsError(
        `Selected video exceeds the ${STORE_VIDEO_MAX_MB['points-store']} MB limit for FREE STORE POINTS SHOP.`,
        400,
        'VIDEO_TOO_LARGE'
      );
    }
  }

  const cleanDownloadCode =
    input.download_code !== undefined
      ? String(input.download_code)
          .replace(/[\r\n\t\x00-\x1f]/g, '')
          .trim()
      : existing.download_code || '';
  if (cleanDownloadCode.length > 128) {
    throw new GetFreeRewardsError(
      'Download code must be 128 characters or fewer.',
      400,
      'INVALID_DOWNLOAD_CODE'
    );
  }
  db.prepare(
    `UPDATE get_free_points_products
     SET name = ?,
         description = ?,
         points_price = ?,
         download_url = ?,
         download_code = ?,
         video_id = ?,
         delivery_mode = ?,
         preferred_delivery = ?,
         is_available = ?,
         is_enabled = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`
  ).run(
    input.name.trim(),
    input.description.trim(),
    input.points_price,
    safeDownload,
    cleanDownloadCode,
    nextVideoId,
    deliveryMode,
    preferredDelivery,
    input.is_available ? 1 : 0,
    input.is_enabled ? 1 : 0,
    id
  );

  if (nextVideoId) {
    const prevVid = existing.video_id ? getVideoRecordById(db, existing.video_id) : undefined;
    bindVideoRecordToEntity(db, {
      videoId: nextVideoId,
      expectedStoreCategory: 'points-store',
      entityType: 'points_product',
      entityId: id,
      playbackEnabled: input.playback_enabled ?? prevVid?.playback_enabled ?? 1,
      downloadEnabled: input.download_enabled ?? prevVid?.download_enabled ?? 1,
      preferredDelivery,
      deliveryMode,
    });
  }

  return getPointsProductById(id)!;
}

export function setPointsProductSampleImage(
  productId: number,
  slot: 1 | 2 | 3,
  filename: string | null
) {
  const db = getRewardsDb();
  const existing = getPointsProductById(productId);
  if (!existing) {
    throw new GetFreeRewardsError('Points product not found.', 404, 'PRODUCT_NOT_FOUND');
  }
  const col = slot === 1 ? 'sample_image_1' : slot === 2 ? 'sample_image_2' : 'sample_image_3';
  const previous = existing[col];
  db.prepare(
    `UPDATE get_free_points_products
     SET ${col} = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`
  ).run(filename, productId);
  return { previousFilename: previous, updated: getPointsProductById(productId)! };
}

export function deletePointsProduct(id: number): GetFreePointsProductRow | null {
  const db = getRewardsDb();
  const existing = getPointsProductById(id);
  if (!existing) return null;

  const purchaseCount = (
    db
      .prepare('SELECT COUNT(*) as cnt FROM free_store_points_purchases WHERE product_id = ?')
      .get(id) as { cnt: number }
  ).cnt;

  if (purchaseCount > 0) {
    throw new GetFreeRewardsError(
      'This product already has customer purchases. Disable it instead of deleting so buyer download access stays intact.',
      409,
      'PRODUCT_HAS_PURCHASES'
    );
  }

  db.prepare('DELETE FROM get_free_points_products WHERE id = ?').run(id);
  return existing;
}

export function purchasePointsProduct(params: {
  freeUserId: number;
  productId: number;
  clientRequestId?: string | null;
}) {
  const db = getRewardsDb();
  const reqId = (params.clientRequestId || '').trim().slice(0, 80) || null;

  const tx = db.transaction(() => {
    const freeUser = getFreeStoreUserById(db, params.freeUserId);

    if (reqId) {
      const existingPurchase = db
        .prepare(
          `SELECT * FROM free_store_points_purchases
           WHERE free_user_id = ? AND client_request_id = ?`
        )
        .get(params.freeUserId, reqId) as FreeStorePointsPurchaseRow | undefined;

      if (existingPurchase) {
        const prod = db
          .prepare('SELECT download_code FROM get_free_points_products WHERE id = ?')
          .get(existingPurchase.product_id) as { download_code?: string } | undefined;
        return {
          alreadyProcessed: true,
          purchase: {
            id: existingPurchase.id,
            order_uid: existingPurchase.order_uid,
            free_user_id: existingPurchase.free_user_id,
            user_code: existingPurchase.user_code,
            product_id: existingPurchase.product_id,
            product_name_snapshot: existingPurchase.product_name_snapshot,
            points_spent: existingPurchase.points_spent,
            status: existingPurchase.status,
            created_at: existingPurchase.created_at,
            product_download_code:
              existingPurchase.status === 'COMPLETED' ? prod?.download_code || '' : '',
          },
          pointsBalance: freeUser.points_balance,
        };
      }
    }

    const product = db
      .prepare('SELECT * FROM get_free_points_products WHERE id = ?')
      .get(params.productId) as GetFreePointsProductRow | undefined;

    if (!product || product.is_enabled !== 1) {
      throw new GetFreeRewardsError(
        'This product is currently disabled or unavailable.',
        404,
        'PRODUCT_UNAVAILABLE'
      );
    }
    if (product.is_available !== 1) {
      throw new GetFreeRewardsError(
        'This product is temporarily out of stock.',
        400,
        'PRODUCT_UNAVAILABLE'
      );
    }

    const price = product.points_price;
    if (!Number.isInteger(price) || price <= 0) {
      throw new GetFreeRewardsError('Invalid product points price.', 400, 'INVALID_PRICE');
    }

    const debit = db
      .prepare(
        `UPDATE free_store_users
         SET points_balance = points_balance - ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND points_balance >= ?`
      )
      .run(price, params.freeUserId, price);

    if (debit.changes === 0) {
      throw new GetFreeRewardsError(
        `Insufficient points balance. You need ${price} points (current balance: ${freeUser.points_balance} points).`,
        400,
        'INSUFFICIENT_POINTS'
      );
    }

    const updatedUser = db
      .prepare('SELECT points_balance FROM free_store_users WHERE id = ?')
      .get(params.freeUserId) as { points_balance: number };

    const orderUid = generateTxUid('FS-ORD');
    const info = db
      .prepare(
        `INSERT INTO free_store_points_purchases
         (order_uid, free_user_id, user_code, product_id, product_name_snapshot, points_spent, download_url_snapshot, client_request_id, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'COMPLETED')`
      )
      .run(
        orderUid,
        params.freeUserId,
        freeUser.user_code,
        product.id,
        product.name,
        price,
        product.download_url,
        reqId
      );

    db.prepare(
      `INSERT INTO free_store_points_transactions
       (tx_uid, free_user_id, user_code, tx_type, points_delta, balance_after, status, reference_uid, reason)
       VALUES (?, ?, ?, 'POINTS_PURCHASE', ?, ?, 'COMPLETED', ?, ?)`
    ).run(
      generateTxUid('FS-BUY'),
      params.freeUserId,
      freeUser.user_code,
      -price,
      updatedUser.points_balance,
      orderUid,
      `Purchased "${product.name}" with ${price} points`
    );

    const purchase = db
      .prepare('SELECT * FROM free_store_points_purchases WHERE id = ?')
      .get(Number(info.lastInsertRowid)) as FreeStorePointsPurchaseRow;

    return {
      alreadyProcessed: false,
      purchase: {
        id: purchase.id,
        order_uid: purchase.order_uid,
        free_user_id: purchase.free_user_id,
        user_code: purchase.user_code,
        product_id: purchase.product_id,
        product_name_snapshot: purchase.product_name_snapshot,
        points_spent: purchase.points_spent,
        status: purchase.status,
        created_at: purchase.created_at,
        product_download_code: product.download_code || '',
      },
      pointsBalance: updatedUser.points_balance,
    };
  });

  return tx();
}

/**
 * Verifies the user-entered per-product Download Code for a purchased Points Store item
 * before revealing or opening its resolved download URL.
 */
export function verifyPointsPurchaseDownloadCode(params: {
  freeUserId: number;
  orderUid: string;
  downloadCode: string;
}): {
  ok: true;
  order_uid: string;
  product_id: number;
  product_name: string;
  delivery_mode: DeliveryMode;
  preferred_delivery: PreferredDelivery;
  resolved_download_url: string;
  video: (VideoPublicMeta & {
    streamUrl: string;
    downloadEndpointUrl: string;
  }) | null;
} {
  const db = getRewardsDb();
  const cleanOrderUid = (params.orderUid || '').trim();
  const providedCode = String(params.downloadCode || '')
    .replace(/[\r\n\t\x00-\x1f]/g, '')
    .trim();

  if (!cleanOrderUid) {
    throw new GetFreeRewardsError('Order ID is required.', 400, 'ORDER_ID_REQUIRED');
  }
  if (!providedCode) {
    throw new GetFreeRewardsError(
      'Please enter the Download Code.',
      400,
      'DOWNLOAD_CODE_REQUIRED'
    );
  }

  const purchase = db
    .prepare(
      `SELECT id, order_uid, free_user_id, product_id, product_name_snapshot, download_url_snapshot, status
       FROM free_store_points_purchases
       WHERE order_uid = ? AND free_user_id = ?`
    )
    .get(cleanOrderUid, params.freeUserId) as
    | {
        id: number;
        order_uid: string;
        free_user_id: number;
        product_id: number;
        product_name_snapshot: string;
        download_url_snapshot: string;
        status: string;
      }
    | undefined;

  if (!purchase) {
    throw new GetFreeRewardsError('Purchase record not found.', 404, 'PURCHASE_NOT_FOUND');
  }
  if (purchase.status !== 'COMPLETED') {
    throw new GetFreeRewardsError(
      'This purchase is no longer active for download.',
      403,
      'PURCHASE_NOT_COMPLETED'
    );
  }

  const product = db
    .prepare(
      'SELECT id, name, download_url, download_code, video_id, delivery_mode, preferred_delivery FROM get_free_points_products WHERE id = ?'
    )
    .get(purchase.product_id) as
    | {
        id: number;
        name: string;
        download_url: string;
        download_code: string;
        video_id: number | null;
        delivery_mode: DeliveryMode;
        preferred_delivery: PreferredDelivery;
      }
    | undefined;

  const expectedCode = (product?.download_code || '').trim();
  if (!expectedCode) {
    throw new GetFreeRewardsError(
      'Download code is not configured for this product. Please contact administrator.',
      403,
      'DOWNLOAD_CODE_NOT_CONFIGURED'
    );
  }

  if (!timingSafeEqualStr(providedCode, expectedCode)) {
    throw new GetFreeRewardsError(
      'Incorrect Download Code for this product.',
      403,
      'INVALID_DOWNLOAD_CODE'
    );
  }

  const deliveryMode: DeliveryMode = (product?.delivery_mode || 'link') as DeliveryMode;
  const preferredDelivery: PreferredDelivery = (product?.preferred_delivery || 'video') as PreferredDelivery;

  let safeUrl = '';
  if (deliveryMode === 'link' || deliveryMode === 'both') {
    const rawLink = product?.download_url || purchase.download_url_snapshot || '';
    const resolved = resolveProductDownloadUrl(rawLink);
    safeUrl = validateSafeUrl(resolved.resolvedUrl || '', false) || '';
  }

  let videoPayload:
    | (VideoPublicMeta & { streamUrl: string; downloadEndpointUrl: string })
    | null = null;
  if ((deliveryMode === 'video' || deliveryMode === 'both') && product?.video_id) {
    const videoRec = getVideoRecordById(db, product.video_id);
    const meta = toVideoPublicMeta(videoRec);
    if (videoRec && meta) {
      const pt = signServerPayload(
        {
          purpose: 'points_video_access',
          freeUserId: params.freeUserId,
          productId: purchase.product_id,
          orderUid: purchase.order_uid,
          videoId: videoRec.id,
        },
        4 * 60 * 60 * 1000
      );
      const q = `?pt=${encodeURIComponent(pt)}`;
      videoPayload = {
        ...meta,
        streamUrl: `/api/get-free/points-store/videos/${purchase.product_id}/stream${q}`,
        downloadEndpointUrl: `/api/get-free/points-store/videos/${purchase.product_id}/download${q}`,
      };
    }
  }

  if (!safeUrl && !videoPayload) {
    throw new GetFreeRewardsError(
      'Download destination is currently unavailable.',
      400,
      'INVALID_DOWNLOAD_DESTINATION'
    );
  }

  return {
    ok: true,
    order_uid: purchase.order_uid,
    product_id: purchase.product_id,
    product_name: purchase.product_name_snapshot,
    delivery_mode: deliveryMode,
    preferred_delivery: preferredDelivery,
    resolved_download_url: safeUrl,
    video: videoPayload,
  };
}

// ============================================================
// ADMIN DASHBOARD QUERIES & MANUAL ADJUSTMENTS (FREE STORE ONLY)
// ============================================================

export function getAdminGetFreeRewardsDashboard() {
  const db = getRewardsDb();

  const salesSummary = db
    .prepare(
      `SELECT COUNT(*) as total_orders, COALESCE(SUM(points_spent), 0) as total_points_spent
       FROM free_store_points_purchases
       WHERE status = 'COMPLETED'`
    )
    .get() as { total_orders: number; total_points_spent: number };

  const adSummary = db
    .prepare(
      `SELECT COUNT(*) as total_completed_ads, COALESCE(SUM(points_awarded), 0) as total_ad_points
       FROM free_store_ad_completions
       WHERE status = 'CREDITED'`
    )
    .get() as { total_completed_ads: number; total_ad_points: number };

  const referralSummary = db
    .prepare(
      `SELECT COUNT(*) as total_referrals, COALESCE(SUM(points_awarded), 0) as total_referral_points
       FROM free_store_referrals
       WHERE status = 'CREDITED'`
    )
    .get() as { total_referrals: number; total_referral_points: number };

  const purchases = db
    .prepare(
      `SELECT p.*, u.username, u.contact_value
       FROM free_store_points_purchases p
       LEFT JOIN free_store_users u ON u.id = p.free_user_id
       ORDER BY p.id DESC
       LIMIT 150`
    )
    .all();

  const adCompletions = db
    .prepare(
      `SELECT c.*, u.username
       FROM free_store_ad_completions c
       LEFT JOIN free_store_users u ON u.id = c.free_user_id
       ORDER BY c.id DESC
       LIMIT 150`
    )
    .all();

  const referrals = db
    .prepare(
      `SELECT r.*,
              u1.username as referrer_username,
              u2.username as referred_username
       FROM free_store_referrals r
       LEFT JOIN free_store_users u1 ON u1.id = r.referrer_free_user_id
       LEFT JOIN free_store_users u2 ON u2.id = r.referred_free_user_id
       ORDER BY r.id DESC
       LIMIT 200`
    )
    .all();

  const users = db
    .prepare(
      `SELECT id as user_id,
              user_code,
              username,
              contact_type,
              contact_value,
              status,
              activation_code_used,
              points_balance,
              total_referral_count,
              total_referral_points,
              total_ads_watched,
              total_ad_points,
              referral_code,
              last_login,
              created_at
       FROM free_store_users
       ORDER BY id DESC
       LIMIT 250`
    )
    .all();

  const transactions = db
    .prepare(
      `SELECT * FROM free_store_points_transactions
       ORDER BY id DESC
       LIMIT 200`
    )
    .all();

  return {
    summary: {
      ...salesSummary,
      ...adSummary,
      ...referralSummary,
    },
    products: listPointsProducts(true),
    purchases,
    adSettings: getAdSettingsForAdmin(),
    adSlots: listGetFreeAdSlots(),
    adCompletions,
    referrals,
    users,
    transactions,
  };
}

export function getAdminUserRewardsDetail(freeUserId: number) {
  const db = getRewardsDb();
  const freeUser = getFreeStoreUserById(db, freeUserId);

  const referrals = db
    .prepare(
      'SELECT * FROM free_store_referrals WHERE referrer_free_user_id = ? ORDER BY id DESC LIMIT 100'
    )
    .all(freeUserId);
  const adCompletions = db
    .prepare(
      'SELECT * FROM free_store_ad_completions WHERE free_user_id = ? ORDER BY id DESC LIMIT 100'
    )
    .all(freeUserId);
  const purchases = db
    .prepare(
      'SELECT * FROM free_store_points_purchases WHERE free_user_id = ? ORDER BY id DESC LIMIT 100'
    )
    .all(freeUserId);
  const transactions = db
    .prepare(
      'SELECT * FROM free_store_points_transactions WHERE free_user_id = ? ORDER BY id DESC LIMIT 100'
    )
    .all(freeUserId);

  return {
    user: {
      id: freeUser.id,
      user_code: freeUser.user_code,
      username: freeUser.username,
      contact_type: freeUser.contact_type,
      contact_value: freeUser.contact_value,
      status: freeUser.status,
      activation_code_used: freeUser.activation_code_used,
      last_login: freeUser.last_login,
      created_at: freeUser.created_at,
    },
    profile: {
      points_balance: freeUser.points_balance,
      referral_code: freeUser.referral_code,
      total_referral_count: freeUser.total_referral_count,
      total_referral_points: freeUser.total_referral_points,
      total_ads_watched: freeUser.total_ads_watched,
      total_ad_points: freeUser.total_ad_points,
    },
    referrals,
    adCompletions,
    purchases,
    transactions,
  };
}

export function setFreeStoreUserStatusByAdmin(params: {
  targetUserId: number;
  status: 'active' | 'blocked';
}) {
  const db = getRewardsDb();
  const existing = getFreeStoreUserById(db, params.targetUserId);

  if (params.status === 'blocked') {
    db.prepare(
      `UPDATE free_store_users
       SET status = 'blocked', updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(existing.id);
    db.prepare('DELETE FROM free_store_sessions WHERE free_user_id = ?').run(existing.id);
  } else {
    db.prepare(
      `UPDATE free_store_users
       SET status = 'active', login_failed_attempts = 0, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(existing.id);
  }

  return getFreeStoreUserById(db, existing.id);
}

export function adjustUserPointsByAdmin(params: {
  targetUserId: number;
  delta: number;
  reason: string;
  adminId: number;
  adminUsername: string;
}) {
  const db = getRewardsDb();
  if (!Number.isInteger(params.delta) || params.delta === 0 || Math.abs(params.delta) > 1_000_000) {
    throw new GetFreeRewardsError(
      'Points adjustment must be a non-zero integer.',
      400,
      'INVALID_DELTA'
    );
  }
  const cleanReason = (params.reason || '').trim();
  if (cleanReason.length < 2 || cleanReason.length > 300) {
    throw new GetFreeRewardsError(
      'Please provide a reason for this points adjustment.',
      400,
      'REASON_REQUIRED'
    );
  }

  const tx = db.transaction(() => {
    const freeUser = getFreeStoreUserById(db, params.targetUserId);

    if (params.delta < 0) {
      const absDelta = Math.abs(params.delta);
      const debit = db
        .prepare(
          `UPDATE free_store_users
           SET points_balance = points_balance - ?,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND points_balance >= ?`
        )
        .run(absDelta, params.targetUserId, absDelta);
      if (debit.changes === 0) {
        throw new GetFreeRewardsError(
          `Cannot deduct ${absDelta} points. Current balance is ${freeUser.points_balance} points.`,
          400,
          'INSUFFICIENT_POINTS'
        );
      }
    } else {
      db.prepare(
        `UPDATE free_store_users
         SET points_balance = points_balance + ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`
      ).run(params.delta, params.targetUserId);
    }

    const updated = db
      .prepare('SELECT points_balance FROM free_store_users WHERE id = ?')
      .get(params.targetUserId) as { points_balance: number };

    db.prepare(
      `INSERT INTO free_store_points_transactions
       (tx_uid, free_user_id, user_code, tx_type, points_delta, balance_after, status, admin_id, admin_username, reason)
       VALUES (?, ?, ?, 'ADMIN_ADJUSTMENT', ?, ?, 'COMPLETED', ?, ?, ?)`
    ).run(
      generateTxUid('FS-ADM'),
      freeUser.id,
      freeUser.user_code,
      params.delta,
      updated.points_balance,
      params.adminId,
      params.adminUsername,
      cleanReason
    );

    return {
      user_id: freeUser.id,
      user_code: freeUser.user_code,
      points_balance: updated.points_balance,
    };
  });

  return tx();
}

function validateStrictFreeStoreUserCodeOrThrow(
  db: Database.Database,
  rawUserCode: string
): string {
  const clean = (rawUserCode || '').trim();
  if (!clean) {
    throw new GetFreeRewardsError(
      'Please enter a FREE STORE User ID (e.g. FS1234567).',
      400,
      'INVALID_FS_USER_ID'
    );
  }

  // Strictly reject VIP User IDs (either bare numeric 7-digit IDs or any match in VIP users table)
  if (/^\d{5,10}$/.test(clean)) {
    throw new GetFreeRewardsError(
      'VIP User IDs are not allowed here. FREE STORE Points Management applies strictly to FREE STORE accounts (FS User IDs).',
      400,
      'VIP_USER_REJECTED'
    );
  }
  try {
    const vipMatch = db
      .prepare('SELECT id FROM users WHERE UPPER(user_code) = UPPER(?) LIMIT 1')
      .get(clean);
    if (vipMatch) {
      throw new GetFreeRewardsError(
        'This User ID belongs to VIP STORE and cannot be modified in FREE STORE Points Management.',
        400,
        'VIP_USER_REJECTED'
      );
    }
  } catch (err) {
    if (err instanceof GetFreeRewardsError) throw err;
  }

  if (!/^FS\d{7,8}$/i.test(clean)) {
    throw new GetFreeRewardsError(
      'Invalid FREE STORE User ID format. It must start with "FS" followed by 7-8 digits (e.g. FS1234567).',
      400,
      'INVALID_FS_USER_ID'
    );
  }

  return clean.toUpperCase();
}

export function lookupFreeStoreUserByCodeForAdmin(rawUserCode: string) {
  const db = getRewardsDb();
  const normalizedCode = validateStrictFreeStoreUserCodeOrThrow(db, rawUserCode);

  const user = db
    .prepare(
      `SELECT id, user_code, username, contact_type, contact_value, points_balance, status, created_at, last_login
       FROM free_store_users
       WHERE UPPER(user_code) = UPPER(?)`
    )
    .get(normalizedCode) as
    | {
        id: number;
        user_code: string;
        username: string;
        contact_type: string;
        contact_value: string;
        points_balance: number;
        status: 'active' | 'blocked';
        created_at: string;
        last_login: string | null;
      }
    | undefined;

  if (!user) {
    throw new GetFreeRewardsError(
      `No FREE STORE account found with User ID "${normalizedCode}".`,
      404,
      'FREE_USER_NOT_FOUND'
    );
  }

  const recentManualAdditions = db
    .prepare(
      `SELECT id, tx_uid, user_code, points_delta, balance_after, admin_username, reason, created_at
       FROM free_store_points_transactions
       WHERE free_user_id = ? AND tx_type = 'ADMIN_ADJUSTMENT' AND points_delta > 0
       ORDER BY id DESC
       LIMIT 10`
    )
    .all(user.id);

  return { user, recentManualAdditions };
}

export function addManualFreeStorePointsByAdmin(params: {
  userCode: string;
  amount: number;
  reason?: string;
  clientRequestId?: string;
  adminId: number;
  adminUsername: string;
}) {
  const db = getRewardsDb();
  const normalizedCode = validateStrictFreeStoreUserCodeOrThrow(db, params.userCode);

  if (
    typeof params.amount !== 'number' ||
    !Number.isInteger(params.amount) ||
    params.amount <= 0 ||
    params.amount > MAX_MANUAL_POINTS_ADD
  ) {
    throw new GetFreeRewardsError(
      `Points amount must be a whole positive number between 1 and ${MAX_MANUAL_POINTS_ADD.toLocaleString()}.`,
      400,
      'INVALID_POINTS_AMOUNT'
    );
  }

  const cleanReason =
    (params.reason || '').replace(/[\r\n\t\x00-\x1f]/g, ' ').trim().slice(0, 300) ||
    'Manual points added by admin';
  const rawReqId = (params.clientRequestId || '').trim().slice(0, 80);
  const idempotencyKey = rawReqId ? `adm_add:${rawReqId}` : null;

  const tx = db.transaction(() => {
    if (idempotencyKey) {
      const existingTx = db
        .prepare(
          `SELECT t.id, t.tx_uid, t.free_user_id, t.user_code, t.points_delta, t.balance_after,
                  t.admin_id, t.admin_username, t.reason, t.created_at,
                  u.username, u.points_balance
           FROM free_store_points_transactions t
           LEFT JOIN free_store_users u ON u.id = t.free_user_id
           WHERE t.idempotency_key = ?`
        )
        .get(idempotencyKey) as
        | {
            id: number;
            tx_uid: string;
            free_user_id: number;
            user_code: string;
            points_delta: number;
            balance_after: number;
            admin_id: number | null;
            admin_username: string | null;
            reason: string | null;
            created_at: string;
            username: string | null;
            points_balance: number | null;
          }
        | undefined;

      if (existingTx) {
        return {
          alreadyProcessed: true,
          user_id: existingTx.free_user_id,
          user_code: existingTx.user_code,
          username: existingTx.username || '',
          points_added: existingTx.points_delta,
          points_before: existingTx.balance_after - existingTx.points_delta,
          points_balance: existingTx.points_balance ?? existingTx.balance_after,
          historyItem: {
            id: existingTx.id,
            tx_uid: existingTx.tx_uid,
            free_user_id: existingTx.free_user_id,
            user_code: existingTx.user_code,
            username: existingTx.username || '',
            points_delta: existingTx.points_delta,
            balance_after: existingTx.balance_after,
            admin_id: existingTx.admin_id,
            admin_username: existingTx.admin_username,
            reason: existingTx.reason,
            created_at: existingTx.created_at,
          },
        };
      }
    }

    const freeUser = db
      .prepare('SELECT * FROM free_store_users WHERE UPPER(user_code) = UPPER(?)')
      .get(normalizedCode) as FreeStoreUserRow | undefined;

    if (!freeUser) {
      throw new GetFreeRewardsError(
        `No FREE STORE account found with User ID "${normalizedCode}".`,
        404,
        'FREE_USER_NOT_FOUND'
      );
    }

    const balanceBefore = freeUser.points_balance;
    db.prepare(
      `UPDATE free_store_users
       SET points_balance = points_balance + ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(params.amount, freeUser.id);

    const updated = db
      .prepare('SELECT points_balance FROM free_store_users WHERE id = ?')
      .get(freeUser.id) as { points_balance: number };

    const txUid = generateTxUid('FS-MADD');
    const info = db
      .prepare(
        `INSERT INTO free_store_points_transactions
         (tx_uid, free_user_id, user_code, tx_type, points_delta, balance_after, status, admin_id, admin_username, reason, idempotency_key)
         VALUES (?, ?, ?, 'ADMIN_ADJUSTMENT', ?, ?, 'COMPLETED', ?, ?, ?, ?)`
      )
      .run(
        txUid,
        freeUser.id,
        freeUser.user_code,
        params.amount,
        updated.points_balance,
        params.adminId,
        params.adminUsername,
        cleanReason,
        idempotencyKey
      );

    const inserted = db
      .prepare(
        `SELECT id, tx_uid, free_user_id, user_code, points_delta, balance_after, admin_id, admin_username, reason, created_at
         FROM free_store_points_transactions
         WHERE id = ?`
      )
      .get(Number(info.lastInsertRowid)) as {
      id: number;
      tx_uid: string;
      free_user_id: number;
      user_code: string;
      points_delta: number;
      balance_after: number;
      admin_id: number | null;
      admin_username: string | null;
      reason: string | null;
      created_at: string;
    };

    return {
      alreadyProcessed: false,
      user_id: freeUser.id,
      user_code: freeUser.user_code,
      username: freeUser.username,
      points_added: params.amount,
      points_before: balanceBefore,
      points_balance: updated.points_balance,
      historyItem: {
        ...inserted,
        username: freeUser.username,
      },
    };
  });

  return tx.immediate();
}

export function listManualFreeStorePointsHistory(limit = 150, userCodeFilter?: string) {
  const db = getRewardsDb();
  const safeLimit = Math.min(500, Math.max(1, limit));
  const filterClean = (userCodeFilter || '').trim();
  if (filterClean) {
    return db
      .prepare(
        `SELECT t.id, t.tx_uid, t.free_user_id, t.user_code, u.username,
                t.points_delta, t.balance_after, t.admin_id, t.admin_username, t.reason, t.created_at
         FROM free_store_points_transactions t
         LEFT JOIN free_store_users u ON u.id = t.free_user_id
         WHERE t.tx_type = 'ADMIN_ADJUSTMENT' AND t.points_delta > 0
           AND UPPER(t.user_code) LIKE UPPER(?)
         ORDER BY t.id DESC
         LIMIT ?`
      )
      .all(`%${filterClean}%`, safeLimit);
  }

  return db
    .prepare(
      `SELECT t.id, t.tx_uid, t.free_user_id, t.user_code, u.username,
              t.points_delta, t.balance_after, t.admin_id, t.admin_username, t.reason, t.created_at
       FROM free_store_points_transactions t
       LEFT JOIN free_store_users u ON u.id = t.free_user_id
       WHERE t.tx_type = 'ADMIN_ADJUSTMENT' AND t.points_delta > 0
       ORDER BY t.id DESC
       LIMIT ?`
    )
    .all(safeLimit);
}

export function isPointsProductSampleReferenced(db: Database.Database, filename: string): boolean {
  ensureGetFreeRewardsTables(db);
  const row = db
    .prepare(
      `SELECT id FROM get_free_points_products
       WHERE sample_image_1 = ? OR sample_image_2 = ? OR sample_image_3 = ?
       LIMIT 1`
    )
    .get(filename, filename, filename);
  return Boolean(row);
}

// ============================================================
// ADMIN DEVICE & REFERRAL FRAUD PROTECTION MANAGEMENT
// ============================================================

export function getAdminDeviceFraudDashboard() {
  const db = getRewardsDb();

  const summary = {
    totalTrackedDevices: (
      db.prepare('SELECT COUNT(*) as cnt FROM free_store_devices').get() as { cnt: number }
    ).cnt,
    multiAccountDevices: (
      db.prepare('SELECT COUNT(*) as cnt FROM free_store_devices WHERE accounts_count > 1').get() as {
        cnt: number;
      }
    ).cnt,
    pendingReferralReviews: (
      db
        .prepare(`SELECT COUNT(*) as cnt FROM free_store_referrals WHERE status = 'PENDING'`)
        .get() as { cnt: number }
    ).cnt,
    blockedAbuseReferrals: (
      db
        .prepare(`SELECT COUNT(*) as cnt FROM free_store_referrals WHERE status = 'BLOCKED_ABUSE'`)
        .get() as { cnt: number }
    ).cnt,
    restrictedDevices: (
      db
        .prepare('SELECT COUNT(*) as cnt FROM free_store_devices WHERE referral_restricted = 1')
        .get() as { cnt: number }
    ).cnt,
    totalFraudAttempts: (
      db.prepare('SELECT COUNT(*) as cnt FROM free_store_fraud_attempts').get() as { cnt: number }
    ).cnt,
  };

  const rawRegistrations = db
    .prepare(
      `SELECT
         u.id as free_user_id,
         u.user_code,
         u.username,
         u.contact_type,
         u.contact_value,
         u.status as user_status,
         u.points_balance,
         u.created_at as registration_date,
         ud.device_id,
         ud.is_flagged_multi_account,
         ud.risk_level as link_risk_level,
         ud.risk_flags,
         ud.legitimate_override,
         d.device_uid,
         d.accounts_count as accounts_on_device,
         d.referral_reward_claimed,
         d.referral_restricted,
         d.restriction_reason,
         d.risk_level as device_risk_level,
         r.id as referral_id,
         r.referrer_free_user_id,
         r.referrer_user_code,
         refU.username as referrer_username,
         r.status as reward_status,
         r.points_awarded,
         r.rejection_reason,
         r.risk_level as referral_risk_level,
         r.reviewed_by_admin,
         r.reviewed_at
       FROM free_store_users u
       LEFT JOIN free_store_user_devices ud
         ON ud.free_user_id = u.id AND ud.link_source = 'registration'
       LEFT JOIN free_store_devices d ON d.id = ud.device_id
       LEFT JOIN free_store_referrals r ON r.referred_free_user_id = u.id
       LEFT JOIN free_store_users refU ON refU.id = r.referrer_free_user_id
       ORDER BY u.id DESC
       LIMIT 300`
    )
    .all() as Array<{
    free_user_id: number;
    user_code: string;
    username: string;
    contact_type: string;
    contact_value: string;
    user_status: string;
    points_balance: number;
    registration_date: string;
    device_id: number | null;
    is_flagged_multi_account: number | null;
    link_risk_level: FraudRiskLevel | null;
    risk_flags: string | null;
    legitimate_override: number | null;
    device_uid: string | null;
    accounts_on_device: number | null;
    referral_reward_claimed: number | null;
    referral_restricted: number | null;
    restriction_reason: string | null;
    device_risk_level: FraudRiskLevel | null;
    referral_id: number | null;
    referrer_free_user_id: number | null;
    referrer_user_code: string | null;
    referrer_username: string | null;
    reward_status: string | null;
    points_awarded: number | null;
    rejection_reason: string | null;
    referral_risk_level: FraudRiskLevel | null;
    reviewed_by_admin: string | null;
    reviewed_at: string | null;
  }>;

  const registrations = rawRegistrations.map((row) => {
    let parsedFlags: string[] = [];
    try {
      if (row.risk_flags) parsedFlags = JSON.parse(row.risk_flags);
    } catch {
      parsedFlags = [];
    }
    const effectiveRisk: FraudRiskLevel =
      row.legitimate_override === 1
        ? 'LOW'
        : row.referral_risk_level === 'HIGH' ||
          row.link_risk_level === 'HIGH' ||
          row.device_risk_level === 'HIGH'
        ? 'HIGH'
        : row.referral_risk_level === 'MEDIUM' ||
          row.link_risk_level === 'MEDIUM' ||
          row.device_risk_level === 'MEDIUM'
        ? 'MEDIUM'
        : 'LOW';

    return {
      free_user_id: row.free_user_id,
      user_code: row.user_code,
      username: row.username,
      contact_type: row.contact_type,
      contact_value: row.contact_value,
      user_status: row.user_status,
      points_balance: row.points_balance,
      registration_date: row.registration_date,
      device_id: row.device_id,
      masked_device_id: maskDeviceUid(row.device_uid),
      accounts_on_device: row.accounts_on_device ?? 0,
      referral_reward_claimed: row.referral_reward_claimed === 1,
      referral_restricted: row.referral_restricted === 1,
      restriction_reason: row.restriction_reason || null,
      is_flagged_multi_account: row.is_flagged_multi_account === 1,
      legitimate_override: row.legitimate_override === 1,
      risk_flags: parsedFlags,
      risk_level: effectiveRisk,
      referral_id: row.referral_id,
      referrer_free_user_id: row.referrer_free_user_id,
      referrer_user_code: row.referrer_user_code,
      referrer_username: row.referrer_username,
      reward_status: row.reward_status || 'NO_REFERRAL',
      points_awarded: row.points_awarded ?? 0,
      rejection_reason: row.rejection_reason,
      reviewed_by_admin: row.reviewed_by_admin,
      reviewed_at: row.reviewed_at,
    };
  });

  const rawAttempts = db
    .prepare(
      `SELECT fa.*, d.device_uid
       FROM free_store_fraud_attempts fa
       LEFT JOIN free_store_devices d ON d.id = fa.device_id
       ORDER BY fa.id DESC
       LIMIT 200`
    )
    .all() as Array<{
    id: number;
    free_user_id: number | null;
    free_user_code: string | null;
    device_id: number | null;
    device_uid: string | null;
    referrer_free_user_id: number | null;
    referrer_user_code: string | null;
    attempt_type: string;
    risk_level: FraudRiskLevel;
    details: string;
    created_at: string;
  }>;

  const attempts = rawAttempts.map((a) => ({
    id: a.id,
    free_user_id: a.free_user_id,
    free_user_code: a.free_user_code,
    device_id: a.device_id,
    masked_device_id: maskDeviceUid(a.device_uid),
    referrer_free_user_id: a.referrer_free_user_id,
    referrer_user_code: a.referrer_user_code,
    attempt_type: a.attempt_type,
    risk_level: a.risk_level,
    details: a.details,
    created_at: a.created_at,
  }));

  const rawDevices = db
    .prepare(
      `SELECT d.*,
              u.user_code as first_rewarded_user_code
       FROM free_store_devices d
       LEFT JOIN free_store_users u ON u.id = d.first_rewarded_free_user_id
       ORDER BY d.updated_at DESC, d.id DESC
       LIMIT 200`
    )
    .all() as Array<DeviceRow & { first_rewarded_user_code: string | null }>;

  const devices = rawDevices.map((d) => ({
    device_id: d.id,
    masked_device_id: maskDeviceUid(d.device_uid),
    accounts_count: d.accounts_count,
    referral_reward_claimed: d.referral_reward_claimed === 1,
    first_rewarded_user_code: d.first_rewarded_user_code,
    referral_restricted: d.referral_restricted === 1,
    restriction_reason: d.restriction_reason,
    risk_level: d.risk_level,
    last_seen_at: d.last_seen_at,
    created_at: d.created_at,
  }));

  return {
    summary,
    registrations,
    attempts,
    devices,
  };
}

export function getRelatedAccountsForDevice(deviceId: number) {
  const db = getRewardsDb();
  const device = db
    .prepare('SELECT * FROM free_store_devices WHERE id = ?')
    .get(deviceId) as DeviceRow | undefined;
  if (!device) {
    throw new GetFreeRewardsError('Device record not found.', 404, 'DEVICE_NOT_FOUND');
  }

  const accounts = db
    .prepare(
      `SELECT u.id as free_user_id,
              u.user_code,
              u.username,
              u.contact_type,
              u.contact_value,
              u.status,
              u.points_balance,
              u.created_at as registration_date,
              ud.link_source,
              ud.is_flagged_multi_account,
              ud.risk_level,
              ud.risk_flags,
              ud.legitimate_override,
              ud.last_seen_at,
              r.id as referral_id,
              r.referrer_user_code,
              r.status as reward_status,
              r.points_awarded
       FROM free_store_user_devices ud
       JOIN free_store_users u ON u.id = ud.free_user_id
       LEFT JOIN free_store_referrals r ON r.referred_free_user_id = u.id
       WHERE ud.device_id = ?
       ORDER BY ud.id ASC`
    )
    .all(deviceId) as Array<{
    free_user_id: number;
    user_code: string;
    username: string;
    contact_type: string;
    contact_value: string;
    status: string;
    points_balance: number;
    registration_date: string;
    link_source: string;
    is_flagged_multi_account: number;
    risk_level: FraudRiskLevel;
    risk_flags: string;
    legitimate_override: number;
    last_seen_at: string;
    referral_id: number | null;
    referrer_user_code: string | null;
    reward_status: string | null;
    points_awarded: number | null;
  }>;

  const attempts = db
    .prepare(
      `SELECT id, free_user_code, referrer_user_code, attempt_type, risk_level, details, created_at
       FROM free_store_fraud_attempts
       WHERE device_id = ?
       ORDER BY id DESC
       LIMIT 100`
    )
    .all(deviceId);

  return {
    device: {
      device_id: device.id,
      masked_device_id: maskDeviceUid(device.device_uid),
      accounts_count: device.accounts_count,
      referral_reward_claimed: device.referral_reward_claimed === 1,
      referral_restricted: device.referral_restricted === 1,
      restriction_reason: device.restriction_reason,
      risk_level: device.risk_level,
      created_at: device.created_at,
      last_seen_at: device.last_seen_at,
    },
    accounts,
    attempts,
  };
}

export function approveReferralRewardByAdmin(params: {
  referralId: number;
  adminUsername: string;
}) {
  const db = getRewardsDb();
  const tx = db.transaction(() => {
    const referral = db
      .prepare('SELECT * FROM free_store_referrals WHERE id = ?')
      .get(params.referralId) as
      | {
          id: number;
          referrer_free_user_id: number;
          referrer_user_code: string;
          referred_free_user_id: number;
          referred_user_code: string;
          points_awarded: number;
          status: string;
          device_id: number | null;
        }
      | undefined;

    if (!referral) {
      throw new GetFreeRewardsError('Referral record not found.', 404, 'REFERRAL_NOT_FOUND');
    }

    if (referral.status === 'CREDITED') {
      throw new GetFreeRewardsError(
        'This referral reward has already been credited.',
        409,
        'REFERRAL_ALREADY_CREDITED'
      );
    }

    if (referral.status !== 'PENDING') {
      throw new GetFreeRewardsError(
        `Only PENDING referrals can be approved (current status: ${referral.status}).`,
        409,
        'REFERRAL_NOT_PENDING'
      );
    }

    const referrer = getFreeStoreUserById(db, referral.referrer_free_user_id);
    if (referrer.status === 'blocked') {
      throw new GetFreeRewardsError(
        'Cannot approve referral reward because the referrer account is blocked.',
        409,
        'REFERRER_BLOCKED'
      );
    }

    if (referral.device_id) {
      const claimRes = db
        .prepare(
          `UPDATE free_store_devices
           SET referral_reward_claimed = 1,
               first_rewarded_free_user_id = COALESCE(first_rewarded_free_user_id, ?),
               first_rewarded_referral_id = COALESCE(first_rewarded_referral_id, ?),
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND referral_reward_claimed = 0 AND referral_restricted = 0`
        )
        .run(referral.referred_free_user_id, referral.id, referral.device_id);

      if (claimRes.changes !== 1) {
        const dev = db
          .prepare('SELECT referral_restricted FROM free_store_devices WHERE id = ?')
          .get(referral.device_id) as { referral_restricted: number } | undefined;
        if (dev?.referral_restricted === 1) {
          throw new GetFreeRewardsError(
            'Device is currently restricted from referral rewards. Unrestrict the device first if legitimate.',
            409,
            'DEVICE_RESTRICTED'
          );
        }
        throw new GetFreeRewardsError(
          'One-device-one-referral-reward policy: this device has already received a referral reward.',
          409,
          'DEVICE_REWARD_ALREADY_CLAIMED'
        );
      }
    }

    const now = new Date().toISOString();
    const updateRef = db
      .prepare(
        `UPDATE free_store_referrals
         SET status = 'CREDITED',
             points_awarded = ?,
             rejection_reason = NULL,
             reviewed_by_admin = ?,
             reviewed_at = ?
         WHERE id = ? AND status = 'PENDING'`
      )
      .run(REWARD_POINTS_PER_REFERRAL, params.adminUsername, now, referral.id);

    if (updateRef.changes !== 1) {
      throw new GetFreeRewardsError(
        'Concurrent referral approval detected; reward was not duplicated.',
        409,
        'CONCURRENT_APPROVAL'
      );
    }

    db.prepare(
      `UPDATE free_store_users
       SET points_balance = points_balance + ?,
           total_referral_count = total_referral_count + 1,
           total_referral_points = total_referral_points + ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(REWARD_POINTS_PER_REFERRAL, REWARD_POINTS_PER_REFERRAL, referrer.id);

    const updatedReferrer = db
      .prepare('SELECT points_balance FROM free_store_users WHERE id = ?')
      .get(referrer.id) as { points_balance: number };

    db.prepare(
      `INSERT INTO free_store_points_transactions
       (tx_uid, free_user_id, user_code, tx_type, points_delta, balance_after, status, reference_uid, admin_username, reason)
       VALUES (?, ?, ?, 'REFERRAL_REWARD', ?, ?, 'COMPLETED', ?, ?, ?)`
    ).run(
      generateTxUid('FS-REF'),
      referrer.id,
      referrer.user_code,
      REWARD_POINTS_PER_REFERRAL,
      updatedReferrer.points_balance,
      referral.referred_user_code,
      params.adminUsername,
      `Admin approved pending FREE STORE referral: User ID ${referral.referred_user_code}`
    );

    return {
      referral_id: referral.id,
      referrer_user_code: referrer.user_code,
      referred_user_code: referral.referred_user_code,
      points_awarded: REWARD_POINTS_PER_REFERRAL,
      referrer_balance_after: updatedReferrer.points_balance,
    };
  });

  return tx.immediate();
}

export function rejectReferralRewardByAdmin(params: {
  referralId: number;
  reason?: string;
  adminUsername: string;
}) {
  const db = getRewardsDb();
  const tx = db.transaction(() => {
    const referral = db
      .prepare('SELECT * FROM free_store_referrals WHERE id = ?')
      .get(params.referralId) as { id: number; status: string; referred_user_code: string } | undefined;
    if (!referral) {
      throw new GetFreeRewardsError('Referral record not found.', 404, 'REFERRAL_NOT_FOUND');
    }
    if (referral.status === 'CREDITED') {
      throw new GetFreeRewardsError(
        'Cannot reject an already credited referral reward directly. Adjust the user balance separately if needed.',
        409,
        'ALREADY_CREDITED'
      );
    }

    const cleanReason =
      (params.reason || '').trim().slice(0, 300) ||
      'Rejected by administrator during device fraud review.';
    const now = new Date().toISOString();

    db.prepare(
      `UPDATE free_store_referrals
       SET status = 'REJECTED',
           points_awarded = 0,
           rejection_reason = ?,
           reviewed_by_admin = ?,
           reviewed_at = ?
       WHERE id = ?`
    ).run(cleanReason, params.adminUsername, now, referral.id);

    return {
      referral_id: referral.id,
      status: 'REJECTED',
      referred_user_code: referral.referred_user_code,
      reason: cleanReason,
    };
  });

  return tx.immediate();
}

export function markFreeStoreRegistrationLegitimate(params: {
  freeUserId: number;
  adminUsername: string;
}) {
  const db = getRewardsDb();
  const user = getFreeStoreUserById(db, params.freeUserId);

  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE free_store_user_devices
       SET legitimate_override = 1,
           is_flagged_multi_account = 0,
           risk_level = 'LOW',
           last_seen_at = CURRENT_TIMESTAMP
       WHERE free_user_id = ?`
    ).run(user.id);

    const linkedDevice = db
      .prepare('SELECT device_id FROM free_store_user_devices WHERE free_user_id = ? LIMIT 1')
      .get(user.id) as { device_id: number } | undefined;

    if (linkedDevice) {
      db.prepare(
        `UPDATE free_store_devices
         SET risk_level = 'LOW',
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`
      ).run(linkedDevice.device_id);
    }

    db.prepare(
      `INSERT INTO free_store_fraud_attempts
       (free_user_id, free_user_code, device_id, attempt_type, risk_level, details)
       VALUES (?, ?, ?, 'ADMIN_MARKED_LEGITIMATE', 'LOW', ?)`
    ).run(
      user.id,
      user.user_code,
      linkedDevice?.device_id || null,
      `Administrator (${params.adminUsername}) marked registration as legitimate.`
    );

    return {
      free_user_id: user.id,
      user_code: user.user_code,
      legitimate: true,
    };
  });

  return tx.immediate();
}

export function setDeviceReferralRestrictionByAdmin(params: {
  deviceId: number;
  restricted: boolean;
  reason?: string;
  adminUsername: string;
}) {
  const db = getRewardsDb();
  const device = db
    .prepare('SELECT * FROM free_store_devices WHERE id = ?')
    .get(params.deviceId) as DeviceRow | undefined;
  if (!device) {
    throw new GetFreeRewardsError('Device record not found.', 404, 'DEVICE_NOT_FOUND');
  }

  const cleanReason = params.restricted
    ? (params.reason || '').trim().slice(0, 300) ||
      `Referral eligibility restricted by ${params.adminUsername}.`
    : null;

  db.prepare(
    `UPDATE free_store_devices
     SET referral_restricted = ?,
         restriction_reason = ?,
         risk_level = CASE WHEN ? = 1 THEN 'HIGH' ELSE risk_level END,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`
  ).run(params.restricted ? 1 : 0, cleanReason, params.restricted ? 1 : 0, device.id);

  db.prepare(
    `INSERT INTO free_store_fraud_attempts
     (device_id, attempt_type, risk_level, details)
     VALUES (?, ?, ?, ?)`
  ).run(
    device.id,
    params.restricted ? 'ADMIN_DEVICE_RESTRICTED' : 'ADMIN_DEVICE_UNRESTRICTED',
    params.restricted ? 'HIGH' : 'LOW',
    params.restricted
      ? `Administrator (${params.adminUsername}) restricted referral eligibility for ${maskDeviceUid(
          device.device_uid
        )}.`
      : `Administrator (${params.adminUsername}) restored referral eligibility for ${maskDeviceUid(
          device.device_uid
        )}.`
  );

  return {
    device_id: device.id,
    masked_device_id: maskDeviceUid(device.device_uid),
    referral_restricted: params.restricted,
    restriction_reason: cleanReason,
  };
}
