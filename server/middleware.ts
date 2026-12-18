import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { getDb, getSettingsMap } from './db.ts';
import {
  clearSessionCookie,
  derivePurposeSecret,
  generateRandomToken,
  getClientIp,
  hashToken,
  timingSafeEqualStr,
} from './security.ts';
import { logSecurityEvent, trackFailedAttemptSignal } from './securityDb.ts';

export const USER_COOKIE_NAME = 'etebox_user_session';
export const FREE_STORE_COOKIE_NAME = 'etebox_free_store_session';
export const ADMIN_COOKIE_NAME = 'etebox_admin_session';
export const DEVICE_COOKIE_NAME = 'etebox_did';
export const USER_SESSION_TTL_MS = 3 * 60 * 60 * 1000; // Exact 3-hour user session
export const FREE_STORE_SESSION_TTL_MS = 3 * 60 * 60 * 1000; // Exact 3-hour FREE STORE session
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // Admin session TTL
export const DEVICE_COOKIE_TTL_MS = 400 * 24 * 60 * 60 * 1000; // 400 days first-party device cookie

export function signDeviceToken(rawDeviceId: string): string {
  const sig = crypto
    .createHmac('sha256', derivePurposeSecret('device_identity'))
    .update(`did:${rawDeviceId}`, 'utf8')
    .digest('base64url');
  return `did.${rawDeviceId}.${sig}`;
}

export function verifySignedDeviceToken(token: string | undefined): {
  valid: boolean;
  rawDeviceId: string | null;
  tampered: boolean;
} {
  if (!token || typeof token !== 'string' || !token.trim()) {
    return { valid: false, rawDeviceId: null, tampered: false };
  }
  const parts = token.trim().split('.');
  if (parts.length !== 3 || parts[0] !== 'did') {
    return { valid: false, rawDeviceId: null, tampered: true };
  }
  const [, rawDeviceId, providedSig] = parts;
  if (!/^[a-f0-9]{32,64}$/i.test(rawDeviceId) || !providedSig) {
    return { valid: false, rawDeviceId: null, tampered: true };
  }
  const expectedSig = crypto
    .createHmac('sha256', derivePurposeSecret('device_identity'))
    .update(`did:${rawDeviceId}`, 'utf8')
    .digest('base64url');
  if (!timingSafeEqualStr(providedSig, expectedSig)) {
    return { valid: false, rawDeviceId: null, tampered: true };
  }
  return { valid: true, rawDeviceId, tampered: false };
}

export interface AuthenticatedUser {
  id: number;
  user_code: string;
  username: string;
  contact_type: 'telegram' | 'whatsapp' | 'email';
  contact_value: string;
  access_code: string | null;
  access_code_used: number;
  status: 'active' | 'blocked' | 'pending';
  account_stage: 'new' | 'paid' | 'active' | 'rejected';
  failed_attempts: number;
  login_failed_attempts: number;
  activated_at: string | null;
  last_login: string | null;
  created_at: string;
  has_password?: boolean;
  session_expires_at?: string;
}

export interface AuthenticatedFreeUser {
  id: number;
  user_code: string;
  username: string;
  contact_type: 'telegram' | 'whatsapp' | 'email';
  contact_value: string;
  referral_code: string;
  points_balance: number;
  status: 'active' | 'blocked';
  last_login: string | null;
  created_at: string;
  session_expires_at?: string;
}

export interface AuthenticatedAdmin {
  id: number;
  username: string;
  reauth_at?: string | null;
  session_token_hash?: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
      freeUser?: AuthenticatedFreeUser;
      admin?: AuthenticatedAdmin;
    }
  }
}

export function createSession(
  role: 'user' | 'admin',
  subjectId: number,
  ttlMs = role === 'user' ? USER_SESSION_TTL_MS : SESSION_TTL_MS,
  ipAddress?: string | null
): { token: string; tokenHash: string; expiresAt: string } {
  const db = getDb();
  const rawToken = generateRandomToken(32);
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + ttlMs).toISOString();
  const reauthAt = role === 'admin' ? new Date().toISOString() : null;

  // Prune expired sessions opportunistically
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(new Date().toISOString());

  db.prepare(
    'INSERT INTO sessions (token_hash, role, subject_id, expires_at, reauth_at, ip_address) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(tokenHash, role, subjectId, expiresAt, reauthAt, ipAddress || null);

  return { token: rawToken, tokenHash, expiresAt };
}

export function revokeSessionToken(rawToken: string | undefined): void {
  if (!rawToken) return;
  const db = getDb();
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(rawToken));
}

export function revokeAllSubjectSessions(role: 'user' | 'admin', subjectId: number): void {
  const db = getDb();
  db.prepare('DELETE FROM sessions WHERE role = ? AND subject_id = ?').run(
    role,
    subjectId
  );
}

export function revokeOtherSubjectSessions(
  role: 'user' | 'admin',
  subjectId: number,
  keepTokenHash: string
): void {
  const db = getDb();
  db.prepare('DELETE FROM sessions WHERE role = ? AND subject_id = ? AND token_hash != ?').run(
    role,
    subjectId,
    keepTokenHash
  );
}

export function createFreeStoreSession(
  freeUserId: number,
  ttlMs = FREE_STORE_SESSION_TTL_MS,
  ipAddress?: string | null
): { token: string; tokenHash: string; expiresAt: string } {
  const db = getDb();
  const rawToken = generateRandomToken(32);
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + ttlMs).toISOString();

  db.prepare('DELETE FROM free_store_sessions WHERE expires_at <= ?').run(new Date().toISOString());
  db.prepare(
    'INSERT INTO free_store_sessions (token_hash, free_user_id, expires_at, ip_address) VALUES (?, ?, ?, ?)'
  ).run(tokenHash, freeUserId, expiresAt, ipAddress || null);

  return { token: rawToken, tokenHash, expiresAt };
}

export function revokeFreeStoreSessionToken(rawToken: string | undefined): void {
  if (!rawToken) return;
  const db = getDb();
  try {
    db.prepare('DELETE FROM free_store_sessions WHERE token_hash = ?').run(hashToken(rawToken));
  } catch {
    // ignore if table not initialized yet
  }
}

export function revokeAllFreeUserSessions(freeUserId: number): void {
  const db = getDb();
  try {
    db.prepare('DELETE FROM free_store_sessions WHERE free_user_id = ?').run(freeUserId);
  } catch {
    // ignore if table not initialized yet
  }
}

/**
 * Verifies a valid, unexpired 3-hour user session without extending it.
 * Allows authenticated users who are awaiting initial activation to reach /api/auth/me and /api/auth/activate.
 */
export function requireAuthenticatedUser(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const rawToken = req.cookies?.[USER_COOKIE_NAME] as string | undefined;
  if (!rawToken) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const db = getDb();
  const now = new Date().toISOString();
  const session = db
    .prepare(
      `SELECT subject_id, expires_at FROM sessions
       WHERE token_hash = ? AND role = 'user' AND expires_at > ?`
    )
    .get(hashToken(rawToken), now) as
    | { subject_id: number; expires_at: string }
    | undefined;

  if (!session) {
    // Delete expired session row if present
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(rawToken));
    clearSessionCookie(res, req, USER_COOKIE_NAME);
    res.status(401).json({
      sessionExpired: true,
      error: 'Your 3-hour session has expired. Please log in again.',
    });
    return;
  }

  const user = db
    .prepare(
      `SELECT id, user_code, username, contact_type, contact_value, access_code,
              access_code_used, status, account_stage, failed_attempts,
              login_failed_attempts, activated_at, last_login, created_at,
              CASE WHEN password_hash IS NOT NULL AND password_hash != '' THEN 1 ELSE 0 END AS has_password
       FROM users WHERE id = ?`
    )
    .get(session.subject_id) as (Omit<AuthenticatedUser, 'has_password'> & { has_password: number }) | undefined;

  if (!user) {
    revokeSessionToken(rawToken);
    clearSessionCookie(res, req, USER_COOKIE_NAME);
    res.status(401).json({ error: 'Account not found.' });
    return;
  }

  if (user.status === 'blocked' || user.account_stage === 'rejected') {
    revokeAllSubjectSessions('user', user.id);
    clearSessionCookie(res, req, USER_COOKIE_NAME);
    const settings = getSettingsMap(db);
    res.status(403).json({
      blocked: true,
      error:
        'YOUR ACCOUNT HAS BEEN BLOCKED! You have used all allowed login attempts. Please contact support.',
      supportLink: settings.support_link || settings.telegram_link || '',
    });
    return;
  }

  req.user = {
    ...user,
    has_password: Boolean(user.has_password),
    session_expires_at: session.expires_at,
  };
  next();
}

/**
 * Requires both an unexpired 3-hour user session AND a permanently ACTIVE account.
 */
export function requireUser(req: Request, res: Response, next: NextFunction): void {
  requireAuthenticatedUser(req, res, () => {
    if (!req.user) return;
    if (req.user.status !== 'active' || req.user.account_stage !== 'active') {
      res.status(403).json({
        activationRequired: true,
        error: 'Account activation is required before accessing the store.',
      });
      return;
    }
    next();
  });
}

/**
 * Verifies a valid, unexpired 3-hour FREE STORE session strictly against
 * free_store_sessions + free_store_users. Never reads VIP users or VIP cookies.
 */
export function requireAuthenticatedFreeUser(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const rawToken = req.cookies?.[FREE_STORE_COOKIE_NAME] as string | undefined;
  if (!rawToken) {
    res.status(401).json({ error: 'FREE STORE authentication required.' });
    return;
  }

  const db = getDb();
  const now = new Date().toISOString();
  let session: { free_user_id: number; expires_at: string } | undefined;
  try {
    session = db
      .prepare(
        `SELECT free_user_id, expires_at FROM free_store_sessions
         WHERE token_hash = ? AND expires_at > ?`
      )
      .get(hashToken(rawToken), now) as
      | { free_user_id: number; expires_at: string }
      | undefined;
  } catch {
    clearSessionCookie(res, req, FREE_STORE_COOKIE_NAME);
    res.status(401).json({ error: 'FREE STORE authentication required.' });
    return;
  }

  if (!session) {
    try {
      db.prepare('DELETE FROM free_store_sessions WHERE token_hash = ?').run(hashToken(rawToken));
    } catch {
      // ignore
    }
    clearSessionCookie(res, req, FREE_STORE_COOKIE_NAME);
    res.status(401).json({
      sessionExpired: true,
      error: 'Your FREE STORE session has expired. Please sign in again.',
    });
    return;
  }

  const freeUser = db
    .prepare(
      `SELECT id, user_code, username, contact_type, contact_value, referral_code,
              points_balance, status, last_login, created_at
       FROM free_store_users WHERE id = ?`
    )
    .get(session.free_user_id) as AuthenticatedFreeUser | undefined;

  if (!freeUser) {
    revokeFreeStoreSessionToken(rawToken);
    clearSessionCookie(res, req, FREE_STORE_COOKIE_NAME);
    res.status(401).json({ error: 'FREE STORE account not found.' });
    return;
  }

  if (freeUser.status === 'blocked') {
    revokeAllFreeUserSessions(freeUser.id);
    clearSessionCookie(res, req, FREE_STORE_COOKIE_NAME);
    res.status(403).json({
      blocked: true,
      error: 'YOUR FREE STORE ACCOUNT HAS BEEN BLOCKED. Please contact support.',
    });
    return;
  }

  req.freeUser = {
    ...freeUser,
    session_expires_at: session.expires_at,
  };
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const rawToken = req.cookies?.[ADMIN_COOKIE_NAME] as string | undefined;
  const db = getDb();
  const clientIp = getClientIp(req);

  if (!rawToken) {
    const spike = trackFailedAttemptSignal(`unauth_admin:${clientIp}`, 5 * 60_000, 3);
    logSecurityEvent(db, {
      severity: spike.thresholdReached ? 'high' : 'warning',
      eventType: 'UNAUTHORIZED_ADMIN_ACCESS',
      actorType: 'anonymous',
      ipAddress: clientIp,
      path: req.originalUrl,
      details: 'Unauthenticated request attempted to access protected admin endpoint.',
    });
    res.status(401).json({ error: 'Administrator authentication required.' });
    return;
  }

  const now = new Date().toISOString();
  const tokenHash = hashToken(rawToken);
  const session = db
    .prepare(
      `SELECT subject_id, reauth_at FROM sessions
       WHERE token_hash = ? AND role = 'admin' AND expires_at > ?`
    )
    .get(tokenHash, now) as { subject_id: number; reauth_at: string | null } | undefined;

  if (!session) {
    clearSessionCookie(res, req, ADMIN_COOKIE_NAME);
    const spike = trackFailedAttemptSignal(`unauth_admin:${clientIp}`, 5 * 60_000, 3);
    logSecurityEvent(db, {
      severity: spike.thresholdReached ? 'high' : 'warning',
      eventType: 'UNAUTHORIZED_ADMIN_ACCESS',
      actorType: 'anonymous',
      ipAddress: clientIp,
      path: req.originalUrl,
      details: 'Expired or revoked admin session attempted to access protected admin endpoint.',
    });
    res.status(401).json({ error: 'Administrator session expired.' });
    return;
  }

  const admin = db
    .prepare('SELECT id, username FROM admins WHERE id = ?')
    .get(session.subject_id) as { id: number; username: string } | undefined;

  if (!admin) {
    revokeSessionToken(rawToken);
    clearSessionCookie(res, req, ADMIN_COOKIE_NAME);
    res.status(401).json({ error: 'Administrator account not found.' });
    return;
  }

  req.admin = {
    ...admin,
    reauth_at: session.reauth_at,
    session_token_hash: tokenHash,
  };
  next();
}

export function isAdminRecentlyReauthenticated(
  admin: AuthenticatedAdmin | undefined,
  maxAgeMs = 15 * 60 * 1000
): boolean {
  if (!admin?.reauth_at) return false;
  const ts = Date.parse(admin.reauth_at);
  return !Number.isNaN(ts) && Date.now() - ts <= maxAgeMs;
}

