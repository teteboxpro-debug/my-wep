import crypto from 'crypto';
import path from 'path';
import type { NextFunction, Request, Response } from 'express';

export type ContactType = 'telegram' | 'whatsapp';

export const STORAGE_DIR = path.resolve(
  process.cwd(),
  process.env.STORAGE_PATH || './storage/samples'
);

export function normalizeContact(
  type: string,
  rawValue: string
): { ok: true; type: ContactType; value: string } | { ok: false; error: string } {
  if (type !== 'telegram' && type !== 'whatsapp') {
    return { ok: false, error: 'Contact type must be telegram or whatsapp.' };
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

export function csrfProtection(req: Request, res: Response, next: NextFunction): void {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    next();
    return;
  }
  // Telegram webhooks use their own constant-time secret token verification
  if (
    req.path === '/payments/telegram/webhook' ||
    req.path === '/api/payments/telegram/webhook' ||
    req.path === '/payments/telegram/topup-confirm' ||
    req.path === '/api/payments/telegram/topup-confirm'
  ) {
    next();
    return;
  }

  const customHeader = req.headers['x-requested-with'];
  if (customHeader === 'XMLHttpRequest') {
    next();
    return;
  }

  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] || req.headers.host || '')
    .toString()
    .split(',')[0]
    .trim();

  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === host) {
        next();
        return;
      }
    } catch {
      // fall through to 403
    }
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

    const ip =
      (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
      req.ip ||
      'unknown';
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
