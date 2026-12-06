import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  Wifi,
} from 'lucide-react';
import { apiRequest } from '../api';

interface DeliveryBotSettingsData {
  botUsername: string;
  botId: string;
  hasToken: boolean;
  tokenHint: string;
  connectionStatus: 'NOT_CONFIGURED' | 'CONNECTED' | 'ERROR';
  lastVerifiedAt: string | null;
  lastError: string | null;
  adminRegistered: boolean;
  adminRegisteredAt: string | null;
  updatedAt: string | null;
}

interface BotRuntimeStatus {
  running: boolean;
  generation: number;
  botUsername: string;
  botId: number | null;
  startedAt: string | null;
  lastPollOkAt: string | null;
  lastError: string | null;
}

interface DeliveryStats {
  totalReferences: number;
  activeReferences: number;
  totalDeliveries: number;
}

interface AccessWarning {
  chatIndex: number;
  reason: string;
}

export function AdminDeliveryBotPanel() {
  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<DeliveryBotSettingsData | null>(null);
  const [runtime, setRuntime] = useState<BotRuntimeStatus | null>(null);
  const [stats, setStats] = useState<DeliveryStats>({
    totalReferences: 0,
    activeReferences: 0,
    totalDeliveries: 0,
  });

  // Single configuration input: DELIVERY BOT TOKEN (always blank on load, never exposes stored secret)
  const [botToken, setBotToken] = useState('');
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);
  const [accessWarnings, setAccessWarnings] = useState<AccessWarning[]>([]);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        settings: DeliveryBotSettingsData;
        runtime: BotRuntimeStatus;
        stats: DeliveryStats;
      }>('/api/admin/delivery-bot/settings');
      setSettings(res.settings);
      setRuntime(res.runtime);
      setStats(res.stats);
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to load Delivery Bot settings.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleCheckConnection() {
    setBanner(null);
    setAccessWarnings([]);
    setChecking(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        settings: DeliveryBotSettingsData;
        runtime: BotRuntimeStatus;
        stats: DeliveryStats;
        accessWarnings?: AccessWarning[];
      }>('/api/admin/delivery-bot/check', { method: 'POST' });
      setSettings(res.settings);
      setRuntime(res.runtime);
      setStats(res.stats);
      setAccessWarnings(res.accessWarnings || []);
      setBanner({
        type: 'ok',
        text: `Delivery Bot @${res.settings.botUsername} is connected and working.`,
      });
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Delivery Bot connection check failed.',
      });
      await loadData();
    } finally {
      setChecking(false);
    }
  }

  async function handleSaveToken(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = botToken.trim();
    if (!trimmed) {
      setBanner({ type: 'err', text: 'Please paste a valid Telegram Bot Token.' });
      return;
    }

    setBanner(null);
    setAccessWarnings([]);
    setSaving(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        settings: DeliveryBotSettingsData;
        runtime: BotRuntimeStatus;
        stats: DeliveryStats;
        accessWarnings?: AccessWarning[];
      }>('/api/admin/delivery-bot/settings', {
        method: 'PUT',
        body: { botToken: trimmed },
      });
      setSettings(res.settings);
      setRuntime(res.runtime);
      setStats(res.stats);
      setAccessWarnings(res.accessWarnings || []);
      setBotToken(''); // Clear plaintext input immediately after saving
      setBanner({
        type: 'ok',
        text: `Token saved! Delivery Bot @${res.settings.botUsername} is connected and working. All existing products, short links, and administrator authorization were preserved.`,
      });
    } catch (err) {
      setBanner({
        type: 'err',
        text:
          err instanceof Error
            ? err.message
            : 'Unable to verify token. Previous bot configuration was preserved.',
      });
    } finally {
      setSaving(false);
    }
  }

  const isConnected = settings?.connectionStatus === 'CONNECTED' && Boolean(settings.hasToken);
  const isError = settings?.connectionStatus === 'ERROR';

  const statusBadge = isConnected
    ? {
        label: runtime?.running ? 'CONNECTED & WORKING' : 'CONNECTED',
        cls: 'bg-emerald-100 text-emerald-800 border-emerald-200',
      }
    : isError
    ? {
        label: 'CONNECTION ERROR',
        cls: 'bg-red-100 text-red-800 border-red-200',
      }
    : {
        label: 'NOT CONFIGURED',
        cls: 'bg-amber-100 text-amber-800 border-amber-200',
      };

  return (
    <div className="space-y-6 max-w-2xl">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#7A5B11] flex items-center gap-2.5">
            <Bot className="w-6 h-6 text-[#1D4ED8]" />
            <span>DELIVERY BOT SETTINGS</span>
          </h1>
          <p className="mt-1 text-xs text-[#9A7B2C]">
            Connect or replace your Telegram Delivery Bot by saving its Bot Token below. Changing
            the token automatically restarts the bot while preserving all products, short links,
            and your Telegram administrator authorization.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleCheckConnection()}
          disabled={loading || checking || saving || !settings?.hasToken}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#E8DFC8] text-[#7A5B11] hover:bg-[#FAF7F0] disabled:opacity-50 text-xs font-semibold cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${checking || loading ? 'animate-spin' : ''}`} />
          <span>{checking ? 'Checking...' : 'Check Status'}</span>
        </button>
      </div>

      {/* Live Bot Connection Status Card */}
      <div className="bg-white border border-[#E8DFC8] rounded-xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <p className="text-[11px] font-bold uppercase tracking-wide text-[#9A7B2C]">
              Bot Status
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-bold ${statusBadge.cls}`}
              >
                <Wifi className="w-3.5 h-3.5" />
                <span>{statusBadge.label}</span>
              </span>
              {settings?.botUsername && (
                <span className="font-mono-tabular text-sm font-bold text-[#5F4509]">
                  @{settings.botUsername}
                </span>
              )}
            </div>
          </div>

          <div className="text-start sm:text-end text-xs text-[#8C6D1F] space-y-0.5">
            <p className="font-semibold">
              Telegram Admin:{' '}
              <span
                className={
                  settings?.adminRegistered ? 'text-emerald-700 font-bold' : 'text-amber-700 font-bold'
                }
              >
                {settings?.adminRegistered ? 'Registered' : 'Not Registered Yet'}
              </span>
            </p>
            <p className="text-[11px] text-[#9A7B2C] font-mono-tabular">
              {stats.activeReferences} active links · {stats.totalDeliveries} deliveries
            </p>
          </div>
        </div>

        {(settings?.lastVerifiedAt || settings?.lastError || runtime?.lastError) && (
          <div className="pt-2.5 border-t border-[#EFE7D4] text-[11px] space-y-1">
            {settings?.lastVerifiedAt && (
              <p className="text-[#9A7B2C] font-mono-tabular">
                Last verified: {new Date(settings.lastVerifiedAt).toLocaleString()}
              </p>
            )}
            {(settings?.lastError || runtime?.lastError) && (
              <p className="text-red-700 font-semibold">
                {settings?.lastError || runtime?.lastError}
              </p>
            )}
          </div>
        )}
      </div>

      {banner && (
        <div
          className={`p-4 rounded-xl border text-xs sm:text-sm font-semibold flex items-start gap-2.5 ${
            banner.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-800'
          }`}
        >
          {banner.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
          )}
          <span>{banner.text}</span>
        </div>
      )}

      {accessWarnings.length > 0 && (
        <div className="p-4 rounded-xl border border-amber-300 bg-amber-50 text-amber-950 text-xs space-y-2">
          <div className="flex items-center gap-2 font-bold">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>Storage Channel / Group Access Attention Required</span>
          </div>
          <p>
            Your new Delivery Bot is connected, and all existing short links were preserved.
            However, the new bot cannot currently access one or more existing storage chats:
          </p>
          <ul className="list-disc ps-5 space-y-1">
            {accessWarnings.map((w) => (
              <li key={w.chatIndex}>{w.reason}</li>
            ))}
          </ul>
          <p className="font-semibold">
            Add @{settings?.botUsername} as an Administrator in your storage channel and group to
            restore full file delivery.
          </p>
        </div>
      )}

      {/* Single-Field DELIVERY BOT TOKEN Form */}
      <form
        onSubmit={handleSaveToken}
        className="bg-white border border-[#E8DFC8] rounded-xl p-5 sm:p-6 space-y-4"
      >
        <div>
          <label
            htmlFor="delivery-bot-token-input"
            className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-[#7A5B11] mb-2"
          >
            <KeyRound className="w-3.5 h-3.5 text-[#1D4ED8]" />
            <span>DELIVERY BOT TOKEN</span>
            {settings?.hasToken && settings.tokenHint && (
              <span className="ms-1 normal-case font-semibold text-emerald-700">
                (Saved: {settings.tokenHint})
              </span>
            )}
          </label>
          <input
            id="delivery-bot-token-input"
            type="password"
            value={botToken}
            onChange={(e) => setBotToken(e.target.value)}
            placeholder={
              settings?.hasToken
                ? 'Paste a new Telegram Bot Token to replace the current bot'
                : 'Paste your Telegram Bot Token from @BotFather'
            }
            autoComplete="new-password"
            spellCheck={false}
            className="w-full px-3.5 py-2.5 text-sm font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
          />
          <p className="mt-1.5 text-[11px] text-[#9A7B2C]">
            Stored encrypted on the server and never exposed publicly. Updating the token stops the
            previous bot and starts the new bot automatically.
          </p>
        </div>

        <button
          type="submit"
          disabled={saving || !botToken.trim()}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 text-white text-xs sm:text-sm font-bold uppercase tracking-wide cursor-pointer"
        >
          <ShieldCheck className="w-4 h-4" />
          <span>
            {saving
              ? 'VERIFYING & CONNECTING...'
              : settings?.hasToken
              ? 'Update Token'
              : 'Save Token'}
          </span>
        </button>
      </form>

      {/* Brief Workflow Reminder */}
      <div className="bg-[#FCFBF7] border border-[#E8DFC8] rounded-xl p-4 text-xs text-[#8C6D1F] space-y-1.5">
        <p className="font-bold text-[#7A5B11]">Quick Setup Steps:</p>
        <ol className="list-decimal ps-5 space-y-1 leading-relaxed">
          <li>Add your Delivery Bot as an Administrator in your storage channel and/or group.</li>
          <li>Register your Telegram account once with the Delivery Bot using your admin command.</li>
          <li>
            Copy any file message link from your channel or group and send it directly to the bot —
            it will reply immediately with a permanent short delivery link to paste into any
            product&apos;s Download Link field.
          </li>
        </ol>
      </div>
    </div>
  );
}
