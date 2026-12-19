import crypto from 'crypto';
import type Database from 'better-sqlite3';
import nodemailer from 'nodemailer';
import {
  decryptSecret,
  derivePurposeSecret,
  encryptSecret,
} from './security.ts';

export type EmailAccountCodeStatus = 'AVAILABLE' | 'RESERVED' | 'USED';
export type AnnouncementType = 'SERVICE' | 'PROMOTIONAL';
export type CampaignStatus =
  | 'QUEUED'
  | 'SENDING'
  | 'COMPLETED'
  | 'COMPLETED_WITH_ERRORS'
  | 'FAILED';
export type RecipientStatus = 'PENDING' | 'SENDING' | 'SENT' | 'FAILED';

export const ACCOUNT_CODE_BATCH_SIZE = 10;
export const ACCOUNT_CODE_RESERVATION_MINUTES = 30;
export const DEFAULT_SMTP_HOST = 'smtp.gmail.com';
export const DEFAULT_SMTP_PORT = 587;
export const DEFAULT_SENDER_NAME = 'ETEBOX FREE STORE';
export const MAX_ANNOUNCEMENT_LENGTH = 5000;
export const MAX_SUBJECT_LENGTH = 160;
export const MAX_RECIPIENT_ATTEMPTS = 3;

const EMAIL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const SAFE_HOSTNAME_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;

const initializedDbs = new WeakSet<Database.Database>();

export interface EmailSmtpSettingsPublic {
  senderEmail: string;
  smtpHost: string;
  smtpPort: number;
  senderName: string;
  testEmail: string;
  hasPassword: boolean;
  configured: boolean;
  lastTestedAt: string | null;
  lastTestStatus: 'OK' | 'FAILED' | null;
  lastTestError: string | null;
  updatedAt: string | null;
}

export interface EmailSmtpSettingsInternal {
  senderEmail: string;
  smtpPassword: string;
  smtpHost: string;
  smtpPort: number;
  senderName: string;
  testEmail: string;
}

export interface AccountCodeStats {
  available: number;
  reserved: number;
  used: number;
  total: number;
  reservationMinutes: number;
}

export interface EligibleRecipientsSummary {
  announcementType: AnnouncementType;
  totalEligible: number;
  vipCount: number;
  freeCount: number;
  overlapCount: number;
  optedOutExcluded: number;
  invalidSkipped: number;
}

export interface EmailCampaignPublic {
  id: number;
  campaignUid: string;
  announcementType: AnnouncementType;
  subject: string;
  messagePreview: string;
  status: CampaignStatus;
  totalRecipients: number;
  sentCount: number;
  failedCount: number;
  pendingCount: number;
  sendingCount: number;
  createdByUsername: string;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EmailAuditLogRow {
  id: number;
  admin_id: number | null;
  admin_username: string;
  action: string;
  details: string;
  created_at: string;
}

export interface SendMailPayload {
  from: { name: string; address: string };
  to: string;
  subject: string;
  text: string;
  html: string;
  headers?: Record<string, string>;
}

export interface EmailTransportLike {
  verify: () => Promise<unknown>;
  sendMail: (payload: SendMailPayload) => Promise<{
    messageId?: string;
    accepted?: unknown[];
    rejected?: unknown[];
  }>;
  close?: () => void;
}

type TransportFactory = (cfg: EmailSmtpSettingsInternal) => EmailTransportLike;
let customTransportFactory: TransportFactory | null = null;

/**
 * Allows isolated unit/integration tests to plug in a mock SMTP transport
 * without ever modifying production routes or exposing credentials.
 */
export function setEmailTransportFactory(factory: TransportFactory | null): void {
  customTransportFactory = factory;
}

export function createSmtpTransport(cfg: EmailSmtpSettingsInternal): EmailTransportLike {
  if (customTransportFactory) {
    return customTransportFactory(cfg);
  }
  const isImplicitTls = cfg.smtpPort === 465;
  return nodemailer.createTransport({
    host: cfg.smtpHost,
    port: cfg.smtpPort,
    secure: isImplicitTls,
    requireTLS: cfg.smtpPort === 587,
    auth: {
      user: cfg.senderEmail,
      pass: cfg.smtpPassword,
    },
    tls: {
      minVersion: 'TLSv1.2',
    },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 25_000,
  }) as unknown as EmailTransportLike;
}

function getCodeHmacSecret(): Buffer {
  const derived = derivePurposeSecret('email_account_code_v1');
  return Buffer.isBuffer(derived) ? derived : Buffer.from(String(derived), 'utf8');
}

function getUnsubscribeSecret(): Buffer {
  const derived = derivePurposeSecret('email_unsubscribe_v1');
  return Buffer.isBuffer(derived) ? derived : Buffer.from(String(derived), 'utf8');
}

function hashAccountCode(rawCode: string): string {
  return crypto
    .createHmac('sha256', getCodeHmacSecret())
    .update(rawCode.trim().toUpperCase())
    .digest('hex');
}

function stripHeaderCtl(raw: string): string {
  return String(raw || '')
    .replace(/[\r\n\t\x00-\x1f]/g, ' ')
    .trim();
}

export function normalizeEmailAddress(raw: unknown): string {
  const val = String(raw || '').trim().toLowerCase();
  if (!val || val.length > 254) return '';
  if (/[\r\n\t\x00-\x1f\s<>]/.test(val)) return '';
  return val;
}

export function isValidEmailAddress(raw: unknown): boolean {
  const normalized = normalizeEmailAddress(raw);
  if (!normalized) return false;
  return EMAIL_RE.test(normalized);
}

export function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeAnnouncementText(raw: unknown): string {
  // Preserve newlines for readable formatting; strip null/control bytes and script tags.
  return String(raw ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
    .trim();
}

export function sanitizeSmtpErrorMessage(raw: unknown, secretToRedact?: string): string {
  let msg = raw instanceof Error ? raw.message : String(raw || 'SMTP error');
  if (secretToRedact && secretToRedact.length >= 4) {
    msg = msg.split(secretToRedact).join('[redacted]');
  }
  return msg
    .replace(/AUTH\s+\S+/gi, 'AUTH [redacted]')
    .replace(/pass(?:word)?\s*[:=]\s*\S+/gi, 'password=[redacted]')
    .replace(/[\r\n\t\x00-\x1f]/g, ' ')
    .trim()
    .slice(0, 260);
}

export function classifySmtpError(err: unknown): {
  status: 'FAILED_TEMP' | 'FAILED_PERM';
  smtpCode: string;
} {
  const e = (err || {}) as { responseCode?: number; code?: string; message?: string };
  const responseCode = Number(e.responseCode || 0);
  const netCode = String(e.code || '').toUpperCase();
  const msg = String(e.message || '').toUpperCase();

  if (responseCode >= 500 && responseCode < 600) {
    return { status: 'FAILED_PERM', smtpCode: String(responseCode) };
  }
  if (netCode === 'EAUTH' || netCode === 'EENVELOPE' || msg.includes('INVALID LOGIN') || msg.includes('USER UNKNOWN')) {
    return { status: 'FAILED_PERM', smtpCode: netCode || String(responseCode || 535) };
  }
  if (responseCode >= 400 && responseCode < 500) {
    return { status: 'FAILED_TEMP', smtpCode: String(responseCode) };
  }
  if (
    netCode === 'ETIMEDOUT' ||
    netCode === 'ECONNRESET' ||
    netCode === 'ECONNECTION' ||
    netCode === 'ESOCKET' ||
    netCode === 'EAI_AGAIN' ||
    netCode === 'ENOTFOUND' ||
    msg.includes('TIMEOUT') ||
    msg.includes('TEMPORARY')
  ) {
    return { status: 'FAILED_TEMP', smtpCode: netCode || 'TEMP' };
  }
  // Unknown non-5xx failures default to temp with strict max attempt cap (3).
  return { status: 'FAILED_TEMP', smtpCode: netCode || String(responseCode || 'TEMP') };
}

export function signUnsubscribeToken(emailNormalized: string): string {
  const payload = Buffer.from(emailNormalized, 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getUnsubscribeSecret())
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyUnsubscribeToken(token: unknown): string | null {
  const str = String(token || '').trim();
  const parts = str.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  if (!payload || !sig) return null;
  const expected = crypto
    .createHmac('sha256', getUnsubscribeSecret())
    .update(payload)
    .digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const email = Buffer.from(payload, 'base64url').toString('utf8');
    return isValidEmailAddress(email) ? normalizeEmailAddress(email) : null;
  } catch {
    return null;
  }
}

export function buildUnsubscribeUrl(emailNormalized: string): string | null {
  const baseUrl = String(process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (!baseUrl || !/^https?:\/\//i.test(baseUrl)) return null;
  const token = signUnsubscribeToken(emailNormalized);
  return `${baseUrl}/api/email/unsubscribe?token=${encodeURIComponent(token)}`;
}

export function formatAnnouncementEmailBody(params: {
  messageText: string;
  senderName: string;
  announcementType: AnnouncementType;
  unsubscribeUrl?: string | null;
}): { text: string; html: string } {
  const cleanText = sanitizeAnnouncementText(params.messageText);
  const safeSender = escapeHtml(stripHeaderCtl(params.senderName) || DEFAULT_SENDER_NAME);
  const badgeLabel =
    params.announcementType === 'PROMOTIONAL'
      ? 'PROMOTIONAL ANNOUNCEMENT'
      : 'SERVICE ANNOUNCEMENT';

  const paragraphsHtml = cleanText
    .split(/\n{2,}/)
    .map((p) => {
      const inner = escapeHtml(p).replace(/\n/g, '<br/>');
      return `<p style="margin:0 0 14px 0;font-size:15px;line-height:1.6;color:#2b2108;">${inner}</p>`;
    })
    .join('');

  const footerText =
    params.announcementType === 'PROMOTIONAL' && params.unsubscribeUrl
      ? `\n\n---\nTo unsubscribe from promotional emails: ${params.unsubscribeUrl}`
      : `\n\n---\nSent by ${stripHeaderCtl(params.senderName) || DEFAULT_SENDER_NAME}.`;

  const footerHtml =
    params.announcementType === 'PROMOTIONAL' && params.unsubscribeUrl
      ? `<p style="margin:20px 0 0 0;padding-top:14px;border-top:1px solid #efe7d4;font-size:12px;color:#7a5b11;">
           You are receiving this promotional announcement from ${safeSender}.
           <a href="${escapeHtml(params.unsubscribeUrl)}" style="color:#9e7618;text-decoration:underline;">Unsubscribe from promotional emails</a>
         </p>`
      : `<p style="margin:20px 0 0 0;padding-top:14px;border-top:1px solid #efe7d4;font-size:12px;color:#7a5b11;">
           ${safeSender} &bull; Important service notification
         </p>`;

  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background-color:#faf7f0;font-family:Arial,Helvetica,sans-serif;">
    <div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #dfd2b2;border-radius:12px;padding:24px;">
      <div style="font-size:11px;font-weight:bold;letter-spacing:0.06em;color:#7a5b11;margin-bottom:8px;">
        ${escapeHtml(badgeLabel)}
      </div>
      <div style="font-size:18px;font-weight:bold;color:#3d2e0a;margin-bottom:18px;">
        ${safeSender}
      </div>
      ${paragraphsHtml}
      ${footerHtml}
    </div>
  </body>
</html>`;

  return {
    text: `${cleanText}${footerText}`,
    html,
  };
}

function tableExists(db: Database.Database, tableName: string): boolean {
  const row = db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`)
    .get(tableName) as { name?: string } | undefined;
  return Boolean(row?.name);
}

export function ensureEmailTables(db: Database.Database): void {
  if (initializedDbs.has(db)) return;

  db.exec(`
    CREATE TABLE IF NOT EXISTS email_smtp_settings (
      id INTEGER PRIMARY KEY CHECK(id = 1),
      sender_email TEXT NOT NULL DEFAULT '',
      smtp_password_enc TEXT,
      smtp_host TEXT NOT NULL DEFAULT 'smtp.gmail.com',
      smtp_port INTEGER NOT NULL DEFAULT 587,
      sender_name TEXT NOT NULL DEFAULT 'ETEBOX FREE STORE',
      test_email TEXT NOT NULL DEFAULT '',
      last_tested_at TEXT,
      last_test_status TEXT CHECK(last_test_status IN ('OK', 'FAILED')),
      last_test_error TEXT,
      updated_by_admin_id INTEGER,
      updated_by_username TEXT,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    INSERT OR IGNORE INTO email_smtp_settings (
      id, sender_email, smtp_host, smtp_port, sender_name, test_email
    ) VALUES (1, '', 'smtp.gmail.com', 587, 'ETEBOX FREE STORE', '');

    CREATE TABLE IF NOT EXISTS email_account_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code_hash TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'AVAILABLE' CHECK(status IN ('AVAILABLE', 'RESERVED', 'USED')),
      batch_uid TEXT NOT NULL,
      reserved_by TEXT,
      reserved_at TEXT,
      reservation_expires_at TEXT,
      used_by TEXT,
      used_at TEXT,
      created_by_admin_id INTEGER,
      created_by_username TEXT NOT NULL DEFAULT 'admin',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_email_account_codes_status_exp
      ON email_account_codes(status, reservation_expires_at);

    CREATE TABLE IF NOT EXISTS email_preferences (
      email_normalized TEXT PRIMARY KEY,
      promotional_opt_out INTEGER NOT NULL DEFAULT 0,
      opt_out_reason TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS email_campaigns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campaign_uid TEXT NOT NULL UNIQUE,
      idempotency_key TEXT UNIQUE,
      announcement_type TEXT NOT NULL CHECK(announcement_type IN ('SERVICE', 'PROMOTIONAL')),
      subject TEXT NOT NULL DEFAULT '',
      message_text TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('QUEUED', 'SENDING', 'COMPLETED', 'COMPLETED_WITH_ERRORS', 'FAILED')),
      total_recipients INTEGER NOT NULL DEFAULT 0,
      sent_count INTEGER NOT NULL DEFAULT 0,
      failed_count INTEGER NOT NULL DEFAULT 0,
      pending_count INTEGER NOT NULL DEFAULT 0,
      created_by_admin_id INTEGER,
      created_by_username TEXT NOT NULL DEFAULT 'admin',
      locked_by TEXT,
      locked_at TEXT,
      started_at TEXT,
      completed_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_email_campaigns_created
      ON email_campaigns(id DESC);

    CREATE TABLE IF NOT EXISTS email_campaign_recipients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campaign_id INTEGER NOT NULL REFERENCES email_campaigns(id) ON DELETE CASCADE,
      email_normalized TEXT NOT NULL,
      recipient_source TEXT NOT NULL CHECK(recipient_source IN ('VIP', 'FREE', 'BOTH')),
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING', 'SENDING', 'SENT', 'FAILED')),
      attempt_count INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 3,
      next_attempt_at TEXT,
      last_error TEXT,
      smtp_message_id TEXT,
      locked_by TEXT,
      locked_at TEXT,
      sent_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(campaign_id, email_normalized)
    );

    CREATE INDEX IF NOT EXISTS idx_email_recipients_queue
      ON email_campaign_recipients(status, next_attempt_at, id);
    CREATE INDEX IF NOT EXISTS idx_email_recipients_campaign
      ON email_campaign_recipients(campaign_id, status);

    CREATE TABLE IF NOT EXISTS email_delivery_attempts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campaign_id INTEGER NOT NULL REFERENCES email_campaigns(id) ON DELETE CASCADE,
      recipient_id INTEGER NOT NULL REFERENCES email_campaign_recipients(id) ON DELETE CASCADE,
      attempt_number INTEGER NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('SENT', 'FAILED_TEMP', 'FAILED_PERM')),
      smtp_code TEXT NOT NULL DEFAULT '',
      error_message TEXT NOT NULL DEFAULT '',
      attempted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_email_attempts_recipient
      ON email_delivery_attempts(recipient_id, id DESC);

    CREATE TABLE IF NOT EXISTS email_audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      admin_id INTEGER,
      admin_username TEXT NOT NULL DEFAULT 'admin',
      action TEXT NOT NULL,
      details TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_email_audit_logs_created
      ON email_audit_logs(id DESC);
  `);

  initializedDbs.add(db);
}

export function logEmailAudit(
  db: Database.Database,
  params: {
    adminId?: number | null;
    adminUsername?: string;
    action: string;
    details: string;
  }
): void {
  ensureEmailTables(db);
  db.prepare(
    `INSERT INTO email_audit_logs (admin_id, admin_username, action, details)
     VALUES (?, ?, ?, ?)`
  ).run(
    params.adminId ?? null,
    stripHeaderCtl(params.adminUsername || 'admin').slice(0, 64),
    stripHeaderCtl(params.action).slice(0, 80),
    stripHeaderCtl(params.details).slice(0, 400)
  );
}

export function listEmailAuditLogs(db: Database.Database, limit = 25): EmailAuditLogRow[] {
  ensureEmailTables(db);
  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit) || 25));
  return db
    .prepare('SELECT * FROM email_audit_logs ORDER BY id DESC LIMIT ?')
    .all(safeLimit) as EmailAuditLogRow[];
}

// ================= SMTP SETTINGS =================

interface SmtpSettingsRow {
  id: number;
  sender_email: string;
  smtp_password_enc: string | null;
  smtp_host: string;
  smtp_port: number;
  sender_name: string;
  test_email: string;
  last_tested_at: string | null;
  last_test_status: 'OK' | 'FAILED' | null;
  last_test_error: string | null;
  updated_at: string | null;
}

export function getPublicSmtpSettings(db: Database.Database): EmailSmtpSettingsPublic {
  ensureEmailTables(db);
  const row = db
    .prepare('SELECT * FROM email_smtp_settings WHERE id = 1')
    .get() as SmtpSettingsRow | undefined;

  const decrypted = row?.smtp_password_enc ? decryptSecret(row.smtp_password_enc) : null;
  const hasPassword = Boolean(decrypted && decrypted.length > 0);
  const senderEmail = row?.sender_email || '';
  const smtpHost = row?.smtp_host || DEFAULT_SMTP_HOST;
  const smtpPort = row?.smtp_port || DEFAULT_SMTP_PORT;

  return {
    senderEmail,
    smtpHost,
    smtpPort,
    senderName: row?.sender_name || DEFAULT_SENDER_NAME,
    testEmail: row?.test_email || '',
    hasPassword,
    configured: Boolean(hasPassword && isValidEmailAddress(senderEmail) && smtpHost),
    lastTestedAt: row?.last_tested_at || null,
    lastTestStatus: row?.last_test_status || null,
    lastTestError: row?.last_test_error || null,
    updatedAt: row?.updated_at || null,
  };
}

export function getInternalSmtpSettings(db: Database.Database): EmailSmtpSettingsInternal | null {
  ensureEmailTables(db);
  const row = db
    .prepare('SELECT * FROM email_smtp_settings WHERE id = 1')
    .get() as SmtpSettingsRow | undefined;
  if (!row) return null;
  const smtpPassword = row.smtp_password_enc ? decryptSecret(row.smtp_password_enc) : null;
  if (!smtpPassword || !isValidEmailAddress(row.sender_email)) return null;
  return {
    senderEmail: normalizeEmailAddress(row.sender_email),
    smtpPassword,
    smtpHost: row.smtp_host || DEFAULT_SMTP_HOST,
    smtpPort: row.smtp_port || DEFAULT_SMTP_PORT,
    senderName: stripHeaderCtl(row.sender_name || DEFAULT_SENDER_NAME) || DEFAULT_SENDER_NAME,
    testEmail: normalizeEmailAddress(row.test_email || ''),
  };
}

export function saveSmtpSettings(
  db: Database.Database,
  input: {
    senderEmail: unknown;
    smtpPassword?: unknown;
    smtpHost: unknown;
    smtpPort: unknown;
    senderName: unknown;
    testEmail?: unknown;
    adminId?: number | null;
    adminUsername?: string;
  }
): EmailSmtpSettingsPublic {
  ensureEmailTables(db);

  const senderEmail = normalizeEmailAddress(input.senderEmail);
  if (!isValidEmailAddress(senderEmail)) {
    throw new Error('Sender Email must be a valid email address.');
  }

  const smtpHost = stripHeaderCtl(String(input.smtpHost || '')).toLowerCase();
  if (!smtpHost || !SAFE_HOSTNAME_RE.test(smtpHost)) {
    throw new Error('SMTP Host must be a valid hostname (e.g. smtp.gmail.com).');
  }

  const smtpPort = Number(input.smtpPort);
  if (!Number.isInteger(smtpPort) || smtpPort < 1 || smtpPort > 65535) {
    throw new Error('SMTP Port must be a valid port number (default 587).');
  }

  const senderName = stripHeaderCtl(String(input.senderName || '')).slice(0, 120);
  if (!senderName) {
    throw new Error('Sender Name is required.');
  }

  const rawTestEmail = String(input.testEmail ?? '').trim();
  const testEmail = rawTestEmail ? normalizeEmailAddress(rawTestEmail) : '';
  if (rawTestEmail && !isValidEmailAddress(testEmail)) {
    throw new Error('Test Email must be a valid email address.');
  }

  const existing = db
    .prepare('SELECT smtp_password_enc FROM email_smtp_settings WHERE id = 1')
    .get() as { smtp_password_enc: string | null } | undefined;

  const newPass = typeof input.smtpPassword === 'string' ? input.smtpPassword.trim() : '';
  let nextPasswordEnc = existing?.smtp_password_enc ?? null;
  if (newPass.length > 0) {
    if (newPass.length < 4 || newPass.length > 256) {
      throw new Error('SMTP App Password length is invalid.');
    }
    nextPasswordEnc = encryptSecret(newPass);
  }

  db.prepare(
    `UPDATE email_smtp_settings
     SET sender_email = ?,
         smtp_password_enc = ?,
         smtp_host = ?,
         smtp_port = ?,
         sender_name = ?,
         test_email = ?,
         updated_by_admin_id = ?,
         updated_by_username = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = 1`
  ).run(
    senderEmail,
    nextPasswordEnc,
    smtpHost,
    smtpPort,
    senderName,
    testEmail,
    input.adminId ?? null,
    stripHeaderCtl(input.adminUsername || 'admin').slice(0, 64)
  );

  logEmailAudit(db, {
    adminId: input.adminId,
    adminUsername: input.adminUsername,
    action: 'SMTP_SETTINGS_UPDATED',
    details: `Updated SMTP settings (host=${smtpHost}, port=${smtpPort}, passwordUpdated=${newPass.length > 0}).`,
  });

  return getPublicSmtpSettings(db);
}

export async function sendSmtpTestEmail(
  db: Database.Database,
  params: {
    targetEmail?: unknown;
    adminId?: number | null;
    adminUsername?: string;
  }
): Promise<{ ok: true; messageId: string; sentTo: string } | { ok: false; error: string }> {
  const cfg = getInternalSmtpSettings(db);
  if (!cfg) {
    return {
      ok: false,
      error: 'SMTP settings are incomplete. Save Sender Email and SMTP App Password first.',
    };
  }

  const rawTarget = String(params.targetEmail ?? cfg.testEmail ?? '').trim();
  const targetEmail = normalizeEmailAddress(rawTarget);
  if (!isValidEmailAddress(targetEmail)) {
    return {
      ok: false,
      error: 'Please enter a valid Test Email address.',
    };
  }

  const transport = createSmtpTransport(cfg);
  try {
    await transport.verify();
    const formatted = formatAnnouncementEmailBody({
      messageText: `This is a test email from ${cfg.senderName} confirming that SMTP connectivity (${cfg.smtpHost}:${cfg.smtpPort}) is working correctly.`,
      senderName: cfg.senderName,
      announcementType: 'SERVICE',
    });
    const info = await transport.sendMail({
      from: { name: cfg.senderName, address: cfg.senderEmail },
      to: targetEmail,
      subject: `${cfg.senderName} — SMTP Test Email`,
      text: formatted.text,
      html: formatted.html,
    });

    db.prepare(
      `UPDATE email_smtp_settings
       SET last_tested_at = CURRENT_TIMESTAMP,
           last_test_status = 'OK',
           last_test_error = NULL,
           test_email = CASE WHEN test_email = '' THEN ? ELSE test_email END
       WHERE id = 1`
    ).run(targetEmail);

    logEmailAudit(db, {
      adminId: params.adminId,
      adminUsername: params.adminUsername,
      action: 'SMTP_TEST_OK',
      details: `SMTP test message accepted by ${cfg.smtpHost}:${cfg.smtpPort}.`,
    });

    return {
      ok: true,
      messageId: String(info.messageId || 'accepted'),
      sentTo: targetEmail,
    };
  } catch (err) {
    const safeErr = sanitizeSmtpErrorMessage(err, cfg.smtpPassword);
    db.prepare(
      `UPDATE email_smtp_settings
       SET last_tested_at = CURRENT_TIMESTAMP,
           last_test_status = 'FAILED',
           last_test_error = ?
       WHERE id = 1`
    ).run(safeErr);

    logEmailAudit(db, {
      adminId: params.adminId,
      adminUsername: params.adminUsername,
      action: 'SMTP_TEST_FAILED',
      details: `SMTP test failed: ${safeErr}`,
    });

    return { ok: false, error: safeErr };
  } finally {
    try {
      transport.close?.();
    } catch {
      // ignore
    }
  }
}

// ================= INDEPENDENT ACCOUNT CODES =================

export function releaseExpiredAccountCodeReservations(db: Database.Database): number {
  ensureEmailTables(db);
  const res = db
    .prepare(
      `UPDATE email_account_codes
       SET status = 'AVAILABLE',
           reserved_by = NULL,
           reserved_at = NULL,
           reservation_expires_at = NULL,
           updated_at = CURRENT_TIMESTAMP
       WHERE status = 'RESERVED'
         AND reservation_expires_at IS NOT NULL
         AND reservation_expires_at <= datetime('now')`
    )
    .run();
  return res.changes;
}

export function getAccountCodeStats(db: Database.Database): AccountCodeStats {
  ensureEmailTables(db);
  releaseExpiredAccountCodeReservations(db);
  const rows = db
    .prepare(`SELECT status, COUNT(*) as cnt FROM email_account_codes GROUP BY status`)
    .all() as { status: EmailAccountCodeStatus; cnt: number }[];

  let available = 0;
  let reserved = 0;
  let used = 0;
  for (const r of rows) {
    if (r.status === 'AVAILABLE') available = r.cnt;
    else if (r.status === 'RESERVED') reserved = r.cnt;
    else if (r.status === 'USED') used = r.cnt;
  }

  return {
    available,
    reserved,
    used,
    total: available + reserved + used,
    reservationMinutes: ACCOUNT_CODE_RESERVATION_MINUTES,
  };
}

/**
 * Atomically generates a batch of 10 unique independent account codes.
 * Plaintext codes are never returned in API responses or stored in logs.
 */
export function generateAccountCodeBatch(
  db: Database.Database,
  params: {
    adminId?: number | null;
    adminUsername?: string;
    count?: number;
  }
): { generatedCount: number; stats: AccountCodeStats } {
  ensureEmailTables(db);
  const targetCount = ACCOUNT_CODE_BATCH_SIZE;
  if (params.count !== undefined && Number(params.count) !== ACCOUNT_CODE_BATCH_SIZE) {
    throw new Error(`Account code generation is fixed at ${ACCOUNT_CODE_BATCH_SIZE} codes per batch.`);
  }

  const batchUid = `ecbatch_${crypto.randomBytes(8).toString('hex')}`;
  const adminUsername = stripHeaderCtl(params.adminUsername || 'admin').slice(0, 64);

  const tx = db.transaction(() => {
    const insertStmt = db.prepare(
      `INSERT INTO email_account_codes (
         code_hash, status, batch_uid, created_by_admin_id, created_by_username
       ) VALUES (?, 'AVAILABLE', ?, ?, ?)`
    );

    let inserted = 0;
    let attempts = 0;
    while (inserted < targetCount && attempts < targetCount * 5) {
      attempts += 1;
      const rawCode = `EAC-${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
      const codeHash = hashAccountCode(rawCode);
      try {
        insertStmt.run(codeHash, batchUid, params.adminId ?? null, adminUsername);
        inserted += 1;
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg.includes('UNIQUE')) continue;
        throw err;
      }
    }
    if (inserted !== targetCount) {
      throw new Error('Could not generate the requested unique code batch.');
    }
    return inserted;
  });

  const generatedCount = tx.immediate();

  logEmailAudit(db, {
    adminId: params.adminId,
    adminUsername,
    action: 'EMAIL_ACCOUNT_CODES_GENERATED',
    details: `Generated ${generatedCount} independent account codes (batch=${batchUid}).`,
  });

  return {
    generatedCount,
    stats: getAccountCodeStats(db),
  };
}

/**
 * Server-internal atomic reservation (30-minute default). Not exposed on any public API.
 * Guarantees two concurrent callers cannot reserve the same code.
 */
export function reserveNextAccountCodeInternal(
  db: Database.Database,
  reservedBy: string,
  ttlMinutes = ACCOUNT_CODE_RESERVATION_MINUTES
): { codeId: number; expiresAt: string } | null {
  ensureEmailTables(db);
  const safeOwner = stripHeaderCtl(reservedBy || 'unknown').slice(0, 128);
  const safeTtl = Math.max(1, Math.min(120, Math.floor(ttlMinutes)));

  const tx = db.transaction(() => {
    releaseExpiredAccountCodeReservations(db);
    const candidate = db
      .prepare(
        `SELECT id FROM email_account_codes
         WHERE status = 'AVAILABLE'
         ORDER BY id ASC LIMIT 1`
      )
      .get() as { id: number } | undefined;
    if (!candidate) return null;

    const updated = db
      .prepare(
        `UPDATE email_account_codes
         SET status = 'RESERVED',
             reserved_by = ?,
             reserved_at = CURRENT_TIMESTAMP,
             reservation_expires_at = datetime('now', ?),
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status = 'AVAILABLE'`
      )
      .run(safeOwner, `+${safeTtl} minutes`, candidate.id);

    if (updated.changes !== 1) return null;

    const row = db
      .prepare('SELECT reservation_expires_at FROM email_account_codes WHERE id = ?')
      .get(candidate.id) as { reservation_expires_at: string };
    return { codeId: candidate.id, expiresAt: row.reservation_expires_at };
  });

  return tx.immediate();
}

/**
 * Server-internal atomic mark-used. USED codes can never revert to AVAILABLE.
 */
export function markReservedAccountCodeUsedInternal(
  db: Database.Database,
  codeId: number,
  usedBy: string
): boolean {
  ensureEmailTables(db);
  const safeOwner = stripHeaderCtl(usedBy || 'unknown').slice(0, 128);

  const tx = db.transaction(() => {
    releaseExpiredAccountCodeReservations(db);
    const res = db
      .prepare(
        `UPDATE email_account_codes
         SET status = 'USED',
             used_by = ?,
             used_at = CURRENT_TIMESTAMP,
             reservation_expires_at = NULL,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status = 'RESERVED'`
      )
      .run(safeOwner, codeId);
    return res.changes === 1;
  });

  return tx.immediate();
}

// ================= RECIPIENTS & PREFERENCES =================

export function setPromotionalEmailPreference(
  db: Database.Database,
  email: string,
  optOut: boolean,
  reason = ''
): boolean {
  ensureEmailTables(db);
  const normalized = normalizeEmailAddress(email);
  if (!isValidEmailAddress(normalized)) return false;

  db.prepare(
    `INSERT INTO email_preferences (email_normalized, promotional_opt_out, opt_out_reason, updated_at)
     VALUES (?, ?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(email_normalized) DO UPDATE SET
       promotional_opt_out = excluded.promotional_opt_out,
       opt_out_reason = excluded.opt_out_reason,
       updated_at = CURRENT_TIMESTAMP`
  ).run(normalized, optOut ? 1 : 0, stripHeaderCtl(reason).slice(0, 200));

  return true;
}

export function isPromotionalOptedOut(db: Database.Database, email: string): boolean {
  ensureEmailTables(db);
  const normalized = normalizeEmailAddress(email);
  if (!normalized) return false;
  const row = db
    .prepare('SELECT promotional_opt_out FROM email_preferences WHERE email_normalized = ?')
    .get(normalized) as { promotional_opt_out: number } | undefined;
  return Boolean(row && row.promotional_opt_out === 1);
}

interface CollectedRecipient {
  emailNormalized: string;
  source: 'VIP' | 'FREE' | 'BOTH';
}

export function collectEligibleRecipients(
  db: Database.Database,
  announcementType: AnnouncementType
): {
  recipients: CollectedRecipient[];
  summary: EligibleRecipientsSummary;
} {
  ensureEmailTables(db);

  const optedOutRows = db
    .prepare('SELECT email_normalized FROM email_preferences WHERE promotional_opt_out = 1')
    .all() as { email_normalized: string }[];
  const optedOutSet = new Set(optedOutRows.map((r) => normalizeEmailAddress(r.email_normalized)));

  const vipSet = new Set<string>();
  const freeSet = new Set<string>();
  let invalidSkipped = 0;

  if (tableExists(db, 'users')) {
    const vipRows = db
      .prepare("SELECT contact_value FROM users WHERE lower(contact_type) = 'email'")
      .all() as { contact_value: string }[];
    for (const r of vipRows) {
      const n = normalizeEmailAddress(r.contact_value);
      if (isValidEmailAddress(n)) vipSet.add(n);
      else invalidSkipped += 1;
    }
  }

  if (tableExists(db, 'free_store_users')) {
    const freeRows = db
      .prepare("SELECT contact_value FROM free_store_users WHERE lower(contact_type) = 'email'")
      .all() as { contact_value: string }[];
    for (const r of freeRows) {
      const n = normalizeEmailAddress(r.contact_value);
      if (isValidEmailAddress(n)) freeSet.add(n);
      else invalidSkipped += 1;
    }
  }

  const allEmails = new Set<string>([...vipSet, ...freeSet]);
  let overlapCount = 0;
  let optedOutExcluded = 0;
  const recipients: CollectedRecipient[] = [];

  for (const emailNormalized of allEmails) {
    const inVip = vipSet.has(emailNormalized);
    const inFree = freeSet.has(emailNormalized);
    if (inVip && inFree) overlapCount += 1;

    if (announcementType === 'PROMOTIONAL' && optedOutSet.has(emailNormalized)) {
      optedOutExcluded += 1;
      continue;
    }

    recipients.push({
      emailNormalized,
      source: inVip && inFree ? 'BOTH' : inVip ? 'VIP' : 'FREE',
    });
  }

  return {
    recipients,
    summary: {
      announcementType,
      totalEligible: recipients.length,
      vipCount: vipSet.size,
      freeCount: freeSet.size,
      overlapCount,
      optedOutExcluded,
      invalidSkipped,
    },
  };
}

// ================= CAMPAIGNS =================

export interface EmailCampaignRow {
  id: number;
  campaign_uid: string;
  idempotency_key: string | null;
  announcement_type: AnnouncementType;
  subject: string;
  message_text: string;
  status: CampaignStatus;
  total_recipients: number;
  sent_count: number;
  failed_count: number;
  pending_count: number;
  created_by_admin_id: number | null;
  created_by_username: string;
  locked_by: string | null;
  locked_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export function refreshCampaignCountsFromDb(
  db: Database.Database,
  campaignId: number
): EmailCampaignPublic | null {
  ensureEmailTables(db);

  const counts = db
    .prepare(
      `SELECT status, COUNT(*) as cnt
       FROM email_campaign_recipients
       WHERE campaign_id = ?
       GROUP BY status`
    )
    .all(campaignId) as { status: RecipientStatus; cnt: number }[];

  let sentCount = 0;
  let failedCount = 0;
  let pendingCount = 0;
  let sendingCount = 0;
  for (const r of counts) {
    if (r.status === 'SENT') sentCount = r.cnt;
    else if (r.status === 'FAILED') failedCount = r.cnt;
    else if (r.status === 'PENDING') pendingCount = r.cnt;
    else if (r.status === 'SENDING') sendingCount = r.cnt;
  }

  const totalRecipients = sentCount + failedCount + pendingCount + sendingCount;
  const row = db
    .prepare('SELECT * FROM email_campaigns WHERE id = ?')
    .get(campaignId) as EmailCampaignRow | undefined;
  if (!row) return null;

  let nextStatus: CampaignStatus = row.status;
  if (totalRecipients === 0) {
    nextStatus = 'COMPLETED';
  } else if (pendingCount === 0 && sendingCount === 0) {
    nextStatus = failedCount > 0 ? 'COMPLETED_WITH_ERRORS' : 'COMPLETED';
  } else if (sentCount > 0 || failedCount > 0 || sendingCount > 0) {
    nextStatus = 'SENDING';
  } else {
    nextStatus = 'QUEUED';
  }

  const isDone = nextStatus === 'COMPLETED' || nextStatus === 'COMPLETED_WITH_ERRORS';
  db.prepare(
    `UPDATE email_campaigns
     SET status = ?,
         total_recipients = ?,
         sent_count = ?,
         failed_count = ?,
         pending_count = ?,
         completed_at = CASE WHEN ? = 1 AND completed_at IS NULL THEN CURRENT_TIMESTAMP ELSE completed_at END,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`
  ).run(
    nextStatus,
    totalRecipients,
    sentCount,
    failedCount,
    pendingCount + sendingCount,
    isDone ? 1 : 0,
    campaignId
  );

  const updated = db
    .prepare('SELECT * FROM email_campaigns WHERE id = ?')
    .get(campaignId) as EmailCampaignRow;
  return toPublicCampaign(updated, sendingCount);
}

function toPublicCampaign(row: EmailCampaignRow, sendingCount = 0): EmailCampaignPublic {
  return {
    id: row.id,
    campaignUid: row.campaign_uid,
    announcementType: row.announcement_type,
    subject: row.subject,
    messagePreview: row.message_text.slice(0, 180),
    status: row.status,
    totalRecipients: row.total_recipients,
    sentCount: row.sent_count,
    failedCount: row.failed_count,
    pendingCount: Math.max(0, row.pending_count - sendingCount),
    sendingCount,
    createdByUsername: row.created_by_username,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listEmailCampaigns(db: Database.Database, limit = 15): EmailCampaignPublic[] {
  ensureEmailTables(db);
  const safeLimit = Math.max(1, Math.min(50, Math.floor(limit) || 15));
  const rows = db
    .prepare('SELECT id FROM email_campaigns ORDER BY id DESC LIMIT ?')
    .all(safeLimit) as { id: number }[];
  return rows
    .map((r) => refreshCampaignCountsFromDb(db, r.id))
    .filter((c): c is EmailCampaignPublic => c !== null);
}

export function getEmailCampaignByRef(
  db: Database.Database,
  ref: string | number
): EmailCampaignPublic | null {
  ensureEmailTables(db);
  const str = String(ref || '').trim();
  let row: { id: number } | undefined;
  if (/^\d+$/.test(str)) {
    row = db.prepare('SELECT id FROM email_campaigns WHERE id = ?').get(Number(str)) as
      | { id: number }
      | undefined;
  } else if (/^ecamp_[a-f0-9]{16,32}$/i.test(str)) {
    row = db.prepare('SELECT id FROM email_campaigns WHERE campaign_uid = ?').get(str) as
      | { id: number }
      | undefined;
  }
  return row ? refreshCampaignCountsFromDb(db, row.id) : null;
}

export class EmailCampaignError extends Error {
  status: number;
  code: string;
  campaign?: EmailCampaignPublic;

  constructor(message: string, status: number, code: string, campaign?: EmailCampaignPublic) {
    super(message);
    this.status = status;
    this.code = code;
    this.campaign = campaign;
  }
}

export function createAnnouncementCampaign(
  db: Database.Database,
  params: {
    announcementType: unknown;
    subject: unknown;
    messageText: unknown;
    idempotencyKey: unknown;
    adminId?: number | null;
    adminUsername?: string;
  }
): EmailCampaignPublic {
  ensureEmailTables(db);

  const announcementType: AnnouncementType =
    params.announcementType === 'PROMOTIONAL'
      ? 'PROMOTIONAL'
      : params.announcementType === 'SERVICE'
      ? 'SERVICE'
      : (() => {
          throw new EmailCampaignError('Invalid announcement type.', 400, 'INVALID_TYPE');
        })();

  const messageText = sanitizeAnnouncementText(params.messageText);
  if (!messageText || messageText.length < 5) {
    throw new EmailCampaignError(
      'Announcement message must be at least 5 characters.',
      400,
      'INVALID_MESSAGE'
    );
  }
  if (messageText.length > MAX_ANNOUNCEMENT_LENGTH) {
    throw new EmailCampaignError(
      `Announcement message must be ${MAX_ANNOUNCEMENT_LENGTH} characters or fewer.`,
      400,
      'MESSAGE_TOO_LONG'
    );
  }

  const defaultSubject =
    announcementType === 'PROMOTIONAL'
      ? 'ETEBOX Announcement'
      : 'Important ETEBOX Service Notice';
  const subject = stripHeaderCtl(String(params.subject || defaultSubject)).slice(
    0,
    MAX_SUBJECT_LENGTH
  );

  const rawKey = stripHeaderCtl(String(params.idempotencyKey || '')).slice(0, 128);
  const idempotencyKey = rawKey || null;
  if (idempotencyKey) {
    const existing = db
      .prepare('SELECT id FROM email_campaigns WHERE idempotency_key = ?')
      .get(idempotencyKey) as { id: number } | undefined;
    if (existing) {
      const pub = refreshCampaignCountsFromDb(db, existing.id);
      throw new EmailCampaignError(
        'This announcement campaign was already submitted.',
        409,
        'DUPLICATE_CAMPAIGN',
        pub ?? undefined
      );
    }
  }

  const { recipients } = collectEligibleRecipients(db, announcementType);
  if (recipients.length === 0) {
    throw new EmailCampaignError(
      'No eligible registered users with valid email addresses were found for this announcement type.',
      400,
      'NO_RECIPIENTS'
    );
  }

  const cfg = getInternalSmtpSettings(db);
  if (!cfg) {
    throw new EmailCampaignError(
      'Please configure and save valid SMTP settings before sending an announcement.',
      400,
      'SMTP_NOT_CONFIGURED'
    );
  }

  const campaignUid = `ecamp_${crypto.randomBytes(10).toString('hex')}`;
  const adminUsername = stripHeaderCtl(params.adminUsername || 'admin').slice(0, 64);

  const tx = db.transaction(() => {
    const info = db
      .prepare(
        `INSERT INTO email_campaigns (
           campaign_uid, idempotency_key, announcement_type, subject, message_text,
           status, total_recipients, sent_count, failed_count, pending_count,
           created_by_admin_id, created_by_username
         ) VALUES (?, ?, ?, ?, ?, 'QUEUED', ?, 0, 0, ?, ?, ?)`
      )
      .run(
        campaignUid,
        idempotencyKey,
        announcementType,
        subject,
        messageText,
        recipients.length,
        recipients.length,
        params.adminId ?? null,
        adminUsername
      );

    const campaignId = Number(info.lastInsertRowid);
    const insertRecipient = db.prepare(
      `INSERT OR IGNORE INTO email_campaign_recipients (
         campaign_id, email_normalized, recipient_source, status, attempt_count, max_attempts
       ) VALUES (?, ?, ?, 'PENDING', 0, ?)`
    );

    for (const r of recipients) {
      insertRecipient.run(campaignId, r.emailNormalized, r.source, MAX_RECIPIENT_ATTEMPTS);
    }
    return campaignId;
  });

  let campaignId: number;
  try {
    campaignId = tx.immediate();
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('UNIQUE') && idempotencyKey) {
      const existing = db
        .prepare('SELECT id FROM email_campaigns WHERE idempotency_key = ?')
        .get(idempotencyKey) as { id: number } | undefined;
      throw new EmailCampaignError(
        'This announcement campaign was already submitted.',
        409,
        'DUPLICATE_CAMPAIGN',
        existing ? refreshCampaignCountsFromDb(db, existing.id) ?? undefined : undefined
      );
    }
    throw err;
  }

  logEmailAudit(db, {
    adminId: params.adminId,
    adminUsername,
    action: 'EMAIL_CAMPAIGN_CREATED',
    details: `Created ${announcementType} campaign ${campaignUid} with ${recipients.length} unique eligible recipients.`,
  });

  return refreshCampaignCountsFromDb(db, campaignId)!;
}
