import express from 'express';
import {
  adminAdjustUserBalance,
  adminCancelTopupOrder,
  adminConfirmOrderPayment,
  adminIssueRechargeCode,
  adminSetOrderPaymentLink,
  BalanceDomainError,
  createCustomerTopupOrder,
  createTopupPackage,
  deleteUnusedTopupPackage,
  getPackageUsageOrders,
  getUserBalance,
  listActiveTopupPackages,
  listAllTopupOrdersForAdmin,
  listAllTopupPackagesWithStats,
  listAllTransactionsForAdmin,
  listCustomerPurchases,
  listCustomerTopupOrders,
  listCustomerTransactions,
  purchaseProductWithBalance,
  redeemCustomerRechargeCode,
  toggleTopupPackage,
  updateTopupPackage,
} from '../balanceDb.ts';
import { getDb } from '../db.ts';
import { requireAdmin, requireUser } from '../middleware.ts';
import { createRateLimiter, getClientIp } from '../security.ts';
import {
  logAdminAudit,
  logSecurityEvent,
  trackFailedAttemptSignal,
  verifyAdminReauthOrRespond,
} from '../securityDb.ts';
import {
  createCryptoPaymentOrder,
  CryptoPaymentError,
  getCustomerCryptoAvailability,
  getCustomerCryptoOrder,
  listCustomerCryptoOrders,
  verifyCryptoOrderPayment,
  type CryptoPaymentMethod,
} from '../cryptoPaymentsDb.ts';
import { getBotPurchaseSettingsPublic } from '../botPurchaseDb.ts';
import { getPackageCodeSettings, replenishPackageCodesIfNeeded } from '../packageCodesDb.ts';

function buildPublicBotStatus(db = getDb()) {
  const botCfg = getBotPurchaseSettingsPublic(db);
  const rawUsername = String(botCfg.bot_username || '').trim().replace(/^@+/, '');
  const validUsername = /^[A-Za-z0-9_]{3,64}$/.test(rawUsername) ? rawUsername : '';
  return {
    enabled: Boolean(botCfg.bot_enabled),
    username: validUsername,
    botUrl: validUsername ? `https://t.me/${validUsername}` : '',
  };
}

function computeStarsUsdEquivalent(
  starsAmount: number,
  starsUnitAmount: number,
  usdPerStarsUnit: number
): number {
  if (!Number.isFinite(starsAmount) || starsAmount <= 0) return 0;
  if (!Number.isFinite(starsUnitAmount) || starsUnitAmount <= 0) return 0;
  if (!Number.isFinite(usdPerStarsUnit) || usdPerStarsUnit <= 0) return 0;
  return Math.round(((starsAmount / starsUnitAmount) * usdPerStarsUnit + Number.EPSILON) * 100) / 100;
}

function parsePositiveId(raw: string): number | null {
  const num = Number(raw);
  if (!Number.isInteger(num) || num <= 0) return null;
  return num;
}

function handleDomainError(res: express.Response, err: unknown, fallbackMessage: string): void {
  if (err instanceof BalanceDomainError) {
    res.status(err.statusCode).json({
      ok: false,
      code: err.code,
      error: err.message,
      ...(err.meta || {}),
    });
    return;
  }
  res.status(500).json({ ok: false, error: fallbackMessage });
}

const redeemLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  keyPrefix: 'balance-redeem',
});

const purchaseLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 20,
  keyPrefix: 'balance-purchase',
});

const topupRequestLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 25,
  keyPrefix: 'balance-topup-req',
});

const cryptoOrderLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  keyPrefix: 'balance-crypto-order',
});

const cryptoVerifyLimiter = createRateLimiter({
  windowMs: 5 * 60 * 1000,
  max: 35,
  keyPrefix: 'balance-crypto-verify',
});

function handleCryptoError(res: express.Response, err: unknown, fallbackMessage: string): void {
  if (err instanceof CryptoPaymentError) {
    res.status(err.statusCode).json({
      ok: false,
      code: err.code,
      error: err.message,
      ...(err.meta || {}),
    });
    return;
  }
  res.status(500).json({ ok: false, error: fallbackMessage });
}

// ============================================================
// CUSTOMER BALANCE & PURCHASE ROUTER (/api/balance)
// ============================================================
export const balanceUserRouter = express.Router();
balanceUserRouter.use(requireUser);

// Full customer wallet overview (current balance, active packages, own orders, purchases, transactions)
balanceUserRouter.get('/summary', (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const db = getDb();
    const userId = req.user!.id;
    const balance = getUserBalance(userId);
    const pkgSettings = getPackageCodeSettings(db);
    const packages = listActiveTopupPackages().map((pkg) => ({
      ...pkg,
      usd_equivalent: computeStarsUsdEquivalent(
        pkg.stars_amount,
        pkgSettings.stars_unit_amount,
        pkgSettings.usd_per_stars_unit
      ),
    }));
    const orders = listCustomerTopupOrders(userId);
    const purchases = listCustomerPurchases(userId);
    const transactions = listCustomerTransactions(userId);
    const telegramPurchaseBot = buildPublicBotStatus(db);

    res.json({
      ok: true,
      balance,
      packages,
      orders,
      purchases,
      transactions,
      conversionRule: {
        stars_unit_amount: pkgSettings.stars_unit_amount,
        usd_per_stars_unit: pkgSettings.usd_per_stars_unit,
        usdt_rounding_mode: pkgSettings.usdt_rounding_mode,
      },
      telegramPurchaseBot,
    });
  } catch (err) {
    handleDomainError(res, err, 'Failed to load balance summary.');
  }
});

// Active top-up packages
balanceUserRouter.get('/packages', (_req, res) => {
  try {
    const db = getDb();
    const pkgSettings = getPackageCodeSettings(db);
    const packages = listActiveTopupPackages().map((pkg) => ({
      ...pkg,
      usd_equivalent: computeStarsUsdEquivalent(
        pkg.stars_amount,
        pkgSettings.stars_unit_amount,
        pkgSettings.usd_per_stars_unit
      ),
    }));
    res.json({
      ok: true,
      packages,
      conversionRule: {
        stars_unit_amount: pkgSettings.stars_unit_amount,
        usd_per_stars_unit: pkgSettings.usd_per_stars_unit,
        usdt_rounding_mode: pkgSettings.usdt_rounding_mode,
      },
    });
  } catch (err) {
    handleDomainError(res, err, 'Failed to load top-up packages.');
  }
});

// Live Telegram Purchase Bot status for Balance Top-Up button routing
balanceUserRouter.get('/bot-status', (_req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const telegramPurchaseBot = buildPublicBotStatus(getDb());
    res.json({ ok: true, telegramPurchaseBot });
  } catch (err) {
    handleDomainError(res, err, 'Failed to load Telegram purchase bot status.');
  }
});

// Submit a new customer top-up request (PENDING — suppressed when Telegram Purchase Bot is enabled)
balanceUserRouter.post('/topup-requests', topupRequestLimiter, (req, res) => {
  try {
    const botStatus = buildPublicBotStatus(getDb());
    if (botStatus.enabled) {
      res.status(409).json({
        ok: false,
        code: 'BOT_PURCHASE_ACTIVE',
        telegramPurchaseBot: botStatus,
        error:
          'Telegram Stars balance top-ups are handled via our Telegram Purchase Bot. Please open the bot to purchase your recharge code, then redeem it here.',
      });
      return;
    }

    const packageId = Number(req.body?.packageId);
    if (!Number.isInteger(packageId) || packageId <= 0) {
      res.status(400).json({ ok: false, error: 'Please select a valid top-up package.' });
      return;
    }

    const order = createCustomerTopupOrder({
      userId: req.user!.id,
      userCode: req.user!.user_code,
      username: req.user!.username,
      packageId,
    });

    res.status(201).json({ ok: true, order });
  } catch (err) {
    handleDomainError(res, err, 'Failed to create top-up request.');
  }
});

// Customer's own top-up requests & payment/code notifications
balanceUserRouter.get('/topup-requests', (req, res) => {
  try {
    const orders = listCustomerTopupOrders(req.user!.id);
    res.json({ ok: true, orders });
  } catch (err) {
    handleDomainError(res, err, 'Failed to load top-up requests.');
  }
});

// Redeem a TYPE 2 TOP-UP RECHARGE CODE atomically on server
balanceUserRouter.post('/redeem', redeemLimiter, (req, res) => {
  try {
    const rawCode = typeof req.body?.code === 'string' ? req.body.code : '';
    const result = redeemCustomerRechargeCode({
      userId: req.user!.id,
      userCode: req.user!.user_code,
      username: req.user!.username,
      rawCode,
    });

    res.json({
      ok: true,
      message: 'YOUR BALANCE HAS BEEN SUCCESSFULLY CREDITED!',
      ...result,
    });
  } catch (err) {
    const clientIp = getClientIp(req);
    const signal = trackFailedAttemptSignal(
      `redeem_fail:${req.user!.id}:${clientIp}`,
      10 * 60_000,
      4
    );
    logSecurityEvent(getDb(), {
      severity: signal.thresholdReached ? 'high' : 'warning',
      eventType: signal.thresholdReached
        ? 'REPEATED_RECHARGE_CODE_FAILURE'
        : 'RECHARGE_CODE_REDEMPTION_FAILED',
      actorType: 'user',
      actorIdentifier: req.user!.user_code,
      ipAddress: clientIp,
      path: req.originalUrl,
      details: signal.thresholdReached
        ? `Repeated failed recharge code redemption attempts (${signal.count} in 10m) by User ID ${req.user!.user_code}.`
        : `Failed recharge code attempt by User ID ${req.user!.user_code}.`,
    });
    handleDomainError(res, err, 'Failed to redeem recharge code.');
  }
});

// Purchase a product using website balance (atomic deduction + TYPE 1 PRODUCT CODE generation)
balanceUserRouter.post('/purchase', purchaseLimiter, (req, res) => {
  try {
    const fileId = Number(req.body?.fileId);
    if (!Number.isInteger(fileId) || fileId <= 0) {
      res.status(400).json({ ok: false, error: 'Invalid product selected.' });
      return;
    }

    const clientRequestId =
      typeof req.body?.clientRequestId === 'string' ? req.body.clientRequestId : undefined;

    const result = purchaseProductWithBalance({
      userId: req.user!.id,
      userCode: req.user!.user_code,
      username: req.user!.username,
      fileId,
      clientRequestId,
    });

    res.status(result.duplicatePrevented ? 200 : 201).json({
      ok: true,
      ...result,
    });
  } catch (err) {
    handleDomainError(res, err, 'Failed to complete balance purchase.');
  }
});

// Customer purchase history (includes product codes & download links)
balanceUserRouter.get('/purchases', (req, res) => {
  try {
    const purchases = listCustomerPurchases(req.user!.id);
    res.json({ ok: true, purchases });
  } catch (err) {
    handleDomainError(res, err, 'Failed to load purchase history.');
  }
});

// Customer transaction history
balanceUserRouter.get('/transactions', (req, res) => {
  try {
    const transactions = listCustomerTransactions(req.user!.id);
    res.json({ ok: true, transactions });
  } catch (err) {
    handleDomainError(res, err, 'Failed to load transaction history.');
  }
});

// --- Customer Cryptocurrency Top-Up & Verification (/api/balance/crypto/*) ---
balanceUserRouter.get('/crypto/options', (_req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const availability = getCustomerCryptoAvailability();
    res.json({ ok: true, ...availability });
  } catch (err) {
    handleCryptoError(res, err, 'Failed to load cryptocurrency payment options.');
  }
});

balanceUserRouter.get('/crypto/orders', (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const orders = listCustomerCryptoOrders(req.user!.id);
    res.json({ ok: true, orders });
  } catch (err) {
    handleCryptoError(res, err, 'Failed to load cryptocurrency orders.');
  }
});

balanceUserRouter.post('/crypto/orders', cryptoOrderLimiter, async (req, res) => {
  try {
    const packageId = Number(req.body?.packageId);
    const paymentMethod = String(req.body?.paymentMethod || '').trim().toUpperCase() as CryptoPaymentMethod;
    const expectedSenderAddress =
      typeof req.body?.expectedSenderAddress === 'string'
        ? req.body.expectedSenderAddress.trim()
        : undefined;

    if (!Number.isInteger(packageId) || packageId <= 0) {
      res.status(400).json({ ok: false, error: 'Please select a valid package.' });
      return;
    }
    if (paymentMethod !== 'USDT_TRC20' && paymentMethod !== 'GRAM_TON') {
      res.status(400).json({ ok: false, error: 'Unsupported cryptocurrency payment method.' });
      return;
    }

    const order = await createCryptoPaymentOrder({
      userId: req.user!.id,
      userCode: req.user!.user_code,
      username: req.user!.username,
      packageId,
      paymentMethod,
      expectedSenderAddress,
    });

    res.status(201).json({ ok: true, order });
  } catch (err) {
    handleCryptoError(res, err, 'Failed to create cryptocurrency payment order.');
  }
});

balanceUserRouter.get('/crypto/orders/:orderUid', (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const orderUid = String(req.params.orderUid || '').trim().toUpperCase();
    if (!/^CRP-[A-F0-9]{10}$/.test(orderUid)) {
      res.status(400).json({ ok: false, error: 'Invalid crypto order ID.' });
      return;
    }
    const order = getCustomerCryptoOrder(req.user!.id, orderUid);
    res.json({ ok: true, order });
  } catch (err) {
    handleCryptoError(res, err, 'Failed to load crypto payment order.');
  }
});

balanceUserRouter.post('/crypto/orders/:orderUid/verify', cryptoVerifyLimiter, async (req, res) => {
  try {
    const orderUid = String(req.params.orderUid || '').trim().toUpperCase();
    if (!/^CRP-[A-F0-9]{10}$/.test(orderUid)) {
      res.status(400).json({ ok: false, error: 'Invalid crypto order ID.' });
      return;
    }
    const txHash = typeof req.body?.txHash === 'string' ? req.body.txHash.trim() : undefined;
    const result = await verifyCryptoOrderPayment({
      orderUid,
      userId: req.user!.id,
      txHash,
      isAdmin: false,
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    handleCryptoError(res, err, 'Unable to verify cryptocurrency payment.');
  }
});

// ============================================================
// ADMIN BALANCE & TOP-UP MANAGEMENT ROUTER (/api/admin/balance)
// ============================================================
export const balanceAdminRouter = express.Router();
balanceAdminRouter.use(requireAdmin);

// --- Packages CRUD ---
balanceAdminRouter.get('/packages', (_req, res) => {
  try {
    const packages = listAllTopupPackagesWithStats();
    res.json({ ok: true, packages });
  } catch (err) {
    handleDomainError(res, err, 'Failed to load packages.');
  }
});

balanceAdminRouter.get('/packages/:id/history', (req, res) => {
  try {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid package ID.' });
      return;
    }
    const orders = getPackageUsageOrders(id);
    res.json({ ok: true, orders });
  } catch (err) {
    handleDomainError(res, err, 'Failed to load package usage history.');
  }
});

balanceAdminRouter.post('/packages', (req, res) => {
  try {
    const packageCode = String(req.body?.package_code ?? '')
      .trim()
      .toUpperCase();
    const name = String(req.body?.name ?? '').trim();
    const starsAmount = Number(req.body?.stars_amount);
    const creditedBalance = Number(req.body?.credited_balance);
    const sortOrder = Number(req.body?.sort_order ?? 0);
    const isActive = req.body?.is_active === false || req.body?.is_active === 0 ? 0 : 1;

    if (!packageCode || !/^[A-Z0-9_-]{2,32}$/.test(packageCode)) {
      res.status(400).json({
        error: 'Package identification code must be 2-32 letters, numbers, hyphens, or underscores.',
      });
      return;
    }
    if (!name || name.length > 80) {
      res.status(400).json({ error: 'Package name is required (max 80 characters).' });
      return;
    }
    if (!Number.isInteger(starsAmount) || starsAmount <= 0) {
      res.status(400).json({ error: 'Telegram Stars payment amount must be a positive whole number.' });
      return;
    }
    if (!Number.isFinite(creditedBalance) || creditedBalance <= 0) {
      res.status(400).json({ error: 'Credited balance amount must be greater than zero.' });
      return;
    }

    const pkg = createTopupPackage({
      package_code: packageCode,
      name,
      stars_amount: starsAmount,
      credited_balance: creditedBalance,
      is_active: isActive,
      sort_order: Number.isFinite(sortOrder) ? Math.trunc(sortOrder) : 0,
    });

    res.status(201).json({ ok: true, package: pkg });
  } catch (err) {
    handleDomainError(res, err, 'Failed to create package.');
  }
});

balanceAdminRouter.put('/packages/:id', (req, res) => {
  try {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid package ID.' });
      return;
    }

    const packageCode = String(req.body?.package_code ?? '')
      .trim()
      .toUpperCase();
    const name = String(req.body?.name ?? '').trim();
    const starsAmount = Number(req.body?.stars_amount);
    const creditedBalance = Number(req.body?.credited_balance);
    const sortOrder = Number(req.body?.sort_order ?? 0);
    const isActive = req.body?.is_active === false || req.body?.is_active === 0 ? 0 : 1;

    if (!packageCode || !/^[A-Z0-9_-]{2,32}$/.test(packageCode)) {
      res.status(400).json({
        error: 'Package identification code must be 2-32 letters, numbers, hyphens, or underscores.',
      });
      return;
    }
    if (!name || name.length > 80) {
      res.status(400).json({ error: 'Package name is required (max 80 characters).' });
      return;
    }
    if (!Number.isInteger(starsAmount) || starsAmount <= 0) {
      res.status(400).json({ error: 'Telegram Stars payment amount must be a positive whole number.' });
      return;
    }
    if (!Number.isFinite(creditedBalance) || creditedBalance <= 0) {
      res.status(400).json({ error: 'Credited balance amount must be greater than zero.' });
      return;
    }

    const pkg = updateTopupPackage(id, {
      package_code: packageCode,
      name,
      stars_amount: starsAmount,
      credited_balance: creditedBalance,
      is_active: isActive,
      sort_order: Number.isFinite(sortOrder) ? Math.trunc(sortOrder) : 0,
    });

    res.json({ ok: true, package: pkg });
  } catch (err) {
    handleDomainError(res, err, 'Failed to update package.');
  }
});

balanceAdminRouter.patch('/packages/:id/toggle', (req, res) => {
  try {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid package ID.' });
      return;
    }
    const pkg = toggleTopupPackage(id);
    if (pkg.is_active === 1) {
      replenishPackageCodesIfNeeded('STARS', String(id), 'STARS_PACKAGE_ENABLED', getDb());
    }
    res.json({ ok: true, package: pkg });
  } catch (err) {
    handleDomainError(res, err, 'Failed to toggle package status.');
  }
});

balanceAdminRouter.delete('/packages/:id', (req, res) => {
  try {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid package ID.' });
      return;
    }
    deleteUnusedTopupPackage(id);
    res.json({ ok: true });
  } catch (err) {
    handleDomainError(res, err, 'Failed to delete package.');
  }
});

// --- Manual Top-Up Requests & Recharge Code Management ---
balanceAdminRouter.get('/orders', (_req, res) => {
  try {
    const orders = listAllTopupOrdersForAdmin();
    res.json({ ok: true, orders });
  } catch (err) {
    handleDomainError(res, err, 'Failed to load top-up orders.');
  }
});

balanceAdminRouter.put('/orders/:id/payment-link', (req, res) => {
  try {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid order ID.' });
      return;
    }
    const paymentUrl = typeof req.body?.payment_url === 'string' ? req.body.payment_url : '';
    const order = adminSetOrderPaymentLink(id, paymentUrl);
    res.json({ ok: true, order });
  } catch (err) {
    handleDomainError(res, err, 'Failed to save payment link.');
  }
});

balanceAdminRouter.post('/orders/:id/confirm-payment', (req, res) => {
  try {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid order ID.' });
      return;
    }
    const order = adminConfirmOrderPayment(id);
    logAdminAudit(getDb(), {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: 'TOPUP_PAYMENT_CONFIRMED',
      targetType: 'topup_order',
      targetId: id,
      details: `Confirmed top-up order #${id}`,
      req,
    });
    res.json({ ok: true, order });
  } catch (err) {
    handleDomainError(res, err, 'Failed to confirm payment.');
  }
});

balanceAdminRouter.post('/orders/:id/issue-code', (req, res) => {
  try {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid order ID.' });
      return;
    }
    const customCode = typeof req.body?.code === 'string' ? req.body.code : undefined;
    const order = adminIssueRechargeCode(id, customCode);
    res.status(201).json({ ok: true, order });
  } catch (err) {
    handleDomainError(res, err, 'Failed to issue recharge code.');
  }
});

balanceAdminRouter.post('/orders/:id/cancel', (req, res) => {
  try {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid order ID.' });
      return;
    }
    const order = adminCancelTopupOrder(id);
    logAdminAudit(getDb(), {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: 'TOPUP_ORDER_CANCELLED',
      targetType: 'topup_order',
      targetId: id,
      details: `Cancelled top-up order #${id}`,
      req,
    });
    res.json({ ok: true, order });
  } catch (err) {
    handleDomainError(res, err, 'Failed to cancel top-up order.');
  }
});

// --- Balance Transaction History & Audited Admin Adjustments ---
balanceAdminRouter.get('/transactions', (_req, res) => {
  try {
    const transactions = listAllTransactionsForAdmin();
    res.json({ ok: true, transactions });
  } catch (err) {
    handleDomainError(res, err, 'Failed to load balance transaction history.');
  }
});

balanceAdminRouter.post('/adjust', async (req, res) => {
  try {
    if (!(await verifyAdminReauthOrRespond(req, res))) return;

    const userId = Number(req.body?.userId);
    const direction = req.body?.direction === 'deduct' ? 'deduct' : 'add';
    const amount = Number(req.body?.amount);
    const note = typeof req.body?.note === 'string' ? req.body.note : '';

    if (!Number.isInteger(userId) || userId <= 0) {
      res.status(400).json({ error: 'Valid customer ID is required.' });
      return;
    }

    const result = adminAdjustUserBalance({ userId, direction, amount, note });
    const db = getDb();
    logAdminAudit(db, {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: 'CUSTOMER_BALANCE_ADJUSTED',
      targetType: 'user',
      targetId: userId,
      details: `${direction.toUpperCase()} $${amount}${note ? ` (${note.slice(0, 80)})` : ''}`,
      req,
    });
    if (amount >= 500) {
      logSecurityEvent(db, {
        severity: 'high',
        eventType: 'UNUSUAL_BALANCE_OR_POINTS_CHANGE',
        actorType: 'admin',
        actorIdentifier: req.admin?.username || 'admin',
        ipAddress: getClientIp(req),
        path: req.originalUrl,
        details: `Large balance adjustment (${direction.toUpperCase()} $${amount}) on VIP user #${userId}.`,
      });
    }
    res.status(201).json({ ok: true, ...result });
  } catch (err) {
    handleDomainError(res, err, 'Failed to adjust customer balance.');
  }
});
