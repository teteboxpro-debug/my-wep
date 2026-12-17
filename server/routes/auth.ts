import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { getDb, getSettingsMap } from '../db.ts';
import {
  createSession,
  requireAuthenticatedUser,
  revokeAllSubjectSessions,
  revokeSessionToken,
  USER_COOKIE_NAME,
  USER_SESSION_TTL_MS,
} from '../middleware.ts';
import { clearSessionCookie,
  createRateLimiter,
  generateRandomToken,
  generateSevenDigitUserId,
  getClientIp,
  hashToken,
  normalizeContact,
  parseLoginIdentifier,
  setSessionCookie,
} from '../security.ts';
import { logSecurityEvent } from '../securityDb.ts';
import {
  ACCESS_FEE_STARS,
  createTelegramStarsInvoiceLink,
  STARS_CURRENCY,
} from '../telegram.ts';

const router = Router();

const authLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 25,
  keyPrefix: 'user_auth',
});

const registerLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 12,
  keyPrefix: 'user_register',
});

const recentRegisterKeys = new Map<string, { userId: number; expiresAt: number }>();
const inFlightRegisterContacts = new Set<string>();

function getLoginFailureMessage(attemptNumber: number): string {
  if (attemptNumber === 1) {
    return 'Incorrect username or password. You have 4 attempts remaining.';
  }
  if (attemptNumber === 2) {
    return 'You have 3 attempts remaining.';
  }
  if (attemptNumber === 3) {
    return 'You have 2 attempts remaining.';
  }
  if (attemptNumber === 4) {
    return 'Final attempt remaining. Your account will be blocked after one more failed login.';
  }
  return 'YOUR ACCOUNT HAS BEEN BLOCKED! You have used all allowed login attempts. Please contact support.';
}

router.get('/me', requireAuthenticatedUser, (req, res) => {
  res.json({ user: req.user });
});

// ================= USER REGISTRATION (7-DIGIT AUTO ID) =================

router.post('/register', registerLimiter, async (req, res) => {
  let lockContactKey = '';
  try {
    const contactType =
      typeof req.body?.contactType === 'string' ? req.body.contactType.trim() : '';
    const rawContact =
      typeof req.body?.contactValue === 'string' ? req.body.contactValue : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const confirmPassword =
      typeof req.body?.confirmPassword === 'string' ? req.body.confirmPassword : '';
    const rawUsername =
      typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const rawClientRequestId =
      typeof req.body?.clientRequestId === 'string'
        ? req.body.clientRequestId.trim().slice(0, 80)
        : '';

    // For WhatsApp, require an explicit international calling code (+ or 00)
    if (contactType === 'whatsapp') {
      const stripped = rawContact.trim().replace(/[\s\-().]/g, '');
      if (!stripped.startsWith('+') && !stripped.startsWith('00')) {
        res.status(400).json({
          error:
            'WhatsApp phone number must include the international country calling code (e.g. +967, +966, +971, +20).',
        });
        return;
      }
    }

    const normalized = normalizeContact(contactType, rawContact);
    if (!normalized.ok) {
      res.status(400).json({ error: normalized.error });
      return;
    }

    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
      return;
    }

    if (password !== confirmPassword) {
      res.status(400).json({ error: 'Passwords do not match.' });
      return;
    }

    const username = rawUsername || normalized.value.slice(0, 50);
    if (username.length < 2 || username.length > 50) {
      res.status(400).json({ error: 'Username must be between 2 and 50 characters.' });
      return;
    }

    const db = getDb();

    // Cleanup expired idempotency entries
    const nowMs = Date.now();
    for (const [k, v] of recentRegisterKeys.entries()) {
      if (v.expiresAt <= nowMs) recentRegisterKeys.delete(k);
    }

    const dedupKey = rawClientRequestId
      ? `${rawClientRequestId}:${normalized.value.toLowerCase()}`
      : '';
    if (dedupKey) {
      const cached = recentRegisterKeys.get(dedupKey);
      if (cached && cached.expiresAt > nowMs) {
        const existingCreated = db
          .prepare(
            `SELECT id, user_code, username, contact_type, contact_value, access_code,
                    access_code_used, status, account_stage, failed_attempts,
                    login_failed_attempts, activated_at, last_login, created_at
             FROM users WHERE id = ?`
          )
          .get(cached.userId) as Record<string, unknown> | undefined;
        if (existingCreated) {
          res.status(200).json({ ok: true, deduplicated: true, user: existingCreated });
          return;
        }
      }
    }

    lockContactKey = normalized.value.toLowerCase();
    if (inFlightRegisterContacts.has(lockContactKey)) {
      res.status(409).json({
        duplicate: true,
        error: 'Registration is already being processed for this contact. Please wait.',
      });
      return;
    }
    inFlightRegisterContacts.add(lockContactKey);

    // Prevent duplicate registrations using normalized contact value
    const existing = db
      .prepare('SELECT id FROM users WHERE LOWER(contact_value) = LOWER(?)')
      .get(normalized.value);
    if (existing) {
      res.status(409).json({
        duplicate: true,
        error:
          normalized.type === 'whatsapp'
            ? 'This WhatsApp phone number is already registered.'
            : normalized.type === 'email'
            ? 'This email address is already registered.'
            : 'This Telegram username is already registered.',
      });
      return;
    }

    // Generate permanent unique 7-digit VIP User ID
    let userCode = generateSevenDigitUserId();
    while (db.prepare('SELECT id FROM users WHERE user_code = ?').get(userCode)) {
      userCode = generateSevenDigitUserId();
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const now = new Date().toISOString();

    const tx = db.transaction(() => {
      const inserted = db
        .prepare(
          `INSERT INTO users
           (user_code, username, contact_type, contact_value, password_hash, access_code,
            access_code_used, status, account_stage, failed_attempts, login_failed_attempts, last_login)
           VALUES (?, ?, ?, ?, ?, NULL, 0, 'pending', 'new', 0, 0, ?)`
        )
        .run(
          userCode,
          username,
          normalized.type,
          normalized.value,
          passwordHash,
          now
        );

      const userId = Number(inserted.lastInsertRowid);

      db.prepare(
        `INSERT INTO notifications (type, message, is_read)
         VALUES ('access_request', ?, 0)`
      ).run(
        `New VIP user registered: ID ${userCode} (${normalized.type.toUpperCase()}: ${normalized.value}). Awaiting access code.`
      );

      return { userId };
    });

    const { userId } = tx();
    if (dedupKey) {
      recentRegisterKeys.set(dedupKey, { userId, expiresAt: Date.now() + 5 * 60_000 });
    }
    const { token, expiresAt } = createSession(
      'user',
      userId,
      USER_SESSION_TTL_MS,
      getClientIp(req)
    );
    setSessionCookie(res, req, USER_COOKIE_NAME, token, USER_SESSION_TTL_MS);

    res.status(201).json({
      ok: true,
      user: {
        id: userId,
        user_code: userCode,
        username,
        contact_type: normalized.type,
        contact_value: normalized.value,
        access_code: null,
        access_code_used: 0,
        status: 'pending',
        account_stage: 'new',
        failed_attempts: 0,
        login_failed_attempts: 0,
        activated_at: null,
        last_login: now,
        created_at: now,
        session_expires_at: expiresAt,
      },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('UNIQUE')) {
      res.status(409).json({
        duplicate: true,
        error: 'An account with this contact already exists.',
      });
      return;
    }
    res.status(500).json({ error: 'Unable to complete registration.' });
  } finally {
    if (lockContactKey) {
      inFlightRegisterContacts.delete(lockContactKey);
    }
  }
});

// ================= UNIFIED USER LOGIN (7-DIGIT ID / TELEGRAM / WHATSAPP) =================

router.post('/login', authLimiter, async (req, res) => {
  try {
    const rawIdentifier =
      typeof req.body?.identifier === 'string'
        ? req.body.identifier.trim()
        : typeof req.body?.accessCode === 'string'
        ? req.body.accessCode.trim()
        : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!rawIdentifier || !password) {
      res.status(400).json({ error: 'Login identifier and password are required.' });
      return;
    }

    const db = getDb();
    const settings = getSettingsMap(db);
    const supportLink = settings.support_link || settings.telegram_link || '';

    const parsed = parseLoginIdentifier(rawIdentifier);

    interface UserRow {
      id: number;
      user_code: string;
      username: string;
      contact_type: 'telegram' | 'whatsapp' | 'email';
      contact_value: string;
      password_hash: string;
      access_code: string | null;
      access_code_used: number;
      status: 'active' | 'blocked' | 'pending';
      account_stage: 'new' | 'paid' | 'active' | 'rejected';
      failed_attempts: number;
      login_failed_attempts: number;
      activated_at: string | null;
      last_login: string | null;
      created_at: string;
    }

    let user: UserRow | undefined;
    let loginMethod = parsed?.method || 'unknown';

    if (parsed) {
      if (parsed.method === 'user_id') {
        user = db
          .prepare(
            `SELECT id, user_code, username, contact_type, contact_value, password_hash,
                    access_code, access_code_used, status, account_stage, failed_attempts,
                    login_failed_attempts, activated_at, last_login, created_at
             FROM users WHERE user_code = ?`
          )
          .get(parsed.value) as UserRow | undefined;
      } else if (parsed.method === 'whatsapp') {
        user = db
          .prepare(
            `SELECT id, user_code, username, contact_type, contact_value, password_hash,
                    access_code, access_code_used, status, account_stage, failed_attempts,
                    login_failed_attempts, activated_at, last_login, created_at
             FROM users WHERE contact_type = 'whatsapp' AND contact_value = ?`
          )
          .get(parsed.value) as UserRow | undefined;
      } else if (parsed.method === 'telegram') {
        user = db
          .prepare(
            `SELECT id, user_code, username, contact_type, contact_value, password_hash,
                    access_code, access_code_used, status, account_stage, failed_attempts,
                    login_failed_attempts, activated_at, last_login, created_at
             FROM users WHERE contact_type = 'telegram' AND LOWER(contact_value) = LOWER(?)`
          )
          .get(parsed.value) as UserRow | undefined;
      } else if (parsed.method === 'email') {
        user = db
          .prepare(
            `SELECT id, user_code, username, contact_type, contact_value, password_hash,
                    access_code, access_code_used, status, account_stage, failed_attempts,
                    login_failed_attempts, activated_at, last_login, created_at
             FROM users WHERE contact_type = 'email' AND LOWER(contact_value) = LOWER(?)`
          )
          .get(parsed.value) as UserRow | undefined;
      } else if (parsed.method === 'legacy_code') {
        user = db
          .prepare(
            `SELECT id, user_code, username, contact_type, contact_value, password_hash,
                    access_code, access_code_used, status, account_stage, failed_attempts,
                    login_failed_attempts, activated_at, last_login, created_at
             FROM users WHERE UPPER(access_code) = UPPER(?)`
          )
          .get(parsed.value) as UserRow | undefined;
      }
    }

    // Unknown identifier: do not create account, do not reveal existence, show general error + Contact Support
    if (!user) {
      res.status(401).json({
        ok: false,
        unknownIdentifier: true,
        showSupport: true,
        supportLink,
        error: 'Incorrect login credentials. Please check your details or contact support.',
      });
      return;
    }

    if (user.account_stage === 'rejected') {
      res.status(403).json({
        ok: false,
        blocked: true,
        showSupport: true,
        supportLink,
        error: 'Your account registration was rejected. Please contact support.',
      });
      return;
    }

    if (user.status === 'blocked') {
      res.status(403).json({
        ok: false,
        blocked: true,
        stage: 5,
        showSupport: true,
        supportLink,
        error: getLoginFailureMessage(5),
      });
      return;
    }

    // Case-sensitive password verification via bcrypt
    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      const nextAttempts = (user.login_failed_attempts || 0) + 1;
      const clientIp = getClientIp(req);
      const willBlock = nextAttempts >= 5;
      const recordedStatus = willBlock ? 'blocked' : user.status;

      const tx = db.transaction(() => {
        if (willBlock) {
          db.prepare(
            `UPDATE users
             SET login_failed_attempts = ?,
                 previous_status = CASE WHEN status != 'blocked' THEN status ELSE previous_status END,
                 status = 'blocked'
             WHERE id = ?`
          ).run(nextAttempts, user!.id);

          db.prepare(
            `INSERT INTO notifications (type, message, is_read)
             VALUES ('blocked_user', ?, 0)`
          ).run(
            `User ID ${user!.user_code} (${user!.contact_value}) was blocked after 5 failed login attempts (IP: ${clientIp}).`
          );
        } else {
          db.prepare('UPDATE users SET login_failed_attempts = ? WHERE id = ?').run(
            nextAttempts,
            user!.id
          );
        }

        db.prepare(
          `INSERT INTO login_attempts
           (user_id, user_code, username, login_method, failed_attempts_count, account_status, ip_address)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).run(
          user!.id,
          user!.user_code,
          user!.username,
          loginMethod,
          nextAttempts,
          recordedStatus,
          clientIp
        );
      });
      tx();

      if (willBlock) {
        revokeAllSubjectSessions('user', user.id);
        clearSessionCookie(res, req, USER_COOKIE_NAME);
        logSecurityEvent(db, {
          severity: 'warning',
          eventType: 'USER_ACCOUNT_LOCKED_FAILED_LOGINS',
          actorType: 'user',
          actorIdentifier: user.user_code,
          ipAddress: clientIp,
          path: req.originalUrl,
          details: 'User account blocked automatically after 5 failed password attempts.',
        });
      }

      res.status(willBlock ? 403 : 401).json({
        ok: false,
        blocked: willBlock,
        loginStage: Math.min(5, nextAttempts),
        attemptsRemaining: Math.max(0, 5 - nextAttempts),
        showSupport: willBlock,
        supportLink: willBlock ? supportLink : '',
        error: getLoginFailureMessage(nextAttempts),
      });
      return;
    }

    // Successful login: reset failed login counter & issue exact 3-hour session
    const now = new Date().toISOString();
    db.prepare(
      'UPDATE users SET login_failed_attempts = 0, last_login = ? WHERE id = ?'
    ).run(now, user.id);

    const { token, expiresAt } = createSession(
      'user',
      user.id,
      USER_SESSION_TTL_MS,
      getClientIp(req)
    );
    setSessionCookie(res, req, USER_COOKIE_NAME, token, USER_SESSION_TTL_MS);

    res.json({
      user: {
        id: user.id,
        user_code: user.user_code,
        username: user.username,
        contact_type: user.contact_type,
        contact_value: user.contact_value,
        access_code: user.access_code,
        access_code_used: user.access_code_used,
        status: user.status,
        account_stage: user.account_stage,
        failed_attempts: user.failed_attempts,
        login_failed_attempts: 0,
        activated_at: user.activated_at,
        last_login: now,
        created_at: user.created_at,
        session_expires_at: expiresAt,
      },
    });
  } catch {
    res.status(500).json({ error: 'Unable to sign in right now.' });
  }
});

// ================= ONE-TIME 5-CHAR ACCESS CODE ACTIVATION =================

router.post('/activate', requireAuthenticatedUser, authLimiter, (req, res) => {
  try {
    const rawCode =
      typeof req.body?.accessCode === 'string'
        ? req.body.accessCode.trim().toUpperCase()
        : '';

    if (!rawCode) {
      res.status(400).json({ error: 'Activation access code is required.' });
      return;
    }

    const db = getDb();
    const user = db
      .prepare(
        `SELECT id, user_code, username, contact_type, contact_value, access_code,
                access_code_used, status, account_stage, failed_attempts,
                login_failed_attempts, activated_at, last_login, created_at
         FROM users WHERE id = ?`
      )
      .get(req.user!.id) as
      | {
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
        }
      | undefined;

    if (!user) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    if (user.account_stage === 'active' && user.status === 'active') {
      res.json({
        ok: true,
        alreadyActive: true,
        user: { ...user, session_expires_at: req.user?.session_expires_at },
      });
      return;
    }

    if (!user.access_code) {
      res.status(403).json({
        error:
          'No activation code has been assigned to your User ID yet. Please complete payment or wait for the administrator.',
      });
      return;
    }

    if (user.access_code_used === 1) {
      res.status(403).json({
        error: 'This activation code has already been used.',
      });
      return;
    }

    // Strict ownership check: code MUST match this exact logged-in user's assigned code
    if (user.access_code.toUpperCase() !== rawCode) {
      res.status(403).json({
        error: 'Invalid activation code for your User ID.',
      });
      return;
    }

    const activatedAt = new Date().toISOString();
    db.prepare(
      `UPDATE users
       SET status = 'active',
           account_stage = 'active',
           access_code_used = 1,
           activated_at = ?
       WHERE id = ? AND user_code = ?`
    ).run(activatedAt, user.id, user.user_code);

    res.json({
      ok: true,
      user: {
        ...user,
        status: 'active',
        account_stage: 'active',
        access_code_used: 1,
        activated_at: activatedAt,
        session_expires_at: req.user?.session_expires_at,
      },
    });
  } catch {
    res.status(500).json({ error: 'Unable to activate account.' });
  }
});

router.post('/logout', (req, res) => {
  const rawToken = req.cookies?.[USER_COOKIE_NAME] as string | undefined;
  revokeSessionToken(rawToken);
  clearSessionCookie(res, req, USER_COOKIE_NAME);
  res.json({ ok: true });
});

router.post('/change-password', requireAuthenticatedUser, authLimiter, async (req, res) => {
  try {
    const currentPassword =
      typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const newPassword =
      typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

    if (!currentPassword || !newPassword) {
      res.status(400).json({ error: 'Current password and new password are required.' });
      return;
    }
    if (newPassword.length < 6 || newPassword.length > 128) {
      res.status(400).json({ error: 'New password must be between 6 and 128 characters.' });
      return;
    }

    const db = getDb();
    const row = db
      .prepare('SELECT password_hash FROM users WHERE id = ?')
      .get(req.user!.id) as { password_hash: string } | undefined;

    if (!row) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    const valid = await bcrypt.compare(currentPassword, row.password_hash);
    if (!valid) {
      res.status(400).json({ error: 'Current password is incorrect.' });
      return;
    }

    const newHash = await bcrypt.hash(newPassword, 12);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(
      newHash,
      req.user!.id
    );

    revokeAllSubjectSessions('user', req.user!.id);
    const clientIp = getClientIp(req);
    const { token, expiresAt } = createSession('user', req.user!.id, USER_SESSION_TTL_MS, clientIp);
    setSessionCookie(res, req, USER_COOKIE_NAME, token, USER_SESSION_TTL_MS);

    logSecurityEvent(db, {
      severity: 'info',
      eventType: 'USER_PASSWORD_CHANGED',
      actorType: 'user',
      actorIdentifier: req.user!.user_code,
      ipAddress: clientIp,
      path: req.originalUrl,
      details: 'VIP user changed password; all prior sessions revoked and current session rotated.',
    });

    res.json({ ok: true, session_expires_at: expiresAt });
  } catch {
    res.status(500).json({ error: 'Failed to update password.' });
  }
});

// ================= PRESERVED EXISTING ACCESS REQUEST & RECOVERY ROUTES =================

router.post('/request-access', registerLimiter, async (req, res) => {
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
    if (username.length < 2 || username.length > 50) {
      res.status(400).json({ error: 'Username must be between 2 and 50 characters.' });
      return;
    }

    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
      return;
    }

    const db = getDb();

    const existingUser = db
      .prepare('SELECT id FROM users WHERE LOWER(contact_value) = LOWER(?)')
      .get(normalized.value);
    if (existingUser) {
      res.status(409).json({
        duplicate: true,
        error: 'An account with this Telegram username or WhatsApp number already exists.',
      });
      return;
    }

    const existingReq = db
      .prepare('SELECT id FROM access_requests WHERE LOWER(contact_value) = LOWER(?)')
      .get(normalized.value);
    if (existingReq) {
      res.status(409).json({
        duplicate: true,
        error:
          'An access request with this Telegram username or WhatsApp number already exists.',
      });
      return;
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const invoicePayload = `etebox_access_${generateRandomToken(12)}`;
    const statusToken = generateRandomToken(24);
    const statusTokenHash = hashToken(statusToken);

    const invoiceRes = await createTelegramStarsInvoiceLink({
      payload: invoicePayload,
      username,
    });

    const tx = db.transaction(() => {
      const insertReq = db
        .prepare(
          `INSERT INTO access_requests
           (username, contact_type, contact_value, password_hash, payment_status, request_status, status_token_hash, invoice_payload)
           VALUES (?, ?, ?, ?, 'pending', 'pending', ?, ?)`
        )
        .run(
          username,
          normalized.type,
          normalized.value,
          passwordHash,
          statusTokenHash,
          invoicePayload
        );

      const requestId = Number(insertReq.lastInsertRowid);

      db.prepare(
        `INSERT INTO payment_transactions
         (access_request_id, invoice_payload, amount_stars, currency, status)
         VALUES (?, ?, ?, ?, 'created')`
      ).run(requestId, invoicePayload, ACCESS_FEE_STARS, STARS_CURRENCY);

      return requestId;
    });

    const requestId = tx();

    if (invoiceRes.ok) {
      res.status(201).json({
        ok: true,
        requestId,
        statusToken,
        invoiceUrl: invoiceRes.invoiceUrl,
        amountStars: ACCESS_FEE_STARS,
        currency: STARS_CURRENCY,
        paymentStatus: 'pending',
        requestStatus: 'pending',
        telegramConfigured: true,
      });
      return;
    }

    res.status(201).json({
      ok: true,
      requestId,
      statusToken,
      invoiceUrl: null,
      amountStars: ACCESS_FEE_STARS,
      currency: STARS_CURRENCY,
      paymentStatus: 'pending',
      requestStatus: 'pending',
      telegramConfigured: invoiceRes.configured,
      paymentNotice: invoiceRes.error,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : '';
    if (message.includes('UNIQUE')) {
      res.status(409).json({
        duplicate: true,
        error: 'An account or request with this contact already exists.',
      });
      return;
    }
    res.status(500).json({ error: 'Unable to submit access request.' });
  }
});

router.get('/request-access/:id/status', (req, res) => {
  const id = Number(req.params.id);
  const token = typeof req.query.token === 'string' ? req.query.token : '';
  if (!Number.isInteger(id) || id <= 0 || !token) {
    res.status(400).json({ error: 'Invalid status request.' });
    return;
  }

  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, payment_status, request_status, status_token_hash
       FROM access_requests WHERE id = ?`
    )
    .get(id) as
    | {
        id: number;
        payment_status: string;
        request_status: string;
        status_token_hash: string | null;
      }
    | undefined;

  if (!row || !row.status_token_hash || row.status_token_hash !== hashToken(token)) {
    res.status(404).json({ error: 'Access request not found.' });
    return;
  }

  res.json({
    requestId: row.id,
    paymentStatus: row.payment_status,
    requestStatus: row.request_status,
  });
});

router.post('/forgot-password', registerLimiter, (req, res) => {
  try {
    const contactType =
      typeof req.body?.contactType === 'string' ? req.body.contactType.trim() : '';
    const rawContact =
      typeof req.body?.contactValue === 'string' ? req.body.contactValue : '';

    const normalized = normalizeContact(contactType, rawContact);
    if (!normalized.ok) {
      res.status(400).json({ error: normalized.error });
      return;
    }

    const db = getDb();
    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO password_recovery_requests (contact_type, contact_value, request_status)
         VALUES (?, ?, 'pending')`
      ).run(normalized.type, normalized.value);

      db.prepare(
        `INSERT INTO notifications (type, message, is_read)
         VALUES ('password_recovery', ?, 0)`
      ).run(
        `Password recovery request submitted for ${normalized.type.toUpperCase()}: ${normalized.value}`
      );
    });
    tx();

    res.status(201).json({
      ok: true,
      message:
        'Your password recovery request has been sent to the administrator. They will contact you once reset.',
    });
  } catch {
    res.status(500).json({ error: 'Unable to submit password recovery request.' });
  }
});

export default router;
