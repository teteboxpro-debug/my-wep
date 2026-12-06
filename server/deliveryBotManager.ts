import {
  createRateLimiter,
  getPersistedOffset,
  handleBotUpdate,
  persistOffset,
} from '../bot/deliveryBot.ts';
import { TelegramApiClient } from '../bot/telegramClient.ts';
import {
  getDeliveryBotConfigInternal,
  updateDeliveryBotStatus,
} from './deliveryDb.ts';

export interface BotRuntimeStatus {
  running: boolean;
  generation: number;
  botUsername: string;
  botId: number | null;
  startedAt: string | null;
  lastPollOkAt: string | null;
  lastError: string | null;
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

/**
 * Singleton, duplicate-proof Delivery Bot lifecycle manager embedded in the website backend.
 *
 * Guarantees:
 * - At most ONE active polling loop exists at any time (monotonic generation guard + AbortController).
 * - Replacing the Delivery Bot Token stops the previous polling loop immediately before starting the new bot.
 * - Preserves all database records, delivery references, and registered admin authorization.
 */
class DeliveryBotManager {
  private generation = 0;
  private activeAbort: AbortController | null = null;
  private activeLoopPromise: Promise<void> | null = null;
  private activeTokenFingerprint = '';
  private running = false;
  private botUsername = '';
  private botId: number | null = null;
  private startedAt: string | null = null;
  private lastPollOkAt: string | null = null;
  private lastError: string | null = null;
  private transitionQueue: Promise<void> = Promise.resolve();
  private readonly allowRequest = createRateLimiter();

  getRuntimeStatus(): BotRuntimeStatus {
    return {
      running: this.running,
      generation: this.generation,
      botUsername: this.botUsername,
      botId: this.botId,
      startedAt: this.startedAt,
      lastPollOkAt: this.lastPollOkAt,
      lastError: this.lastError,
    };
  }

  /**
   * Serializes start/stop/restart calls so concurrent admin requests can never spawn duplicate bot loops.
   */
  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.transitionQueue.then(fn, fn);
    this.transitionQueue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  async startIfConfigured(): Promise<BotRuntimeStatus> {
    if (process.env.DISABLE_EMBEDDED_DELIVERY_BOT === '1') {
      return this.getRuntimeStatus();
    }
    return this.enqueue(async () => {
      const config = getDeliveryBotConfigInternal();
      if (!config || !config.botToken) {
        return this.getRuntimeStatus();
      }
      await this.startLocked(false);
      return this.getRuntimeStatus();
    });
  }

  /**
   * Stops any existing bot loop cleanly, then starts a fresh single polling loop with the new token.
   */
  async restartWithCurrentConfig(resetOffset = true): Promise<BotRuntimeStatus> {
    if (process.env.DISABLE_EMBEDDED_DELIVERY_BOT === '1') {
      return this.getRuntimeStatus();
    }
    return this.enqueue(async () => {
      await this.stopLocked();
      await this.startLocked(resetOffset);
      return this.getRuntimeStatus();
    });
  }

  async stop(): Promise<void> {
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
    this.activeTokenFingerprint = '';
  }

  private async startLocked(resetOffset: boolean): Promise<void> {
    const config = getDeliveryBotConfigInternal();
    if (!config || !config.botToken) {
      this.running = false;
      this.botUsername = '';
      this.botId = null;
      return;
    }

    const tokenFingerprint = `${config.botUsername}:${config.botToken.slice(0, 10)}:${config.botToken.slice(-6)}`;
    if (this.running && this.activeTokenFingerprint === tokenFingerprint && !resetOffset) {
      // Already running the exact same bot token — prevent duplicate instances!
      return;
    }

    // Always terminate any prior loop first
    await this.stopLocked();

    const myGen = ++this.generation;
    const abortController = new AbortController();
    this.activeAbort = abortController;
    this.activeTokenFingerprint = tokenFingerprint;

    const client = new TelegramApiClient(config.botToken);
    const me = await client.getMe();

    if (myGen !== this.generation || abortController.signal.aborted) {
      return;
    }

    if (!me.ok || !me.result || !me.result.is_bot) {
      this.running = false;
      this.lastError = me.description || 'Telegram rejected the configured bot token.';
      updateDeliveryBotStatus('ERROR', this.lastError);
      return;
    }

    this.running = true;
    this.botUsername = me.result.username || config.botUsername;
    this.botId = me.result.id;
    this.startedAt = new Date().toISOString();
    this.lastError = null;

    updateDeliveryBotStatus('CONNECTED', null, {
      username: this.botUsername,
      botId: this.botId,
    });

    await client.setMyCommands([
      { command: 'start', description: 'Receive purchased file or welcome message' },
      { command: 'help', description: 'Show usage instructions' },
      { command: 'status', description: 'Admin: View delivery bot status' },
      { command: 'admin', description: 'Admin: Manage delivery links' },
    ]);

    const initialOffset = resetOffset ? undefined : getPersistedOffset();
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
        signal,
      });

      if (myGen !== this.generation || signal.aborted) {
        break;
      }

      if (!res.ok) {
        this.lastError = res.description || 'Polling error from Telegram API.';
        // Conflict (409) means another process is polling the same token — back off cleanly
        const delayMs = res.error_code === 409 ? 10_000 : 5_000;
        await abortableSleep(delayMs, signal);
        continue;
      }

      this.lastPollOkAt = new Date().toISOString();
      this.lastError = null;

      const updates = res.result || [];
      if (updates.length === 0) continue;

      // Refresh live DB config (keeps registeredAdminTelegramId synced immediately)
      const liveConfig = getDeliveryBotConfigInternal();
      if (!liveConfig) break;

      for (const update of updates) {
        if (myGen !== this.generation || signal.aborted) break;
        offset = update.update_id + 1;
        persistOffset(offset);
        try {
          await handleBotUpdate(update, client, liveConfig, this.allowRequest);
        } catch (err) {
          this.lastError = err instanceof Error ? err.message : 'Unexpected update handler error';
        }
      }
    }

    if (myGen === this.generation) {
      this.running = false;
    }
  }
}

export const deliveryBotManager = new DeliveryBotManager();
