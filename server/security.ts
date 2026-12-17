import crypto from 'crypto';
import dns from 'dns/promises';
import fs from 'fs';
import net from 'net';
import path from 'path';
import type { NextFunction, Request, Response } from 'express';

export type ContactType = 'telegram' | 'whatsapp' | 'email';

export const STORAGE_DIR = path.resolve(
  process.cwd(),
  process.env.STORAGE_PATH || './storage/samples'
);

export function normalizeContact(
  type: string,
  rawValue: string
): { ok: true; type: ContactType; value: string } | { ok: false; error: string } {
  if (type !== 'telegram' && type !== 'whatsapp' && type !== 'email') {
    return { ok: false, error: 'Contact type must be telegram, whatsapp, or email.' };
  }
  const trimmed = (rawValue || '').trim();
  if (!trimmed) {
    return { ok: false, error: 'Contact information is required.' };
  }

  if (type === 'telegram') {
    let cleaned = trimmed
      .replace(/^https?:\/\/(www\.)?(t\.me|telegram\.me)\//i, '')
      .replace(/^@+/, '')
      .replace(/\/.*$/, '')
      .trim()
      .toLowerCase();

    if (!/^[a-z0-9_]{4,32}$/.test(cleaned)) {
      return {
        ok: false,
        error: 'Enter a valid Telegram username (4-32 letters, numbers, or underscores).',
      };
    }
    return { ok: true, type: 'telegram', value: `@${cleaned}` };
  }

  if (type === 'email') {
    const cleaned = trimmed.toLowerCase();
    const atIdx = cleaned.indexOf('@');
    const localPart = atIdx > 0 ? cleaned.slice(0, atIdx) : '';
    const domainPart = atIdx > 0 ? cleaned.slice(atIdx + 1) : '';
    if (
      cleaned.length > 254 ||
      localPart.length === 0 ||
      localPart.length > 64 ||
      domainPart.length < 3 ||
      cleaned.includes('..') ||
      !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i.test(
        cleaned
      )
    ) {
      return {
        ok: false,
        error: 'Enter a valid email address (e.g. name@example.com).',
      };
    }
    return { ok: true, type: 'email', value: cleaned };
  }

  // WhatsApp normalization: strip formatting, convert leading 00 to +, enforce E.164-like digits
  let digits = trimmed.replace(/[\s\-().]/g, '');
  if (digits.startsWith('00')) {
    digits = '+' + digits.slice(2);
  }
  if (!digits.startsWith('+')) {
    digits = '+' + digits;
  }
  if (!/^\+[1-9]\d{6,15}$/.test(digits)) {
    return {
      ok: false,
      error: 'Enter a valid WhatsApp phone number including country code (e.g. +966501234567).',
    };
  }
  return { ok: true, type: 'whatsapp', value: digits };
}

export function validateSafeUrl(rawUrl: string, allowEmpty = false): string | null {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return allowEmpty ? '' : null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function generateRandomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('hex');
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function generateAccessCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const part = (len: number) => {
    const bytes = crypto.randomBytes(len);
    let out = '';
    for (let i = 0; i < len; i++) {
      out += alphabet[bytes[i] % alphabet.length];
    }
    return out;
  };
  return `VIP-${part(4)}-${part(4)}`;
}

export function generateFiveCharAccessCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(5);
  let out = '';
  for (let i = 0; i < 5; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

export function generateSevenDigitUserId(): string {
  const num = crypto.randomInt(1000000, 10000000);
  return String(num);
}

export type LoginIdentifier =
  | { method: 'user_id'; value: string }
  | { method: 'whatsapp'; value: string }
  | { method: 'telegram'; value: string }
  | { method: 'email'; value: string }
  | { method: 'legacy_code'; value: string };

export function parseLoginIdentifier(rawInput: string): LoginIdentifier | null {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) return null;

  // 1. Exact 7-digit User ID
  if (/^\d{7}$/.test(trimmed)) {
    return { method: 'user_id', value: trimmed };
  }

  // 2. Legacy VIP-XXXX-XXXX access code (backward compatibility)
  if (/^VIP-[A-Z0-9]{4}-[A-Z0-9]{4}$/i.test(trimmed)) {
    return { method: 'legacy_code', value: trimmed.toUpperCase() };
  }

  // 2b. Email address (contains @ not at the start, e.g. user@example.com)
  if (trimmed.includes('@') && !trimmed.startsWith('@')) {
    const emailRes = normalizeContact('email', trimmed);
    if (emailRes.ok) {
      return { method: 'email', value: emailRes.value };
    }
  }

  // 3. International WhatsApp phone number (starts with +, 00, or digits with separators >= 8 digits)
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

  // 4. Telegram username (normalized lowercase with leading @)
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

export function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function isRequestSecure(req: Request): boolean {
  return (
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    (typeof req.headers.origin === 'string' && req.headers.origin.startsWith('https://'))
  );
}

export function setSessionCookie(
  res: Response,
  req: Request,
  name: string,
  token: string,
  maxAgeMs: number
): void {
  const maxAgeSec = Math.floor(maxAgeMs / 1000);
  const secure = isRequestSecure(req);
  const parts = [
    `${name}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSec}`,
  ];
  if (secure) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  const existing = res.getHeader('Set-Cookie');
  const cookieHeader = parts.join('; ');
  if (!existing) {
    res.setHeader('Set-Cookie', [cookieHeader]);
  } else if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing, cookieHeader]);
  } else {
    res.setHeader('Set-Cookie', [String(existing), cookieHeader]);
  }
}

export function clearSessionCookie(res: Response, req: Request, name: string): void {
  const secure = isRequestSecure(req);
  const parts = [`${name}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (secure) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  const existing = res.getHeader('Set-Cookie');
  const cookieHeader = parts.join('; ');
  if (!existing) {
    res.setHeader('Set-Cookie', [cookieHeader]);
  } else if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing, cookieHeader]);
  } else {
    res.setHeader('Set-Cookie', [String(existing), cookieHeader]);
  }
}

export function parseTrustProxy(): boolean | number | string {
  const raw = (process.env.TRUST_PROXY ?? '1').trim();
  if (!raw || raw.toLowerCase() === 'false' || raw === '0') return false;
  if (raw.toLowerCase() === 'true') return true;
  if (/^\d+$/.test(raw)) return Number(raw);
  return raw;
}

export function getClientIp(req: Request): string {
  return (req.ip || req.socket?.remoteAddress || 'unknown').trim();
}

export function getAllowedOrigins(): Set<string> {
  const allowed = new Set<string>();
  const rawList = [
    process.env.ALLOWED_ORIGINS || '',
    process.env.APP_URL || '',
  ]
    .join(',')
    .split(',');

  for (const candidate of rawList) {
    const trimmed = candidate.trim();
    if (!trimmed || trimmed === 'MY_APP_URL') continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        allowed.add(parsed.origin);
      }
    } catch {
      // Ignore malformed env entries safely
    }
  }
  return allowed;
}

export function isOriginAllowed(
  rawOriginOrReferer: string | undefined,
  hostHeader: string
): boolean {
  if (!rawOriginOrReferer || typeof rawOriginOrReferer !== 'string') return false;
  try {
    const parsed = new URL(rawOriginOrReferer);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    if (hostHeader && parsed.host === hostHeader) {
      return true;
    }
    const configured = getAllowedOrigins();
    return configured.has(parsed.origin);
  } catch {
    return false;
  }
}

export function corsMiddleware(req: Request, res: Response, next: NextFunction): void {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  if (!origin) {
    next();
    return;
  }

  const host = (req.headers['x-forwarded-host'] || req.headers.host || '')
    .toString()
    .split(',')[0]
    .trim();

  if (!isOriginAllowed(origin, host)) {
    if (req.originalUrl.startsWith('/api')) {
      res.status(403).json({ error: 'Cross-origin request denied.' });
      return;
    }
    next();
    return;
  }

  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, X-Requested-With, X-Get-Free-Token, X-Sample-Access-Token, X-Telegram-Bot-Api-Secret-Token'
  );

  if (req.method.toUpperCase() === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
}

export function csrfProtection(req: Request, res: Response, next: NextFunction): void {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    next();
    return;
  }
  // Telegram webhooks, ad network postbacks, and future-app S2S endpoints use HMAC/secret signature verification
  if (
    req.path === '/payments/telegram/webhook' ||
    req.path === '/api/payments/telegram/webhook' ||
    req.path === '/payments/telegram/topup-confirm' ||
    req.path === '/api/payments/telegram/topup-confirm' ||
    req.path === '/get-free/ads/postback' ||
    req.path === '/api/get-free/ads/postback' ||
    req.path === '/future-app/registration-codes' ||
    req.path === '/api/future-app/registration-codes' ||
    req.path === '/bot-purchase/webhook' ||
    req.path === '/api/bot-purchase/webhook'
  ) {
    next();
    return;
  }

  const host = (req.headers['x-forwarded-host'] || req.headers.host || '')
    .toString()
    .split(',')[0]
    .trim();

  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  const referer = typeof req.headers.referer === 'string' ? req.headers.referer.trim() : '';

  // Whenever Origin is present, strictly verify it (never bypass via X-Requested-With)
  if (origin) {
    if (isOriginAllowed(origin, host)) {
      next();
      return;
    }
    res.status(403).json({ error: 'CSRF validation failed.' });
    return;
  }

  if (referer) {
    if (isOriginAllowed(referer, host)) {
      next();
      return;
    }
    res.status(403).json({ error: 'CSRF validation failed.' });
    return;
  }

  // Fallback for same-origin/privacy-stripped XHR clients that do not attach Origin/Referer
  if (req.headers['x-requested-with'] === 'XMLHttpRequest') {
    next();
    return;
  }

  res.status(403).json({ error: 'CSRF validation failed.' });
}

interface RateBucket {
  count: number;
  resetAt: number;
}

export function createRateLimiter(options: {
  windowMs: number;
  max: number;
  keyPrefix: string;
}) {
  const buckets = new Map<string, RateBucket>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    // Periodic cleanup
    if (buckets.size > 2000) {
      for (const [k, v] of buckets.entries()) {
        if (v.resetAt <= now) buckets.delete(k);
      }
    }

    const ip = getClientIp(req);
    const key = `${options.keyPrefix}:${ip}`;
    const existing = buckets.get(key);

    if (!existing || existing.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + options.windowMs });
      next();
      return;
    }

    if (existing.count >= options.max) {
      const retryAfterSec = Math.ceil((existing.resetAt - now) / 1000);
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: 'Too many requests. Please wait a moment and try again.',
        retryAfterSec,
      });
      return;
    }

    existing.count += 1;
    next();
  };
}

export function validateImageMagicBytes(
  buffer: Buffer,
  mimetype: string
): { valid: boolean; ext: string; mime: string } {
  if (buffer.length < 12) {
    return { valid: false, ext: '', mime: '' };
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    if (mimetype === 'image/jpeg' || mimetype === 'image/jpg') {
      return { valid: true, ext: '.jpg', mime: 'image/jpeg' };
    }
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    if (mimetype === 'image/png') {
      return { valid: true, ext: '.png', mime: 'image/png' };
    }
  }

  // WEBP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    if (mimetype === 'image/webp') {
      return { valid: true, ext: '.webp', mime: 'image/webp' };
    }
  }

  // GIF: GIF87a or GIF89a
  const gifSig = buffer.subarray(0, 6).toString('ascii');
  if ((gifSig === 'GIF87a' || gifSig === 'GIF89a') && mimetype === 'image/gif') {
    return { valid: true, ext: '.gif', mime: 'image/gif' };
  }

  return { valid: false, ext: '', mime: '' };
}

export function resolveSafeStoragePath(filename: string): string | null {
  if (!filename || typeof filename !== 'string') return null;
  // Strictly allow only safe flat filenames (no directory separators or traversal)
  if (!/^[a-zA-Z0-9._-]+$/.test(filename) || filename.includes('..')) {
    return null;
  }
  const resolved = path.resolve(STORAGE_DIR, filename);
  if (!resolved.startsWith(STORAGE_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

// ============================================================
// SERVER-SIDE SECRET ENCRYPTION (AES-256-GCM, RESTART-SAFE)
// ============================================================

let cachedEncKey: Buffer | null = null;

function getServerEncryptionKey(): Buffer {
  if (cachedEncKey) return cachedEncKey;

  const envKey = (process.env.APP_ENCRYPTION_KEY || '').trim();
  if (envKey) {
    cachedEncKey = crypto.createHash('sha256').update(envKey, 'utf8').digest();
    return cachedEncKey;
  }

  const dbPath = path.resolve(
    process.cwd(),
    process.env.DATABASE_PATH || './data/etebox.db'
  );
  const keyFilePath = path.join(path.dirname(dbPath), '.etebox_secret.key');
  fs.mkdirSync(path.dirname(keyFilePath), { recursive: true });

  if (fs.existsSync(keyFilePath)) {
    const rawHex = fs.readFileSync(keyFilePath, 'utf8').trim();
    if (/^[0-9a-f]{64}$/i.test(rawHex)) {
      cachedEncKey = Buffer.from(rawHex, 'hex');
      return cachedEncKey;
    }
  }

  const generated = crypto.randomBytes(32);
  fs.writeFileSync(keyFilePath, generated.toString('hex'), { mode: 0o600 });
  cachedEncKey = generated;
  return cachedEncKey;
}

export function encryptSecret(plaintext: string): string {
  const key = getServerEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(payload: string | null | undefined): string | null {
  if (!payload || typeof payload !== 'string') return null;
  const parts = payload.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') return null;
  try {
    const key = getServerEncryptionKey();
    const iv = Buffer.from(parts[1], 'hex');
    const tag = Buffer.from(parts[2], 'hex');
    const ciphertext = Buffer.from(parts[3], 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

export function maskSecretHint(secret: string): string {
  const trimmed = (secret || '').trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) {
    return `${trimmed.slice(0, 2)}••••`;
  }
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

/**
 * Validates the existing product download_link field, accepting BOTH:
 * - Format 1: Short bot-independent delivery reference (e.g. LTEwMDQzMjEyMjUxNzM6NzI)
 * - Format 2: Existing full http:// or https:// URL (e.g. https://t.me/OldBot/LTEwMDQzMjEyMjUxNzM6NzI)
 */
export function validateDownloadLinkOrRef(rawValue: string): string | null {
  const trimmed = (rawValue || '').trim();
  if (!trimmed || trimmed.length > 500) return null;

  // Format 1: Short delivery reference token (URL-safe base64 / alphanumeric + _ -)
  if (/^[A-Za-z0-9_-]{4,128}$/.test(trimmed)) {
    return trimmed;
  }

  // Format 2: Standard http/https URL
  return validateSafeUrl(trimmed, false);
}

// ============================================================
// SIGNED SERVER PAYLOADS & RFC 6238 TOTP 2FA HELPERS
// ============================================================

export function derivePurposeSecret(purpose: string): Buffer {
  return crypto
    .createHmac('sha256', getServerEncryptionKey())
    .update(`purpose:${purpose}`, 'utf8')
    .digest();
}

export function signServerPayload(
  payload: Record<string, unknown>,
  ttlMs: number
): string {
  const now = Date.now();
  const fullPayload = {
    ...payload,
    iat: now,
    exp: now + ttlMs,
  };
  const payloadB64 = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getServerEncryptionKey())
    .update(payloadB64, 'utf8')
    .digest('base64url');
  return `${payloadB64}.${sig}`;
}

export function verifyServerPayload(
  token: string,
  expectedPurpose: string
): Record<string, unknown> | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, providedSig] = parts;
  if (!payloadB64 || !providedSig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getServerEncryptionKey())
    .update(payloadB64, 'utf8')
    .digest('base64url');

  if (!timingSafeEqualStr(providedSig, expectedSig)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8')
    ) as Record<string, unknown>;
    if (parsed.purpose !== expectedPurpose) return null;
    if (typeof parsed.exp !== 'number' || parsed.exp <= Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function generateBase32Secret(byteLength = 20): string {
  const bytes = crypto.randomBytes(byteLength);
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function decodeBase32(base32Input: string): Buffer | null {
  const cleaned = base32Input.replace(/=+$/g, '').replace(/\s+/g, '').toUpperCase();
  if (!cleaned || !/^[A-Z2-7]+$/.test(cleaned)) return null;

  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (let i = 0; i < cleaned.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i]);
    if (idx === -1) return null;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function buildOtpAuthUri(params: {
  issuer: string;
  accountName: string;
  secret: string;
}): string {
  const issuerEnc = encodeURIComponent(params.issuer);
  const label = `${issuerEnc}:${encodeURIComponent(params.accountName)}`;
  return `otpauth://totp/${label}?secret=${encodeURIComponent(params.secret)}&issuer=${issuerEnc}&algorithm=SHA1&digits=6&period=30`;
}

export function generateTotpCode(
  base32Secret: string,
  timestampMs = Date.now(),
  periodSec = 30
): string | null {
  const key = decodeBase32(base32Secret);
  if (!key || key.length === 0) return null;

  const counter = Math.floor(timestampMs / 1000 / periodSec);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  counterBuf.writeUInt32BE(counter >>> 0, 4);

  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  const otp = binary % 1_000_000;
  return String(otp).padStart(6, '0');
}

export function verifyTotpCode(
  base32Secret: string,
  rawCode: string,
  windowSteps = 1,
  nowMs = Date.now()
): boolean {
  const cleaned = (rawCode || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(cleaned)) return false;

  for (let offset = -windowSteps; offset <= windowSteps; offset++) {
    const candidate = generateTotpCode(base32Secret, nowMs + offset * 30_000, 30);
    if (candidate && timingSafeEqualStr(cleaned, candidate)) {
      return true;
    }
  }
  return false;
}

export function generateRecoveryCodes(count = 8): string[] {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    const bytes = crypto.randomBytes(8);
    let raw = '';
    for (let j = 0; j < 8; j++) {
      raw += alphabet[bytes[j] % alphabet.length];
    }
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4, 8)}`);
  }
  return codes;
}

// ============================================================
// APPLICATION WAF, SENSITIVE PATH BLOCKING & SSRF PROTECTION
// ============================================================

export type SecurityHook = (params: {
  req: Request;
  eventType: string;
  severity: 'info' | 'warning' | 'high';
  details: string;
}) => void;

const BLOCKED_EXACT_PATHS = new Set([
  '/package.json',
  '/package-lock.json',
  '/bun.lock',
  '/bun.lockb',
  '/yarn.lock',
  '/pnpm-lock.yaml',
  '/tsconfig.json',
  '/vite.config.ts',
  '/server.ts',
  '/metadata.json',
  '/walkthrough.md',
  '/security_hardening_and_incident_response.md',
  '/wp-login.php',
  '/xmlrpc.php',
]);

const BLOCKED_PREFIXES = [
  '/data',
  '/backups',
  '/storage',
  '/server',
  '/scripts',
  '/bot',
  '/etc',
  '/proc',
  '/root',
  '/var/log',
];

const BLOCKED_EXTENSIONS = new Set([
  '.db',
  '.db-wal',
  '.db-shm',
  '.sqlite',
  '.sqlite3',
  '.bak',
  '.sql',
  '.dump',
  '.enc',
  '.key',
  '.pem',
  '.crt',
  '.p12',
  '.map',
  '.log',
]);

function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function blockSensitivePathsMiddleware(options?: {
  isProd?: boolean;
  onSecurityEvent?: SecurityHook;
}) {
  const isProd = options?.isProd ?? process.env.NODE_ENV === 'production';

  return (req: Request, res: Response, next: NextFunction): void => {
    const rawUrl = (req.originalUrl || req.url || '').split('?')[0];
    const decodedOnce = safeDecodeURIComponent(rawUrl);
    const decodedTwice = safeDecodeURIComponent(decodedOnce);
    const candidates = [rawUrl, decodedOnce, decodedTwice, req.path || ''];

    for (const candidate of candidates) {
      if (
        candidate.includes('\0') ||
        candidate.includes('\\') ||
        /(^|[\/\\])\.\.($|[\/\\])/.test(candidate) ||
        /%2e%2e/i.test(rawUrl) ||
        /%252e/i.test(rawUrl)
      ) {
        options?.onSecurityEvent?.({
          req,
          eventType: 'SUSPICIOUS_PATH_PROBE',
          severity: 'high',
          details: `Blocked path traversal probe: ${rawUrl.slice(0, 120)}`,
        });
        res.status(403).json({ error: 'Access denied.' });
        return;
      }
    }

    const normalized = decodedTwice.toLowerCase().replace(/\/+/g, '/');

    if (BLOCKED_EXACT_PATHS.has(normalized)) {
      options?.onSecurityEvent?.({
        req,
        eventType: 'SUSPICIOUS_PATH_PROBE',
        severity: 'high',
        details: `Blocked sensitive root file probe: ${normalized.slice(0, 120)}`,
      });
      res.status(403).json({ error: 'Access denied.' });
      return;
    }

    // Block private server/database/backup/storage directories (still allows /src/assets images)
    for (const prefix of BLOCKED_PREFIXES) {
      if (normalized === prefix || normalized.startsWith(`${prefix}/`)) {
        options?.onSecurityEvent?.({
          req,
          eventType: 'SUSPICIOUS_PATH_PROBE',
          severity: 'high',
          details: `Blocked private directory probe: ${normalized.slice(0, 120)}`,
        });
        res.status(403).json({ error: 'Access denied.' });
        return;
      }
    }

    // Block /src/* in production except /src/assets/*
    if (
      isProd &&
      (normalized === '/src' ||
        (normalized.startsWith('/src/') && !normalized.startsWith('/src/assets/')))
    ) {
      options?.onSecurityEvent?.({
        req,
        eventType: 'SUSPICIOUS_PATH_PROBE',
        severity: 'warning',
        details: `Blocked source path probe: ${normalized.slice(0, 120)}`,
      });
      res.status(404).json({ error: 'Not found.' });
      return;
    }

    // Block dotfiles (/.env, /.git/config, /.etebox_secret.key, etc.), permitting /.well-known and Vite dev cache
    const segments = normalized.split('/').filter(Boolean);
    const isViteDevAsset = !isProd && (normalized.startsWith('/node_modules/.vite/') || normalized.startsWith('/@'));
    if (!isViteDevAsset) {
      for (const seg of segments) {
        if (seg.startsWith('.') && seg !== '.well-known') {
          options?.onSecurityEvent?.({
            req,
            eventType: 'SUSPICIOUS_PATH_PROBE',
            severity: 'high',
            details: `Blocked hidden dotfile probe: ${normalized.slice(0, 120)}`,
          });
          res.status(403).json({ error: 'Access denied.' });
          return;
        }
      }
    }

    // Block sensitive extensions (.db, .sqlite, .bak, .sql, .enc, .key, .map, etc.)
    const ext = path.extname(normalized);
    if (ext && BLOCKED_EXTENSIONS.has(ext)) {
      options?.onSecurityEvent?.({
        req,
        eventType: 'SUSPICIOUS_PATH_PROBE',
        severity: 'high',
        details: `Blocked restricted file extension probe: ${normalized.slice(0, 120)}`,
      });
      res.status(403).json({ error: 'Access denied.' });
      return;
    }

    next();
  };
}

// Fields intentionally permitted to contain arbitrary special symbols/passwords or admin URLs
// (validated separately via bcrypt or validateSafeUrl; still checked for null bytes & prototype pollution)
const WAF_EXEMPT_VALUE_KEYS = new Set([
  'password',
  'confirmPassword',
  'currentPassword',
  'newPassword',
  'samplePassword',
  'sample_access_password',
  'accessCode',
  'access_code',
  'code',
  'videoCode',
  'downloadCode',
  'download_code',
  'botToken',
  'token',
  'webhookSecret',
  'webhook_secret',
  'trongrid_api_key',
  'toncenter_api_key',
  'provider_api_key',
  'postback_secret',
  'secret',
  'downloadLink',
  'download_url',
  'buyLink',
  'payment_url',
  'telegram_link',
  'whatsapp_link',
  'support_link',
  'vip_support_contact_url',
  'vip_bot_url',
  'vip_bot_disabled_message',
  'supportMessageText',
  'instagram_link',
  'twitter_link',
  'youtube_link',
  'android_app_url',
  'apple_app_url',
  'telegram_channel_url',
  'free_storage_url',
  'support_contact_url',
  'entry_get_code_url',
  'provider_video_player_url',
  'video_embed_url',
  'video_url',
  'api_base_url',
  'api_secret',
  'browserFingerprint',
]);

const PROTOTYPE_POLLUTION_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const SQLI_PATTERNS: RegExp[] = [
  /\bunion\s+(all\s+)?select\b/i,
  /\b(select|insert|update|delete|drop|alter|truncate|attach|pragma)\b[\s\S]{1,80}\b(from|into|table|database|sqlite_master|sqlite_schema)\b/i,
  /['"]\s*(or|and)\s+(['"]?\d+['"]?\s*=\s*['"]?\d+['"]?|true|false)\b/i,
  /;\s*(drop|delete|insert|update|alter|create|attach|pragma)\s+/i,
  /\b(waitfor\s+delay|benchmark\s*\(|sleep\s*\(\s*\d)/i,
  /(--|\#|\/\*)\s*(union|select|drop|or\s+1=1)/i,
];

const XSS_PATTERNS: RegExp[] = [
  /<\s*script\b/i,
  /<\s*\/\s*script\s*>/i,
  /\bjavascript\s*:/i,
  /\bvbscript\s*:/i,
  /<\s*(iframe|object|embed|svg|math|img)\b[^>]{0,200}\bon\w+\s*=/i,
  /<\s*(iframe|object|embed)\b/i,
  /\$\{jndi:/i,
];

function findWafViolation(
  value: unknown,
  keyName: string | null,
  depth = 0
): string | null {
  if (depth > 8 || value === null || value === undefined) return null;

  if (typeof value === 'string') {
    if (value.includes('\0')) {
      return `Null byte detected in ${keyName || 'input'}`;
    }
    if (/\$\{jndi:/i.test(value)) {
      return `JNDI exploit pattern detected in ${keyName || 'input'}`;
    }
    if (keyName && WAF_EXEMPT_VALUE_KEYS.has(keyName)) {
      return null;
    }
    for (const pat of SQLI_PATTERNS) {
      if (pat.test(value)) {
        return `SQL injection signature detected in ${keyName || 'input'}`;
      }
    }
    for (const pat of XSS_PATTERNS) {
      if (pat.test(value)) {
        return `XSS/script injection pattern detected in ${keyName || 'input'}`;
      }
    }
    return null;
  }

  if (Array.isArray(value)) {
    for (let i = 0; i < Math.min(value.length, 100); i++) {
      const hit = findWafViolation(value[i], keyName, depth + 1);
      if (hit) return hit;
    }
    return null;
  }

  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    for (const k of Object.keys(obj)) {
      if (PROTOTYPE_POLLUTION_KEYS.has(k)) {
        return `Prototype pollution key "${k}" detected`;
      }
      const hit = findWafViolation(obj[k], k, depth + 1);
      if (hit) return hit;
    }
  }

  return null;
}

export function wafInspectionMiddleware(options?: {
  onSecurityEvent?: SecurityHook;
}) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const rawUrl = req.originalUrl || req.url || '';
    const decodedUrl = safeDecodeURIComponent(safeDecodeURIComponent(rawUrl));

    if (decodedUrl.includes('\0') || /\$\{jndi:/i.test(decodedUrl)) {
      options?.onSecurityEvent?.({
        req,
        eventType: 'WAF_BLOCKED_REQUEST',
        severity: 'high',
        details: `Blocked malicious request URL pattern on ${req.path}`,
      });
      res.status(403).json({ error: 'Request blocked by application security policy.' });
      return;
    }

    // Check URL path itself (excluding query string)
    const pathPart = decodedUrl.split('?')[0];
    for (const pat of [...SQLI_PATTERNS, ...XSS_PATTERNS]) {
      if (pat.test(pathPart)) {
        options?.onSecurityEvent?.({
          req,
          eventType: 'WAF_BLOCKED_REQUEST',
          severity: 'high',
          details: `Blocked malicious payload in URL path (${req.path.slice(0, 80)})`,
        });
        res.status(403).json({ error: 'Request blocked by application security policy.' });
        return;
      }
    }

    // Inspect query parameters
    const queryViolation = findWafViolation(req.query, 'query', 0);
    if (queryViolation) {
      options?.onSecurityEvent?.({
        req,
        eventType: 'WAF_BLOCKED_REQUEST',
        severity: 'warning',
        details: `${queryViolation} on ${req.path.slice(0, 80)}`,
      });
      res.status(403).json({ error: 'Request blocked by application security policy.' });
      return;
    }

    // Inspect JSON/urlencoded body (skipped gracefully for multipart file buffers)
    if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
      const bodyViolation = findWafViolation(req.body, null, 0);
      if (bodyViolation) {
        options?.onSecurityEvent?.({
          req,
          eventType: 'WAF_BLOCKED_REQUEST',
          severity: 'warning',
          details: `${bodyViolation} on ${req.path.slice(0, 80)}`,
        });
        res.status(403).json({ error: 'Request blocked by application security policy.' });
        return;
      }
    }

    next();
  };
}

export class SsrfBlockedError extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(`Blocked server-side request: ${reason}`);
    this.name = 'SsrfBlockedError';
    this.reason = reason;
  }
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  let ip = (rawIp || '').trim().replace(/^\[|\]$/g, '');
  if (!ip) return true;

  // Zone-scoped IPv6 addresses (e.g. fe80::1%eth0) are always non-public
  if (ip.includes('%')) {
    return true;
  }

  const lower = ip.toLowerCase();
  // IPv4-mapped IPv6 dotted form ::ffff:127.0.0.1
  if (lower.startsWith('::ffff:')) {
    const tail = lower.slice(7);
    if (net.isIPv4(tail)) {
      return isPrivateOrReservedIp(tail);
    }
    // Hex-encoded IPv4-mapped IPv6 (::ffff:7f00:1)
    const hexMatch = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(tail);
    if (hexMatch) {
      const hi = parseInt(hexMatch[1], 16);
      const lo = parseInt(hexMatch[2], 16);
      const v4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
      return isPrivateOrReservedIp(v4);
    }
  }

  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map((n) => Number(n));
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b, c] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // IETF / TEST-NET-1
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmark
    if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
    if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
    if (a >= 224) return true; // Multicast & reserved (>= 224.0.0.0)
    return false;
  }

  if (net.isIPv6(ip)) {
    if (lower === '::' || lower === '::1') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // fc00::/7 ULA
    if (/^fe[89ab][0-9a-f]:/i.test(lower) || lower.startsWith('fe80:')) return true; // fe80::/10
    if (/^fec0:/i.test(lower)) return true; // Deprecated site-local
    if (lower.startsWith('ff')) return true; // Multicast ff00::/8
    if (lower.startsWith('2001:db8:') || lower.startsWith('2001:0db8:')) return true;
    return false;
  }

  return true;
}

export async function validateExternalUrlForServerFetch(
  rawUrl: string,
  options?: {
    allowedHosts?: string[];
    requireHttps?: boolean;
    allowLoopbackOverride?: boolean;
    skipDnsLookup?: boolean;
  }
): Promise<{ ok: true; url: URL } | { ok: false; reason: string }> {
  let parsed: URL;
  try {
    parsed = new URL((rawUrl || '').trim());
  } catch {
    return { ok: false, reason: 'Malformed URL.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, reason: `Unsupported protocol "${parsed.protocol}".` };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'Embedded URL credentials are not permitted.' };
  }

  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host) {
    return { ok: false, reason: 'Missing target hostname.' };
  }

  if (
    !options?.allowLoopbackOverride &&
    (host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host === 'metadata.google.internal')
  ) {
    return { ok: false, reason: `Blocked internal hostname "${host}".` };
  }

  if (options?.requireHttps && parsed.protocol !== 'https:' && !options?.allowLoopbackOverride) {
    return { ok: false, reason: 'HTTPS is required for outbound server requests.' };
  }

  if (options?.allowedHosts && options.allowedHosts.length > 0 && !options.allowLoopbackOverride) {
    const allowed = options.allowedHosts.map((h) => h.toLowerCase());
    if (!allowed.includes(host)) {
      return { ok: false, reason: `Hostname "${host}" is outside the permitted allowlist.` };
    }
  }

  if (net.isIP(host)) {
    if (!options?.allowLoopbackOverride && isPrivateOrReservedIp(host)) {
      return { ok: false, reason: `Blocked private or reserved IP address "${host}".` };
    }
    return { ok: true, url: parsed };
  }

  if (!options?.skipDnsLookup && !options?.allowLoopbackOverride) {
    try {
      const records = await dns.lookup(host, { all: true, verbatim: true });
      if (!records || records.length === 0) {
        return { ok: false, reason: `Hostname "${host}" did not resolve to any IP.` };
      }
      for (const rec of records) {
        if (isPrivateOrReservedIp(rec.address)) {
          return {
            ok: false,
            reason: `Hostname "${host}" resolved to restricted IP "${rec.address}".`,
          };
        }
      }
    } catch {
      return { ok: false, reason: `DNS resolution failed for "${host}".` };
    }
  }

  return { ok: true, url: parsed };
}

export async function safeServerFetch(
  rawUrl: string,
  init: RequestInit & {
    timeoutMs?: number;
    maxResponseBytes?: number;
    allowedHosts?: string[];
    requireHttps?: boolean;
    allowLoopbackOverride?: boolean;
    onBlocked?: (reason: string) => void;
  } = {}
): Promise<{ status: number; ok: boolean; headers: Headers; bodyText: string }> {
  const {
    timeoutMs = 15_000,
    maxResponseBytes = 2 * 1024 * 1024,
    allowedHosts,
    requireHttps = false,
    allowLoopbackOverride = false,
    onBlocked,
    signal: externalSignal,
    ...fetchInit
  } = init;

  const check = await validateExternalUrlForServerFetch(rawUrl, {
    allowedHosts,
    requireHttps,
    allowLoopbackOverride,
  });

  if (!check.ok) {
    onBlocked?.(check.reason);
    throw new SsrfBlockedError(check.reason);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    const res = await fetch(check.url.toString(), {
      ...fetchInit,
      redirect: 'manual', // Never follow unvalidated redirects into internal services
      signal: controller.signal,
    });

    if (res.status >= 300 && res.status < 400) {
      const reason = `Outbound HTTP redirect (${res.status}) rejected by SSRF policy.`;
      onBlocked?.(reason);
      throw new SsrfBlockedError(reason);
    }

    const contentLength = Number(res.headers.get('content-length') || 0);
    if (contentLength > maxResponseBytes) {
      throw new Error(`Outbound response exceeds maximum allowed size (${maxResponseBytes} bytes).`);
    }

    const reader = res.body?.getReader();
    if (!reader) {
      return { status: res.status, ok: res.ok, headers: res.headers, bodyText: '' };
    }

    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxResponseBytes) {
          await reader.cancel().catch(() => {});
          throw new Error(`Outbound response stream exceeded ${maxResponseBytes} bytes.`);
        }
        chunks.push(value);
      }
    }

    const bodyText = Buffer.concat(chunks).toString('utf8');
    return { status: res.status, ok: res.ok, headers: res.headers, bodyText };
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}



