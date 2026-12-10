import crypto from 'crypto';
import type Database from 'better-sqlite3';
import {
  decryptSecret,
  encryptSecret,
  generateRecoveryCodes,
  getClientIp,
  hashToken,
  signServerPayload,
  verifyServerPayload,
  verifyTotpCode,
} from './security.ts';
import type { Request } from 'express';

const initializedDbs = new WeakSet<Database.Database>();

function ensureColumn(
  db: Database.Database,
  table: string,
  column: string,
  definition: string
): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export function ensureSecurityTables(db: Database.Database): void {
  if (initializedDbs.has(db)) return;

  ensureColumn(db, 'admins', 'totp_secret_enc', 'TEXT');
  ensureColumn(db, 'admins', 'totp_enabled', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'admins', 'totp_recovery_hashes', 'TEXT');
  ensureColumn(db, 'sessions', 'reauth_at', 'TEXT');
  ensureColumn(db, 'sessions', 'ip_address', 'TEXT');

  db.exec(`
    CREATE TABLE IF NOT EXISTS admin_audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      admin_id INTEGER,
      admin_username TEXT NOT NULL,
      action TEXT NOT NULL,
      target_type TEXT,
      target_id TEXT,
      details TEXT,
      ip_address TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_admin_audit_created ON admin_audit_logs(id DESC);

    CREATE TABLE IF NOT EXISTS security_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      severity TEXT NOT NULL CHECK(severity IN ('info', 'warning', 'high')),
      event_type TEXT NOT NULL,
      actor_type TEXT,
      actor_identifier TEXT,
      ip_address TEXT,
      path TEXT,
      details TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_security_events_created ON security_events(id DESC);
  `);

  initializedDbs.add(db);
}

const MAX_LOG_ROWS = 5000;
const LOG_RETENTION_DAYS = 90;
const alertDedupeCache = new Map<string, number>();
const signalBurstTracker = new Map<string, { count: number; resetAt: number }>();
let writeCounter = 0;

export function maskSensitiveLogText(raw: string): string {
  return String(raw || '')
    .replace(/\b\d{5,15}:[A-Za-z0-9_-]{16,}\b/g, '[REDACTED_BOT_TOKEN]')
    .replace(/\bBearer\s+[A-Za-z0-9._-]{10,}\b/gi, 'Bearer [REDACTED]')
    .replace(/\b([A-Za-z0-9_-]{24,})\.([A-Za-z0-9_-]{24,})\b/g, '[REDACTED_SIGNED_TOKEN]')
    .replace(/\b[a-f0-9]{48,}\b/gi, '[REDACTED_HEX]')
    .replace(
      /((?:password|passwd|secret|token|apiKey|api_key|key)=)([^\s&;,]+)/gi,
      '$1[REDACTED]'
    );
}

export function trackFailedAttemptSignal(
  key: string,
  windowMs: number,
  threshold: number
): { count: number; thresholdReached: boolean } {
  const now = Date.now();
  if (signalBurstTracker.size > 3000) {
    for (const [k, v] of signalBurstTracker.entries()) {
      if (v.resetAt <= now) signalBurstTracker.delete(k);
    }
  }
  const existing = signalBurstTracker.get(key);
  if (!existing || existing.resetAt <= now) {
    signalBurstTracker.set(key, { count: 1, resetAt: now + windowMs });
    return { count: 1, thresholdReached: 1 >= threshold };
  }
  existing.count += 1;
  return { count: existing.count, thresholdReached: existing.count >= threshold };
}

function pruneAuditAndSecurityLogs(db: Database.Database): void {
  writeCounter += 1;
  if (writeCounter % 25 !== 0) return;

  try {
    db.prepare(
      `DELETE FROM security_events
       WHERE created_at < datetime('now', '-' || ? || ' days')
          OR id NOT IN (SELECT id FROM security_events ORDER BY id DESC LIMIT ?)`
    ).run(LOG_RETENTION_DAYS, MAX_LOG_ROWS);

    db.prepare(
      `DELETE FROM admin_audit_logs
       WHERE created_at < datetime('now', '-' || ? || ' days')
          OR id NOT IN (SELECT id FROM admin_audit_logs ORDER BY id DESC LIMIT ?)`
    ).run(LOG_RETENTION_DAYS, MAX_LOG_ROWS);
  } catch {
    // Pruning must never disrupt active requests
  }
}

export function emitAdminSecurityAlert(
  db: Database.Database,
  params: {
    alertKey: string;
    message: string;
    dedupeWindowMs?: number;
  }
): void {
  try {
    const now = Date.now();
    const dedupeMs = params.dedupeWindowMs ?? 5 * 60 * 1000;
    if (alertDedupeCache.size > 500) {
      for (const [k, expires] of alertDedupeCache.entries()) {
        if (expires <= now) alertDedupeCache.delete(k);
      }
    }
    const lastSent = alertDedupeCache.get(params.alertKey);
    if (lastSent && lastSent > now) {
      return;
    }
    alertDedupeCache.set(params.alertKey, now + dedupeMs);

    const safeMessage = maskSensitiveLogText(params.message).slice(0, 350);
    db.prepare(
      `INSERT INTO notifications (type, message, is_read)
       VALUES ('security_alert', ?, 0)`
    ).run(safeMessage);
  } catch {
    // Alert emission failure must never crash requests
  }
}

const ALERTABLE_HIGH_EVENTS = new Set([
  'ADMIN_ACCOUNT_LOCKED',
  'ADMIN_2FA_LOCKED',
  'ADMIN_2FA_DISABLED',
  'ADMIN_CREDENTIALS_UPDATED',
  'ADMIN_LOGIN_UNKNOWN_USER',
  'UNAUTHORIZED_ADMIN_ACCESS',
  'SUSPICIOUS_PATH_PROBE',
  'WAF_BLOCKED_REQUEST',
  'SSRF_BLOCKED',
  'REPEATED_RECHARGE_CODE_FAILURE',
  'REPEATED_ACCESS_CODE_FAILURE',
  'UNUSUAL_BALANCE_OR_POINTS_CHANGE',
  'BOT_BURST_ABUSE_DETECTED',
]);

export function logAdminAudit(
  db: Database.Database,
  params: {
    adminId?: number | null;
    adminUsername: string;
    action: string;
    targetType?: string;
    targetId?: string | number | null;
    details?: string;
    req?: Request;
  }
): void {
  try {
    ensureSecurityTables(db);
    db.prepare(
      `INSERT INTO admin_audit_logs
       (admin_id, admin_username, action, target_type, target_id, details, ip_address)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      params.adminId ?? null,
      String(params.adminUsername || 'unknown').slice(0, 64),
      String(params.action).slice(0, 80),
      params.targetType ? String(params.targetType).slice(0, 50) : null,
      params.targetId !== undefined && params.targetId !== null
        ? String(params.targetId).slice(0, 80)
        : null,
      params.details ? maskSensitiveLogText(String(params.details)).slice(0, 400) : null,
      params.req ? getClientIp(params.req) : null
    );
    pruneAuditAndSecurityLogs(db);
  } catch {
    // Audit failure must never crash primary transaction flow
  }
}

export function logSecurityEvent(
  db: Database.Database,
  params: {
    severity: 'info' | 'warning' | 'high';
    eventType: string;
    actorType?: string;
    actorIdentifier?: string;
    ipAddress?: string | null;
    path?: string | null;
    details?: string;
  }
): void {
  try {
    ensureSecurityTables(db);
    const safePath = params.path ? maskSensitiveLogText(String(params.path)).slice(0, 120) : null;
    const safeDetails = params.details
      ? maskSensitiveLogText(String(params.details)).slice(0, 400)
      : null;

    db.prepare(
      `INSERT INTO security_events
       (severity, event_type, actor_type, actor_identifier, ip_address, path, details)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      params.severity,
      String(params.eventType).slice(0, 80),
      params.actorType ? String(params.actorType).slice(0, 40) : null,
      params.actorIdentifier ? maskSensitiveLogText(String(params.actorIdentifier)).slice(0, 80) : null,
      params.ipAddress ? String(params.ipAddress).slice(0, 64) : null,
      safePath,
      safeDetails
    );

    if (params.severity === 'high' && ALERTABLE_HIGH_EVENTS.has(params.eventType)) {
      emitAdminSecurityAlert(db, {
        alertKey: `${params.eventType}:${params.ipAddress || params.actorIdentifier || 'global'}`,
        message: `Security Alert [${params.eventType}]: ${safeDetails || 'High-severity security event detected.'}${
          params.ipAddress ? ` (IP: ${params.ipAddress})` : ''
        }`,
      });
    }

    pruneAuditAndSecurityLogs(db);
  } catch {
    // Non-fatal logging guard
  }
}

export function listAdminAuditLogs(db: Database.Database, limit = 150) {
  ensureSecurityTables(db);
  return db
    .prepare(
      `SELECT id, admin_id, admin_username, action, target_type, target_id, details, ip_address, created_at
       FROM admin_audit_logs
       ORDER BY id DESC
       LIMIT ?`
    )
    .all(limit);
}

export function listSecurityEvents(db: Database.Database, limit = 150) {
  ensureSecurityTables(db);
  return db
    .prepare(
      `SELECT id, severity, event_type, actor_type, actor_identifier, ip_address, path, details, created_at
       FROM security_events
       ORDER BY id DESC
       LIMIT ?`
    )
    .all(limit);
}

// ============================================================
// ADMIN 2FA (TOTP + HASHED RECOVERY CODES) & CHALLENGE TOKENS
// ============================================================

export function getAdminSecurityInfo(
  db: Database.Database,
  adminId: number
): { totpEnabled: boolean; recoveryCodesRemaining: number } {
  ensureSecurityTables(db);
  const row = db
    .prepare('SELECT totp_enabled, totp_recovery_hashes FROM admins WHERE id = ?')
    .get(adminId) as
    | { totp_enabled: number; totp_recovery_hashes: string | null }
    | undefined;
  if (!row) {
    return { totpEnabled: false, recoveryCodesRemaining: 0 };
  }
  let remaining = 0;
  if (row.totp_recovery_hashes) {
    try {
      const parsed = JSON.parse(row.totp_recovery_hashes);
      if (Array.isArray(parsed)) remaining = parsed.length;
    } catch {
      remaining = 0;
    }
  }
  return {
    totpEnabled: row.totp_enabled === 1,
    recoveryCodesRemaining: remaining,
  };
}

export function createAdmin2faSetupToken(adminId: number, secret: string): string {
  return signServerPayload(
    {
      purpose: 'admin_2fa_setup',
      adminId,
      secret,
      nonce: crypto.randomBytes(8).toString('hex'),
    },
    10 * 60 * 1000
  );
}

export function verifyAdmin2faSetupToken(
  token: string,
  expectedAdminId: number
): string | null {
  const payload = verifyServerPayload(token, 'admin_2fa_setup');
  if (!payload || payload.adminId !== expectedAdminId || typeof payload.secret !== 'string') {
    return null;
  }
  return payload.secret;
}

export function createAdmin2faLoginChallenge(adminId: number, username: string): string {
  return signServerPayload(
    {
      purpose: 'admin_2fa_login',
      adminId,
      username,
      nonce: crypto.randomBytes(12).toString('hex'),
    },
    5 * 60 * 1000
  );
}

export function verifyAdmin2faLoginChallenge(
  token: string
): { adminId: number; username: string } | null {
  const payload = verifyServerPayload(token, 'admin_2fa_login');
  if (
    !payload ||
    typeof payload.adminId !== 'number' ||
    typeof payload.username !== 'string'
  ) {
    return null;
  }
  return { adminId: payload.adminId, username: payload.username };
}

export function enableAdminTwoFactor(
  db: Database.Database,
  adminId: number,
  base32Secret: string
): string[] {
  ensureSecurityTables(db);
  const recoveryCodes = generateRecoveryCodes(8);
  const hashedCodes = recoveryCodes.map((c) => hashToken(c.replace(/[^A-Z0-9]/gi, '').toUpperCase()));
  db.prepare(
    `UPDATE admins
     SET totp_secret_enc = ?, totp_enabled = 1, totp_recovery_hashes = ?
     WHERE id = ?`
  ).run(encryptSecret(base32Secret), JSON.stringify(hashedCodes), adminId);
  return recoveryCodes;
}

export function disableAdminTwoFactor(db: Database.Database, adminId: number): void {
  ensureSecurityTables(db);
  db.prepare(
    `UPDATE admins
     SET totp_secret_enc = NULL, totp_enabled = 0, totp_recovery_hashes = NULL
     WHERE id = ?`
  ).run(adminId);
}

export function verifyAdminTotpOrRecovery(
  db: Database.Database,
  adminId: number,
  codeInput: string
): { ok: true; usedRecovery: boolean } | { ok: false } {
  ensureSecurityTables(db);
  const row = db
    .prepare('SELECT totp_enabled, totp_secret_enc, totp_recovery_hashes FROM admins WHERE id = ?')
    .get(adminId) as
    | {
        totp_enabled: number;
        totp_secret_enc: string | null;
        totp_recovery_hashes: string | null;
      }
    | undefined;

  if (!row || row.totp_enabled !== 1) {
    return { ok: false };
  }

  const secret = decryptSecret(row.totp_secret_enc);
  const cleanDigits = (codeInput || '').replace(/\s+/g, '');
  if (secret && /^\d{6}$/.test(cleanDigits) && verifyTotpCode(secret, cleanDigits, 1)) {
    return { ok: true, usedRecovery: false };
  }

  // Try one-time recovery code
  const normalizedRec = (codeInput || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (normalizedRec.length >= 8 && row.totp_recovery_hashes) {
    try {
      const hashes = JSON.parse(row.totp_recovery_hashes) as string[];
      if (Array.isArray(hashes)) {
        const candidateHash = hashToken(normalizedRec);
        const matchIdx = hashes.findIndex((h) => h === candidateHash);
        if (matchIdx >= 0) {
          const remaining = hashes.filter((_, idx) => idx !== matchIdx);
          db.prepare('UPDATE admins SET totp_recovery_hashes = ? WHERE id = ?').run(
            JSON.stringify(remaining),
            adminId
          );
          return { ok: true, usedRecovery: true };
        }
      }
    } catch {
      // ignore invalid JSON
    }
  }

  return { ok: false };
}

export function markSessionReauthenticated(db: Database.Database, tokenHash: string): void {
  ensureSecurityTables(db);
  db.prepare('UPDATE sessions SET reauth_at = ? WHERE token_hash = ?').run(
    new Date().toISOString(),
    tokenHash
  );
}

export async function verifyAdminReauthOrRespond(
  req: Request,
  res: import('express').Response,
  maxAgeMs = 15 * 60 * 1000
): Promise<boolean> {
  const admin = req.admin;
  if (!admin) {
    res.status(401).json({ error: 'Administrator authentication required.' });
    return false;
  }

  if (admin.reauth_at) {
    const ts = Date.parse(admin.reauth_at);
    if (!Number.isNaN(ts) && Date.now() - ts <= maxAgeMs) {
      return true;
    }
  }

  const confirmPassword =
    typeof req.body?.confirmPassword === 'string'
      ? req.body.confirmPassword
      : typeof req.body?.currentPassword === 'string'
      ? req.body.currentPassword
      : '';

  if (!confirmPassword) {
    res.status(403).json({
      reauthRequired: true,
      error: 'For security, please re-enter your administrator password to confirm this action.',
    });
    return false;
  }

  const db = (await import('./db.ts')).getDb();
  const row = db
    .prepare('SELECT password_hash, totp_enabled FROM admins WHERE id = ?')
    .get(admin.id) as { password_hash: string; totp_enabled: number } | undefined;

  if (!row) {
    res.status(401).json({ error: 'Administrator account not found.' });
    return false;
  }

  const bcrypt = (await import('bcryptjs')).default;
  const pwdValid = await bcrypt.compare(confirmPassword, row.password_hash);
  if (!pwdValid) {
    logSecurityEvent(db, {
      severity: 'warning',
      eventType: 'ADMIN_REAUTH_FAILED',
      actorType: 'admin',
      actorIdentifier: admin.username,
      ipAddress: getClientIp(req),
      path: req.originalUrl,
      details: 'Invalid confirmation password on sensitive admin action.',
    });
    res.status(403).json({
      reauthRequired: true,
      error: 'Administrator password confirmation failed.',
    });
    return false;
  }

  if (row.totp_enabled === 1) {
    const totpCode = typeof req.body?.totpCode === 'string' ? req.body.totpCode : '';
    const check = verifyAdminTotpOrRecovery(db, admin.id, totpCode);
    if (!check.ok) {
      res.status(403).json({
        reauthRequired: true,
        totpRequired: true,
        error: 'Valid 6-digit 2FA authenticator code is required to confirm.',
      });
      return false;
    }
  }

  if (admin.session_token_hash) {
    markSessionReauthenticated(db, admin.session_token_hash);
  }
  return true;
}

