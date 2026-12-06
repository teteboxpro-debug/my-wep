import type { NextFunction, Request, Response } from 'express';
import { getDb, getSettingsMap } from './db.ts';
import { clearSessionCookie, generateRandomToken, hashToken } from './security.ts';

export const USER_COOKIE_NAME = 'etebox_user_session';
export const ADMIN_COOKIE_NAME = 'etebox_admin_session';
export const USER_SESSION_TTL_MS = 3 * 60 * 60 * 1000; // Exact 3-hour user session
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // Admin session TTL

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
  session_expires_at?: string;
}

export interface AuthenticatedAdmin {
  id: number;
  username: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
      admin?: AuthenticatedAdmin;
    }
  }
}

export function createSession(
  role: 'user' | 'admin',
  subjectId: number,
  ttlMs = role === 'user' ? USER_SESSION_TTL_MS : SESSION_TTL_MS
): { token: string; expiresAt: string } {
  const db = getDb();
  const rawToken = generateRandomToken(32);
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + ttlMs).toISOString();

  // Prune expired sessions opportunistically
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(new Date().toISOString());

  db.prepare(
    'INSERT INTO sessions (token_hash, role, subject_id, expires_at) VALUES (?, ?, ?, ?)'
  ).run(tokenHash, role, subjectId, expiresAt);

  return { token: rawToken, expiresAt };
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
              login_failed_attempts, activated_at, last_login, created_at
       FROM users WHERE id = ?`
    )
    .get(session.subject_id) as AuthenticatedUser | undefined;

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

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const rawToken = req.cookies?.[ADMIN_COOKIE_NAME] as string | undefined;
  if (!rawToken) {
    res.status(401).json({ error: 'Administrator authentication required.' });
    return;
  }

  const db = getDb();
  const now = new Date().toISOString();
  const session = db
    .prepare(
      `SELECT subject_id FROM sessions
       WHERE token_hash = ? AND role = 'admin' AND expires_at > ?`
    )
    .get(hashToken(rawToken), now) as { subject_id: number } | undefined;

  if (!session) {
    clearSessionCookie(res, req, ADMIN_COOKIE_NAME);
    res.status(401).json({ error: 'Administrator session expired.' });
    return;
  }

  const admin = db
    .prepare('SELECT id, username FROM admins WHERE id = ?')
    .get(session.subject_id) as AuthenticatedAdmin | undefined;

  if (!admin) {
    revokeSessionToken(rawToken);
    clearSessionCookie(res, req, ADMIN_COOKIE_NAME);
    res.status(401).json({ error: 'Administrator account not found.' });
    return;
  }

  req.admin = admin;
  next();
}
