import { safeServerFetch, timingSafeEqualStr } from './security.ts';

export const ACCESS_FEE_STARS = 200;
export const STARS_CURRENCY = 'XTR';

export function isTelegramConfigured(): boolean {
  return Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_BOT_TOKEN.trim());
}

export function verifyWebhookSecret(headerValue: string | undefined): boolean {
  const expected = (process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
  if (!expected) {
    // Require webhook secret to be configured in server env for webhook verification
    return false;
  }
  if (!headerValue) return false;
  return timingSafeEqualStr(headerValue, expected);
}

export async function createTelegramStarsInvoiceLink(params: {
  payload: string;
  username: string;
}): Promise<{ ok: true; invoiceUrl: string } | { ok: false; error: string; configured: boolean }> {
  const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  if (!token) {
    return {
      ok: false,
      configured: false,
      error:
        'Telegram Stars payment bot is not configured on the server yet. Administrator must set TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET.',
    };
  }

  try {
    const response = await safeServerFetch(
      `https://api.telegram.org/bot${encodeURIComponent(token)}/createInvoiceLink`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        allowedHosts: ['api.telegram.org'],
        requireHttps: true,
        timeoutMs: 12_000,
        body: JSON.stringify({
          title: 'ETEBOX VIP FOR MOVIES — Access Request',
          description: `VIP access registration fee (${ACCESS_FEE_STARS} Telegram Stars) for ${params.username}`,
          payload: params.payload,
          provider_token: '', // Required empty string for Telegram Stars (XTR)
          currency: STARS_CURRENCY,
          prices: [{ label: 'VIP Access Request (200 Stars)', amount: ACCESS_FEE_STARS }],
        }),
      }
    );

    const data = JSON.parse(response.bodyText || '{}') as {
      ok?: boolean;
      result?: string;
      description?: string;
    };

    if (!response.ok || !data.ok || !data.result) {
      return {
        ok: false,
        configured: true,
        error: data.description || 'Failed to create Telegram Stars invoice.',
      };
    }

    return { ok: true, invoiceUrl: data.result };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      error: err instanceof Error ? err.message : 'Unable to reach Telegram Bot API.',
    };
  }
}

export async function answerPreCheckoutQuery(
  preCheckoutQueryId: string,
  ok: boolean,
  errorMessage?: string
): Promise<void> {
  const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  if (!token) return;

  await safeServerFetch(
    `https://api.telegram.org/bot${encodeURIComponent(token)}/answerPreCheckoutQuery`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      allowedHosts: ['api.telegram.org'],
      requireHttps: true,
      timeoutMs: 10_000,
      body: JSON.stringify({
        pre_checkout_query_id: preCheckoutQueryId,
        ok,
        ...(ok ? {} : { error_message: errorMessage || 'Payment validation failed.' }),
      }),
    }
  );
}
