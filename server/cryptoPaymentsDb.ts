import crypto from 'crypto';
import type Database from 'better-sqlite3';
import { getDb } from './db.ts';
import { ensureBalanceTables } from './balanceDb.ts';
import {
  computeWebsiteStarsFromUsdt,
  ensurePackageCodesTables,
  getPackageCodeSettings,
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

// Official Tether USD (USDT) TRC20 contract on TRON mainnet
export const TRON_USDT_CONTRACT_BASE58 = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
export const TRON_USDT_CONTRACT_HEX41 = '41a614f803b6fd780986a42c78ec9c7f77e6ded13c';
export const TRON_USDT_DECIMALS = 6;
export const TRON_DEFAULT_REQUIRED_CONFIRMATIONS = 19;

export type CryptoPaymentMethod = 'USDT_TRC20' | 'GRAM_TON';
export type CryptoCurrency = 'USDT' | 'GRAM';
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

export type CryptoFetchFn = typeof safeServerFetch;

export interface CryptoFetchDeps {
  fetchFn?: CryptoFetchFn;
  nowMs?: number;
}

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

export interface CryptoPaymentSettingsPublic {
  usdt_enabled: boolean;
  has_trongrid_api_key: boolean;
  trongrid_api_key_hint: string;
  usdt_wallet_address: string;
  usdt_wallet_hex: string;
  usdt_network: string;
  usdt_contract_address: string;
  usdt_decimals: number;
  usdt_required_confirmations: number;
  usdt_verification_status: string;
  usdt_connection_status: string;
  usdt_last_verified_at: string | null;
  usdt_last_error: string;
  gram_enabled: boolean;
  has_toncenter_api_key: boolean;
  toncenter_api_key_hint: string;
  gram_wallet_address: string;
  gram_wallet_raw: string;
  gram_contract_address: string;
  gram_contract_raw: string;
  gram_contract_verified: boolean;
  gram_verified_decimals: number | null;
  gram_verified_symbol: string;
  gram_verified_name: string;
  gram_network: string;
  gram_verification_status: string;
  gram_connection_status: string;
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
  currency: CryptoCurrency;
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

function getCryptoDb(explicitDb?: Database.Database): Database.Database {
  const db = explicitDb || getDb();
  ensureBalanceTables(db);
  ensurePackageCodesTables(db);
  ensureCryptoPaymentsTables(db);
  return db;
}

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
    CREATE INDEX IF NOT EXISTS idx_crypto_orders_user ON crypto_payment_orders(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_crypto_orders_status ON crypto_payment_orders(status, expires_at);
    CREATE INDEX IF NOT EXISTS idx_crypto_orders_method_amt ON crypto_payment_orders(payment_method, expected_amount_raw, status);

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

  db.prepare(
    `INSERT OR IGNORE INTO crypto_payment_settings (id) VALUES (1)`
  ).run();

  initializedDbs.add(db);
}

// ============================================================
// ADDRESS VALIDATION & CANONICALIZATION (TRON & TON)
// ============================================================

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const BASE58_MAP = new Map<string, number>();
for (let i = 0; i < BASE58_ALPHABET.length; i++) {
  BASE58_MAP.set(BASE58_ALPHABET[i], i);
}

function decodeBase58(input: string): Buffer | null {
  if (!input || !/^[1-9A-HJ-NP-Za-km-z]+$/.test(input)) return null;
  const bytes: number[] = [0];
  for (const ch of input) {
    const val = BASE58_MAP.get(ch);
    if (val === undefined) return null;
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
  for (const ch of input) {
    if (ch !== '1') break;
    bytes.push(0);
  }
  return Buffer.from(bytes.reverse());
}

function encodeBase58(buffer: Buffer): string {
  const digits: number[] = [0];
  for (let i = 0; i < buffer.length; i++) {
    let carry = buffer[i];
    for (let j = 0; j < digits.length; j++) {
      carry += digits[j] << 8;
      digits[j] = carry % 58;
      carry = Math.floor(carry / 58);
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = Math.floor(carry / 58);
    }
  }
  let leadingZeros = '';
  for (let i = 0; i < buffer.length && buffer[i] === 0; i++) {
    leadingZeros += '1';
  }
  return leadingZeros + digits.reverse().map((d) => BASE58_ALPHABET[d]).join('');
}

function doubleSha256(buf: Buffer): Buffer {
  const first = crypto.createHash('sha256').update(buf).digest();
  return crypto.createHash('sha256').update(first).digest();
}

export function validateAndNormalizeTronAddress(
  rawInput: string
): { valid: true; base58: string; hex41: string } | { valid: false; reason: string } {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) {
    return { valid: false, reason: 'TRON address is required.' };
  }

  // Handle hex form 41<40hex> (returned by some TronGrid endpoints) or 0x41<40hex>
  const cleanHex = trimmed.startsWith('0x') || trimmed.startsWith('0X') ? trimmed.slice(2) : trimmed;
  if (/^41[0-9a-fA-F]{40}$/.test(cleanHex)) {
    const payload = Buffer.from(cleanHex.toLowerCase(), 'hex');
    const checksum = doubleSha256(payload).subarray(0, 4);
    const full = Buffer.concat([payload, checksum]);
    const base58 = encodeBase58(full);
    return { valid: true, base58, hex41: cleanHex.toLowerCase() };
  }

  // Handle EVM 20-byte hex from ABI topic logs (32-byte padded or 40-char)
  if (/^[0-9a-fA-F]{40}$/.test(cleanHex)) {
    const payload = Buffer.from(`41${cleanHex.toLowerCase()}`, 'hex');
    const checksum = doubleSha256(payload).subarray(0, 4);
    const base58 = encodeBase58(Buffer.concat([payload, checksum]));
    return { valid: true, base58, hex41: `41${cleanHex.toLowerCase()}` };
  }

  if (!trimmed.startsWith('T') || trimmed.length !== 34) {
    return { valid: false, reason: 'TRON TRC20 address must be a valid 34-character T-address.' };
  }

  const decoded = decodeBase58(trimmed);
  if (!decoded || decoded.length !== 25) {
    return { valid: false, reason: 'Invalid Base58 TRON address encoding.' };
  }
  if (decoded[0] !== 0x41) {
    return { valid: false, reason: 'Invalid TRON mainnet address version byte.' };
  }
  const payload = decoded.subarray(0, 21);
  const providedChecksum = decoded.subarray(21, 25);
  const expectedChecksum = doubleSha256(payload).subarray(0, 4);
  if (!providedChecksum.equals(expectedChecksum)) {
    return { valid: false, reason: 'Invalid TRON address checksum.' };
  }

  return {
    valid: true,
    base58: trimmed,
    hex41: payload.toString('hex').toLowerCase(),
  };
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

export function encodeTonFriendlyAddress(
  rawAddr: string,
  bounceable = true
): string {
  const parts = rawAddr.split(':');
  if (parts.length !== 2 || !/^[0-9a-fA-F]{64}$/.test(parts[1])) {
    return rawAddr;
  }
  const wc = Number(parts[0]);
  if (!Number.isInteger(wc) || wc < -128 || wc > 127) return rawAddr;
  const tag = bounceable ? 0x11 : 0x51;
  const body = Buffer.alloc(34);
  body[0] = tag;
  body.writeInt8(wc, 1);
  Buffer.from(parts[1], 'hex').copy(body, 2);
  const crc = crc16Ccitt(body);
  const full = Buffer.alloc(36);
  body.copy(full, 0);
  full.writeUInt16BE(crc, 34);
  return full.toString('base64url');
}

export function validateAndNormalizeTonAddress(
  rawInput: string
):
  | { valid: true; raw: string; bounceable: string; nonBounceable: string }
  | { valid: false; reason: string } {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) {
    return { valid: false, reason: 'TON address is required.' };
  }

  // Raw format: workchain:64hex (e.g., 0:abc... or -1:abc...)
  const rawMatch = /^(-?\d+):([0-9a-fA-F]{64})$/.exec(trimmed);
  if (rawMatch) {
    const wc = Number(rawMatch[1]);
    if (wc !== 0 && wc !== -1) {
      return { valid: false, reason: 'Unsupported TON workchain.' };
    }
    const rawCanonical = `${wc}:${rawMatch[2].toLowerCase()}`;
    return {
      valid: true,
      raw: rawCanonical,
      bounceable: encodeTonFriendlyAddress(rawCanonical, true),
      nonBounceable: encodeTonFriendlyAddress(rawCanonical, false),
    };
  }

  // User-friendly 48-char base64 or base64url
  const normalizedB64 = trimmed.replace(/-/g, '+').replace(/_/g, '/');
  if (!/^[A-Za-z0-9+/=]{48}$/.test(normalizedB64)) {
    return { valid: false, reason: 'TON address must be valid raw (0:...) or friendly (EQ/UQ...) format.' };
  }

  const buf = Buffer.from(normalizedB64, 'base64');
  if (buf.length !== 36) {
    return { valid: false, reason: 'Invalid TON address byte length.' };
  }

  const tag = buf[0];
  const isTestnet = (tag & 0x80) !== 0;
  if (isTestnet) {
    return { valid: false, reason: 'Testnet TON addresses are not permitted on mainnet.' };
  }
  const baseTag = tag & 0x7f;
  if (baseTag !== 0x11 && baseTag !== 0x51) {
    return { valid: false, reason: 'Unrecognized TON address tag.' };
  }

  const dataPart = buf.subarray(0, 34);
  const providedCrc = buf.readUInt16BE(34);
  const expectedCrc = crc16Ccitt(dataPart);
  if (providedCrc !== expectedCrc) {
    return { valid: false, reason: 'Invalid TON address CRC16 checksum.' };
  }

  const wc = buf.readInt8(1);
  if (wc !== 0 && wc !== -1) {
    return { valid: false, reason: 'Unsupported TON workchain.' };
  }
  const hashHex = buf.subarray(2, 34).toString('hex').toLowerCase();
  const rawCanonical = `${wc}:${hashHex}`;
  return {
    valid: true,
    raw: rawCanonical,
    bounceable: encodeTonFriendlyAddress(rawCanonical, true),
    nonBounceable: encodeTonFriendlyAddress(rawCanonical, false),
  };
}

// ============================================================
// BIGINT TOKEN MATH
// ============================================================

export function decimalStringToBaseUnits(rawValue: string | number, decimals: number): bigint {
  const str = String(rawValue ?? '').trim();
  if (!/^\d+(\.\d+)?$/.test(str)) {
    throw new CryptoPaymentError(`Invalid token decimal amount "${str}".`, 400, 'INVALID_AMOUNT');
  }
  const [wholePart, fracPart = ''] = str.split('.');
  const paddedFrac = (fracPart + '0'.repeat(decimals)).slice(0, decimals);
  const combined = `${wholePart}${paddedFrac}`.replace(/^0+/, '') || '0';
  return BigInt(combined);
}

export function usdToBaseUnits(usdAmount: number, usdPerToken: number, decimals: number): bigint {
  if (!Number.isFinite(usdAmount) || usdAmount <= 0 || !Number.isFinite(usdPerToken) || usdPerToken <= 0) {
    throw new CryptoPaymentError('Invalid conversion amount or exchange rate.', 400, 'INVALID_RATE');
  }
  // Scale USD by 1e6 and rate by 1e12 so fractional micro-rates preserve precision via BigInt
  const usdMicro = BigInt(Math.round(usdAmount * 1_000_000));
  const ratePico = BigInt(Math.round(usdPerToken * 1_000_000_000_000));
  if (ratePico <= 0n) {
    throw new CryptoPaymentError('Exchange rate must be greater than zero.', 400, 'INVALID_RATE');
  }
  const tenPow = 10n ** BigInt(decimals);
  // numerator = usdAmount * 10^decimals = (usdMicro / 1e6) * 10^decimals
  // divided by (ratePico / 1e12) => (usdMicro * tenPow * 1e6) / ratePico
  const numerator = usdMicro * tenPow * 1_000_000n;
  // Round to nearest base unit
  return (numerator + ratePico / 2n) / ratePico;
}

export function formatBaseUnits(rawAmount: bigint | string, decimals: number, minFrac = 2): string {
  const val = typeof rawAmount === 'bigint' ? rawAmount : BigInt(rawAmount || '0');
  if (decimals === 0) return val.toString();
  const s = val.toString().padStart(decimals + 1, '0');
  const intPart = s.slice(0, s.length - decimals);
  const fracFull = s.slice(s.length - decimals);
  let fracTrimmed = fracFull.replace(/0+$/, '');
  if (fracTrimmed.length < minFrac) {
    fracTrimmed = fracFull.slice(0, minFrac);
  }
  return fracTrimmed ? `${intPart}.${fracTrimmed}` : intPart;
}

function generateCryptoOrderUid(): string {
  return `CRP-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
}

function generateCryptoMemo(prefix: 'TR' | 'TG'): string {
  return `ETX-${prefix}-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
}

export function sanitizeTxHashInput(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Accepts 64-char hex (TRON) or base64/base64url/hex TX hash (TON)
  if (!/^[A-Za-z0-9+/=_-]{32,128}$/.test(trimmed)) return null;
  return trimmed;
}

// ============================================================
// SETTINGS MANAGEMENT (NO SECRETS EXPOSED IN READS)
// ============================================================

export function getCryptoPaymentSettingsPublic(
  explicitDb?: Database.Database
): CryptoPaymentSettingsPublic {
  const db = getCryptoDb(explicitDb);
  const row = db
    .prepare('SELECT * FROM crypto_payment_settings WHERE id = 1')
    .get() as Record<string, unknown>;

  const hasTronKey = Boolean(decryptSecret(String(row.trongrid_api_key_enc || '')));
  const hasTonKey = Boolean(decryptSecret(String(row.toncenter_api_key_enc || '')));

  return {
    usdt_enabled: Number(row.usdt_enabled) === 1,
    has_trongrid_api_key: hasTronKey,
    trongrid_api_key_hint: String(row.trongrid_api_key_hint || ''),
    usdt_wallet_address: String(row.usdt_wallet_address || ''),
    usdt_wallet_hex: String(row.usdt_wallet_hex || ''),
    usdt_network: String(row.usdt_network || 'TRON TRC20'),
    usdt_contract_address: String(row.usdt_contract_address || TRON_USDT_CONTRACT_BASE58),
    usdt_decimals: TRON_USDT_DECIMALS,
    usdt_required_confirmations: Number(row.usdt_required_confirmations || TRON_DEFAULT_REQUIRED_CONFIRMATIONS),
    usdt_verification_status: String(row.usdt_verification_status || 'NOT CONFIGURED'),
    usdt_connection_status: String(row.usdt_connection_status || 'NOT_CONNECTED'),
    usdt_last_verified_at: (row.usdt_last_verified_at as string | null) || null,
    usdt_last_error: String(row.usdt_last_error || ''),

    gram_enabled: Number(row.gram_enabled) === 1,
    has_toncenter_api_key: hasTonKey,
    toncenter_api_key_hint: String(row.toncenter_api_key_hint || ''),
    gram_wallet_address: String(row.gram_wallet_address || ''),
    gram_wallet_raw: String(row.gram_wallet_raw || ''),
    gram_contract_address: String(row.gram_contract_address || ''),
    gram_contract_raw: String(row.gram_contract_raw || ''),
    gram_contract_verified: Number(row.gram_contract_verified) === 1,
    gram_verified_decimals:
      row.gram_verified_decimals !== null && row.gram_verified_decimals !== undefined
        ? Number(row.gram_verified_decimals)
        : null,
    gram_verified_symbol: String(row.gram_verified_symbol || ''),
    gram_verified_name: String(row.gram_verified_name || ''),
    gram_network: String(row.gram_network || 'TON'),
    gram_verification_status: String(
      row.gram_verification_status || 'NOT CONFIGURED – VERIFICATION REQUIRED'
    ),
    gram_connection_status: String(row.gram_connection_status || 'NOT_CONNECTED'),
    gram_last_verified_at: (row.gram_last_verified_at as string | null) || null,
    gram_last_error: String(row.gram_last_error || ''),
    updated_at: String(row.updated_at || ''),
  };
}

function getDecryptedTronGridApiKey(db: Database.Database): string {
  const row = db
    .prepare('SELECT trongrid_api_key_enc FROM crypto_payment_settings WHERE id = 1')
    .get() as { trongrid_api_key_enc: string } | undefined;
  return decryptSecret(row?.trongrid_api_key_enc) || '';
}

function getDecryptedTonCenterApiKey(db: Database.Database): string {
  const row = db
    .prepare('SELECT toncenter_api_key_enc FROM crypto_payment_settings WHERE id = 1')
    .get() as { toncenter_api_key_enc: string } | undefined;
  return decryptSecret(row?.toncenter_api_key_enc) || '';
}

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
    .get() as Record<string, unknown>;

  let nextKeyEnc = String(current.trongrid_api_key_enc || '');
  let nextKeyHint = String(current.trongrid_api_key_hint || '');
  if (input.clear_trongrid_api_key) {
    nextKeyEnc = '';
    nextKeyHint = '';
  } else if (typeof input.trongrid_api_key === 'string' && input.trongrid_api_key.trim()) {
    const rawKey = input.trongrid_api_key.trim();
    if (rawKey.length < 12 || rawKey.length > 256 || /[\r\n\x00-\x1f]/.test(rawKey)) {
      throw new CryptoPaymentError(
        'TronGrid API Key must be 12–256 printable characters.',
        400,
        'INVALID_API_KEY'
      );
    }
    nextKeyEnc = encryptSecret(rawKey);
    nextKeyHint = maskSecretHint(rawKey);
  }

  let nextWallet = String(current.usdt_wallet_address || '');
  let nextWalletHex = String(current.usdt_wallet_hex || '');
  let walletChanged = false;
  if (input.usdt_wallet_address !== undefined) {
    const trimmed = String(input.usdt_wallet_address).trim();
    if (!trimmed) {
      nextWallet = '';
      nextWalletHex = '';
      walletChanged = true;
    } else {
      const check = validateAndNormalizeTronAddress(trimmed);
      if (!check.valid) {
        throw new CryptoPaymentError(check.reason, 400, 'INVALID_TRON_WALLET');
      }
      if (check.base58 !== nextWallet) {
        walletChanged = true;
      }
      nextWallet = check.base58;
      nextWalletHex = check.hex41;
    }
  }

  let nextConfs = Number(current.usdt_required_confirmations || TRON_DEFAULT_REQUIRED_CONFIRMATIONS);
  if (input.usdt_required_confirmations !== undefined) {
    const c = Math.trunc(Number(input.usdt_required_confirmations));
    if (!Number.isFinite(c) || c < 1 || c > 100) {
      throw new CryptoPaymentError(
        'Required TRON confirmations must be between 1 and 100.',
        400,
        'INVALID_CONFIRMATIONS'
      );
    }
    nextConfs = c;
  }

  const nextEnabled =
    input.usdt_enabled !== undefined ? Boolean(input.usdt_enabled) : Number(current.usdt_enabled) === 1;
  const hasKey = Boolean(decryptSecret(nextKeyEnc));

  if (nextEnabled && (!nextWallet || !hasKey)) {
    throw new CryptoPaymentError(
      'Cannot enable USDT (TRON TRC20) until both a valid Receiving Wallet Address and TronGrid API Key are configured.',
      400,
      'USDT_NOT_CONFIGURED'
    );
  }

  const nextConnStatus =
    !nextWallet || !hasKey
      ? 'NOT_CONNECTED'
      : walletChanged || (typeof input.trongrid_api_key === 'string' && input.trongrid_api_key.trim())
      ? 'PENDING_TEST'
      : String(current.usdt_connection_status || 'PENDING_TEST');

  const nextVerifStatus =
    !nextWallet || !hasKey
      ? 'NOT CONFIGURED'
      : nextEnabled
      ? 'READY'
      : 'CONFIGURED (DISABLED)';

  db.prepare(
    `UPDATE crypto_payment_settings
     SET usdt_enabled = ?,
         trongrid_api_key_enc = ?,
         trongrid_api_key_hint = ?,
         usdt_wallet_address = ?,
         usdt_wallet_hex = ?,
         usdt_network = 'TRON TRC20',
         usdt_contract_address = ?,
         usdt_required_confirmations = ?,
         usdt_connection_status = ?,
         usdt_verification_status = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = 1`
  ).run(
    nextEnabled ? 1 : 0,
    nextKeyEnc,
    nextKeyHint,
    nextWallet,
    nextWalletHex,
    TRON_USDT_CONTRACT_BASE58,
    nextConfs,
    nextConnStatus,
    nextVerifStatus
  );

  return getCryptoPaymentSettingsPublic(db);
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
    .get() as Record<string, unknown>;

  let nextKeyEnc = String(current.toncenter_api_key_enc || '');
  let nextKeyHint = String(current.toncenter_api_key_hint || '');
  if (input.clear_toncenter_api_key) {
    nextKeyEnc = '';
    nextKeyHint = '';
  } else if (typeof input.toncenter_api_key === 'string' && input.toncenter_api_key.trim()) {
    const rawKey = input.toncenter_api_key.trim();
    if (rawKey.length < 12 || rawKey.length > 256 || /[\r\n\x00-\x1f]/.test(rawKey)) {
      throw new CryptoPaymentError(
        'TON Center API Key must be 12–256 printable characters.',
        400,
        'INVALID_API_KEY'
      );
    }
    nextKeyEnc = encryptSecret(rawKey);
    nextKeyHint = maskSecretHint(rawKey);
  }

  let nextWallet = String(current.gram_wallet_address || '');
  let nextWalletRaw = String(current.gram_wallet_raw || '');
  if (input.gram_wallet_address !== undefined) {
    const trimmed = String(input.gram_wallet_address).trim();
    if (!trimmed) {
      nextWallet = '';
      nextWalletRaw = '';
    } else {
      const check = validateAndNormalizeTonAddress(trimmed);
      if (!check.valid) {
        throw new CryptoPaymentError(check.reason, 400, 'INVALID_TON_WALLET');
      }
      nextWallet = check.nonBounceable;
      nextWalletRaw = check.raw;
    }
  }

  let nextContract = String(current.gram_contract_address || '');
  let nextContractRaw = String(current.gram_contract_raw || '');
  let contractChanged = false;
  if (input.gram_contract_address !== undefined) {
    const trimmed = String(input.gram_contract_address).trim();
    if (!trimmed) {
      if (nextContract !== '') contractChanged = true;
      nextContract = '';
      nextContractRaw = '';
    } else {
      const check = validateAndNormalizeTonAddress(trimmed);
      if (!check.valid) {
        throw new CryptoPaymentError(
          `Invalid GRAM Token Contract Address: ${check.reason}`,
          400,
          'INVALID_GRAM_CONTRACT'
        );
      }
      if (check.raw !== nextContractRaw) {
        contractChanged = true;
      }
      nextContract = check.bounceable;
      nextContractRaw = check.raw;
    }
  }

  // NEVER mark GRAM contract verified if the contract changed or was cleared!
  const contractVerified = contractChanged ? false : Number(current.gram_contract_verified) === 1;
  const verifiedDecimals = contractChanged
    ? null
    : current.gram_verified_decimals !== null && current.gram_verified_decimals !== undefined
    ? Number(current.gram_verified_decimals)
    : null;
  const verifiedSymbol = contractChanged ? '' : String(current.gram_verified_symbol || '');
  const verifiedName = contractChanged ? '' : String(current.gram_verified_name || '');

  const hasKey = Boolean(decryptSecret(nextKeyEnc));
  let nextEnabled =
    input.gram_enabled !== undefined ? Boolean(input.gram_enabled) : Number(current.gram_enabled) === 1;

  if (contractChanged && input.gram_enabled !== true) {
    nextEnabled = false;
  }

  if (nextEnabled) {
    if (!nextWallet || !hasKey || !nextContractRaw) {
      throw new CryptoPaymentError(
        'Cannot enable GRAM (TON) until Receiving Wallet, TON Center API Key, and GRAM Token Contract Address are configured and verified.',
        400,
        'GRAM_NOT_CONFIGURED'
      );
    }
    if (!contractVerified || verifiedDecimals === null) {
      throw new CryptoPaymentError(
        'NOT CONFIGURED – VERIFICATION REQUIRED: Click "TEST API CONNECTION" first to verify the GRAM Jetton Master contract and decimals via TON Center.',
        400,
        'GRAM_VERIFICATION_REQUIRED'
      );
    }
  }

  const nextVerifStatus =
    !contractVerified || verifiedDecimals === null || !nextWallet || !hasKey
      ? 'NOT CONFIGURED – VERIFICATION REQUIRED'
      : nextEnabled
      ? 'VERIFIED & ACTIVE'
      : 'VERIFIED (DISABLED)';

  const nextConnStatus = contractChanged
    ? 'NOT_CONNECTED'
    : !nextWallet || !hasKey || !nextContractRaw
    ? 'NOT_CONNECTED'
    : String(current.gram_connection_status || 'NOT_CONNECTED');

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
         gram_network = 'TON',
         gram_verification_status = ?,
         gram_connection_status = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = 1`
  ).run(
    nextEnabled ? 1 : 0,
    nextKeyEnc,
    nextKeyHint,
    nextWallet,
    nextWalletRaw,
    nextContract,
    nextContractRaw,
    contractVerified ? 1 : 0,
    verifiedDecimals,
    verifiedSymbol,
    verifiedName,
    nextVerifStatus,
    nextConnStatus
  );

  return getCryptoPaymentSettingsPublic(db);
}

// ============================================================
// LIVE PROVIDER CONNECTION & CONTRACT VERIFICATION
// ============================================================

export async function testTronGridConnection(
  explicitDb?: Database.Database,
  deps?: CryptoFetchDeps
): Promise<{ connected: boolean; settings: CryptoPaymentSettingsPublic; message: string }> {
  const db = getCryptoDb(explicitDb);
  const fetchFn = deps?.fetchFn || safeServerFetch;
  const pub = getCryptoPaymentSettingsPublic(db);
  const apiKey = getDecryptedTronGridApiKey(db);

  if (!pub.usdt_wallet_address || !apiKey) {
    const err = 'TronGrid API Key and USDT Receiving Wallet Address are both required before testing.';
    db.prepare(
      `UPDATE crypto_payment_settings
       SET usdt_connection_status = 'ERROR', usdt_last_error = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = 1`
    ).run(err);
    return { connected: false, settings: getCryptoPaymentSettingsPublic(db), message: err };
  }

  try {
    const accountUrl = `https://api.trongrid.io/v1/accounts/${encodeURIComponent(pub.usdt_wallet_address)}`;
    const trc20Url = `https://api.trongrid.io/v1/accounts/${encodeURIComponent(
      pub.usdt_wallet_address
    )}/transactions/trc20?limit=1&contract_address=${TRON_USDT_CONTRACT_BASE58}`;

    const [accRes, trc20Res] = await Promise.all([
      fetchFn(accountUrl, {
        method: 'GET',
        headers: { 'TRON-PRO-API-KEY': apiKey, Accept: 'application/json' },
        allowedHosts: ['api.trongrid.io'],
        requireHttps: true,
        timeoutMs: 10_000,
      }),
      fetchFn(trc20Url, {
        method: 'GET',
        headers: { 'TRON-PRO-API-KEY': apiKey, Accept: 'application/json' },
        allowedHosts: ['api.trongrid.io'],
        requireHttps: true,
        timeoutMs: 10_000,
      }),
    ]);

    if (!accRes.ok || !trc20Res.ok) {
      const code = !accRes.ok ? accRes.status : trc20Res.status;
      const errMsg = `TronGrid returned HTTP ${code}. Please verify your TronGrid API Key.`;
      db.prepare(
        `UPDATE crypto_payment_settings
         SET usdt_connection_status = 'ERROR', usdt_last_error = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = 1`
      ).run(errMsg);
      return { connected: false, settings: getCryptoPaymentSettingsPublic(db), message: errMsg };
    }

    const parsed = JSON.parse(trc20Res.bodyText || '{}') as { success?: boolean; error?: string };
    if (parsed.success === false) {
      const errMsg = String(parsed.error || 'TronGrid rejected the API request.');
      db.prepare(
        `UPDATE crypto_payment_settings
         SET usdt_connection_status = 'ERROR', usdt_last_error = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = 1`
      ).run(errMsg.slice(0, 300));
      return { connected: false, settings: getCryptoPaymentSettingsPublic(db), message: errMsg };
    }

    const nowIso = new Date(deps?.nowMs || Date.now()).toISOString();
    const verifStatus = pub.usdt_enabled ? 'READY' : 'VERIFIED (DISABLED)';
    db.prepare(
      `UPDATE crypto_payment_settings
       SET usdt_connection_status = 'CONNECTED',
           usdt_verification_status = ?,
           usdt_last_verified_at = ?,
           usdt_last_error = '',
           updated_at = CURRENT_TIMESTAMP
       WHERE id = 1`
    ).run(verifStatus, nowIso);

    return {
      connected: true,
      settings: getCryptoPaymentSettingsPublic(db),
      message: 'TronGrid API and USDT TRC20 receiving wallet verified successfully.',
    };
  } catch (err) {
    const msg =
      err instanceof SsrfBlockedError
        ? err.message
        : err instanceof Error
        ? err.message
        : 'Unable to reach TronGrid API.';
    db.prepare(
      `UPDATE crypto_payment_settings
       SET usdt_connection_status = 'ERROR', usdt_last_error = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = 1`
    ).run(msg.slice(0, 300));
    return { connected: false, settings: getCryptoPaymentSettingsPublic(db), message: msg };
  }
}

export async function testTonCenterAndVerifyGramContract(
  explicitDb?: Database.Database,
  deps?: CryptoFetchDeps
): Promise<{ connected: boolean; settings: CryptoPaymentSettingsPublic; message: string }> {
  const db = getCryptoDb(explicitDb);
  const fetchFn = deps?.fetchFn || safeServerFetch;
  const pub = getCryptoPaymentSettingsPublic(db);
  const apiKey = getDecryptedTonCenterApiKey(db);

  if (!pub.gram_wallet_raw || !pub.gram_contract_raw || !apiKey) {
    const err =
      'NOT CONFIGURED – VERIFICATION REQUIRED: TON Center API Key, GRAM Receiving Wallet, and GRAM Token Contract Address are all required.';
    db.prepare(
      `UPDATE crypto_payment_settings
       SET gram_connection_status = 'ERROR',
           gram_verification_status = 'NOT CONFIGURED – VERIFICATION REQUIRED',
           gram_contract_verified = 0,
           gram_last_error = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = 1`
    ).run(err.slice(0, 300));
    return { connected: false, settings: getCryptoPaymentSettingsPublic(db), message: err };
  }

  try {
    const masterUrl = `https://toncenter.com/api/v3/jetton/masters?address=${encodeURIComponent(
      pub.gram_contract_raw
    )}&limit=1`;
    const walletUrl = `https://toncenter.com/api/v3/accountStates?address=${encodeURIComponent(
      pub.gram_wallet_raw
    )}`;

    const [masterRes, walletRes] = await Promise.all([
      fetchFn(masterUrl, {
        method: 'GET',
        headers: { 'X-API-Key': apiKey, Accept: 'application/json' },
        allowedHosts: ['toncenter.com'],
        requireHttps: true,
        timeoutMs: 12_000,
      }),
      fetchFn(walletUrl, {
        method: 'GET',
        headers: { 'X-API-Key': apiKey, Accept: 'application/json' },
        allowedHosts: ['toncenter.com'],
        requireHttps: true,
        timeoutMs: 12_000,
      }),
    ]);

    if (!masterRes.ok || !walletRes.ok) {
      const code = !masterRes.ok ? masterRes.status : walletRes.status;
      const errMsg = `TON Center API returned HTTP ${code}. Please verify your TON Center API Key.`;
      db.prepare(
        `UPDATE crypto_payment_settings
         SET gram_connection_status = 'ERROR',
             gram_contract_verified = 0,
             gram_verification_status = 'NOT CONFIGURED – VERIFICATION REQUIRED',
             gram_enabled = 0,
             gram_last_error = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = 1`
      ).run(errMsg);
      return { connected: false, settings: getCryptoPaymentSettingsPublic(db), message: errMsg };
    }

    const masterJson = JSON.parse(masterRes.bodyText || '{}') as {
      jetton_masters?: Array<{
        address?: string;
        total_supply?: string;
        jetton_content?: {
          decimals?: string | number;
          symbol?: string;
          name?: string;
        };
      }>;
      metadata?: Record<
        string,
        {
          token_info?: Array<{
            type?: string;
            name?: string;
            symbol?: string;
            extra?: { decimals?: string | number };
          }>;
        }
      >;
    };

    const master = masterJson.jetton_masters?.[0];
    if (!master || !master.address) {
      const errMsg =
        'GRAM Token Contract Address could not be verified as an active TON Jetton Master on TON Center.';
      db.prepare(
        `UPDATE crypto_payment_settings
         SET gram_connection_status = 'ERROR',
             gram_contract_verified = 0,
             gram_verification_status = 'NOT CONFIGURED – VERIFICATION REQUIRED',
             gram_enabled = 0,
             gram_last_error = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = 1`
      ).run(errMsg);
      return { connected: false, settings: getCryptoPaymentSettingsPublic(db), message: errMsg };
    }

    const masterNorm = validateAndNormalizeTonAddress(master.address);
    if (!masterNorm.valid || masterNorm.raw !== pub.gram_contract_raw.toLowerCase()) {
      const errMsg = 'TON Center Jetton Master address did not match the configured GRAM contract.';
      db.prepare(
        `UPDATE crypto_payment_settings
         SET gram_connection_status = 'ERROR',
             gram_contract_verified = 0,
             gram_verification_status = 'NOT CONFIGURED – VERIFICATION REQUIRED',
             gram_enabled = 0,
             gram_last_error = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = 1`
      ).run(errMsg);
      return { connected: false, settings: getCryptoPaymentSettingsPublic(db), message: errMsg };
    }

    // Extract decimals & symbol from TON Center v3 jetton_content OR metadata[addr].token_info
    const upperRaw = masterNorm.raw.toUpperCase();
    const metaEntry =
      masterJson.metadata?.[master.address] ||
      masterJson.metadata?.[masterNorm.raw] ||
      masterJson.metadata?.[upperRaw];
    const tokenInfo = metaEntry?.token_info?.find((t) => t.type === 'jetton_masters') || metaEntry?.token_info?.[0];

    const rawDecimals =
      master.jetton_content?.decimals !== undefined
        ? master.jetton_content.decimals
        : tokenInfo?.extra?.decimals;
    const parsedDecimals = Number(rawDecimals);
    if (!Number.isInteger(parsedDecimals) || parsedDecimals < 0 || parsedDecimals > 18) {
      const errMsg =
        'Unable to determine verified Jetton decimals from TON Center metadata. Keeping GRAM disabled for safety.';
      db.prepare(
        `UPDATE crypto_payment_settings
         SET gram_connection_status = 'ERROR',
             gram_contract_verified = 0,
             gram_verification_status = 'NOT CONFIGURED – VERIFICATION REQUIRED',
             gram_enabled = 0,
             gram_last_error = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = 1`
      ).run(errMsg);
      return { connected: false, settings: getCryptoPaymentSettingsPublic(db), message: errMsg };
    }

    const symbol = String(
      master.jetton_content?.symbol || tokenInfo?.symbol || ''
    )
      .trim()
      .slice(0, 32);
    const name = String(master.jetton_content?.name || tokenInfo?.name || '')
      .trim()
      .slice(0, 80);

    const nowIso = new Date(deps?.nowMs || Date.now()).toISOString();
    const nextVerifStatus = pub.gram_enabled ? 'VERIFIED & ACTIVE' : 'VERIFIED (DISABLED)';

    db.prepare(
      `UPDATE crypto_payment_settings
       SET gram_contract_verified = 1,
           gram_verified_decimals = ?,
           gram_verified_symbol = ?,
           gram_verified_name = ?,
           gram_connection_status = 'CONNECTED',
           gram_verification_status = ?,
           gram_last_verified_at = ?,
           gram_last_error = '',
           updated_at = CURRENT_TIMESTAMP
       WHERE id = 1`
    ).run(parsedDecimals, symbol || 'GRAM', name || 'GRAM Jetton', nextVerifStatus, nowIso);

    return {
      connected: true,
      settings: getCryptoPaymentSettingsPublic(db),
      message: `TON Center connected & Jetton contract verified (${symbol || 'GRAM'}, ${parsedDecimals} decimals).`,
    };
  } catch (err) {
    const msg =
      err instanceof SsrfBlockedError
        ? err.message
        : err instanceof Error
        ? err.message
        : 'Unable to reach TON Center API.';
    db.prepare(
      `UPDATE crypto_payment_settings
       SET gram_connection_status = 'ERROR',
           gram_contract_verified = 0,
           gram_verification_status = 'NOT CONFIGURED – VERIFICATION REQUIRED',
           gram_enabled = 0,
           gram_last_error = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = 1`
    ).run(msg.slice(0, 300));
    return { connected: false, settings: getCryptoPaymentSettingsPublic(db), message: msg };
  }
}

// ============================================================
// LIVE EXCHANGE RATE LOOKUP (SERVER-SIDE ONLY, CONTRACT-KEYED)
// ============================================================

export async function fetchLiveGramUsdRate(
  contractBounceableOrRaw: string,
  deps?: CryptoFetchDeps
): Promise<{ priceUsd: number; source: string; fetchedAt: string }> {
  const norm = validateAndNormalizeTonAddress(contractBounceableOrRaw);
  if (!norm.valid) {
    throw new CryptoPaymentError('Verified GRAM token contract is required for exchange rate lookup.', 400);
  }
  const fetchFn = deps?.fetchFn || safeServerFetch;
  const nowIso = new Date(deps?.nowMs || Date.now()).toISOString();

  const validateRate = (val: unknown): number | null => {
    const n = Number(val);
    if (!Number.isFinite(n) || n <= 0 || n > 100_000) return null;
    return n;
  };

  // Provider 1: STON.fi DEX API keyed by exact Jetton Master contract address
  try {
    const res = await fetchFn(
      `https://api.ston.fi/v1/assets/${encodeURIComponent(norm.bounceable)}`,
      {
        method: 'GET',
        headers: { Accept: 'application/json' },
        allowedHosts: ['api.ston.fi'],
        requireHttps: true,
        timeoutMs: 6000,
      }
    );
    if (res.ok) {
      const json = JSON.parse(res.bodyText || '{}') as {
        asset?: { dex_price_usd?: string | number; dex_usd_price?: string | number; contract_address?: string };
      };
      const returnedAddr = json.asset?.contract_address
        ? validateAndNormalizeTonAddress(json.asset.contract_address)
        : null;
      if (!returnedAddr || (returnedAddr.valid && returnedAddr.raw === norm.raw)) {
        const price = validateRate(json.asset?.dex_price_usd ?? json.asset?.dex_usd_price);
        if (price !== null) {
          return { priceUsd: price, source: 'STON.fi', fetchedAt: nowIso };
        }
      }
    }
  } catch {
    // Fallback to next verified provider
  }

  // Provider 2: GeckoTerminal TON token API keyed by exact Jetton contract
  for (const addrCandidate of [norm.bounceable, norm.raw]) {
    try {
      const res = await fetchFn(
        `https://api.geckoterminal.com/api/v2/networks/ton/tokens/${encodeURIComponent(addrCandidate)}`,
        {
          method: 'GET',
          headers: { Accept: 'application/json' },
          allowedHosts: ['api.geckoterminal.com'],
          requireHttps: true,
          timeoutMs: 6000,
        }
      );
      if (res.ok) {
        const json = JSON.parse(res.bodyText || '{}') as {
          data?: { attributes?: { price_usd?: string | number; address?: string } };
        };
        const price = validateRate(json.data?.attributes?.price_usd);
        if (price !== null) {
          return { priceUsd: price, source: 'GeckoTerminal', fetchedAt: nowIso };
        }
      }
    } catch {
      // Fallback
    }
  }

  // Provider 3: CoinGecko contract-keyed TON token price API
  for (const addrCandidate of [norm.bounceable, norm.raw]) {
    try {
      const res = await fetchFn(
        `https://api.coingecko.com/api/v3/simple/token_price/ton?contract_addresses=${encodeURIComponent(
          addrCandidate
        )}&vs_currencies=usd`,
        {
          method: 'GET',
          headers: { Accept: 'application/json' },
          allowedHosts: ['api.coingecko.com'],
          requireHttps: true,
          timeoutMs: 6000,
        }
      );
      if (res.ok) {
        const json = JSON.parse(res.bodyText || '{}') as Record<string, { usd?: number }>;
        const entry =
          json[addrCandidate] ||
          json[addrCandidate.toLowerCase()] ||
          json[norm.bounceable] ||
          json[norm.raw];
        const price = validateRate(entry?.usd);
        if (price !== null) {
          return { priceUsd: price, source: 'CoinGecko', fetchedAt: nowIso };
        }
      }
    } catch {
      // Fallback
    }
  }

  throw new CryptoPaymentError(
    'Unable to retrieve a reliable live GRAM/USD market rate right now. Please try again shortly or use another payment method.',
    503,
    'GRAM_RATE_UNAVAILABLE'
  );
}

// ============================================================
// INVENTORY RESERVATION & EXPIRATION MAINTENANCE
// ============================================================

export function releaseExpiredCryptoOrders(
  explicitDb?: Database.Database,
  nowMs?: number
): number {
  const db = getCryptoDb(explicitDb);
  const nowIso = new Date(nowMs || Date.now()).toISOString();

  const tx = db.transaction(() => {
    const expiredOrders = db
      .prepare(
        `SELECT id, order_uid, package_ref_key, delivered_code_id
         FROM crypto_payment_orders
         WHERE status IN ('PENDING PAYMENT', 'VERIFYING PAYMENT')
           AND expires_at <= ?`
      )
      .all(nowIso) as Array<{
      id: number;
      order_uid: string;
      package_ref_key: string;
      delivered_code_id: number | null;
    }>;

    let releasedCount = 0;
    for (const ord of expiredOrders) {
      const res = db
        .prepare(
          `UPDATE crypto_payment_orders
           SET status = 'EXPIRED',
               delivery_status = CASE WHEN delivery_status = 'RESERVED' THEN 'RELEASED' ELSE delivery_status END,
               verification_note = CASE
                 WHEN verification_note = '' THEN 'Order expired without verified payment.'
                 ELSE verification_note
               END,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND status IN ('PENDING PAYMENT', 'VERIFYING PAYMENT')`
        )
        .run(ord.id);

      if (res.changes === 1) {
        releasedCount += 1;
        // Release any reserved package_codes back to AVAILABLE
        const codeUpd = db
          .prepare(
            `UPDATE package_codes
             SET status = 'AVAILABLE',
                 payment_method = '',
                 payment_reference = '',
                 assigned_customer_id = NULL,
                 assigned_customer_code = '',
                 reserved_at = NULL,
                 updated_at = CURRENT_TIMESTAMP
             WHERE section = 'USDT'
               AND payment_reference = ?
               AND status = 'RESERVED'`
          )
          .run(ord.order_uid);

        if (codeUpd.changes > 0) {
          db.prepare(
            `INSERT INTO package_code_delivery_history
             (code_id, section, package_ref_key, action, payment_reference, details)
             VALUES (?, 'USDT', ?, 'RESERVATION_RELEASED', ?, ?)`
          ).run(
            ord.delivered_code_id,
            ord.package_ref_key,
            ord.order_uid,
            `Released reserved code back to AVAILABLE after crypto order ${ord.order_uid} expired.`
          );
        }
      }
    }

    return releasedCount;
  });

  return tx.immediate();
}

export interface CustomerCryptoOptionsResponse {
  methods: Array<{
    key: CryptoPaymentMethod;
    label: string;
    currency: CryptoCurrency;
    network: string;
    decimals: number;
    enabled: boolean;
  }>;
  packages: Array<
    UsdtPackageRow & {
      computed_website_stars: number;
      available_codes_count: number;
      in_stock: boolean;
    }
  >;
}

export function getCustomerCryptoAvailability(
  explicitDb?: Database.Database,
  nowMs?: number
): CustomerCryptoOptionsResponse {
  const db = getCryptoDb(explicitDb);
  releaseExpiredCryptoOrders(db, nowMs);

  const pub = getCryptoPaymentSettingsPublic(db);
  const pkgSettings = getPackageCodeSettings(db);

  const methods: CustomerCryptoOptionsResponse['methods'] = [];
  if (pub.usdt_enabled && pub.usdt_wallet_address && pub.has_trongrid_api_key) {
    methods.push({
      key: 'USDT_TRC20',
      label: 'USDT – TRON TRC20',
      currency: 'USDT',
      network: 'TRON TRC20',
      decimals: TRON_USDT_DECIMALS,
      enabled: true,
    });
  }
  if (
    pub.gram_enabled &&
    pub.gram_contract_verified &&
    pub.gram_verified_decimals !== null &&
    pub.gram_wallet_raw &&
    pub.has_toncenter_api_key
  ) {
    methods.push({
      key: 'GRAM_TON',
      label: 'GRAM – TON',
      currency: 'GRAM',
      network: 'TON',
      decimals: pub.gram_verified_decimals,
      enabled: true,
    });
  }

  const pkgs = db
    .prepare(
      `SELECT u.*,
        (SELECT COUNT(*)
         FROM package_codes c
         WHERE c.section = 'USDT'
           AND c.package_ref_key = CAST(u.id AS TEXT)
           AND c.status = 'AVAILABLE') AS available_codes_count
       FROM usdt_packages u
       WHERE u.is_active = 1
       ORDER BY u.sort_order ASC, u.usdt_amount ASC, u.id ASC`
    )
    .all() as Array<UsdtPackageRow & { available_codes_count: number }>;

  return {
    methods,
    packages: pkgs.map((p) => ({
      ...p,
      available_codes_count: Number(p.available_codes_count || 0),
      in_stock: Number(p.available_codes_count || 0) > 0,
      computed_website_stars: computeWebsiteStarsFromUsdt(
        p.usdt_amount,
        pkgSettings.stars_unit_amount,
        pkgSettings.usd_per_stars_unit,
        pkgSettings.usdt_rounding_mode
      ),
    })),
  };
}

// ============================================================
// ORDER CREATION (SERVER-SIDE RATE, STOCK CHECK, RESERVATION)
// ============================================================

export async function createCryptoPaymentOrder(
  input: {
    userId: number;
    userCode: string;
    username: string;
    packageId: number;
    paymentMethod: CryptoPaymentMethod;
    expectedSenderAddress?: string;
  },
  explicitDb?: Database.Database,
  deps?: CryptoFetchDeps
): Promise<CryptoPaymentOrderRow> {
  const db = getCryptoDb(explicitDb);
  const nowMs = deps?.nowMs || Date.now();
  releaseExpiredCryptoOrders(db, nowMs);

  const pub = getCryptoPaymentSettingsPublic(db);
  const pkgSettings = getPackageCodeSettings(db);

  if (input.paymentMethod !== 'USDT_TRC20' && input.paymentMethod !== 'GRAM_TON') {
    throw new CryptoPaymentError('Unsupported cryptocurrency payment method.', 400, 'INVALID_METHOD');
  }

  let validatedSender = '';
  if (input.expectedSenderAddress && input.expectedSenderAddress.trim()) {
    if (input.paymentMethod === 'USDT_TRC20') {
      const check = validateAndNormalizeTronAddress(input.expectedSenderAddress.trim());
      if (!check.valid) {
        throw new CryptoPaymentError(
          `Invalid sender wallet address: ${check.reason}`,
          400,
          'INVALID_SENDER_ADDRESS'
        );
      }
      validatedSender = check.hex41;
    } else {
      const check = validateAndNormalizeTonAddress(input.expectedSenderAddress.trim());
      if (!check.valid) {
        throw new CryptoPaymentError(
          `Invalid sender wallet address: ${check.reason}`,
          400,
          'INVALID_SENDER_ADDRESS'
        );
      }
      validatedSender = check.raw;
    }
  }

  // Validate method enabled & configured
  if (input.paymentMethod === 'USDT_TRC20') {
    if (!pub.usdt_enabled || !pub.usdt_wallet_address || !pub.has_trongrid_api_key) {
      throw new CryptoPaymentError(
        'USDT (TRON TRC20) payments are not currently enabled or configured.',
        503,
        'PAYMENT_METHOD_UNAVAILABLE'
      );
    }
  } else {
    if (
      !pub.gram_enabled ||
      !pub.gram_contract_verified ||
      pub.gram_verified_decimals === null ||
      !pub.gram_wallet_raw ||
      !pub.has_toncenter_api_key
    ) {
      throw new CryptoPaymentError(
        'GRAM (TON) payments are currently NOT CONFIGURED – VERIFICATION REQUIRED.',
        503,
        'GRAM_VERIFICATION_REQUIRED'
      );
    }
  }

  // Look up active USD package before external rate call
  const pkgPrecheck = db
    .prepare('SELECT * FROM usdt_packages WHERE id = ? AND is_active = 1')
    .get(input.packageId) as UsdtPackageRow | undefined;
  if (!pkgPrecheck) {
    throw new CryptoPaymentError('Selected cryptocurrency package was not found or is inactive.', 404, 'PACKAGE_NOT_FOUND');
  }

  // Pre-check available codes before hitting rate API (atomic check also repeats inside tx!)
  const preStock = db
    .prepare(
      `SELECT COUNT(*) as cnt FROM package_codes
       WHERE section = 'USDT' AND package_ref_key = ? AND status = 'AVAILABLE'`
    )
    .get(String(pkgPrecheck.id)) as { cnt: number };
  if (preStock.cnt <= 0) {
    throw new CryptoPaymentError(
      'OUT OF STOCK: There are currently no available codes for this package. Please try again later.',
      409,
      'OUT_OF_STOCK'
    );
  }

  // Compute exact expected amount using BigInt + verified decimals
  let currency: CryptoCurrency;
  let network: string;
  let tokenContractAddress: string;
  let tokenContractRaw: string;
  let receivingWalletAddress: string;
  let receivingWalletCanonical: string;
  let tokenDecimals: number;
  let expectedAmountRawBig: bigint;
  let expectedAmountDisplay: string;
  let exchangeRateUsd: number;
  let exchangeRateSource: string;
  let exchangeRateFetchedAt: string | null;
  let quoteExpiresAt: string | null;
  let expiresAt: string;

  if (input.paymentMethod === 'USDT_TRC20') {
    currency = 'USDT';
    network = 'TRON TRC20';
    tokenContractAddress = TRON_USDT_CONTRACT_BASE58;
    tokenContractRaw = TRON_USDT_CONTRACT_HEX41;
    receivingWalletAddress = pub.usdt_wallet_address;
    receivingWalletCanonical = pub.usdt_wallet_hex;
    tokenDecimals = TRON_USDT_DECIMALS;
    expectedAmountRawBig = decimalStringToBaseUnits(pkgPrecheck.usdt_amount.toFixed(2), TRON_USDT_DECIMALS);
    expectedAmountDisplay = formatBaseUnits(expectedAmountRawBig, TRON_USDT_DECIMALS, 2);
    exchangeRateUsd = 1.0;
    exchangeRateSource = 'USD_PEGGED';
    exchangeRateFetchedAt = new Date(nowMs).toISOString();
    expiresAt = new Date(nowMs + 25 * 60_000).toISOString();
    quoteExpiresAt = expiresAt;
  } else {
    const rate = await fetchLiveGramUsdRate(pub.gram_contract_address || pub.gram_contract_raw, deps);
    currency = 'GRAM';
    network = 'TON';
    tokenContractAddress = pub.gram_contract_address;
    tokenContractRaw = pub.gram_contract_raw;
    receivingWalletAddress = pub.gram_wallet_address;
    receivingWalletCanonical = pub.gram_wallet_raw;
    tokenDecimals = pub.gram_verified_decimals!;
    expectedAmountRawBig = usdToBaseUnits(pkgPrecheck.usdt_amount, rate.priceUsd, tokenDecimals);
    if (expectedAmountRawBig <= 0n) {
      throw new CryptoPaymentError('Calculated GRAM payment amount was zero.', 503, 'GRAM_RATE_UNAVAILABLE');
    }
    expectedAmountDisplay = formatBaseUnits(expectedAmountRawBig, tokenDecimals, Math.min(4, tokenDecimals));
    exchangeRateUsd = rate.priceUsd;
    exchangeRateSource = rate.source;
    exchangeRateFetchedAt = rate.fetchedAt;
    // Short quote window (15 min) protects against volatility
    quoteExpiresAt = new Date(nowMs + 15 * 60_000).toISOString();
    expiresAt = quoteExpiresAt;
  }

  const createdOrder = db.transaction(() => {
    releaseExpiredCryptoOrders(db, nowMs);

    const openOrdersCount = (
      db
        .prepare(
          `SELECT COUNT(*) as cnt FROM crypto_payment_orders
           WHERE user_id = ? AND status IN ('PENDING PAYMENT', 'VERIFYING PAYMENT')`
        )
        .get(input.userId) as { cnt: number }
    ).cnt;
    if (openOrdersCount >= 5) {
      throw new CryptoPaymentError(
        'You already have 5 active pending crypto orders. Please complete or wait for existing orders to expire before creating another.',
        429,
        'TOO_MANY_PENDING_ORDERS'
      );
    }

    const pkg = db
      .prepare('SELECT * FROM usdt_packages WHERE id = ? AND is_active = 1')
      .get(input.packageId) as UsdtPackageRow | undefined;
    if (!pkg) {
      throw new CryptoPaymentError('Selected package is no longer active.', 404, 'PACKAGE_NOT_FOUND');
    }

    const refKey = String(pkg.id);
    const codeCandidate = db
      .prepare(
        `SELECT * FROM package_codes
         WHERE section = 'USDT' AND package_ref_key = ? AND status = 'AVAILABLE'
         ORDER BY id ASC LIMIT 1`
      )
      .get(refKey) as PackageCodeRow | undefined;

    if (!codeCandidate) {
      throw new CryptoPaymentError(
        'OUT OF STOCK: There are currently no available codes for this package. Please try again later.',
        409,
        'OUT_OF_STOCK'
      );
    }

    const orderUid = generateCryptoOrderUid();
    const memo = generateCryptoMemo(currency === 'USDT' ? 'TR' : 'TG');
    const nowIso = new Date(nowMs).toISOString();
    const creditedStars = computeWebsiteStarsFromUsdt(
      pkg.usdt_amount,
      pkgSettings.stars_unit_amount,
      pkgSettings.usd_per_stars_unit,
      pkgSettings.usdt_rounding_mode
    );

    const reserveUpd = db
      .prepare(
        `UPDATE package_codes
         SET status = 'RESERVED',
             payment_method = ?,
             payment_reference = ?,
             assigned_customer_id = ?,
             assigned_customer_code = ?,
             reserved_at = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status = 'AVAILABLE'`
      )
      .run(
        input.paymentMethod,
        orderUid,
        input.userId,
        input.userCode,
        nowIso,
        codeCandidate.id
      );

    if (reserveUpd.changes !== 1) {
      throw new CryptoPaymentError(
        'OUT OF STOCK: Another customer just reserved the last available code. Please try again later.',
        409,
        'OUT_OF_STOCK'
      );
    }

    const ins = db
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
          exchange_rate_usd, exchange_rate_source, exchange_rate_fetched_at,
          quote_expires_at, status, delivery_status, delivered_code_id,
          created_at, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING PAYMENT', 'RESERVED', ?, ?, ?)`
      )
      .run(
        orderUid,
        input.userId,
        input.userCode,
        input.username,
        pkg.id,
        refKey,
        pkg.name,
        pkg.usdt_amount,
        creditedStars,
        input.paymentMethod,
        currency,
        network,
        tokenContractAddress,
        tokenContractRaw,
        receivingWalletAddress,
        receivingWalletCanonical,
        validatedSender,
        memo,
        expectedAmountDisplay,
        expectedAmountRawBig.toString(),
        tokenDecimals,
        exchangeRateUsd,
        exchangeRateSource,
        exchangeRateFetchedAt,
        quoteExpiresAt,
        codeCandidate.id,
        nowIso,
        expiresAt
      );

    const newOrderId = Number(ins.lastInsertRowid);

    db.prepare(
      `INSERT INTO package_code_delivery_history
       (code_id, section, package_ref_key, action, customer_id, customer_code, payment_method, payment_reference, details)
       VALUES (?, 'USDT', ?, 'RESERVED', ?, ?, ?, ?, ?)`
    ).run(
      codeCandidate.id,
      refKey,
      input.userId,
      input.userCode,
      input.paymentMethod,
      orderUid,
      `Reserved code for ${input.paymentMethod} order ${orderUid} (${expectedAmountDisplay} ${currency}).`
    );

    return db
      .prepare('SELECT * FROM crypto_payment_orders WHERE id = ?')
      .get(newOrderId) as CryptoPaymentOrderRow;
  }).immediate();

  return createdOrder;
}

export function sanitizeCryptoOrderForCustomer(order: CryptoPaymentOrderRow): CryptoPaymentOrderRow {
  // Never expose reserved code BEFORE status === 'CODE DELIVERED'
  return {
    ...order,
    delivered_code_snapshot: order.status === 'CODE DELIVERED' ? order.delivered_code_snapshot : '',
  };
}

export function listCustomerCryptoOrders(
  userId: number,
  explicitDb?: Database.Database,
  nowMs?: number
): CryptoPaymentOrderRow[] {
  const db = getCryptoDb(explicitDb);
  releaseExpiredCryptoOrders(db, nowMs);
  const rows = db
    .prepare('SELECT * FROM crypto_payment_orders WHERE user_id = ? ORDER BY id DESC LIMIT 50')
    .all(userId) as CryptoPaymentOrderRow[];
  return rows.map(sanitizeCryptoOrderForCustomer);
}

export function getCustomerCryptoOrder(
  userId: number,
  orderUid: string,
  explicitDb?: Database.Database,
  nowMs?: number
): CryptoPaymentOrderRow {
  const db = getCryptoDb(explicitDb);
  releaseExpiredCryptoOrders(db, nowMs);
  const row = db
    .prepare('SELECT * FROM crypto_payment_orders WHERE order_uid = ? AND user_id = ?')
    .get(orderUid, userId) as CryptoPaymentOrderRow | undefined;
  if (!row) {
    throw new CryptoPaymentError('Crypto payment order not found.', 404, 'ORDER_NOT_FOUND');
  }
  return sanitizeCryptoOrderForCustomer(row);
}

// ============================================================
// SHARED ATOMIC DELIVERY ENGINE (CALLED ONLY ON VERIFIED PAYMENT)
// ============================================================

function finalizeVerifiedPaymentAndDeliverCodeTx(
  db: Database.Database,
  params: {
    orderId: number;
    txHash: string;
    network: string;
    tokenContractRaw: string;
    fromAddress: string;
    toAddress: string;
    receivedAmountRaw: string;
    receivedAmountDisplay: string;
    confirmations: number;
    rawSummaryJson: string;
    note: string;
    nowIso: string;
    adminUsername?: string;
  }
): CryptoPaymentOrderRow {
  const order = db
    .prepare('SELECT * FROM crypto_payment_orders WHERE id = ?')
    .get(params.orderId) as CryptoPaymentOrderRow | undefined;

  if (!order) {
    throw new CryptoPaymentError('Order not found.', 404, 'ORDER_NOT_FOUND');
  }

  // Idempotent return if already delivered for the same tx
  if (order.status === 'CODE DELIVERED' && order.verified_tx_hash === params.txHash) {
    return order;
  }

  const retryingInventoryDelivery =
    order.status === 'PAYMENT CONFIRMED' &&
    order.delivery_status === 'NEEDS_ADMIN_CODE_RESOLUTION' &&
    order.verified_tx_hash === params.txHash;

  if (
    order.status === 'CODE DELIVERED' ||
    (order.status === 'PAYMENT CONFIRMED' && !retryingInventoryDelivery)
  ) {
    throw new CryptoPaymentError(
      'Payment for this order has already been confirmed.',
      409,
      'ALREADY_CONFIRMED'
    );
  }

  // Strictly enforce one-time unique blockchain TX use across all orders
  const existingTx = db
    .prepare('SELECT order_id, order_uid, status FROM crypto_verified_transactions WHERE network = ? AND tx_hash = ?')
    .get(params.network, params.txHash) as
    | { order_id: number | null; order_uid: string; status: string }
    | undefined;

  if (existingTx && existingTx.order_id !== order.id) {
    throw new CryptoPaymentError(
      `This blockchain transaction hash has already been claimed by order ${existingTx.order_uid || 'another order'}.`,
      409,
      'TX_ALREADY_USED'
    );
  }

  if (!existingTx) {
    db.prepare(
      `INSERT INTO crypto_verified_transactions
       (network, tx_hash, order_id, order_uid, token_contract_raw, from_address, to_address, amount_raw, status, raw_summary_json, verified_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'CONFIRMED', ?, ?)`
    ).run(
      params.network,
      params.txHash,
      order.id,
      order.order_uid,
      params.tokenContractRaw,
      params.fromAddress,
      params.toAddress,
      params.receivedAmountRaw,
      params.rawSummaryJson,
      params.nowIso
    );
  } else {
    db.prepare(
      `UPDATE crypto_verified_transactions
       SET status = 'CONFIRMED', raw_summary_json = ?, verified_at = ?
       WHERE network = ? AND tx_hash = ?`
    ).run(params.rawSummaryJson, params.nowIso, params.network, params.txHash);
  }

  // Transition order to PAYMENT CONFIRMED first
  db.prepare(
    `UPDATE crypto_payment_orders
     SET status = 'PAYMENT CONFIRMED',
         verified_tx_hash = ?,
         received_amount_raw = ?,
         received_amount_display = ?,
         confirmations = ?,
         verification_note = ?,
         verified_at = COALESCE(verified_at, ?),
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`
  ).run(
    params.txHash,
    params.receivedAmountRaw,
    params.receivedAmountDisplay,
    params.confirmations,
    params.note,
    params.nowIso,
    order.id
  );

  // Locate reserved code for this order OR fallback to next AVAILABLE code for same package
  let codeRow: PackageCodeRow | undefined;
  if (order.delivered_code_id) {
    codeRow = db
      .prepare(
        `SELECT * FROM package_codes
         WHERE id = ? AND status IN ('RESERVED', 'AVAILABLE')`
      )
      .get(order.delivered_code_id) as PackageCodeRow | undefined;
  }
  if (!codeRow) {
    codeRow = db
      .prepare(
        `SELECT * FROM package_codes
         WHERE section = 'USDT'
           AND package_ref_key = ?
           AND status = 'AVAILABLE'
         ORDER BY id ASC LIMIT 1`
      )
      .get(order.package_ref_key) as PackageCodeRow | undefined;
  }

  if (!codeRow) {
    // Preserve confirmed payment safely so funds are NEVER lost if inventory ran dry after expiry
    db.prepare(
      `UPDATE crypto_payment_orders
       SET delivery_status = 'NEEDS_ADMIN_CODE_RESOLUTION',
           verification_note = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(
      `${params.note} Payment verified, but no AVAILABLE code is currently in stock for automatic delivery. Admin stock replenishment required.`,
      order.id
    );

    db.prepare(
      `INSERT INTO notifications (type, message) VALUES ('security_alert', ?)`
    ).run(
      `Crypto payment confirmed for order ${order.order_uid} (${order.expected_amount_display} ${order.currency}, TX ${params.txHash.slice(
        0,
        14
      )}...), but package inventory needs a code assignment.`
    );

    return db
      .prepare('SELECT * FROM crypto_payment_orders WHERE id = ?')
      .get(order.id) as CryptoPaymentOrderRow;
  }

  const codeUpd = db
    .prepare(
      `UPDATE package_codes
       SET status = 'DELIVERED',
           payment_method = ?,
           payment_reference = ?,
           assigned_customer_id = ?,
           assigned_customer_code = ?,
           delivered_at = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND status IN ('RESERVED', 'AVAILABLE')`
    )
    .run(
      order.payment_method,
      order.order_uid,
      order.user_id,
      order.user_code_snapshot,
      params.nowIso,
      codeRow.id
    );

  if (codeUpd.changes !== 1) {
    throw new CryptoPaymentError('Concurrent code delivery conflict.', 409, 'DELIVERY_CONFLICT');
  }

  db.prepare(
    `UPDATE crypto_payment_orders
     SET status = 'CODE DELIVERED',
         delivery_status = 'DELIVERED',
         delivered_code_id = ?,
         delivered_code_snapshot = ?,
         delivered_at = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`
  ).run(codeRow.id, codeRow.code, params.nowIso, order.id);

  db.prepare(
    `INSERT INTO package_code_delivery_history
     (code_id, section, package_ref_key, batch_id, action, customer_id, customer_code,
      payment_method, payment_reference, admin_username, details)
     VALUES (?, 'USDT', ?, ?, 'DELIVERED', ?, ?, ?, ?, ?, ?)`
  ).run(
    codeRow.id,
    order.package_ref_key,
    codeRow.batch_id,
    order.user_id,
    order.user_code_snapshot,
    order.payment_method,
    order.order_uid,
    params.adminUsername || 'CRYPTO_VERIFIER',
    `Verified ${order.payment_method} payment TX ${params.txHash} and delivered package code for ${order.package_name_snapshot}.`
  );

  return db
    .prepare('SELECT * FROM crypto_payment_orders WHERE id = ?')
    .get(order.id) as CryptoPaymentOrderRow;
}

function recordNonDeliveredOrderOutcomeTx(
  db: Database.Database,
  params: {
    orderId: number;
    nextStatus: 'UNDERPAID' | 'OVERPAID' | 'MANUAL REVIEW REQUIRED' | 'PAYMENT FAILED';
    txHash?: string;
    network: string;
    tokenContractRaw: string;
    fromAddress: string;
    toAddress: string;
    receivedAmountRaw: string;
    receivedAmountDisplay: string;
    confirmations: number;
    rawSummaryJson: string;
    note: string;
    nowIso: string;
    claimTxUniquely?: boolean;
  }
): CryptoPaymentOrderRow {
  const order = db
    .prepare('SELECT * FROM crypto_payment_orders WHERE id = ?')
    .get(params.orderId) as CryptoPaymentOrderRow | undefined;
  if (!order) {
    throw new CryptoPaymentError('Order not found.', 404, 'ORDER_NOT_FOUND');
  }

  if (params.claimTxUniquely && params.txHash) {
    const existing = db
      .prepare('SELECT order_id, order_uid FROM crypto_verified_transactions WHERE network = ? AND tx_hash = ?')
      .get(params.network, params.txHash) as { order_id: number | null; order_uid: string } | undefined;

    if (existing && existing.order_id !== order.id) {
      throw new CryptoPaymentError(
        `Transaction ${params.txHash} is already associated with order ${existing.order_uid}.`,
        409,
        'TX_ALREADY_USED'
      );
    }

    if (!existing) {
      db.prepare(
        `INSERT INTO crypto_verified_transactions
         (network, tx_hash, order_id, order_uid, token_contract_raw, from_address, to_address, amount_raw, status, raw_summary_json, verified_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        params.network,
        params.txHash,
        order.id,
        order.order_uid,
        params.tokenContractRaw,
        params.fromAddress,
        params.toAddress,
        params.receivedAmountRaw,
        params.nextStatus,
        params.rawSummaryJson,
        params.nowIso
      );
    }
  }

  db.prepare(
    `UPDATE crypto_payment_orders
     SET status = ?,
         verified_tx_hash = COALESCE(NULLIF(?, ''), verified_tx_hash),
         received_amount_raw = ?,
         received_amount_display = ?,
         confirmations = ?,
         verification_note = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`
  ).run(
    params.nextStatus,
    params.txHash || '',
    params.receivedAmountRaw,
    params.receivedAmountDisplay,
    params.confirmations,
    params.note,
    order.id
  );

  if (params.nextStatus === 'UNDERPAID' || params.nextStatus === 'OVERPAID' || params.nextStatus === 'MANUAL REVIEW REQUIRED') {
    db.prepare(`INSERT INTO notifications (type, message) VALUES ('security_alert', ?)`).run(
      `Crypto order ${order.order_uid} (${order.payment_method}) flagged as ${params.nextStatus}: ${params.note.slice(0, 180)}`
    );
  }

  return db
    .prepare('SELECT * FROM crypto_payment_orders WHERE id = ?')
    .get(order.id) as CryptoPaymentOrderRow;
}

// ============================================================
// INDEPENDENT ON-CHAIN BLOCKCHAIN VERIFIERS
// ============================================================

function decodeTronMemoHex(rawDataHex: unknown): string {
  if (typeof rawDataHex !== 'string' || !rawDataHex.trim()) return '';
  const cleaned = rawDataHex.replace(/^0x/i, '').trim();
  if (!/^[0-9a-fA-F]+$/.test(cleaned) || cleaned.length % 2 !== 0) return '';
  try {
    return Buffer.from(cleaned, 'hex').toString('utf8').replace(/\x00/g, '').trim();
  } catch {
    return '';
  }
}

function extractTonCommentText(transfer: {
  decoded_payload?: unknown;
  forward_payload?: string | null;
}): string {
  // Check structured decoded_payload returned by TON Center v3 first
  if (transfer.decoded_payload && typeof transfer.decoded_payload === 'object') {
    const dp = transfer.decoded_payload as Record<string, unknown>;
    if (typeof dp.text === 'string' && dp.text.trim()) return dp.text.trim();
    if (typeof dp.comment === 'string' && dp.comment.trim()) return dp.comment.trim();
    if (dp.value && typeof dp.value === 'object') {
      const inner = dp.value as Record<string, unknown>;
      if (typeof inner.text === 'string' && inner.text.trim()) return inner.text.trim();
    }
  }
  if (typeof transfer.decoded_payload === 'string' && transfer.decoded_payload.trim()) {
    return transfer.decoded_payload.trim();
  }

  // Fallback: inspect raw forward_payload base64/hex for BOC or plain comment payload
  if (typeof transfer.forward_payload === 'string' && transfer.forward_payload.trim()) {
    const raw = transfer.forward_payload.trim();
    const isHex = /^[0-9a-fA-F]+$/.test(raw) && raw.length % 2 === 0;
    const buf = isHex ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
    // Look for 4-byte 0x00000000 text-comment op prefix followed by printable ASCII/UTF-8
    const idx = buf.indexOf(Buffer.from([0, 0, 0, 0]));
    if (idx >= 0 && idx + 4 < buf.length) {
      const candidate = buf
        .subarray(idx + 4)
        .toString('utf8')
        .replace(/[^\x20-\x7e]/g, ' ')
        .trim();
      if (candidate) return candidate;
    }
    const asText = buf.toString('utf8').replace(/[^\x20-\x7e]/g, ' ').trim();
    if (asText) return asText;
  }

  return '';
}

function textContainsExactMemo(text: string, expectedMemo: string): boolean {
  if (!text || !expectedMemo) return false;
  const hay = text.toUpperCase();
  const needle = expectedMemo.toUpperCase();
  const pos = hay.indexOf(needle);
  if (pos === -1) return false;
  const before = pos > 0 ? hay[pos - 1] : ' ';
  const after = pos + needle.length < hay.length ? hay[pos + needle.length] : ' ';
  return !/[A-Z0-9-]/.test(before) && !/[A-Z0-9-]/.test(after);
}

interface TronCandidateTransfer {
  txHash: string;
  contractHex: string;
  fromHex: string;
  toHex: string;
  amountRaw: bigint;
  timestampMs: number;
  confirmed: boolean;
  confirmations: number;
  memoText: string;
  txSucceeded: boolean;
}

async function verifyUsdtTrc20OrderOnChain(
  db: Database.Database,
  order: CryptoPaymentOrderRow,
  txHashHint: string | null,
  fetchFn: CryptoFetchFn,
  nowMs: number,
  adminUsername?: string
): Promise<{ verified: boolean; order: CryptoPaymentOrderRow; message: string }> {
  const apiKey = getDecryptedTronGridApiKey(db);
  if (!apiKey) {
    throw new CryptoPaymentError('TronGrid API Key is not configured.', 503, 'TRONGRID_NOT_CONFIGURED');
  }
  const settings = getCryptoPaymentSettingsPublic(db);
  const requiredConfirmations = Math.max(1, settings.usdt_required_confirmations || TRON_DEFAULT_REQUIRED_CONFIRMATIONS);

  // Fetch current head block number for independent confirmation count
  let headBlockNum = 0;
  try {
    const nowBlockRes = await fetchFn('https://api.trongrid.io/wallet/getnowblock', {
      method: 'POST',
      headers: { 'TRON-PRO-API-KEY': apiKey, 'Content-Type': 'application/json' },
      body: '{}',
      allowedHosts: ['api.trongrid.io'],
      requireHttps: true,
      timeoutMs: 8000,
    });
    if (nowBlockRes.ok) {
      const nb = JSON.parse(nowBlockRes.bodyText || '{}') as {
        block_header?: { raw_data?: { number?: number } };
      };
      headBlockNum = Number(nb.block_header?.raw_data?.number || 0);
    }
  } catch {
    headBlockNum = 0;
  }

  const candidates: TronCandidateTransfer[] = [];

  if (txHashHint) {
    // Verify specific TX hash directly on TronGrid (raw TX + decoded TRC20 events + tx info)
    const [txRes, eventsRes, infoRes] = await Promise.all([
      fetchFn('https://api.trongrid.io/wallet/gettransactionbyid', {
        method: 'POST',
        headers: { 'TRON-PRO-API-KEY': apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: txHashHint }),
        allowedHosts: ['api.trongrid.io'],
        requireHttps: true,
        timeoutMs: 10_000,
      }),
      fetchFn(`https://api.trongrid.io/v1/transactions/${encodeURIComponent(txHashHint)}/events`, {
        method: 'GET',
        headers: { 'TRON-PRO-API-KEY': apiKey, Accept: 'application/json' },
        allowedHosts: ['api.trongrid.io'],
        requireHttps: true,
        timeoutMs: 10_000,
      }),
      fetchFn('https://api.trongrid.io/wallet/gettransactioninfobyid', {
        method: 'POST',
        headers: { 'TRON-PRO-API-KEY': apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: txHashHint }),
        allowedHosts: ['api.trongrid.io'],
        requireHttps: true,
        timeoutMs: 10_000,
      }),
    ]);

    if (!txRes.ok || !eventsRes.ok) {
      throw new CryptoPaymentError('Failed to query TronGrid for transaction verification.', 502, 'TRONGRID_ERROR');
    }

    const txJson = JSON.parse(txRes.bodyText || '{}') as {
      txID?: string;
      ret?: Array<{ contractRet?: string }>;
      raw_data?: { timestamp?: number; data?: string };
    };
    const infoJson = infoRes.ok
      ? (JSON.parse(infoRes.bodyText || '{}') as {
          blockNumber?: number;
          blockTimeStamp?: number;
          receipt?: { result?: string };
        })
      : {};
    const eventsJson = JSON.parse(eventsRes.bodyText || '{}') as {
      data?: Array<{
        event_name?: string;
        contract_address?: string;
        transaction_id?: string;
        block_number?: number;
        block_timestamp?: number;
        _unconfirmed?: boolean;
        result?: { from?: string; to?: string; value?: string };
      }>;
    };

    if (!txJson.txID) {
      return {
        verified: false,
        order,
        message: 'Transaction hash was not found on TRON mainnet yet. Please wait a moment and try again.',
      };
    }

    const txContractRet = txJson.ret?.[0]?.contractRet || '';
    const receiptResult = infoJson.receipt?.result || '';
    const txSucceeded =
      txContractRet === 'SUCCESS' && (!receiptResult || receiptResult === 'SUCCESS');
    const memoText = decodeTronMemoHex(txJson.raw_data?.data);

    for (const ev of eventsJson.data || []) {
      if ((ev.event_name || '').toLowerCase() !== 'transfer') continue;
      const contractCheck = validateAndNormalizeTronAddress(ev.contract_address || '');
      const toCheck = validateAndNormalizeTronAddress(ev.result?.to || '');
      const fromCheck = validateAndNormalizeTronAddress(ev.result?.from || '');
      if (!contractCheck.valid || !toCheck.valid || !fromCheck.valid) continue;

      const blockNum = Number(ev.block_number || infoJson.blockNumber || 0);
      const confs =
        headBlockNum > 0 && blockNum > 0 && headBlockNum >= blockNum
          ? headBlockNum - blockNum + 1
          : ev._unconfirmed
          ? 0
          : requiredConfirmations;

      candidates.push({
        txHash: String(ev.transaction_id || txJson.txID),
        contractHex: contractCheck.hex41,
        fromHex: fromCheck.hex41,
        toHex: toCheck.hex41,
        amountRaw: BigInt(String(ev.result?.value || '0')),
        timestampMs: Number(ev.block_timestamp || infoJson.blockTimeStamp || txJson.raw_data?.timestamp || 0),
        confirmed: !ev._unconfirmed && confs >= requiredConfirmations,
        confirmations: confs,
        memoText,
        txSucceeded,
      });
    }

    if (candidates.length === 0) {
      return {
        verified: false,
        order,
        message: 'Transaction does not contain a TRC20 token Transfer event.',
      };
    }
  } else {
    // Poll incoming confirmed TRC20 USDT transfers to merchant wallet since order creation
    const minTs = Math.max(0, Date.parse(order.created_at) - 10_000);
    const listUrl =
      `https://api.trongrid.io/v1/accounts/${encodeURIComponent(order.receiving_wallet_address)}` +
      `/transactions/trc20?only_to=true&only_confirmed=true&limit=50` +
      `&contract_address=${encodeURIComponent(order.token_contract_address)}` +
      `&min_timestamp=${minTs}`;

    const res = await fetchFn(listUrl, {
      method: 'GET',
      headers: { 'TRON-PRO-API-KEY': apiKey, Accept: 'application/json' },
      allowedHosts: ['api.trongrid.io'],
      requireHttps: true,
      timeoutMs: 10_000,
    });
    if (!res.ok) {
      throw new CryptoPaymentError('Failed to poll TronGrid TRC20 transfers.', 502, 'TRONGRID_ERROR');
    }

    const json = JSON.parse(res.bodyText || '{}') as {
      data?: Array<{
        transaction_id?: string;
        token_info?: { address?: string; decimals?: number; symbol?: string };
        from?: string;
        to?: string;
        value?: string;
        block_timestamp?: number;
        block_number?: number;
        type?: string;
      }>;
    };

    for (const item of json.data || []) {
      if ((item.type || 'Transfer').toLowerCase() !== 'transfer') continue;
      if (!item.transaction_id) continue;
      const alreadyClaimed = db
        .prepare('SELECT id FROM crypto_verified_transactions WHERE network = ? AND tx_hash = ?')
        .get('TRON TRC20', item.transaction_id);
      if (alreadyClaimed) continue;

      const contractCheck = validateAndNormalizeTronAddress(item.token_info?.address || '');
      const toCheck = validateAndNormalizeTronAddress(item.to || '');
      const fromCheck = validateAndNormalizeTronAddress(item.from || '');
      if (!contractCheck.valid || !toCheck.valid || !fromCheck.valid) continue;

      const blockNum = Number(item.block_number || 0);
      const confs =
        headBlockNum > 0 && blockNum > 0 && headBlockNum >= blockNum
          ? headBlockNum - blockNum + 1
          : requiredConfirmations;

      // Optionally look up raw tx memo only if amount matches or sender matches
      let memoText = '';
      try {
        const txCheck = await fetchFn('https://api.trongrid.io/wallet/gettransactionbyid', {
          method: 'POST',
          headers: { 'TRON-PRO-API-KEY': apiKey, 'Content-Type': 'application/json' },
          body: JSON.stringify({ value: item.transaction_id }),
          allowedHosts: ['api.trongrid.io'],
          requireHttps: true,
          timeoutMs: 6000,
        });
        if (txCheck.ok) {
          const parsedTx = JSON.parse(txCheck.bodyText || '{}') as {
            ret?: Array<{ contractRet?: string }>;
            raw_data?: { data?: string };
          };
          if (parsedTx.ret?.[0]?.contractRet && parsedTx.ret[0].contractRet !== 'SUCCESS') {
            continue;
          }
          memoText = decodeTronMemoHex(parsedTx.raw_data?.data);
        }
      } catch {
        // Proceed with empty memoText (safe attribution check handles this cleanly)
      }

      candidates.push({
        txHash: item.transaction_id,
        contractHex: contractCheck.hex41,
        fromHex: fromCheck.hex41,
        toHex: toCheck.hex41,
        amountRaw: BigInt(String(item.value || '0')),
        timestampMs: Number(item.block_timestamp || 0),
        confirmed: confs >= requiredConfirmations,
        confirmations: confs,
        memoText,
        txSucceeded: true,
      });
    }
  }

  const nowIso = new Date(nowMs).toISOString();
  const createdMs = Date.parse(order.created_at);
  const expiresMs = Date.parse(order.expires_at);
  const expectedRaw = BigInt(order.expected_amount_raw);

  // Filter candidates matching THIS order's recipient & contract first when polling;
  // when a specific txHashHint was explicitly supplied, surface exact rejection/mismatch errors.
  for (const cand of candidates) {
    const existingClaim = db
      .prepare('SELECT order_id, order_uid FROM crypto_verified_transactions WHERE network = ? AND tx_hash = ?')
      .get('TRON TRC20', cand.txHash) as { order_id: number | null; order_uid: string } | undefined;
    if (existingClaim && existingClaim.order_id !== order.id) {
      if (txHashHint) {
        throw new CryptoPaymentError(
          `This transaction hash was already used for order ${existingClaim.order_uid}.`,
          409,
          'TX_ALREADY_USED'
        );
      }
      continue;
    }

    if (cand.contractHex !== order.token_contract_raw.toLowerCase()) {
      if (txHashHint) {
        return {
          verified: false,
          order,
          message: 'Wrong token contract: transfer was not official USDT TRC20.',
        };
      }
      continue;
    }

    if (cand.toHex !== order.receiving_wallet_canonical.toLowerCase()) {
      if (txHashHint) {
        return {
          verified: false,
          order,
          message: 'Recipient wallet address does not match merchant USDT receiving address.',
        };
      }
      continue;
    }

    if (!cand.txSucceeded) {
      if (txHashHint) {
        const failed = db
          .transaction(() =>
            recordNonDeliveredOrderOutcomeTx(db, {
              orderId: order.id,
              nextStatus: 'PAYMENT FAILED',
              txHash: cand.txHash,
              network: 'TRON TRC20',
              tokenContractRaw: cand.contractHex,
              fromAddress: cand.fromHex,
              toAddress: cand.toHex,
              receivedAmountRaw: cand.amountRaw.toString(),
              receivedAmountDisplay: formatBaseUnits(cand.amountRaw, order.token_decimals, 2),
              confirmations: cand.confirmations,
              rawSummaryJson: JSON.stringify({ error: 'TRON contractRet != SUCCESS' }),
              note: 'On-chain TRON transaction execution failed.',
              nowIso,
            })
          )
          .immediate();
        return { verified: false, order: failed, message: 'On-chain transaction failed.' };
      }
      continue;
    }

    if (!cand.confirmed || cand.confirmations < requiredConfirmations) {
      if (txHashHint) {
        return {
          verified: false,
          order,
          message: `Transaction detected (${cand.confirmations}/${requiredConfirmations} confirmations). Waiting for finality.`,
        };
      }
      continue;
    }

    if (cand.timestampMs < createdMs - 10_000) {
      if (txHashHint) {
        return {
          verified: false,
          order,
          message: 'Transaction occurred before this order was created and cannot be used.',
        };
      }
      continue;
    }

    if (cand.timestampMs > expiresMs + 60_000 || order.status === 'EXPIRED') {
      if (txHashHint) {
        const rev = db
          .transaction(() =>
            recordNonDeliveredOrderOutcomeTx(db, {
              orderId: order.id,
              nextStatus: 'MANUAL REVIEW REQUIRED',
              txHash: cand.txHash,
              network: 'TRON TRC20',
              tokenContractRaw: cand.contractHex,
              fromAddress: cand.fromHex,
              toAddress: cand.toHex,
              receivedAmountRaw: cand.amountRaw.toString(),
              receivedAmountDisplay: formatBaseUnits(cand.amountRaw, order.token_decimals, 2),
              confirmations: cand.confirmations,
              rawSummaryJson: JSON.stringify({ timestampMs: cand.timestampMs, expiresMs }),
              note: 'Late transfer received after order expiration window.',
              nowIso,
              claimTxUniquely: true,
            })
          )
          .immediate();
        return {
          verified: false,
          order: rev,
          message: 'Payment arrived after order expiration and has been queued for administrator review.',
        };
      }
      continue;
    }

    // Attribution check (Section 9):
    // 1. Exact payment_memo in TRON raw_data.data hex OR
    // 2. Customer pre-bound expected_sender_address AND zero competing open USDT orders of same amount
    const memoMatches = textContainsExactMemo(cand.memoText, order.payment_memo);
    const senderMatches =
      Boolean(order.expected_sender_address) &&
      cand.fromHex.toLowerCase() === order.expected_sender_address.toLowerCase();

    const competingSameAmountCount = (
      db
        .prepare(
          `SELECT COUNT(*) as cnt FROM crypto_payment_orders
           WHERE payment_method = 'USDT_TRC20'
             AND expected_amount_raw = ?
             AND id != ?
             AND status IN ('PENDING PAYMENT', 'VERIFYING PAYMENT')`
        )
        .get(order.expected_amount_raw, order.id) as { cnt: number }
    ).cnt;

    const strongAttribution = memoMatches || (senderMatches && competingSameAmountCount === 0);

    // When polling without txHashHint, NEVER touch/claim an unattributed transfer from another customer!
    if (!txHashHint && !strongAttribution) {
      continue;
    }

    const receivedDisplay = formatBaseUnits(cand.amountRaw, order.token_decimals, 2);

    if (cand.amountRaw < expectedRaw) {
      // Only attribute underpayment to this order if customer supplied txHash or strongAttribution matches
      const updated = db
        .transaction(() =>
          recordNonDeliveredOrderOutcomeTx(db, {
            orderId: order.id,
            nextStatus: 'UNDERPAID',
            txHash: cand.txHash,
            network: 'TRON TRC20',
            tokenContractRaw: cand.contractHex,
            fromAddress: cand.fromHex,
            toAddress: cand.toHex,
            receivedAmountRaw: cand.amountRaw.toString(),
            receivedAmountDisplay: receivedDisplay,
            confirmations: cand.confirmations,
            rawSummaryJson: JSON.stringify({
              fromHex: cand.fromHex,
              toHex: cand.toHex,
              amountRaw: cand.amountRaw.toString(),
              confirmations: cand.confirmations,
            }),
            note: `Received ${receivedDisplay} USDT, expected ${order.expected_amount_display} USDT (underpaid).`,
            nowIso,
            claimTxUniquely: true,
          })
        )
        .immediate();
      return {
        verified: false,
        order: updated,
        message: `UNDERPAID: Received ${receivedDisplay} USDT instead of ${order.expected_amount_display} USDT.`,
      };
    }

    if (cand.amountRaw > expectedRaw) {
      const updated = db
        .transaction(() =>
          recordNonDeliveredOrderOutcomeTx(db, {
            orderId: order.id,
            nextStatus: 'OVERPAID',
            txHash: cand.txHash,
            network: 'TRON TRC20',
            tokenContractRaw: cand.contractHex,
            fromAddress: cand.fromHex,
            toAddress: cand.toHex,
            receivedAmountRaw: cand.amountRaw.toString(),
            receivedAmountDisplay: receivedDisplay,
            confirmations: cand.confirmations,
            rawSummaryJson: JSON.stringify({
              fromHex: cand.fromHex,
              toHex: cand.toHex,
              amountRaw: cand.amountRaw.toString(),
              confirmations: cand.confirmations,
            }),
            note: `Received ${receivedDisplay} USDT, expected ${order.expected_amount_display} USDT (overpaid — requires admin review).`,
            nowIso,
            claimTxUniquely: true,
          })
        )
        .immediate();
      return {
        verified: false,
        order: updated,
        message: `OVERPAID: Received ${receivedDisplay} USDT (expected ${order.expected_amount_display} USDT). Queued for manual review.`,
      };
    }

    // Exact amount match! Require strong attribution for automatic code delivery.
    if (!strongAttribution) {
      const updated = db
        .transaction(() =>
          recordNonDeliveredOrderOutcomeTx(db, {
            orderId: order.id,
            nextStatus: 'MANUAL REVIEW REQUIRED',
            txHash: cand.txHash,
            network: 'TRON TRC20',
            tokenContractRaw: cand.contractHex,
            fromAddress: cand.fromHex,
            toAddress: cand.toHex,
            receivedAmountRaw: cand.amountRaw.toString(),
            receivedAmountDisplay: receivedDisplay,
            confirmations: cand.confirmations,
            rawSummaryJson: JSON.stringify({
              fromHex: cand.fromHex,
              toHex: cand.toHex,
              amountRaw: cand.amountRaw.toString(),
              competingSameAmountCount,
            }),
            note: 'Exact TRC20 USDT transfer verified on-chain, but lacks an on-chain order memo or pre-bound unique sender wallet. Queued for admin review to prevent shared-wallet mismatch.',
            nowIso,
            claimTxUniquely: true,
          })
        )
        .immediate();
      return {
        verified: false,
        order: updated,
        message: 'Transfer verified on-chain and queued for MANUAL REVIEW REQUIRED (shared merchant wallet attribution check).',
      };
    }

    // All checks passed! Confirm & deliver atomically
    const delivered = db
      .transaction(() =>
        finalizeVerifiedPaymentAndDeliverCodeTx(db, {
          orderId: order.id,
          txHash: cand.txHash,
          network: 'TRON TRC20',
          tokenContractRaw: cand.contractHex,
          fromAddress: cand.fromHex,
          toAddress: cand.toHex,
          receivedAmountRaw: cand.amountRaw.toString(),
          receivedAmountDisplay: receivedDisplay,
          confirmations: cand.confirmations,
          rawSummaryJson: JSON.stringify({
            fromHex: cand.fromHex,
            toHex: cand.toHex,
            amountRaw: cand.amountRaw.toString(),
            confirmations: cand.confirmations,
            attribution: memoMatches ? 'MEMO' : 'BOUND_SENDER',
          }),
          note: `Verified USDT TRC20 transfer (${cand.confirmations} confirmations).`,
          nowIso,
          adminUsername,
        })
      )
      .immediate();

    return {
      verified: delivered.status === 'CODE DELIVERED' || delivered.status === 'PAYMENT CONFIRMED',
      order: delivered,
      message:
        delivered.status === 'CODE DELIVERED'
          ? 'PAYMENT SUCCESSFUL! Package code delivered.'
          : 'PAYMENT CONFIRMED — awaiting admin inventory code assignment.',
    };
  }

  return {
    verified: false,
    order,
    message: 'No confirmed matching USDT TRC20 payment found yet.',
  };
}

async function verifyGramTonOrderOnChain(
  db: Database.Database,
  order: CryptoPaymentOrderRow,
  txHashHint: string | null,
  fetchFn: CryptoFetchFn,
  nowMs: number,
  adminUsername?: string
): Promise<{ verified: boolean; order: CryptoPaymentOrderRow; message: string }> {
  const apiKey = getDecryptedTonCenterApiKey(db);
  if (!apiKey) {
    throw new CryptoPaymentError('TON Center API Key is not configured.', 503, 'TONCENTER_NOT_CONFIGURED');
  }

  const baseUrl = txHashHint
    ? `https://toncenter.com/api/v3/jetton/transfers?transaction_hash=${encodeURIComponent(txHashHint)}&limit=20`
    : `https://toncenter.com/api/v3/jetton/transfers?owner_address=${encodeURIComponent(
        order.receiving_wallet_canonical
      )}&jetton_master=${encodeURIComponent(order.token_contract_raw)}&direction=in&limit=50`;

  const res = await fetchFn(baseUrl, {
    method: 'GET',
    headers: { 'X-API-Key': apiKey, Accept: 'application/json' },
    allowedHosts: ['toncenter.com'],
    requireHttps: true,
    timeoutMs: 12_000,
  });

  if (!res.ok) {
    throw new CryptoPaymentError(`TON Center API returned HTTP ${res.status}.`, 502, 'TONCENTER_ERROR');
  }

  const json = JSON.parse(res.bodyText || '{}') as {
    jetton_transfers?: Array<{
      transaction_hash?: string;
      transaction_lt?: string;
      transaction_now?: number;
      transaction_aborted?: boolean;
      source?: string;
      destination?: string;
      amount?: string;
      jetton_master?: string;
      forward_payload?: string | null;
      decoded_payload?: unknown;
    }>;
  };

  const transfers = json.jetton_transfers || [];
  if (transfers.length === 0) {
    return {
      verified: false,
      order,
      message: 'No matching GRAM Jetton transfer found on TON yet.',
    };
  }

  const nowIso = new Date(nowMs).toISOString();
  const createdMs = Date.parse(order.created_at);
  const expiresMs = Date.parse(order.expires_at);
  const expectedRaw = BigInt(order.expected_amount_raw);

  for (const tr of transfers) {
    const txHash = (tr.transaction_hash || '').trim();
    if (!txHash) continue;

    const existingClaim = db
      .prepare('SELECT order_id, order_uid FROM crypto_verified_transactions WHERE network = ? AND tx_hash = ?')
      .get('TON', txHash) as { order_id: number | null; order_uid: string } | undefined;

    if (existingClaim && existingClaim.order_id !== order.id) {
      if (txHashHint) {
        throw new CryptoPaymentError(
          `This TON transaction was already used for order ${existingClaim.order_uid}.`,
          409,
          'TX_ALREADY_USED'
        );
      }
      continue;
    }

    const masterCheck = validateAndNormalizeTonAddress(tr.jetton_master || '');
    const destCheck = validateAndNormalizeTonAddress(tr.destination || '');
    const srcCheck = validateAndNormalizeTonAddress(tr.source || '');

    if (!masterCheck.valid || masterCheck.raw !== order.token_contract_raw.toLowerCase()) {
      if (txHashHint) {
        return {
          verified: false,
          order,
          message: 'Wrong Jetton contract address: transfer is NOT the verified GRAM Jetton contract.',
        };
      }
      continue;
    }

    if (!destCheck.valid || destCheck.raw !== order.receiving_wallet_canonical.toLowerCase()) {
      if (txHashHint) {
        return {
          verified: false,
          order,
          message: 'Destination wallet does not match the configured GRAM receiving wallet.',
        };
      }
      continue;
    }

    if (tr.transaction_aborted === true) {
      if (txHashHint) {
        const failed = db
          .transaction(() =>
            recordNonDeliveredOrderOutcomeTx(db, {
              orderId: order.id,
              nextStatus: 'PAYMENT FAILED',
              txHash,
              network: 'TON',
              tokenContractRaw: masterCheck.raw,
              fromAddress: srcCheck.valid ? srcCheck.raw : String(tr.source || ''),
              toAddress: destCheck.raw,
              receivedAmountRaw: String(tr.amount || '0'),
              receivedAmountDisplay: formatBaseUnits(BigInt(String(tr.amount || '0')), order.token_decimals, 2),
              confirmations: 0,
              rawSummaryJson: JSON.stringify({ transaction_aborted: true }),
              note: 'TON transaction aborted on-chain.',
              nowIso,
            })
          )
          .immediate();
        return { verified: false, order: failed, message: 'TON transaction aborted on-chain.' };
      }
      continue;
    }

    const txTsMs = Number(tr.transaction_now || 0) * 1000;
    if (txTsMs < createdMs - 10_000) {
      if (txHashHint) {
        return {
          verified: false,
          order,
          message: 'TON transfer occurred before this order was created and cannot be reused.',
        };
      }
      continue;
    }

    const commentText = extractTonCommentText(tr);
    const memoMatches = textContainsExactMemo(commentText, order.payment_memo);
    const fromRaw = srcCheck.valid ? srcCheck.raw : String(tr.source || '');
    const amountRaw = BigInt(String(tr.amount || '0'));
    const receivedDisplay = formatBaseUnits(amountRaw, order.token_decimals, Math.min(4, order.token_decimals));

    // When polling without a specific TX hash, require exact memo match so other customers' transfers aren't touched
    if (!txHashHint && !memoMatches) {
      continue;
    }

    if (txTsMs > expiresMs + 60_000 || order.status === 'EXPIRED') {
      const rev = db
        .transaction(() =>
          recordNonDeliveredOrderOutcomeTx(db, {
            orderId: order.id,
            nextStatus: 'MANUAL REVIEW REQUIRED',
            txHash,
            network: 'TON',
            tokenContractRaw: masterCheck.raw,
            fromAddress: fromRaw,
            toAddress: destCheck.raw,
            receivedAmountRaw: amountRaw.toString(),
            receivedAmountDisplay: receivedDisplay,
            confirmations: 1,
            rawSummaryJson: JSON.stringify({ txTsMs, expiresMs, commentText }),
            note: 'GRAM transfer arrived after order/quote expiration window.',
            nowIso,
            claimTxUniquely: true,
          })
        )
        .immediate();
      return {
        verified: false,
        order: rev,
        message: 'GRAM payment arrived after the quote expired and has been queued for manual review.',
      };
    }

    if (!memoMatches) {
      // txHashHint provided, verified recipient + verified contract, but missing/wrong memo -> never auto-credit!
      const rev = db
        .transaction(() =>
          recordNonDeliveredOrderOutcomeTx(db, {
            orderId: order.id,
            nextStatus: 'MANUAL REVIEW REQUIRED',
            txHash,
            network: 'TON',
            tokenContractRaw: masterCheck.raw,
            fromAddress: fromRaw,
            toAddress: destCheck.raw,
            receivedAmountRaw: amountRaw.toString(),
            receivedAmountDisplay: receivedDisplay,
            confirmations: 1,
            rawSummaryJson: JSON.stringify({ fromRaw, commentText, expectedMemo: order.payment_memo }),
            note: `TON Jetton transfer missing required payment memo (${order.payment_memo}). Found comment: "${commentText.slice(0, 60)}". Queued for admin review.`,
            nowIso,
            claimTxUniquely: true,
          })
        )
        .immediate();
      return {
        verified: false,
        order: rev,
        message: `MANUAL REVIEW REQUIRED: Missing or mismatched payment memo (${order.payment_memo}).`,
      };
    }

    if (amountRaw < expectedRaw) {
      const updated = db
        .transaction(() =>
          recordNonDeliveredOrderOutcomeTx(db, {
            orderId: order.id,
            nextStatus: 'UNDERPAID',
            txHash,
            network: 'TON',
            tokenContractRaw: masterCheck.raw,
            fromAddress: fromRaw,
            toAddress: destCheck.raw,
            receivedAmountRaw: amountRaw.toString(),
            receivedAmountDisplay: receivedDisplay,
            confirmations: 1,
            rawSummaryJson: JSON.stringify({ fromRaw, amountRaw: amountRaw.toString(), commentText }),
            note: `Received ${receivedDisplay} GRAM, expected ${order.expected_amount_display} GRAM (underpaid).`,
            nowIso,
            claimTxUniquely: true,
          })
        )
        .immediate();
      return {
        verified: false,
        order: updated,
        message: `UNDERPAID: Received ${receivedDisplay} GRAM instead of ${order.expected_amount_display} GRAM.`,
      };
    }

    if (amountRaw > expectedRaw) {
      const updated = db
        .transaction(() =>
          recordNonDeliveredOrderOutcomeTx(db, {
            orderId: order.id,
            nextStatus: 'OVERPAID',
            txHash,
            network: 'TON',
            tokenContractRaw: masterCheck.raw,
            fromAddress: fromRaw,
            toAddress: destCheck.raw,
            receivedAmountRaw: amountRaw.toString(),
            receivedAmountDisplay: receivedDisplay,
            confirmations: 1,
            rawSummaryJson: JSON.stringify({ fromRaw, amountRaw: amountRaw.toString(), commentText }),
            note: `Received ${receivedDisplay} GRAM, expected ${order.expected_amount_display} GRAM (overpaid — requires admin review).`,
            nowIso,
            claimTxUniquely: true,
          })
        )
        .immediate();
      return {
        verified: false,
        order: updated,
        message: `OVERPAID: Received ${receivedDisplay} GRAM (expected ${order.expected_amount_display} GRAM). Queued for manual review.`,
      };
    }

    const delivered = db
      .transaction(() =>
        finalizeVerifiedPaymentAndDeliverCodeTx(db, {
          orderId: order.id,
          txHash,
          network: 'TON',
          tokenContractRaw: masterCheck.raw,
          fromAddress: fromRaw,
          toAddress: destCheck.raw,
          receivedAmountRaw: amountRaw.toString(),
          receivedAmountDisplay: receivedDisplay,
          confirmations: 1,
          rawSummaryJson: JSON.stringify({ fromRaw, amountRaw: amountRaw.toString(), commentText }),
          note: `Verified GRAM TON transfer with exact memo ${order.payment_memo}.`,
          nowIso,
          adminUsername,
        })
      )
      .immediate();

    return {
      verified: delivered.status === 'CODE DELIVERED' || delivered.status === 'PAYMENT CONFIRMED',
      order: delivered,
      message:
        delivered.status === 'CODE DELIVERED'
          ? 'PAYMENT SUCCESSFUL! Package code delivered.'
          : 'PAYMENT CONFIRMED — awaiting admin inventory code assignment.',
    };
  }

  return {
    verified: false,
    order,
    message: 'No confirmed matching GRAM transfer found yet.',
  };
}

export async function verifyCryptoOrderPayment(
  params: {
    orderUid?: string;
    orderId?: number;
    userId?: number;
    txHash?: string;
    isAdmin?: boolean;
    adminUsername?: string;
  },
  explicitDb?: Database.Database,
  deps?: CryptoFetchDeps
): Promise<{ verified: boolean; order: CryptoPaymentOrderRow; message: string }> {
  const db = getCryptoDb(explicitDb);
  const nowMs = deps?.nowMs || Date.now();
  releaseExpiredCryptoOrders(db, nowMs);

  const row = params.orderId
    ? (db.prepare('SELECT * FROM crypto_payment_orders WHERE id = ?').get(params.orderId) as
        | CryptoPaymentOrderRow
        | undefined)
    : (db.prepare('SELECT * FROM crypto_payment_orders WHERE order_uid = ?').get(params.orderUid) as
        | CryptoPaymentOrderRow
        | undefined);

  if (!row) {
    throw new CryptoPaymentError('Crypto payment order not found.', 404, 'ORDER_NOT_FOUND');
  }

  if (!params.isAdmin && params.userId !== row.user_id) {
    throw new CryptoPaymentError('Access denied for this payment order.', 403, 'FORBIDDEN');
  }

  if (row.status === 'CODE DELIVERED') {
    return {
      verified: true,
      order: params.isAdmin ? row : sanitizeCryptoOrderForCustomer(row),
      message: 'PAYMENT SUCCESSFUL! Package code delivered.',
    };
  }

  if (row.status === 'PAYMENT CONFIRMED' && row.delivery_status === 'NEEDS_ADMIN_CODE_RESOLUTION') {
    const retried = db
      .transaction(() =>
        finalizeVerifiedPaymentAndDeliverCodeTx(db, {
          orderId: row.id,
          txHash: row.verified_tx_hash,
          network: row.network,
          tokenContractRaw: row.token_contract_raw,
          fromAddress: row.expected_sender_address || '',
          toAddress: row.receiving_wallet_canonical,
          receivedAmountRaw: row.received_amount_raw || row.expected_amount_raw,
          receivedAmountDisplay: row.received_amount_display || row.expected_amount_display,
          confirmations: row.confirmations,
          rawSummaryJson: JSON.stringify({ retryCodeDelivery: true }),
          note: row.verification_note || 'Payment verified; checking replenished code inventory.',
          nowIso: new Date(nowMs).toISOString(),
          adminUsername: params.adminUsername,
        })
      )
      .immediate();
    return {
      verified: true,
      order: params.isAdmin ? retried : sanitizeCryptoOrderForCustomer(retried),
      message:
        retried.status === 'CODE DELIVERED'
          ? 'PAYMENT SUCCESSFUL! Package code delivered.'
          : 'PAYMENT CONFIRMED — awaiting admin inventory code assignment.',
    };
  }

  const txHashHint = sanitizeTxHashInput(params.txHash);
  if (params.txHash && String(params.txHash).trim() && !txHashHint) {
    throw new CryptoPaymentError('Invalid transaction hash format.', 400, 'INVALID_TX_HASH');
  }

  if (row.status === 'EXPIRED' && !txHashHint) {
    return {
      verified: false,
      order: params.isAdmin ? row : sanitizeCryptoOrderForCustomer(row),
      message: 'This payment order has expired. Please create a new order.',
    };
  }

  // Move PENDING PAYMENT -> VERIFYING PAYMENT momentarily if actively checking
  if (row.status === 'PENDING PAYMENT') {
    db.prepare(
      `UPDATE crypto_payment_orders SET status = 'VERIFYING PAYMENT', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'PENDING PAYMENT'`
    ).run(row.id);
  }

  const currentOrder = db
    .prepare('SELECT * FROM crypto_payment_orders WHERE id = ?')
    .get(row.id) as CryptoPaymentOrderRow;

  const fetchFn = deps?.fetchFn || safeServerFetch;

  let outcome: { verified: boolean; order: CryptoPaymentOrderRow; message: string };
  try {
    if (currentOrder.payment_method === 'USDT_TRC20') {
      outcome = await verifyUsdtTrc20OrderOnChain(
        db,
        currentOrder,
        txHashHint,
        fetchFn,
        nowMs,
        params.adminUsername
      );
    } else {
      outcome = await verifyGramTonOrderOnChain(
        db,
        currentOrder,
        txHashHint,
        fetchFn,
        nowMs,
        params.adminUsername
      );
    }
  } catch (err) {
    // Restore PENDING PAYMENT if we hit a transient network/provider error while verifying
    db.prepare(
      `UPDATE crypto_payment_orders
       SET status = 'PENDING PAYMENT', updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND status = 'VERIFYING PAYMENT'`
    ).run(currentOrder.id);
    throw err;
  }

  // Return status back to PENDING PAYMENT if still unfound & not transitioned
  if (outcome.order.status === 'VERIFYING PAYMENT') {
    db.prepare(
      `UPDATE crypto_payment_orders
       SET status = 'PENDING PAYMENT', updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND status = 'VERIFYING PAYMENT'`
    ).run(outcome.order.id);
    outcome.order = db
      .prepare('SELECT * FROM crypto_payment_orders WHERE id = ?')
      .get(outcome.order.id) as CryptoPaymentOrderRow;
  }

  return {
    ...outcome,
    order: params.isAdmin ? outcome.order : sanitizeCryptoOrderForCustomer(outcome.order),
  };
}

// ============================================================
// ADMIN HISTORY & AUDITED MANUAL RESOLUTION
// ============================================================

export function listCryptoOrdersForAdmin(
  filters?: {
    status?: string;
    method?: string;
    q?: string;
    limit?: number;
  },
  explicitDb?: Database.Database,
  nowMs?: number
): CryptoPaymentOrderRow[] {
  const db = getCryptoDb(explicitDb);
  releaseExpiredCryptoOrders(db, nowMs);

  const clauses: string[] = [];
  const params: unknown[] = [];

  if (filters?.status && filters.status !== 'ALL') {
    clauses.push('status = ?');
    params.push(filters.status);
  }
  if (filters?.method && filters.method !== 'ALL') {
    clauses.push('payment_method = ?');
    params.push(filters.method);
  }
  if (filters?.q && filters.q.trim()) {
    const like = `%${filters.q.trim()}%`;
    clauses.push(
      '(order_uid LIKE ? OR user_code_snapshot LIKE ? OR username_snapshot LIKE ? OR verified_tx_hash LIKE ? OR payment_memo LIKE ?)'
    );
    params.push(like, like, like, like, like);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = Math.max(1, Math.min(500, Number(filters?.limit) || 150));

  return db
    .prepare(`SELECT * FROM crypto_payment_orders ${whereSql} ORDER BY id DESC LIMIT ?`)
    .all(...params, limit) as CryptoPaymentOrderRow[];
}

export function adminResolveCryptoOrder(
  input: {
    orderId: number;
    action: 'DELIVER_VERIFIED_CODE' | 'MARK_FAILED_RELEASE_STOCK';
    txHash?: string;
    note: string;
    adminId?: number;
    adminUsername: string;
  },
  explicitDb?: Database.Database,
  nowMs?: number
): CryptoPaymentOrderRow {
  const db = getCryptoDb(explicitDb);
  const note = (input.note || '').trim();
  if (note.length < 5 || note.length > 300) {
    throw new CryptoPaymentError(
      'An audit resolution note (5–300 characters) is required.',
      400,
      'NOTE_REQUIRED'
    );
  }

  const tx = db.transaction(() => {
    const order = db
      .prepare('SELECT * FROM crypto_payment_orders WHERE id = ?')
      .get(input.orderId) as CryptoPaymentOrderRow | undefined;

    if (!order) {
      throw new CryptoPaymentError('Crypto payment order not found.', 404, 'ORDER_NOT_FOUND');
    }

    if (order.status === 'CODE DELIVERED') {
      throw new CryptoPaymentError('This order has already delivered its package code.', 409, 'ALREADY_DELIVERED');
    }

    const nowIso = new Date(nowMs || Date.now()).toISOString();

    if (input.action === 'MARK_FAILED_RELEASE_STOCK') {
      if (order.status === 'PAYMENT CONFIRMED') {
        throw new CryptoPaymentError(
          'Cannot reject an order whose payment has already been confirmed on-chain.',
          409,
          'CANNOT_FAIL_CONFIRMED'
        );
      }

      db.prepare(
        `UPDATE crypto_payment_orders
         SET status = 'PAYMENT FAILED',
             delivery_status = 'RELEASED',
             verification_note = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`
      ).run(`Admin ${input.adminUsername}: ${note}`, order.id);

      if (order.delivered_code_id) {
        db.prepare(
          `UPDATE package_codes
           SET status = 'AVAILABLE',
               payment_method = '',
               payment_reference = '',
               assigned_customer_id = NULL,
               assigned_customer_code = '',
               reserved_at = NULL,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND status = 'RESERVED'`
        ).run(order.delivered_code_id);
      }

      db.prepare(
        `INSERT INTO crypto_manual_resolutions
         (order_id, order_uid, admin_id, admin_username, action, tx_hash, note)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        order.id,
        order.order_uid,
        input.adminId || null,
        input.adminUsername,
        input.action,
        order.verified_tx_hash || '',
        note
      );

      return db
        .prepare('SELECT * FROM crypto_payment_orders WHERE id = ?')
        .get(order.id) as CryptoPaymentOrderRow;
    }

    // DELIVER_VERIFIED_CODE: allowed ONLY when payment was verified on-chain
    // (PAYMENT CONFIRMED, OVERPAID, or MANUAL REVIEW REQUIRED with verified_tx_hash).
    const allowedStates = new Set([
      'PAYMENT CONFIRMED',
      'OVERPAID',
      'MANUAL REVIEW REQUIRED',
    ]);
    if (!allowedStates.has(order.status) || !order.verified_tx_hash) {
      throw new CryptoPaymentError(
        'Audited manual delivery is only permitted for orders with an on-chain verified transaction hash (PAYMENT CONFIRMED / OVERPAID / MANUAL REVIEW REQUIRED). Run blockchain verification first.',
        409,
        'ONCHAIN_TX_REQUIRED'
      );
    }

    const delivered = finalizeVerifiedPaymentAndDeliverCodeTx(db, {
      orderId: order.id,
      txHash: order.verified_tx_hash,
      network: order.network,
      tokenContractRaw: order.token_contract_raw,
      fromAddress: order.expected_sender_address || '',
      toAddress: order.receiving_wallet_canonical,
      receivedAmountRaw: order.received_amount_raw || order.expected_amount_raw,
      receivedAmountDisplay: order.received_amount_display || order.expected_amount_display,
      confirmations: order.confirmations,
      rawSummaryJson: JSON.stringify({ resolvedByAdmin: input.adminUsername, note }),
      note: `Resolved by ${input.adminUsername}: ${note}`,
      nowIso,
      adminUsername: input.adminUsername,
    });

    db.prepare(
      `INSERT INTO crypto_manual_resolutions
       (order_id, order_uid, admin_id, admin_username, action, tx_hash, note)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      order.id,
      order.order_uid,
      input.adminId || null,
      input.adminUsername,
      input.action,
      order.verified_tx_hash,
      note
    );

    return delivered;
  });

  return tx.immediate();
}
