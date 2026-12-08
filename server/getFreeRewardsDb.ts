import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import type Database from 'better-sqlite3';
import { getDb } from './db.ts';
import { resolveProductDownloadUrl } from './deliveryDb.ts';
import {
  decryptSecret,
  encryptSecret,
  generateSevenDigitUserId,
  maskSecretHint,
  normalizeContact,
  timingSafeEqualStr,
  validateDownloadLinkOrRef,
  validateSafeUrl,
} from './security.ts';

export const REWARD_POINTS_PER_REFERRAL = 2;
export const REWARD_POINTS_PER_VIDEO_AD = 2;
export const MAX_ADS_PER_12H = 10;
export const MAX_AD_POINTS_PER_12H = 20;
export const AD_WINDOW_MS = 12 * 60 * 60 * 1000; // Rolling 12 hours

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

    CREATE TABLE IF NOT EXISTS free_store_referrals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      referrer_free_user_id INTEGER NOT NULL REFERENCES free_store_users(id) ON DELETE CASCADE,
      referrer_user_code TEXT NOT NULL,
      referred_free_user_id INTEGER NOT NULL UNIQUE REFERENCES free_store_users(id) ON DELETE CASCADE,
      referred_user_code TEXT NOT NULL,
      points_awarded INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'CREDITED' CHECK(status IN ('CREDITED', 'BLOCKED_ABUSE', 'PENDING')),
      rejection_reason TEXT,
      client_ip_hash TEXT,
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

  initializedDbs.add(db);
}

function getRewardsDb(): Database.Database {
  const db = getDb();
  ensureGetFreeRewardsTables(db);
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
// FREE STORE ACCOUNT ACTIVATION CODES (ADMIN-CREATED ONLY)
// ============================================================

export function listFreeStoreActivationCodes(): FreeStoreActivationCodeRow[] {
  const db = getRewardsDb();
  return db
    .prepare(
      `SELECT c.*, u.user_code as used_by_user_code, u.username as used_by_username
       FROM free_store_activation_codes c
       LEFT JOIN free_store_users u ON u.id = c.used_by_free_user_id
       ORDER BY c.id DESC`
    )
    .all() as FreeStoreActivationCodeRow[];
}

export function createFreeStoreActivationCode(input: {
  code: string;
  single_use?: number;
  expires_at?: string | null;
  note?: string;
  is_active?: number;
}): FreeStoreActivationCodeRow {
  const db = getRewardsDb();
  const cleanCode = (input.code || '').trim();
  if (!cleanCode || cleanCode.length < 3 || cleanCode.length > 64 || /[\r\n\t\x00-\x1f]/.test(cleanCode)) {
    throw new GetFreeRewardsError(
      'Activation code must be between 3 and 64 characters.',
      400,
      'INVALID_ACTIVATION_CODE_FORMAT'
    );
  }

  const duplicate = db
    .prepare('SELECT id FROM free_store_activation_codes WHERE LOWER(code) = LOWER(?)')
    .get(cleanCode);
  if (duplicate) {
    throw new GetFreeRewardsError(
      `FREE STORE activation code "${cleanCode}" already exists.`,
      409,
      'DUPLICATE_ACTIVATION_CODE'
    );
  }

  let normalizedExpires: string | null = null;
  if (input.expires_at && input.expires_at.trim()) {
    const rawExp = input.expires_at.trim();
    const parsedMs = Date.parse(rawExp.length === 10 ? `${rawExp}T23:59:59.999Z` : rawExp);
    if (Number.isNaN(parsedMs)) {
      throw new GetFreeRewardsError(
        'Invalid expiration date format.',
        400,
        'INVALID_EXPIRATION_DATE'
      );
    }
    normalizedExpires = new Date(parsedMs).toISOString();
  }

  const singleUse = input.single_use === 0 ? 0 : 1;
  const isActive = input.is_active === 0 ? 0 : 1;
  const note = (input.note || '').trim().slice(0, 200);

  const info = db
    .prepare(
      `INSERT INTO free_store_activation_codes (code, is_active, single_use, expires_at, note)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(cleanCode, isActive, singleUse, normalizedExpires, note);

  return db
    .prepare('SELECT * FROM free_store_activation_codes WHERE id = ?')
    .get(Number(info.lastInsertRowid)) as FreeStoreActivationCodeRow;
}

export function toggleFreeStoreActivationCode(id: number): FreeStoreActivationCodeRow | undefined {
  const db = getRewardsDb();
  const existing = db
    .prepare('SELECT * FROM free_store_activation_codes WHERE id = ?')
    .get(id) as FreeStoreActivationCodeRow | undefined;
  if (!existing) return undefined;

  const nextActive = existing.is_active === 1 ? 0 : 1;
  db.prepare(
    `UPDATE free_store_activation_codes
     SET is_active = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`
  ).run(nextActive, id);

  return db
    .prepare(
      `SELECT c.*, u.user_code as used_by_user_code, u.username as used_by_username
       FROM free_store_activation_codes c
       LEFT JOIN free_store_users u ON u.id = c.used_by_free_user_id
       WHERE c.id = ?`
    )
    .get(id) as FreeStoreActivationCodeRow;
}

export function deleteFreeStoreActivationCode(id: number): boolean {
  const db = getRewardsDb();
  const info = db
    .prepare('DELETE FROM free_store_activation_codes WHERE id = ?')
    .run(id);
  return info.changes > 0;
}

// ============================================================
// FREE STORE USER REGISTRATION, LOGIN & REFERRALS (ISOLATED)
// ============================================================

function processFreeStoreRegistrationReferral(
  db: Database.Database,
  params: {
    newFreeUser: FreeStoreUserRow;
    rawReferralCode?: string | null;
    actorFreeSessionUserId?: number | null;
    ipHash?: string;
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

  let rejectionReason: string | null = null;
  if (referrer.id === params.newFreeUser.id) {
    rejectionReason = 'Self-referral blocked (same account).';
  } else if (
    params.actorFreeSessionUserId &&
    params.actorFreeSessionUserId === referrer.id
  ) {
    rejectionReason = 'Self-referral blocked (same active FREE STORE session).';
  } else if (
    referrer.contact_value.toLowerCase() === params.newFreeUser.contact_value.toLowerCase()
  ) {
    rejectionReason = 'Self-referral blocked (matching contact).';
  } else if (
    params.newFreeUser.contact_type === 'email' &&
    referrer.contact_type === 'email' &&
    normalizeEmailForAbuseCheck(referrer.contact_value) ===
      normalizeEmailForAbuseCheck(params.newFreeUser.contact_value)
  ) {
    rejectionReason = 'Self-referral blocked (matching normalized email address).';
  }

  if (!rejectionReason && params.ipHash) {
    const windowIso = new Date(Date.now() - 24 * 60 * 60 * 1000)
      .toISOString()
      .replace('T', ' ')
      .slice(0, 19);

    const samePairCount = (
      db
        .prepare(
          `SELECT COUNT(*) as cnt FROM free_store_referrals
           WHERE referrer_free_user_id = ? AND client_ip_hash = ? AND status = 'CREDITED'
             AND created_at >= ?`
        )
        .get(referrer.id, params.ipHash, windowIso) as { cnt: number }
    ).cnt;

    const globalIpCount = (
      db
        .prepare(
          `SELECT COUNT(*) as cnt FROM free_store_referrals
           WHERE client_ip_hash = ? AND status = 'CREDITED'
             AND created_at >= ?`
        )
        .get(params.ipHash, windowIso) as { cnt: number }
    ).cnt;

    if (samePairCount >= 2 || globalIpCount >= 3) {
      rejectionReason =
        'Referral blocked due to suspicious repeated registrations from the same network.';
    }
  }

  if (rejectionReason) {
    db.prepare(
      `INSERT INTO free_store_referrals
       (referrer_free_user_id, referrer_user_code, referred_free_user_id, referred_user_code, points_awarded, status, rejection_reason, client_ip_hash)
       VALUES (?, ?, ?, ?, 0, 'BLOCKED_ABUSE', ?, ?)`
    ).run(
      referrer.id,
      referrer.user_code,
      params.newFreeUser.id,
      params.newFreeUser.user_code,
      rejectionReason,
      params.ipHash || null
    );
    return { applied: false, status: 'BLOCKED_ABUSE', pointsAwarded: 0 };
  }

  db.prepare(
    `INSERT INTO free_store_referrals
     (referrer_free_user_id, referrer_user_code, referred_free_user_id, referred_user_code, points_awarded, status, client_ip_hash)
     VALUES (?, ?, ?, ?, ?, 'CREDITED', ?)`
  ).run(
    referrer.id,
    referrer.user_code,
    params.newFreeUser.id,
    params.newFreeUser.user_code,
    REWARD_POINTS_PER_REFERRAL,
    params.ipHash || null
  );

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
  activationCode: string;
  contactType: string;
  contactValue: string;
  username?: string;
  password: string;
  confirmPassword: string;
  rawReferralCode?: string;
  actorFreeSessionUserId?: number | null;
  ipHash?: string;
  uaHash?: string;
}) {
  const db = getRewardsDb();

  const activationCodeClean = (params.activationCode || '').trim();
  if (!activationCodeClean || /[\r\n\t\x00-\x1f]/.test(activationCodeClean)) {
    throw new GetFreeRewardsError(
      'A valid FREE STORE activation code is required to create an account.',
      400,
      'ACTIVATION_CODE_REQUIRED'
    );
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

  const passwordHash = await bcrypt.hash(params.password, 12);
  const now = new Date().toISOString();

  const tx = db.transaction(() => {
    const codeRow = db
      .prepare('SELECT * FROM free_store_activation_codes WHERE LOWER(code) = LOWER(?)')
      .get(activationCodeClean) as FreeStoreActivationCodeRow | undefined;

    if (!codeRow) {
      throw new GetFreeRewardsError(
        'Invalid FREE STORE activation code. Please check your code and try again.',
        400,
        'INVALID_ACTIVATION_CODE'
      );
    }

    if (codeRow.is_active !== 1) {
      throw new GetFreeRewardsError(
        'This FREE STORE activation code has been disabled.',
        403,
        'DISABLED_ACTIVATION_CODE'
      );
    }

    if (codeRow.expires_at) {
      const expMs = Date.parse(codeRow.expires_at);
      if (!Number.isNaN(expMs) && expMs <= Date.now()) {
        throw new GetFreeRewardsError(
          'This FREE STORE activation code has expired.',
          403,
          'EXPIRED_ACTIVATION_CODE'
        );
      }
    }

    if (codeRow.single_use === 1 && (codeRow.used_count > 0 || codeRow.used_by_free_user_id !== null)) {
      throw new GetFreeRewardsError(
        'This FREE STORE activation code has already been used.',
        409,
        'USED_ACTIVATION_CODE'
      );
    }

    const userCode = generateFreeStoreUserCode(db);
    const referralCode = generateFreeStoreReferralCode(db);

    const inserted = db
      .prepare(
        `INSERT INTO free_store_users
         (user_code, username, contact_type, contact_value, password_hash,
          activation_code_id, activation_code_used, referral_code, points_balance,
          status, login_failed_attempts, registration_ip_hash, registration_ua_hash, last_login)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 'active', 0, ?, ?, ?)`
      )
      .run(
        userCode,
        username,
        normalized.type,
        normalized.value,
        passwordHash,
        codeRow.id,
        codeRow.code,
        referralCode,
        params.ipHash || null,
        params.uaHash || null,
        now
      );

    const freeUserId = Number(inserted.lastInsertRowid);

    const consumed = db
      .prepare(
        `UPDATE free_store_activation_codes
         SET used_count = used_count + 1,
             used_at = COALESCE(used_at, ?),
             used_by_free_user_id = COALESCE(used_by_free_user_id, ?),
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?
           AND is_active = 1
           AND (single_use = 0 OR (used_count = 0 AND used_by_free_user_id IS NULL))`
      )
      .run(now, freeUserId, codeRow.id);

    if (consumed.changes !== 1) {
      throw new GetFreeRewardsError(
        'This FREE STORE activation code is no longer valid or was already used.',
        409,
        'ACTIVATION_CODE_RACE'
      );
    }

    const newFreeUser = db
      .prepare('SELECT * FROM free_store_users WHERE id = ?')
      .get(freeUserId) as FreeStoreUserRow;

    const referralResult = processFreeStoreRegistrationReferral(db, {
      newFreeUser,
      rawReferralCode: params.rawReferralCode,
      actorFreeSessionUserId: params.actorFreeSessionUserId,
      ipHash: params.ipHash,
    });

    return { user: newFreeUser, referralResult };
  });

  return tx();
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
      `SELECT id, order_uid, product_id, product_name_snapshot, points_spent, download_url_snapshot, status, created_at
       FROM free_store_points_purchases
       WHERE free_user_id = ?
       ORDER BY id DESC
       LIMIT 100`
    )
    .all(freeUserId) as FreeStorePointsPurchaseRow[];

  const safePurchases = purchases.map((p) => {
    const resolved = resolveProductDownloadUrl(p.download_url_snapshot);
    return {
      ...p,
      resolved_download_url: resolved.resolvedUrl,
    };
  });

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
    return {
      id: r.id,
      name: r.name,
      description: r.description,
      points_price: r.points_price,
      is_available: r.is_available,
      is_enabled: r.is_enabled,
      sample_slots: slots,
      created_at: r.created_at,
      updated_at: r.updated_at,
      ...(includeDisabled ? { download_url: r.download_url } : {}),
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
  is_available: number;
  is_enabled: number;
}) {
  const db = getRewardsDb();
  const safeDownload = validateDownloadLinkOrRef(input.download_url);
  if (!safeDownload) {
    throw new GetFreeRewardsError(
      'Download URL must be a valid http:// or https:// URL or Telegram delivery reference.',
      400,
      'INVALID_DOWNLOAD_URL'
    );
  }
  const info = db
    .prepare(
      `INSERT INTO get_free_points_products
       (name, description, points_price, download_url, is_available, is_enabled)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.name.trim(),
      input.description.trim(),
      input.points_price,
      safeDownload,
      input.is_available ? 1 : 0,
      input.is_enabled ? 1 : 0
    );

  return getPointsProductById(Number(info.lastInsertRowid))!;
}

export function updatePointsProduct(
  id: number,
  input: {
    name: string;
    description: string;
    points_price: number;
    download_url: string;
    is_available: number;
    is_enabled: number;
  }
) {
  const db = getRewardsDb();
  const existing = getPointsProductById(id);
  if (!existing) {
    throw new GetFreeRewardsError('Points product not found.', 404, 'PRODUCT_NOT_FOUND');
  }
  const safeDownload = validateDownloadLinkOrRef(input.download_url);
  if (!safeDownload) {
    throw new GetFreeRewardsError(
      'Download URL must be a valid http:// or https:// URL or Telegram delivery reference.',
      400,
      'INVALID_DOWNLOAD_URL'
    );
  }
  db.prepare(
    `UPDATE get_free_points_products
     SET name = ?,
         description = ?,
         points_price = ?,
         download_url = ?,
         is_available = ?,
         is_enabled = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`
  ).run(
    input.name.trim(),
    input.description.trim(),
    input.points_price,
    safeDownload,
    input.is_available ? 1 : 0,
    input.is_enabled ? 1 : 0,
    id
  );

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
        const resolved = resolveProductDownloadUrl(existingPurchase.download_url_snapshot);
        return {
          alreadyProcessed: true,
          purchase: {
            ...existingPurchase,
            resolved_download_url: resolved.resolvedUrl,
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

    const resolved = resolveProductDownloadUrl(purchase.download_url_snapshot);
    return {
      alreadyProcessed: false,
      purchase: {
        ...purchase,
        resolved_download_url: resolved.resolvedUrl,
      },
      pointsBalance: updatedUser.points_balance,
    };
  });

  return tx();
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
