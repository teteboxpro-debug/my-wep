import bcrypt from 'bcryptjs';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { Router } from 'express';
import { getDb, getSettingsMap } from '../db.ts';
import { getAdminSupportUnreadCounts } from '../supportDb.ts';
import { syncProductDeliveryReference } from '../deliveryDb.ts';
import {
  ADMIN_COOKIE_NAME,
  createSession,
  requireAdmin,
  revokeAllSubjectSessions,
  revokeOtherSubjectSessions,
  revokeSessionToken,
  SESSION_TTL_MS,
} from '../middleware.ts';
import {
  deleteProductSampleImageSlot,
  ensureProductEnhancementTables,
  getProductSampleImages,
  getSampleSlotsMap,
  hasStoredAdminAccessCode,
  isSampleFilenameReferenced,
  saveProductAdminAccessCode,
  setProductSampleImageSlot,
} from '../productEnhancementsDb.ts';
import {
  buildOtpAuthUri,
  clearSessionCookie,
  createRateLimiter,
  generateBase32Secret,
  generateFiveCharAccessCode,
  generateRandomToken,
  generateSevenDigitUserId,
  getClientIp,
  normalizeContact,
  resolveSafeStoragePath,
  setSessionCookie,
  STORAGE_DIR,
  validateDownloadLinkOrRef,
  validateImageMagicBytes,
  validateSafeUrl,
  verifyTotpCode,
} from '../security.ts';
import {
  bindVideoRecordToEntity,
  createVideoUploadMiddleware,
  deleteVideoFromLibrary,
  getVideoRecordById,
  listVideoLibrary,
  normalizeBoolInt,
  normalizeDeliveryMode,
  normalizePreferredDelivery,
  normalizeUploadSource,
  saveUploadedVideoFromMulter,
  streamVideoWithRange,
  toVideoAdminMeta,
  type DeliveryMode,
  type PreferredDelivery,
} from '../videosDb.ts';
import {
  cancelMegaImportJob,
  ensureMegaImportTables,
  getMegaImportJobById,
  listMegaImportJobs,
  MegaImportError,
  retryMegaImportJob,
  startMegaImportJob,
} from '../megaImport.ts';
import {
  createAdmin2faLoginChallenge,
  createAdmin2faSetupToken,
  disableAdminTwoFactor,
  enableAdminTwoFactor,
  ensureSecurityTables,
  getAdminSecurityInfo,
  listAdminAuditLogs,
  listSecurityEvents,
  logAdminAudit,
  logSecurityEvent,
  markSessionReauthenticated,
  verifyAdmin2faLoginChallenge,
  verifyAdmin2faSetupToken,
  verifyAdminTotpOrRecovery,
} from '../securityDb.ts';

const router = Router();

const LOCKOUT_MS = 5 * 60 * 60 * 1000; // 5 hours
const UNKNOWN_ADMIN_IP_LOCKOUT_MS = 15 * 60 * 1000; // 15 minutes per-IP protection for unknown usernames

const unknownAdminIpTracker = new Map<
  string,
  { count: number; lockoutUntilMs: number }
>();

const adminLoginLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 15,
  keyPrefix: 'admin_login',
});

const megaImportStartLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 15,
  keyPrefix: 'admin_mega_import',
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024, // 5 MB max per image
    files: 3, // Up to 3 sample images per product
  },
});

// ================= ADMIN AUTH =================

router.get('/me', requireAdmin, (req, res) => {
  const db = getDb();
  const sec = getAdminSecurityInfo(db, req.admin!.id);
  res.json({
    admin: {
      id: req.admin!.id,
      username: req.admin!.username,
      totpEnabled: sec.totpEnabled,
      recoveryCodesRemaining: sec.recoveryCodesRemaining,
    },
  });
});

router.post('/login', adminLoginLimiter, async (req, res) => {
  try {
    const username =
      typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!username || !password) {
      res.status(400).json({ error: 'Username and password are required.' });
      return;
    }

    const db = getDb();
    ensureSecurityTables(db);
    const clientIp = getClientIp(req);
    const nowMs = Date.now();

    // Prune stale IP tracker buckets
    if (unknownAdminIpTracker.size > 1000) {
      for (const [k, v] of unknownAdminIpTracker.entries()) {
        if (v.lockoutUntilMs > 0 && v.lockoutUntilMs <= nowMs) {
          unknownAdminIpTracker.delete(k);
        }
      }
    }

    const ipState = unknownAdminIpTracker.get(clientIp);
    if (ipState && ipState.lockoutUntilMs > nowMs) {
      const remainingSec = Math.ceil((ipState.lockoutUntilMs - nowMs) / 1000);
      res.status(429).json({
        locked: true,
        lockoutUntil: new Date(ipState.lockoutUntilMs).toISOString(),
        remainingSec,
        error: 'Too many failed administrator login attempts from your IP. Please wait before retrying.',
      });
      return;
    }

    // Check admin record case-insensitively WITHOUT locking real admins on unknown usernames
    const admin = db
      .prepare(
        `SELECT id, username, password_hash, failed_attempts, lockout_until, totp_enabled
         FROM admins WHERE LOWER(username) = LOWER(?)`
      )
      .get(username) as
      | {
          id: number;
          username: string;
          password_hash: string;
          failed_attempts: number;
          lockout_until: string | null;
          totp_enabled: number;
        }
      | undefined;

    if (!admin) {
      const nextCount = (ipState?.count || 0) + 1;
      const shouldLockIp = nextCount >= 3;
      const lockoutUntilMs = shouldLockIp ? nowMs + UNKNOWN_ADMIN_IP_LOCKOUT_MS : 0;
      unknownAdminIpTracker.set(clientIp, {
        count: shouldLockIp ? 0 : nextCount,
        lockoutUntilMs,
      });

      logSecurityEvent(db, {
        severity: shouldLockIp ? 'high' : 'warning',
        eventType: 'ADMIN_LOGIN_UNKNOWN_USER',
        actorType: 'anonymous',
        actorIdentifier: username.slice(0, 64),
        ipAddress: clientIp,
        path: req.originalUrl,
        details: shouldLockIp
          ? 'IP temporarily locked after repeated unknown admin username attempts.'
          : 'Failed admin login with unknown username.',
      });

      if (shouldLockIp) {
        res.status(429).json({
          locked: true,
          lockoutUntil: new Date(lockoutUntilMs).toISOString(),
          remainingSec: Math.ceil(UNKNOWN_ADMIN_IP_LOCKOUT_MS / 1000),
          error: 'Too many failed administrator login attempts. Please try again later.',
        });
        return;
      }

      res.status(401).json({
        locked: false,
        error: 'Invalid administrator credentials.',
      });
      return;
    }

    if (admin.lockout_until) {
      const lockMs = Date.parse(admin.lockout_until);
      if (!Number.isNaN(lockMs) && lockMs > nowMs) {
        const remainingSec = Math.ceil((lockMs - nowMs) / 1000);
        res.status(429).json({
          locked: true,
          lockoutUntil: admin.lockout_until,
          remainingSec,
          error:
            'Administrator login is locked for 5 hours due to consecutive failed attempts.',
        });
        return;
      }
      // Lockout expired -> reset
      db.prepare('UPDATE admins SET failed_attempts = 0, lockout_until = NULL WHERE id = ?').run(
        admin.id
      );
      admin.failed_attempts = 0;
      admin.lockout_until = null;
    }

    const passwordMatches = await bcrypt.compare(password, admin.password_hash);

    if (!passwordMatches) {
      const nextFails = admin.failed_attempts + 1;
      if (nextFails >= 2) {
        const lockUntil = new Date(nowMs + LOCKOUT_MS).toISOString();
        db.prepare(
          'UPDATE admins SET failed_attempts = ?, lockout_until = ? WHERE id = ?'
        ).run(nextFails, lockUntil, admin.id);

        logSecurityEvent(db, {
          severity: 'high',
          eventType: 'ADMIN_ACCOUNT_LOCKED',
          actorType: 'admin',
          actorIdentifier: admin.username,
          ipAddress: clientIp,
          path: req.originalUrl,
          details: 'Admin account locked for 5 hours after 2 consecutive invalid password attempts.',
        });

        res.status(429).json({
          locked: true,
          lockoutUntil: lockUntil,
          remainingSec: Math.ceil(LOCKOUT_MS / 1000),
          error:
            'Administrator login has been locked for 5 hours after 2 failed attempts.',
        });
        return;
      }

      db.prepare('UPDATE admins SET failed_attempts = ? WHERE id = ?').run(
        nextFails,
        admin.id
      );

      logSecurityEvent(db, {
        severity: 'warning',
        eventType: 'ADMIN_LOGIN_FAILED',
        actorType: 'admin',
        actorIdentifier: admin.username,
        ipAddress: clientIp,
        path: req.originalUrl,
        details: 'Failed admin login password attempt (1 attempt remaining).',
      });

      res.status(401).json({
        locked: false,
        attemptsRemaining: 2 - nextFails,
        error: 'Invalid administrator credentials. 1 attempt remaining before 5-hour lockout.',
      });
      return;
    }

    unknownAdminIpTracker.delete(clientIp);

    // If 2FA is enabled, require TOTP/recovery code verification before issuing session cookie
    if (admin.totp_enabled === 1) {
      db.prepare('UPDATE admins SET failed_attempts = 0, lockout_until = NULL WHERE id = ?').run(
        admin.id
      );
      const challengeToken = createAdmin2faLoginChallenge(admin.id, admin.username);
      logSecurityEvent(db, {
        severity: 'info',
        eventType: 'ADMIN_2FA_CHALLENGE',
        actorType: 'admin',
        actorIdentifier: admin.username,
        ipAddress: clientIp,
        path: req.originalUrl,
        details: 'Primary password verified; awaiting 2FA authenticator verification.',
      });
      res.json({
        ok: true,
        requires2fa: true,
        challengeToken,
        username: admin.username,
      });
      return;
    }

    // Valid login (2FA not enabled) -> reset attempts & issue session
    db.prepare('UPDATE admins SET failed_attempts = 0, lockout_until = NULL WHERE id = ?').run(
      admin.id
    );

    const { token } = createSession('admin', admin.id, SESSION_TTL_MS, clientIp);
    setSessionCookie(res, req, ADMIN_COOKIE_NAME, token, SESSION_TTL_MS);
    logAdminAudit(db, {
      adminId: admin.id,
      adminUsername: admin.username,
      action: 'ADMIN_LOGIN',
      details: 'Administrator signed in (password authentication).',
      req,
    });

    res.json({
      admin: {
        id: admin.id,
        username: admin.username,
        totpEnabled: false,
      },
    });
  } catch {
    res.status(500).json({ error: 'Administrator login failed.' });
  }
});

router.post('/login/verify-2fa', adminLoginLimiter, (req, res) => {
  try {
    const challengeToken =
      typeof req.body?.challengeToken === 'string' ? req.body.challengeToken.trim() : '';
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';

    if (!challengeToken || !code) {
      res.status(400).json({ error: 'Verification challenge and 6-digit code are required.' });
      return;
    }

    const challenge = verifyAdmin2faLoginChallenge(challengeToken);
    if (!challenge) {
      res.status(401).json({
        challengeExpired: true,
        error: '2FA verification challenge expired. Please sign in with your password again.',
      });
      return;
    }

    const db = getDb();
    const clientIp = getClientIp(req);
    const admin = db
      .prepare('SELECT id, username, failed_attempts, lockout_until, totp_enabled FROM admins WHERE id = ?')
      .get(challenge.adminId) as
      | {
          id: number;
          username: string;
          failed_attempts: number;
          lockout_until: string | null;
          totp_enabled: number;
        }
      | undefined;

    if (!admin || admin.totp_enabled !== 1) {
      res.status(401).json({ error: 'Administrator account unavailable.' });
      return;
    }

    const nowMs = Date.now();
    if (admin.lockout_until) {
      const lockMs = Date.parse(admin.lockout_until);
      if (!Number.isNaN(lockMs) && lockMs > nowMs) {
        const remainingSec = Math.ceil((lockMs - nowMs) / 1000);
        res.status(429).json({
          locked: true,
          lockoutUntil: admin.lockout_until,
          remainingSec,
          error: 'Administrator login is locked due to failed verification attempts.',
        });
        return;
      }
    }

    const check = verifyAdminTotpOrRecovery(db, admin.id, code);
    if (!check.ok) {
      const nextFails = admin.failed_attempts + 1;
      if (nextFails >= 3) {
        const lockUntil = new Date(nowMs + LOCKOUT_MS).toISOString();
        db.prepare('UPDATE admins SET failed_attempts = ?, lockout_until = ? WHERE id = ?').run(
          nextFails,
          lockUntil,
          admin.id
        );
        logSecurityEvent(db, {
          severity: 'high',
          eventType: 'ADMIN_2FA_LOCKED',
          actorType: 'admin',
          actorIdentifier: admin.username,
          ipAddress: clientIp,
          path: req.originalUrl,
          details: 'Admin locked for 5 hours after repeated invalid 2FA codes.',
        });
        res.status(429).json({
          locked: true,
          lockoutUntil: lockUntil,
          remainingSec: Math.ceil(LOCKOUT_MS / 1000),
          error: 'Too many invalid 2FA codes. Administrator login locked for 5 hours.',
        });
        return;
      }

      db.prepare('UPDATE admins SET failed_attempts = ? WHERE id = ?').run(nextFails, admin.id);
      logSecurityEvent(db, {
        severity: 'warning',
        eventType: 'ADMIN_2FA_FAILED',
        actorType: 'admin',
        actorIdentifier: admin.username,
        ipAddress: clientIp,
        path: req.originalUrl,
        details: 'Invalid 2FA verification code entered.',
      });
      res.status(401).json({
        error: `Invalid authenticator or recovery code. ${Math.max(1, 3 - nextFails)} attempts remaining.`,
      });
      return;
    }

    db.prepare('UPDATE admins SET failed_attempts = 0, lockout_until = NULL WHERE id = ?').run(
      admin.id
    );

    const { token } = createSession('admin', admin.id, SESSION_TTL_MS, clientIp);
    setSessionCookie(res, req, ADMIN_COOKIE_NAME, token, SESSION_TTL_MS);

    logAdminAudit(db, {
      adminId: admin.id,
      adminUsername: admin.username,
      action: check.usedRecovery ? 'ADMIN_LOGIN_RECOVERY_2FA' : 'ADMIN_LOGIN_2FA',
      details: check.usedRecovery
        ? 'Administrator signed in using a one-time 2FA recovery code.'
        : 'Administrator signed in with TOTP 2FA.',
      req,
    });

    res.json({
      ok: true,
      usedRecovery: check.usedRecovery,
      admin: {
        id: admin.id,
        username: admin.username,
        totpEnabled: true,
      },
    });
  } catch {
    res.status(500).json({ error: '2FA verification failed.' });
  }
});

router.post('/logout', (req, res) => {
  const rawToken = req.cookies?.[ADMIN_COOKIE_NAME] as string | undefined;
  revokeSessionToken(rawToken);
  clearSessionCookie(res, req, ADMIN_COOKIE_NAME);
  res.json({ ok: true });
});

// ================= PROTECTED ADMIN ROUTES =================
router.use(requireAdmin);

// ================= ADMIN ACCOUNT, 2FA, RE-AUTH & AUDIT LOGS =================

router.post('/verify-reauth', async (req, res) => {
  try {
    const password =
      typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const totpCode = typeof req.body?.totpCode === 'string' ? req.body.totpCode : '';
    if (!password) {
      res.status(400).json({ error: 'Current administrator password is required.' });
      return;
    }

    const db = getDb();
    const adminRow = db
      .prepare('SELECT id, username, password_hash, totp_enabled FROM admins WHERE id = ?')
      .get(req.admin!.id) as
      | { id: number; username: string; password_hash: string; totp_enabled: number }
      | undefined;

    if (!adminRow) {
      res.status(404).json({ error: 'Administrator account not found.' });
      return;
    }

    const validPwd = await bcrypt.compare(password, adminRow.password_hash);
    if (!validPwd) {
      logSecurityEvent(db, {
        severity: 'warning',
        eventType: 'ADMIN_REAUTH_FAILED',
        actorType: 'admin',
        actorIdentifier: adminRow.username,
        ipAddress: getClientIp(req),
        path: req.originalUrl,
        details: 'Incorrect password supplied during session re-authentication.',
      });
      res.status(403).json({ error: 'Current password is incorrect.' });
      return;
    }

    if (adminRow.totp_enabled === 1) {
      const check = verifyAdminTotpOrRecovery(db, adminRow.id, totpCode);
      if (!check.ok) {
        res.status(403).json({
          totpRequired: true,
          error: 'Valid 6-digit 2FA authenticator code is required.',
        });
        return;
      }
    }

    if (req.admin?.session_token_hash) {
      markSessionReauthenticated(db, req.admin.session_token_hash);
    }

    res.json({ ok: true, reauthenticatedAt: new Date().toISOString() });
  } catch {
    res.status(500).json({ error: 'Unable to verify administrator identity.' });
  }
});

router.get('/2fa/status', (req, res) => {
  const db = getDb();
  const sec = getAdminSecurityInfo(db, req.admin!.id);
  res.json({ ok: true, ...sec });
});

router.post('/2fa/setup', (req, res) => {
  const db = getDb();
  const admin = db
    .prepare('SELECT id, username, totp_enabled FROM admins WHERE id = ?')
    .get(req.admin!.id) as { id: number; username: string; totp_enabled: number } | undefined;

  if (!admin) {
    res.status(404).json({ error: 'Administrator account not found.' });
    return;
  }

  const secret = generateBase32Secret(20);
  const setupToken = createAdmin2faSetupToken(admin.id, secret);
  const otpauthUri = buildOtpAuthUri({
    issuer: 'ETEBOX VIP',
    accountName: admin.username,
    secret,
  });

  res.json({
    ok: true,
    secret,
    otpauthUri,
    setupToken,
  });
});

router.post('/2fa/enable', async (req, res) => {
  try {
    const currentPassword =
      typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const setupToken = typeof req.body?.setupToken === 'string' ? req.body.setupToken : '';
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';

    if (!currentPassword || !setupToken || !code) {
      res.status(400).json({
        error: 'Current password, setup token, and 6-digit authenticator code are required.',
      });
      return;
    }

    const db = getDb();
    const adminRow = db
      .prepare('SELECT id, username, password_hash FROM admins WHERE id = ?')
      .get(req.admin!.id) as
      | { id: number; username: string; password_hash: string }
      | undefined;

    if (!adminRow) {
      res.status(404).json({ error: 'Administrator account not found.' });
      return;
    }

    const validCurrent = await bcrypt.compare(currentPassword, adminRow.password_hash);
    if (!validCurrent) {
      res.status(403).json({ error: 'Current administrator password is incorrect.' });
      return;
    }

    const secret = verifyAdmin2faSetupToken(setupToken, adminRow.id);
    if (!secret) {
      res.status(400).json({ error: '2FA setup session expired. Please generate a new setup key.' });
      return;
    }

    if (!verifyTotpCode(secret, code, 1)) {
      res.status(400).json({
        error: 'Invalid 6-digit verification code. Check your authenticator app clock and try again.',
      });
      return;
    }

    const recoveryCodes = enableAdminTwoFactor(db, adminRow.id, secret);
    if (req.admin?.session_token_hash) {
      markSessionReauthenticated(db, req.admin.session_token_hash);
      revokeOtherSubjectSessions('admin', adminRow.id, req.admin.session_token_hash);
    }

    logAdminAudit(db, {
      adminId: adminRow.id,
      adminUsername: adminRow.username,
      action: 'ADMIN_2FA_ENABLED',
      details: 'Two-factor authentication (TOTP) enabled and other admin sessions revoked.',
      req,
    });

    res.json({
      ok: true,
      totpEnabled: true,
      recoveryCodes,
    });
  } catch {
    res.status(500).json({ error: 'Failed to enable two-factor authentication.' });
  }
});

router.post('/2fa/disable', async (req, res) => {
  try {
    const currentPassword =
      typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';

    if (!currentPassword || !code) {
      res.status(400).json({
        error: 'Current password and a valid 2FA or recovery code are required to disable 2FA.',
      });
      return;
    }

    const db = getDb();
    const adminRow = db
      .prepare('SELECT id, username, password_hash, totp_enabled FROM admins WHERE id = ?')
      .get(req.admin!.id) as
      | { id: number; username: string; password_hash: string; totp_enabled: number }
      | undefined;

    if (!adminRow) {
      res.status(404).json({ error: 'Administrator account not found.' });
      return;
    }

    const validCurrent = await bcrypt.compare(currentPassword, adminRow.password_hash);
    if (!validCurrent) {
      res.status(403).json({ error: 'Current administrator password is incorrect.' });
      return;
    }

    if (adminRow.totp_enabled === 1) {
      const check = verifyAdminTotpOrRecovery(db, adminRow.id, code);
      if (!check.ok) {
        res.status(403).json({ error: 'Invalid 2FA or recovery code.' });
        return;
      }
    }

    disableAdminTwoFactor(db, adminRow.id);
    if (req.admin?.session_token_hash) {
      revokeOtherSubjectSessions('admin', adminRow.id, req.admin.session_token_hash);
    }
    logSecurityEvent(db, {
      severity: 'high',
      eventType: 'ADMIN_2FA_DISABLED',
      actorType: 'admin',
      actorIdentifier: adminRow.username,
      ipAddress: getClientIp(req),
      path: req.originalUrl,
      details: 'Two-factor authentication was disabled for administrator account.',
    });
    logAdminAudit(db, {
      adminId: adminRow.id,
      adminUsername: adminRow.username,
      action: 'ADMIN_2FA_DISABLED',
      details: 'Two-factor authentication disabled for administrator account.',
      req,
    });

    res.json({ ok: true, totpEnabled: false });
  } catch {
    res.status(500).json({ error: 'Failed to disable two-factor authentication.' });
  }
});

router.post('/sessions/revoke-others', (req, res) => {
  if (!req.admin?.session_token_hash) {
    res.status(401).json({ error: 'Active administrator session required.' });
    return;
  }
  const db = getDb();
  revokeOtherSubjectSessions('admin', req.admin.id, req.admin.session_token_hash);
  logAdminAudit(db, {
    adminId: req.admin.id,
    adminUsername: req.admin.username,
    action: 'ADMIN_REVOKED_OTHER_SESSIONS',
    details: 'Revoked all other active administrator sessions.',
    req,
  });
  res.json({ ok: true });
});

router.get('/backups/status', (_req, res) => {
  try {
    const dbPath = path.resolve(
      process.cwd(),
      process.env.DATABASE_PATH || './data/etebox.db'
    );
    const backupDir = path.resolve(path.dirname(dbPath), 'backups');
    if (!fs.existsSync(backupDir)) {
      res.json({ ok: true, backupCount: 0, backups: [] });
      return;
    }
    const entries = fs
      .readdirSync(backupDir)
      .filter((name) => name.endsWith('.db.enc') || name.endsWith('.db'))
      .map((name) => {
        const stat = fs.statSync(path.join(backupDir, name));
        return {
          filename: name,
          encrypted: name.endsWith('.db.enc'),
          sizeBytes: stat.size,
          createdAt: stat.mtime.toISOString(),
        };
      })
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
      .slice(0, 20);

    res.json({ ok: true, backupCount: entries.length, backups: entries });
  } catch {
    res.status(500).json({ error: 'Unable to inspect backup status.' });
  }
});

router.get('/security-logs', (_req, res) => {
  const db = getDb();
  const auditLogs = listAdminAuditLogs(db, 100);
  const securityEvents = listSecurityEvents(db, 100);
  res.json({ ok: true, auditLogs, securityEvents });
});

router.put('/account', async (req, res) => {
  try {
    const currentPassword =
      typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const newUsernameRaw =
      typeof req.body?.newUsername === 'string' ? req.body.newUsername.trim() : '';
    const newPassword =
      typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
    const totpCode = typeof req.body?.totpCode === 'string' ? req.body.totpCode.trim() : '';

    if (!currentPassword) {
      res.status(400).json({ error: 'Current password is required before changing credentials.' });
      return;
    }

    const db = getDb();
    const adminRow = db
      .prepare('SELECT id, username, password_hash, totp_enabled FROM admins WHERE id = ?')
      .get(req.admin!.id) as
      | { id: number; username: string; password_hash: string; totp_enabled: number }
      | undefined;

    if (!adminRow) {
      res.status(404).json({ error: 'Administrator account not found.' });
      return;
    }

    // Verify current password (case-sensitive bcrypt compare)
    const validCurrent = await bcrypt.compare(currentPassword, adminRow.password_hash);
    if (!validCurrent) {
      logSecurityEvent(db, {
        severity: 'warning',
        eventType: 'ADMIN_ACCOUNT_CHANGE_FAILED',
        actorType: 'admin',
        actorIdentifier: adminRow.username,
        ipAddress: getClientIp(req),
        path: req.originalUrl,
        details: 'Incorrect current password when attempting to change admin credentials.',
      });
      res.status(403).json({ error: 'Current password is incorrect.' });
      return;
    }

    if (adminRow.totp_enabled === 1 && newPassword) {
      const check = verifyAdminTotpOrRecovery(db, adminRow.id, totpCode);
      if (!check.ok) {
        res.status(403).json({
          totpRequired: true,
          error: 'A valid 6-digit 2FA authenticator code is required to change password.',
        });
        return;
      }
    }

    const finalUsername = newUsernameRaw || adminRow.username;
    if (!/^[A-Za-z][A-Za-z0-9_]{2,39}$/.test(finalUsername)) {
      res.status(400).json({
        error:
          'Admin username must be 3-40 characters using English letters (uppercase or lowercase), numbers, or underscores, and start with a letter.',
      });
      return;
    }

    // Ensure no duplicate admin account exists with the same case-insensitive username
    const clash = db
      .prepare('SELECT id FROM admins WHERE LOWER(username) = LOWER(?) AND id != ?')
      .get(finalUsername, adminRow.id);
    if (clash) {
      res.status(409).json({ error: 'An administrator with that username already exists.' });
      return;
    }

    let finalPasswordHash = adminRow.password_hash;
    if (newPassword) {
      if (newPassword.length < 6 || newPassword.length > 128) {
        res.status(400).json({
          error: 'New administrator password must be between 6 and 128 characters.',
        });
        return;
      }
      finalPasswordHash = await bcrypt.hash(newPassword, 12);
    }

    db.prepare(
      'UPDATE admins SET username = ?, password_hash = ?, failed_attempts = 0, lockout_until = NULL WHERE id = ?'
    ).run(finalUsername, finalPasswordHash, adminRow.id);

    if (newPassword) {
      revokeAllSubjectSessions('admin', adminRow.id);
      const { token } = createSession('admin', adminRow.id, SESSION_TTL_MS, getClientIp(req));
      setSessionCookie(res, req, ADMIN_COOKIE_NAME, token, SESSION_TTL_MS);
      logSecurityEvent(db, {
        severity: 'high',
        eventType: 'ADMIN_CREDENTIALS_UPDATED',
        actorType: 'admin',
        actorIdentifier: finalUsername,
        ipAddress: getClientIp(req),
        path: req.originalUrl,
        details: 'Administrator password changed and all prior sessions revoked.',
      });
    } else if (req.admin?.session_token_hash) {
      markSessionReauthenticated(db, req.admin.session_token_hash);
    }

    logAdminAudit(db, {
      adminId: adminRow.id,
      adminUsername: finalUsername,
      action: 'ADMIN_CREDENTIALS_UPDATED',
      details: newPassword
        ? 'Administrator username/password updated and prior sessions rotated.'
        : 'Administrator username updated.',
      req,
    });

    res.json({
      ok: true,
      admin: {
        id: adminRow.id,
        username: finalUsername,
        totpEnabled: adminRow.totp_enabled === 1,
      },
    });
  } catch {
    res.status(500).json({ error: 'Failed to update administrator credentials.' });
  }
});

// ================= LOGIN ATTEMPTS MONITORING =================

router.get('/login-attempts', (_req, res) => {
  const db = getDb();
  const attempts = db
    .prepare(
      `SELECT la.id, la.user_id, COALESCE(u.user_code, la.user_code) as user_code,
              COALESCE(u.username, la.username) as username,
              u.contact_value, la.login_method,
              la.failed_attempts_count, la.account_status as recorded_status,
              u.status as current_status, u.account_stage, u.login_failed_attempts as current_failed_attempts,
              la.ip_address, la.created_at
       FROM login_attempts la
       LEFT JOIN users u ON u.id = la.user_id
       ORDER BY la.id DESC
       LIMIT 300`
    )
    .all();
  res.json({ attempts });
});

router.get('/stats', (_req, res) => {
  const db = getDb();
  const totalUsers = (
    db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }
  ).c;
  const activeUsers = (
    db.prepare("SELECT COUNT(*) as c FROM users WHERE status = 'active'").get() as {
      c: number;
    }
  ).c;
  const blockedUsers = (
    db.prepare("SELECT COUNT(*) as c FROM users WHERE status = 'blocked'").get() as {
      c: number;
    }
  ).c;
  const pendingAccessRequests = (
    db
      .prepare("SELECT COUNT(*) as c FROM access_requests WHERE request_status = 'pending'")
      .get() as { c: number }
  ).c;
  const paidAccessRequests = (
    db
      .prepare(
        "SELECT COUNT(*) as c FROM access_requests WHERE request_status = 'pending' AND payment_status = 'paid'"
      )
      .get() as { c: number }
  ).c;
  const pendingRecovery = (
    db
      .prepare(
        "SELECT COUNT(*) as c FROM password_recovery_requests WHERE request_status = 'pending'"
      )
      .get() as { c: number }
  ).c;
  const unreadNotifications = (
    db.prepare('SELECT COUNT(*) as c FROM notifications WHERE is_read = 0').get() as {
      c: number;
    }
  ).c;
  const supportCounts = getAdminSupportUnreadCounts(db);
  const unreadSupportMessages = supportCounts.totalUnread;
  const totalCategories = (
    db.prepare('SELECT COUNT(*) as c FROM categories').get() as { c: number }
  ).c;
  const totalFiles = (
    db.prepare('SELECT COUNT(*) as c FROM files').get() as { c: number }
  ).c;

  res.json({
    stats: {
      totalUsers,
      activeUsers,
      blockedUsers,
      pendingAccessRequests,
      paidAccessRequests,
      pendingRecovery,
      unreadNotifications,
      unreadSupportMessages,
      unreadVipSupportMessages: supportCounts.vipUnread,
      unreadFreeSupportMessages: supportCounts.freeUnread,
      unreadVipRequestSupportMessages: supportCounts.vipRequestUnread,
      totalCategories,
      totalFiles,
    },
  });
});

// ================= A. NOTIFICATIONS =================

router.get('/notifications', (_req, res) => {
  const db = getDb();
  const notifications = db
    .prepare(
      'SELECT id, type, message, is_read, created_at FROM notifications ORDER BY is_read ASC, id DESC LIMIT 200'
    )
    .all();
  res.json({ notifications });
});

router.post('/notifications/:id/read', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid notification ID.' });
    return;
  }
  const db = getDb();
  db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ?').run(id);
  res.json({ ok: true });
});

router.post('/notifications/read-all', (_req, res) => {
  const db = getDb();
  db.prepare('UPDATE notifications SET is_read = 1 WHERE is_read = 0').run();
  res.json({ ok: true });
});

router.post('/notifications/delete-selected', (req, res) => {
  const rawIds = Array.isArray(req.body?.ids) ? req.body.ids : [];
  const ids = Array.from(
    new Set(rawIds.map((v: unknown) => Number(v)).filter((n: number) => Number.isInteger(n) && n > 0))
  ).slice(0, 500);

  if (ids.length === 0) {
    res.status(400).json({ error: 'Please select at least one notification to delete.' });
    return;
  }

  const db = getDb();
  const placeholders = ids.map(() => '?').join(',');
  const result = db
    .prepare(`DELETE FROM notifications WHERE id IN (${placeholders})`)
    .run(...ids);

  logAdminAudit(db, {
    adminId: req.admin?.id,
    adminUsername: req.admin?.username || 'admin',
    action: 'NOTIFICATIONS_BULK_DELETED',
    targetType: 'notification',
    details: `Deleted ${result.changes} notification(s).`,
    req,
  });

  res.json({ ok: true, deletedCount: result.changes });
});

router.post('/notifications/delete-read', (req, res) => {
  const db = getDb();
  const result = db.prepare('DELETE FROM notifications WHERE is_read = 1').run();

  logAdminAudit(db, {
    adminId: req.admin?.id,
    adminUsername: req.admin?.username || 'admin',
    action: 'NOTIFICATIONS_READ_DELETED',
    targetType: 'notification',
    details: `Deleted ${result.changes} read notification(s).`,
    req,
  });

  res.json({ ok: true, deletedCount: result.changes });
});

router.delete('/notifications/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid notification ID.' });
    return;
  }
  const db = getDb();
  const result = db.prepare('DELETE FROM notifications WHERE id = ?').run(id);
  if (result.changes === 0) {
    res.status(404).json({ error: 'Notification not found.' });
    return;
  }

  logAdminAudit(db, {
    adminId: req.admin?.id,
    adminUsername: req.admin?.username || 'admin',
    action: 'NOTIFICATION_DELETED',
    targetType: 'notification',
    targetId: id,
    details: `Deleted notification #${id}.`,
    req,
  });

  res.json({ ok: true });
});

// ================= ACCESS REQUESTS & RECOVERY REQUESTS =================

router.get('/access-requests', (_req, res) => {
  const db = getDb();
  const requests = db
    .prepare(
      `SELECT id, username, contact_type, contact_value, payment_status, request_status, created_at
       FROM access_requests
       ORDER BY id DESC`
    )
    .all();
  res.json({ requests });
});

router.post('/access-requests/:id/approve', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid access request ID.' });
    return;
  }

  const db = getDb();
  const reqRow = db
    .prepare(
      `SELECT id, username, contact_type, contact_value, password_hash, payment_status, request_status
       FROM access_requests WHERE id = ?`
    )
    .get(id) as
    | {
        id: number;
        username: string;
        contact_type: 'telegram' | 'whatsapp' | 'email';
        contact_value: string;
        password_hash: string;
        payment_status: string;
        request_status: string;
      }
    | undefined;

  if (!reqRow) {
    res.status(404).json({ error: 'Access request not found.' });
    return;
  }

  if (reqRow.request_status === 'approved') {
    res.status(409).json({ error: 'This access request has already been approved.' });
    return;
  }

  if (reqRow.payment_status !== 'paid') {
    res.status(400).json({
      error:
        'Cannot approve access request before 200 Telegram Stars payment is verified by the server.',
    });
    return;
  }

  const existingUser = db
    .prepare('SELECT id FROM users WHERE contact_value = ?')
    .get(reqRow.contact_value);
  if (existingUser) {
    res.status(409).json({ error: 'A user with this contact already exists.' });
    return;
  }

  let userCode = generateSevenDigitUserId();
  while (db.prepare('SELECT id FROM users WHERE user_code = ?').get(userCode)) {
    userCode = generateSevenDigitUserId();
  }

  let accessCode = generateFiveCharAccessCode();
  while (db.prepare('SELECT id FROM users WHERE UPPER(access_code) = UPPER(?)').get(accessCode)) {
    accessCode = generateFiveCharAccessCode();
  }

  const tx = db.transaction(() => {
    const inserted = db
      .prepare(
        `INSERT INTO users (user_code, username, contact_type, contact_value, password_hash, access_code, access_code_used, status, account_stage, failed_attempts, login_failed_attempts)
         VALUES (?, ?, ?, ?, ?, ?, 0, 'pending', 'paid', 0, 0)`
      )
      .run(
        userCode,
        reqRow.username,
        reqRow.contact_type,
        reqRow.contact_value,
        reqRow.password_hash,
        accessCode
      );

    db.prepare("UPDATE access_requests SET request_status = 'approved' WHERE id = ?").run(
      reqRow.id
    );

    return Number(inserted.lastInsertRowid);
  });

  const userId = tx();
  res.json({ ok: true, userId, userCode, accessCode });
});

router.post('/access-requests/:id/reject', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid access request ID.' });
    return;
  }
  const db = getDb();
  db.prepare("UPDATE access_requests SET request_status = 'rejected' WHERE id = ?").run(id);
  res.json({ ok: true });
});

router.get('/recovery-requests', (_req, res) => {
  const db = getDb();
  const requests = db
    .prepare(
      `SELECT r.id, r.contact_type, r.contact_value, r.request_status, r.created_at,
              u.id as user_id, u.username
       FROM password_recovery_requests r
       LEFT JOIN users u ON u.contact_value = r.contact_value
       ORDER BY r.id DESC`
    )
    .all();
  res.json({ requests });
});

router.post('/recovery-requests/:id/resolve', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid recovery request ID.' });
    return;
  }
  const db = getDb();
  db.prepare(
    "UPDATE password_recovery_requests SET request_status = 'resolved' WHERE id = ?"
  ).run(id);
  res.json({ ok: true });
});

router.get('/payments', (_req, res) => {
  const db = getDb();
  const transactions = db
    .prepare(
      `SELECT p.id, p.access_request_id, p.invoice_payload, p.telegram_payment_charge_id,
              p.amount_stars, p.currency, p.status, p.created_at, p.paid_at,
              r.username, r.contact_value
       FROM payment_transactions p
       LEFT JOIN access_requests r ON r.id = p.access_request_id
       ORDER BY p.id DESC LIMIT 100`
    )
    .all();
  res.json({ transactions });
});

// ================= B. USER MANAGEMENT =================

router.get('/users', (_req, res) => {
  const db = getDb();
  const users = db
    .prepare(
      `SELECT u.id, u.user_code, u.username, u.contact_type, u.contact_value,
              CASE WHEN u.password_hash IS NOT NULL AND u.password_hash != '' THEN 'Secured (bcrypt)' ELSE 'Access Code Only' END AS password_status,
              CASE WHEN u.password_hash IS NOT NULL AND u.password_hash != '' THEN 1 ELSE 0 END AS has_password,
              u.access_code, u.access_code_used, u.status, u.account_stage, u.failed_attempts,
              u.login_failed_attempts, u.activated_at, u.last_login, u.created_at,
              COALESCE(ub.balance, 0) AS balance
       FROM users u
       LEFT JOIN user_balances ub ON ub.user_id = u.id
       ORDER BY u.id DESC`
    )
    .all();
  res.json({ users });
});

router.post('/users/vip-access', (req, res) => {
  try {
    const db = getDb();
    const rawAccessCode =
      typeof req.body?.accessCode === 'string' ? req.body.accessCode.trim().toUpperCase() : '';
    const rawTelegram =
      typeof req.body?.telegramUsername === 'string' ? req.body.telegramUsername.trim() : '';

    if (rawAccessCode) {
      if (rawAccessCode.length < 4 || rawAccessCode.length > 40 || !/^[A-Z0-9_-]+$/.test(rawAccessCode)) {
        res.status(400).json({
          error: 'Custom access code must be 4–40 characters using A-Z, 0-9, hyphens, or underscores.',
        });
        return;
      }
      const existingCodeUser = db
        .prepare('SELECT id FROM users WHERE UPPER(access_code) = UPPER(?)')
        .get(rawAccessCode);
      const existingPkgCode = db
        .prepare("SELECT id FROM package_codes WHERE section = 'VIP_ACCESS' AND code_norm = UPPER(?)")
        .get(rawAccessCode);
      if (existingCodeUser || existingPkgCode) {
        res.status(409).json({ error: 'This VIP access code already exists.' });
        return;
      }
    }

    let cleanContactValue = '';
    if (rawTelegram) {
      const normalized = normalizeContact('telegram', rawTelegram);
      if (!normalized.ok) {
        res.status(400).json({ error: normalized.error });
        return;
      }
      const contactClash = db
        .prepare('SELECT id FROM users WHERE LOWER(contact_value) = LOWER(?)')
        .get(normalized.value);
      if (contactClash) {
        res.status(409).json({ error: 'A VIP user with this Telegram username already exists.' });
        return;
      }
      cleanContactValue = normalized.value;
    }

    let userCode = generateSevenDigitUserId();
    while (db.prepare('SELECT id FROM users WHERE user_code = ?').get(userCode)) {
      userCode = generateSevenDigitUserId();
    }

    let accessCode = rawAccessCode;
    if (!accessCode) {
      const makeVipCode = () => `VIP-${generateRandomToken(4).toUpperCase()}`;
      accessCode = makeVipCode();
      while (
        db.prepare('SELECT id FROM users WHERE UPPER(access_code) = UPPER(?)').get(accessCode) ||
        db.prepare("SELECT id FROM package_codes WHERE section = 'VIP_ACCESS' AND code_norm = UPPER(?)").get(accessCode)
      ) {
        accessCode = makeVipCode();
      }
    }

    const now = new Date().toISOString();
    const finalUsername = cleanContactValue ? cleanContactValue.slice(0, 50) : `VIP-${userCode}`;
    const finalContact = cleanContactValue || `vip:${userCode}`;

    const userId = db.transaction(() => {
      const inserted = db
        .prepare(
          `INSERT INTO users
           (user_code, username, contact_type, contact_value, password_hash, access_code,
            access_code_used, status, account_stage, failed_attempts, login_failed_attempts, activated_at)
           VALUES (?, ?, 'telegram', ?, '', ?, 0, 'active', 'active', 0, 0, ?)`
        )
        .run(userCode, finalUsername, finalContact, accessCode, now);

      const newId = Number(inserted.lastInsertRowid);
      db.prepare('INSERT OR IGNORE INTO user_balances (user_id, balance) VALUES (?, 0)').run(newId);
      return newId;
    })();

    logAdminAudit(db, {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: 'VIP_ACCESS_CODE_USER_CREATED',
      targetType: 'user',
      targetId: userId,
      details: `Generated VIP Access Code and permanent 7-digit User ID ${userCode}.`,
      req,
    });

    res.status(201).json({
      ok: true,
      id: userId,
      userCode,
      accessCode,
    });
  } catch {
    res.status(500).json({ error: 'Failed to generate VIP access code.' });
  }
});

router.post('/users', async (req, res) => {
  try {
    const rawUsername = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const contactType =
      typeof req.body?.contactType === 'string' ? req.body.contactType.trim() : '';
    const rawContact =
      typeof req.body?.contactValue === 'string' ? req.body.contactValue : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    const normalized = normalizeContact(contactType, rawContact);
    if (!normalized.ok) {
      res.status(400).json({ error: normalized.error });
      return;
    }
    const username = rawUsername || normalized.value.slice(0, 50);
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
      return;
    }

    const db = getDb();
    const exists = db
      .prepare('SELECT id FROM users WHERE LOWER(contact_value) = LOWER(?)')
      .get(normalized.value);
    if (exists) {
      res.status(409).json({ error: 'A user with this contact already exists.' });
      return;
    }

    const passwordHash = await bcrypt.hash(password, 12);
    let userCode = generateSevenDigitUserId();
    while (db.prepare('SELECT id FROM users WHERE user_code = ?').get(userCode)) {
      userCode = generateSevenDigitUserId();
    }

    let accessCode = generateFiveCharAccessCode();
    while (db.prepare('SELECT id FROM users WHERE UPPER(access_code) = UPPER(?)').get(accessCode)) {
      accessCode = generateFiveCharAccessCode();
    }

    const inserted = db
      .prepare(
        `INSERT INTO users (user_code, username, contact_type, contact_value, password_hash, access_code, access_code_used, status, account_stage, failed_attempts, login_failed_attempts)
         VALUES (?, ?, ?, ?, ?, ?, 0, 'pending', 'paid', 0, 0)`
      )
      .run(userCode, username, normalized.type, normalized.value, passwordHash, accessCode);

    res.status(201).json({
      ok: true,
      id: Number(inserted.lastInsertRowid),
      userCode,
      accessCode,
    });
  } catch {
    res.status(500).json({ error: 'Failed to create user.' });
  }
});

router.get('/users/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid user ID.' });
    return;
  }
  const db = getDb();
  const user = db
    .prepare(
      `SELECT u.id, u.user_code, u.username, u.contact_type, u.contact_value,
              CASE WHEN u.password_hash IS NOT NULL AND u.password_hash != '' THEN 'Secured (bcrypt)' ELSE 'Access Code Only' END AS password_status,
              CASE WHEN u.password_hash IS NOT NULL AND u.password_hash != '' THEN 1 ELSE 0 END AS has_password,
              u.access_code, u.access_code_used, u.status, u.account_stage, u.failed_attempts,
              u.login_failed_attempts, u.activated_at, u.last_login, u.created_at,
              COALESCE(ub.balance, 0) AS balance
       FROM users u
       LEFT JOIN user_balances ub ON ub.user_id = u.id
       WHERE u.id = ?`
    )
    .get(id);

  if (!user) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  res.json({ user });
});

function assignFiveCharAccessCode(
  req: import('express').Request,
  res: import('express').Response
): void {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid user ID.' });
    return;
  }
  const db = getDb();
  const user = db
    .prepare('SELECT id, user_code, account_stage FROM users WHERE id = ?')
    .get(id) as { id: number; user_code: string; account_stage: string } | undefined;

  if (!user) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }

  let accessCode = generateFiveCharAccessCode();
  while (db.prepare('SELECT id FROM users WHERE UPPER(access_code) = UPPER(?)').get(accessCode)) {
    accessCode = generateFiveCharAccessCode();
  }

  // If user is NEW (or rejected), assigning a 5-character code moves them to PAID USERS awaiting one-time activation.
  // If user is already ACTIVE, keep them ACTIVE.
  if (user.account_stage === 'active') {
    db.prepare('UPDATE users SET access_code = ? WHERE id = ?').run(accessCode, id);
  } else {
    db.prepare(
      `UPDATE users
       SET access_code = ?, access_code_used = 0, account_stage = 'paid', status = 'pending'
       WHERE id = ?`
    ).run(accessCode, id);
  }

  res.json({ ok: true, userCode: user.user_code, accessCode });
}

router.post('/users/:id/add-access-code', assignFiveCharAccessCode);
router.post('/users/:id/generate-code', assignFiveCharAccessCode);

router.post('/users/:id/reject', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid user ID.' });
    return;
  }
  const db = getDb();
  const result = db
    .prepare(
      "UPDATE users SET account_stage = 'rejected', status = 'blocked' WHERE id = ?"
    )
    .run(id);
  if (result.changes === 0) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  revokeAllSubjectSessions('user', id);
  res.json({ ok: true });
});

router.post('/users/:id/unblock', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid user ID.' });
    return;
  }
  const db = getDb();
  const user = db
    .prepare('SELECT id, account_stage, previous_status FROM users WHERE id = ?')
    .get(id) as
    | { id: number; account_stage: string; previous_status: string | null }
    | undefined;

  if (!user) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }

  // Restore previous activation/account status without requiring re-registration or a new access code
  const restoredStatus =
    user.account_stage === 'active'
      ? 'active'
      : user.previous_status === 'active'
      ? 'active'
      : 'pending';
  const restoredStage =
    user.account_stage === 'rejected' ? 'new' : user.account_stage;

  db.prepare(
    `UPDATE users
     SET status = ?,
         account_stage = ?,
         failed_attempts = 0,
         login_failed_attempts = 0,
         previous_status = NULL
     WHERE id = ?`
  ).run(restoredStatus, restoredStage, id);

  res.json({ ok: true, restoredStatus, restoredStage });
});

router.post('/users/:id/block', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid user ID.' });
    return;
  }
  const db = getDb();
  const result = db
    .prepare(
      `UPDATE users
       SET previous_status = CASE WHEN status != 'blocked' THEN status ELSE previous_status END,
           status = 'blocked'
       WHERE id = ?`
    )
    .run(id);
  if (result.changes === 0) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  revokeAllSubjectSessions('user', id);
  res.json({ ok: true });
});

router.post('/users/:id/reset-password', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const newPassword =
      typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid user ID.' });
      return;
    }
    if (newPassword.length < 6 || newPassword.length > 128) {
      res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
      return;
    }

    const db = getDb();
    const user = db
      .prepare('SELECT id, contact_value FROM users WHERE id = ?')
      .get(id) as { id: number; contact_value: string } | undefined;

    if (!user) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    const newHash = await bcrypt.hash(newPassword, 12);
    const tx = db.transaction(() => {
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(newHash, id);
      db.prepare(
        "UPDATE password_recovery_requests SET request_status = 'resolved' WHERE contact_value = ? AND request_status = 'pending'"
      ).run(user.contact_value);
    });
    tx();

    revokeAllSubjectSessions('user', id);
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to reset user password.' });
  }
});

router.post('/users/:id/revoke-sessions', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid user ID.' });
    return;
  }
  const db = getDb();
  const user = db
    .prepare('SELECT id, user_code FROM users WHERE id = ?')
    .get(id) as { id: number; user_code: string } | undefined;
  if (!user) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  revokeAllSubjectSessions('user', id);
  logAdminAudit(db, {
    adminId: req.admin?.id,
    adminUsername: req.admin?.username || 'admin',
    action: 'ADMIN_REVOKED_USER_SESSIONS',
    targetType: 'user',
    targetId: id,
    details: `Revoked all active VIP sessions for user ID ${user.user_code}`,
    req,
  });
  logSecurityEvent(db, {
    severity: 'info',
    eventType: 'ADMIN_REVOKED_USER_SESSIONS',
    actorType: 'admin',
    actorIdentifier: req.admin?.username || 'admin',
    ipAddress: getClientIp(req),
    path: req.originalUrl,
    details: `Revoked active VIP sessions for user ID ${user.user_code}`,
  });
  res.json({ ok: true });
});

// ================= C. CATEGORY MANAGEMENT =================

router.get('/categories', (_req, res) => {
  const db = getDb();
  const categories = db
    .prepare(
      `SELECT c.id, c.name, c.sample_password_display, c.sort_order, c.created_at,
              COUNT(f.id) as file_count
       FROM categories c
       LEFT JOIN files f ON f.category_id = c.id
       GROUP BY c.id
       ORDER BY c.sort_order ASC, c.id ASC`
    )
    .all();
  res.json({ categories });
});

router.post('/categories', async (req, res) => {
  try {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const samplePassword =
      typeof req.body?.samplePassword === 'string' ? req.body.samplePassword.trim() : '';
    const sortOrder = Number.isFinite(Number(req.body?.sortOrder))
      ? Number(req.body.sortOrder)
      : 0;

    if (!name || name.length > 100) {
      res.status(400).json({ error: 'Category name is required (max 100 characters).' });
      return;
    }
    if (!samplePassword || samplePassword.length > 100) {
      res.status(400).json({ error: 'Sample password is required.' });
      return;
    }

    const samplePasswordHash = await bcrypt.hash(samplePassword, 12);
    const db = getDb();
    const inserted = db
      .prepare(
        `INSERT INTO categories (name, sample_password_hash, sample_password_display, sort_order)
         VALUES (?, ?, ?, ?)`
      )
      .run(name, samplePasswordHash, samplePassword, sortOrder);

    res.status(201).json({ ok: true, id: Number(inserted.lastInsertRowid) });
  } catch {
    res.status(500).json({ error: 'Failed to create category.' });
  }
});

router.put('/categories/:id', async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid category ID.' });
      return;
    }

    const db = getDb();
    const existing = db
      .prepare('SELECT id, name, sample_password_display, sort_order FROM categories WHERE id = ?')
      .get(id) as
      | { id: number; name: string; sample_password_display: string; sort_order: number }
      | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Category not found.' });
      return;
    }

    const name =
      typeof req.body?.name === 'string' && req.body.name.trim()
        ? req.body.name.trim()
        : existing.name;
    const sortOrder =
      req.body?.sortOrder !== undefined && Number.isFinite(Number(req.body.sortOrder))
        ? Number(req.body.sortOrder)
        : existing.sort_order;
    const samplePassword =
      typeof req.body?.samplePassword === 'string' ? req.body.samplePassword.trim() : '';

    if (samplePassword) {
      const sampleHash = await bcrypt.hash(samplePassword, 12);
      db.prepare(
        `UPDATE categories
         SET name = ?, sample_password_hash = ?, sample_password_display = ?, sort_order = ?
         WHERE id = ?`
      ).run(name, sampleHash, samplePassword, sortOrder, id);
    } else {
      db.prepare('UPDATE categories SET name = ?, sort_order = ? WHERE id = ?').run(
        name,
        sortOrder,
        id
      );
    }

    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to update category.' });
  }
});

router.delete('/categories/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid category ID.' });
    return;
  }
  const db = getDb();
  const result = db.prepare('DELETE FROM categories WHERE id = ?').run(id);
  if (result.changes === 0) {
    res.status(404).json({ error: 'Category not found.' });
    return;
  }
  res.json({ ok: true });
});

router.post('/categories/reorder', (req, res) => {
  const orderedIds = Array.isArray(req.body?.orderedIds) ? req.body.orderedIds : [];
  if (!orderedIds.length) {
    res.status(400).json({ error: 'orderedIds array is required.' });
    return;
  }
  const db = getDb();
  const updateStmt = db.prepare('UPDATE categories SET sort_order = ? WHERE id = ?');
  const tx = db.transaction(() => {
    orderedIds.forEach((rawId: unknown, idx: number) => {
      const catId = Number(rawId);
      if (Number.isInteger(catId) && catId > 0) {
        updateStmt.run(idx + 1, catId);
      }
    });
  });
  tx();
  res.json({ ok: true });
});

// ================= D & E. FILE MANAGEMENT & MULTI-SAMPLE UPLOAD (UP TO 3 IMAGES) =================

function cleanupUnreferencedSampleFile(db: ReturnType<typeof getDb>, filename: string | null | undefined) {
  if (!filename) return;
  if (!isSampleFilenameReferenced(db, filename)) {
    const safePath = resolveSafeStoragePath(filename);
    if (safePath && fs.existsSync(safePath)) {
      try {
        fs.unlinkSync(safePath);
      } catch {
        // ignore cleanup failure
      }
    }
  }
}

router.post(
  '/files/upload-video',
  createVideoUploadMiddleware('vip-store'),
  (req, res) => {
    try {
      const db = getDb();
      const record = saveUploadedVideoFromMulter(db, {
        storeCategory: 'vip-store',
        file: req.file,
        playbackEnabled: normalizeBoolInt(req.body?.playbackEnabled ?? req.body?.playback_enabled, 1),
        downloadEnabled: normalizeBoolInt(req.body?.downloadEnabled ?? req.body?.download_enabled, 1),
        preferredDelivery: normalizePreferredDelivery(
          req.body?.preferredDelivery ?? req.body?.preferred_delivery,
          'video'
        ),
        deliveryMode: normalizeDeliveryMode(req.body?.deliveryMode ?? req.body?.delivery_mode, 'video'),
        uploadSource: normalizeUploadSource(req.body?.uploadSource ?? req.body?.upload_source, 'PHONE'),
      });
      res.status(201).json({ ok: true, video: toVideoAdminMeta(record) });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to upload MP4 video file.',
      });
    }
  }
);

router.post(
  '/videos/upload',
  createVideoUploadMiddleware('vip-store'),
  (req, res) => {
    try {
      const db = getDb();
      const record = saveUploadedVideoFromMulter(db, {
        storeCategory: 'vip-store',
        file: req.file,
        playbackEnabled: normalizeBoolInt(req.body?.playbackEnabled ?? req.body?.playback_enabled, 1),
        downloadEnabled: normalizeBoolInt(req.body?.downloadEnabled ?? req.body?.download_enabled, 1),
        preferredDelivery: normalizePreferredDelivery(
          req.body?.preferredDelivery ?? req.body?.preferred_delivery,
          'video'
        ),
        deliveryMode: normalizeDeliveryMode(req.body?.deliveryMode ?? req.body?.delivery_mode, 'video'),
        uploadSource: normalizeUploadSource(req.body?.uploadSource ?? req.body?.upload_source, 'PHONE'),
      });
      logAdminAudit(db, {
        adminId: req.admin?.id,
        adminUsername: req.admin?.username || 'admin',
        action: 'VIDEO_LIBRARY_UPLOAD',
        targetType: 'video',
        targetId: record.id,
        details: `Uploaded "${record.original_display_name}" (${(record.file_size_bytes / (1024 * 1024)).toFixed(2)} MB) to Shared Video Library.`,
        req,
      });
      res.status(201).json({ ok: true, video: toVideoAdminMeta(record) });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to upload MP4 video file.',
      });
    }
  }
);

const handleListVideoLibrary = (
  req: import('express').Request,
  res: import('express').Response
) => {
  const db = getDb();
  const search = typeof req.query.search === 'string' ? req.query.search : '';
  const source = typeof req.query.source === 'string' ? req.query.source : '';
  const videos = listVideoLibrary(db, { search, source });
  const allVideos = search || (source && source.toUpperCase() !== 'ALL')
    ? listVideoLibrary(db)
    : videos;
  const totalStorageBytes = allVideos.reduce((acc, v) => acc + v.file_size_bytes, 0);
  const linkedCount = allVideos.filter((v) => v.usage_count > 0).length;
  res.json({
    ok: true,
    videos,
    summary: {
      totalCount: allVideos.length,
      linkedCount,
      unlinkedCount: allVideos.length - linkedCount,
      totalStorageBytes,
    },
  });
};

router.get('/videos/library', handleListVideoLibrary);
router.get('/videos', handleListVideoLibrary);

// ================= MEGA DIRECT SERVER-SIDE IMPORT =================

router.post('/videos/mega-import', megaImportStartLimiter, (req, res) => {
  try {
    const db = getDb();
    ensureMegaImportTables(db);
    const job = startMegaImportJob(db, {
      rawUrl: req.body?.url,
      storeCategory: req.body?.storeCategory,
      adminId: req.admin?.id ?? null,
      adminUsername: req.admin?.username || 'admin',
    });
    res.status(202).json({ ok: true, job });
  } catch (err) {
    if (err instanceof MegaImportError) {
      res.status(err.status).json({
        ok: false,
        code: err.code,
        error: err.message,
        ...(err.existingVideo ? { video: err.existingVideo } : {}),
        ...(err.activeJob ? { job: err.activeJob } : {}),
      });
      return;
    }
    res.status(500).json({
      ok: false,
      code: 'MEGA_IMPORT_ERROR',
      error: 'Unable to start MEGA video import.',
    });
  }
});

router.get('/videos/mega-import', (req, res) => {
  const db = getDb();
  ensureMegaImportTables(db);
  const limit = Number(req.query.limit) || 20;
  const jobs = listMegaImportJobs(db, limit);
  res.json({ ok: true, jobs });
});

router.get('/videos/mega-import/:jobId', (req, res) => {
  const db = getDb();
  ensureMegaImportTables(db);
  const job = getMegaImportJobById(db, req.params.jobId);
  if (!job) {
    res.status(404).json({ ok: false, error: 'Import job not found.' });
    return;
  }
  res.json({ ok: true, job });
});

router.post('/videos/mega-import/:jobId/cancel', (req, res) => {
  const db = getDb();
  ensureMegaImportTables(db);
  const job = cancelMegaImportJob(db, req.params.jobId);
  if (!job) {
    res.status(404).json({ ok: false, error: 'Import job not found.' });
    return;
  }
  res.json({ ok: true, job });
});

router.post('/videos/mega-import/:jobId/retry', megaImportStartLimiter, (req, res) => {
  try {
    const db = getDb();
    ensureMegaImportTables(db);
    const job = retryMegaImportJob(db, req.params.jobId, {
      rawUrl: req.body?.url,
      adminId: req.admin?.id ?? null,
      adminUsername: req.admin?.username || 'admin',
    });
    res.status(202).json({ ok: true, job });
  } catch (err) {
    if (err instanceof MegaImportError) {
      res.status(err.status).json({
        ok: false,
        code: err.code,
        error: err.message,
        ...(err.existingVideo ? { video: err.existingVideo } : {}),
        ...(err.activeJob ? { job: err.activeJob } : {}),
      });
      return;
    }
    res.status(500).json({
      ok: false,
      code: 'MEGA_IMPORT_ERROR',
      error: 'Unable to retry MEGA video import.',
    });
  }
});

router.get('/videos/:id/stream', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid video ID.' });
    return;
  }
  const db = getDb();
  const record = getVideoRecordById(db, id);
  if (!record) {
    res.status(404).json({ error: 'Video not found.' });
    return;
  }
  const asAttachment = req.query.download === '1' || req.query.download === 'true';
  streamVideoWithRange(req, res, { record, asAttachment });
});

router.delete('/videos/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid video ID.' });
    return;
  }
  const db = getDb();
  const outcome = deleteVideoFromLibrary(db, id);
  if (!outcome.deleted) {
    if (outcome.reason === 'NOT_FOUND') {
      res.status(404).json({ error: 'Video not found.' });
      return;
    }
    res.status(409).json({
      ok: false,
      code: 'VIDEO_IN_USE',
      error:
        'This video is currently linked to one or more products. Remove or unlink it from all products before deleting.',
      linkedProducts: outcome.linkedProducts,
    });
    return;
  }
  logAdminAudit(db, {
    adminId: req.admin?.id,
    adminUsername: req.admin?.username || 'admin',
    action: 'VIDEO_LIBRARY_DELETE',
    targetType: 'video',
    targetId: id,
    details: `Permanently deleted unused video "${outcome.record.original_display_name}" from Shared Video Library.`,
    req,
  });
  res.json({ ok: true });
});

router.get('/files', (_req, res) => {
  const db = getDb();
  ensureProductEnhancementTables(db);
  const slotsMap = getSampleSlotsMap(db);

  const rawFiles = db
    .prepare(
      `SELECT f.id, f.category_id, c.name as category_name, f.name, f.price,
              f.download_link, f.buy_link,
              f.video_id, f.delivery_mode, f.preferred_delivery,
              CASE WHEN f.image_url IS NOT NULL AND f.image_url != '' THEN 1 ELSE 0 END AS has_sample_image,
              CASE WHEN f.download_code_hash IS NOT NULL AND f.download_code_hash != '' THEN 1 ELSE 0 END AS has_download_code,
              f.created_at
       FROM files f
       JOIN categories c ON c.id = f.category_id
       ORDER BY c.sort_order ASC, f.id DESC`
    )
    .all() as {
    id: number;
    category_id: number;
    category_name: string;
    name: string;
    price: string;
    download_link: string;
    buy_link: string;
    video_id: number | null;
    delivery_mode: DeliveryMode;
    preferred_delivery: PreferredDelivery;
    has_sample_image: number;
    has_download_code: number;
    created_at: string;
  }[];

  const files = rawFiles.map((f) => {
    const slots = slotsMap.get(f.id) || [];
    const mode = normalizeDeliveryMode(f.delivery_mode, 'link');
    const preferred = normalizePreferredDelivery(f.preferred_delivery, 'video');
    const videoRec = f.video_id ? getVideoRecordById(db, f.video_id) : undefined;
    const videoMeta = toVideoAdminMeta(videoRec);
    return {
      ...f,
      delivery_mode: mode,
      preferred_delivery: preferred,
      has_video: Boolean(videoRec && (mode === 'video' || mode === 'both')) ? 1 : 0,
      video: videoMeta,
      has_sample_image: slots.length > 0 ? 1 : f.has_sample_image,
      sample_slots: slots,
      sample_image_count: slots.length,
      has_exact_product_code: hasStoredAdminAccessCode(db, f.id) ? 1 : 0,
    };
  });

  res.json({ files });
});

router.post('/files', async (req, res) => {
  try {
    const categoryId = Number(req.body?.categoryId);
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const price = typeof req.body?.price === 'string' ? req.body.price.trim() : '';
    const downloadCode =
      typeof req.body?.downloadCode === 'string' ? req.body.downloadCode.trim() : '';
    const deliveryMode = normalizeDeliveryMode(
      req.body?.deliveryMode ?? req.body?.delivery_mode,
      'link'
    );
    const preferredDelivery = normalizePreferredDelivery(
      req.body?.preferredDelivery ?? req.body?.preferred_delivery,
      'video'
    );
    const rawVideoId = req.body?.videoId ?? req.body?.video_id;
    const parsedVideoId =
      rawVideoId !== undefined && rawVideoId !== null && rawVideoId !== ''
        ? Number(rawVideoId)
        : null;
    const playbackEnabled = normalizeBoolInt(
      req.body?.playbackEnabled ?? req.body?.playback_enabled,
      1
    );
    const downloadEnabled = normalizeBoolInt(
      req.body?.downloadEnabled ?? req.body?.download_enabled,
      1
    );
    const rawLinkInput = typeof req.body?.downloadLink === 'string' ? req.body.downloadLink.trim() : '';
    const validatedDownloadLink = rawLinkInput ? validateDownloadLinkOrRef(rawLinkInput) : '';

    if (!Number.isInteger(categoryId) || categoryId <= 0) {
      res.status(400).json({ error: 'Valid category is required.' });
      return;
    }
    if (!name || name.length > 150) {
      res.status(400).json({ error: 'File name is required (max 150 characters).' });
      return;
    }
    if (!price || price.length > 40) {
      res.status(400).json({ error: 'Price is required.' });
      return;
    }
    if (!downloadCode || downloadCode.length < 3 || downloadCode.length > 100) {
      res.status(400).json({ error: 'Download code is required (3-100 characters).' });
      return;
    }

    if (deliveryMode === 'link' || deliveryMode === 'both') {
      if (!validatedDownloadLink) {
        res.status(400).json({
          error:
            'Valid download URL (http/https) or bot-independent delivery reference is required.',
        });
        return;
      }
    } else if (rawLinkInput && !validatedDownloadLink) {
      res.status(400).json({
        error: 'Optional download link must be a valid http/https URL or delivery reference.',
      });
      return;
    }

    const db = getDb();
    const cat = db.prepare('SELECT id FROM categories WHERE id = ?').get(categoryId);
    if (!cat) {
      res.status(404).json({ error: 'Selected category does not exist.' });
      return;
    }

    const finalVideoId = deliveryMode === 'link' ? null : parsedVideoId;
    if (deliveryMode === 'video' || deliveryMode === 'both') {
      if (!finalVideoId || !Number.isInteger(finalVideoId) || finalVideoId <= 0) {
        res.status(400).json({
          error: 'Please upload a valid MP4 video (max 500 MB) for this delivery option.',
        });
        return;
      }
      const videoRec = getVideoRecordById(db, finalVideoId);
      if (!videoRec) {
        res.status(400).json({
          error: 'Selected video could not be found in the Shared Video Library.',
        });
        return;
      }
    }

    const finalDownloadLink = validatedDownloadLink || '';
    const downloadCodeHash = await bcrypt.hash(downloadCode, 12);
    const inserted = db
      .prepare(
        `INSERT INTO files
         (category_id, name, price, download_code_hash, download_link, buy_link, video_id, delivery_mode, preferred_delivery)
         VALUES (?, ?, ?, ?, ?, '', ?, ?, ?)`
      )
      .run(
        categoryId,
        name,
        price,
        downloadCodeHash,
        finalDownloadLink,
        finalVideoId,
        deliveryMode,
        preferredDelivery
      );

    const newFileId = Number(inserted.lastInsertRowid);
    if (finalVideoId) {
      bindVideoRecordToEntity(db, {
        videoId: finalVideoId,
        expectedStoreCategory: 'vip-store',
        entityType: 'vip_file',
        entityId: newFileId,
        playbackEnabled,
        downloadEnabled,
        preferredDelivery,
        deliveryMode,
      });
    }
    // Store exact admin-entered product access code encrypted at rest for verified balance purchases
    saveProductAdminAccessCode(db, newFileId, downloadCode);
    if (finalDownloadLink) {
      syncProductDeliveryReference(newFileId, finalDownloadLink);
    }

    res.status(201).json({ ok: true, id: newFileId });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to create file.',
    });
  }
});

router.put('/files/:id', async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid file ID.' });
      return;
    }

    const db = getDb();
    const existing = db
      .prepare(
        'SELECT id, category_id, name, price, download_link, video_id, delivery_mode, preferred_delivery FROM files WHERE id = ?'
      )
      .get(id) as
      | {
          id: number;
          category_id: number;
          name: string;
          price: string;
          download_link: string;
          video_id: number | null;
          delivery_mode: DeliveryMode;
          preferred_delivery: PreferredDelivery;
        }
      | undefined;

    if (!existing) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }

    const categoryId =
      req.body?.categoryId !== undefined ? Number(req.body.categoryId) : existing.category_id;
    const name =
      typeof req.body?.name === 'string' && req.body.name.trim()
        ? req.body.name.trim()
        : existing.name;
    const price =
      typeof req.body?.price === 'string' && req.body.price.trim()
        ? req.body.price.trim()
        : existing.price;
    const deliveryMode = normalizeDeliveryMode(
      req.body?.deliveryMode ?? req.body?.delivery_mode,
      normalizeDeliveryMode(existing.delivery_mode, 'link')
    );
    const preferredDelivery = normalizePreferredDelivery(
      req.body?.preferredDelivery ?? req.body?.preferred_delivery,
      normalizePreferredDelivery(existing.preferred_delivery, 'video')
    );

    const rawLinkProvided = req.body?.downloadLink !== undefined;
    const rawLinkInput = rawLinkProvided
      ? typeof req.body.downloadLink === 'string'
        ? req.body.downloadLink.trim()
        : ''
      : existing.download_link;
    const validatedDownloadLink = rawLinkInput ? validateDownloadLinkOrRef(rawLinkInput) : '';

    const rawVideoIdProvided =
      req.body?.videoId !== undefined || req.body?.video_id !== undefined;
    const rawVideoId = req.body?.videoId ?? req.body?.video_id;
    const requestedVideoId = rawVideoIdProvided
      ? rawVideoId !== null && rawVideoId !== ''
        ? Number(rawVideoId)
        : null
      : existing.video_id;

    const downloadCode =
      typeof req.body?.downloadCode === 'string' ? req.body.downloadCode.trim() : '';

    if (!Number.isInteger(categoryId) || categoryId <= 0) {
      res.status(400).json({ error: 'Valid category is required.' });
      return;
    }
    const cat = db.prepare('SELECT id FROM categories WHERE id = ?').get(categoryId);
    if (!cat) {
      res.status(404).json({ error: 'Selected category does not exist.' });
      return;
    }

    if (deliveryMode === 'link' || deliveryMode === 'both') {
      if (!validatedDownloadLink) {
        res.status(400).json({
          error: 'Download link must be a valid http/https URL or delivery reference.',
        });
        return;
      }
    } else if (rawLinkInput && !validatedDownloadLink) {
      res.status(400).json({
        error: 'Download link must be a valid http/https URL or delivery reference.',
      });
      return;
    }

    const nextVideoId = deliveryMode === 'link' ? null : requestedVideoId;
    if (deliveryMode === 'video' || deliveryMode === 'both') {
      if (!nextVideoId || !Number.isInteger(nextVideoId) || nextVideoId <= 0) {
        res.status(400).json({
          error: 'Please upload a valid MP4 video (max 500 MB) for this delivery option.',
        });
        return;
      }
      const videoRec = getVideoRecordById(db, nextVideoId);
      if (!videoRec) {
        res.status(400).json({
          error: 'Selected video could not be found in the Shared Video Library.',
        });
        return;
      }
    }

    const finalDownloadLink = validatedDownloadLink || '';
    const prevVideoRec = existing.video_id ? getVideoRecordById(db, existing.video_id) : undefined;
    const playbackEnabled = normalizeBoolInt(
      req.body?.playbackEnabled ?? req.body?.playback_enabled,
      prevVideoRec?.playback_enabled ?? 1
    );
    const downloadEnabled = normalizeBoolInt(
      req.body?.downloadEnabled ?? req.body?.download_enabled,
      prevVideoRec?.download_enabled ?? 1
    );

    if (downloadCode) {
      if (downloadCode.length < 3 || downloadCode.length > 100) {
        res.status(400).json({ error: 'Download code must be 3-100 characters.' });
        return;
      }
      const codeHash = await bcrypt.hash(downloadCode, 12);
      db.prepare(
        `UPDATE files
         SET category_id = ?, name = ?, price = ?, download_code_hash = ?, download_link = ?,
             video_id = ?, delivery_mode = ?, preferred_delivery = ?
         WHERE id = ?`
      ).run(
        categoryId,
        name,
        price,
        codeHash,
        finalDownloadLink,
        nextVideoId,
        deliveryMode,
        preferredDelivery,
        id
      );
      saveProductAdminAccessCode(db, id, downloadCode);
    } else {
      db.prepare(
        `UPDATE files
         SET category_id = ?, name = ?, price = ?, download_link = ?,
             video_id = ?, delivery_mode = ?, preferred_delivery = ?
         WHERE id = ?`
      ).run(
        categoryId,
        name,
        price,
        finalDownloadLink,
        nextVideoId,
        deliveryMode,
        preferredDelivery,
        id
      );
    }

    if (nextVideoId) {
      bindVideoRecordToEntity(db, {
        videoId: nextVideoId,
        expectedStoreCategory: 'vip-store',
        entityType: 'vip_file',
        entityId: id,
        playbackEnabled,
        downloadEnabled,
        preferredDelivery,
        deliveryMode,
      });
    }

    if (finalDownloadLink) {
      syncProductDeliveryReference(id, finalDownloadLink);
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to update file.',
    });
  }
});

router.delete('/files/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid file ID.' });
    return;
  }

  const db = getDb();
  const existing = db
    .prepare('SELECT id, image_url, video_id FROM files WHERE id = ?')
    .get(id) as { id: number; image_url: string | null; video_id: number | null } | undefined;

  if (!existing) {
    res.status(404).json({ error: 'File not found.' });
    return;
  }

  const allSampleFilenames = new Set<string>();
  if (existing.image_url) allSampleFilenames.add(existing.image_url);
  for (const img of getProductSampleImages(db, id)) {
    allSampleFilenames.add(img.filename);
  }

  db.prepare('DELETE FROM files WHERE id = ?').run(id);

  // Clean up unreferenced uploaded sample files safely (shared videos are NEVER auto-deleted on product delete)
  for (const fname of allSampleFilenames) {
    cleanupUnreferencedSampleFile(db, fname);
  }

  res.json({ ok: true });
});

// Single-slot upload (backward compatible: defaults to slot 1 unless slot=1|2|3 provided)
router.post('/files/:id/sample-image', upload.single('image'), (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid file ID.' });
      return;
    }

    const rawSlot = req.body?.slot ?? req.query?.slot ?? 1;
    const slot = Number(rawSlot);
    if (slot !== 1 && slot !== 2 && slot !== 3) {
      res.status(400).json({ error: 'Sample image slot must be 1, 2, or 3.' });
      return;
    }

    if (!req.file) {
      res.status(400).json({ error: 'Image file is required.' });
      return;
    }

    const check = validateImageMagicBytes(req.file.buffer, req.file.mimetype);
    if (!check.valid) {
      res.status(400).json({
        error:
          'Invalid image format. Only verified JPEG, PNG, WEBP, or GIF files up to 5 MB are allowed.',
      });
      return;
    }

    const db = getDb();
    const existing = db.prepare('SELECT id FROM files WHERE id = ?').get(id);
    if (!existing) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }

    fs.mkdirSync(STORAGE_DIR, { recursive: true });
    const filename = `sample_${id}_s${slot}_${generateRandomToken(12)}${check.ext}`;
    const destPath = path.join(STORAGE_DIR, filename);

    if (!destPath.startsWith(STORAGE_DIR + path.sep)) {
      res.status(500).json({ error: 'Invalid storage path.' });
      return;
    }

    fs.writeFileSync(destPath, req.file.buffer);
    const { previousFilename } = setProductSampleImageSlot(db, id, slot, filename);

    if (previousFilename && previousFilename !== filename) {
      cleanupUnreferencedSampleFile(db, previousFilename);
    }

    const slots = getProductSampleImages(db, id).map((img) => img.slot);
    res.json({
      ok: true,
      hasSampleImage: slots.length > 0,
      sampleSlots: slots,
      sampleImageCount: slots.length,
    });
  } catch {
    res.status(500).json({ error: 'Failed to upload sample image.' });
  }
});

// Multi-image upload (up to 3 images via slot1/slot2/slot3 OR multi-select 'images')
router.post(
  '/files/:id/sample-images',
  upload.fields([
    { name: 'slot1', maxCount: 1 },
    { name: 'slot2', maxCount: 1 },
    { name: 'slot3', maxCount: 1 },
    { name: 'images', maxCount: 3 },
  ]),
  (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid file ID.' });
        return;
      }

      const db = getDb();
      const existing = db.prepare('SELECT id FROM files WHERE id = ?').get(id);
      if (!existing) {
        res.status(404).json({ error: 'File not found.' });
        return;
      }

      const fileMap = (req.files || {}) as Record<string, Express.Multer.File[]>;
      const assignments: { slot: 1 | 2 | 3; file: Express.Multer.File }[] = [];

      for (const s of [1, 2, 3] as const) {
        const picked = fileMap[`slot${s}`]?.[0];
        if (picked) {
          assignments.push({ slot: s, file: picked });
        }
      }

      const batchImages = fileMap.images || [];
      if (batchImages.length > 0) {
        const existingSlots = new Set(getProductSampleImages(db, id).map((img) => img.slot));
        const assignedSlots = new Set(assignments.map((a) => a.slot));
        const candidateSlots: (1 | 2 | 3)[] = [1, 2, 3];
        // Prefer empty slots first, then overwrite in order 1..3 if more files than empty slots
        const orderedTargets: (1 | 2 | 3)[] = [
          ...candidateSlots.filter((s) => !existingSlots.has(s) && !assignedSlots.has(s)),
          ...candidateSlots.filter((s) => existingSlots.has(s) && !assignedSlots.has(s)),
        ];
        batchImages.slice(0, 3).forEach((f, idx) => {
          const targetSlot = orderedTargets[idx];
          if (targetSlot) {
            assignments.push({ slot: targetSlot, file: f });
          }
        });
      }

      if (assignments.length === 0) {
        res.status(400).json({ error: 'Please select 1 to 3 image files to upload.' });
        return;
      }

      // Validate ALL images before writing any to disk or DB
      const validated: { slot: 1 | 2 | 3; file: Express.Multer.File; ext: string }[] = [];
      for (const item of assignments) {
        const check = validateImageMagicBytes(item.file.buffer, item.file.mimetype);
        if (!check.valid) {
          res.status(400).json({
            error:
              'One or more files have an invalid image format. Only verified JPEG, PNG, WEBP, or GIF files up to 5 MB are allowed.',
          });
          return;
        }
        validated.push({ slot: item.slot, file: item.file, ext: check.ext });
      }

      fs.mkdirSync(STORAGE_DIR, { recursive: true });
      const oldFilenames: string[] = [];

      for (const item of validated) {
        const filename = `sample_${id}_s${item.slot}_${generateRandomToken(12)}${item.ext}`;
        const destPath = path.join(STORAGE_DIR, filename);
        if (!destPath.startsWith(STORAGE_DIR + path.sep)) {
          res.status(500).json({ error: 'Invalid storage path.' });
          return;
        }
        fs.writeFileSync(destPath, item.file.buffer);
        const { previousFilename } = setProductSampleImageSlot(db, id, item.slot, filename);
        if (previousFilename && previousFilename !== filename) {
          oldFilenames.push(previousFilename);
        }
      }

      for (const oldName of oldFilenames) {
        cleanupUnreferencedSampleFile(db, oldName);
      }

      const slots = getProductSampleImages(db, id).map((img) => img.slot);
      res.json({
        ok: true,
        hasSampleImage: slots.length > 0,
        sampleSlots: slots,
        sampleImageCount: slots.length,
      });
    } catch {
      res.status(500).json({ error: 'Failed to upload sample images.' });
    }
  }
);

// Authenticated admin preview of any sample image slot (1, 2, or 3)
router.get('/files/:id/sample-image', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid file ID.' });
    return;
  }

  const db = getDb();
  const images = getProductSampleImages(db, id);
  if (images.length === 0) {
    res.status(404).json({ error: 'No sample image uploaded.' });
    return;
  }

  const requestedSlot = req.query.slot ? Number(req.query.slot) : null;
  const target =
    requestedSlot !== null
      ? images.find((img) => img.slot === requestedSlot)
      : images[0];

  if (!target) {
    res.status(404).json({ error: 'Sample image not found in this slot.' });
    return;
  }

  const safePath = resolveSafeStoragePath(target.filename);
  if (!safePath || !fs.existsSync(safePath)) {
    res.status(404).json({ error: 'Sample image file missing.' });
    return;
  }

  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.sendFile(safePath);
});

// Delete one individual sample image slot (?slot=1|2|3) OR all sample images if slot omitted
router.delete('/files/:id/sample-image', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid file ID.' });
    return;
  }

  const db = getDb();
  const file = db
    .prepare('SELECT id, image_url FROM files WHERE id = ?')
    .get(id) as { id: number; image_url: string | null } | undefined;

  if (!file) {
    res.status(404).json({ error: 'File not found.' });
    return;
  }

  const rawSlot = req.query.slot ?? req.body?.slot;
  if (rawSlot !== undefined && rawSlot !== '') {
    const slot = Number(rawSlot);
    if (slot !== 1 && slot !== 2 && slot !== 3) {
      res.status(400).json({ error: 'Sample image slot must be 1, 2, or 3.' });
      return;
    }

    const { deletedFilename, remainingSlots } = deleteProductSampleImageSlot(db, id, slot);
    if (deletedFilename) {
      cleanupUnreferencedSampleFile(db, deletedFilename);
    }

    res.json({
      ok: true,
      hasSampleImage: remainingSlots.length > 0,
      sampleSlots: remainingSlots,
      sampleImageCount: remainingSlots.length,
    });
    return;
  }

  // Delete all sample images for this product (legacy behavior) without deleting the product
  const allFilenames = new Set<string>();
  if (file.image_url) allFilenames.add(file.image_url);
  for (const img of getProductSampleImages(db, id)) {
    allFilenames.add(img.filename);
  }

  db.prepare('DELETE FROM product_sample_images WHERE file_id = ?').run(id);
  db.prepare('UPDATE files SET image_url = NULL WHERE id = ?').run(id);

  for (const fname of allFilenames) {
    cleanupUnreferencedSampleFile(db, fname);
  }

  res.json({ ok: true, hasSampleImage: false, sampleSlots: [], sampleImageCount: 0 });
});

// ================= F. SETTINGS =================

router.get('/settings', (_req, res) => {
  const db = getDb();
  res.json({ settings: getSettingsMap(db) });
});

router.put('/settings', (req, res) => {
  const urlKeys = [
    'telegram_link',
    'whatsapp_link',
    'support_link',
    'vip_support_contact_url',
    'vip_bot_url',
    'payment_url',
    'instagram_link',
    'twitter_link',
    'youtube_link',
    'android_app_url',
    'apple_app_url',
  ];
  const textKeys = ['store_contact_info', 'vip_bot_disabled_message'];
  const toggleKeys = [
    'android_app_enabled',
    'apple_app_enabled',
    'vip_request_button_enabled',
    'vip_bot_redirect_enabled',
  ];

  const body = req.body || {};
  const updates: [string, string][] = [];

  for (const key of urlKeys) {
    if (body[key] !== undefined) {
      const validated = validateSafeUrl(String(body[key]), true);
      if (validated === null) {
        res.status(400).json({
          error: `Invalid URL for ${key}. Only http:// and https:// links are allowed.`,
        });
        return;
      }
      updates.push([key, validated]);
    }
  }

  for (const key of textKeys) {
    if (body[key] !== undefined) {
      updates.push([key, String(body[key]).trim().slice(0, 300)]);
    }
  }

  for (const key of toggleKeys) {
    if (body[key] !== undefined) {
      const raw = body[key];
      const enabled = raw === true || raw === 1 || raw === '1' || raw === 'true';
      updates.push([key, enabled ? '1' : '0']);
    }
  }

  const db = getDb();
  const stmt = db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  );
  const tx = db.transaction(() => {
    for (const [k, v] of updates) {
      stmt.run(k, v);
    }
  });
  tx();

  logAdminAudit(db, {
    adminId: req.admin?.id,
    adminUsername: req.admin?.username || 'admin',
    action: 'STORE_SETTINGS_UPDATED',
    targetType: 'settings',
    targetId: 1,
    details: `Updated store settings keys: ${updates.map(([k]) => k).join(', ') || 'none'}.`,
    req,
  });

  res.json({ ok: true, settings: getSettingsMap(db) });
});

export default router;
