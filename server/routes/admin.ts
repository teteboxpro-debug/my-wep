import bcrypt from 'bcryptjs';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { Router } from 'express';
import { getDb, getSettingsMap } from '../db.ts';
import {
  ADMIN_COOKIE_NAME,
  createSession,
  requireAdmin,
  revokeAllSubjectSessions,
  revokeSessionToken,
  SESSION_TTL_MS,
} from '../middleware.ts';
import {
  clearSessionCookie,
  createRateLimiter,
  generateFiveCharAccessCode,
  generateRandomToken,
  generateSevenDigitUserId,
  normalizeContact,
  resolveSafeStoragePath,
  setSessionCookie,
  STORAGE_DIR,
  validateImageMagicBytes,
  validateSafeUrl,
} from '../security.ts';

const router = Router();

const LOCKOUT_MS = 5 * 60 * 60 * 1000; // 5 hours

const adminLoginLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 15,
  keyPrefix: 'admin_login',
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024, // 5 MB max
    files: 1,
  },
});

// ================= ADMIN AUTH =================

router.get('/me', requireAdmin, (req, res) => {
  res.json({ admin: req.admin });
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
    // Check admin record case-insensitively (mobile keyboards often auto-capitalize usernames)
    const admin = db
      .prepare(
        'SELECT id, username, password_hash, failed_attempts, lockout_until FROM admins WHERE LOWER(username) = LOWER(?)'
      )
      .get(username) as
      | {
          id: number;
          username: string;
          password_hash: string;
          failed_attempts: number;
          lockout_until: string | null;
        }
      | undefined;

    const targetAdmin =
      admin ||
      (db
        .prepare(
          'SELECT id, username, password_hash, failed_attempts, lockout_until FROM admins ORDER BY id ASC LIMIT 1'
        )
        .get() as
        | {
            id: number;
            username: string;
            password_hash: string;
            failed_attempts: number;
            lockout_until: string | null;
          }
        | undefined);

    if (!targetAdmin) {
      res.status(401).json({ error: 'Invalid administrator credentials.' });
      return;
    }

    const nowMs = Date.now();
    if (targetAdmin.lockout_until) {
      const lockMs = Date.parse(targetAdmin.lockout_until);
      if (!Number.isNaN(lockMs) && lockMs > nowMs) {
        const remainingSec = Math.ceil((lockMs - nowMs) / 1000);
        res.status(429).json({
          locked: true,
          lockoutUntil: targetAdmin.lockout_until,
          remainingSec,
          error:
            'Administrator login is locked for 5 hours due to consecutive failed attempts.',
        });
        return;
      }
      // Lockout expired -> reset
      db.prepare('UPDATE admins SET failed_attempts = 0, lockout_until = NULL WHERE id = ?').run(
        targetAdmin.id
      );
      targetAdmin.failed_attempts = 0;
      targetAdmin.lockout_until = null;
    }

    const usernameMatches = Boolean(admin);
    const passwordMatches = usernameMatches
      ? await bcrypt.compare(password, targetAdmin.password_hash)
      : false;

    if (!usernameMatches || !passwordMatches) {
      const nextFails = targetAdmin.failed_attempts + 1;
      if (nextFails >= 2) {
        const lockUntil = new Date(nowMs + LOCKOUT_MS).toISOString();
        db.prepare(
          'UPDATE admins SET failed_attempts = ?, lockout_until = ? WHERE id = ?'
        ).run(nextFails, lockUntil, targetAdmin.id);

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
        targetAdmin.id
      );
      res.status(401).json({
        locked: false,
        attemptsRemaining: 2 - nextFails,
        error: 'Invalid administrator credentials. 1 attempt remaining before 5-hour lockout.',
      });
      return;
    }

    // Valid login -> reset attempts & issue session
    db.prepare('UPDATE admins SET failed_attempts = 0, lockout_until = NULL WHERE id = ?').run(
      targetAdmin.id
    );

    const { token } = createSession('admin', targetAdmin.id, SESSION_TTL_MS);
    setSessionCookie(res, req, ADMIN_COOKIE_NAME, token, SESSION_TTL_MS);

    res.json({
      admin: {
        id: targetAdmin.id,
        username: targetAdmin.username,
      },
    });
  } catch {
    res.status(500).json({ error: 'Administrator login failed.' });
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

// ================= ADMIN ACCOUNT SETTINGS =================

router.put('/account', async (req, res) => {
  try {
    const currentPassword =
      typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const newUsernameRaw =
      typeof req.body?.newUsername === 'string' ? req.body.newUsername.trim() : '';
    const newPassword =
      typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

    if (!currentPassword) {
      res.status(400).json({ error: 'Current password is required before changing credentials.' });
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

    // Verify current password (case-sensitive bcrypt compare)
    const validCurrent = await bcrypt.compare(currentPassword, adminRow.password_hash);
    if (!validCurrent) {
      res.status(403).json({ error: 'Current password is incorrect.' });
      return;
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

    res.json({
      ok: true,
      admin: {
        id: adminRow.id,
        username: finalUsername,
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
        contact_type: 'telegram' | 'whatsapp';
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
      `SELECT id, user_code, username, contact_type, contact_value,
              CASE WHEN password_hash IS NOT NULL AND password_hash != '' THEN 'Secured (bcrypt)' ELSE 'Unset' END AS password_status,
              access_code, access_code_used, status, account_stage, failed_attempts,
              login_failed_attempts, activated_at, last_login, created_at
       FROM users
       ORDER BY id DESC`
    )
    .all();
  res.json({ users });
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
    const username = rawUsername || normalized.value;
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
      `SELECT id, user_code, username, contact_type, contact_value,
              CASE WHEN password_hash IS NOT NULL AND password_hash != '' THEN 'Secured (bcrypt)' ELSE 'Unset' END AS password_status,
              access_code, access_code_used, status, account_stage, failed_attempts,
              login_failed_attempts, activated_at, last_login, created_at
       FROM users WHERE id = ?`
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

    const samplePasswordHash = await bcrypt.hash(samplePassword, 10);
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
      const sampleHash = await bcrypt.hash(samplePassword, 10);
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

// ================= D & E. FILE MANAGEMENT & SAMPLE UPLOAD =================

router.get('/files', (_req, res) => {
  const db = getDb();
  const files = db
    .prepare(
      `SELECT f.id, f.category_id, c.name as category_name, f.name, f.price,
              f.download_link, f.buy_link,
              CASE WHEN f.image_url IS NOT NULL AND f.image_url != '' THEN 1 ELSE 0 END AS has_sample_image,
              CASE WHEN f.download_code_hash IS NOT NULL AND f.download_code_hash != '' THEN 1 ELSE 0 END AS has_download_code,
              f.created_at
       FROM files f
       JOIN categories c ON c.id = f.category_id
       ORDER BY c.sort_order ASC, f.id DESC`
    )
    .all();
  res.json({ files });
});

router.post('/files', async (req, res) => {
  try {
    const categoryId = Number(req.body?.categoryId);
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const price = typeof req.body?.price === 'string' ? req.body.price.trim() : '';
    const downloadCode =
      typeof req.body?.downloadCode === 'string' ? req.body.downloadCode.trim() : '';
    const downloadLink = validateSafeUrl(req.body?.downloadLink);
    const buyLink = validateSafeUrl(req.body?.buyLink);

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
    if (!downloadLink) {
      res.status(400).json({ error: 'Valid http/https download link is required.' });
      return;
    }
    if (!buyLink) {
      res.status(400).json({ error: 'Valid http/https purchase link is required.' });
      return;
    }

    const db = getDb();
    const cat = db.prepare('SELECT id FROM categories WHERE id = ?').get(categoryId);
    if (!cat) {
      res.status(404).json({ error: 'Selected category does not exist.' });
      return;
    }

    const downloadCodeHash = await bcrypt.hash(downloadCode, 10);
    const inserted = db
      .prepare(
        `INSERT INTO files (category_id, name, price, download_code_hash, download_link, buy_link)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(categoryId, name, price, downloadCodeHash, downloadLink, buyLink);

    res.status(201).json({ ok: true, id: Number(inserted.lastInsertRowid) });
  } catch {
    res.status(500).json({ error: 'Failed to create file.' });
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
        'SELECT id, category_id, name, price, download_link, buy_link FROM files WHERE id = ?'
      )
      .get(id) as
      | {
          id: number;
          category_id: number;
          name: string;
          price: string;
          download_link: string;
          buy_link: string;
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
    const downloadLink =
      req.body?.downloadLink !== undefined
        ? validateSafeUrl(req.body.downloadLink)
        : existing.download_link;
    const buyLink =
      req.body?.buyLink !== undefined
        ? validateSafeUrl(req.body.buyLink)
        : existing.buy_link;
    const downloadCode =
      typeof req.body?.downloadCode === 'string' ? req.body.downloadCode.trim() : '';

    if (!downloadLink || !buyLink) {
      res.status(400).json({ error: 'Download and purchase links must be valid http/https URLs.' });
      return;
    }

    if (downloadCode) {
      const codeHash = await bcrypt.hash(downloadCode, 10);
      db.prepare(
        `UPDATE files
         SET category_id = ?, name = ?, price = ?, download_code_hash = ?, download_link = ?, buy_link = ?
         WHERE id = ?`
      ).run(categoryId, name, price, codeHash, downloadLink, buyLink, id);
    } else {
      db.prepare(
        `UPDATE files
         SET category_id = ?, name = ?, price = ?, download_link = ?, buy_link = ?
         WHERE id = ?`
      ).run(categoryId, name, price, downloadLink, buyLink, id);
    }

    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to update file.' });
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
    .prepare('SELECT id, image_url FROM files WHERE id = ?')
    .get(id) as { id: number; image_url: string | null } | undefined;

  if (!existing) {
    res.status(404).json({ error: 'File not found.' });
    return;
  }

  db.prepare('DELETE FROM files WHERE id = ?').run(id);

  // Clean up unreferenced uploaded sample file safely
  if (existing.image_url) {
    const refCount = (
      db
        .prepare('SELECT COUNT(*) as c FROM files WHERE image_url = ?')
        .get(existing.image_url) as { c: number }
    ).c;
    if (refCount === 0) {
      const safePath = resolveSafeStoragePath(existing.image_url);
      if (safePath && fs.existsSync(safePath)) {
        try {
          fs.unlinkSync(safePath);
        } catch {
          // ignore cleanup failure
        }
      }
    }
  }

  res.json({ ok: true });
});

router.post(
  '/files/:id/sample-image',
  upload.single('image'),
  (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid file ID.' });
        return;
      }

      if (!req.file) {
        res.status(400).json({ error: 'Image file is required.' });
        return;
      }

      const check = validateImageMagicBytes(req.file.buffer, req.file.mimetype);
      if (!check.valid) {
        res.status(400).json({
          error: 'Invalid image format. Only verified JPEG, PNG, WEBP, or GIF files up to 5 MB are allowed.',
        });
        return;
      }

      const db = getDb();
      const existing = db
        .prepare('SELECT id, image_url FROM files WHERE id = ?')
        .get(id) as { id: number; image_url: string | null } | undefined;

      if (!existing) {
        res.status(404).json({ error: 'File not found.' });
        return;
      }

      fs.mkdirSync(STORAGE_DIR, { recursive: true });
      const filename = `sample_${id}_${generateRandomToken(12)}${check.ext}`;
      const destPath = path.join(STORAGE_DIR, filename);

      if (!destPath.startsWith(STORAGE_DIR + path.sep)) {
        res.status(500).json({ error: 'Invalid storage path.' });
        return;
      }

      fs.writeFileSync(destPath, req.file.buffer);
      db.prepare('UPDATE files SET image_url = ? WHERE id = ?').run(filename, id);

      // Remove previous unreferenced image
      if (existing.image_url && existing.image_url !== filename) {
        const refCount = (
          db
            .prepare('SELECT COUNT(*) as c FROM files WHERE image_url = ?')
            .get(existing.image_url) as { c: number }
        ).c;
        if (refCount === 0) {
          const oldPath = resolveSafeStoragePath(existing.image_url);
          if (oldPath && fs.existsSync(oldPath)) {
            try {
              fs.unlinkSync(oldPath);
            } catch {
              // ignore
            }
          }
        }
      }

      res.json({ ok: true, hasSampleImage: true });
    } catch {
      res.status(500).json({ error: 'Failed to upload sample image.' });
    }
  }
);

// Authenticated admin preview of sample image without exposing private storage paths
router.get('/files/:id/sample-image', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid file ID.' });
    return;
  }

  const db = getDb();
  const file = db
    .prepare('SELECT image_url FROM files WHERE id = ?')
    .get(id) as { image_url: string | null } | undefined;

  if (!file?.image_url) {
    res.status(404).json({ error: 'No sample image uploaded.' });
    return;
  }

  const safePath = resolveSafeStoragePath(file.image_url);
  if (!safePath || !fs.existsSync(safePath)) {
    res.status(404).json({ error: 'Sample image file missing.' });
    return;
  }

  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.sendFile(safePath);
});

// Delete individual product sample without affecting any other product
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

  db.prepare('UPDATE files SET image_url = NULL WHERE id = ?').run(id);

  if (file.image_url) {
    const refCount = (
      db
        .prepare('SELECT COUNT(*) as c FROM files WHERE image_url = ?')
        .get(file.image_url) as { c: number }
    ).c;
    if (refCount === 0) {
      const safePath = resolveSafeStoragePath(file.image_url);
      if (safePath && fs.existsSync(safePath)) {
        try {
          fs.unlinkSync(safePath);
        } catch {
          // ignore cleanup error
        }
      }
    }
  }

  res.json({ ok: true, hasSampleImage: false });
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
    'payment_url',
    'instagram_link',
    'twitter_link',
    'youtube_link',
  ];
  const textKeys = ['store_contact_info'];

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

  res.json({ ok: true, settings: getSettingsMap(db) });
});

export default router;
