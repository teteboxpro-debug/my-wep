import { Router } from 'express';
import { deliverOrderCodeToTelegramUser } from '../../bot/packageBot.ts';
import { TelegramApiClient, type TelegramUpdate } from '../../bot/telegramClient.ts';
import {
  BotPurchaseError,
  expireStaleBotReservations,
  getBotOrderDetailAdmin,
  getBotPurchaseSettingsInternal,
  getBotPurchaseSettingsPublic,
  listBotAdminSecurityEvents,
  listBotCatalogPackages,
  listBotPackageOrdersAdmin,
  resetBotPrimaryAdminRegistration,
  resolveBotOrderManualAdmin,
  rotateBotAdminActivationCode,
  updateBotPurchaseConnectionStatus,
  updateBotPurchaseSettings,
  verifyBotCryptoOrderPayment,
} from '../botPurchaseDb.ts';
import { botPurchaseManager } from '../botPurchaseManager.ts';
import { getDb } from '../db.ts';
import { requireAdmin } from '../middleware.ts';
import { createRateLimiter, getClientIp, timingSafeEqualStr } from '../security.ts';
import { logAdminAudit, logSecurityEvent, verifyAdminReauthOrRespond } from '../securityDb.ts';

function handleBotErr(res: import('express').Response, err: unknown, fallback: string) {
  if (err instanceof BotPurchaseError) {
    res.status(err.statusCode).json({ error: err.message, code: err.code, ...(err.meta || {}) });
    return;
  }
  res.status(500).json({ error: fallback });
}

// ============================================================
// PUBLIC TELEGRAM WEBHOOK ROUTER (/api/bot-purchase)
// ============================================================
export const botPurchaseWebhookRouter = Router();

const webhookLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 240,
  keyPrefix: 'bot_purchase_webhook',
});

const recentWebhookUpdateIds = new Set<number>();

botPurchaseWebhookRouter.post('/webhook', webhookLimiter, async (req, res) => {
  const db = getDb();
  const internal = getBotPurchaseSettingsInternal(db);

  if (internal.row.bot_enabled !== 1 || !internal.botToken) {
    res.status(503).json({ ok: false, error: 'Bot package purchase system is disabled.' });
    return;
  }

  const providedSecret =
    typeof req.headers['x-telegram-bot-api-secret-token'] === 'string'
      ? req.headers['x-telegram-bot-api-secret-token'].trim()
      : '';

  if (!internal.webhookSecret || !providedSecret || !timingSafeEqualStr(providedSecret, internal.webhookSecret)) {
    logSecurityEvent(db, {
      severity: 'high',
      eventType: 'BOT_WEBHOOK_UNAUTHORIZED',
      actorType: 'system',
      ipAddress: getClientIp(req),
      path: req.originalUrl,
      details: 'Rejected Telegram webhook request with missing or invalid secret token.',
    });
    res.status(401).json({ ok: false, error: 'Unauthorized webhook request.' });
    return;
  }

  const update = req.body as TelegramUpdate | undefined;
  if (!update || typeof update.update_id !== 'number') {
    res.status(400).json({ ok: false, error: 'Invalid Telegram update payload.' });
    return;
  }

  if (recentWebhookUpdateIds.has(update.update_id)) {
    res.json({ ok: true, deduplicated: true });
    return;
  }
  recentWebhookUpdateIds.add(update.update_id);
  if (recentWebhookUpdateIds.size > 2000) {
    const first = recentWebhookUpdateIds.values().next().value;
    if (first !== undefined) recentWebhookUpdateIds.delete(first);
  }

  try {
    await botPurchaseManager.processWebhookUpdate(update);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to process update.',
    });
  }
});

// ============================================================
// ADMIN BOT PACKAGE PURCHASE ROUTER (/api/admin/bot-purchase)
// ============================================================
export const botPurchaseAdminRouter = Router();
botPurchaseAdminRouter.use(requireAdmin);

botPurchaseAdminRouter.get('/overview', (_req, res) => {
  try {
    const db = getDb();
    expireStaleBotReservations(db);
    const settings = getBotPurchaseSettingsPublic(db);
    const runtime = botPurchaseManager.getRuntimeStatus();

    const starsCount = listBotCatalogPackages('STARS', db).reduce((a, b) => a + b.availableCount, 0);
    const usdtCount = listBotCatalogPackages('USDT', db).reduce((a, b) => a + b.availableCount, 0);
    const vipCount = listBotCatalogPackages('VIP_ACCESS', db).reduce((a, b) => a + b.availableCount, 0);

    const orderStats = db
      .prepare(
        `SELECT
           COUNT(*) as total,
           COALESCE(SUM(CASE WHEN payment_status = 'PENDING' THEN 1 ELSE 0 END), 0) as pending,
           COALESCE(SUM(CASE WHEN delivery_status = 'DELIVERED' THEN 1 ELSE 0 END), 0) as delivered,
           COALESCE(SUM(CASE WHEN payment_status IN ('MANUAL_REVIEW', 'OVERPAID', 'UNDERPAID') THEN 1 ELSE 0 END), 0) as attention
         FROM bot_package_orders`
      )
      .get() as { total: number; pending: number; delivered: number; attention: number };

    const adminSecurityEvents = listBotAdminSecurityEvents(25, db);

    res.json({
      ok: true,
      settings,
      runtime,
      inventorySummary: {
        starsAvailable: starsCount,
        usdtGramAvailable: usdtCount,
        vipAvailable: vipCount,
      },
      orderStats,
      adminSecurityEvents,
    });
  } catch (err) {
    handleBotErr(res, err, 'Failed to load Telegram Bot purchase overview.');
  }
});

botPurchaseAdminRouter.put('/admin-security', async (req, res) => {
  try {
    if (!(await verifyAdminReauthOrRespond(req, res))) {
      return;
    }

    const db = getDb();
    const adminUsername = req.admin?.username || 'admin';
    const hasNewCode = typeof req.body?.new_activation_code === 'string' && req.body.new_activation_code.trim().length > 0;
    const doResetPrimary = req.body?.reset_primary_admin === true;

    if (!hasNewCode && !doResetPrimary) {
      res.status(400).json({ error: 'Specify a new activation code or primary admin reset action.' });
      return;
    }

    if (hasNewCode) {
      rotateBotAdminActivationCode(
        {
          newCode: String(req.body.new_activation_code),
          adminUsername,
        },
        db
      );

      logAdminAudit(db, {
        adminId: req.admin?.id,
        adminUsername,
        action: 'BOT_ADMIN_ACTIVATION_CODE_ROTATED',
        targetType: 'bot_purchase_settings',
        targetId: 1,
        details: `Admin ${adminUsername} rotated the Telegram bot admin activation code.`,
        req,
      });
      logSecurityEvent(db, {
        severity: 'info',
        eventType: 'BOT_ADMIN_ACTIVATION_CODE_ROTATED',
        actorType: 'admin',
        actorIdentifier: adminUsername,
        ipAddress: getClientIp(req),
        path: req.originalUrl,
        details: `Admin ${adminUsername} changed the Telegram bot admin activation code.`,
      });
    }

    if (doResetPrimary) {
      resetBotPrimaryAdminRegistration({ adminUsername }, db);

      logAdminAudit(db, {
        adminId: req.admin?.id,
        adminUsername,
        action: 'BOT_ADMIN_PRIMARY_RESET',
        targetType: 'bot_purchase_settings',
        targetId: 1,
        details: `Admin ${adminUsername} cleared the locked primary Telegram bot administrator registration.`,
        req,
      });
      logSecurityEvent(db, {
        severity: 'warning',
        eventType: 'BOT_ADMIN_PRIMARY_RESET',
        actorType: 'admin',
        actorIdentifier: adminUsername,
        ipAddress: getClientIp(req),
        path: req.originalUrl,
        details: `Admin ${adminUsername} reset the primary Telegram bot administrator lock.`,
      });
    }

    res.json({
      ok: true,
      settings: getBotPurchaseSettingsPublic(db),
      runtime: botPurchaseManager.getRuntimeStatus(),
      adminSecurityEvents: listBotAdminSecurityEvents(25, db),
    });
  } catch (err) {
    handleBotErr(res, err, 'Failed to update Telegram Bot admin security settings.');
  }
});

botPurchaseAdminRouter.put('/settings', async (req, res) => {
  try {
    const sensitiveChange =
      req.body?.bot_token !== undefined ||
      req.body?.clear_bot_token === true ||
      req.body?.webhook_secret !== undefined ||
      req.body?.clear_webhook_secret === true ||
      req.body?.bot_enabled !== undefined ||
      req.body?.webhook_enabled !== undefined ||
      req.body?.telegram_stars_payment_enabled !== undefined ||
      req.body?.usdt_payment_enabled !== undefined ||
      req.body?.gram_payment_enabled !== undefined;

    if (sensitiveChange && !(await verifyAdminReauthOrRespond(req, res))) {
      return;
    }

    const db = getDb();
    const updated = updateBotPurchaseSettings(
      {
        bot_enabled:
          req.body?.bot_enabled !== undefined ? Boolean(req.body.bot_enabled) : undefined,
        bot_token: typeof req.body?.bot_token === 'string' ? req.body.bot_token : undefined,
        clear_bot_token: Boolean(req.body?.clear_bot_token),
        webhook_enabled:
          req.body?.webhook_enabled !== undefined ? Boolean(req.body.webhook_enabled) : undefined,
        webhook_url: req.body?.webhook_url !== undefined ? String(req.body.webhook_url) : undefined,
        webhook_secret:
          typeof req.body?.webhook_secret === 'string' ? req.body.webhook_secret : undefined,
        clear_webhook_secret: Boolean(req.body?.clear_webhook_secret),
        stars_packages_enabled:
          req.body?.stars_packages_enabled !== undefined
            ? Boolean(req.body.stars_packages_enabled)
            : undefined,
        usdt_packages_enabled:
          req.body?.usdt_packages_enabled !== undefined
            ? Boolean(req.body.usdt_packages_enabled)
            : undefined,
        gram_packages_enabled:
          req.body?.gram_packages_enabled !== undefined
            ? Boolean(req.body.gram_packages_enabled)
            : undefined,
        vip_access_enabled:
          req.body?.vip_access_enabled !== undefined
            ? Boolean(req.body.vip_access_enabled)
            : undefined,
        telegram_stars_payment_enabled:
          req.body?.telegram_stars_payment_enabled !== undefined
            ? Boolean(req.body.telegram_stars_payment_enabled)
            : undefined,
        usdt_payment_enabled:
          req.body?.usdt_payment_enabled !== undefined
            ? Boolean(req.body.usdt_payment_enabled)
            : undefined,
        gram_payment_enabled:
          req.body?.gram_payment_enabled !== undefined
            ? Boolean(req.body.gram_payment_enabled)
            : undefined,
        support_url: req.body?.support_url !== undefined ? String(req.body.support_url) : undefined,
      },
      db
    );

    const runtime = await botPurchaseManager.restartWithCurrentConfig(false);

    logAdminAudit(db, {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: 'BOT_PURCHASE_SETTINGS_UPDATED',
      targetType: 'bot_purchase_settings',
      targetId: 1,
      details: `Updated Package Bot settings (enabled=${updated.bot_enabled}, webhook=${updated.webhook_enabled}).`,
      req,
    });

    res.json({ ok: true, settings: getBotPurchaseSettingsPublic(db), runtime });
  } catch (err) {
    handleBotErr(res, err, 'Failed to save Telegram Bot settings.');
  }
});

botPurchaseAdminRouter.post('/test-connection', async (req, res) => {
  try {
    const db = getDb();
    const internal = getBotPurchaseSettingsInternal(db);
    if (!internal.botToken) {
      res.status(400).json({ error: 'Save a Telegram Bot Token first before testing connection.' });
      return;
    }

    const client = new TelegramApiClient(internal.botToken);
    const me = await client.getMe();
    if (!me.ok || !me.result || !me.result.is_bot) {
      const errMsg = me.description || 'Telegram API rejected the configured bot token.';
      updateBotPurchaseConnectionStatus('ERROR', errMsg, undefined, db);
      res.json({
        ok: true,
        connected: false,
        message: errMsg,
        settings: getBotPurchaseSettingsPublic(db),
        runtime: botPurchaseManager.getRuntimeStatus(),
      });
      return;
    }

    updateBotPurchaseConnectionStatus(
      'CONNECTED',
      '',
      { username: me.result.username || '', botId: me.result.id },
      db
    );

    const runtime =
      internal.row.bot_enabled === 1
        ? await botPurchaseManager.restartWithCurrentConfig(false)
        : botPurchaseManager.getRuntimeStatus();

    logAdminAudit(db, {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: 'BOT_PURCHASE_CONNECTION_VERIFIED',
      targetType: 'bot_purchase_settings',
      targetId: 1,
      details: `Verified Purchase Bot @${me.result.username || me.result.id}.`,
      req,
    });

    res.json({
      ok: true,
      connected: true,
      message: `Connected to @${me.result.username || me.result.id}.`,
      settings: getBotPurchaseSettingsPublic(db),
      runtime,
    });
  } catch (err) {
    handleBotErr(res, err, 'Failed to test Telegram Bot connection.');
  }
});

botPurchaseAdminRouter.post('/sync-webhook', async (req, res) => {
  try {
    const db = getDb();
    const internal = getBotPurchaseSettingsInternal(db);
    if (!internal.botToken) {
      res.status(400).json({ error: 'Save a Telegram Bot Token first.' });
      return;
    }

    const client = new TelegramApiClient(internal.botToken);
    let message = '';

    if (internal.row.webhook_enabled === 1) {
      if (!internal.row.webhook_url) {
        res.status(400).json({ error: 'Webhook URL is required to register webhook.' });
        return;
      }
      if (!internal.webhookSecret) {
        res.status(400).json({ error: 'Webhook Secret Token is required for secure webhook mode.' });
        return;
      }
      const whRes = await client.setWebhook({
        url: internal.row.webhook_url,
        secretToken: internal.webhookSecret,
        allowedUpdates: ['message', 'callback_query', 'pre_checkout_query'],
      });
      if (!whRes.ok) {
        res.status(502).json({ error: whRes.description || 'Telegram setWebhook failed.' });
        return;
      }
      message = `Webhook registered at ${internal.row.webhook_url}.`;
    } else {
      const delRes = await client.deleteWebhook(false);
      if (!delRes.ok) {
        res.status(502).json({ error: delRes.description || 'Telegram deleteWebhook failed.' });
        return;
      }
      message = 'Webhook cleared; bot is set to Polling mode.';
    }

    const runtime = await botPurchaseManager.restartWithCurrentConfig(false);
    logAdminAudit(db, {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: 'BOT_PURCHASE_WEBHOOK_SYNCED',
      targetType: 'bot_purchase_settings',
      targetId: 1,
      details: message,
      req,
    });

    res.json({ ok: true, message, settings: getBotPurchaseSettingsPublic(db), runtime });
  } catch (err) {
    handleBotErr(res, err, 'Failed to sync Telegram webhook.');
  }
});

botPurchaseAdminRouter.get('/orders', (req, res) => {
  try {
    const db = getDb();
    const orders = listBotPackageOrdersAdmin(
      {
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        paymentMethod:
          typeof req.query.paymentMethod === 'string' ? req.query.paymentMethod : undefined,
        category: typeof req.query.category === 'string' ? req.query.category : undefined,
        q: typeof req.query.q === 'string' ? req.query.q : undefined,
        limit: 200,
      },
      db
    );
    res.json({ ok: true, orders });
  } catch (err) {
    handleBotErr(res, err, 'Failed to load bot package orders.');
  }
});

botPurchaseAdminRouter.get('/orders/:orderUid', (req, res) => {
  try {
    const detail = getBotOrderDetailAdmin(req.params.orderUid, getDb());
    if (!detail) {
      res.status(404).json({ error: 'Bot order not found.' });
      return;
    }
    res.json({ ok: true, ...detail });
  } catch (err) {
    handleBotErr(res, err, 'Failed to load bot order details.');
  }
});

botPurchaseAdminRouter.post('/orders/:orderUid/reverify', async (req, res) => {
  try {
    const db = getDb();
    const txHashHint = typeof req.body?.txHash === 'string' ? req.body.txHash.trim() : undefined;
    const result = await verifyBotCryptoOrderPayment(
      {
        orderUid: req.params.orderUid,
        isAdmin: true,
        txHashHint,
      },
      db
    );

    if (result.verified && result.order.delivery_status === 'DELIVERED') {
      const { botToken } = getBotPurchaseSettingsInternal(db);
      if (botToken && result.order.telegram_chat_id) {
        const client = new TelegramApiClient(botToken);
        await deliverOrderCodeToTelegramUser(client, result.order).catch(() => false);
      }
    }

    logAdminAudit(db, {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: 'BOT_ORDER_REVERIFIED',
      targetType: 'bot_package_order',
      targetId: result.order.id,
      details: `Reverified ${result.order.order_uid} -> ${result.order.payment_status}/${result.order.delivery_status}.`,
      req,
    });

    const detail = getBotOrderDetailAdmin(result.order.order_uid, db);
    res.json({ ok: true, ...result, events: detail?.events || [] });
  } catch (err) {
    handleBotErr(res, err, 'Failed to reverify bot order on blockchain.');
  }
});

botPurchaseAdminRouter.post('/orders/:orderUid/retry-delivery', async (req, res) => {
  try {
    const db = getDb();
    const detail = getBotOrderDetailAdmin(req.params.orderUid, db);
    if (!detail) {
      res.status(404).json({ error: 'Bot order not found.' });
      return;
    }
    const { order } = detail;
    if (order.delivery_status !== 'DELIVERED' || !order.reserved_code_snapshot) {
      res.status(400).json({ error: 'Only orders with an assigned delivered code can be re-sent.' });
      return;
    }
    const { botToken } = getBotPurchaseSettingsInternal(db);
    if (!botToken) {
      res.status(400).json({ error: 'Bot token is not configured.' });
      return;
    }
    const client = new TelegramApiClient(botToken);
    const sent = await deliverOrderCodeToTelegramUser(client, order);
    if (!sent) {
      res.status(502).json({ error: 'Telegram rejected message delivery to user chat.' });
      return;
    }

    logAdminAudit(db, {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: 'BOT_ORDER_DELIVERY_RESENT',
      targetType: 'bot_package_order',
      targetId: order.id,
      details: `Re-sent delivered code for ${order.order_uid} to Telegram chat ${order.telegram_chat_id}.`,
      req,
    });

    res.json({ ok: true, message: `Delivered code re-sent to chat ${order.telegram_chat_id}.` });
  } catch (err) {
    handleBotErr(res, err, 'Failed to re-send delivered code.');
  }
});

botPurchaseAdminRouter.post('/orders/:orderUid/resolve', async (req, res) => {
  try {
    if (!(await verifyAdminReauthOrRespond(req, res))) return;
    const action =
      req.body?.action === 'DELIVER_VERIFIED_CODE'
        ? 'DELIVER_VERIFIED_CODE'
        : req.body?.action === 'MARK_FAILED_RELEASE_STOCK'
        ? 'MARK_FAILED_RELEASE_STOCK'
        : null;
    if (!action) {
      res.status(400).json({ error: 'Valid resolution action is required.' });
      return;
    }

    const db = getDb();
    const note = typeof req.body?.note === 'string' ? req.body.note : '';
    const updated = resolveBotOrderManualAdmin(
      {
        orderUid: req.params.orderUid,
        action,
        note,
        adminUsername: req.admin?.username || 'admin',
      },
      db
    );

    if (action === 'DELIVER_VERIFIED_CODE' && updated.delivery_status === 'DELIVERED') {
      const { botToken } = getBotPurchaseSettingsInternal(db);
      if (botToken && updated.telegram_chat_id) {
        const client = new TelegramApiClient(botToken);
        await deliverOrderCodeToTelegramUser(client, updated).catch(() => false);
      }
    }

    logAdminAudit(db, {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: `BOT_ORDER_RESOLVED_${action}`,
      targetType: 'bot_package_order',
      targetId: updated.id,
      details: `${action} on ${updated.order_uid}: ${note.trim().slice(0, 140)}`,
      req,
    });
    logSecurityEvent(db, {
      severity: 'info',
      eventType: 'BOT_ORDER_MANUAL_RESOLUTION',
      actorType: 'admin',
      actorIdentifier: req.admin?.username || 'admin',
      ipAddress: getClientIp(req),
      path: req.originalUrl,
      details: `Admin ${req.admin?.username || 'admin'} resolved bot order ${updated.order_uid} via ${action}.`,
    });

    const detail = getBotOrderDetailAdmin(updated.order_uid, db);
    res.json({ ok: true, order: updated, events: detail?.events || [] });
  } catch (err) {
    handleBotErr(res, err, 'Failed to resolve bot order.');
  }
});
