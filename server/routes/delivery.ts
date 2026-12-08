import express from 'express';
import { normalizeBotUsername } from '../../bot/channelLinkParser.ts';
import { TelegramApiClient } from '../../bot/telegramClient.ts';
import { deliveryBotManager } from '../deliveryBotManager.ts';
import {
  getDeliveryBotConfigInternal,
  getDeliveryBotSettingsPublic,
  getDeliveryStats,
  listDistinctStorageChats,
  saveDeliveryBotToken,
  updateDeliveryBotStatus,
} from '../deliveryDb.ts';
import { getDb } from '../db.ts';
import { requireAdmin } from '../middleware.ts';
import { logAdminAudit, verifyAdminReauthOrRespond } from '../securityDb.ts';

const router = express.Router();
router.use(requireAdmin);

interface AccessWarning {
  chatIndex: number;
  reason: string;
}

/**
 * Non-destructively verifies whether the bot can still access existing storage channels/groups
 * referenced by saved delivery links. Never deletes or alters existing records and never leaks
 * raw internal channel IDs in error details.
 */
async function checkExistingStorageAccess(
  client: TelegramApiClient,
  botId: number
): Promise<AccessWarning[]> {
  const chats = listDistinctStorageChats(20);
  const warnings: AccessWarning[] = [];

  for (let i = 0; i < chats.length; i++) {
    const chatId = chats[i];
    const chatRes = await client.getChat(chatId);
    if (!chatRes.ok || !chatRes.result) {
      warnings.push({
        chatIndex: i + 1,
        reason:
          chatRes.description ||
          'Bot is not a member or cannot access this storage channel/group.',
      });
      continue;
    }

    const memberRes = await client.getChatMember(chatRes.result.id, botId);
    const status = memberRes.ok ? memberRes.result?.status : null;
    if (!memberRes.ok || (status !== 'administrator' && status !== 'creator')) {
      warnings.push({
        chatIndex: i + 1,
        reason: `Bot does not have administrator rights in "${chatRes.result.title || 'storage chat'}" (status: ${status || memberRes.description || 'restricted'}).`,
      });
    }
  }

  return warnings;
}

// GET /api/admin/delivery-bot/settings — NEVER returns plaintext bot token or admin registration code
router.get('/settings', (_req, res) => {
  try {
    const settings = getDeliveryBotSettingsPublic();
    const runtime = deliveryBotManager.getRuntimeStatus();
    const stats = getDeliveryStats();
    res.json({ ok: true, settings, runtime, stats });
  } catch {
    res.status(500).json({ error: 'Failed to load Delivery Bot settings.' });
  }
});

// POST /api/admin/delivery-bot/check — Re-verify current saved bot token and ensure bot worker is running
router.post('/check', async (_req, res) => {
  try {
    const internal = getDeliveryBotConfigInternal();
    if (!internal || !internal.botToken) {
      res.status(400).json({
        ok: false,
        error: 'No Delivery Bot token is configured yet. Paste your bot token and click Save Token.',
      });
      return;
    }

    const client = new TelegramApiClient(internal.botToken);
    const me = await client.getMe();
    if (!me.ok || !me.result || !me.result.is_bot) {
      const errMsg = me.description || 'Telegram rejected the stored Delivery Bot token.';
      updateDeliveryBotStatus('ERROR', errMsg);
      res.status(400).json({
        ok: false,
        error: errMsg,
        settings: getDeliveryBotSettingsPublic(),
        runtime: deliveryBotManager.getRuntimeStatus(),
      });
      return;
    }

    const verifiedUsername = normalizeBotUsername(me.result.username || internal.botUsername);
    updateDeliveryBotStatus('CONNECTED', null, {
      username: verifiedUsername,
      botId: me.result.id,
    });

    const runtime = await deliveryBotManager.startIfConfigured();
    const accessWarnings = await checkExistingStorageAccess(client, me.result.id);

    res.json({
      ok: true,
      settings: getDeliveryBotSettingsPublic(),
      runtime,
      stats: getDeliveryStats(),
      accessWarnings,
    });
  } catch {
    res.status(500).json({ error: 'Unable to check Delivery Bot connection.' });
  }
});

// PUT /api/admin/delivery-bot/settings — Save or replace ONLY the Delivery Bot Token
async function handleSaveBotToken(req: express.Request, res: express.Response): Promise<void> {
  try {
    if (!(await verifyAdminReauthOrRespond(req, res))) return;

    const rawToken = typeof req.body?.botToken === 'string' ? req.body.botToken.trim() : '';
    if (!rawToken) {
      res.status(400).json({ error: 'DELIVERY BOT TOKEN is required.' });
      return;
    }

    // Basic Telegram Bot API token shape validation (digits:secret)
    if (!/^\d{5,15}:[A-Za-z0-9_-]{20,100}$/.test(rawToken)) {
      res.status(400).json({
        error:
          'Invalid Telegram Bot Token format. Copy the exact token from @BotFather (e.g. 123456789:AA...).',
      });
      return;
    }

    // 1. Verify the new token with Telegram BEFORE modifying the saved configuration or stopping the active bot
    const client = new TelegramApiClient(rawToken);
    const me = await client.getMe();
    if (!me.ok || !me.result || !me.result.is_bot) {
      res.status(400).json({
        ok: false,
        error:
          me.description ||
          'Telegram rejected this bot token. Existing bot configuration and delivery records were preserved.',
      });
      return;
    }

    const verifiedUsername = normalizeBotUsername(me.result.username || '');
    if (!verifiedUsername) {
      res.status(400).json({
        ok: false,
        error: 'This Telegram bot account does not have a valid username.',
      });
      return;
    }

    // 2. Persist encrypted token + auto-detected username/botId while preserving admin auth & all references
    const settings = saveDeliveryBotToken({
      botToken: rawToken,
      botUsername: verifiedUsername,
      botId: me.result.id,
    });

    // 3. Stop old bot loop cleanly and start a single new bot loop with the new token
    const runtime = await deliveryBotManager.restartWithCurrentConfig(true);

    // 4. Report any storage channel/group permission gaps on existing references instead of failing silently
    const accessWarnings = await checkExistingStorageAccess(client, me.result.id);

    logAdminAudit(getDb(), {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: 'DELIVERY_BOT_TOKEN_UPDATED',
      targetType: 'delivery_bot',
      targetId: `@${verifiedUsername}`,
      details: 'Delivery Bot token verified, encrypted, and applied cleanly.',
      req,
    });

    res.json({
      ok: true,
      settings,
      runtime,
      stats: getDeliveryStats(),
      accessWarnings,
    });
  } catch {
    res.status(500).json({ error: 'Failed to save Delivery Bot token.' });
  }
}

router.put('/settings', handleSaveBotToken);
router.post('/token', handleSaveBotToken);

export default router;
