import 'dotenv/config';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  extractTelegramMessageLinkFromText,
  normalizeBotUsername,
} from './channelLinkParser.ts';
import {
  TelegramApiClient,
  type TelegramMessage,
  type TelegramUpdate,
  type TelegramUser,
} from './telegramClient.ts';
import {
  type DeliveryBotConfigInternal,
  findDeliveryReferenceByCode,
  getActiveDeliveryBotUsername,
  getDeliveryBotConfigInternal,
  getDeliveryDb,
  getDeliveryStats,
  getRegisteredBotAdmin,
  listDeliveryReferences,
  logDeliveryEvent,
  registerBotAdminTelegramId,
  registerDeliveryReference,
  setDeliveryReferenceStatusByCode,
  updateDeliveryBotStatus,
  verifyAdminRegistrationCode,
} from '../server/deliveryDb.ts';

const LAST_UPDATE_SETTING_KEY = 'delivery_bot_last_update_id';
const DEFAULT_RATE_LIMIT_MAX = 20;
const DEFAULT_RATE_LIMIT_WINDOW_MS = 60_000;
const ADMIN_REG_FAIL_MAX = 5;
const ADMIN_REG_FAIL_WINDOW_MS = 15 * 60_000;

export interface DetectedFileInfo {
  fileType: 'video' | 'document' | 'audio' | 'photo' | 'animation' | 'voice' | 'video_note';
  fileName: string | null;
  mimeType: string | null;
  fileSize: number | null;
}

/**
 * Inspects a Telegram message and returns file metadata if it contains a supported downloadable file.
 * Returns null if the message has no supported file (e.g. plain text only).
 */
export function detectDownloadableFile(msg: TelegramMessage): DetectedFileInfo | null {
  if (msg.document) {
    return {
      fileType: 'document',
      fileName: msg.document.file_name || null,
      mimeType: msg.document.mime_type || null,
      fileSize: msg.document.file_size ?? null,
    };
  }
  if (msg.video) {
    return {
      fileType: 'video',
      fileName: msg.video.file_name || null,
      mimeType: msg.video.mime_type || null,
      fileSize: msg.video.file_size ?? null,
    };
  }
  if (msg.audio) {
    return {
      fileType: 'audio',
      fileName: msg.audio.file_name || null,
      mimeType: msg.audio.mime_type || null,
      fileSize: msg.audio.file_size ?? null,
    };
  }
  if (msg.animation) {
    return {
      fileType: 'animation',
      fileName: msg.animation.file_name || null,
      mimeType: msg.animation.mime_type || null,
      fileSize: msg.animation.file_size ?? null,
    };
  }
  if (msg.voice) {
    return {
      fileType: 'voice',
      fileName: null,
      mimeType: msg.voice.mime_type || null,
      fileSize: msg.voice.file_size ?? null,
    };
  }
  if (msg.video_note) {
    return {
      fileType: 'video_note',
      fileName: null,
      mimeType: null,
      fileSize: msg.video_note.file_size ?? null,
    };
  }
  if (Array.isArray(msg.photo) && msg.photo.length > 0) {
    const largest = msg.photo[msg.photo.length - 1];
    return {
      fileType: 'photo',
      fileName: null,
      mimeType: 'image/jpeg',
      fileSize: largest.file_size ?? null,
    };
  }
  return null;
}

/**
 * Checks whether the Telegram sender matches the permanently registered administrator Telegram User ID.
 * Uses immutable numeric Telegram User ID (never spoofable usernames).
 */
export function isAuthorizedBotAdmin(
  from: TelegramUser | undefined,
  registeredAdminTelegramId?: string
): boolean {
  if (!from) return false;
  const effectiveAdminId =
    (registeredAdminTelegramId !== undefined
      ? registeredAdminTelegramId
      : getRegisteredBotAdmin()?.telegramId) || '';
  const cleanAdminId = effectiveAdminId.trim();
  if (!cleanAdminId) return false;
  return String(from.id) === cleanAdminId;
}

export function createRateLimiter(
  maxRequests = DEFAULT_RATE_LIMIT_MAX,
  windowMs = DEFAULT_RATE_LIMIT_WINDOW_MS
): (userId: number) => boolean {
  const buckets = new Map<number, number[]>();

  return (userId: number): boolean => {
    const now = Date.now();
    const cutoff = now - windowMs;
    const existing = (buckets.get(userId) || []).filter((ts) => ts > cutoff);
    if (existing.length >= maxRequests) {
      buckets.set(userId, existing);
      return false;
    }
    existing.push(now);
    buckets.set(userId, existing);

    if (buckets.size > 5000) {
      for (const [uid, times] of buckets.entries()) {
        const recent = times.filter((ts) => ts > cutoff);
        if (recent.length === 0) buckets.delete(uid);
        else buckets.set(uid, recent);
      }
    }
    return true;
  };
}

// Per-user brute-force guard for initial /admin <code> registration attempts
const failedAdminRegBuckets = new Map<number, number[]>();

function isAdminRegBlocked(userId: number): boolean {
  const now = Date.now();
  const cutoff = now - ADMIN_REG_FAIL_WINDOW_MS;
  const recent = (failedAdminRegBuckets.get(userId) || []).filter((ts) => ts > cutoff);
  if (recent.length === 0) {
    failedAdminRegBuckets.delete(userId);
    return false;
  }
  failedAdminRegBuckets.set(userId, recent);
  return recent.length >= ADMIN_REG_FAIL_MAX;
}

function recordFailedAdminReg(userId: number): void {
  const now = Date.now();
  const cutoff = now - ADMIN_REG_FAIL_WINDOW_MS;
  const recent = (failedAdminRegBuckets.get(userId) || []).filter((ts) => ts > cutoff);
  recent.push(now);
  failedAdminRegBuckets.set(userId, recent);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function getPersistedOffset(): number | undefined {
  try {
    const db = getDeliveryDb();
    const row = db
      .prepare('SELECT value FROM settings WHERE key = ?')
      .get(LAST_UPDATE_SETTING_KEY) as { value: string } | undefined;
    if (!row) return undefined;
    const parsed = Number(row.value);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
  } catch {
    return undefined;
  }
}

export function persistOffset(nextOffset: number): void {
  try {
    const db = getDeliveryDb();
    db.prepare(
      `INSERT INTO settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    ).run(LAST_UPDATE_SETTING_KEY, String(nextOffset));
  } catch {
    // Non-fatal: polling continues in memory
  }
}

/**
 * Shared automatic link generation handler for BOTH channels and groups (public & private).
 * Verifies:
 *  1. Bot access to the channel/group (getChat)
 *  2. Bot administrator status in the channel/group (getChatMember)
 *  3. Source message accessibility & presence of a supported downloadable file (forwardMessage + deleteMessage cleanup)
 */
async function processTelegramFileLink(params: {
  chatId: number;
  from: TelegramUser;
  rawText: string;
  client: TelegramApiClient;
  config: DeliveryBotConfigInternal;
}): Promise<{ handled: boolean; action: string }> {
  const { chatId, from, rawText, client, config } = params;

  const extracted = extractTelegramMessageLinkFromText(rawText);
  if (!extracted) {
    await client.sendMessage(
      chatId,
      'Please send a valid Telegram channel or group message link (for example, a copied post link from your storage channel or group).'
    );
    return { handled: true, action: 'LINK_INVALID' };
  }

  const { rawLink, parsed } = extracted;

  // 1. Verify bot can access the source channel or group
  const chatCheck = await client.getChat(parsed.channelId);
  if (!chatCheck.ok || !chatCheck.result) {
    await client.sendMessage(
      chatId,
      [
        '<b>Cannot Access Source Channel or Group</b>',
        '',
        'The Delivery Bot could not access the channel or group referenced by that link.',
        'Please make sure this Delivery Bot is added as an <b>Administrator</b> in the storage channel or group, then send the link again.',
      ].join('\n'),
      { parse_mode: 'HTML' }
    );
    logDeliveryEvent({
      telegramUserId: from.id,
      telegramUsername: from.username || null,
      action: 'ADDLINK',
      status: 'FAILED',
      details: `Chat inaccessible: ${chatCheck.description || 'unknown error'}`,
    });
    return { handled: true, action: 'LINK_CHAT_INACCESSIBLE' };
  }

  const chatInfo = chatCheck.result;
  const canonicalChatId = String(chatInfo.id);

  // Only allow channels, groups, and supergroups as file storage sources
  if (
    chatInfo.type !== 'channel' &&
    chatInfo.type !== 'supergroup' &&
    chatInfo.type !== 'group'
  ) {
    await client.sendMessage(
      chatId,
      'Only Telegram channel and group message links are supported for delivery link generation.'
    );
    return { handled: true, action: 'LINK_UNSUPPORTED_CHAT' };
  }

  // 2. Verify bot has administrator permission in the storage channel/group
  let botNumericId = config.botId;
  if (!botNumericId) {
    const me = await client.getMe();
    if (me.ok && me.result?.id) {
      botNumericId = me.result.id;
    }
  }

  if (botNumericId) {
    const memberCheck = await client.getChatMember(canonicalChatId, botNumericId);
    const memberStatus = memberCheck.ok ? memberCheck.result?.status : null;
    if (
      !memberCheck.ok ||
      (memberStatus !== 'administrator' && memberStatus !== 'creator')
    ) {
      await client.sendMessage(
        chatId,
        [
          '<b>Administrator Permission Required</b>',
          '',
          'The Delivery Bot must be an <b>Administrator</b> in this storage channel or group before a delivery link can be created.',
          'Please promote the bot to administrator and send the message link again.',
        ].join('\n'),
        { parse_mode: 'HTML' }
      );
      logDeliveryEvent({
        telegramUserId: from.id,
        telegramUsername: from.username || null,
        action: 'ADDLINK',
        status: 'FAILED',
        details: `Bot lacks admin rights in ${chatInfo.type} (status: ${memberStatus || memberCheck.description || 'unknown'})`,
      });
      return { handled: true, action: 'LINK_PERMISSION_DENIED' };
    }
  }

  // 3. Verify the specific message exists, is accessible, and contains a supported downloadable file
  const probe = await client.forwardMessage({
    chatId,
    fromChatId: canonicalChatId,
    messageId: parsed.messageId,
    disableNotification: true,
  });

  if (!probe.ok || !probe.result) {
    const desc = (probe.description || '').toLowerCase();
    let reason =
      'The Delivery Bot could not access that message. Make sure the message exists and the bot has permission to read messages in the storage channel or group.';
    if (desc.includes('message to forward not found') || desc.includes('message_id_invalid')) {
      reason =
        'The referenced message was not found in that channel or group. Please double-check the message link.';
    } else if (desc.includes("can't be forwarded") || desc.includes('protected')) {
      reason =
        'This channel or group restricts forwarding/saving content, so the bot cannot deliver this file. Disable content protection on the storage channel/group and try again.';
    } else if (desc.includes('not enough rights') || desc.includes('admin')) {
      reason =
        'The Delivery Bot does not have enough permissions in the storage channel or group to read this message.';
    }

    await client.sendMessage(
      chatId,
      `<b>Link Generation Failed</b>\n\n${escapeHtml(reason)}`,
      { parse_mode: 'HTML' }
    );
    logDeliveryEvent({
      telegramUserId: from.id,
      telegramUsername: from.username || null,
      action: 'ADDLINK',
      status: 'FAILED',
      details: `Message probe failed (msg ${parsed.messageId}): ${probe.description || 'unknown'}`,
    });
    return { handled: true, action: 'LINK_MESSAGE_INACCESSIBLE' };
  }

  const probedMessage = probe.result;
  // Clean up the temporary forwarded verification message from the admin chat immediately
  await client.deleteMessage(chatId, probedMessage.message_id);

  // 4. Confirm the message actually contains a supported downloadable file
  const fileInfo = detectDownloadableFile(probedMessage);
  if (!fileInfo) {
    await client.sendMessage(
      chatId,
      [
        '<b>No Downloadable File Found</b>',
        '',
        'The referenced message does not contain a supported downloadable file (video, document, audio, photo, or animation).',
        'No delivery link was generated.',
      ].join('\n'),
      { parse_mode: 'HTML' }
    );
    logDeliveryEvent({
      telegramUserId: from.id,
      telegramUsername: from.username || null,
      action: 'ADDLINK',
      status: 'FAILED',
      details: `Message ${parsed.messageId} contained no supported downloadable file`,
    });
    return { handled: true, action: 'LINK_NO_FILE' };
  }

  // 5. Permanently save the bot-independent reference using canonical numeric chat ID
  const ref = registerDeliveryReference({
    channelId: canonicalChatId,
    messageId: parsed.messageId,
    fileType: fileInfo.fileType,
    fileMeta: {
      chatType: chatInfo.type,
      fileName: fileInfo.fileName,
      mimeType: fileInfo.mimeType,
      fileSize: fileInfo.fileSize,
      topicId: parsed.topicId ?? null,
    },
    createdBy: `tg:${from.id}`,
  });

  logDeliveryEvent({
    refCode: ref.ref_code,
    telegramUserId: from.id,
    telegramUsername: from.username || null,
    action: 'ADDLINK',
    status: 'SUCCESS',
    details: `Generated permanent short reference (${chatInfo.type}, ${fileInfo.fileType})`,
  });

  const fileLabel = fileInfo.fileName
    ? `${fileInfo.fileType.toUpperCase()} — ${escapeHtml(fileInfo.fileName)}`
    : fileInfo.fileType.toUpperCase();

  const replyLines = [
    '<b>Short Delivery Link Ready</b>',
    '',
    '<b>Copy &amp; paste into Product Download Link:</b>',
    `<code>${escapeHtml(ref.ref_code)}</code>`,
    '',
    `File: <b>${fileLabel}</b>`,
    'This short link is permanent and remains valid even if you replace the Delivery Bot token later.',
  ];

  // Ensure rawLink is never logged or exposed with sensitive details
  void rawLink;
  await client.sendMessage(chatId, replyLines.join('\n'), { parse_mode: 'HTML' });
  return { handled: true, action: 'ADDLINK_SUCCESS' };
}

/**
 * Handles a single Telegram Update cleanly and deterministically.
 * Exported so both the live polling loop and automated tests share identical logic.
 */
export async function handleBotUpdate(
  update: TelegramUpdate,
  client: TelegramApiClient,
  config: DeliveryBotConfigInternal,
  allowRequest?: (userId: number) => boolean
): Promise<{ handled: boolean; action: string }> {
  const msg = update.message;
  if (!msg || !msg.chat || !msg.from) {
    return { handled: false, action: 'IGNORED' };
  }

  // Only interact in private 1-on-1 chats with the bot (ignore group/channel chatter)
  if (msg.chat.type !== 'private') {
    return { handled: false, action: 'IGNORED_NON_PRIVATE' };
  }

  const chatId = msg.chat.id;
  const from = msg.from;
  const text = (msg.text || msg.caption || '').trim();
  if (!text) {
    return { handled: false, action: 'EMPTY' };
  }

  // Per-user rate limit protection
  if (allowRequest && !allowRequest(from.id)) {
    await client.sendMessage(
      chatId,
      'Too many requests. Please wait a minute before trying again.'
    );
    logDeliveryEvent({
      telegramUserId: from.id,
      telegramUsername: from.username || null,
      action: 'ERROR',
      status: 'DENIED',
      details: 'Rate limit exceeded',
    });
    return { handled: true, action: 'RATE_LIMITED' };
  }

  // Always check live registered admin from DB so /admin registration takes effect immediately
  const registeredAdmin = getRegisteredBotAdmin();
  const isAdmin = isAuthorizedBotAdmin(
    from,
    registeredAdmin?.telegramId ?? config.registeredAdminTelegramId
  );

  // Parse command token (supports "/cmd@BotUsername args")
  const parts = text.split(/\s+/);
  const rawCommand = parts[0].toLowerCase();
  const command = rawCommand.startsWith('/')
    ? rawCommand.includes('@')
      ? rawCommand.split('@')[0]
      : rawCommand
    : '';
  const args = parts.slice(1);

  // ------------------------------------------------------------------
  // /start [ref_code] — Customer File Delivery
  // ------------------------------------------------------------------
  if (command === '/start') {
    const payload = (args[0] || '').trim();

    if (!payload) {
      await client.sendMessage(
        chatId,
        [
          '<b>ETEBOX VIP FOR MOVIES — Delivery Bot</b>',
          '',
          'Welcome! To receive your purchased content:',
          '1. Purchase or verify your product access code on the ETEBOX website.',
          '2. Click the delivery link provided after verification.',
          '3. Tap <b>Start</b> here to receive your file automatically.',
          '',
          'Send /help for more information.',
        ].join('\n'),
        { parse_mode: 'HTML' }
      );
      return { handled: true, action: 'START_WELCOME' };
    }

    if (!/^[A-Za-z0-9_-]{4,128}$/.test(payload)) {
      await client.sendMessage(
        chatId,
        'Invalid delivery link. Please open the official download link from the ETEBOX website.'
      );
      logDeliveryEvent({
        refCode: payload.slice(0, 64),
        telegramUserId: from.id,
        telegramUsername: from.username || null,
        action: 'DELIVER',
        status: 'NOT_FOUND',
        details: 'Malformed reference format',
      });
      return { handled: true, action: 'DELIVER_INVALID' };
    }

    const ref = findDeliveryReferenceByCode(payload);
    if (!ref) {
      await client.sendMessage(
        chatId,
        'This delivery link was not found or is no longer available. Please verify your product on the ETEBOX website or contact support.'
      );
      logDeliveryEvent({
        refCode: payload,
        telegramUserId: from.id,
        telegramUsername: from.username || null,
        action: 'DELIVER',
        status: 'NOT_FOUND',
        details: 'Reference code does not exist in database',
      });
      return { handled: true, action: 'DELIVER_NOT_FOUND' };
    }

    if (ref.status !== 'ACTIVE') {
      await client.sendMessage(
        chatId,
        'This delivery link has been disabled by the administrator.'
      );
      logDeliveryEvent({
        refCode: ref.ref_code,
        telegramUserId: from.id,
        telegramUsername: from.username || null,
        action: 'DELIVER',
        status: 'REVOKED',
        details: 'Attempted delivery of revoked reference',
      });
      return { handled: true, action: 'DELIVER_REVOKED' };
    }

    const copyResult = await client.copyMessage({
      chatId,
      fromChatId: ref.channel_id,
      messageId: ref.message_id,
    });

    if (!copyResult.ok) {
      const errDetail = copyResult.description || 'copyMessage failed';
      await client.sendMessage(
        chatId,
        'Unable to deliver this file right now. The administrator has been notified to check bot access permissions.'
      );
      logDeliveryEvent({
        refCode: ref.ref_code,
        telegramUserId: from.id,
        telegramUsername: from.username || null,
        action: 'DELIVER',
        status: 'FAILED',
        details: errDetail,
      });

      // Report specific access failure to the registered administrator instead of failing silently
      if (registeredAdmin?.telegramId && registeredAdmin.telegramId !== String(from.id)) {
        await client.sendMessage(
          registeredAdmin.telegramId,
          [
            '<b>Delivery Access Issue Detected</b>',
            '',
            `Short Link: <code>${escapeHtml(ref.ref_code)}</code>`,
            `Telegram Error: ${escapeHtml(errDetail)}`,
            '',
            'If you recently replaced the Delivery Bot token, make sure the new bot is added as an Administrator in the storage channel or group for this file.',
          ].join('\n'),
          { parse_mode: 'HTML' }
        );
      }
      return { handled: true, action: 'DELIVER_FAILED' };
    }

    logDeliveryEvent({
      refCode: ref.ref_code,
      telegramUserId: from.id,
      telegramUsername: from.username || null,
      action: 'DELIVER',
      status: 'SUCCESS',
      details: `Delivered reference ${ref.ref_code}`,
    });
    return { handled: true, action: 'DELIVER_SUCCESS' };
  }

  // ------------------------------------------------------------------
  // /help
  // ------------------------------------------------------------------
  if (command === '/help') {
    const lines = [
      '<b>ETEBOX Delivery Bot Help</b>',
      '',
      '<b>Customer Commands:</b>',
      '/start — Welcome message',
      '/help — Show this help message',
      '',
      'To receive a purchased item, open your verified download link from the ETEBOX website.',
    ];

    if (isAdmin) {
      lines.push(
        '',
        '<b>Administrator Usage:</b>',
        '• Paste any Telegram channel or group message link directly to generate a permanent short delivery link.',
        '/status — Check bot, database, and delivery statistics',
        '/admin — Show admin menu',
        '/admin list — List recent delivery links',
        '/admin revoke &lt;code&gt; — Disable a delivery link',
        '/admin enable &lt;code&gt; — Re-enable a delivery link'
      );
    }

    await client.sendMessage(chatId, lines.join('\n'), { parse_mode: 'HTML' });
    return { handled: true, action: 'HELP' };
  }

  // ------------------------------------------------------------------
  // /admin [registration_code | list | revoke <code> | enable <code>]
  // ------------------------------------------------------------------
  if (command === '/admin') {
    const firstArg = (args[0] || '').trim();
    const sub = firstArg.toLowerCase();
    const knownAdminSubcommands = new Set(['', 'list', 'revoke', 'enable']);

    // Case A: Initial administrator registration attempt (/admin <code>)
    if (firstArg && !knownAdminSubcommands.has(sub)) {
      if (isAdminRegBlocked(from.id)) {
        await client.sendMessage(
          chatId,
          'Too many failed administrator verification attempts. Please try again later.'
        );
        logDeliveryEvent({
          telegramUserId: from.id,
          telegramUsername: from.username || null,
          action: 'ADMIN',
          status: 'DENIED',
          details: 'Rate-limited administrator registration attempt',
        });
        return { handled: true, action: 'ADMIN_REG_LOCKED' };
      }

      // If another user is already permanently registered, reject immediately without revealing code validity
      if (registeredAdmin && registeredAdmin.telegramId !== String(from.id)) {
        recordFailedAdminReg(from.id);
        await client.sendMessage(
          chatId,
          'Access denied. Administrator permission is already registered to another account.'
        );
        logDeliveryEvent({
          telegramUserId: from.id,
          telegramUsername: from.username || null,
          action: 'ADMIN',
          status: 'DENIED',
          details: 'Unauthorized /admin registration attempt after admin already locked',
        });
        return { handled: true, action: 'ADMIN_REG_ALREADY_LOCKED' };
      }

      const codeValid = verifyAdminRegistrationCode(firstArg);
      if (!codeValid) {
        recordFailedAdminReg(from.id);
        await client.sendMessage(
          chatId,
          'Access denied. Invalid administrator registration code.'
        );
        logDeliveryEvent({
          telegramUserId: from.id,
          telegramUsername: from.username || null,
          action: 'ADMIN',
          status: 'DENIED',
          details: 'Invalid administrator registration code submitted',
        });
        return { handled: true, action: 'ADMIN_REG_INVALID' };
      }

      const regResult = registerBotAdminTelegramId(from.id, from.username || null);
      if (!regResult.ok) {
        await client.sendMessage(chatId, regResult.error);
        logDeliveryEvent({
          telegramUserId: from.id,
          telegramUsername: from.username || null,
          action: 'ADMIN',
          status: 'DENIED',
          details: regResult.error,
        });
        return { handled: true, action: 'ADMIN_REG_DENIED' };
      }

      logDeliveryEvent({
        telegramUserId: from.id,
        telegramUsername: from.username || null,
        action: 'ADMIN',
        status: 'SUCCESS',
        details: regResult.alreadyRegistered
          ? 'Authorized administrator re-confirmed'
          : 'Permanent administrator Telegram User ID registered',
      });

      await client.sendMessage(
        chatId,
        regResult.alreadyRegistered
          ? '<b>Administrator Confirmed</b>\n\nYour Telegram account is already permanently registered as the Delivery Bot administrator. Paste any channel or group message link to generate a short delivery link.'
          : [
              '<b>Administrator Registered Successfully</b>',
              '',
              'Your Telegram User ID has been permanently authorized for this Delivery Bot.',
              'This authorization stays active across bot restarts and bot token replacements.',
              '',
              'To generate a short delivery link, simply copy a message link from your storage channel or group and send it directly here.',
            ].join('\n'),
        { parse_mode: 'HTML' }
      );
      return {
        handled: true,
        action: regResult.alreadyRegistered ? 'ADMIN_REG_CONFIRMED' : 'ADMIN_REGISTERED',
      };
    }

    // Case B: Regular admin subcommands (require permanently registered admin)
    if (!isAdmin) {
      await client.sendMessage(chatId, 'Access denied. Administrator permission required.');
      logDeliveryEvent({
        telegramUserId: from.id,
        telegramUsername: from.username || null,
        action: 'ADMIN',
        status: 'DENIED',
        details: 'Unauthorized /admin command attempt',
      });
      return { handled: true, action: 'ADMIN_DENIED' };
    }

    if (!sub) {
      const stats = getDeliveryStats();
      await client.sendMessage(
        chatId,
        [
          '<b>ETEBOX Admin Control</b>',
          '',
          `Active Short Links: <b>${stats.activeReferences}</b> (Total: ${stats.totalReferences})`,
          `Total Deliveries: <b>${stats.totalDeliveries}</b>`,
          '',
          'Send any Telegram channel or group message link directly to generate a permanent short delivery link.',
          '',
          'Commands:',
          '<code>/admin list</code>',
          '<code>/admin revoke &lt;code&gt;</code>',
          '<code>/admin enable &lt;code&gt;</code>',
          '<code>/status</code>',
        ].join('\n'),
        { parse_mode: 'HTML' }
      );
      return { handled: true, action: 'ADMIN_MENU' };
    }

    if (sub === 'list') {
      const refs = listDeliveryReferences(10);
      if (refs.length === 0) {
        await client.sendMessage(chatId, 'No delivery links have been generated yet.');
        return { handled: true, action: 'ADMIN_LIST_EMPTY' };
      }

      const lines = ['<b>Recent Delivery Links (Last 10)</b>', ''];
      for (const r of refs) {
        const label = r.file_name ? ` — ${escapeHtml(r.file_name)}` : '';
        lines.push(`• <code>${escapeHtml(r.ref_code)}</code> [${r.status}] (${escapeHtml(r.file_type)})${label}`);
      }
      await client.sendMessage(chatId, lines.join('\n'), { parse_mode: 'HTML' });
      return { handled: true, action: 'ADMIN_LIST' };
    }

    if (sub === 'revoke' || sub === 'enable') {
      const targetCode = (args[1] || '').trim();
      if (!targetCode) {
        await client.sendMessage(
          chatId,
          `Usage: <code>/admin ${sub} &lt;code&gt;</code>`,
          { parse_mode: 'HTML' }
        );
        return { handled: true, action: 'ADMIN_USAGE' };
      }
      const nextStatus = sub === 'revoke' ? 'REVOKED' : 'ACTIVE';
      const updated = setDeliveryReferenceStatusByCode(targetCode, nextStatus);
      if (!updated) {
        await client.sendMessage(
          chatId,
          `Delivery link <code>${escapeHtml(targetCode)}</code> not found.`,
          { parse_mode: 'HTML' }
        );
        return { handled: true, action: 'ADMIN_NOT_FOUND' };
      }

      logDeliveryEvent({
        refCode: updated.ref_code,
        telegramUserId: from.id,
        telegramUsername: from.username || null,
        action: 'ADMIN',
        status: 'SUCCESS',
        details: `Set link status to ${nextStatus}`,
      });
      await client.sendMessage(
        chatId,
        `Delivery link <code>${escapeHtml(updated.ref_code)}</code> is now <b>${nextStatus}</b>.`,
        { parse_mode: 'HTML' }
      );
      return { handled: true, action: `ADMIN_${nextStatus}` };
    }

    await client.sendMessage(
      chatId,
      'Unknown admin subcommand. Use /admin, /admin list, /admin revoke <code>, or /admin enable <code>.'
    );
    return { handled: true, action: 'ADMIN_UNKNOWN' };
  }

  // ------------------------------------------------------------------
  // /status (Admin only)
  // ------------------------------------------------------------------
  if (command === '/status') {
    if (!isAdmin) {
      await client.sendMessage(chatId, 'Access denied. Administrator permission required.');
      logDeliveryEvent({
        telegramUserId: from.id,
        telegramUsername: from.username || null,
        action: 'STATUS',
        status: 'DENIED',
        details: 'Unauthorized /status attempt',
      });
      return { handled: true, action: 'STATUS_DENIED' };
    }

    const stats = getDeliveryStats();
    const me = await client.getMe();
    const liveBotName =
      me.ok && me.result?.username
        ? `@${me.result.username}`
        : `@${normalizeBotUsername(config.botUsername || getActiveDeliveryBotUsername()) || 'unknown'}`;

    logDeliveryEvent({
      telegramUserId: from.id,
      telegramUsername: from.username || null,
      action: 'STATUS',
      status: 'SUCCESS',
      details: 'Status checked',
    });

    await client.sendMessage(
      chatId,
      [
        '<b>ETEBOX Delivery Bot Status</b>',
        '',
        `Active Bot: <code>${escapeHtml(liveBotName)}</code>`,
        `Telegram API: <b>${me.ok ? 'CONNECTED' : 'ERROR'}</b>`,
        `Database: <b>CONNECTED</b>`,
        `Active Short Links: <b>${stats.activeReferences}</b> / ${stats.totalReferences}`,
        `Total Successful Deliveries: <b>${stats.totalDeliveries}</b>`,
      ].join('\n'),
      { parse_mode: 'HTML' }
    );
    return { handled: true, action: 'STATUS_SUCCESS' };
  }

  // ------------------------------------------------------------------
  // /addlink <channel_or_group_link> (Backward-compatible admin alias)
  // ------------------------------------------------------------------
  if (command === '/addlink') {
    if (!isAdmin) {
      await client.sendMessage(chatId, 'Access denied. Administrator permission required.');
      logDeliveryEvent({
        telegramUserId: from.id,
        telegramUsername: from.username || null,
        action: 'ADDLINK',
        status: 'DENIED',
        details: 'Unauthorized /addlink attempt',
      });
      return { handled: true, action: 'ADDLINK_DENIED' };
    }

    return processTelegramFileLink({
      chatId,
      from,
      rawText: args.join(' '),
      client,
      config,
    });
  }

  // ------------------------------------------------------------------
  // Automatic Telegram Channel / Group Message Link Detection (NO COMMAND NEEDED!)
  // ------------------------------------------------------------------
  const detectedLink = extractTelegramMessageLinkFromText(text);
  if (detectedLink) {
    if (!isAdmin) {
      await client.sendMessage(
        chatId,
        'Access denied. Only the authorized administrator can generate delivery links.'
      );
      logDeliveryEvent({
        telegramUserId: from.id,
        telegramUsername: from.username || null,
        action: 'ADDLINK',
        status: 'DENIED',
        details: 'Unauthorized user sent a Telegram message link',
      });
      return { handled: true, action: 'LINK_DENIED' };
    }

    return processTelegramFileLink({
      chatId,
      from,
      rawText: detectedLink.rawLink,
      client,
      config,
    });
  }

  // Reject any other unrecognized slash command from unauthorized users cleanly
  if (command) {
    if (!isAdmin) {
      await client.sendMessage(chatId, 'Access denied. Send /help to view available options.');
      return { handled: true, action: 'COMMAND_DENIED' };
    }
    await client.sendMessage(
      chatId,
      'Unknown command. Paste a Telegram channel or group message link directly, or send /help.'
    );
    return { handled: true, action: 'COMMAND_UNKNOWN' };
  }

  return { handled: false, action: 'UNHANDLED_TEXT' };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Standalone runner (`npm run bot`) — uses the exact same handler and offset persistence.
 */
export async function startDeliveryBot(): Promise<void> {
  let stopping = false;
  const allowRequest = createRateLimiter();
  const abortController = new AbortController();

  const onStop = (signal: string) => {
    console.log(`[DeliveryBot] Received ${signal}, shutting down cleanly...`);
    stopping = true;
    abortController.abort();
  };
  process.on('SIGINT', () => onStop('SIGINT'));
  process.on('SIGTERM', () => onStop('SIGTERM'));

  console.log('[DeliveryBot] Starting standalone ETEBOX Telegram Delivery Bot...');

  let activeToken = '';
  let client: TelegramApiClient | null = null;
  let offset = getPersistedOffset();

  while (!stopping) {
    const config = getDeliveryBotConfigInternal();
    if (!config || !config.botToken) {
      await sleep(10_000);
      continue;
    }

    if (config.botToken !== activeToken || !client) {
      const tokenChanged = Boolean(activeToken && activeToken !== config.botToken);
      activeToken = config.botToken;
      client = new TelegramApiClient(activeToken);
      if (tokenChanged) {
        offset = undefined;
      }

      const me = await client.getMe();
      if (!me.ok || !me.result) {
        updateDeliveryBotStatus('ERROR', me.description || 'Failed to authenticate bot token');
        await sleep(10_000);
        continue;
      }

      updateDeliveryBotStatus('CONNECTED', null, {
        username: me.result.username || config.botUsername,
        botId: me.result.id,
      });

      await client.setMyCommands([
        { command: 'start', description: 'Receive purchased file or welcome message' },
        { command: 'help', description: 'Show usage instructions' },
        { command: 'status', description: 'Admin: View delivery bot status' },
        { command: 'admin', description: 'Admin: Manage delivery links' },
      ]);
    }

    const res = await client.getUpdates({
      offset,
      timeoutSec: 20,
      limit: 50,
      signal: abortController.signal,
    });

    if (stopping) break;

    if (!res.ok) {
      await sleep(5_000);
      continue;
    }

    const updates = res.result || [];
    for (const update of updates) {
      offset = update.update_id + 1;
      persistOffset(offset);
      try {
        await handleBotUpdate(update, client, config, allowRequest);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unexpected handler error';
        console.error(`[DeliveryBot] Error handling update ${update.update_id}: ${message}`);
      }
    }
  }

  console.log('[DeliveryBot] Stopped cleanly.');
}

// Only start standalone polling when executed directly as a script
const currentFile = fileURLToPath(import.meta.url);
const entryFile = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (entryFile === currentFile) {
  startDeliveryBot().catch((err) => {
    console.error('[DeliveryBot] Fatal startup error:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
