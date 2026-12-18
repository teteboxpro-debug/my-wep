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

// ================= VIP STORE ACCESS-CODE LOGIN (REUSABLE ACCOUNT BINDING) =================

router.post('/vip-access', authLimiter, (req, res) => {
  try {
    const rawCode =
      typeof req.body?.accessCode === 'string'
        ? req.body.accessCode.trim()
        : typeof req.body?.code === 'string'
        ? req.body.code.trim()
        : '';

    if (!rawCode || rawCode.length < 3 || rawCode.length > 64 || /[\r\n\t\x00-\x1f]/.test(rawCode)) {
      res.status(400).json({ error: 'Please enter a valid VIP Access Code.' });
      return;
    }

    const db = getDb();
    const settings = getSettingsMap(db);
    const supportLink = settings.support_link || settings.telegram_link || '';
    const clientIp = getClientIp(req);
    const now = new Date().toISOString();

    interface VipUserRow {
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

    const selectUserById = db.prepare(
      `SELECT id, user_code, username, contact_type, contact_value, password_hash,
              access_code, access_code_used, status, account_stage, failed_attempts,
              login_failed_attempts, activated_at, last_login, created_at
       FROM users WHERE id = ?`
    );

    const existingUser = db
      .prepare(
        `SELECT id, user_code, username, contact_type, contact_value, password_hash,
                access_code, access_code_used, status, account_stage, failed_attempts,
                login_failed_attempts, activated_at, last_login, created_at
         FROM users WHERE UPPER(access_code) = UPPER(?)`
      )
      .get(rawCode) as VipUserRow | undefined;

    if (existingUser) {
      if (existingUser.status === 'blocked' || existingUser.account_stage === 'rejected') {
        res.status(403).json({
          ok: false,
          blocked: true,
          showSupport: true,
          supportLink,
          error: 'This VIP account has been blocked. Please contact support.',
        });
        return;
      }

      const balance = db.transaction(() => {
        db.prepare(
          `UPDATE users
           SET status = 'active',
               account_stage = 'active',
               access_code_used = 1,
               activated_at = COALESCE(activated_at, ?),
               last_login = ?,
               login_failed_attempts = 0
           WHERE id = ?`
        ).run(now, now, existingUser.id);

        db.prepare(
          `INSERT OR IGNORE INTO user_balances (user_id, balance) VALUES (?, 0)`
        ).run(existingUser.id);

        const balRow = db
          .prepare('SELECT COALESCE(balance, 0) AS balance FROM user_balances WHERE user_id = ?')
          .get(existingUser.id) as { balance: number } | undefined;
        return Number(balRow?.balance || 0);
      })();

      const { token, expiresAt } = createSession(
        'user',
        existingUser.id,
        USER_SESSION_TTL_MS,
        clientIp
      );
      setSessionCookie(res, req, USER_COOKIE_NAME, token, USER_SESSION_TTL_MS);

      res.json({
        ok: true,
        firstTime: existingUser.access_code_used === 0,
        balance,
        user: {
          id: existingUser.id,
          user_code: existingUser.user_code,
          username: existingUser.username,
          contact_type: existingUser.contact_type,
          contact_value: existingUser.contact_value,
          access_code: existingUser.access_code,
          access_code_used: 1,
          status: 'active',
          account_stage: 'active',
          failed_attempts: existingUser.failed_attempts,
          login_failed_attempts: 0,
          activated_at: existingUser.activated_at || now,
          last_login: now,
          created_at: existingUser.created_at,
          has_password: Boolean(existingUser.password_hash),
          session_expires_at: expiresAt,
        },
      });
      return;
    }

    interface PackageCodeVipRow {
      id: number;
      section: string;
      package_ref_key: string;
      batch_id: number | null;
      code: string;
      code_norm: string;
      status: string;
      payment_method: string;
      payment_reference: string;
      assigned_customer_id: number | null;
      assigned_customer_code: string;
      telegram_user_id: string;
      credit_balance_value: number;
      generation_source: string;
    }

    const pkgRow = db
      .prepare(
        `SELECT id, section, package_ref_key, batch_id, code, code_norm, status,
                payment_method, payment_reference, assigned_customer_id,
                assigned_customer_code, telegram_user_id, credit_balance_value, generation_source
         FROM package_codes
         WHERE section = 'VIP_ACCESS'
           AND (code_norm = UPPER(?) OR UPPER(code) = UPPER(?))`
      )
      .get(rawCode, rawCode) as PackageCodeVipRow | undefined;

    const isRedeemablePkg =
      pkgRow &&
      (pkgRow.status === 'DELIVERED' ||
        pkgRow.status === 'SOLD' ||
        pkgRow.status === 'REDEEMED' ||
        (pkgRow.status === 'AVAILABLE' && pkgRow.generation_source === 'MANUAL'));

    if (!pkgRow || !isRedeemablePkg) {
      logSecurityEvent(db, {
        severity: 'info',
        eventType: 'VIP_ACCESS_CODE_REJECTED',
        actorType: 'anonymous',
        actorIdentifier: rawCode.slice(0, 12),
        ipAddress: clientIp,
        path: req.originalUrl,
        details: 'Invalid, unissued, or disabled VIP access code attempt.',
      });
      res.status(401).json({
        ok: false,
        error: 'Invalid or inactive VIP Access Code. Please check your code or request a VIP Access Code.',
      });
      return;
    }

    const txResult = db.transaction(() => {
      // If already linked to a customer record, always return that exact permanent user + balance
      if (pkgRow.assigned_customer_id && pkgRow.assigned_customer_id > 0) {
        const linkedUser = selectUserById.get(pkgRow.assigned_customer_id) as VipUserRow | undefined;
        if (linkedUser) {
          if (linkedUser.status === 'blocked' || linkedUser.account_stage === 'rejected') {
            return { blocked: true as const };
          }
          db.prepare(
            `UPDATE users
             SET access_code = COALESCE(access_code, ?),
                 access_code_used = 1,
                 status = 'active',
                 account_stage = 'active',
                 activated_at = COALESCE(activated_at, ?),
                 last_login = ?,
                 login_failed_attempts = 0
             WHERE id = ?`
          ).run(pkgRow.code, now, now, linkedUser.id);
          db.prepare(
            `INSERT OR IGNORE INTO user_balances (user_id, balance) VALUES (?, 0)`
          ).run(linkedUser.id);
          const balRow = db
            .prepare('SELECT COALESCE(balance, 0) AS balance FROM user_balances WHERE user_id = ?')
            .get(linkedUser.id) as { balance: number } | undefined;
          return {
            blocked: false as const,
            firstTime: false,
            user: {
              ...linkedUser,
              access_code: linkedUser.access_code || pkgRow.code,
              access_code_used: 1,
              status: 'active' as const,
              account_stage: 'active' as const,
              activated_at: linkedUser.activated_at || now,
              last_login: now,
            },
            balance: Number(balRow?.balance || 0),
          };
        }
      }

      if (pkgRow.status === 'REDEEMED' && !pkgRow.assigned_customer_id) {
        return { invalidRedeemed: true as const };
      }

      let userCode = generateSevenDigitUserId();
      while (db.prepare('SELECT id FROM users WHERE user_code = ?').get(userCode)) {
        userCode = generateSevenDigitUserId();
      }

      const username = `VIP-${userCode}`;
      const contactValue = `vip:${userCode}`;
      const initialBalance = Math.max(0, Number(pkgRow.credit_balance_value) || 0);

      const inserted = db
        .prepare(
          `INSERT INTO users
           (user_code, username, contact_type, contact_value, password_hash, access_code,
            access_code_used, status, account_stage, failed_attempts, login_failed_attempts,
            activated_at, last_login)
           VALUES (?, ?, 'telegram', ?, '', ?, 1, 'active', 'active', 0, 0, ?, ?)`
        )
        .run(userCode, username, contactValue, pkgRow.code, now, now);

      const newUserId = Number(inserted.lastInsertRowid);

      db.prepare(
        `INSERT OR IGNORE INTO user_balances (user_id, balance) VALUES (?, ?)`
      ).run(newUserId, initialBalance);

      db.prepare(
        `UPDATE package_codes
         SET status = 'REDEEMED',
             assigned_customer_id = ?,
             assigned_customer_code = ?,
             redeemed_at = COALESCE(redeemed_at, ?),
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`
      ).run(newUserId, userCode, now, pkgRow.id);

      db.prepare(
        `INSERT INTO package_code_delivery_history
         (code_id, section, package_ref_key, batch_id, action, customer_id, customer_code,
          telegram_user_id, payment_method, payment_reference, admin_username, details)
         VALUES (?, 'VIP_ACCESS', ?, ?, 'REDEEMED_VIP_LOGIN', ?, ?, ?, ?, ?, '', ?)`
      ).run(
        pkgRow.id,
        pkgRow.package_ref_key,
        pkgRow.batch_id ?? null,
        newUserId,
        userCode,
        pkgRow.telegram_user_id || '',
        pkgRow.payment_method || '',
        pkgRow.payment_reference || '',
        `VIP Access Code redeemed on store login; linked permanent User ID ${userCode}.`
      );

      const createdUser = selectUserById.get(newUserId) as VipUserRow;
      return {
        blocked: false as const,
        firstTime: true,
        user: createdUser,
        balance: initialBalance,
      };
    })();

    if ('blocked' in txResult && txResult.blocked) {
      res.status(403).json({
        ok: false,
        blocked: true,
        showSupport: true,
        supportLink,
        error: 'This VIP account has been blocked. Please contact support.',
      });
      return;
    }

    if ('invalidRedeemed' in txResult && txResult.invalidRedeemed) {
      res.status(401).json({
        ok: false,
        error: 'This VIP Access Code is no longer valid.',
      });
      return;
    }

    const activeUser = txResult.user;
    const { token, expiresAt } = createSession(
      'user',
      activeUser.id,
      USER_SESSION_TTL_MS,
      clientIp
    );
    setSessionCookie(res, req, USER_COOKIE_NAME, token, USER_SESSION_TTL_MS);

    res.json({
      ok: true,
      firstTime: txResult.firstTime,
      balance: txResult.balance,
      user: {
        id: activeUser.id,
        user_code: activeUser.user_code,
        username: activeUser.username,
        contact_type: activeUser.contact_type,
        contact_value: activeUser.contact_value,
        access_code: activeUser.access_code,
        access_code_used: activeUser.access_code_used,
        status: activeUser.status,
        account_stage: activeUser.account_stage,
        failed_attempts: activeUser.failed_attempts,
        login_failed_attempts: 0,
        activated_at: activeUser.activated_at,
        last_login: activeUser.last_login,
        created_at: activeUser.created_at,
        has_password: Boolean(activeUser.password_hash),
        session_expires_at: expiresAt,
      },
    });
  } catch {
    res.status(500).json({ error: 'Unable to sign in with VIP access code right now.' });
  }
});

// ================= DISABLED SELF-REGISTRATION ENDPOINT =================

router.post('/register', registerLimiter, (_req, res) => {
  res.status(410).json({
    ok: false,
    disabled: true,
    error: 'Account registration has been disabled. Please enter your VIP Access Code to continue.',
  });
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
        has_password: Boolean(user.password_hash),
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

// ================= DISABLED LEGACY ACCESS REQUEST & RECOVERY ROUTES =================

router.post('/request-access', registerLimiter, (_req, res) => {
  res.status(410).json({
    ok: false,
    disabled: true,
    error: 'Legacy registration access requests have been replaced by VIP Access Code login.',
  });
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

router.post('/forgot-password', registerLimiter, (_req, res) => {
  res.status(410).json({
    ok: false,
    disabled: true,
    error: 'Password recovery requests have been disabled. Please contact support via Messages.',
  });
});

export default router;
