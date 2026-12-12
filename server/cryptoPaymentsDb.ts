import crypto from 'crypto';
import type Database from 'better-sqlite3';
import { getDb } from './db.ts';
import {
  computeWebsiteStarsFromUsdt,
  ensurePackageCodesTables,
  getPackageCodeSettings,
  replenishPackageCodesIfNeededTx,
  type PackageCodeRow,
  type UsdtPackageRow,
} from './packageCodesDb.ts';
import {
  decryptSecret,
  encryptSecret,
  maskSecretHint,
  safeServerFetch,
  SsrfBlockedError,
} from './security.ts';

export type CryptoPaymentMethod = 'USDT_TRC20' | 'GRAM_TON';

export type CryptoOrderStatus =
  | 'PENDING PAYMENT'
  | 'VERIFYING PAYMENT'
  | 'PAYMENT CONFIRMED'
  | 'CODE DELIVERED'
  | 'EXPIRED'
  | 'UNDERPAID'
  | 'OVERPAID'
  | 'MANUAL REVIEW REQUIRED'
  | 'PAYMENT FAILED';

export type CryptoDeliveryStatus =
  | 'NONE'
  | 'RESERVED'
  | 'DELIVERED'
  | 'NEEDS_ADMIN_CODE_RESOLUTION'
  | 'RELEASED';

export const USDT_TRC20_CONTRACT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
export const USDT_TRC20_DECIMALS = 6;
const CRYPTO_ORDER_EXPIRATION_MS = 30 * 60_000;
const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

export class CryptoPaymentError extends Error {
  statusCode: number;
  code: string;
  meta?: Record<string, unknown>;

  constructor(
    message: string,
    statusCode = 400,
    code = 'CRYPTO_PAYMENT_ERROR',
    meta?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'CryptoPaymentError';
    this.statusCode = statusCode;
    this.code = code;
    this.meta = meta;
  }
}

export interface CryptoPaymentSettingsRow {
  id: number;
  usdt_enabled: number;
  trongrid_api_key_enc: string;
  trongrid_api_key_hint: string;
  usdt_wallet_address: string;
  usdt_wallet_hex: string;
  usdt_network: string;
  usdt_contract_address: string;
  usdt_required_confirmations: number;
  usdt_verification_status: string;
  usdt_connection_status: 'NOT_CONNECTED' | 'CONNECTED' | 'ERROR';
  usdt_last_verified_at: string | null;
  usdt_last_error: string;
  gram_enabled: number;
  toncenter_api_key_enc: string;
  toncenter_api_key_hint: string;
  gram_wallet_address: string;
  gram_wallet_raw: string;
  gram_contract_address: string;
  gram_contract_raw: string;
  gram_contract_verified: number;
  gram_verified_decimals: number | null;
  gram_verified_symbol: string;
  gram_verified_name: string;
  gram_network: string;
  gram_verification_status: string;
  gram_connection_status: 'NOT_CONNECTED' | 'CONNECTED' | 'ERROR';
  gram_last_verified_at: string | null;
  gram_last_error: string;
  updated_at: string;
}

export interface CryptoPaymentSettingsPublic {
  usdt_enabled: boolean;
  has_trongrid_api_key: boolean;
  trongrid_api_key_hint: string;
  usdt_wallet_address: string;
  usdt_network: string;
  usdt_contract_address: string;
  usdt_required_confirmations: number;
  usdt_verification_status: string;
  usdt_connection_status: 'NOT_CONNECTED' | 'CONNECTED' | 'ERROR';
  usdt_last_verified_at: string | null;
  usdt_last_error: string;

  gram_enabled: boolean;
  has_toncenter_api_key: boolean;
  toncenter_api_key_hint: string;
  gram_wallet_address: string;
  gram_contract_address: string;
  gram_contract_verified: boolean;
  gram_verified_decimals: number | null;
  gram_verified_symbol: string;
  gram_verified_name: string;
  gram_network: string;
  gram_verification_status: string;
  gram_connection_status: 'NOT_CONNECTED' | 'CONNECTED' | 'ERROR';
  gram_last_verified_at: string | null;
  gram_last_error: string;
  updated_at: string;
}

export interface CryptoPaymentOrderRow {
  id: number;
  order_uid: string;
  user_id: number;
  user_code_snapshot: string;
  username_snapshot: string;
  usdt_package_id: number;
  package_ref_key: string;
  package_name_snapshot: string;
  usd_price_snapshot: number;
  credited_stars_snapshot: number;
  payment_method: CryptoPaymentMethod;
  currency: 'USDT' | 'GRAM';
  network: string;
  token_contract_address: string;
  token_contract_raw: string;
  receiving_wallet_address: string;
  receiving_wallet_canonical: string;
  expected_sender_address: string;
  payment_memo: string;
  expected_amount_display: string;
  expected_amount_raw: string;
  token_decimals: number;
  exchange_rate_usd: number;
  exchange_rate_source: string;
  exchange_rate_fetched_at: string | null;
  quote_expires_at: string | null;
  status: CryptoOrderStatus;
  delivery_status: CryptoDeliveryStatus;
  delivered_code_id: number | null;
  delivered_code_snapshot: string;
  verified_tx_hash: string;
  received_amount_display: string;
  received_amount_raw: string;
  confirmations: number;
  verification_note: string;
  created_at: string;
  expires_at: string;
  verified_at: string | null;
  delivered_at: string | null;
  updated_at: string;
}

const initializedDbs = new WeakSet<Database.Database>();

export function ensureCryptoPaymentsTables(db: Database.Database): void {
  if (initializedDbs.has(db)) return;

  db.exec(`
    CREATE TABLE IF NOT EXISTS crypto_payment_settings (
      id INTEGER PRIMARY KEY CHECK(id = 1),
      usdt_enabled INTEGER NOT NULL DEFAULT 0 CHECK(usdt_enabled IN (0, 1)),
      trongrid_api_key_enc TEXT NOT NULL DEFAULT '',
      trongrid_api_key_hint TEXT NOT NULL DEFAULT '',
      usdt_wallet_address TEXT NOT NULL DEFAULT '',
      usdt_wallet_hex TEXT NOT NULL DEFAULT '',
      usdt_network TEXT NOT NULL DEFAULT 'TRON TRC20',
      usdt_contract_address TEXT NOT NULL DEFAULT 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t',
      usdt_required_confirmations INTEGER NOT NULL DEFAULT 19,
      usdt_verification_status TEXT NOT NULL DEFAULT 'NOT CONFIGURED',
      usdt_connection_status TEXT NOT NULL DEFAULT 'NOT_CONNECTED',
      usdt_last_verified_at TEXT,
      usdt_last_error TEXT NOT NULL DEFAULT '',

      gram_enabled INTEGER NOT NULL DEFAULT 0 CHECK(gram_enabled IN (0, 1)),
      toncenter_api_key_enc TEXT NOT NULL DEFAULT '',
      toncenter_api_key_hint TEXT NOT NULL DEFAULT '',
      gram_wallet_address TEXT NOT NULL DEFAULT '',
      gram_wallet_raw TEXT NOT NULL DEFAULT '',
      gram_contract_address TEXT NOT NULL DEFAULT '',
      gram_contract_raw TEXT NOT NULL DEFAULT '',
      gram_contract_verified INTEGER NOT NULL DEFAULT 0 CHECK(gram_contract_verified IN (0, 1)),
      gram_verified_decimals INTEGER,
      gram_verified_symbol TEXT NOT NULL DEFAULT '',
      gram_verified_name TEXT NOT NULL DEFAULT '',
      gram_network TEXT NOT NULL DEFAULT 'TON',
      gram_verification_status TEXT NOT NULL DEFAULT 'NOT CONFIGURED – VERIFICATION REQUIRED',
      gram_connection_status TEXT NOT NULL DEFAULT 'NOT_CONNECTED',
      gram_last_verified_at TEXT,
      gram_last_error TEXT NOT NULL DEFAULT '',

      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS crypto_payment_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_uid TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL,
      user_code_snapshot TEXT NOT NULL,
      username_snapshot TEXT NOT NULL,
      usdt_package_id INTEGER NOT NULL,
      package_ref_key TEXT NOT NULL,
      package_name_snapshot TEXT NOT NULL,
      usd_price_snapshot REAL NOT NULL,
      credited_stars_snapshot REAL NOT NULL,
      payment_method TEXT NOT NULL CHECK(payment_method IN ('USDT_TRC20', 'GRAM_TON')),
      currency TEXT NOT NULL CHECK(currency IN ('USDT', 'GRAM')),
      network TEXT NOT NULL,
      token_contract_address TEXT NOT NULL,
      token_contract_raw TEXT NOT NULL,
      receiving_wallet_address TEXT NOT NULL,
      receiving_wallet_canonical TEXT NOT NULL,
      expected_sender_address TEXT NOT NULL DEFAULT '',
      payment_memo TEXT NOT NULL UNIQUE,
      expected_amount_display TEXT NOT NULL,
      expected_amount_raw TEXT NOT NULL,
      token_decimals INTEGER NOT NULL,
      exchange_rate_usd REAL NOT NULL,
      exchange_rate_source TEXT NOT NULL DEFAULT '',
      exchange_rate_fetched_at TEXT,
      quote_expires_at TEXT,
      status TEXT NOT NULL DEFAULT 'PENDING PAYMENT'
        CHECK(status IN (
          'PENDING PAYMENT',
          'VERIFYING PAYMENT',
          'PAYMENT CONFIRMED',
          'CODE DELIVERED',
          'EXPIRED',
          'UNDERPAID',
          'OVERPAID',
          'MANUAL REVIEW REQUIRED',
          'PAYMENT FAILED'
        )),
      delivery_status TEXT NOT NULL DEFAULT 'NONE'
        CHECK(delivery_status IN ('NONE', 'RESERVED', 'DELIVERED', 'NEEDS_ADMIN_CODE_RESOLUTION', 'RELEASED')),
      delivered_code_id INTEGER,
      delivered_code_snapshot TEXT NOT NULL DEFAULT '',
      verified_tx_hash TEXT NOT NULL DEFAULT '',
      received_amount_display TEXT NOT NULL DEFAULT '',
      received_amount_raw TEXT NOT NULL DEFAULT '',
      confirmations INTEGER NOT NULL DEFAULT 0,
      verification_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      expires_at TEXT NOT NULL,
      verified_at TEXT,
      delivered_at TEXT,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_crypto_orders_user
      ON crypto_payment_orders(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_crypto_orders_status
      ON crypto_payment_orders(status, created_at DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_crypto_orders_unique_tx_hash
      ON crypto_payment_orders(verified_tx_hash)
      WHERE verified_tx_hash != '';

    CREATE TABLE IF NOT EXISTS crypto_verified_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      network TEXT NOT NULL,
      tx_hash TEXT NOT NULL,
      order_id INTEGER REFERENCES crypto_payment_orders(id) ON DELETE SET NULL,
      order_uid TEXT NOT NULL DEFAULT '',
      token_contract_raw TEXT NOT NULL DEFAULT '',
      from_address TEXT NOT NULL DEFAULT '',
      to_address TEXT NOT NULL DEFAULT '',
      amount_raw TEXT NOT NULL DEFAULT '0',
      status TEXT NOT NULL DEFAULT 'VERIFIED',
      raw_summary_json TEXT NOT NULL DEFAULT '{}',
      verified_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(network, tx_hash)
    );

    CREATE TABLE IF NOT EXISTS crypto_manual_resolutions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES crypto_payment_orders(id) ON DELETE CASCADE,
      order_uid TEXT NOT NULL,
      admin_id INTEGER,
      admin_username TEXT NOT NULL,
      action TEXT NOT NULL,
      tx_hash TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  db.prepare(`INSERT OR IGNORE INTO crypto_payment_settings (id) VALUES (1)`).run();

  initializedDbs.add(db);
}

function getCryptoDb(explicitDb?: Database.Database): Database.Database {
  const db = explicitDb || getDb();
  ensurePackageCodesTables(db);
  ensureCryptoPaymentsTables(db);
  return db;
}

// ============================================================
// CRYPTOGRAPHIC ADDRESS & AMOUNT HELPERS
// ============================================================

function decodeBase58(input: string): Buffer | null {
  if (!input || typeof input !== 'string') return null;
  const bytes = [0];
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    const val = BASE58_ALPHABET.indexOf(c);
    if (val === -1) return null;
    let carry = val;
    for (let j = 0; j < bytes.length; j++) {
      carry += bytes[j] * 58;
      bytes[j] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  for (let i = 0; i < input.length && input[i] === '1'; i++) {
    bytes.push(0);
  }
  return Buffer.from(bytes.reverse());
}

export function tronAddressToHex(address: string): string | null {
  const trimmed = (address || '').trim();
  if (/^41[0-9a-fA-F]{40}$/.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(trimmed)) {
    return null;
  }
  const decoded = decodeBase58(trimmed);
  if (!decoded || decoded.length !== 25) return null;
  const payload = decoded.subarray(0, 21);
  const checksum = decoded.subarray(21, 25);
  const hash1 = crypto.createHash('sha256').update(payload).digest();
  const hash2 = crypto.createHash('sha256').update(hash1).digest();
  if (!checksum.equals(hash2.subarray(0, 4))) return null;
  if (payload[0] !== 0x41) return null;
  return payload.toString('hex').toLowerCase();
}

export function isValidTronAddress(address: string): boolean {
  return tronAddressToHex(address) !== null;
}

function crc16Ccitt(data: Buffer): number {
  let crc = 0;
  for (let i = 0; i < data.length; i++) {
    crc ^= data[i] << 8;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc;
}

export function tonAddressToRaw(address: string): string | null {
  const trimmed = (address || '').trim();
  const rawMatch = /^(-?\d+):([0-9a-fA-F]{64})$/.exec(trimmed);
  if (rawMatch) {
    return `${Number(rawMatch[1])}:${rawMatch[2].toLowerCase()}`;
  }
  if (trimmed.length !== 48) return null;
  const stdB64 = trimmed.replace(/-/g, '+').replace(/_/g, '/');
  if (!/^[A-Za-z0-9+/]{48}$/.test(stdB64)) return null;
  const buf = Buffer.from(stdB64, 'base64');
  if (buf.length !== 36) return null;

  const expectedCrc = crc16Ccitt(buf.subarray(0, 34));
  const actualCrc = (buf[34] << 8) | buf[35];
  if (expectedCrc !== actualCrc) return null;

  const tag = buf[0];
  // Valid TON user-friendly tags (bounceable 0x11, non-bounceable 0x51, testnet flag +0x80)
  const cleanTag = tag & 0x7f;
  if (cleanTag !== 0x11 && cleanTag !== 0x51) return null;

  const wc = buf[1] === 0xff ? -1 : buf[1];
  const hashHex = buf.subarray(2, 34).toString('hex').toLowerCase();
  return `${wc}:${hashHex}`;
}

export function isValidTonAddress(address: string): boolean {
  return tonAddressToRaw(address) !== null;
}

export function normalizeCryptoTxHash(txHash: string | null | undefined): string {
  return String(txHash || '').trim().toLowerCase();
}

export function normalizeCryptoNetwork(
  network: string | null | undefined,
  paymentMethod?: CryptoPaymentMethod
): string {
  const clean = String(network || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');
  if (clean) return clean;
  return paymentMethod === 'GRAM_TON' ? 'TON' : 'TRON TRC20';
}

function hasBotPackageOrdersTable(db: Database.Database): boolean {
  const row = db
    .prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'bot_package_orders' LIMIT 1`)
    .get() as { 1: number } | undefined;
  return Boolean(row);
}

export function collectClaimedTxHashesForMethod(
  db: Database.Database,
  params: {
    paymentMethod: CryptoPaymentMethod;
    network: string;
    excludeOrderUid?: string;
  }
): Set<string> {
  const normNetwork = normalizeCryptoNetwork(params.network, params.paymentMethod);
  const excludeUid = String(params.excludeOrderUid || '').trim();
  const usedTxHashes = new Set<string>();

  const verifiedRows = db
    .prepare('SELECT tx_hash FROM crypto_verified_transactions WHERE UPPER(TRIM(network)) = ?')
    .all(normNetwork) as { tx_hash: string }[];
  for (const r of verifiedRows) {
    const norm = normalizeCryptoTxHash(r.tx_hash);
    if (norm) usedTxHashes.add(norm);
  }

  const webOrderRows = db
    .prepare(
      `SELECT verified_tx_hash as tx_hash
       FROM crypto_payment_orders
       WHERE payment_method = ?
         AND UPPER(TRIM(network)) = ?
         AND verified_tx_hash != ''
         AND order_uid != ?`
    )
    .all(params.paymentMethod, normNetwork, excludeUid) as { tx_hash: string }[];
  for (const r of webOrderRows) {
    const norm = normalizeCryptoTxHash(r.tx_hash);
    if (norm) usedTxHashes.add(norm);
  }

  if (hasBotPackageOrdersTable(db)) {
    const botOrderRows = db
      .prepare(
        `SELECT verified_tx_hash as tx_hash
         FROM bot_package_orders
         WHERE payment_method = ?
           AND verified_tx_hash != ''
           AND order_uid != ?`
      )
      .all(params.paymentMethod, excludeUid) as { tx_hash: string }[];
    for (const r of botOrderRows) {
      const norm = normalizeCryptoTxHash(r.tx_hash);
      if (norm) usedTxHashes.add(norm);
    }
  }

  return usedTxHashes;
}

export function assertTxHashUnclaimedCrossChannelTx(
  db: Database.Database,
  params: {
    txHash: string;
    paymentMethod: CryptoPaymentMethod;
    network: string;
    currentOrderUid: string;
  }
): void {
  const cleanTx = normalizeCryptoTxHash(params.txHash);
  if (!cleanTx) return;

  const normNetwork = normalizeCryptoNetwork(params.network, params.paymentMethod);
  const currentUid = String(params.currentOrderUid || '').trim();

  const dupVerified = db
    .prepare(
      `SELECT order_uid FROM crypto_verified_transactions
       WHERE UPPER(TRIM(network)) = ? AND LOWER(TRIM(tx_hash)) = ?
       LIMIT 1`
    )
    .get(normNetwork, cleanTx) as { order_uid: string } | undefined;
  if (dupVerified && dupVerified.order_uid !== currentUid) {
    throw new CryptoPaymentError(
      `Transaction ${cleanTx} was already recorded for order ${dupVerified.order_uid}.`,
      409,
      'TX_ALREADY_USED'
    );
  }

  const dupWebOrder = db
    .prepare(
      `SELECT order_uid FROM crypto_payment_orders
       WHERE payment_method = ?
         AND UPPER(TRIM(network)) = ?
         AND LOWER(TRIM(verified_tx_hash)) = ?
         AND order_uid != ?
       LIMIT 1`
    )
    .get(params.paymentMethod, normNetwork, cleanTx, currentUid) as { order_uid: string } | undefined;
  if (dupWebOrder) {
    throw new CryptoPaymentError(
      `Transaction ${cleanTx} is already claimed by website order ${dupWebOrder.order_uid}.`,
      409,
      'TX_ALREADY_USED'
    );
  }

  if (hasBotPackageOrdersTable(db)) {
    const dupBotOrder = db
      .prepare(
        `SELECT order_uid FROM bot_package_orders
         WHERE payment_method = ?
           AND LOWER(TRIM(verified_tx_hash)) = ?
           AND order_uid != ?
         LIMIT 1`
      )
      .get(params.paymentMethod, cleanTx, currentUid) as { order_uid: string } | undefined;
    if (dupBotOrder) {
      throw new CryptoPaymentError(
        `Transaction ${cleanTx} is already claimed by bot order ${dupBotOrder.order_uid}.`,
        409,
        'TX_ALREADY_USED'
      );
    }
  }
}

export function formatRawTokenUnits(rawStr: string, decimals: number): string {
  const safeDec = Math.max(0, Math.min(18, decimals));
  let val = 0n;
  try {
    val = BigInt(String(rawStr || '0').replace(/[^\d]/g, '') || '0');
  } catch {
    val = 0n;
  }
  if (safeDec === 0) return val.toString();
  const divisor = 10n ** BigInt(safeDec);
  const whole = val / divisor;
  const frac = (val % divisor).toString().padStart(safeDec, '0').replace(/0+$/, '');
  return frac ? `${whole.toString()}.${frac}` : whole.toString();
}

export function usdAmountToRawTokenUnits(
  usdAmount: number,
  rateUsd: number,
  decimals: number
): { expectedRaw: string; expectedDisplay: string } {
  if (!Number.isFinite(usdAmount) || usdAmount <= 0) {
    throw new CryptoPaymentError('USD amount must be positive.', 400, 'INVALID_AMOUNT');
  }
  if (!Number.isFinite(rateUsd) || rateUsd <= 0) {
    throw new CryptoPaymentError('Exchange rate must be positive.', 400, 'INVALID_RATE');
  }
  const safeDec = Math.max(0, Math.min(18, decimals));
  const tokenFloat = usdAmount / rateUsd;
  const displayPrecision = safeDec <= 6 ? safeDec : Math.min(6, safeDec);
  const roundedStr = tokenFloat.toFixed(displayPrecision);
  const [wholePart = '0', fracPart = ''] = roundedStr.split('.');
  const paddedFrac = fracPart.padEnd(safeDec, '0').slice(0, safeDec);
  const rawBigInt = BigInt(wholePart) * 10n ** BigInt(safeDec) + BigInt(paddedFrac || '0');
  if (rawBigInt <= 0n) {
    throw new CryptoPaymentError('Calculated token amount is too small.', 400, 'AMOUNT_TOO_SMALL');
  }
  const cleanDisplay = formatRawTokenUnits(rawBigInt.toString(), safeDec);
  return {
    expectedRaw: rawBigInt.toString(),
    expectedDisplay: cleanDisplay,
  };
}

function getTronGridBase(): string {
  const override = (process.env.TRONGRID_API_BASE || '').trim();
  if (override && process.env.NODE_ENV !== 'production') {
    return override.replace(/\/+$/, '');
  }
  return 'https://api.trongrid.io';
}

function getTonCenterBase(): string {
  const override = (process.env.TONCENTER_API_BASE || '').trim();
  if (override && process.env.NODE_ENV !== 'production') {
    return override.replace(/\/+$/, '');
  }
  return 'https://toncenter.com';
}

function getAllowLoopbackOverride(): boolean {
  return process.env.NODE_ENV !== 'production' && process.env.ALLOW_PRIVATE_APP_CONN === 'true';
}

function mapSettingsToPublic(row: CryptoPaymentSettingsRow): CryptoPaymentSettingsPublic {
  const hasTrongrid = Boolean(decryptSecret(row.trongrid_api_key_enc));
  const hasToncenter = Boolean(decryptSecret(row.toncenter_api_key_enc));
  return {
    usdt_enabled: row.usdt_enabled === 1,
    has_trongrid_api_key: hasTrongrid,
    trongrid_api_key_hint: row.trongrid_api_key_hint || '',
    usdt_wallet_address: row.usdt_wallet_address || '',
    usdt_network: row.usdt_network || 'TRON TRC20',
    usdt_contract_address: row.usdt_contract_address || USDT_TRC20_CONTRACT,
    usdt_required_confirmations: Number(row.usdt_required_confirmations) || 19,
    usdt_verification_status: row.usdt_verification_status || 'NOT CONFIGURED',
    usdt_connection_status: row.usdt_connection_status || 'NOT_CONNECTED',
    usdt_last_verified_at: row.usdt_last_verified_at || null,
    usdt_last_error: row.usdt_last_error || '',

    gram_enabled: row.gram_enabled === 1,
    has_toncenter_api_key: hasToncenter,
    toncenter_api_key_hint: row.toncenter_api_key_hint || '',
    gram_wallet_address: row.gram_wallet_address || '',
    gram_contract_address: row.gram_contract_address || '',
    gram_contract_verified: row.gram_contract_verified === 1,
    gram_verified_decimals:
      row.gram_verified_decimals !== null && row.gram_verified_decimals !== undefined
        ? Number(row.gram_verified_decimals)
        : null,
    gram_verified_symbol: row.gram_verified_symbol || '',
    gram_verified_name: row.gram_verified_name || '',
    gram_network: row.gram_network || 'TON',
    gram_verification_status:
      row.gram_verification_status || 'NOT CONFIGURED – VERIFICATION REQUIRED',
    gram_connection_status: row.gram_connection_status || 'NOT_CONNECTED',
    gram_last_verified_at: row.gram_last_verified_at || null,
    gram_last_error: row.gram_last_error || '',
    updated_at: row.updated_at,
  };
}

export function getCryptoPaymentSettingsPublic(
  explicitDb?: Database.Database
): CryptoPaymentSettingsPublic {
  const db = getCryptoDb(explicitDb);
  const row = db
    .prepare('SELECT * FROM crypto_payment_settings WHERE id = 1')
    .get() as CryptoPaymentSettingsRow;
  return mapSettingsToPublic(row);
}

export function getCryptoPaymentSettingsInternal(explicitDb?: Database.Database) {
  const db = getCryptoDb(explicitDb);
  const row = db
    .prepare('SELECT * FROM crypto_payment_settings WHERE id = 1')
    .get() as CryptoPaymentSettingsRow;
  const trongridApiKey = decryptSecret(row.trongrid_api_key_enc) || '';
  const toncenterApiKey = decryptSecret(row.toncenter_api_key_enc) || '';
  return {
    row,
    trongridApiKey,
    toncenterApiKey,
    usdtReady: Boolean(
      row.usdt_enabled === 1 &&
        trongridApiKey &&
        row.usdt_wallet_address &&
        isValidTronAddress(row.usdt_wallet_address)
    ),
    gramReady: Boolean(
      row.gram_enabled === 1 &&
        toncenterApiKey &&
        row.gram_wallet_address &&
        row.gram_contract_address &&
        row.gram_contract_verified === 1 &&
        row.gram_verified_decimals !== null &&
        isValidTonAddress(row.gram_wallet_address)
    ),
  };
}

// ============================================================
// ADMIN SETTINGS MANAGEMENT & API VERIFICATION
// ============================================================

export function updateUsdtCryptoSettings(
  input: {
    usdt_enabled?: boolean;
    trongrid_api_key?: string;
    clear_trongrid_api_key?: boolean;
    usdt_wallet_address?: string;
    usdt_required_confirmations?: number;
  },
  explicitDb?: Database.Database
): CryptoPaymentSettingsPublic {
  const db = getCryptoDb(explicitDb);
  const current = db
    .prepare('SELECT * FROM crypto_payment_settings WHERE id = 1')
    .get() as CryptoPaymentSettingsRow;

  let nextKeyEnc = current.trongrid_api_key_enc;
  let nextKeyHint = current.trongrid_api_key_hint;
  if (input.clear_trongrid_api_key) {
    nextKeyEnc = '';
    nextKeyHint = '';
  } else if (typeof input.trongrid_api_key === 'string' && input.trongrid_api_key.trim()) {
    const cleanKey = input.trongrid_api_key.trim();
    if (cleanKey.length < 8 || cleanKey.length > 256) {
      throw new CryptoPaymentError('TronGrid API Key length is invalid.', 400, 'INVALID_API_KEY');
    }
    nextKeyEnc = encryptSecret(cleanKey);
    nextKeyHint = maskSecretHint(cleanKey);
  }

  let nextWallet = current.usdt_wallet_address;
  let nextWalletHex = current.usdt_wallet_hex;
  if (input.usdt_wallet_address !== undefined) {
    const cleanWallet = String(input.usdt_wallet_address).trim();
    if (!cleanWallet) {
      nextWallet = '';
      nextWalletHex = '';
    } else {
      const hex = tronAddressToHex(cleanWallet);
      if (!hex) {
        throw new CryptoPaymentError(
          'Invalid TRON wallet address. Must be a valid base58check T... address.',
          400,
          'INVALID_TRON_WALLET'
        );
      }
      nextWallet = cleanWallet;
      nextWalletHex = hex;
    }
  }

  let nextConfirmations = current.usdt_required_confirmations || 19;
  if (input.usdt_required_confirmations !== undefined) {
    const conf = Number(input.usdt_required_confirmations);
    if (!Number.isInteger(conf) || conf < 1 || conf > 100) {
      throw new CryptoPaymentError(
        'Required TRON confirmations must be an integer between 1 and 100.',
        400,
        'INVALID_CONFIRMATIONS'
      );
    }
    nextConfirmations = conf;
  }

  const nextEnabled =
    input.usdt_enabled !== undefined ? (input.usdt_enabled ? 1 : 0) : current.usdt_enabled;
  const hasKey = Boolean(decryptSecret(nextKeyEnc));
  if (nextEnabled === 1 && (!hasKey || !nextWallet)) {
    throw new CryptoPaymentError(
      'Cannot enable USDT (TRON TRC20) without a valid TronGrid API Key and receiving TRON wallet address.',
      400,
      'USDT_CONFIG_INCOMPLETE'
    );
  }

  const walletChanged = nextWallet !== current.usdt_wallet_address;
  const nextStatus = !hasKey || !nextWallet ? 'NOT CONFIGURED' : walletChanged ? 'SAVED – TEST CONNECTION' : current.usdt_verification_status;
  const nextConn = !hasKey || !nextWallet ? 'NOT_CONNECTED' : current.usdt_connection_status;

  db.prepare(
    `UPDATE crypto_payment_settings
     SET usdt_enabled = ?,
         trongrid_api_key_enc = ?,
         trongrid_api_key_hint = ?,
         usdt_wallet_address = ?,
         usdt_wallet_hex = ?,
         usdt_required_confirmations = ?,
         usdt_verification_status = ?,
         usdt_connection_status = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = 1`
  ).run(
    nextEnabled,
    nextKeyEnc,
    nextKeyHint,
    nextWallet,
    nextWalletHex,
    nextConfirmations,
    nextStatus,
    nextConn
  );

  return getCryptoPaymentSettingsPublic(db);
}

export async function testTronGridConnection(explicitDb?: Database.Database): Promise<{
  connected: boolean;
  message: string;
  settings: CryptoPaymentSettingsPublic;
}> {
  const db = getCryptoDb(explicitDb);
  const internal = getCryptoPaymentSettingsInternal(db);

  if (!internal.trongridApiKey || !internal.row.usdt_wallet_address) {
    db.prepare(
      `UPDATE crypto_payment_settings
       SET usdt_connection_status = 'NOT_CONNECTED',
           usdt_verification_status = 'NOT CONFIGURED',
           usdt_last_error = 'TronGrid API key and TRON wallet address must be saved first.',
           updated_at = CURRENT_TIMESTAMP
       WHERE id = 1`
    ).run();
    return {
      connected: false,
      message: 'TronGrid API key and TRON wallet address must be saved first.',
      settings: getCryptoPaymentSettingsPublic(db),
    };
  }

  try {
    const baseUrl = getTronGridBase();
    const res = await safeServerFetch(`${baseUrl}/wallet/getnowblock`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'TRON-PRO-API-KEY': internal.trongridApiKey,
      },
      body: JSON.stringify({}),
      allowedHosts: ['api.trongrid.io'],
      allowLoopbackOverride: getAllowLoopbackOverride(),
      timeoutMs: 8000,
    });

    if (!res.ok) {
      const errMsg = `TronGrid returned HTTP ${res.status}. Check your TRON-PRO-API-KEY.`;
      db.prepare(
        `UPDATE crypto_payment_settings
         SET usdt_connection_status = 'ERROR',
             usdt_verification_status = 'API ERROR',
             usdt_last_error = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = 1`
      ).run(errMsg);
      return { connected: false, message: errMsg, settings: getCryptoPaymentSettingsPublic(db) };
    }

    const parsed = JSON.parse(res.bodyText || '{}') as {
      block_header?: { raw_data?: { number?: number } };
    };
    const blockNum = parsed?.block_header?.raw_data?.number;
    const nowIso = new Date().toISOString();

    db.prepare(
      `UPDATE crypto_payment_settings
       SET usdt_connection_status = 'CONNECTED',
           usdt_verification_status = 'VERIFIED READY',
           usdt_last_verified_at = ?,
           usdt_last_error = '',
           updated_at = CURRENT_TIMESTAMP
       WHERE id = 1`
    ).run(nowIso);

    return {
      connected: true,
      message: blockNum
        ? `Connected to TronGrid (latest TRON block #${blockNum}).`
        : 'Connected to TronGrid API.',
      settings: getCryptoPaymentSettingsPublic(db),
    };
  } catch (err) {
    const msg =
      err instanceof SsrfBlockedError
        ? err.message
        : err instanceof Error
        ? err.message
        : 'Failed to reach TronGrid API.';
    db.prepare(
      `UPDATE crypto_payment_settings
       SET usdt_connection_status = 'ERROR',
           usdt_verification_status = 'CONNECTION ERROR',
           usdt_last_error = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = 1`
    ).run(msg.slice(0, 350));
    return { connected: false, message: msg, settings: getCryptoPaymentSettingsPublic(db) };
  }
}

export function updateGramCryptoSettings(
  input: {
    gram_enabled?: boolean;
    toncenter_api_key?: string;
    clear_toncenter_api_key?: boolean;
    gram_wallet_address?: string;
    gram_contract_address?: string;
  },
  explicitDb?: Database.Database
): CryptoPaymentSettingsPublic {
  const db = getCryptoDb(explicitDb);
  const current = db
    .prepare('SELECT * FROM crypto_payment_settings WHERE id = 1')
    .get() as CryptoPaymentSettingsRow;

  let nextKeyEnc = current.toncenter_api_key_enc;
  let nextKeyHint = current.toncenter_api_key_hint;
  if (input.clear_toncenter_api_key) {
    nextKeyEnc = '';
    nextKeyHint = '';
  } else if (typeof input.toncenter_api_key === 'string' && input.toncenter_api_key.trim()) {
    const cleanKey = input.toncenter_api_key.trim();
    if (cleanKey.length < 8 || cleanKey.length > 256) {
      throw new CryptoPaymentError('TON Center API Key length is invalid.', 400, 'INVALID_API_KEY');
    }
    nextKeyEnc = encryptSecret(cleanKey);
    nextKeyHint = maskSecretHint(cleanKey);
  }

  let nextWallet = current.gram_wallet_address;
  let nextWalletRaw = current.gram_wallet_raw;
  if (input.gram_wallet_address !== undefined) {
    const cleanWallet = String(input.gram_wallet_address).trim();
    if (!cleanWallet) {
      nextWallet = '';
      nextWalletRaw = '';
    } else {
      const raw = tonAddressToRaw(cleanWallet);
      if (!raw) {
        throw new CryptoPaymentError(
          'Invalid TON receiving wallet address. Expected valid EQ.../UQ... or workchain:hex format.',
          400,
          'INVALID_TON_WALLET'
        );
      }
      nextWallet = cleanWallet;
      nextWalletRaw = raw;
    }
  }

  let nextContract = current.gram_contract_address;
  let nextContractRaw = current.gram_contract_raw;
  if (input.gram_contract_address !== undefined) {
    const cleanContract = String(input.gram_contract_address).trim();
    if (!cleanContract) {
      nextContract = '';
      nextContractRaw = '';
    } else {
      const raw = tonAddressToRaw(cleanContract);
      if (!raw) {
        throw new CryptoPaymentError(
          'Invalid GRAM Jetton Master contract address. Expected valid TON address format.',
          400,
          'INVALID_GRAM_CONTRACT'
        );
      }
      nextContract = cleanContract;
      nextContractRaw = raw;
    }
  }

  const contractChanged = nextContractRaw !== current.gram_contract_raw;
  let contractVerified = contractChanged || !nextContractRaw ? 0 : current.gram_contract_verified;
  let verifiedDecimals = contractChanged || !nextContractRaw ? null : current.gram_verified_decimals;
  let verifiedSymbol = contractChanged || !nextContractRaw ? '' : current.gram_verified_symbol;
  let verifiedName = contractChanged || !nextContractRaw ? '' : current.gram_verified_name;
  let verificationStatus = contractChanged
    ? 'NOT CONFIGURED – VERIFICATION REQUIRED'
    : current.gram_verification_status;
  let connStatus = contractChanged ? 'NOT_CONNECTED' : current.gram_connection_status;

  const hasKey = Boolean(decryptSecret(nextKeyEnc));
  const nextEnabled =
    input.gram_enabled !== undefined ? (input.gram_enabled ? 1 : 0) : current.gram_enabled;

  if (nextEnabled === 1) {
    if (!hasKey || !nextWallet || !nextContract) {
      throw new CryptoPaymentError(
        'Cannot enable GRAM (TON) without TON Center API Key, receiving wallet address, and Jetton Master contract address.',
        400,
        'GRAM_CONFIG_INCOMPLETE'
      );
    }
    if (contractVerified !== 1) {
      throw new CryptoPaymentError(
        'GRAM Jetton contract must be verified via "TEST API CONNECTION" before enabling GRAM payments.',
        400,
        'GRAM_CONTRACT_UNVERIFIED'
      );
    }
  }

  db.prepare(
    `UPDATE crypto_payment_settings
     SET gram_enabled = ?,
         toncenter_api_key_enc = ?,
         toncenter_api_key_hint = ?,
         gram_wallet_address = ?,
         gram_wallet_raw = ?,
         gram_contract_address = ?,
         gram_contract_raw = ?,
         gram_contract_verified = ?,
         gram_verified_decimals = ?,
         gram_verified_symbol = ?,
         gram_verified_name = ?,
         gram_verification_status = ?,
         gram_connection_status = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = 1`
  ).run(
    nextEnabled,
    nextKeyEnc,
    nextKeyHint,
    nextWallet,
    nextWalletRaw,
    nextContract,
    nextContractRaw,
    contractVerified,
    verifiedDecimals,
    verifiedSymbol,
    verifiedName,
    verificationStatus,
    connStatus
  );

  return getCryptoPaymentSettingsPublic(db);
}

export async function testTonCenterAndVerifyGramContract(
  explicitDb?: Database.Database
): Promise<{
  connected: boolean;
  contractVerified: boolean;
  message: string;
  settings: CryptoPaymentSettingsPublic;
}> {
  const db = getCryptoDb(explicitDb);
  const internal = getCryptoPaymentSettingsInternal(db);

  if (!internal.toncenterApiKey || !internal.row.gram_wallet_address || !internal.row.gram_contract_address) {
    const errMsg =
      'Save your TON Center API Key, GRAM receiving wallet address, and GRAM Jetton Master contract address first.';
    db.prepare(
      `UPDATE crypto_payment_settings
       SET gram_connection_status = 'NOT_CONNECTED',
           gram_verification_status = 'NOT CONFIGURED – VERIFICATION REQUIRED',
           gram_contract_verified = 0,
           gram_last_error = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = 1`
    ).run(errMsg);
    return {
      connected: false,
      contractVerified: false,
      message: errMsg,
      settings: getCryptoPaymentSettingsPublic(db),
    };
  }

  try {
    const baseUrl = getTonCenterBase();
    const contractAddr = internal.row.gram_contract_address;
    // Try TON Center v2 getTokenData first (returns jetton_content with decimals, symbol, name)
    const v2Url = `${baseUrl}/api/v2/getTokenData?address=${encodeURIComponent(contractAddr)}`;
    const res = await safeServerFetch(v2Url, {
      method: 'GET',
      headers: { 'X-API-Key': internal.toncenterApiKey },
      allowedHosts: ['toncenter.com'],
      allowLoopbackOverride: getAllowLoopbackOverride(),
      timeoutMs: 8000,
    });

    if (!res.ok) {
      const errMsg = `TON Center API returned HTTP ${res.status}. Verify X-API-Key and contract address.`;
      db.prepare(
        `UPDATE crypto_payment_settings
         SET gram_connection_status = 'ERROR',
             gram_verification_status = 'VERIFICATION FAILED',
             gram_contract_verified = 0,
             gram_last_error = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = 1`
      ).run(errMsg);
      return {
        connected: false,
        contractVerified: false,
        message: errMsg,
        settings: getCryptoPaymentSettingsPublic(db),
      };
    }

    const body = JSON.parse(res.bodyText || '{}') as {
      ok?: boolean;
      result?: {
        contract_type?: string;
        jetton_content?: {
          data?: {
            name?: string;
            symbol?: string;
            decimals?: string | number;
          };
        };
        total_supply?: string | number;
      };
    };

    if (!body?.ok || !body?.result) {
      const errMsg = 'TON Center did not recognize the address as a valid Jetton Master contract.';
      db.prepare(
        `UPDATE crypto_payment_settings
         SET gram_connection_status = 'ERROR',
             gram_verification_status = 'CONTRACT INVALID',
             gram_contract_verified = 0,
             gram_last_error = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = 1`
      ).run(errMsg);
      return {
        connected: false,
        contractVerified: false,
        message: errMsg,
        settings: getCryptoPaymentSettingsPublic(db),
      };
    }

    const meta = body.result.jetton_content?.data || {};
    const parsedDecimals =
      meta.decimals !== undefined && meta.decimals !== null ? Number(meta.decimals) : 9;
    const safeDecimals =
      Number.isInteger(parsedDecimals) && parsedDecimals >= 0 && parsedDecimals <= 18
        ? parsedDecimals
        : 9;
    const symbol = (meta.symbol || 'GRAM').trim().slice(0, 24);
    const name = (meta.name || 'GRAM Jetton').trim().slice(0, 64);
    const nowIso = new Date().toISOString();

    db.prepare(
      `UPDATE crypto_payment_settings
       SET gram_connection_status = 'CONNECTED',
           gram_verification_status = 'VERIFIED READY',
           gram_contract_verified = 1,
           gram_verified_decimals = ?,
           gram_verified_symbol = ?,
           gram_verified_name = ?,
           gram_last_verified_at = ?,
           gram_last_error = '',
           updated_at = CURRENT_TIMESTAMP
       WHERE id = 1`
    ).run(safeDecimals, symbol, name, nowIso);

    return {
      connected: true,
      contractVerified: true,
      message: `Verified Jetton "${name}" (${symbol}, ${safeDecimals} decimals) via TON Center.`,
      settings: getCryptoPaymentSettingsPublic(db),
    };
  } catch (err) {
    const msg =
      err instanceof SsrfBlockedError
        ? err.message
        : err instanceof Error
        ? err.message
        : 'Failed to reach TON Center API.';
    db.prepare(
      `UPDATE crypto_payment_settings
       SET gram_connection_status = 'ERROR',
           gram_verification_status = 'CONNECTION ERROR',
           gram_contract_verified = 0,
           gram_last_error = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = 1`
    ).run(msg.slice(0, 350));
    return {
      connected: false,
      contractVerified: false,
      message: msg,
      settings: getCryptoPaymentSettingsPublic(db),
    };
  }
}

// ============================================================
// LIVE EXCHANGE RATE QUOTING (USD <-> USDT / GRAM)
// ============================================================

export async function fetchCryptoUsdRate(
  currency: 'USDT' | 'GRAM',
  contractAddress?: string
): Promise<{ rateUsd: number; source: string; fetchedAtIso: string }> {
  const fetchedAtIso = new Date().toISOString();
  if (currency === 'USDT') {
    return {
      rateUsd: 1.0,
      source: 'USDT_USD_PARITY',
      fetchedAtIso,
    };
  }

  const testOverride = (process.env.CRYPTO_TEST_GRAM_USD_PRICE || '').trim();
  if (testOverride && process.env.NODE_ENV !== 'production') {
    const parsed = Number(testOverride);
    if (Number.isFinite(parsed) && parsed > 0) {
      return {
        rateUsd: parsed,
        source: 'TEST_PRICE_FEED',
        fetchedAtIso,
      };
    }
  }

  const cleanContract = (contractAddress || '').trim();
  if (cleanContract) {
    try {
      const geckoTermUrl = `https://api.geckoterminal.com/api/v2/networks/ton/tokens/${encodeURIComponent(
        cleanContract
      )}`;
      const res = await safeServerFetch(geckoTermUrl, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        allowedHosts: ['api.geckoterminal.com'],
        allowLoopbackOverride: getAllowLoopbackOverride(),
        timeoutMs: 6000,
      });
      if (res.ok) {
        const json = JSON.parse(res.bodyText || '{}') as {
          data?: { attributes?: { price_usd?: string } };
        };
        const price = Number(json?.data?.attributes?.price_usd);
        if (Number.isFinite(price) && price > 0) {
          return {
            rateUsd: price,
            source: 'GeckoTerminal_TON',
            fetchedAtIso,
          };
        }
      }
    } catch {
      // Fall through to CoinGecko
    }
  }

  try {
    const cgUrl = cleanContract
      ? `https://api.coingecko.com/api/v3/simple/token_price/ton?contract_addresses=${encodeURIComponent(
          cleanContract
        )}&vs_currencies=usd`
      : `https://api.coingecko.com/api/v3/simple/price?ids=gram&vs_currencies=usd`;
    const res = await safeServerFetch(cgUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      allowedHosts: ['api.coingecko.com'],
      allowLoopbackOverride: getAllowLoopbackOverride(),
      timeoutMs: 6000,
    });
    if (res.ok) {
      const json = JSON.parse(res.bodyText || '{}') as Record<string, { usd?: number }>;
      const firstKey = Object.keys(json)[0];
      const price = firstKey ? Number(json[firstKey]?.usd) : NaN;
      if (Number.isFinite(price) && price > 0) {
        return {
          rateUsd: price,
          source: 'CoinGecko',
          fetchedAtIso,
        };
      }
    }
  } catch {
    // Handled below
  }

  throw new CryptoPaymentError(
    'Unable to fetch a live GRAM/USD market price quote at this moment. Please try again shortly or pay with USDT TRC20.',
    503,
    'EXCHANGE_RATE_UNAVAILABLE'
  );
}

// ============================================================
// CUSTOMER AVAILABILITY & WEBSITE ORDER CREATION
// ============================================================

export function getCustomerCryptoAvailability(explicitDb?: Database.Database) {
  const db = getCryptoDb(explicitDb);
  const internal = getCryptoPaymentSettingsInternal(db);
  const pkgSettings = getPackageCodeSettings(db);

  const usdtPkgs = db
    .prepare(
      `SELECT id, package_code, name, usdt_amount, is_active, sort_order
       FROM usdt_packages
       WHERE is_active = 1
       ORDER BY sort_order ASC, usdt_amount ASC, id ASC`
    )
    .all() as UsdtPackageRow[];

  const stockRows = db
    .prepare(
      `SELECT package_ref_key, COUNT(*) as available_cnt
       FROM package_codes
       WHERE section = 'USDT' AND status = 'AVAILABLE'
       GROUP BY package_ref_key`
    )
    .all() as { package_ref_key: string; available_cnt: number }[];

  const stockMap = new Map<string, number>();
  for (const r of stockRows) {
    stockMap.set(r.package_ref_key, Number(r.available_cnt) || 0);
  }

  const packages = usdtPkgs.map((p) => {
    const avail = stockMap.get(String(p.id)) || 0;
    return {
      id: p.id,
      package_code: p.package_code,
      name: p.name,
      usdt_amount: p.usdt_amount,
      computed_website_stars: computeWebsiteStarsFromUsdt(
        p.usdt_amount,
        pkgSettings.stars_unit_amount,
        pkgSettings.usd_per_stars_unit,
        pkgSettings.usdt_rounding_mode
      ),
      available_codes_count: avail,
      in_stock: avail > 0,
    };
  });

  const methods = [
    {
      key: 'USDT_TRC20' as const,
      label: 'USDT (TRON TRC20)',
      currency: 'USDT' as const,
      network: internal.row.usdt_network || 'TRON TRC20',
      decimals: USDT_TRC20_DECIMALS,
      enabled: internal.usdtReady,
    },
    {
      key: 'GRAM_TON' as const,
      label: 'GRAM (TON)',
      currency: 'GRAM' as const,
      network: internal.row.gram_network || 'TON',
      decimals: internal.row.gram_verified_decimals ?? 9,
      enabled: internal.gramReady,
    },
  ];

  return { methods, packages };
}

function expireStaleCryptoOrders(db: Database.Database): void {
  const nowIso = new Date().toISOString();
  db.prepare(
    `UPDATE crypto_payment_orders
     SET status = 'EXPIRED',
         verification_note = CASE
           WHEN verification_note = '' THEN 'Payment window expired before verified confirmation.'
           ELSE verification_note
         END,
         updated_at = CURRENT_TIMESTAMP
     WHERE status IN ('PENDING PAYMENT', 'VERIFYING PAYMENT')
       AND expires_at <= ?`
  ).run(nowIso);
}

export async function createCryptoPaymentOrder(
  input: {
    userId: number;
    userCode: string;
    username: string;
    packageId: number;
    paymentMethod: CryptoPaymentMethod;
    expectedSenderAddress?: string;
  },
  explicitDb?: Database.Database
): Promise<CryptoPaymentOrderRow> {
  const db = getCryptoDb(explicitDb);
  expireStaleCryptoOrders(db);
  const internal = getCryptoPaymentSettingsInternal(db);

  if (input.paymentMethod === 'USDT_TRC20' && !internal.usdtReady) {
    throw new CryptoPaymentError(
      'USDT (TRON TRC20) payments are currently disabled or not fully configured.',
      400,
      'USDT_NOT_AVAILABLE'
    );
  }
  if (input.paymentMethod === 'GRAM_TON' && !internal.gramReady) {
    throw new CryptoPaymentError(
      'GRAM (TON) payments are currently disabled or not fully verified.',
      400,
      'GRAM_NOT_AVAILABLE'
    );
  }

  const pkg = db
    .prepare('SELECT * FROM usdt_packages WHERE id = ? AND is_active = 1')
    .get(input.packageId) as UsdtPackageRow | undefined;
  if (!pkg) {
    throw new CryptoPaymentError('Selected cryptocurrency package not found.', 404, 'PACKAGE_NOT_FOUND');
  }

  const availCnt = (
    db
      .prepare(
        `SELECT COUNT(*) as cnt FROM package_codes
         WHERE section = 'USDT' AND package_ref_key = ? AND status = 'AVAILABLE'`
      )
      .get(String(pkg.id)) as { cnt: number }
  ).cnt;
  if (availCnt <= 0) {
    throw new CryptoPaymentError(
      'There are currently no available codes in stock for this package.',
      409,
      'NO_CODES_AVAILABLE'
    );
  }

  let cleanSender = (input.expectedSenderAddress || '').trim();
  if (cleanSender) {
    if (input.paymentMethod === 'USDT_TRC20' && !isValidTronAddress(cleanSender)) {
      throw new CryptoPaymentError('Invalid TRON sender wallet address.', 400, 'INVALID_SENDER_ADDRESS');
    }
    if (input.paymentMethod === 'GRAM_TON' && !isValidTonAddress(cleanSender)) {
      throw new CryptoPaymentError('Invalid TON sender wallet address.', 400, 'INVALID_SENDER_ADDRESS');
    }
  }

  const pkgSettings = getPackageCodeSettings(db);
  const creditedStars = computeWebsiteStarsFromUsdt(
    pkg.usdt_amount,
    pkgSettings.stars_unit_amount,
    pkgSettings.usd_per_stars_unit,
    pkgSettings.usdt_rounding_mode
  );

  const currency: 'USDT' | 'GRAM' = input.paymentMethod === 'USDT_TRC20' ? 'USDT' : 'GRAM';
  const decimals =
    input.paymentMethod === 'USDT_TRC20'
      ? USDT_TRC20_DECIMALS
      : internal.row.gram_verified_decimals ?? 9;

  const rate = await fetchCryptoUsdRate(
    currency,
    input.paymentMethod === 'GRAM_TON' ? internal.row.gram_contract_address : undefined
  );
  const { expectedRaw, expectedDisplay } = usdAmountToRawTokenUnits(
    pkg.usdt_amount,
    rate.rateUsd,
    decimals
  );

  const orderUid = `CRP-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
  const paymentMemo = `ETX-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const expiresAtIso = new Date(Date.now() + CRYPTO_ORDER_EXPIRATION_MS).toISOString();

  const network =
    input.paymentMethod === 'USDT_TRC20'
      ? internal.row.usdt_network || 'TRON TRC20'
      : internal.row.gram_network || 'TON';
  const tokenContractAddress =
    input.paymentMethod === 'USDT_TRC20'
      ? internal.row.usdt_contract_address || USDT_TRC20_CONTRACT
      : internal.row.gram_contract_address;
  const tokenContractRaw =
    input.paymentMethod === 'USDT_TRC20'
      ? tronAddressToHex(tokenContractAddress) || tokenContractAddress
      : internal.row.gram_contract_raw || tonAddressToRaw(tokenContractAddress) || tokenContractAddress;
  const receivingWallet =
    input.paymentMethod === 'USDT_TRC20'
      ? internal.row.usdt_wallet_address
      : internal.row.gram_wallet_address;
  const receivingCanonical =
    input.paymentMethod === 'USDT_TRC20'
      ? internal.row.usdt_wallet_hex || tronAddressToHex(receivingWallet) || receivingWallet
      : internal.row.gram_wallet_raw || tonAddressToRaw(receivingWallet) || receivingWallet;

  const info = db
    .prepare(
      `INSERT INTO crypto_payment_orders (
         order_uid, user_id, user_code_snapshot, username_snapshot,
         usdt_package_id, package_ref_key, package_name_snapshot,
         usd_price_snapshot, credited_stars_snapshot,
         payment_method, currency, network,
         token_contract_address, token_contract_raw,
         receiving_wallet_address, receiving_wallet_canonical,
         expected_sender_address, payment_memo,
         expected_amount_display, expected_amount_raw, token_decimals,
         exchange_rate_usd, exchange_rate_source, exchange_rate_fetched_at, quote_expires_at,
         status, delivery_status, expires_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING PAYMENT', 'NONE', ?)`
    )
    .run(
      orderUid,
      input.userId,
      input.userCode,
      input.username,
      pkg.id,
      String(pkg.id),
      pkg.name,
      pkg.usdt_amount,
      creditedStars,
      input.paymentMethod,
      currency,
      network,
      tokenContractAddress,
      tokenContractRaw,
      receivingWallet,
      receivingCanonical,
      cleanSender,
      paymentMemo,
      expectedDisplay,
      expectedRaw,
      decimals,
      rate.rateUsd,
      rate.source,
      rate.fetchedAtIso,
      expiresAtIso,
      expiresAtIso
    );

  return db
    .prepare('SELECT * FROM crypto_payment_orders WHERE id = ?')
    .get(Number(info.lastInsertRowid)) as CryptoPaymentOrderRow;
}

export function listCustomerCryptoOrders(
  userId: number,
  explicitDb?: Database.Database
): CryptoPaymentOrderRow[] {
  const db = getCryptoDb(explicitDb);
  expireStaleCryptoOrders(db);
  return db
    .prepare(
      `SELECT * FROM crypto_payment_orders
       WHERE user_id = ?
       ORDER BY id DESC
       LIMIT 50`
    )
    .all(userId) as CryptoPaymentOrderRow[];
}

export function getCustomerCryptoOrder(
  userId: number,
  orderUid: string,
  explicitDb?: Database.Database
): CryptoPaymentOrderRow {
  const db = getCryptoDb(explicitDb);
  expireStaleCryptoOrders(db);
  const row = db
    .prepare('SELECT * FROM crypto_payment_orders WHERE order_uid = ? AND user_id = ?')
    .get(orderUid, userId) as CryptoPaymentOrderRow | undefined;
  if (!row) {
    throw new CryptoPaymentError('Cryptocurrency payment order not found.', 404, 'ORDER_NOT_FOUND');
  }
  return row;
}

export function listCryptoOrdersForAdmin(
  filters: {
    status?: string;
    method?: string;
    q?: string;
    limit?: number;
  } = {},
  explicitDb?: Database.Database
): CryptoPaymentOrderRow[] {
  const db = getCryptoDb(explicitDb);
  expireStaleCryptoOrders(db);

  const clauses: string[] = [];
  const binds: unknown[] = [];

  if (filters.status && filters.status !== 'ALL') {
    clauses.push('status = ?');
    binds.push(filters.status.trim().toUpperCase());
  }
  if (filters.method && filters.method !== 'ALL') {
    clauses.push('payment_method = ?');
    binds.push(filters.method.trim().toUpperCase());
  }
  if (filters.q && filters.q.trim()) {
    const like = `%${filters.q.trim().toLowerCase()}%`;
    clauses.push(
      `(LOWER(order_uid) LIKE ? OR LOWER(user_code_snapshot) LIKE ? OR LOWER(username_snapshot) LIKE ? OR LOWER(payment_memo) LIKE ? OR LOWER(verified_tx_hash) LIKE ? OR LOWER(delivered_code_snapshot) LIKE ?)`
    );
    binds.push(like, like, like, like, like, like);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = Math.max(1, Math.min(300, Number(filters.limit) || 150));

  return db
    .prepare(
      `SELECT * FROM crypto_payment_orders
       ${whereSql}
       ORDER BY id DESC
       LIMIT ?`
    )
    .all(...binds, limit) as CryptoPaymentOrderRow[];
}

// ============================================================
// SHARED BLOCKCHAIN VERIFICATION ENGINES (REUSED BY BOT MODULE)
// ============================================================

export interface ChainVerificationResult {
  matched: boolean;
  classification:
    | 'PENDING'
    | 'CONFIRMED'
    | 'UNDERPAID'
    | 'OVERPAID'
    | 'AMBIGUOUS'
    | 'FAILED';
  txHash: string;
  fromAddress: string;
  toAddress: string;
  receivedRaw: string;
  receivedDisplay: string;
  confirmations: number;
  note: string;
  rawSummary: Record<string, unknown>;
}

export async function verifyUsdtTrc20TransferOnChain(params: {
  trongridApiKey: string;
  receivingWalletAddress: string;
  contractAddress?: string;
  expectedAmountRaw: string;
  minConfirmations: number;
  createdAtMs: number;
  expectedSenderAddress?: string;
  txHashHint?: string;
  usedTxHashes?: Set<string>;
}): Promise<ChainVerificationResult> {
  const baseUrl = getTronGridBase();
  const contractAddr = params.contractAddress || USDT_TRC20_CONTRACT;
  const targetWalletHex = tronAddressToHex(params.receivingWalletAddress);
  const expectedSenderHex = params.expectedSenderAddress
    ? tronAddressToHex(params.expectedSenderAddress)
    : null;
  const expectedBig = BigInt(params.expectedAmountRaw || '0');

  if (!params.trongridApiKey || !targetWalletHex) {
    throw new CryptoPaymentError(
      'TronGrid API key or receiving wallet is invalid.',
      500,
      'USDT_CONFIG_ERROR'
    );
  }

  const minTimestamp = Math.max(0, params.createdAtMs - 120_000);
  const url = `${baseUrl}/v1/accounts/${encodeURIComponent(
    params.receivingWalletAddress
  )}/transactions/trc20?only_to=true&limit=50&contract_address=${encodeURIComponent(
    contractAddr
  )}&min_timestamp=${minTimestamp}`;

  const trcRes = await safeServerFetch(url, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      'TRON-PRO-API-KEY': params.trongridApiKey,
    },
    allowedHosts: ['api.trongrid.io'],
    allowLoopbackOverride: getAllowLoopbackOverride(),
    timeoutMs: 10_000,
  });

  if (!trcRes.ok) {
    throw new CryptoPaymentError(
      `TronGrid transfer lookup failed with HTTP ${trcRes.status}.`,
      502,
      'TRONGRID_API_ERROR'
    );
  }

  const body = JSON.parse(trcRes.bodyText || '{}') as {
    data?: Array<{
      transaction_id?: string;
      block_timestamp?: number;
      from?: string;
      to?: string;
      value?: string;
      type?: string;
      token_info?: { address?: string; decimals?: number; symbol?: string };
    }>;
  };

  let currentBlockNum = 0;
  try {
    const blkRes = await safeServerFetch(`${baseUrl}/wallet/getnowblock`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'TRON-PRO-API-KEY': params.trongridApiKey,
      },
      body: JSON.stringify({}),
      allowedHosts: ['api.trongrid.io'],
      allowLoopbackOverride: getAllowLoopbackOverride(),
      timeoutMs: 6000,
    });
    if (blkRes.ok) {
      const blkJson = JSON.parse(blkRes.bodyText || '{}') as {
        block_header?: { raw_data?: { number?: number } };
      };
      currentBlockNum = Number(blkJson?.block_header?.raw_data?.number) || 0;
    }
  } catch {
    currentBlockNum = 0;
  }

  const cleanHint = (params.txHashHint || '').trim().toLowerCase();
  const candidates = (body.data || []).filter((tx) => {
    const txHash = (tx.transaction_id || '').trim().toLowerCase();
    if (!txHash) return false;
    if (params.usedTxHashes?.has(txHash)) return false;
    if (cleanHint && txHash !== cleanHint) return false;
    const txToHex = tx.to ? tronAddressToHex(tx.to) : null;
    if (txToHex !== targetWalletHex) return false;
    const txToken = (tx.token_info?.address || '').trim();
    if (txToken && txToken !== contractAddr) return false;
    if (expectedSenderHex) {
      const txFromHex = tx.from ? tronAddressToHex(tx.from) : null;
      if (txFromHex !== expectedSenderHex) return false;
    }
    return true;
  });

  if (candidates.length === 0) {
    return {
      matched: false,
      classification: 'PENDING',
      txHash: '',
      fromAddress: '',
      toAddress: params.receivingWalletAddress,
      receivedRaw: '0',
      receivedDisplay: '0',
      confirmations: 0,
      note: 'No matching TRC20 USDT transfer detected yet. Waiting for blockchain confirmation.',
      rawSummary: {},
    };
  }

  // Exact amount match first if multiple transfers exist without a TX hash hint
  let chosen = candidates.find((c) => {
    try {
      return BigInt(c.value || '0') === expectedBig;
    } catch {
      return false;
    }
  });

  if (!chosen) {
    if (candidates.length > 1 && !cleanHint) {
      return {
        matched: false,
        classification: 'AMBIGUOUS',
        txHash: '',
        fromAddress: '',
        toAddress: params.receivingWalletAddress,
        receivedRaw: '0',
        receivedDisplay: '0',
        confirmations: 0,
        note: 'Multiple incoming USDT transfers detected without a unique amount or TX hash hint. Please submit your TX Hash.',
        rawSummary: { candidateCount: candidates.length },
      };
    }
    chosen = candidates[0];
  }

  const txHash = (chosen.transaction_id || '').trim().toLowerCase();
  let confirmations = 0;
  let txSucceeded = true;

  // Fetch per-transaction info for exact confirmation count and smart-contract execution status
  try {
    const infoRes = await safeServerFetch(`${baseUrl}/wallet/gettransactioninfobyid`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'TRON-PRO-API-KEY': params.trongridApiKey,
      },
      body: JSON.stringify({ value: txHash }),
      allowedHosts: ['api.trongrid.io'],
      allowLoopbackOverride: getAllowLoopbackOverride(),
      timeoutMs: 6000,
    });
    if (infoRes.ok) {
      const infoJson = JSON.parse(infoRes.bodyText || '{}') as {
        blockNumber?: number;
        receipt?: { result?: string };
      };
      if (infoJson.receipt?.result && infoJson.receipt.result !== 'SUCCESS') {
        txSucceeded = false;
      }
      if (infoJson.blockNumber && currentBlockNum >= infoJson.blockNumber) {
        confirmations = currentBlockNum - infoJson.blockNumber + 1;
      }
    }
  } catch {
    confirmations = 0;
  }

  // Fallback estimation if blockNumber wasn't returned in mocked/minimal responses
  if (confirmations === 0 && chosen.block_timestamp) {
    const elapsedSec = Math.max(0, Math.floor((Date.now() - chosen.block_timestamp) / 1000));
    confirmations = Math.floor(elapsedSec / 3);
  }

  const recvRawStr = String(chosen.value || '0').replace(/[^\d]/g, '') || '0';
  const recvBig = BigInt(recvRawStr);
  const recvDisplay = formatRawTokenUnits(recvRawStr, USDT_TRC20_DECIMALS);

  if (!txSucceeded) {
    return {
      matched: true,
      classification: 'FAILED',
      txHash,
      fromAddress: chosen.from || '',
      toAddress: chosen.to || params.receivingWalletAddress,
      receivedRaw: recvRawStr,
      receivedDisplay: recvDisplay,
      confirmations,
      note: 'Transaction failed on-chain (TRON receipt != SUCCESS).',
      rawSummary: chosen as unknown as Record<string, unknown>,
    };
  }

  if (confirmations < params.minConfirmations) {
    return {
      matched: true,
      classification: 'PENDING',
      txHash,
      fromAddress: chosen.from || '',
      toAddress: chosen.to || params.receivingWalletAddress,
      receivedRaw: recvRawStr,
      receivedDisplay: recvDisplay,
      confirmations,
      note: `Transfer detected (${confirmations}/${params.minConfirmations} confirmations). Waiting for required confirmations.`,
      rawSummary: chosen as unknown as Record<string, unknown>,
    };
  }

  if (recvBig < expectedBig) {
    return {
      matched: true,
      classification: 'UNDERPAID',
      txHash,
      fromAddress: chosen.from || '',
      toAddress: chosen.to || params.receivingWalletAddress,
      receivedRaw: recvRawStr,
      receivedDisplay: recvDisplay,
      confirmations,
      note: `Received ${recvDisplay} USDT, which is less than expected ${formatRawTokenUnits(
        params.expectedAmountRaw,
        USDT_TRC20_DECIMALS
      )} USDT.`,
      rawSummary: chosen as unknown as Record<string, unknown>,
    };
  }

  // Overpaid threshold > 101%
  const overpaidCutoff = (expectedBig * 101n) / 100n;
  if (recvBig > overpaidCutoff) {
    return {
      matched: true,
      classification: 'OVERPAID',
      txHash,
      fromAddress: chosen.from || '',
      toAddress: chosen.to || params.receivingWalletAddress,
      receivedRaw: recvRawStr,
      receivedDisplay: recvDisplay,
      confirmations,
      note: `Received ${recvDisplay} USDT (exceeds expected amount). Requires review.`,
      rawSummary: chosen as unknown as Record<string, unknown>,
    };
  }

  return {
    matched: true,
    classification: 'CONFIRMED',
    txHash,
    fromAddress: chosen.from || '',
    toAddress: chosen.to || params.receivingWalletAddress,
    receivedRaw: recvRawStr,
    receivedDisplay: recvDisplay,
    confirmations,
    note: `Verified TRC20 USDT transfer (${recvDisplay} USDT, ${confirmations} confirmations).`,
    rawSummary: chosen as unknown as Record<string, unknown>,
  };
}

export async function verifyGramTonTransferOnChain(params: {
  toncenterApiKey: string;
  receivingWalletAddress: string;
  receivingWalletRaw: string;
  gramContractAddress: string;
  gramContractRaw: string;
  tokenDecimals: number;
  expectedAmountRaw: string;
  createdAtMs: number;
  paymentMemo: string;
  expectedSenderAddress?: string;
  txHashHint?: string;
  usedTxHashes?: Set<string>;
}): Promise<ChainVerificationResult> {
  const baseUrl = getTonCenterBase();
  const destRaw = params.receivingWalletRaw || tonAddressToRaw(params.receivingWalletAddress);
  const jettonRaw = params.gramContractRaw || tonAddressToRaw(params.gramContractAddress);
  const expectedSenderRaw = params.expectedSenderAddress
    ? tonAddressToRaw(params.expectedSenderAddress)
    : null;
  const expectedBig = BigInt(params.expectedAmountRaw || '0');

  if (!params.toncenterApiKey || !destRaw || !jettonRaw) {
    throw new CryptoPaymentError(
      'TON Center API key, wallet, or verified GRAM contract is missing.',
      500,
      'GRAM_CONFIG_ERROR'
    );
  }

  const startUtime = Math.max(0, Math.floor((params.createdAtMs - 120_000) / 1000));
  const v3Url = `${baseUrl}/api/v3/jetton/transfers?direction=in&address=${encodeURIComponent(
    destRaw
  )}&jetton_master=${encodeURIComponent(jettonRaw)}&start_utime=${startUtime}&limit=50`;

  const res = await safeServerFetch(v3Url, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      'X-API-Key': params.toncenterApiKey,
    },
    allowedHosts: ['toncenter.com'],
    allowLoopbackOverride: getAllowLoopbackOverride(),
    timeoutMs: 10_000,
  });

  if (!res.ok) {
    throw new CryptoPaymentError(
      `TON Center Jetton lookup failed with HTTP ${res.status}.`,
      502,
      'TONCENTER_API_ERROR'
    );
  }

  const json = JSON.parse(res.bodyText || '{}') as {
    jetton_transfers?: Array<{
      transaction_hash?: string;
      query_id?: string;
      source?: string;
      destination?: string;
      amount?: string;
      jetton_master?: string;
      transaction_aborted?: boolean;
      decoded_forward_payload?: { comment?: string; text?: string };
      forward_payload?: string;
      comment?: string;
      utime?: number;
    }>;
  };

  const cleanHint = (params.txHashHint || '').trim().toLowerCase();
  const expectedMemo = (params.paymentMemo || '').trim();

  const extractMemo = (t: NonNullable<typeof json.jetton_transfers>[number]): string => {
    const direct =
      t.comment || t.decoded_forward_payload?.comment || t.decoded_forward_payload?.text || '';
    if (direct) return String(direct).trim();
    if (t.forward_payload && typeof t.forward_payload === 'string') {
      try {
        const decoded = Buffer.from(t.forward_payload, 'base64').toString('utf8');
        if (decoded.includes(expectedMemo)) return expectedMemo;
      } catch {
        // ignore non-base64 payload
      }
    }
    return '';
  };

  const candidates = (json.jetton_transfers || []).filter((t) => {
    const txHash = (t.transaction_hash || '').trim().toLowerCase();
    if (!txHash) return false;
    if (params.usedTxHashes?.has(txHash)) return false;
    if (cleanHint && txHash !== cleanHint) return false;

    const toNorm = t.destination ? tonAddressToRaw(t.destination) : null;
    if (toNorm !== destRaw) return false;

    if (t.jetton_master) {
      const masterNorm = tonAddressToRaw(t.jetton_master);
      if (masterNorm !== jettonRaw) return false;
    }
    if (expectedSenderRaw) {
      const fromNorm = t.source ? tonAddressToRaw(t.source) : null;
      if (fromNorm !== expectedSenderRaw) return false;
    }
    if (expectedMemo) {
      const txMemo = extractMemo(t);
      if (txMemo !== expectedMemo) return false;
    }
    return true;
  });

  if (candidates.length === 0) {
    return {
      matched: false,
      classification: 'PENDING',
      txHash: '',
      fromAddress: '',
      toAddress: params.receivingWalletAddress,
      receivedRaw: '0',
      receivedDisplay: '0',
      confirmations: 0,
      note: 'No matching GRAM (TON) Jetton transfer with your Payment Memo detected yet.',
      rawSummary: {},
    };
  }

  const chosen = candidates[0];
  const txHash = (chosen.transaction_hash || '').trim().toLowerCase();
  const recvRawStr = String(chosen.amount || '0').replace(/[^\d]/g, '') || '0';
  const recvBig = BigInt(recvRawStr);
  const recvDisplay = formatRawTokenUnits(recvRawStr, params.tokenDecimals);

  if (chosen.transaction_aborted) {
    return {
      matched: true,
      classification: 'FAILED',
      txHash,
      fromAddress: chosen.source || '',
      toAddress: chosen.destination || params.receivingWalletAddress,
      receivedRaw: recvRawStr,
      receivedDisplay: recvDisplay,
      confirmations: 0,
      note: 'TON Jetton transfer was aborted on-chain.',
      rawSummary: chosen as unknown as Record<string, unknown>,
    };
  }

  if (recvBig < expectedBig) {
    return {
      matched: true,
      classification: 'UNDERPAID',
      txHash,
      fromAddress: chosen.source || '',
      toAddress: chosen.destination || params.receivingWalletAddress,
      receivedRaw: recvRawStr,
      receivedDisplay: recvDisplay,
      confirmations: 1,
      note: `Received ${recvDisplay} GRAM, which is less than expected ${formatRawTokenUnits(
        params.expectedAmountRaw,
        params.tokenDecimals
      )} GRAM.`,
      rawSummary: chosen as unknown as Record<string, unknown>,
    };
  }

  const overpaidCutoff = (expectedBig * 102n) / 100n;
  if (recvBig > overpaidCutoff) {
    return {
      matched: true,
      classification: 'OVERPAID',
      txHash,
      fromAddress: chosen.source || '',
      toAddress: chosen.destination || params.receivingWalletAddress,
      receivedRaw: recvRawStr,
      receivedDisplay: recvDisplay,
      confirmations: 1,
      note: `Received ${recvDisplay} GRAM (exceeds expected quote). Requires admin review.`,
      rawSummary: chosen as unknown as Record<string, unknown>,
    };
  }

  return {
    matched: true,
    classification: 'CONFIRMED',
    txHash,
    fromAddress: chosen.source || '',
    toAddress: chosen.destination || params.receivingWalletAddress,
    receivedRaw: recvRawStr,
    receivedDisplay: recvDisplay,
    confirmations: 1,
    note: `Verified TON GRAM Jetton transfer (${recvDisplay} GRAM) with matching Payment Memo.`,
    rawSummary: chosen as unknown as Record<string, unknown>,
  };
}

// ============================================================
// WEBSITE CRYPTO PAYMENT VERIFICATION & CODE DELIVERY
// ============================================================

export async function verifyCryptoOrderPayment(
  input: {
    orderUid?: string;
    orderId?: number;
    userId?: number;
    txHash?: string;
    isAdmin: boolean;
    adminUsername?: string;
  },
  explicitDb?: Database.Database
): Promise<{
  verified: boolean;
  message: string;
  order: CryptoPaymentOrderRow;
}> {
  const db = getCryptoDb(explicitDb);
  expireStaleCryptoOrders(db);

  const order = input.orderId
    ? (db
        .prepare('SELECT * FROM crypto_payment_orders WHERE id = ?')
        .get(input.orderId) as CryptoPaymentOrderRow | undefined)
    : (db
        .prepare('SELECT * FROM crypto_payment_orders WHERE order_uid = ?')
        .get(input.orderUid || '') as CryptoPaymentOrderRow | undefined);

  if (!order) {
    throw new CryptoPaymentError('Cryptocurrency payment order not found.', 404, 'ORDER_NOT_FOUND');
  }
  if (!input.isAdmin && input.userId !== order.user_id) {
    throw new CryptoPaymentError('Access denied for this payment order.', 403, 'FORBIDDEN');
  }
  if (order.status === 'CODE DELIVERED') {
    return {
      verified: true,
      message: `Code already delivered: ${order.delivered_code_snapshot}`,
      order,
    };
  }
  if (order.status === 'PAYMENT FAILED') {
    return {
      verified: false,
      message: order.verification_note || 'Order marked as PAYMENT FAILED.',
      order,
    };
  }

  const internal = getCryptoPaymentSettingsInternal(db);
  const normNetwork = normalizeCryptoNetwork(order.network, order.payment_method);
  const usedTxHashes = collectClaimedTxHashesForMethod(db, {
    paymentMethod: order.payment_method,
    network: normNetwork,
    excludeOrderUid: order.order_uid,
  });

  const cleanTxHashHint = normalizeCryptoTxHash(input.txHash || order.verified_tx_hash);
  if (cleanTxHashHint && usedTxHashes.has(cleanTxHashHint)) {
    throw new CryptoPaymentError(
      'This transaction hash has already been claimed by another order.',
      409,
      'TX_ALREADY_USED'
    );
  }

  const createdAtMs = Date.parse(order.created_at) || Date.now() - 3600_000;
  let chainRes: ChainVerificationResult;

  if (order.payment_method === 'USDT_TRC20') {
    if (!internal.trongridApiKey) {
      throw new CryptoPaymentError('TronGrid API Key is not configured.', 503, 'API_NOT_CONFIGURED');
    }
    chainRes = await verifyUsdtTrc20TransferOnChain({
      trongridApiKey: internal.trongridApiKey,
      receivingWalletAddress: order.receiving_wallet_address,
      contractAddress: order.token_contract_address || USDT_TRC20_CONTRACT,
      expectedAmountRaw: order.expected_amount_raw,
      minConfirmations: internal.row.usdt_required_confirmations || 19,
      createdAtMs,
      expectedSenderAddress: order.expected_sender_address || undefined,
      txHashHint: cleanTxHashHint || undefined,
      usedTxHashes,
    });
  } else {
    if (!internal.toncenterApiKey) {
      throw new CryptoPaymentError('TON Center API Key is not configured.', 503, 'API_NOT_CONFIGURED');
    }
    chainRes = await verifyGramTonTransferOnChain({
      toncenterApiKey: internal.toncenterApiKey,
      receivingWalletAddress: order.receiving_wallet_address,
      receivingWalletRaw: order.receiving_wallet_canonical,
      gramContractAddress: order.token_contract_address,
      gramContractRaw: order.token_contract_raw,
      tokenDecimals: order.token_decimals,
      expectedAmountRaw: order.expected_amount_raw,
      createdAtMs,
      paymentMemo: order.payment_memo,
      expectedSenderAddress: order.expected_sender_address || undefined,
      txHashHint: cleanTxHashHint || undefined,
      usedTxHashes,
    });
  }

  const isExpired = Date.parse(order.expires_at) <= Date.now() || order.status === 'EXPIRED';

  const result = db.transaction(() => {
    const freshOrder = db
      .prepare('SELECT * FROM crypto_payment_orders WHERE id = ?')
      .get(order.id) as CryptoPaymentOrderRow;

    if (freshOrder.status === 'CODE DELIVERED') {
      return {
        verified: true,
        message: `Code already delivered: ${freshOrder.delivered_code_snapshot}`,
        order: freshOrder,
      };
    }

    if (!chainRes.matched) {
      if (chainRes.classification === 'AMBIGUOUS') {
        db.prepare(
          `UPDATE crypto_payment_orders
           SET status = 'MANUAL REVIEW REQUIRED',
               verification_note = ?,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`
        ).run(chainRes.note, freshOrder.id);
      }
      const updated = db
        .prepare('SELECT * FROM crypto_payment_orders WHERE id = ?')
        .get(freshOrder.id) as CryptoPaymentOrderRow;
      return { verified: false, message: chainRes.note, order: updated };
    }

    const normalizedTxHash = normalizeCryptoTxHash(chainRes.txHash);
    assertTxHashUnclaimedCrossChannelTx(db, {
      txHash: normalizedTxHash,
      paymentMethod: freshOrder.payment_method,
      network: freshOrder.network,
      currentOrderUid: freshOrder.order_uid,
    });

    if (chainRes.classification === 'PENDING') {
      db.prepare(
        `UPDATE crypto_payment_orders
         SET status = 'VERIFYING PAYMENT',
             verified_tx_hash = CASE WHEN verified_tx_hash = '' THEN ? ELSE verified_tx_hash END,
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
        freshOrder.id
      );
      const updated = db
        .prepare('SELECT * FROM crypto_payment_orders WHERE id = ?')
        .get(freshOrder.id) as CryptoPaymentOrderRow;
      return { verified: false, message: chainRes.note, order: updated };
    }

    if (chainRes.classification === 'FAILED') {
      db.prepare(
        `UPDATE crypto_payment_orders
         SET status = 'PAYMENT FAILED',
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
        freshOrder.id
      );
      const updated = db
        .prepare('SELECT * FROM crypto_payment_orders WHERE id = ?')
        .get(freshOrder.id) as CryptoPaymentOrderRow;
      return { verified: false, message: chainRes.note, order: updated };
    }

    // Check global TX hash uniqueness before claiming
    const dupTx = db
      .prepare(
        `SELECT id, order_uid FROM crypto_verified_transactions
         WHERE UPPER(TRIM(network)) = ? AND LOWER(TRIM(tx_hash)) = ?`
      )
      .get(normNetwork, normalizedTxHash) as { id: number; order_uid: string } | undefined;
    if (dupTx && dupTx.order_uid !== freshOrder.order_uid) {
      throw new CryptoPaymentError(
        `Transaction ${normalizedTxHash} was already recorded for order ${dupTx.order_uid}.`,
        409,
        'TX_ALREADY_USED'
      );
    }

    // Record verified blockchain transaction to guarantee zero replay across orders
    db.prepare(
      `INSERT OR IGNORE INTO crypto_verified_transactions (
         network, tx_hash, order_id, order_uid, token_contract_raw,
         from_address, to_address, amount_raw, status, raw_summary_json
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      normNetwork,
      normalizedTxHash,
      freshOrder.id,
      freshOrder.order_uid,
      freshOrder.token_contract_raw,
      chainRes.fromAddress,
      chainRes.toAddress,
      chainRes.receivedRaw,
      chainRes.classification,
      JSON.stringify(chainRes.rawSummary).slice(0, 2000)
    );

    const nowIso = new Date().toISOString();

    if (chainRes.classification === 'UNDERPAID') {
      db.prepare(
        `UPDATE crypto_payment_orders
         SET status = 'UNDERPAID',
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
        freshOrder.id
      );
      const updated = db
        .prepare('SELECT * FROM crypto_payment_orders WHERE id = ?')
        .get(freshOrder.id) as CryptoPaymentOrderRow;
      return { verified: false, message: chainRes.note, order: updated };
    }

    if (chainRes.classification === 'OVERPAID') {
      db.prepare(
        `UPDATE crypto_payment_orders
         SET status = 'OVERPAID',
             delivery_status = 'NEEDS_ADMIN_CODE_RESOLUTION',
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
        freshOrder.id
      );
      const updated = db
        .prepare('SELECT * FROM crypto_payment_orders WHERE id = ?')
        .get(freshOrder.id) as CryptoPaymentOrderRow;
      return { verified: false, message: chainRes.note, order: updated };
    }

    if (isExpired) {
      const expNote = `${chainRes.note} Received after quote expiration window — flagged for admin review.`;
      db.prepare(
        `UPDATE crypto_payment_orders
         SET status = 'MANUAL REVIEW REQUIRED',
             delivery_status = 'NEEDS_ADMIN_CODE_RESOLUTION',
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
        expNote,
        nowIso,
        freshOrder.id
      );
      const updated = db
        .prepare('SELECT * FROM crypto_payment_orders WHERE id = ?')
        .get(freshOrder.id) as CryptoPaymentOrderRow;
      return { verified: false, message: expNote, order: updated };
    }

    // Confirmed within payment window -> atomically assign 1 AVAILABLE USDT package code
    const candidate = db
      .prepare(
        `SELECT * FROM package_codes
         WHERE section = 'USDT' AND package_ref_key = ? AND status = 'AVAILABLE'
         ORDER BY id ASC LIMIT 1`
      )
      .get(freshOrder.package_ref_key) as PackageCodeRow | undefined;

    if (!candidate) {
      const noStockNote = `${chainRes.note} No available codes currently in stock — flagged for admin resolution.`;
      db.prepare(
        `UPDATE crypto_payment_orders
         SET status = 'PAYMENT CONFIRMED',
             delivery_status = 'NEEDS_ADMIN_CODE_RESOLUTION',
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
        noStockNote,
        nowIso,
        freshOrder.id
      );
      const updated = db
        .prepare('SELECT * FROM crypto_payment_orders WHERE id = ?')
        .get(freshOrder.id) as CryptoPaymentOrderRow;
      return { verified: true, message: noStockNote, order: updated };
    }

    const updCode = db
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
      .run(
        freshOrder.payment_method,
        freshOrder.order_uid,
        freshOrder.user_id,
        freshOrder.user_code_snapshot,
        nowIso,
        candidate.id
      );

    if (updCode.changes !== 1) {
      throw new CryptoPaymentError('Concurrent code assignment conflict.', 409, 'ASSIGN_CONFLICT');
    }

    db.prepare(
      `INSERT INTO package_code_delivery_history
       (code_id, section, package_ref_key, batch_id, action, customer_id, customer_code,
        payment_method, payment_reference, admin_username, details)
       VALUES (?, 'USDT', ?, ?, 'DELIVERED', ?, ?, ?, ?, ?, ?)`
    ).run(
      candidate.id,
      freshOrder.package_ref_key,
      candidate.batch_id,
      freshOrder.user_id,
      freshOrder.user_code_snapshot,
      freshOrder.payment_method,
      freshOrder.order_uid,
      input.adminUsername || 'CRYPTO_AUTO_VERIFY',
      `Delivered USDT package code via ${freshOrder.payment_method} TX ${normalizedTxHash} (${freshOrder.order_uid}).`
    );

    replenishPackageCodesIfNeededTx(
      db,
      'USDT',
      freshOrder.package_ref_key,
      'WEBSITE_CRYPTO_DELIVERY'
    );

    db.prepare(
      `UPDATE crypto_payment_orders
       SET status = 'CODE DELIVERED',
           delivery_status = 'DELIVERED',
           delivered_code_id = ?,
           delivered_code_snapshot = ?,
           verified_tx_hash = ?,
           received_amount_display = ?,
           received_amount_raw = ?,
           confirmations = ?,
           verification_note = ?,
           verified_at = ?,
           delivered_at = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(
      candidate.id,
      candidate.code,
      normalizedTxHash,
      chainRes.receivedDisplay,
      chainRes.receivedRaw,
      chainRes.confirmations,
      chainRes.note,
      nowIso,
      nowIso,
      freshOrder.id
    );

    const updated = db
      .prepare('SELECT * FROM crypto_payment_orders WHERE id = ?')
      .get(freshOrder.id) as CryptoPaymentOrderRow;
    return {
      verified: true,
      message: `Payment verified! Your package code is ready: ${candidate.code}`,
      order: updated,
    };
  }).immediate();

  return result;
}

export function adminResolveCryptoOrder(
  input: {
    orderId: number;
    action: 'DELIVER_VERIFIED_CODE' | 'MARK_FAILED_RELEASE_STOCK';
    note: string;
    adminId?: number;
    adminUsername: string;
  },
  explicitDb?: Database.Database
): CryptoPaymentOrderRow {
  const db = getCryptoDb(explicitDb);
  const cleanNote = (input.note || '').trim();
  if (!cleanNote || cleanNote.length < 3) {
    throw new CryptoPaymentError(
      'An administrative resolution note (min 3 chars) is required.',
      400,
      'RESOLUTION_NOTE_REQUIRED'
    );
  }

  return db.transaction(() => {
    const order = db
      .prepare('SELECT * FROM crypto_payment_orders WHERE id = ?')
      .get(input.orderId) as CryptoPaymentOrderRow | undefined;
    if (!order) {
      throw new CryptoPaymentError('Crypto order not found.', 404, 'ORDER_NOT_FOUND');
    }
    if (order.status === 'CODE DELIVERED') {
      throw new CryptoPaymentError(
        'This order has already been delivered a code and cannot be modified.',
        409,
        'ALREADY_DELIVERED'
      );
    }

    const nowIso = new Date().toISOString();

    if (input.action === 'DELIVER_VERIFIED_CODE') {
      if (!order.verified_tx_hash) {
        throw new CryptoPaymentError(
          'Cannot deliver code without a verified blockchain transaction hash.',
          400,
          'MISSING_VERIFIED_TX'
        );
      }

      const candidate = db
        .prepare(
          `SELECT * FROM package_codes
           WHERE section = 'USDT' AND package_ref_key = ? AND status = 'AVAILABLE'
           ORDER BY id ASC LIMIT 1`
        )
        .get(order.package_ref_key) as PackageCodeRow | undefined;

      if (!candidate) {
        throw new CryptoPaymentError(
          'No available USDT codes remaining in inventory for this package.',
          409,
          'NO_CODES_AVAILABLE'
        );
      }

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
        .run(
          order.payment_method,
          order.order_uid,
          order.user_id,
          order.user_code_snapshot,
          nowIso,
          candidate.id
        );

      if (upd.changes !== 1) {
        throw new CryptoPaymentError('Concurrent code delivery conflict.', 409, 'ASSIGN_CONFLICT');
      }

      db.prepare(
        `INSERT INTO package_code_delivery_history
         (code_id, section, package_ref_key, batch_id, action, customer_id, customer_code,
          payment_method, payment_reference, admin_username, details)
         VALUES (?, 'USDT', ?, ?, 'ADMIN_RESOLVED_DELIVERY', ?, ?, ?, ?, ?, ?)`
      ).run(
        candidate.id,
        order.package_ref_key,
        candidate.batch_id,
        order.user_id,
        order.user_code_snapshot,
        order.payment_method,
        order.order_uid,
        input.adminUsername,
        `Admin resolved crypto order ${order.order_uid}: ${cleanNote.slice(0, 140)}`
      );

      replenishPackageCodesIfNeededTx(
        db,
        'USDT',
        order.package_ref_key,
        'WEBSITE_CRYPTO_ADMIN_RESOLVE'
      );

      db.prepare(
        `UPDATE crypto_payment_orders
         SET status = 'CODE DELIVERED',
             delivery_status = 'DELIVERED',
             delivered_code_id = ?,
             delivered_code_snapshot = ?,
             verification_note = ?,
             delivered_at = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`
      ).run(
        candidate.id,
        candidate.code,
        `Resolved by ${input.adminUsername}: ${cleanNote}`,
        nowIso,
        order.id
      );
    } else {
      db.prepare(
        `UPDATE crypto_payment_orders
         SET status = 'PAYMENT FAILED',
             delivery_status = 'RELEASED',
             verification_note = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`
      ).run(`Marked failed by ${input.adminUsername}: ${cleanNote}`, order.id);
    }

    db.prepare(
      `INSERT INTO crypto_manual_resolutions
       (order_id, order_uid, admin_id, admin_username, action, tx_hash, note)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      order.id,
      order.order_uid,
      input.adminId ?? null,
      input.adminUsername,
      input.action,
      order.verified_tx_hash || '',
      cleanNote
    );

    return db
      .prepare('SELECT * FROM crypto_payment_orders WHERE id = ?')
      .get(order.id) as CryptoPaymentOrderRow;
  }).immediate();
}
