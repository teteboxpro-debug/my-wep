import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Coins,
  KeyRound,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Wand2,
  Webhook,
  Wifi,
  X,
} from 'lucide-react';
import { ApiError, apiRequest } from '../api';
import type { Language } from '../types';

interface BotPurchaseSettingsData {
  bot_enabled: boolean;
  has_bot_token: boolean;
  bot_token_hint: string;
  bot_username: string;
  bot_id: string;
  connection_status: 'NOT_CONFIGURED' | 'CONNECTED' | 'ERROR';
  webhook_enabled: boolean;
  webhook_url: string;
  has_webhook_secret: boolean;
  webhook_secret_hint: string;
  last_connected_at: string | null;
  last_error: string;
  stars_packages_enabled: boolean;
  usdt_packages_enabled: boolean;
  gram_packages_enabled: boolean;
  vip_access_enabled: boolean;
  telegram_stars_payment_enabled: boolean;
  usdt_payment_enabled: boolean;
  gram_payment_enabled: boolean;
  support_url: string;
  primary_admin_telegram_id: string;
  primary_admin_username: string;
  primary_admin_registered_at: string | null;
  admin_registration_locked: boolean;
  has_admin_activation_code: boolean;
  updated_at: string;
}

interface BotAdminSecurityEventData {
  id: number;
  telegram_user_id: string;
  telegram_username: string;
  event_type: string;
  details: string;
  created_at: string;
}

interface BotPurchaseRuntimeData {
  running: boolean;
  mode: 'DISABLED' | 'POLLING' | 'WEBHOOK';
  botUsername: string;
  botId: number | null;
  lastPollOkAt: string | null;
  lastError: string | null;
  lastSweepReleased: number;
}

interface BotPackageOrderData {
  id: number;
  order_uid: string;
  telegram_user_id: string;
  telegram_username: string;
  telegram_chat_id: string;
  category: 'STARS' | 'USDT' | 'GRAM' | 'VIP_ACCESS';
  section: 'STARS' | 'USDT' | 'VIP_ACCESS';
  package_ref_key: string;
  package_label_snapshot: string;
  payment_method: 'TELEGRAM_STARS' | 'USDT_TRC20' | 'GRAM_TON';
  currency: 'XTR' | 'USDT' | 'GRAM';
  usd_amount: number;
  expected_stars_amount: number;
  expected_amount_display: string;
  receiving_wallet_address: string;
  payment_memo: string;
  reserved_code_snapshot: string;
  reservation_status: string;
  payment_status: string;
  delivery_status: string;
  telegram_payment_charge_id: string;
  verified_tx_hash: string;
  received_amount_display: string;
  confirmations: number;
  verification_note: string;
  expires_at: string;
  paid_at: string | null;
  delivered_at: string | null;
  created_at: string;
}

interface BotOrderEventData {
  id: number;
  event_type: string;
  actor: string;
  details: string;
  created_at: string;
}

function generateWebhookSecret(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';
  const arr = new Uint8Array(36);
  window.crypto.getRandomValues(arr);
  let out = '';
  for (let i = 0; i < arr.length; i++) {
    out += chars[arr[i] % chars.length];
  }
  return out;
}

function paymentStatusBadgeClass(status: string): string {
  switch (status) {
    case 'CONFIRMED':
      return 'bg-emerald-100 text-emerald-800 border-emerald-200';
    case 'PENDING':
      return 'bg-sky-100 text-sky-800 border-sky-200';
    case 'MANUAL_REVIEW':
    case 'UNDERPAID':
    case 'OVERPAID':
      return 'bg-amber-100 text-amber-800 border-amber-200';
    default:
      return 'bg-red-100 text-red-700 border-red-200';
  }
}

export function AdminBotPurchasePanel({
  mode,
  lang = 'en',
}: {
  mode: 'settings' | 'orders';
  lang?: Language;
}) {
  const isAr = lang === 'ar';
  const tr = useCallback((en: string, ar: string) => (isAr ? ar : en), [isAr]);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Settings state
  const [settings, setSettings] = useState<BotPurchaseSettingsData | null>(null);
  const [runtime, setRuntime] = useState<BotPurchaseRuntimeData | null>(null);
  const [inventorySummary, setInventorySummary] = useState({
    starsAvailable: 0,
    usdtGramAvailable: 0,
    vipAvailable: 0,
  });
  const [orderStats, setOrderStats] = useState({
    total: 0,
    pending: 0,
    delivered: 0,
    attention: 0,
  });

  const [botEnabled, setBotEnabled] = useState(false);
  const [botTokenInput, setBotTokenInput] = useState('');
  const [webhookEnabled, setWebhookEnabled] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [webhookSecretInput, setWebhookSecretInput] = useState('');
  const [supportUrl, setSupportUrl] = useState('');
  const [starsPkgEnabled, setStarsPkgEnabled] = useState(true);
  const [usdtPkgEnabled, setUsdtPkgEnabled] = useState(true);
  const [gramPkgEnabled, setGramPkgEnabled] = useState(true);
  const [vipAccessEnabled, setVipAccessEnabled] = useState(true);
  const [payStarsEnabled, setPayStarsEnabled] = useState(true);
  const [payUsdtEnabled, setPayUsdtEnabled] = useState(true);
  const [payGramEnabled, setPayGramEnabled] = useState(true);

  // Orders state
  const [orders, setOrders] = useState<BotPackageOrderData[]>([]);
  const [searchQ, setSearchQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [methodFilter, setMethodFilter] = useState('ALL');
  const [inspectedOrder, setInspectedOrder] = useState<BotPackageOrderData | null>(null);
  const [inspectedEvents, setInspectedEvents] = useState<BotOrderEventData[]>([]);
  const [reverifyTxInput, setReverifyTxInput] = useState('');
  const [resolveNoteInput, setResolveNoteInput] = useState('');

  // Bot Admin Auth & Security state
  const [adminSecurityEvents, setAdminSecurityEvents] = useState<BotAdminSecurityEventData[]>([]);
  const [newActivationCode, setNewActivationCode] = useState('');
  const [confirmResetPrimary, setConfirmResetPrimary] = useState(false);

  // Re-auth prompt state
  const [reauthPrompt, setReauthPrompt] = useState<{
    pendingFn: (confirmPassword: string, totpCode: string) => Promise<void>;
    totpRequired?: boolean;
    errorText?: string;
  } | null>(null);
  const [reauthPasswordInput, setReauthPasswordInput] = useState('');
  const [reauthTotpInput, setReauthTotpInput] = useState('');

  const notify = useCallback((type: 'ok' | 'err', text: string) => {
    setBanner({ type, text });
    window.setTimeout(() => {
      setBanner((prev) => (prev?.text === text ? null : prev));
    }, 6500);
  }, []);

  const syncSettingsFields = (s: BotPurchaseSettingsData) => {
    setSettings(s);
    setBotEnabled(s.bot_enabled);
    setWebhookEnabled(s.webhook_enabled);
    setWebhookUrl(s.webhook_url || '');
    setSupportUrl(s.support_url || '');
    setStarsPkgEnabled(s.stars_packages_enabled);
    setUsdtPkgEnabled(s.usdt_packages_enabled);
    setGramPkgEnabled(s.gram_packages_enabled);
    setVipAccessEnabled(s.vip_access_enabled);
    setPayStarsEnabled(s.telegram_stars_payment_enabled);
    setPayUsdtEnabled(s.usdt_payment_enabled);
    setPayGramEnabled(s.gram_payment_enabled);
  };

  const loadData = useCallback(async () => {
    try {
      const ov = await apiRequest<{
        ok: boolean;
        settings: BotPurchaseSettingsData;
        runtime: BotPurchaseRuntimeData;
        inventorySummary: { starsAvailable: number; usdtGramAvailable: number; vipAvailable: number };
        orderStats: { total: number; pending: number; delivered: number; attention: number };
        adminSecurityEvents?: BotAdminSecurityEventData[];
      }>('/api/admin/bot-purchase/overview');
      syncSettingsFields(ov.settings);
      setRuntime(ov.runtime);
      setInventorySummary(ov.inventorySummary);
      setOrderStats(ov.orderStats);
      setAdminSecurityEvents(ov.adminSecurityEvents || []);

      if (mode === 'orders') {
        const qs = new URLSearchParams();
        if (statusFilter !== 'ALL') qs.set('status', statusFilter);
        if (methodFilter !== 'ALL') qs.set('paymentMethod', methodFilter);
        if (searchQ.trim()) qs.set('q', searchQ.trim());
        const ordRes = await apiRequest<{ ok: boolean; orders: BotPackageOrderData[] }>(
          `/api/admin/bot-purchase/orders?${qs.toString()}`
        );
        setOrders(ordRes.orders || []);
      }
    } catch (err) {
      notify(
        'err',
        err instanceof Error ? err.message : tr('Failed to load Telegram Bot data.', 'فشل تحميل بيانات البوت.')
      );
    } finally {
      setLoading(false);
    }
  }, [methodFilter, mode, notify, searchQ, statusFilter, tr]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function saveSettings(
    opts?: { clearToken?: boolean; clearWebhookSecret?: boolean },
    confirmPassword?: string,
    totpCode?: string
  ) {
    setBusy(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        settings: BotPurchaseSettingsData;
        runtime: BotPurchaseRuntimeData;
      }>('/api/admin/bot-purchase/settings', {
        method: 'PUT',
        body: {
          bot_enabled: botEnabled,
          ...(botTokenInput.trim() ? { bot_token: botTokenInput.trim() } : {}),
          ...(opts?.clearToken ? { clear_bot_token: true } : {}),
          webhook_enabled: webhookEnabled,
          webhook_url: webhookUrl.trim(),
          ...(webhookSecretInput.trim() ? { webhook_secret: webhookSecretInput.trim() } : {}),
          ...(opts?.clearWebhookSecret ? { clear_webhook_secret: true } : {}),
          stars_packages_enabled: starsPkgEnabled,
          usdt_packages_enabled: usdtPkgEnabled,
          gram_packages_enabled: gramPkgEnabled,
          vip_access_enabled: vipAccessEnabled,
          telegram_stars_payment_enabled: payStarsEnabled,
          usdt_payment_enabled: payUsdtEnabled,
          gram_payment_enabled: payGramEnabled,
          support_url: supportUrl.trim(),
          ...(confirmPassword ? { confirmPassword } : {}),
          ...(totpCode ? { totpCode } : {}),
        },
      });
      syncSettingsFields(res.settings);
      setRuntime(res.runtime);
      setBotTokenInput('');
      setWebhookSecretInput('');
      setReauthPrompt(null);
      setReauthPasswordInput('');
      setReauthTotpInput('');
      notify(
        'ok',
        tr(
          'Telegram Bot Package Purchase settings saved.',
          'تم حفظ إعدادات بوت شراء الباقات.'
        )
      );
      await loadData();
    } catch (err) {
      if (err instanceof ApiError && err.data?.reauthRequired) {
        setReauthPrompt({
          pendingFn: (pwd, totp) => saveSettings(opts, pwd, totp),
          totpRequired: Boolean(err.data?.totpRequired),
          errorText: confirmPassword ? err.message : undefined,
        });
      } else {
        notify('err', err instanceof Error ? err.message : 'Failed to save bot settings.');
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateAdminSecurity(
    opts: { newActivationCode?: string; resetPrimaryAdmin?: boolean },
    confirmPassword?: string,
    totpCode?: string
  ) {
    const cleanCode = (opts.newActivationCode || '').trim();
    if (!opts.resetPrimaryAdmin && !cleanCode) {
      notify(
        'err',
        tr(
          'Enter a new activation code (6-64 characters, no spaces).',
          'أدخل رمز تفعيل جديداً (6 إلى 64 حرفاً بدون مسافات).'
        )
      );
      return;
    }

    setBusy(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        settings: BotPurchaseSettingsData;
        runtime: BotPurchaseRuntimeData;
        adminSecurityEvents: BotAdminSecurityEventData[];
      }>('/api/admin/bot-purchase/admin-security', {
        method: 'PUT',
        body: {
          ...(cleanCode ? { new_activation_code: cleanCode } : {}),
          ...(opts.resetPrimaryAdmin ? { reset_primary_admin: true } : {}),
          ...(confirmPassword ? { confirmPassword } : {}),
          ...(totpCode ? { totpCode } : {}),
        },
      });
      syncSettingsFields(res.settings);
      setRuntime(res.runtime);
      setAdminSecurityEvents(res.adminSecurityEvents || []);
      setNewActivationCode('');
      setConfirmResetPrimary(false);
      setReauthPrompt(null);
      setReauthPasswordInput('');
      setReauthTotpInput('');
      notify(
        'ok',
        opts.resetPrimaryAdmin
          ? tr(
              'Primary Telegram Bot administrator registration has been unlocked.',
              'تم إلغاء قفل تسجيل المشرف الرئيسي للبوت بنجاح.'
            )
          : tr(
              'Bot admin activation code updated securely.',
              'تم تحديث رمز تفعيل مشرف البوت بأمان.'
            )
      );
    } catch (err) {
      if (err instanceof ApiError && err.data?.reauthRequired) {
        setReauthPrompt({
          pendingFn: (pwd, totp) => handleUpdateAdminSecurity(opts, pwd, totp),
          totpRequired: Boolean(err.data?.totpRequired),
          errorText: confirmPassword ? err.message : undefined,
        });
      } else {
        notify(
          'err',
          err instanceof Error
            ? err.message
            : tr('Failed to update Bot Admin security settings.', 'فشل تحديث إعدادات أمان مشرف البوت.')
        );
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleTestConnection() {
    setBusy(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        connected: boolean;
        message: string;
        settings: BotPurchaseSettingsData;
        runtime: BotPurchaseRuntimeData;
      }>('/api/admin/bot-purchase/test-connection', { method: 'POST' });
      syncSettingsFields(res.settings);
      setRuntime(res.runtime);
      notify(res.connected ? 'ok' : 'err', res.message);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Connection test failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSyncWebhook() {
    setBusy(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        message: string;
        settings: BotPurchaseSettingsData;
        runtime: BotPurchaseRuntimeData;
      }>('/api/admin/bot-purchase/sync-webhook', { method: 'POST' });
      syncSettingsFields(res.settings);
      setRuntime(res.runtime);
      notify('ok', res.message);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Webhook sync failed.');
    } finally {
      setBusy(false);
    }
  }

  async function openOrderInspect(order: BotPackageOrderData) {
    setInspectedOrder(order);
    setReverifyTxInput(order.verified_tx_hash || '');
    setResolveNoteInput('');
    setInspectedEvents([]);
    try {
      const detail = await apiRequest<{
        ok: boolean;
        order: BotPackageOrderData;
        events: BotOrderEventData[];
      }>(`/api/admin/bot-purchase/orders/${encodeURIComponent(order.order_uid)}`);
      setInspectedOrder(detail.order);
      setInspectedEvents(detail.events || []);
    } catch {
      // Keep snapshot if detail fails
    }
  }

  async function handleReverifyOrder(orderUid: string) {
    setBusy(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        verified: boolean;
        message: string;
        order: BotPackageOrderData;
        events: BotOrderEventData[];
      }>(`/api/admin/bot-purchase/orders/${encodeURIComponent(orderUid)}/reverify`, {
        method: 'POST',
        body: reverifyTxInput.trim() ? { txHash: reverifyTxInput.trim() } : {},
      });
      setInspectedOrder(res.order);
      setInspectedEvents(res.events || []);
      notify(res.verified ? 'ok' : 'err', res.message);
      await loadData();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRetryDelivery(orderUid: string) {
    setBusy(true);
    try {
      const res = await apiRequest<{ ok: boolean; message: string }>(
        `/api/admin/bot-purchase/orders/${encodeURIComponent(orderUid)}/retry-delivery`,
        { method: 'POST' }
      );
      notify('ok', res.message);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Retry delivery failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleResolveOrder(
    orderUid: string,
    action: 'DELIVER_VERIFIED_CODE' | 'MARK_FAILED_RELEASE_STOCK',
    confirmPassword?: string,
    totpCode?: string
  ) {
    if (!resolveNoteInput.trim() || resolveNoteInput.trim().length < 3) {
      notify('err', tr('Please enter an audit note (at least 3 characters).', 'أدخل ملاحظة تدقيق (3 أحرف على الأقل).'));
      return;
    }
    setBusy(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        order: BotPackageOrderData;
        events: BotOrderEventData[];
      }>(`/api/admin/bot-purchase/orders/${encodeURIComponent(orderUid)}/resolve`, {
        method: 'POST',
        body: {
          action,
          note: resolveNoteInput.trim(),
          ...(confirmPassword ? { confirmPassword } : {}),
          ...(totpCode ? { totpCode } : {}),
        },
      });
      setInspectedOrder(res.order);
      setInspectedEvents(res.events || []);
      setResolveNoteInput('');
      setReauthPrompt(null);
      setReauthPasswordInput('');
      setReauthTotpInput('');
      notify('ok', `Order ${res.order.order_uid} resolved (${res.order.payment_status}).`);
      await loadData();
    } catch (err) {
      if (err instanceof ApiError && err.data?.reauthRequired) {
        setReauthPrompt({
          pendingFn: (pwd, totp) => handleResolveOrder(orderUid, action, pwd, totp),
          totpRequired: Boolean(err.data?.totpRequired),
          errorText: confirmPassword ? err.message : undefined,
        });
      } else {
        notify('err', err instanceof Error ? err.message : 'Failed to resolve order.');
      }
    } finally {
      setBusy(false);
    }
  }

  if (loading && !settings) {
    return (
      <div className="p-8 text-center text-sm font-semibold text-[#8C6D1F]">
        {tr('Loading Telegram Bot Package Purchase...', 'جارٍ تحميل إعدادات بوت الباقات...')}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#7A5B11] flex items-center gap-2.5">
            {mode === 'settings' ? (
              <Bot className="w-6 h-6 text-[#1D4ED8]" />
            ) : (
              <Coins className="w-6 h-6 text-[#C69316]" />
            )}
            <span>
              {mode === 'settings'
                ? tr('TELEGRAM BOT PACKAGE PURCHASE SETTINGS', 'إعدادات بوت شراء الباقات عبر تيليجرام')
                : tr('BOT PURCHASE ORDERS', 'طلبات الشراء عبر البوت')}
            </span>
          </h1>
          <p className="text-xs text-[#9A7B2C] mt-1">
            {mode === 'settings'
              ? tr(
                  'Configure an optional dedicated Telegram bot sharing the exact Package Codes inventory across Stars, USDT, GRAM, and VIP Access.',
                  'إعداد بوت تيليجرام اختياري مرتبط مباشرة بنفس مخزون أكواد الباقات والأسعار والمحافظ.'
                )
              : tr(
                  'Inspect Telegram Bot package reservations, Stars/USDT/GRAM verifications, automatic deliveries, and manual resolutions.',
                  'متابعة طلبات الشراء عبر البوت، حالات الدفع والتحقق، والتسليم التلقائي أو المعالجة اليدوية.'
                )}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          disabled={busy}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#DFD2B2] bg-white hover:bg-[#FCFBF7] text-xs font-bold text-[#7A5B11] self-start cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
          <span>{tr('Refresh', 'تحديث')}</span>
        </button>
      </div>

      {banner && (
        <div
          className={`p-3.5 rounded-lg border text-xs sm:text-sm font-semibold flex items-center justify-between gap-4 ${
            banner.type === 'ok'
              ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
              : 'border-red-300 bg-red-50 text-red-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {banner.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
            )}
            <span>{banner.text}</span>
          </div>
          <button type="button" onClick={() => setBanner(null)} className="p-1 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white border border-[#E8DFC8] rounded-xl p-3.5">
          <div className="text-[11px] font-bold uppercase text-[#9A7B2C]">Bot Status</div>
          <div className="mt-1 flex items-center gap-1.5">
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold border ${
                settings?.connection_status === 'CONNECTED' && settings?.bot_enabled
                  ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                  : settings?.connection_status === 'ERROR'
                  ? 'bg-red-100 text-red-800 border-red-200'
                  : 'bg-amber-100 text-amber-800 border-amber-200'
              }`}
            >
              <Wifi className="w-3 h-3" />
              {settings?.bot_enabled ? runtime?.mode || settings.connection_status : 'DISABLED'}
            </span>
          </div>
          {settings?.bot_username && (
            <div className="text-[11px] font-mono-tabular text-[#5F4509] mt-1">
              @{settings.bot_username}
            </div>
          )}
        </div>

        <div className="bg-white border border-[#E8DFC8] rounded-xl p-3.5">
          <div className="text-[11px] font-bold uppercase text-[#9A7B2C]">Shared Stock</div>
          <div className="text-xs font-mono-tabular text-[#5F4509] mt-1 space-y-0.5">
            <div>Stars: {inventorySummary.starsAvailable}</div>
            <div>USDT/GRAM: {inventorySummary.usdtGramAvailable} · VIP: {inventorySummary.vipAvailable}</div>
          </div>
        </div>

        <div className="bg-white border border-[#E8DFC8] rounded-xl p-3.5">
          <div className="text-[11px] font-bold uppercase text-[#9A7B2C]">Delivered Orders</div>
          <div className="text-xl font-mono-tabular font-bold text-emerald-700 mt-1">
            {orderStats.delivered} <span className="text-xs text-[#9A7B2C]">/ {orderStats.total}</span>
          </div>
        </div>

        <div className="bg-white border border-[#E8DFC8] rounded-xl p-3.5">
          <div className="text-[11px] font-bold uppercase text-[#9A7B2C]">Pending / Review</div>
          <div className="text-xl font-mono-tabular font-bold text-amber-700 mt-1">
            {orderStats.pending} <span className="text-xs text-red-700">({orderStats.attention} review)</span>
          </div>
        </div>
      </div>

      {mode === 'settings' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void saveSettings();
          }}
          className="bg-white border border-[#E8DFC8] rounded-xl p-5 space-y-5 max-w-3xl"
        >
          <div className="flex items-center justify-between border-b border-[#EFE7D4] pb-3">
            <div>
              <h2 className="text-sm font-bold text-[#7A5B11]">
                {tr('Bot Credentials & Connection Mode', 'بيانات البوت ووضع الاتصال')}
              </h2>
              <p className="text-[11px] text-[#9A7B2C]">
                Bot token and webhook secret are stored encrypted at rest and never exposed in client APIs.
              </p>
            </div>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={botEnabled}
                onChange={(e) => setBotEnabled(e.target.checked)}
                className="w-4 h-4 accent-[#1D4ED8]"
              />
              <span className="text-xs font-bold text-[#5F4509]">
                {botEnabled ? 'BOT ENABLED' : 'BOT DISABLED'}
              </span>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="flex items-center gap-1.5 text-xs font-bold text-[#7A5B11] mb-1.5">
                <KeyRound className="w-3.5 h-3.5 text-[#1D4ED8]" />
                <span>Purchase Bot Token</span>
                {settings?.has_bot_token && settings.bot_token_hint && (
                  <span className="text-emerald-700 font-semibold">({settings.bot_token_hint})</span>
                )}
              </label>
              <input
                type="password"
                value={botTokenInput}
                onChange={(e) => setBotTokenInput(e.target.value)}
                placeholder={
                  settings?.has_bot_token
                    ? 'Leave blank to keep existing encrypted token'
                    : 'Paste @BotFather token (e.g. 123456:ABC...)'
                }
                autoComplete="new-password"
                className="w-full px-3 py-2 text-xs font-mono-tabular border border-[#DFD2B2] rounded-lg text-[#5F4509]"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-[#7A5B11] mb-1.5">
                Support Contact URL (Optional)
              </label>
              <input
                type="url"
                value={supportUrl}
                onChange={(e) => setSupportUrl(e.target.value)}
                placeholder="https://t.me/YourSupportHandle"
                className="w-full px-3 py-2 text-xs border border-[#DFD2B2] rounded-lg text-[#5F4509]"
              />
            </div>
          </div>

          {/* Webhook vs Polling */}
          <div className="bg-[#FCFBF7] border border-[#EFE7D4] rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-bold text-[#7A5B11]">
                <Webhook className="w-4 h-4 text-[#1D4ED8]" />
                <span>Webhook Delivery Mode (Optional — defaults to Polling)</span>
              </div>
              <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-bold text-[#5F4509]">
                <input
                  type="checkbox"
                  checked={webhookEnabled}
                  onChange={(e) => setWebhookEnabled(e.target.checked)}
                  className="w-4 h-4 accent-[#1D4ED8]"
                />
                <span>Use Webhook</span>
              </label>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-[#7A5B11] mb-1">
                  Public Webhook URL
                </label>
                <input
                  type="url"
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                  placeholder="https://your-domain.com/api/bot-purchase/webhook"
                  className="w-full px-3 py-2 text-xs font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#7A5B11] mb-1">
                  Webhook Secret Token{' '}
                  {settings?.has_webhook_secret && (
                    <span className="text-emerald-700">({settings.webhook_secret_hint})</span>
                  )}
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="password"
                    value={webhookSecretInput}
                    onChange={(e) => setWebhookSecretInput(e.target.value)}
                    placeholder={settings?.has_webhook_secret ? 'Saved encrypted secret' : 'Required for webhook'}
                    autoComplete="new-password"
                    className="flex-1 px-3 py-2 text-xs font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                  />
                  <button
                    type="button"
                    onClick={() => setWebhookSecretInput(generateWebhookSecret())}
                    className="px-2.5 py-2 rounded-lg border border-[#DFD2B2] bg-white hover:bg-[#FAF3DC] text-[#7A5B11] text-xs font-bold cursor-pointer"
                    title="Generate random secret"
                  >
                    <Wand2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Categories & Payment Toggles */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="border border-[#EFE7D4] rounded-xl p-4 space-y-2.5">
              <div className="text-xs font-bold text-[#7A5B11] uppercase">Visible Bot Categories</div>
              {[
                { label: 'STARS PACKAGES', val: starsPkgEnabled, set: setStarsPkgEnabled },
                { label: 'USDT PACKAGES', val: usdtPkgEnabled, set: setUsdtPkgEnabled },
                { label: 'GRAM PACKAGES', val: gramPkgEnabled, set: setGramPkgEnabled },
                { label: 'VIP ACCESS', val: vipAccessEnabled, set: setVipAccessEnabled },
              ].map((item) => (
                <label key={item.label} className="flex items-center justify-between text-xs text-[#5F4509] cursor-pointer">
                  <span className="font-semibold">{item.label}</span>
                  <input
                    type="checkbox"
                    checked={item.val}
                    onChange={(e) => item.set(e.target.checked)}
                    className="w-4 h-4 accent-[#1D4ED8]"
                  />
                </label>
              ))}
            </div>

            <div className="border border-[#EFE7D4] rounded-xl p-4 space-y-2.5">
              <div className="text-xs font-bold text-[#7A5B11] uppercase">Enabled Payment Methods</div>
              {[
                { label: 'Telegram Stars (XTR Invoice)', val: payStarsEnabled, set: setPayStarsEnabled },
                { label: 'USDT (TRON TRC20)', val: payUsdtEnabled, set: setPayUsdtEnabled },
                { label: 'GRAM (TON Jetton)', val: payGramEnabled, set: setPayGramEnabled },
              ].map((item) => (
                <label key={item.label} className="flex items-center justify-between text-xs text-[#5F4509] cursor-pointer">
                  <span className="font-semibold">{item.label}</span>
                  <input
                    type="checkbox"
                    checked={item.val}
                    onChange={(e) => item.set(e.target.checked)}
                    className="w-4 h-4 accent-[#1D4ED8]"
                  />
                </label>
              ))}
            </div>
          </div>

          {settings?.last_error && (
            <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-800 font-semibold">
              Last Connection Error: {settings.last_error}
            </div>
          )}

          <div className="flex flex-wrap gap-2.5 pt-1">
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-bold uppercase cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>Save Settings</span>
            </button>
            <button
              type="button"
              disabled={busy || !settings?.has_bot_token}
              onClick={() => void handleTestConnection()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-[#D4AF37] bg-[#FCFBF7] hover:bg-[#FAF3DC] text-[#7A5B11] text-xs font-bold uppercase cursor-pointer disabled:opacity-50"
            >
              <Wifi className="w-4 h-4" />
              <span>Test Connection</span>
            </button>
            <button
              type="button"
              disabled={busy || !settings?.has_bot_token}
              onClick={() => void handleSyncWebhook()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-[#DFD2B2] bg-white hover:bg-[#FCFBF7] text-[#7A5B11] text-xs font-bold uppercase cursor-pointer disabled:opacity-50"
            >
              <Webhook className="w-4 h-4" />
              <span>Sync Webhook / Mode</span>
            </button>
          </div>
        </form>
      )}

      {mode === 'settings' && (
        <section className="bg-white border border-[#E8DFC8] rounded-xl p-5 space-y-5 max-w-3xl">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#EFE7D4] pb-3">
            <div>
              <h2 className="text-sm font-bold text-[#7A5B11] flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#1D4ED8]" />
                <span>{tr('Telegram Bot Admin Authentication & Security', 'مصادقة وأمان مشرف بوت تيليجرام')}</span>
              </h2>
              <p className="text-[11px] text-[#9A7B2C] mt-0.5">
                {tr(
                  'Only one Telegram User ID can claim primary bot admin via /admin <code>. Usernames alone are never trusted and activation codes are hashed at rest.',
                  'يسمح بتسجيل معرف مستخدم تيليجرام واحد فقط كمشرف رئيسي عبر /admin. يتم التحقق عبر المعرف الرقمي حصراً وتُحفظ رموز التفعيل مشفرة.'
                )}
              </p>
            </div>
            <span
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-bold border self-start ${
                settings?.admin_registration_locked && settings?.primary_admin_telegram_id
                  ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                  : 'bg-amber-100 text-amber-800 border-amber-200'
              }`}
            >
              {settings?.admin_registration_locked && settings?.primary_admin_telegram_id
                ? tr('REGISTERED & LOCKED', 'مسجل ومقفل')
                : tr('UNCLAIMED', 'غير مسجل بعد')}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-[#FCFBF7] border border-[#EFE7D4] rounded-xl p-3.5">
            <div>
              <span className="font-bold text-[#7A5B11]">{tr('Primary Admin Telegram ID:', 'معرف تيليجرام للمشرف الرئيسي:')}</span>{' '}
              <span className="font-mono-tabular font-bold text-[#5F4509]">
                {settings?.primary_admin_telegram_id || tr('Not registered yet', 'لم يتم التسجيل بعد')}
              </span>
            </div>
            <div>
              <span className="font-bold text-[#7A5B11]">{tr('Recorded Username:', 'اسم المستخدم المسجل:')}</span>{' '}
              <span className="font-mono-tabular text-[#5F4509]">
                {settings?.primary_admin_username ? `@${settings.primary_admin_username}` : '—'}
              </span>
            </div>
            <div>
              <span className="font-bold text-[#7A5B11]">{tr('Registered At:', 'تاريخ التسجيل:')}</span>{' '}
              <span className="text-[#5F4509]">
                {settings?.primary_admin_registered_at
                  ? new Date(settings.primary_admin_registered_at).toLocaleString()
                  : '—'}
              </span>
            </div>
            <div>
              <span className="font-bold text-[#7A5B11]">{tr('Activation Code State:', 'حالة رمز التفعيل:')}</span>{' '}
              <span className="text-emerald-700 font-semibold">
                {settings?.has_admin_activation_code
                  ? tr('Hashed & Active (Protected)', 'محفوظ ومشفر (محمي)')
                  : tr('Pending Initialization', 'قيد التهيئة')}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleUpdateAdminSecurity({ newActivationCode });
              }}
              className="space-y-2"
            >
              <label className="block text-xs font-bold text-[#7A5B11]">
                {tr('Change Bot Admin Activation Code', 'تغيير رمز تفعيل مشرف البوت')}
              </label>
              <div className="flex gap-2">
                <input
                  type="password"
                  value={newActivationCode}
                  onChange={(e) => setNewActivationCode(e.target.value)}
                  placeholder={tr('New activation code (min 6 chars, no spaces)', 'رمز تفعيل جديد (6 أحرف على الأقل بدون مسافات)')}
                  autoComplete="new-password"
                  className="flex-1 px-3 py-2 text-xs font-mono-tabular border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                />
                <button
                  type="submit"
                  disabled={busy || newActivationCode.trim().length < 6}
                  className="px-3.5 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {tr('Update Code', 'تحديث الرمز')}
                </button>
              </div>
            </form>

            <div className="space-y-2">
              <div className="text-xs font-bold text-[#7A5B11]">
                {tr('Primary Admin Registration Lock', 'قفل تسجيل المشرف الرئيسي')}
              </div>
              {!confirmResetPrimary ? (
                <button
                  type="button"
                  disabled={busy || !settings?.primary_admin_telegram_id}
                  onClick={() => setConfirmResetPrimary(true)}
                  className="px-3.5 py-2 rounded-lg border border-red-300 bg-red-50 hover:bg-red-100 text-red-800 text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {tr('Reset Primary Admin Lock', 'إلغاء قفل المشرف الرئيسي')}
                </button>
              ) : (
                <div className="flex flex-wrap items-center gap-2 p-2 rounded-lg border border-red-300 bg-red-50">
                  <span className="text-[11px] font-semibold text-red-800">
                    {tr('Unbind current Telegram admin?', 'إلغاء ربط مشرف تيليجرام الحالي؟')}
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleUpdateAdminSecurity({ resetPrimaryAdmin: true })}
                    className="px-2.5 py-1 rounded bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold cursor-pointer"
                  >
                    {tr('Confirm Reset', 'تأكيد الإلغاء')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmResetPrimary(false)}
                    className="px-2.5 py-1 rounded border border-[#DFD2B2] bg-white text-[11px] font-semibold text-[#7A5B11] cursor-pointer"
                  >
                    {tr('Cancel', 'إلغاء')}
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="border-t border-[#EFE7D4] pt-3 space-y-2">
            <div className="text-xs font-bold text-[#7A5B11]">
              {tr('Recent Bot Admin Security Events', 'أحدث أحداث أمان مشرف البوت')}
            </div>
            {adminSecurityEvents.length === 0 ? (
              <div className="text-xs text-[#9A7B2C]">
                {tr('No Telegram bot administrator events recorded yet.', 'لا توجد أحداث أمان مسجلة لمشرف البوت بعد.')}
              </div>
            ) : (
              <div className="space-y-1.5 max-h-48 overflow-y-auto text-[11px]">
                {adminSecurityEvents.map((ev) => (
                  <div key={ev.id} className="p-2 rounded bg-[#FCFBF7] border border-[#EFE7D4]">
                    <div className="flex flex-wrap items-center justify-between gap-2 font-bold text-[#5F4509]">
                      <span>
                        {ev.event_type}
                        {ev.telegram_user_id ? ` · ${ev.telegram_user_id}` : ''}
                        {ev.telegram_username ? ` (@${ev.telegram_username})` : ''}
                      </span>
                      <span className="text-[#9A7B2C] font-normal">
                        {new Date(ev.created_at).toLocaleString()}
                      </span>
                    </div>
                    <div className="text-[#7A5B11] mt-0.5">{ev.details}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {mode === 'orders' && (
        <section className="bg-white border border-[#E8DFC8] rounded-xl p-5 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <h2 className="text-base font-bold text-[#7A5B11]">Telegram Bot Orders</h2>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                placeholder="Order ID, TG ID, username, memo, TX..."
                className="px-3 py-1.5 text-xs bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
              />
              <select
                value={methodFilter}
                onChange={(e) => setMethodFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs font-semibold bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
              >
                <option value="ALL">All Methods</option>
                <option value="TELEGRAM_STARS">Telegram Stars</option>
                <option value="USDT_TRC20">USDT (TRC20)</option>
                <option value="GRAM_TON">GRAM (TON)</option>
              </select>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs font-semibold bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
              >
                <option value="ALL">All Statuses</option>
                <option value="PENDING">PENDING</option>
                <option value="CONFIRMED">CONFIRMED</option>
                <option value="UNDERPAID">UNDERPAID</option>
                <option value="OVERPAID">OVERPAID</option>
                <option value="EXPIRED">EXPIRED</option>
                <option value="MANUAL_REVIEW">MANUAL REVIEW</option>
                <option value="FAILED">FAILED</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto border border-[#EFE7D4] rounded-xl">
            <table className="w-full text-start border-collapse text-xs">
              <thead>
                <tr className="bg-[#FCFBF7] border-b border-[#EFE7D4] text-[#7A5B11]">
                  <th className="py-2.5 px-3 text-start font-bold">Order / Memo</th>
                  <th className="py-2.5 px-3 text-start font-bold">Telegram User</th>
                  <th className="py-2.5 px-3 text-start font-bold">Package</th>
                  <th className="py-2.5 px-3 text-start font-bold">Method / Amount</th>
                  <th className="py-2.5 px-3 text-start font-bold">Payment Status</th>
                  <th className="py-2.5 px-3 text-start font-bold">Delivery / Code</th>
                  <th className="py-2.5 px-3 text-start font-bold">Created / Expires</th>
                  <th className="py-2.5 px-3 text-end font-bold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFE7D4]">
                {orders.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 px-4 text-center text-[#9A7B2C]">
                      No Telegram Bot purchase orders recorded yet.
                    </td>
                  </tr>
                ) : (
                  orders.map((ord) => (
                    <tr key={ord.id} className="hover:bg-[#FCFBF7]/70">
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="font-mono-tabular font-bold text-[#5F4509]">{ord.order_uid}</div>
                        <div className="text-[11px] font-mono-tabular text-[#9A7B2C]">{ord.payment_memo}</div>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="font-mono-tabular font-bold text-[#5F4509]">TG {ord.telegram_user_id}</div>
                        {ord.telegram_username && (
                          <div className="text-[11px] text-[#9A7B2C]">@{ord.telegram_username}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-bold text-[#7A5B11]">{ord.package_label_snapshot}</div>
                        <div className="text-[11px] text-[#9A7B2C]">{ord.category}</div>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="font-bold text-[#5F4509]">{ord.payment_method}</div>
                        <div className="text-[11px] font-mono-tabular text-[#8C6D1F]">
                          {ord.expected_amount_display} {ord.currency}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded text-[11px] font-bold border ${paymentStatusBadgeClass(
                            ord.payment_status
                          )}`}
                        >
                          {ord.payment_status}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="font-bold text-[#5F4509]">{ord.delivery_status}</div>
                        {ord.delivery_status === 'DELIVERED' && ord.reserved_code_snapshot && (
                          <div className="text-[11px] font-mono-tabular text-emerald-700 font-bold">
                            {ord.reserved_code_snapshot}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-[11px] text-[#9A7B2C] whitespace-nowrap">
                        <div>Cr: {new Date(ord.created_at).toLocaleString()}</div>
                        <div>Exp: {new Date(ord.expires_at).toLocaleString()}</div>
                      </td>
                      <td className="py-2.5 px-3 text-end whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => void openOrderInspect(ord)}
                          className="px-2.5 py-1 rounded-lg border border-[#DFD2B2] bg-[#FCFBF7] hover:bg-[#F5EEDB] text-xs font-bold text-[#7A5B11] cursor-pointer"
                        >
                          Inspect
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Order Inspect Modal */}
      {inspectedOrder && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-[#E8DFC8] rounded-xl w-full max-w-xl p-6 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-[#EFE7D4] pb-3">
              <div>
                <h3 className="text-base font-bold text-[#7A5B11]">
                  Bot Order {inspectedOrder.order_uid}
                </h3>
                <p className="text-xs text-[#9A7B2C]">
                  {inspectedOrder.package_label_snapshot} · TG {inspectedOrder.telegram_user_id}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectedOrder(null)}
                className="p-1 text-[#7A5B11] hover:bg-[#FCFBF7] rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs bg-[#FCFBF7] border border-[#EFE7D4] rounded-xl p-3.5">
              <div>
                <span className="font-bold text-[#7A5B11]">Payment:</span>{' '}
                <span>{inspectedOrder.payment_status}</span>
              </div>
              <div>
                <span className="font-bold text-[#7A5B11]">Delivery:</span>{' '}
                <span>{inspectedOrder.delivery_status}</span>
              </div>
              <div>
                <span className="font-bold text-[#7A5B11]">Expected:</span>{' '}
                <span className="font-mono-tabular">
                  {inspectedOrder.expected_amount_display} {inspectedOrder.currency}
                </span>
              </div>
              <div>
                <span className="font-bold text-[#7A5B11]">Received:</span>{' '}
                <span className="font-mono-tabular">
                  {inspectedOrder.received_amount_display || '—'}
                </span>
              </div>
              <div className="col-span-2 break-all">
                <span className="font-bold text-[#7A5B11]">Proof / TX / Charge ID:</span>{' '}
                <span className="font-mono-tabular">
                  {inspectedOrder.verified_tx_hash || inspectedOrder.telegram_payment_charge_id || 'None'}
                </span>
              </div>
              {inspectedOrder.delivery_status === 'DELIVERED' && inspectedOrder.reserved_code_snapshot && (
                <div className="col-span-2">
                  <span className="font-bold text-[#7A5B11]">Delivered Code:</span>{' '}
                  <span className="font-mono-tabular font-bold text-emerald-700">
                    {inspectedOrder.reserved_code_snapshot}
                  </span>
                </div>
              )}
              {inspectedOrder.verification_note && (
                <div className="col-span-2 text-[#5F4509]">
                  <span className="font-bold text-[#7A5B11]">Note:</span>{' '}
                  {inspectedOrder.verification_note}
                </div>
              )}
            </div>

            {inspectedOrder.delivery_status === 'DELIVERED' ? (
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleRetryDelivery(inspectedOrder.order_uid)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-bold cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Re-Send Delivered Code to User</span>
                </button>
              </div>
            ) : (
              <div className="space-y-3 border-t border-[#EFE7D4] pt-3">
                {inspectedOrder.payment_method !== 'TELEGRAM_STARS' && (
                  <div className="space-y-2">
                    <label className="block text-xs font-bold text-[#7A5B11]">
                      Re-Verify Against Blockchain (Optional TX Hash)
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={reverifyTxInput}
                        onChange={(e) => setReverifyTxInput(e.target.value)}
                        placeholder="Optional TX Hash"
                        className="flex-1 px-3 py-2 text-xs font-mono-tabular border border-[#DFD2B2] rounded-lg"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleReverifyOrder(inspectedOrder.order_uid)}
                        className="px-3.5 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-bold cursor-pointer"
                      >
                        Verify On-Chain
                      </button>
                    </div>
                  </div>
                )}

                <div className="space-y-2 border-t border-[#EFE7D4] pt-3">
                  <label className="block text-xs font-bold text-[#7A5B11]">
                    Audited Manual Resolution Note (Required)
                  </label>
                  <input
                    type="text"
                    value={resolveNoteInput}
                    onChange={(e) => setResolveNoteInput(e.target.value)}
                    placeholder="Reason for manual resolution (recorded in audit log)"
                    className="w-full px-3 py-2 text-xs border border-[#DFD2B2] rounded-lg"
                  />
                  <div className="flex flex-wrap gap-2">
                    {(inspectedOrder.verified_tx_hash || inspectedOrder.telegram_payment_charge_id) && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void handleResolveOrder(inspectedOrder.order_uid, 'DELIVER_VERIFIED_CODE')
                        }
                        className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                      >
                        Deliver Code (Payment Verified)
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void handleResolveOrder(
                          inspectedOrder.order_uid,
                          'MARK_FAILED_RELEASE_STOCK'
                        )
                      }
                      className="px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer"
                    >
                      Mark Failed &amp; Release Code
                    </button>
                  </div>
                </div>
              </div>
            )}

            {inspectedEvents.length > 0 && (
              <div className="border-t border-[#EFE7D4] pt-3 space-y-2">
                <div className="text-xs font-bold text-[#7A5B11]">Order Event Timeline</div>
                <div className="space-y-1.5 max-h-40 overflow-y-auto text-[11px]">
                  {inspectedEvents.map((ev) => (
                    <div key={ev.id} className="p-2 rounded bg-[#FCFBF7] border border-[#EFE7D4]">
                      <div className="flex justify-between font-bold text-[#5F4509]">
                        <span>{ev.event_type}</span>
                        <span className="text-[#9A7B2C] font-normal">
                          {new Date(ev.created_at).toLocaleString()}
                        </span>
                      </div>
                      <div className="text-[#7A5B11]">{ev.details}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Re-Auth Modal */}
      {reauthPrompt && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void reauthPrompt.pendingFn(reauthPasswordInput, reauthTotpInput);
            }}
            className="bg-white border border-[#E8DFC8] rounded-xl w-full max-w-md p-6 shadow-xl space-y-4"
          >
            <div className="flex items-center gap-2 text-[#7A5B11]">
              <ShieldAlert className="w-5 h-5 text-[#C69316]" />
              <h3 className="text-base font-bold">Administrator Re-Authentication Required</h3>
            </div>
            <p className="text-xs text-[#8C6D1F]">
              Confirm your administrator password to modify Telegram Bot secrets, payment toggles, or resolve orders.
            </p>
            {reauthPrompt.errorText && (
              <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 font-semibold">
                {reauthPrompt.errorText}
              </div>
            )}
            <input
              type="password"
              required
              autoFocus
              value={reauthPasswordInput}
              onChange={(e) => setReauthPasswordInput(e.target.value)}
              placeholder="Administrator Password"
              className="w-full px-3.5 py-2.5 text-sm border border-[#DFD2B2] rounded-lg"
            />
            {reauthPrompt.totpRequired && (
              <input
                type="text"
                required
                value={reauthTotpInput}
                onChange={(e) => setReauthTotpInput(e.target.value)}
                placeholder="6-digit 2FA Code"
                className="w-full px-3.5 py-2.5 text-sm font-mono-tabular border border-[#DFD2B2] rounded-lg"
              />
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setReauthPrompt(null);
                  setReauthPasswordInput('');
                  setReauthTotpInput('');
                }}
                className="px-4 py-2 rounded-lg border border-[#DFD2B2] text-xs font-semibold text-[#7A5B11] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-bold cursor-pointer"
              >
                Confirm &amp; Save
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
