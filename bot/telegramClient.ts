/**
 * Minimal, zero-dependency Telegram Bot API HTTP client.
 * - Never prints or includes bot tokens in thrown error messages.
 * - Supports AbortSignal on long-polling requests so bot token replacement stops the old loop immediately.
 * - Supports TELEGRAM_API_BASE override (defaults to https://api.telegram.org) for automated testing.
 */
import { safeServerFetch, SsrfBlockedError } from '../server/security.ts';

export interface TelegramUser {
  id: number;
  is_bot: boolean;
  first_name: string;
  username?: string;
}

export interface TelegramChat {
  id: number;
  type: 'private' | 'group' | 'supergroup' | 'channel';
  title?: string;
  username?: string;
}

export interface TelegramFileBase {
  file_id: string;
  file_unique_id?: string;
  file_name?: string;
  mime_type?: string;
  file_size?: number;
}

export interface TelegramMessage {
  message_id: number;
  from?: TelegramUser;
  chat: TelegramChat;
  date: number;
  text?: string;
  caption?: string;
  document?: TelegramFileBase;
  video?: TelegramFileBase;
  audio?: TelegramFileBase;
  animation?: TelegramFileBase;
  voice?: TelegramFileBase;
  video_note?: TelegramFileBase;
  photo?: TelegramFileBase[];
}

export interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
}

export interface TelegramApiResult<T> {
  ok: boolean;
  result?: T;
  description?: string;
  error_code?: number;
}

function getApiBase(): string {
  const raw = (process.env.TELEGRAM_API_BASE || 'https://api.telegram.org').trim();
  return raw.replace(/\/+$/, '');
}

export class TelegramApiClient {
  private readonly token: string;

  constructor(token: string) {
    this.token = (token || '').trim();
  }

  private async request<T>(
    method: string,
    payload?: Record<string, unknown>,
    timeoutMs = 15_000,
    externalSignal?: AbortSignal
  ): Promise<TelegramApiResult<T>> {
    if (!this.token) {
      return { ok: false, description: 'Bot API token is missing.' };
    }

    if (externalSignal?.aborted) {
      return { ok: false, description: 'Request aborted.' };
    }

    const apiBase = getApiBase();
    const isCustomTestBase =
      process.env.NODE_ENV !== 'production' &&
      Boolean(process.env.TELEGRAM_API_BASE) &&
      apiBase !== 'https://api.telegram.org';

    try {
      const url = `${apiBase}/bot${encodeURIComponent(this.token)}/${method}`;
      const res = await safeServerFetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload || {}),
        timeoutMs,
        maxResponseBytes: 4 * 1024 * 1024,
        allowedHosts: isCustomTestBase ? undefined : ['api.telegram.org'],
        requireHttps: !isCustomTestBase,
        allowLoopbackOverride: isCustomTestBase,
        signal: externalSignal,
      });

      let data: TelegramApiResult<T>;
      try {
        data = JSON.parse(res.bodyText || '{}') as TelegramApiResult<T>;
      } catch {
        return {
          ok: false,
          error_code: res.status,
          description: `Telegram API returned non-JSON response (HTTP ${res.status}).`,
        };
      }

      if (!res.ok || !data.ok) {
        return {
          ok: false,
          error_code: data.error_code ?? res.status,
          description: data.description || `Telegram API error (HTTP ${res.status}).`,
        };
      }

      return data;
    } catch (err) {
      if (err instanceof SsrfBlockedError) {
        return {
          ok: false,
          description: 'Telegram API target rejected by server request security policy.',
        };
      }
      const isAbort = err instanceof Error && err.name === 'AbortError';
      if (isAbort && externalSignal?.aborted) {
        return { ok: false, description: 'Request aborted.' };
      }
      return {
        ok: false,
        description: isAbort
          ? `Telegram API request timed out (${method}).`
          : `Unable to reach Telegram API (${method}). Check network connectivity.`,
      };
    }
  }

  async getMe(): Promise<TelegramApiResult<TelegramUser>> {
    return this.request<TelegramUser>('getMe', {}, 12_000);
  }

  async getChat(chatId: string | number): Promise<TelegramApiResult<TelegramChat>> {
    return this.request<TelegramChat>('getChat', { chat_id: chatId }, 12_000);
  }

  async getChatMember(
    chatId: string | number,
    userId: number
  ): Promise<TelegramApiResult<{ status: string; user: TelegramUser }>> {
    return this.request<{ status: string; user: TelegramUser }>(
      'getChatMember',
      { chat_id: chatId, user_id: userId },
      12_000
    );
  }

  async sendMessage(
    chatId: string | number,
    text: string,
    extra?: { parse_mode?: 'HTML' | 'Markdown'; disable_web_page_preview?: boolean }
  ): Promise<TelegramApiResult<TelegramMessage>> {
    return this.request<TelegramMessage>('sendMessage', {
      chat_id: chatId,
      text,
      disable_web_page_preview: extra?.disable_web_page_preview ?? true,
      ...(extra?.parse_mode ? { parse_mode: extra.parse_mode } : {}),
    });
  }

  async forwardMessage(params: {
    chatId: string | number;
    fromChatId: string | number;
    messageId: number;
    disableNotification?: boolean;
  }): Promise<TelegramApiResult<TelegramMessage>> {
    return this.request<TelegramMessage>('forwardMessage', {
      chat_id: params.chatId,
      from_chat_id: params.fromChatId,
      message_id: params.messageId,
      ...(params.disableNotification ? { disable_notification: true } : {}),
    });
  }

  async deleteMessage(
    chatId: string | number,
    messageId: number
  ): Promise<TelegramApiResult<boolean>> {
    return this.request<boolean>(
      'deleteMessage',
      { chat_id: chatId, message_id: messageId },
      10_000
    );
  }

  async copyMessage(params: {
    chatId: string | number;
    fromChatId: string | number;
    messageId: number;
    protectContent?: boolean;
  }): Promise<TelegramApiResult<{ message_id: number }>> {
    return this.request<{ message_id: number }>('copyMessage', {
      chat_id: params.chatId,
      from_chat_id: params.fromChatId,
      message_id: params.messageId,
      ...(params.protectContent ? { protect_content: true } : {}),
    });
  }

  async getUpdates(params: {
    offset?: number;
    timeoutSec?: number;
    limit?: number;
    signal?: AbortSignal;
  }): Promise<TelegramApiResult<TelegramUpdate[]>> {
    const timeoutSec = params.timeoutSec ?? 25;
    return this.request<TelegramUpdate[]>(
      'getUpdates',
      {
        ...(params.offset !== undefined ? { offset: params.offset } : {}),
        timeout: timeoutSec,
        limit: params.limit ?? 50,
        allowed_updates: ['message'],
      },
      (timeoutSec + 10) * 1000,
      params.signal
    );
  }

  async setMyCommands(
    commands: { command: string; description: string }[]
  ): Promise<TelegramApiResult<boolean>> {
    return this.request<boolean>('setMyCommands', { commands }, 10_000);
  }
}
