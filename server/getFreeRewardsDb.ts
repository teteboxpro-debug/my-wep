import crypto from 'crypto';
import type Database from 'better-sqlite3';
import { getDb } from './db.ts';
import { resolveProductDownloadUrl } from './deliveryDb.ts';
import {
  decryptSecret,
  encryptSecret,
  maskSecretHint,
  timingSafeEqualStr,
  validateDownloadLinkOrRef,
  validateSafeUrl,
} from './security.ts';

export const REWARD_POINTS_PER_REFERRAL = 2;
export const REWARD_POINTS_PER_VIDEO_AD = 2;
export const MAX_ADS_PER_12H = 10;
export const MAX_AD_POINTS_PER_12H = 20;
export const AD_WINDOW_MS = 12 * 60 * 60 * 1000; // Rolling 12 hours

export interface GetFreeUserProfileRow {
  id: number;
  user_id: number;
  user_code: string;
  referral_code: string;
  points_balance: number;
  total_referral_count: number;
  total_referral_points: number;
  total_ads_watched: number;
  total_ad_points: number;
  registration_ip_hash: string | null;
  registration_ua_hash: string | null;
  created_at: string;
  updated_at: string;
}

export interface GetFreeReferralRow {
  id: number;
  referrer_user_id: number;
  referrer_user_code: string;
  referred_user_id: number;
  referred_user_code: string;
  points_awarded: number;
  status: 'CREDITED' | 'BLOCKED_ABUSE' | 'PENDING';
  rejection_reason: string | null;
  created_at: string;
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

export interface GetFreeAdCompletionRow {
  id: number;
  user_id: number;
  user_code: string;
  slot_number: number;
  provider_name: string;
  external_tx_id: string;
  points_awarded: number;
  status: 'CREDITED' | 'REJECTED_LIMIT' | 'REJECTED_DUPLICATE';
  completed_at: string;
  completed_at_ms: number;
}

export interface GetFreePointsTxRow {
  id: number;
  tx_uid: string;
  user_id: number;
  user_code: string;
  tx_type: 'AD_REWARD' | 'REFERRAL_REWARD' | 'POINTS_PURCHASE' | 'ADMIN_ADJUSTMENT';
  points_delta: number;
  balance_after: number;
  status: 'COMPLETED' | 'FAILED' | 'REJECTED';
  reference_uid: string | null;
  admin_id: number | null;
  admin_username: string | null;
  reason: string | null;
  created_at: string;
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

export interface GetFreePointsPurchaseRow {
  id: number;
  order_uid: string;
  user_id: number;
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
    CREATE TABLE IF NOT EXISTS get_free_user_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      user_code TEXT NOT NULL,
      referral_code TEXT NOT NULL UNIQUE,
      points_balance INTEGER NOT NULL DEFAULT 0 CHECK(points_balance >= 0),
      total_referral_count INTEGER NOT NULL DEFAULT 0,
      total_referral_points INTEGER NOT NULL DEFAULT 0,
      total_ads_watched INTEGER NOT NULL DEFAULT 0,
      total_ad_points INTEGER NOT NULL DEFAULT 0,
      registration_ip_hash TEXT,
      registration_ua_hash TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_gf_profiles_user_code ON get_free_user_profiles(user_code);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_gf_profiles_ref_lower ON get_free_user_profiles(LOWER(referral_code));

    CREATE TABLE IF NOT EXISTS get_free_referrals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      referrer_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      referrer_user_code TEXT NOT NULL,
      referred_user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      referred_user_code TEXT NOT NULL,
      points_awarded INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'CREDITED' CHECK(status IN ('CREDITED', 'BLOCKED_ABUSE', 'PENDING')),
      rejection_reason TEXT,
      client_ip_hash TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_gf_referrals_referrer ON get_free_referrals(referrer_user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_gf_referrals_ip ON get_free_referrals(client_ip_hash, created_at DESC);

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

    CREATE TABLE IF NOT EXISTS get_free_ad_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_token TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      slot_number INTEGER NOT NULL,
      provider_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING', 'COMPLETED', 'EXPIRED', 'REJECTED')),
      ip_hash TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      expires_at_ms INTEGER NOT NULL,
      completed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_gf_ad_sessions_user ON get_free_ad_sessions(user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS get_free_ad_completions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      user_code TEXT NOT NULL,
      ad_session_id INTEGER REFERENCES get_free_ad_sessions(id) ON DELETE SET NULL,
      slot_number INTEGER NOT NULL,
      provider_name TEXT NOT NULL,
      external_tx_id TEXT NOT NULL UNIQUE,
      points_awarded INTEGER NOT NULL DEFAULT 2,
      status TEXT NOT NULL DEFAULT 'CREDITED' CHECK(status IN ('CREDITED', 'REJECTED_LIMIT', 'REJECTED_DUPLICATE')),
      raw_metadata TEXT,
      completed_at TEXT NOT NULL,
      completed_at_ms INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_gf_ad_completions_window ON get_free_ad_completions(user_id, status, completed_at_ms DESC);

    CREATE TABLE IF NOT EXISTS get_free_points_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tx_uid TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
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
    CREATE INDEX IF NOT EXISTS idx_gf_points_tx_user ON get_free_points_transactions(user_id, id DESC);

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

    CREATE TABLE IF NOT EXISTS get_free_points_purchases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_uid TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      user_code TEXT NOT NULL,
      product_id INTEGER NOT NULL REFERENCES get_free_points_products(id) ON DELETE RESTRICT,
      product_name_snapshot TEXT NOT NULL,
      points_spent INTEGER NOT NULL CHECK(points_spent > 0),
      download_url_snapshot TEXT NOT NULL,
      client_request_id TEXT,
      status TEXT NOT NULL DEFAULT 'COMPLETED' CHECK(status IN ('COMPLETED', 'REFUNDED')),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(user_id, client_request_id)
    );
    CREATE INDEX IF NOT EXISTS idx_gf_points_purchases_user ON get_free_points_purchases(user_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_gf_points_purchases_product ON get_free_points_purchases(product_id, id DESC);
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
  // Strip +tag and dots on common webmail domains to block alice+1@gmail.com spam
  const plusIdx = local.indexOf('+');
  if (plusIdx > 0) local = local.slice(0, plusIdx);
  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    local = local.replace(/\./g, '');
  }
  return `${local}@${domain}`;
}

export function generateUniqueReferralCode(db: Database.Database): string {
  for (let i = 0; i < 40; i++) {
    const candidate = `VIP${randomCode(7)}`;
    const exists = db
      .prepare('SELECT id FROM get_free_user_profiles WHERE LOWER(referral_code) = LOWER(?)')
      .get(candidate);
    if (!exists) return candidate;
  }
  return `VIP${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
}

/**
 * Ensures a 1:1 rewards profile exists for a user in `users`.
 * Preserves their permanent 7-digit `user_code` and permanent `referral_code`.
 */
export function ensureGetFreeUserProfile(
  db: Database.Database,
  userId: number,
  signals?: { ipHash?: string; uaHash?: string }
): GetFreeUserProfileRow {
  ensureGetFreeRewardsTables(db);

  const existing = db
    .prepare('SELECT * FROM get_free_user_profiles WHERE user_id = ?')
    .get(userId) as GetFreeUserProfileRow | undefined;
  if (existing) {
    return existing;
  }

  const user = db
    .prepare('SELECT id, user_code FROM users WHERE id = ?')
    .get(userId) as { id: number; user_code: string } | undefined;
  if (!user) {
    throw new GetFreeRewardsError('User account not found.', 404, 'USER_NOT_FOUND');
  }

  const refCode = generateUniqueReferralCode(db);
  db.prepare(
    `INSERT INTO get_free_user_profiles
     (user_id, user_code, referral_code, points_balance, registration_ip_hash, registration_ua_hash)
     VALUES (?, ?, ?, 0, ?, ?)`
  ).run(user.id, user.user_code, refCode, signals?.ipHash || null, signals?.uaHash || null);

  return db
    .prepare('SELECT * FROM get_free_user_profiles WHERE user_id = ?')
    .get(user.id) as GetFreeUserProfileRow;
}

/**
 * Credits a referral (+2 points) strictly inside a transaction after registration completes.
 * Enforces:
 * - Valid referrer (active/pending, never blocked/rejected)
 * - No self-referrals (same user ID, same contact, same email alias, or matching active session user)
 * - No duplicate rewards (UNIQUE(referred_user_id))
 * - Anti-abuse IP rate check (max 3 credited referrals per IP per 24h; max 2 to same referrer per IP per 24h)
 */
export function processRegistrationReferral(
  db: Database.Database,
  params: {
    newUserId: number;
    newContactType: 'telegram' | 'whatsapp' | 'email';
    newContactValue: string;
    rawReferralCode?: string | null;
    actorSessionUserId?: number | null;
    ipHash?: string;
    uaHash?: string;
  }
): { applied: boolean; status: string; pointsAwarded: number } {
  ensureGetFreeRewardsTables(db);

  const newProfile = ensureGetFreeUserProfile(db, params.newUserId, {
    ipHash: params.ipHash,
    uaHash: params.uaHash,
  });

  const code = (params.rawReferralCode || '').trim();
  if (!code || code.length > 64) {
    return { applied: false, status: 'NONE', pointsAwarded: 0 };
  }

  // Resolve referrer by permanent referral_code OR 7-digit user_code
  let referrerUser = db
    .prepare(
      `SELECT u.id, u.user_code, u.contact_type, u.contact_value, u.status, u.account_stage
       FROM get_free_user_profiles p
       JOIN users u ON u.id = p.user_id
       WHERE LOWER(p.referral_code) = LOWER(?)`
    )
    .get(code) as
    | {
        id: number;
        user_code: string;
        contact_type: string;
        contact_value: string;
        status: string;
        account_stage: string;
      }
    | undefined;

  if (!referrerUser && /^\d{7}$/.test(code)) {
    referrerUser = db
      .prepare(
        `SELECT id, user_code, contact_type, contact_value, status, account_stage
         FROM users WHERE user_code = ?`
      )
      .get(code) as typeof referrerUser;
  }

  if (!referrerUser) {
    return { applied: false, status: 'INVALID_CODE', pointsAwarded: 0 };
  }

  if (referrerUser.status === 'blocked' || referrerUser.account_stage === 'rejected') {
    return { applied: false, status: 'REFERRER_UNAVAILABLE', pointsAwarded: 0 };
  }

  // Prevent duplicate referral credit for this referred user
  const alreadyReferred = db
    .prepare('SELECT id FROM get_free_referrals WHERE referred_user_id = ?')
    .get(params.newUserId);
  if (alreadyReferred) {
    return { applied: false, status: 'DUPLICATE_REFERRED', pointsAwarded: 0 };
  }

  const referrerProfile = ensureGetFreeUserProfile(db, referrerUser.id);

  // Self-referral checks
  let rejectionReason: string | null = null;
  if (referrerUser.id === params.newUserId) {
    rejectionReason = 'Self-referral blocked (same account).';
  } else if (
    params.actorSessionUserId &&
    params.actorSessionUserId === referrerUser.id
  ) {
    rejectionReason = 'Self-referral blocked (same active session).';
  } else if (
    referrerUser.contact_value.toLowerCase() === params.newContactValue.toLowerCase()
  ) {
    rejectionReason = 'Self-referral blocked (matching contact).';
  } else if (
    params.newContactType === 'email' &&
    referrerUser.contact_type === 'email' &&
    normalizeEmailForAbuseCheck(referrerUser.contact_value) ===
      normalizeEmailForAbuseCheck(params.newContactValue)
  ) {
    rejectionReason = 'Self-referral blocked (matching normalized email address).';
  }

  // Server-side IP burst check to reduce fake account farming
  if (!rejectionReason && params.ipHash) {
    const windowIso = new Date(Date.now() - 24 * 60 * 60 * 1000)
      .toISOString()
      .replace('T', ' ')
      .slice(0, 19);

    const samePairCount = (
      db
        .prepare(
          `SELECT COUNT(*) as cnt FROM get_free_referrals
           WHERE referrer_user_id = ? AND client_ip_hash = ? AND status = 'CREDITED'
             AND created_at >= ?`
        )
        .get(referrerUser.id, params.ipHash, windowIso) as { cnt: number }
    ).cnt;

    const globalIpCount = (
      db
        .prepare(
          `SELECT COUNT(*) as cnt FROM get_free_referrals
           WHERE client_ip_hash = ? AND status = 'CREDITED'
             AND created_at >= ?`
        )
        .get(params.ipHash, windowIso) as { cnt: number }
    ).cnt;

    if (samePairCount >= 2 || globalIpCount >= 3) {
      rejectionReason = 'Referral blocked due to suspicious repeated registrations from the same network.';
    }
  }

  if (rejectionReason) {
    db.prepare(
      `INSERT INTO get_free_referrals
       (referrer_user_id, referrer_user_code, referred_user_id, referred_user_code, points_awarded, status, rejection_reason, client_ip_hash)
       VALUES (?, ?, ?, ?, 0, 'BLOCKED_ABUSE', ?, ?)`
    ).run(
      referrerProfile.user_id,
      referrerProfile.user_code,
      newProfile.user_id,
      newProfile.user_code,
      rejectionReason,
      params.ipHash || null
    );
    return { applied: false, status: 'BLOCKED_ABUSE', pointsAwarded: 0 };
  }

  // Award exact +2 points atomically
  db.prepare(
    `INSERT INTO get_free_referrals
     (referrer_user_id, referrer_user_code, referred_user_id, referred_user_code, points_awarded, status, client_ip_hash)
     VALUES (?, ?, ?, ?, ?, 'CREDITED', ?)`
  ).run(
    referrerProfile.user_id,
    referrerProfile.user_code,
    newProfile.user_id,
    newProfile.user_code,
    REWARD_POINTS_PER_REFERRAL,
    params.ipHash || null
  );

  db.prepare(
    `UPDATE get_free_user_profiles
     SET points_balance = points_balance + ?,
         total_referral_count = total_referral_count + 1,
         total_referral_points = total_referral_points + ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE user_id = ?`
  ).run(REWARD_POINTS_PER_REFERRAL, REWARD_POINTS_PER_REFERRAL, referrerProfile.user_id);

  const updatedReferrer = db
    .prepare('SELECT points_balance FROM get_free_user_profiles WHERE user_id = ?')
    .get(referrerProfile.user_id) as { points_balance: number };

  db.prepare(
    `INSERT INTO get_free_points_transactions
     (tx_uid, user_id, user_code, tx_type, points_delta, balance_after, status, reference_uid, reason)
     VALUES (?, ?, ?, 'REFERRAL_REWARD', ?, ?, 'COMPLETED', ?, ?)`
  ).run(
    generateTxUid('GF-REF'),
    referrerProfile.user_id,
    referrerProfile.user_code,
    REWARD_POINTS_PER_REFERRAL,
    updatedReferrer.points_balance,
    newProfile.user_code,
    `Verified referral registration: User ID ${newProfile.user_code}`
  );

  return {
    applied: true,
    status: 'CREDITED',
    pointsAwarded: REWARD_POINTS_PER_REFERRAL,
  };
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
    .prepare('SELECT provider_api_key_enc, provider_api_key_hint, postback_secret_enc, postback_secret_hint FROM get_free_ad_settings WHERE id = 1')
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

  // Enforce: cannot activate as working video reward system unless video-only format + secret + player URL are configured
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

export function getRolling12hAdWindowState(db: Database.Database, userId: number, nowMs = Date.now()) {
  const cutoffMs = nowMs - AD_WINDOW_MS;
  const rows = db
    .prepare(
      `SELECT id, slot_number, completed_at, completed_at_ms
       FROM get_free_ad_completions
       WHERE user_id = ? AND status = 'CREDITED' AND completed_at_ms > ?
       ORDER BY completed_at_ms ASC`
    )
    .all(userId, cutoffMs) as {
    id: number;
    slot_number: number;
    completed_at: string;
    completed_at_ms: number;
  }[];

  const completedInWindow = rows.length;
  const remainingAds = Math.max(0, MAX_ADS_PER_12H - completedInWindow);
  const pointsEarnedInWindow = Math.min(MAX_AD_POINTS_PER_12H, completedInWindow * REWARD_POINTS_PER_VIDEO_AD);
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
  userId: number;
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
  const profile = ensureGetFreeUserProfile(db, params.userId);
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
      message:
        'Video advertising is not configured yet. Please check back later.',
    };
  }

  // Country availability check when admin configures an allowlist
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
  const windowState = getRolling12hAdWindowState(db, params.userId, nowMs);
  if (windowState.remainingAds <= 0) {
    return {
      available: false,
      configured: true,
      reason: 'LIMIT_REACHED',
      message: 'You have reached the 10-ad (20 points) limit for the current 12-hour window.',
      nextAvailableAt: windowState.nextAvailableAt,
    };
  }

  // Pick next active slot (slotNumber = completedInWindow + 1 if active, else first active slot)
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

  const sessionToken = `gfad_${crypto.randomBytes(18).toString('hex')}`;
  const expiresAtMs = nowMs + 15 * 60 * 1000;

  db.prepare(
    `INSERT INTO get_free_ad_sessions
     (session_token, user_id, slot_number, provider_name, status, ip_hash, expires_at_ms)
     VALUES (?, ?, ?, ?, 'PENDING', ?, ?)`
  ).run(
    sessionToken,
    params.userId,
    chosenSlot.slot_number,
    settings.provider_name,
    params.ipHash || null,
    expiresAtMs
  );

  // Build safe https:// video player launch URL (no secrets ever injected!)
  let launchUrl = rawTemplate
    .replace(/\{userId\}/gi, encodeURIComponent(profile.user_code))
    .replace(/\{sessionToken\}/gi, encodeURIComponent(sessionToken))
    .replace(/\{publisherId\}/gi, encodeURIComponent(settings.provider_publisher_id || ''))
    .replace(/\{placementId\}/gi, encodeURIComponent(chosenSlot.provider_ad_unit_id || settings.provider_placement_id || ''));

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

/**
 * Trusted server-to-server postback verification for VIDEO ADS ONLY.
 * Validates:
 *  - Advertising provider enabled + video_only_confirmed + decrypted postback secret
 *  - Cryptographic hash/HMAC/secret verification in constant time
 *  - Video-only format check (rejects surveys, app installs, CPA tasks)
 *  - Idempotent external_tx_id check (prevents duplicate rewards)
 *  - Rolling 12-hour 10-ad limit enforcement inside atomic DB transaction
 */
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

  // Reject any non-video task/offerwall formats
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

  // Cryptographic verification (constant-time)
  let verified = false;
  if (params.providedSecret && timingSafeEqualStr(params.providedSecret.trim(), secret)) {
    verified = true;
  } else if (params.providedHash && /^[a-f0-9]{64}$/i.test(params.providedHash.trim())) {
    const h = params.providedHash.trim().toLowerCase();
    const candidates = [
      // Lootably-style sha256(userID + ip + revenue + currencyReward + secret)
      crypto
        .createHash('sha256')
        .update(`${userIdClean}${params.ip || ''}${params.revenue || ''}${params.currencyReward || ''}${secret}`, 'utf8')
        .digest('hex'),
      // Standard sha256(txId + userId + secret)
      crypto
        .createHash('sha256')
        .update(`${txIdClean}${userIdClean}${secret}`, 'utf8')
        .digest('hex'),
      // HMAC-SHA256(txId:userId, secret)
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

  // Locate target user by 7-digit user_code or numeric user id
  const userRow = db
    .prepare(
      `SELECT id, user_code, status, account_stage
       FROM users WHERE user_code = ? OR id = ?`
    )
    .get(userIdClean, /^\d+$/.test(userIdClean) ? Number(userIdClean) : -1) as
    | { id: number; user_code: string; status: string; account_stage: string }
    | undefined;

  if (!userRow || userRow.status === 'blocked' || userRow.account_stage === 'rejected') {
    return {
      ok: false,
      status: 'USER_NOT_ELIGIBLE',
      pointsAwarded: 0,
      error: 'Target user not found or ineligible.',
    };
  }

  const tx = db.transaction(() => {
    // 1. Idempotency check (duplicate postbacks)
    const existingTx = db
      .prepare('SELECT id FROM get_free_ad_completions WHERE external_tx_id = ?')
      .get(txIdClean);
    if (existingTx) {
      return { ok: true, duplicate: true, status: 'DUPLICATE_IGNORED', pointsAwarded: 0 };
    }

    const profile = ensureGetFreeUserProfile(db, userRow.id);
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    // 2. Validate optional watch session token
    let sessionId: number | null = null;
    let slotNumber = 1;
    if (params.sessionToken) {
      const sess = db
        .prepare('SELECT * FROM get_free_ad_sessions WHERE session_token = ?')
        .get(params.sessionToken.trim()) as
        | { id: number; user_id: number; slot_number: number; status: string; expires_at_ms: number }
        | undefined;
      if (
        !sess ||
        sess.user_id !== userRow.id ||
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
        `UPDATE get_free_ad_sessions
         SET status = 'COMPLETED', completed_at = ?
         WHERE id = ?`
      ).run(nowIso, sess.id);
    } else {
      const win = getRolling12hAdWindowState(db, userRow.id, nowMs);
      slotNumber = Math.min(10, win.completedInWindow + 1);
    }

    // 3. Enforce rolling 12-hour limit (10 ads / 20 points max)
    const windowState = getRolling12hAdWindowState(db, userRow.id, nowMs);
    if (windowState.remainingAds <= 0) {
      db.prepare(
        `INSERT INTO get_free_ad_completions
         (user_id, user_code, ad_session_id, slot_number, provider_name, external_tx_id, points_awarded, status, raw_metadata, completed_at, completed_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, 0, 'REJECTED_LIMIT', ?, ?, ?)`
      ).run(
        userRow.id,
        userRow.user_code,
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

    // 4. Atomically credit +2 points & record ledger entry
    db.prepare(
      `INSERT INTO get_free_ad_completions
       (user_id, user_code, ad_session_id, slot_number, provider_name, external_tx_id, points_awarded, status, raw_metadata, completed_at, completed_at_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'CREDITED', ?, ?, ?)`
    ).run(
      userRow.id,
      userRow.user_code,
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
      `UPDATE get_free_user_profiles
       SET points_balance = points_balance + ?,
           total_ads_watched = total_ads_watched + 1,
           total_ad_points = total_ad_points + ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE user_id = ?`
    ).run(REWARD_POINTS_PER_VIDEO_AD, REWARD_POINTS_PER_VIDEO_AD, profile.user_id);

    const updated = db
      .prepare('SELECT points_balance FROM get_free_user_profiles WHERE user_id = ?')
      .get(profile.user_id) as { points_balance: number };

    db.prepare(
      `INSERT INTO get_free_points_transactions
       (tx_uid, user_id, user_code, tx_type, points_delta, balance_after, status, reference_uid, reason)
       VALUES (?, ?, ?, 'AD_REWARD', ?, ?, 'COMPLETED', ?, ?)`
    ).run(
      generateTxUid('GF-AD'),
      profile.user_id,
      profile.user_code,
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
// USER REWARDS OVERVIEW & POINTS STORE
// ============================================================

export function getUserRewardsOverview(userId: number) {
  const db = getRewardsDb();
  const profile = ensureGetFreeUserProfile(db, userId);
  const adWindow = getRolling12hAdWindowState(db, userId);
  const adSettings = getAdSettingsForAdmin();
  const activeSlotCount = (
    db.prepare('SELECT COUNT(*) as cnt FROM get_free_ad_slots WHERE is_active = 1').get() as {
      cnt: number;
    }
  ).cnt;

  const referrals = db
    .prepare(
      `SELECT id, referrer_user_code, referred_user_code, points_awarded, status, created_at
       FROM get_free_referrals
       WHERE referrer_user_id = ?
       ORDER BY id DESC
       LIMIT 100`
    )
    .all(userId);

  const transactions = db
    .prepare(
      `SELECT id, tx_uid, tx_type, points_delta, balance_after, status, reference_uid, admin_username, reason, created_at
       FROM get_free_points_transactions
       WHERE user_id = ?
       ORDER BY id DESC
       LIMIT 100`
    )
    .all(userId);

  const purchases = db
    .prepare(
      `SELECT id, order_uid, product_id, product_name_snapshot, points_spent, download_url_snapshot, status, created_at
       FROM get_free_points_purchases
       WHERE user_id = ?
       ORDER BY id DESC
       LIMIT 100`
    )
    .all(userId) as GetFreePointsPurchaseRow[];

  const safePurchases = purchases.map((p) => {
    const resolved = resolveProductDownloadUrl(p.download_url_snapshot);
    return {
      ...p,
      resolved_download_url: resolved.resolvedUrl,
    };
  });

  return {
    profile: {
      user_id: profile.user_id,
      user_code: profile.user_code,
      referral_code: profile.referral_code,
      points_balance: profile.points_balance,
      total_referral_count: profile.total_referral_count,
      total_referral_points: profile.total_referral_points,
      total_ads_watched: profile.total_ads_watched,
      total_ad_points: profile.total_ad_points,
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
      .prepare('SELECT COUNT(*) as cnt FROM get_free_points_purchases WHERE product_id = ?')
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
  userId: number;
  productId: number;
  clientRequestId?: string | null;
}) {
  const db = getRewardsDb();
  const reqId = (params.clientRequestId || '').trim().slice(0, 80) || null;

  const tx = db.transaction(() => {
    const profile = ensureGetFreeUserProfile(db, params.userId);

    // 1. Idempotency protection against repeated clicks / retries
    if (reqId) {
      const existingPurchase = db
        .prepare(
          `SELECT * FROM get_free_points_purchases
           WHERE user_id = ? AND client_request_id = ?`
        )
        .get(params.userId, reqId) as GetFreePointsPurchaseRow | undefined;

      if (existingPurchase) {
        const resolved = resolveProductDownloadUrl(existingPurchase.download_url_snapshot);
        return {
          alreadyProcessed: true,
          purchase: {
            ...existingPurchase,
            resolved_download_url: resolved.resolvedUrl,
          },
          pointsBalance: profile.points_balance,
        };
      }
    }

    // 2. Validate product availability and price strictly from DB
    const product = db
      .prepare('SELECT * FROM get_free_points_products WHERE id = ?')
      .get(params.productId) as GetFreePointsProductRow | undefined;

    if (!product || product.is_enabled !== 1) {
      throw new GetFreeRewardsError('This product is currently disabled or unavailable.', 404, 'PRODUCT_UNAVAILABLE');
    }
    if (product.is_available !== 1) {
      throw new GetFreeRewardsError('This product is temporarily out of stock.', 400, 'PRODUCT_UNAVAILABLE');
    }

    const price = product.points_price;
    if (!Number.isInteger(price) || price <= 0) {
      throw new GetFreeRewardsError('Invalid product points price.', 400, 'INVALID_PRICE');
    }

    // 3. Atomic balance deduction preventing negative balances and concurrent race conditions
    const debit = db
      .prepare(
        `UPDATE get_free_user_profiles
         SET points_balance = points_balance - ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE user_id = ? AND points_balance >= ?`
      )
      .run(price, params.userId, price);

    if (debit.changes === 0) {
      throw new GetFreeRewardsError(
        `Insufficient points balance. You need ${price} points (current balance: ${profile.points_balance} points).`,
        400,
        'INSUFFICIENT_POINTS'
      );
    }

    const updatedProfile = db
      .prepare('SELECT points_balance FROM get_free_user_profiles WHERE user_id = ?')
      .get(params.userId) as { points_balance: number };

    const orderUid = generateTxUid('GF-ORD');
    const info = db
      .prepare(
        `INSERT INTO get_free_points_purchases
         (order_uid, user_id, user_code, product_id, product_name_snapshot, points_spent, download_url_snapshot, client_request_id, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'COMPLETED')`
      )
      .run(
        orderUid,
        params.userId,
        profile.user_code,
        product.id,
        product.name,
        price,
        product.download_url,
        reqId
      );

    db.prepare(
      `INSERT INTO get_free_points_transactions
       (tx_uid, user_id, user_code, tx_type, points_delta, balance_after, status, reference_uid, reason)
       VALUES (?, ?, ?, 'POINTS_PURCHASE', ?, ?, 'COMPLETED', ?, ?)`
    ).run(
      generateTxUid('GF-BUY'),
      params.userId,
      profile.user_code,
      -price,
      updatedProfile.points_balance,
      orderUid,
      `Purchased "${product.name}" with ${price} points`
    );

    const purchase = db
      .prepare('SELECT * FROM get_free_points_purchases WHERE id = ?')
      .get(Number(info.lastInsertRowid)) as GetFreePointsPurchaseRow;

    const resolved = resolveProductDownloadUrl(purchase.download_url_snapshot);
    return {
      alreadyProcessed: false,
      purchase: {
        ...purchase,
        resolved_download_url: resolved.resolvedUrl,
      },
      pointsBalance: updatedProfile.points_balance,
    };
  });

  return tx();
}

// ============================================================
// ADMIN DASHBOARD QUERIES & MANUAL ADJUSTMENTS
// ============================================================

export function getAdminGetFreeRewardsDashboard() {
  const db = getRewardsDb();

  const salesSummary = db
    .prepare(
      `SELECT COUNT(*) as total_orders, COALESCE(SUM(points_spent), 0) as total_points_spent
       FROM get_free_points_purchases
       WHERE status = 'COMPLETED'`
    )
    .get() as { total_orders: number; total_points_spent: number };

  const adSummary = db
    .prepare(
      `SELECT COUNT(*) as total_completed_ads, COALESCE(SUM(points_awarded), 0) as total_ad_points
       FROM get_free_ad_completions
       WHERE status = 'CREDITED'`
    )
    .get() as { total_completed_ads: number; total_ad_points: number };

  const referralSummary = db
    .prepare(
      `SELECT COUNT(*) as total_referrals, COALESCE(SUM(points_awarded), 0) as total_referral_points
       FROM get_free_referrals
       WHERE status = 'CREDITED'`
    )
    .get() as { total_referrals: number; total_referral_points: number };

  const purchases = db
    .prepare(
      `SELECT p.*, u.username, u.contact_value
       FROM get_free_points_purchases p
       LEFT JOIN users u ON u.id = p.user_id
       ORDER BY p.id DESC
       LIMIT 150`
    )
    .all();

  const adCompletions = db
    .prepare(
      `SELECT c.*, u.username
       FROM get_free_ad_completions c
       LEFT JOIN users u ON u.id = c.user_id
       ORDER BY c.id DESC
       LIMIT 150`
    )
    .all();

  const referrals = db
    .prepare(
      `SELECT r.*,
              u1.username as referrer_username,
              u2.username as referred_username
       FROM get_free_referrals r
       LEFT JOIN users u1 ON u1.id = r.referrer_user_id
       LEFT JOIN users u2 ON u2.id = r.referred_user_id
       ORDER BY r.id DESC
       LIMIT 200`
    )
    .all();

  const users = db
    .prepare(
      `SELECT u.id as user_id,
              u.user_code,
              u.username,
              u.contact_type,
              u.contact_value,
              u.status,
              u.account_stage,
              u.created_at,
              COALESCE(p.points_balance, 0) as points_balance,
              COALESCE(p.total_referral_count, 0) as total_referral_count,
              COALESCE(p.total_referral_points, 0) as total_referral_points,
              COALESCE(p.total_ads_watched, 0) as total_ads_watched,
              COALESCE(p.total_ad_points, 0) as total_ad_points,
              p.referral_code
       FROM users u
       LEFT JOIN get_free_user_profiles p ON p.user_id = u.id
       ORDER BY u.id DESC
       LIMIT 200`
    )
    .all();

  const transactions = db
    .prepare(
      `SELECT * FROM get_free_points_transactions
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

export function getAdminUserRewardsDetail(userId: number) {
  const db = getRewardsDb();
  const profile = ensureGetFreeUserProfile(db, userId);
  const user = db
    .prepare(
      'SELECT id, user_code, username, contact_type, contact_value, status, account_stage, created_at FROM users WHERE id = ?'
    )
    .get(userId);
  const referrals = db
    .prepare('SELECT * FROM get_free_referrals WHERE referrer_user_id = ? ORDER BY id DESC LIMIT 100')
    .all(userId);
  const adCompletions = db
    .prepare('SELECT * FROM get_free_ad_completions WHERE user_id = ? ORDER BY id DESC LIMIT 100')
    .all(userId);
  const purchases = db
    .prepare('SELECT * FROM get_free_points_purchases WHERE user_id = ? ORDER BY id DESC LIMIT 100')
    .all(userId);
  const transactions = db
    .prepare('SELECT * FROM get_free_points_transactions WHERE user_id = ? ORDER BY id DESC LIMIT 100')
    .all(userId);

  return {
    user,
    profile,
    referrals,
    adCompletions,
    purchases,
    transactions,
  };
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
    throw new GetFreeRewardsError('Points adjustment must be a non-zero integer.', 400, 'INVALID_DELTA');
  }
  const cleanReason = (params.reason || '').trim();
  if (cleanReason.length < 2 || cleanReason.length > 300) {
    throw new GetFreeRewardsError('Please provide a reason for this points adjustment.', 400, 'REASON_REQUIRED');
  }

  const tx = db.transaction(() => {
    const profile = ensureGetFreeUserProfile(db, params.targetUserId);

    if (params.delta < 0) {
      const absDelta = Math.abs(params.delta);
      const debit = db
        .prepare(
          `UPDATE get_free_user_profiles
           SET points_balance = points_balance - ?,
               updated_at = CURRENT_TIMESTAMP
           WHERE user_id = ? AND points_balance >= ?`
        )
        .run(absDelta, params.targetUserId, absDelta);
      if (debit.changes === 0) {
        throw new GetFreeRewardsError(
          `Cannot deduct ${absDelta} points. Current balance is ${profile.points_balance} points.`,
          400,
          'INSUFFICIENT_POINTS'
        );
      }
    } else {
      db.prepare(
        `UPDATE get_free_user_profiles
         SET points_balance = points_balance + ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE user_id = ?`
      ).run(params.delta, params.targetUserId);
    }

    const updated = db
      .prepare('SELECT points_balance FROM get_free_user_profiles WHERE user_id = ?')
      .get(params.targetUserId) as { points_balance: number };

    db.prepare(
      `INSERT INTO get_free_points_transactions
       (tx_uid, user_id, user_code, tx_type, points_delta, balance_after, status, admin_id, admin_username, reason)
       VALUES (?, ?, ?, 'ADMIN_ADJUSTMENT', ?, ?, 'COMPLETED', ?, ?, ?)`
    ).run(
      generateTxUid('GF-ADM'),
      profile.user_id,
      profile.user_code,
      params.delta,
      updated.points_balance,
      params.adminId,
      params.adminUsername,
      cleanReason
    );

    return {
      user_id: profile.user_id,
      user_code: profile.user_code,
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
