/**
 * Pure, bot-independent Telegram channel and group message link parser and reference encoder/decoder.
 * Shared by both the website backend (server/deliveryDb.ts) and the delivery bot (bot/deliveryBot.ts).
 */

export interface ParsedChannelMessage {
  channelId: string; // e.g. "-1004321225173" or "@channel_or_group_username"
  messageId: number;
  isPrivate?: boolean;
  topicId?: number | null;
}

/**
 * Parses a Telegram channel or group message link or canonical "<chatId>:<messageId>" string.
 * Supports:
 *  - Private channel/group links:       https://t.me/c/4321225173/72
 *  - Private group topic message links: https://t.me/c/4321225173/12/72
 *  - Public channel/group links:        https://t.me/mychannel/72
 *  - Public group topic message links:  https://t.me/mygroup/12/72
 *  - Web preview channel/group links:   https://t.me/s/mychannel/72
 *  - Direct canonical form:             -1004321225173:72 or @mychannel:72
 */
export function parseTelegramChannelLink(rawInput: string): ParsedChannelMessage | null {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) return null;

  // 1. Direct canonical form: -1001234567890:72 or @channel_name:72
  const canonicalMatch = trimmed.match(/^(-100\d{5,20}|@[a-zA-Z0-9_]{4,32}):(\d{1,12})$/);
  if (canonicalMatch) {
    const messageId = Number(canonicalMatch[2]);
    if (Number.isInteger(messageId) && messageId > 0) {
      return {
        channelId: canonicalMatch[1],
        messageId,
        isPrivate: canonicalMatch[1].startsWith('-100'),
        topicId: null,
      };
    }
    return null;
  }

  // 2. Telegram URL form
  let parsed: URL;
  try {
    const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    parsed = new URL(withProtocol);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  if (host !== 't.me' && host !== 'telegram.me' && host !== 'telegram.dog') {
    return null;
  }

  // Ignore bot deep-links such as https://t.me/MyBot?start=...
  if (parsed.searchParams.has('start') || parsed.searchParams.has('startgroup')) {
    return null;
  }

  const segments = parsed.pathname.split('/').filter(Boolean);

  // Private channel or private supergroup:
  // https://t.me/c/<internalId>/<messageId>
  // https://t.me/c/<internalId>/<topicId>/<messageId>
  if (segments[0] === 'c' && (segments.length === 3 || segments.length === 4)) {
    const internalChannelId = segments[1];
    const topicStr = segments.length === 4 ? segments[2] : null;
    const msgStr = segments[segments.length - 1];
    if (
      /^\d{5,20}$/.test(internalChannelId) &&
      /^\d{1,12}$/.test(msgStr) &&
      (!topicStr || /^\d{1,12}$/.test(topicStr))
    ) {
      const messageId = Number(msgStr);
      const topicId = topicStr ? Number(topicStr) : null;
      if (Number.isInteger(messageId) && messageId > 0) {
        return {
          channelId: `-100${internalChannelId}`,
          messageId,
          isPrivate: true,
          topicId: topicId && Number.isInteger(topicId) && topicId > 0 ? topicId : null,
        };
      }
    }
    return null;
  }

  // Public web preview link: https://t.me/s/<username>/<messageId>
  if (segments[0] === 's' && segments.length === 3) {
    const username = segments[1];
    const msgStr = segments[2];
    if (/^[a-zA-Z][a-zA-Z0-9_]{3,31}$/.test(username) && /^\d{1,12}$/.test(msgStr)) {
      const messageId = Number(msgStr);
      if (Number.isInteger(messageId) && messageId > 0) {
        return {
          channelId: `@${username}`,
          messageId,
          isPrivate: false,
          topicId: null,
        };
      }
    }
    return null;
  }

  // Public channel or public supergroup:
  // https://t.me/<username>/<messageId>
  // https://t.me/<username>/<topicId>/<messageId>
  if (
    (segments.length === 2 || segments.length === 3) &&
    segments[0] !== 'c' &&
    segments[0] !== 's' &&
    segments[0] !== 'joinchat' &&
    !segments[0].startsWith('+')
  ) {
    const username = segments[0];
    const topicStr = segments.length === 3 ? segments[1] : null;
    const msgStr = segments[segments.length - 1];
    if (
      /^[a-zA-Z][a-zA-Z0-9_]{3,31}$/.test(username) &&
      /^\d{1,12}$/.test(msgStr) &&
      (!topicStr || /^\d{1,12}$/.test(topicStr))
    ) {
      const messageId = Number(msgStr);
      const topicId = topicStr ? Number(topicStr) : null;
      if (Number.isInteger(messageId) && messageId > 0) {
        return {
          channelId: `@${username}`,
          messageId,
          isPrivate: false,
          topicId: topicId && Number.isInteger(topicId) && topicId > 0 ? topicId : null,
        };
      }
    }
  }

  return null;
}

/**
 * Extracts and parses a Telegram channel/group message link from a plain message text.
 * Supports raw links as well as links surrounded by whitespace or brief notes.
 */
export function extractTelegramMessageLinkFromText(rawText: string): {
  rawLink: string;
  parsed: ParsedChannelMessage;
} | null {
  const trimmed = (rawText || '').trim();
  if (!trimmed) return null;

  // Try direct parse first
  const direct = parseTelegramChannelLink(trimmed);
  if (direct) {
    return { rawLink: trimmed, parsed: direct };
  }

  // Scan tokens/URLs inside text for a valid t.me / telegram.me / telegram.dog message link
  const matches = trimmed.match(
    /(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me|telegram\.dog)\/[^\s<>()]+/gi
  );
  if (!matches) return null;

  for (const candidate of matches) {
    const cleaned = candidate.replace(/[.,;!?]+$/, '');
    const parsed = parseTelegramChannelLink(cleaned);
    if (parsed) {
      return { rawLink: cleaned, parsed };
    }
  }

  return null;
}

/**
 * Encodes a (channelId, messageId) pair into a compact, URL-safe base64 reference
 * (e.g. "-1004321225173:72" -> "LTEwMDQzMjEyMjUxNzM6NzI").
 * Kept for backward compatibility with existing references.
 */
export function encodeChannelMessageRef(channelId: string, messageId: number): string {
  const payload = `${channelId.trim()}:${Math.trunc(messageId)}`;
  return Buffer.from(payload, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/**
 * Attempts to decode a legacy compact base64/base64url reference back into { channelId, messageId }.
 */
export function decodeChannelMessageRef(refCode: string): ParsedChannelMessage | null {
  const trimmed = (refCode || '').trim();
  if (!trimmed || !/^[A-Za-z0-9_-]{6,128}$/.test(trimmed)) {
    return null;
  }
  try {
    const base64 = trimmed.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (base64.length % 4)) % 4;
    const decoded = Buffer.from(base64 + '='.repeat(padLen), 'base64').toString('utf8');
    return parseTelegramChannelLink(decoded);
  } catch {
    return null;
  }
}

/**
 * Normalizes a Telegram bot username (strips leading @ or t.me URL prefix).
 */
export function normalizeBotUsername(raw: string): string {
  return (raw || '')
    .trim()
    .replace(/^https?:\/\/(www\.)?(t\.me|telegram\.me)\//i, '')
    .replace(/^@+/, '')
    .replace(/\/.*$/, '')
    .trim();
}

/**
 * Extracts a short delivery reference from either:
 *  - Format 1: raw short reference ("E7k9M2p4Xq8B" or "LTEwMDQzMjEyMjUxNzM6NzI")
 *  - Format 2: Telegram bot URL ("https://t.me/OldBot/E7k9M2p4Xq8B" or "https://t.me/OldBot?start=E7k9M2p4Xq8B")
 * Returns null if the URL is a normal non-delivery link (like https://t.me/eteboxvip or https://example.com).
 */
export function extractDeliveryReferenceFromInput(rawInput: string): {
  refCode: string;
  sourceFormat: 'short_ref' | 'telegram_bot_url';
  decoded: ParsedChannelMessage | null;
} | null {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) return null;

  // Format 1: Short reference directly
  if (/^[A-Za-z0-9_-]{4,128}$/.test(trimmed)) {
    return {
      refCode: trimmed,
      sourceFormat: 'short_ref',
      decoded: decodeChannelMessageRef(trimmed),
    };
  }

  // Format 2: Full Telegram bot URL carrying a delivery reference
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (host !== 't.me' && host !== 'telegram.me' && host !== 'telegram.dog') {
      return null;
    }

    const startParam = parsed.searchParams.get('start')?.trim() || '';
    if (startParam && /^[A-Za-z0-9_-]{4,128}$/.test(startParam)) {
      return {
        refCode: startParam,
        sourceFormat: 'telegram_bot_url',
        decoded: decodeChannelMessageRef(startParam),
      };
    }

    const segments = parsed.pathname.split('/').filter(Boolean);
    // e.g. https://t.me/OldDeliveryBot/LTEwMDQzMjEyMjUxNzM6NzI
    if (
      segments.length === 2 &&
      segments[0] !== 'c' &&
      segments[0] !== 's' &&
      /^[A-Za-z0-9_-]{6,128}$/.test(segments[1]) &&
      !/^\d+$/.test(segments[1]) // exclude normal channel/group message links like t.me/mychannel/72
    ) {
      return {
        refCode: segments[1],
        sourceFormat: 'telegram_bot_url',
        decoded: decodeChannelMessageRef(segments[1]),
      };
    }
  } catch {
    return null;
  }

  return null;
}
