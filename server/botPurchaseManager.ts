import {
  createPackageBotRateLimiter,
  handlePackageBotUpdate,
} from '../bot/packageBot.ts';
import { TelegramApiClient, type TelegramUpdate } from '../bot/telegramClient.ts';
import {
  expireStaleBotReservations,
  getBotPurchasePersistedOffset,
  getBotPurchaseSettingsInternal,
  persistBotPurchaseOffset,
  updateBotPurchaseConnectionStatus,
} from './botPurchaseDb.ts';

export interface BotPurchaseRuntimeStatus {
  running: boolean;
  mode: 'DISABLED' | 'POLLING' | 'WEBHOOK';
  generation: number;
  botUsername: string;
  botId: number | null;
  startedAt: string | null;
  lastPollOkAt: string | null;
  lastError: string | null;
  lastSweepReleased: number;
}

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export function isEmbeddedPurchaseBotDisabled(
  env: NodeJS.ProcessEnv = process.env
): boolean {
  const raw = (env.DISABLE_EMBEDDED_PURCHASE_BOT ?? '').trim().toLowerCase();
  return raw === 'true' || raw === '1' || raw === 'yes' || raw === 'on';
}

/**
 * Singleton lifecycle & reservation-expiry manager for the Package Purchase Telegram Bot.
 * Runs completely independently from DeliveryBotManager so existing file delivery is untouched.
 */
class BotPurchaseManager {
  private generation = 0;
  private activeAbort: AbortController | null = null;
  private activeLoopPromise: Promise<void> | null = null;
  private activeTokenFingerprint = '';
  private sweepTimer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private mode: 'DISABLED' | 'POLLING' | 'WEBHOOK' = 'DISABLED';
  private botUsername = '';
  private botId: number | null = null;
  private startedAt: string | null = null;
  private lastPollOkAt: string | null = null;
  private lastError: string | null = null;
  private lastSweepReleased = 0;
  private transitionQueue: Promise<void> = Promise.resolve();
  private readonly allowRequest = createPackageBotRateLimiter();

  getRuntimeStatus(): BotPurchaseRuntimeStatus {
    return {
      running: this.running,
      mode: this.mode,
      generation: this.generation,
      botUsername: this.botUsername,
      botId: this.botId,
      startedAt: this.startedAt,
      lastPollOkAt: this.lastPollOkAt,
      lastError: this.lastError,
      lastSweepReleased: this.lastSweepReleased,
    };
  }

  private ensureSweepTimer(): void {
    if (this.sweepTimer) return;
    this.sweepTimer = setInterval(() => {
      try {
        const released = expireStaleBotReservations();
        if (released > 0) {
          this.lastSweepReleased += released;
        }
      } catch {
        // Best-effort periodic sweep
      }
    }, 30_000);
    this.sweepTimer.unref?.();
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.transitionQueue.then(fn, fn);
    this.transitionQueue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  async processWebhookUpdate(update: TelegramUpdate): Promise<void> {
    const { row, botToken } = getBotPurchaseSettingsInternal();
    if (row.bot_enabled !== 1 || !botToken) return;
    const client = new TelegramApiClient(botToken);
    await handlePackageBotUpdate(update, client, this.allowRequest);
  }

  async startIfConfigured(): Promise<BotPurchaseRuntimeStatus> {
    this.ensureSweepTimer();
    try {
      expireStaleBotReservations();
    } catch {
      // Ignore on boot
    }
    if (isEmbeddedPurchaseBotDisabled()) {
      return this.getRuntimeStatus();
    }
    return this.enqueue(async () => {
      const { row, botToken } = getBotPurchaseSettingsInternal();
      if (row.bot_enabled !== 1 || !botToken) {
        return this.getRuntimeStatus();
      }
      await this.startLocked(false);
      return this.getRuntimeStatus();
    });
  }

  async restartWithCurrentConfig(resetOffset = false): Promise<BotPurchaseRuntimeStatus> {
    this.ensureSweepTimer();
    if (isEmbeddedPurchaseBotDisabled()) {
      return this.enqueue(async () => {
        await this.stopLocked();
        return this.getRuntimeStatus();
      });
    }
    return this.enqueue(async () => {
      await this.stopLocked();
      await this.startLocked(resetOffset);
      return this.getRuntimeStatus();
    });
  }

  async stop(): Promise<void> {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
    await this.enqueue(async () => {
      await this.stopLocked();
    });
  }

  private async stopLocked(): Promise<void> {
    this.generation += 1;
    if (this.activeAbort) {
      this.activeAbort.abort();
      this.activeAbort = null;
    }
    if (this.activeLoopPromise) {
      await this.activeLoopPromise.catch(() => undefined);
      this.activeLoopPromise = null;
    }
    this.running = false;
    this.mode = 'DISABLED';
    this.activeTokenFingerprint = '';
  }

  private async startLocked(resetOffset: boolean): Promise<void> {
    const { row, botToken } = getBotPurchaseSettingsInternal();
    if (row.bot_enabled !== 1 || !botToken) {
      this.running = false;
      this.mode = 'DISABLED';
      this.botUsername = row.bot_username || '';
      this.botId = row.bot_id ? Number(row.bot_id) : null;
      return;
    }

    const tokenFingerprint = `${botToken.slice(0, 10)}:${botToken.slice(-6)}:wh=${row.webhook_enabled}`;
    if (this.running && this.activeTokenFingerprint === tokenFingerprint && !resetOffset) {
      return;
    }

    await this.stopLocked();

    const myGen = ++this.generation;
    const abortController = new AbortController();
    this.activeAbort = abortController;
    this.activeTokenFingerprint = tokenFingerprint;

    const client = new TelegramApiClient(botToken);
    const me = await client.getMe();

    if (myGen !== this.generation || abortController.signal.aborted) {
      return;
    }

    if (!me.ok || !me.result || !me.result.is_bot) {
      this.running = false;
      this.mode = 'DISABLED';
      this.lastError = me.description || 'Telegram rejected the configured bot token.';
      updateBotPurchaseConnectionStatus('ERROR', this.lastError);
      return;
    }

    this.botUsername = me.result.username || row.bot_username;
    this.botId = me.result.id;
    this.startedAt = new Date().toISOString();
    this.lastError = null;

    updateBotPurchaseConnectionStatus('CONNECTED', '', {
      username: this.botUsername,
      botId: this.botId,
    });

    await client.setMyCommands([
      { command: 'start', description: 'Browse & buy package codes' },
      { command: 'menu', description: 'Open main package store menu' },
      { command: 'orders', description: 'View my orders & delivered codes' },
      { command: 'help', description: 'How to pay & verify transfers' },
    ]);

    if (row.webhook_enabled === 1) {
      // Webhook mode: Telegram pushes to POST /api/bot-purchase/webhook; skip polling
      this.running = true;
      this.mode = 'WEBHOOK';
      return;
    }

    this.running = true;
    this.mode = 'POLLING';
    const initialOffset = resetOffset ? undefined : getBotPurchasePersistedOffset();
    this.activeLoopPromise = this.runPollingLoop(
      myGen,
      client,
      abortController.signal,
      initialOffset
    );
  }

  private async runPollingLoop(
    myGen: number,
    client: TelegramApiClient,
    signal: AbortSignal,
    initialOffset?: number
  ): Promise<void> {
    let offset = initialOffset;

    while (myGen === this.generation && !signal.aborted) {
      const res = await client.getUpdates({
        offset,
        timeoutSec: 20,
        limit: 50,
        allowedUpdates: ['message', 'callback_query', 'pre_checkout_query'],
        signal,
      });

      if (myGen !== this.generation || signal.aborted) break;

      if (!res.ok) {
        this.lastError = res.description || 'Telegram polling error.';
        const delayMs = res.error_code === 409 ? 10_000 : 5_000;
        await abortableSleep(delayMs, signal);
        continue;
      }

      this.lastPollOkAt = new Date().toISOString();
      this.lastError = null;

      const updates = res.result || [];
      if (updates.length === 0) continue;

      const live = getBotPurchaseSettingsInternal();
      if (live.row.bot_enabled !== 1 || live.row.webhook_enabled === 1 || !live.botToken) {
        break;
      }

      for (const update of updates) {
        if (myGen !== this.generation || signal.aborted) break;
        offset = update.update_id + 1;
        persistBotPurchaseOffset(offset);
        try {
          await handlePackageBotUpdate(update, client, this.allowRequest);
        } catch (err) {
          this.lastError = err instanceof Error ? err.message : 'Package Bot update error.';
        }
      }
    }

    if (myGen === this.generation) {
      this.running = false;
      if (this.mode === 'POLLING') {
        this.mode = 'DISABLED';
      }
    }
  }
}

export const botPurchaseManager = new BotPurchaseManager();
