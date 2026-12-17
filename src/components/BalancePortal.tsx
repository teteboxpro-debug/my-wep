import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Coins,
  Copy,
  Download,
  ExternalLink,
  History,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Star,
  Wallet,
} from 'lucide-react';
import { ApiError, apiRequest } from '../api';

export interface TopupPackage {
  id: number;
  package_code: string;
  name: string;
  stars_amount: number;
  credited_balance: number;
  usd_equivalent?: number;
  is_active: number;
  sort_order: number;
}

export interface BalanceConversionRule {
  stars_unit_amount: number;
  usd_per_stars_unit: number;
  usdt_rounding_mode: string;
}

export interface TelegramPurchaseBotStatus {
  enabled: boolean;
  username: string;
  botUrl: string;
}

export interface CustomerTopupOrder {
  id: number;
  order_uid: string;
  package_name_snapshot: string;
  package_code_snapshot: string;
  stars_amount_snapshot: number;
  credited_balance_snapshot: number;
  payment_url: string | null;
  payment_link_sent_at: string | null;
  payment_status: 'UNPAID' | 'PAID' | 'CANCELLED';
  status: 'PENDING' | 'PAYMENT_LINK_SENT' | 'PAID' | 'CODE_SENT' | 'COMPLETED' | 'CANCELLED';
  recharge_code_status: 'NOT_ISSUED' | 'ISSUED' | 'USED';
  recharge_code: string | null;
  paid_confirmed_at: string | null;
  credited_at: string | null;
  created_at: string;
}

export interface CustomerProductPurchase {
  id: number;
  order_uid: string;
  file_id: number;
  file_name_snapshot: string;
  amount_deducted: number;
  payment_method: 'BALANCE' | 'TELEGRAM_STARS';
  product_code: string;
  status: 'COMPLETED' | 'REFUNDED';
  created_at: string;
  download_link?: string;
}

export interface CustomerBalanceTransaction {
  id: number;
  tx_uid: string;
  tx_type: 'TOP-UP CREDIT' | 'PRODUCT PURCHASE' | 'ADMIN ADJUSTMENT';
  amount_added: number;
  amount_deducted: number;
  balance_after: number;
  related_order_id: string | null;
  note: string | null;
  status: string;
  created_at: string;
}

export type BalanceSubTab = 'topup' | 'redeem' | 'transactions' | 'purchases';

export type PaymentMethodChoice = 'TELEGRAM_STARS' | 'USDT_TRC20' | 'GRAM_TON';

export interface CryptoMethodOption {
  key: 'USDT_TRC20' | 'GRAM_TON';
  label: string;
  currency: 'USDT' | 'GRAM';
  network: string;
  decimals: number;
  enabled: boolean;
}

export interface CryptoPackageOption {
  id: number;
  package_code: string;
  name: string;
  usdt_amount: number;
  computed_website_stars: number;
  available_codes_count: number;
  in_stock: boolean;
}

export interface CustomerCryptoOrder {
  id: number;
  order_uid: string;
  package_name_snapshot: string;
  usd_price_snapshot: number;
  credited_stars_snapshot: number;
  payment_method: 'USDT_TRC20' | 'GRAM_TON';
  currency: 'USDT' | 'GRAM';
  network: string;
  token_contract_address: string;
  receiving_wallet_address: string;
  expected_sender_address: string;
  payment_memo: string;
  expected_amount_display: string;
  expected_amount_raw: string;
  token_decimals: number;
  exchange_rate_usd: number;
  exchange_rate_source: string;
  exchange_rate_fetched_at: string | null;
  quote_expires_at: string | null;
  status: string;
  delivery_status: string;
  delivered_code_snapshot: string;
  verified_tx_hash: string;
  received_amount_display: string;
  confirmations: number;
  verification_note: string;
  created_at: string;
  expires_at: string;
  verified_at: string | null;
  delivered_at: string | null;
}

interface BalancePortalProps {
  initialTab?: BalanceSubTab;
  tabSelectionKey?: number;
  refreshTrigger?: number;
  onBalanceChanged?: (newBalance: number) => void;
  onOpenDownloadForPurchase?: (purchase: CustomerProductPurchase) => void;
}

function formatPoints(val: number): string {
  const safeVal = Number.isFinite(val) ? val : 0;
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: Number.isInteger(safeVal) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(safeVal);
}

function getSafeHttpUrl(raw?: string | null): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

function openExternalBotUrl(safeUrl: string): void {
  const link = document.createElement('a');
  link.href = safeUrl;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export function BalancePortal({
  initialTab = 'topup',
  tabSelectionKey = 0,
  refreshTrigger = 0,
  onBalanceChanged,
  onOpenDownloadForPurchase,
}: BalancePortalProps) {
  const [subTab, setSubTab] = useState<BalanceSubTab>(initialTab);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [balance, setBalance] = useState<number>(0);
  const [packages, setPackages] = useState<TopupPackage[]>([]);
  const [orders, setOrders] = useState<CustomerTopupOrder[]>([]);
  const [purchases, setPurchases] = useState<CustomerProductPurchase[]>([]);
  const [transactions, setTransactions] = useState<CustomerBalanceTransaction[]>([]);
  const [conversionRule, setConversionRule] = useState<BalanceConversionRule | null>(null);
  const [telegramPurchaseBot, setTelegramPurchaseBot] = useState<TelegramPurchaseBotStatus | null>(null);

  // Top-up selection state
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodChoice>('TELEGRAM_STARS');
  const [selectedPackageId, setSelectedPackageId] = useState<number | null>(null);
  const [requestingTopup, setRequestingTopup] = useState(false);
  const [topupBanner, setTopupBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Cryptocurrency payment state (USDT TRC20 & GRAM TON)
  const [cryptoMethods, setCryptoMethods] = useState<CryptoMethodOption[]>([]);
  const [cryptoPackages, setCryptoPackages] = useState<CryptoPackageOption[]>([]);
  const [cryptoOrders, setCryptoOrders] = useState<CustomerCryptoOrder[]>([]);
  const [selectedCryptoPkgId, setSelectedCryptoPkgId] = useState<number | null>(null);
  const [activeCryptoOrderUid, setActiveCryptoOrderUid] = useState<string | null>(null);
  const [cryptoSenderWalletInput, setCryptoSenderWalletInput] = useState('');
  const [cryptoTxHashHint, setCryptoTxHashHint] = useState('');
  const [creatingCryptoOrder, setCreatingCryptoOrder] = useState(false);
  const [verifyingCryptoOrder, setVerifyingCryptoOrder] = useState(false);

  // Redeem code state
  const [redeemCodeInput, setRedeemCodeInput] = useState('');
  const [redeeming, setRedeeming] = useState(false);
  const [redeemSuccess, setRedeemSuccess] = useState<string | null>(null);
  const [redeemError, setRedeemError] = useState<string | null>(null);

  // Copy feedback
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    setSubTab(initialTab);
  }, [initialTab, tabSelectionKey]);

  const loadSummary = useCallback(
    async (silent = false) => {
      if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      try {
        const [res, cryptoOptRes, cryptoOrdRes] = await Promise.all([
          apiRequest<{
            balance: number;
            packages: TopupPackage[];
            orders: CustomerTopupOrder[];
            purchases: CustomerProductPurchase[];
            transactions: CustomerBalanceTransaction[];
            conversionRule?: BalanceConversionRule;
            telegramPurchaseBot?: TelegramPurchaseBotStatus;
          }>('/api/balance/summary'),
          apiRequest<{
            ok: boolean;
            methods: CryptoMethodOption[];
            packages: CryptoPackageOption[];
          }>('/api/balance/crypto/options').catch(() => ({
            ok: true,
            methods: [] as CryptoMethodOption[],
            packages: [] as CryptoPackageOption[],
          })),
          apiRequest<{
            ok: boolean;
            orders: CustomerCryptoOrder[];
          }>('/api/balance/crypto/orders').catch(() => ({
            ok: true,
            orders: [] as CustomerCryptoOrder[],
          })),
        ]);

        setBalance(res.balance);
        setPackages(res.packages || []);
        setOrders(res.orders || []);
        setPurchases(res.purchases || []);
        setTransactions(res.transactions || []);
        setConversionRule(res.conversionRule || null);
        setTelegramPurchaseBot(res.telegramPurchaseBot || null);

        setCryptoMethods(cryptoOptRes.methods || []);
        setCryptoPackages(cryptoOptRes.packages || []);
        setCryptoOrders(cryptoOrdRes.orders || []);

        setSelectedCryptoPkgId((prev) =>
          prev && (cryptoOptRes.packages || []).some((p) => p.id === prev)
            ? prev
            : cryptoOptRes.packages?.[0]?.id ?? null
        );

        setActiveCryptoOrderUid((prev) => {
          if (prev && (cryptoOrdRes.orders || []).some((o) => o.order_uid === prev)) {
            return prev;
          }
          const latestOpen = (cryptoOrdRes.orders || []).find(
            (o) => o.status === 'PENDING PAYMENT' || o.status === 'VERIFYING PAYMENT' || o.status === 'CODE DELIVERED'
          );
          return latestOpen?.order_uid || null;
        });

        // If active payment method is a crypto option that admin later disabled, fall back safely to Telegram Stars
        setPaymentMethod((prev) => {
          if (prev === 'TELEGRAM_STARS') return prev;
          return (cryptoOptRes.methods || []).some((m) => m.key === prev && m.enabled)
            ? prev
            : 'TELEGRAM_STARS';
        });

        if (onBalanceChanged) {
          onBalanceChanged(res.balance);
        }
        setSelectedPackageId((prev) =>
          prev && res.packages.some((p) => p.id === prev)
            ? prev
            : res.packages[0]?.id ?? null
        );
      } catch {
        // Keep current state on transient failure
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [onBalanceChanged]
  );

  const refreshBotStatus = useCallback(async (): Promise<TelegramPurchaseBotStatus | null> => {
    try {
      const res = await apiRequest<{
        ok: boolean;
        telegramPurchaseBot?: TelegramPurchaseBotStatus;
      }>('/api/balance/bot-status');
      const nextBot = res.telegramPurchaseBot || null;
      setTelegramPurchaseBot(nextBot);
      return nextBot;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    void loadSummary(false);
  }, [loadSummary]);

  useEffect(() => {
    if (refreshTrigger > 0) {
      void loadSummary(true);
    }
  }, [refreshTrigger, loadSummary]);

  useEffect(() => {
    if (subTab !== 'topup') return;
    const handleFocusOrVisibility = () => {
      if (document.visibilityState === 'visible') {
        void refreshBotStatus();
      }
    };
    window.addEventListener('focus', handleFocusOrVisibility);
    document.addEventListener('visibilitychange', handleFocusOrVisibility);
    const timer = window.setInterval(() => {
      void refreshBotStatus();
    }, 10_000);
    return () => {
      window.removeEventListener('focus', handleFocusOrVisibility);
      document.removeEventListener('visibilitychange', handleFocusOrVisibility);
      window.clearInterval(timer);
    };
  }, [subTab, refreshBotStatus]);

  async function copyToClipboard(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const el = document.createElement('textarea');
      el.value = text;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
    }
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 2000);
  }

  async function handleBotRedirectClick() {
    setTopupBanner(null);
    const liveBot = (await refreshBotStatus()) || telegramPurchaseBot;
    if (!liveBot?.enabled) {
      return;
    }
    const safeUrl = getSafeHttpUrl(liveBot.botUrl);
    if (safeUrl) {
      openExternalBotUrl(safeUrl);
      return;
    }
    setTopupBanner({
      type: 'err',
      text: 'Telegram purchase bot link is not configured yet. Please ask an administrator to verify the bot connection.',
    });
  }

  async function handleRequestTopup() {
    setRequestingTopup(true);
    setTopupBanner(null);
    try {
      // Always check the live saved admin bot-enabled setting before submitting a manual request
      const liveBot = await refreshBotStatus();
      if (liveBot?.enabled) {
        const safeUrl = getSafeHttpUrl(liveBot.botUrl);
        if (safeUrl) {
          openExternalBotUrl(safeUrl);
          setTopupBanner({
            type: 'ok',
            text: `Telegram Purchase Bot${
              liveBot.username ? ` (@${liveBot.username})` : ''
            } is enabled. Redirecting to the bot to complete your recharge — no manual top-up request was created.`,
          });
        } else {
          setTopupBanner({
            type: 'err',
            text: 'Telegram purchase bot link is not configured yet. Please ask an administrator to verify the bot connection.',
          });
        }
        return;
      }

      if (!selectedPackageId) {
        setTopupBanner({ type: 'err', text: 'Please select a package first.' });
        return;
      }

      const res = await apiRequest<{ ok: boolean; order: CustomerTopupOrder }>(
        '/api/balance/topup-requests',
        {
          method: 'POST',
          body: { packageId: selectedPackageId },
        }
      );
      setTopupBanner({
        type: 'ok',
        text: `Top-up request ${res.order.order_uid} submitted (PENDING). The administrator will review your request and send your personal Telegram Stars payment link shortly.`,
      });
      await loadSummary(true);
    } catch (err) {
      if (err instanceof ApiError && err.data?.code === 'BOT_PURCHASE_ACTIVE') {
        const botPayload = err.data.telegramPurchaseBot as TelegramPurchaseBotStatus | undefined;
        if (botPayload && typeof botPayload.enabled === 'boolean') {
          setTelegramPurchaseBot(botPayload);
          const safeUrl = getSafeHttpUrl(botPayload.botUrl);
          if (safeUrl) {
            openExternalBotUrl(safeUrl);
          }
        }
      }
      setTopupBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to submit top-up request.',
      });
    } finally {
      setRequestingTopup(false);
    }
  }

  async function handleCreateCryptoOrder() {
    if (paymentMethod === 'TELEGRAM_STARS') return;
    if (!selectedCryptoPkgId) {
      setTopupBanner({ type: 'err', text: 'Please select a package first.' });
      return;
    }
    const chosenPkg = cryptoPackages.find((p) => p.id === selectedCryptoPkgId);
    if (chosenPkg && !chosenPkg.in_stock) {
      setTopupBanner({
        type: 'err',
        text: 'There are currently no available codes for this package. Please try again later.',
      });
      return;
    }

    setCreatingCryptoOrder(true);
    setTopupBanner(null);
    try {
      const res = await apiRequest<{ ok: boolean; order: CustomerCryptoOrder }>(
        '/api/balance/crypto/orders',
        {
          method: 'POST',
          body: {
            packageId: selectedCryptoPkgId,
            paymentMethod,
            ...(cryptoSenderWalletInput.trim()
              ? { expectedSenderAddress: cryptoSenderWalletInput.trim() }
              : {}),
          },
        }
      );
      setActiveCryptoOrderUid(res.order.order_uid);
      setCryptoTxHashHint('');
      setTopupBanner({
        type: 'ok',
        text: `Payment order ${res.order.order_uid} created (${res.order.expected_amount_display} ${res.order.currency} on ${res.order.network}). Send the exact amount with your Payment Memo below.`,
      });
      await loadSummary(true);
    } catch (err) {
      setTopupBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to create cryptocurrency payment order.',
      });
    } finally {
      setCreatingCryptoOrder(false);
    }
  }

  async function handleVerifyCryptoOrder(orderUid: string, silent = false) {
    if (!silent) {
      setVerifyingCryptoOrder(true);
      setTopupBanner(null);
    }
    try {
      const res = await apiRequest<{
        ok: boolean;
        verified: boolean;
        order: CustomerCryptoOrder;
        message: string;
      }>(`/api/balance/crypto/orders/${encodeURIComponent(orderUid)}/verify`, {
        method: 'POST',
        body: !silent && cryptoTxHashHint.trim() ? { txHash: cryptoTxHashHint.trim() } : {},
      });
      setCryptoOrders((prev) => {
        const exists = prev.some((o) => o.order_uid === res.order.order_uid);
        return exists
          ? prev.map((o) => (o.order_uid === res.order.order_uid ? res.order : o))
          : [res.order, ...prev];
      });
      if (!silent || res.verified) {
        setTopupBanner({
          type: res.verified ? 'ok' : 'err',
          text: res.message,
        });
      }
      if (res.verified) {
        await loadSummary(true);
      }
    } catch (err) {
      if (!silent) {
        setTopupBanner({
          type: 'err',
          text: err instanceof Error ? err.message : 'Failed to verify blockchain payment.',
        });
      }
    } finally {
      if (!silent) {
        setVerifyingCryptoOrder(false);
      }
    }
  }

  const activeCryptoOrder =
    cryptoOrders.find((o) => o.order_uid === activeCryptoOrderUid) || null;

  useEffect(() => {
    if (
      subTab !== 'topup' ||
      !activeCryptoOrder ||
      (activeCryptoOrder.status !== 'PENDING PAYMENT' &&
        activeCryptoOrder.status !== 'VERIFYING PAYMENT')
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      void handleVerifyCryptoOrder(activeCryptoOrder.order_uid, true);
    }, 12_000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subTab, activeCryptoOrder?.order_uid, activeCryptoOrder?.status]);

  async function handleRedeemCode(e: React.FormEvent) {
    e.preventDefault();
    setRedeemError(null);
    setRedeemSuccess(null);

    const cleaned = redeemCodeInput.trim();
    if (!cleaned) {
      setRedeemError('Please paste your recharge code.');
      return;
    }

    setRedeeming(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        message: string;
        creditedAmount: number;
        newBalance: number;
        orderUid?: string;
        packageName?: string;
      }>('/api/balance/redeem', {
        method: 'POST',
        body: { code: cleaned },
      });
      const orderNote = res.orderUid
        ? ` Order ${res.orderUid}${res.packageName ? ` (${res.packageName})` : ''}:`
        : '';
      setRedeemSuccess(
        `${res.message}${orderNote} +${formatPoints(res.creditedAmount)} STARS — New STAR BALANCE: ${formatPoints(
          res.newBalance
        )} STARS`
      );
      setRedeemCodeInput('');
      setBalance(res.newBalance);
      if (onBalanceChanged) {
        onBalanceChanged(res.newBalance);
      }
      await loadSummary(true);
    } catch (err) {
      if (err instanceof ApiError) {
        setRedeemError(err.message);
      } else {
        setRedeemError('Unable to redeem recharge code.');
      }
    } finally {
      setRedeeming(false);
    }
  }

  // Active customer notifications (Payment Links sent & ready to pay)
  const paymentReadyOrders = orders.filter(
    (o) =>
      o.payment_status === 'UNPAID' &&
      o.status !== 'CANCELLED' &&
      Boolean(getSafeHttpUrl(o.payment_url))
  );

  return (
    <div className="space-y-6">
      {/* STAR BALANCE Header Card */}
      <section className="relative overflow-hidden bg-gradient-to-br from-[#0A162E] via-[#102A4C] to-[#0E4A60] border border-[#244E6D] rounded-2xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-lg">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-12 -right-12 w-40 h-40 rounded-full bg-[#ECD06F]/15 blur-2xl"
        />
        <div className="relative flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-xl bg-white/10 border border-white/15 flex items-center justify-center shrink-0">
            <Star className="w-6 h-6 text-[#FFD75E] fill-[#FFD75E] star-balance-pulse" />
          </div>
          <div>
            <p className="text-xs font-bold tracking-[0.18em] uppercase text-slate-200">
              STAR BALANCE
            </p>
            <p className="mt-0.5 font-mono-tabular tabular-nums text-2xl sm:text-3xl font-bold text-white">
              {loading ? '...' : formatPoints(balance)}{' '}
              <span className="text-sm font-bold tracking-[0.16em] text-[#ECD06F]">STARS</span>
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void loadSummary(true)}
          disabled={refreshing}
          className="relative inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          <span>Refresh Balance</span>
        </button>
      </section>

      {/* Persistent Payment Link Notification */}
      {paymentReadyOrders.length > 0 && (
        <div className="space-y-3">
          {paymentReadyOrders.map((order) => {
            const safePayUrl = getSafeHttpUrl(order.payment_url);
            return (
              <div
                key={`pay-notif-${order.id}`}
                className="rounded-xl border-2 border-[#D4AF37] bg-[#FCFBF7] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-sm font-bold text-[#7A5B11]">
                    <Sparkles className="w-4 h-4 text-[#C69316] shrink-0" />
                    <span>To recharge your balance, click PAY NOW.</span>
                  </div>
                  <p className="text-xs text-[#8C6D1F]">
                    Order <span className="font-mono-tabular font-bold">{order.order_uid}</span>{' '}
                    &middot; Payment:{' '}
                    <span className="font-mono-tabular font-bold">
                      {order.stars_amount_snapshot} Telegram Stars
                    </span>{' '}
                    &middot; Credited:{' '}
                    <span className="font-mono-tabular font-bold">
                      +{formatPoints(order.credited_balance_snapshot)} Stars
                    </span>
                  </p>
                </div>
                {safePayUrl && (
                  <a
                    href={safePayUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs sm:text-sm font-bold tracking-wide uppercase shrink-0 transition-colors"
                  >
                    <span>PAY NOW</span>
                    <ExternalLink className="w-4 h-4" />
                  </a>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Sub-Navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-[#E8DFC8] pb-3">
        {(
          [
            { id: 'topup', label: 'BALANCE TOP-UP', icon: Coins },
            { id: 'redeem', label: 'REDEEM BALANCE CODE', icon: KeyRound },
            { id: 'transactions', label: 'TRANSACTION HISTORY', icon: History },
            { id: 'purchases', label: 'PURCHASE HISTORY', icon: ShoppingBag },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-[11px] sm:text-xs font-bold tracking-wide transition-colors cursor-pointer ${
                active
                  ? 'bg-[#1D4ED8] text-white'
                  : 'bg-[#FCFBF7] border border-[#E8DFC8] text-[#7A5B11] hover:bg-[#F5EEDB]'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* ================= TAB 1: BALANCE TOP-UP ================= */}
      {subTab === 'topup' && (
        <div className="space-y-6">
          <section className="bg-white border border-[#E8DFC8] rounded-xl p-5 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-lg sm:text-xl font-bold text-[#7A5B11]">
                  BALANCE TOP-UP
                </h2>
                <p className="mt-1 text-xs text-[#9A7B2C]">
                  {paymentMethod === 'TELEGRAM_STARS'
                    ? telegramPurchaseBot?.enabled
                      ? 'Telegram Stars recharge codes are purchased directly through our automated Telegram Bot. Receive your code in Telegram and redeem it in any logged-in VIP account under REDEEM BALANCE CODE.'
                      : 'Select a top-up package and click REQUEST TOP-UP. An administrator will send your personal Telegram Stars payment link directly to your account.'
                    : 'Select a USD package, review the exact token amount, transfer directly from any wallet with the Payment Memo, and receive your package code automatically after blockchain confirmation.'}
                </p>
              </div>
              {conversionRule && (
                <div className="px-3 py-1.5 rounded-lg bg-[#FCFBF7] border border-[#E8DFC8] text-[11px] font-mono-tabular font-bold text-[#7A5B11]">
                  Rate: {conversionRule.stars_unit_amount} Stars = ${conversionRule.usd_per_stars_unit.toFixed(2)} USD
                </div>
              )}
            </div>

            {/* PAYMENT METHOD SELECTOR */}
            <div className="space-y-2">
              <p className="text-xs font-bold uppercase tracking-wide text-[#7A5B11]">
                PAYMENT METHOD
              </p>
              <div className="flex flex-wrap gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setPaymentMethod('TELEGRAM_STARS');
                    setTopupBanner(null);
                  }}
                  className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold border-2 transition-all cursor-pointer ${
                    paymentMethod === 'TELEGRAM_STARS'
                      ? 'bg-black text-[#ECD06F] border-[#D4AF37] shadow-sm'
                      : 'bg-[#FCFBF7] text-[#7A5B11] border-[#E8DFC8] hover:border-[#D4AF37]'
                  }`}
                >
                  <Star className="w-4 h-4 shrink-0" />
                  <span>TELEGRAM STARS</span>
                </button>

                {cryptoMethods.map((m) => {
                  const active = paymentMethod === m.key;
                  return (
                    <button
                      key={m.key}
                      type="button"
                      onClick={() => {
                        setPaymentMethod(m.key);
                        setTopupBanner(null);
                      }}
                      className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold border-2 transition-all cursor-pointer ${
                        active
                          ? 'bg-black text-[#ECD06F] border-[#D4AF37] shadow-sm'
                          : 'bg-[#FCFBF7] text-[#7A5B11] border-[#E8DFC8] hover:border-[#D4AF37]'
                      }`}
                    >
                      <Wallet className="w-4 h-4 shrink-0" />
                      <span>{m.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* TELEGRAM STARS FLOW (100% PRESERVED) */}
            {paymentMethod === 'TELEGRAM_STARS' && (
              <>
                {packages.length === 0 ? (
                  <div className="p-6 text-center rounded-xl border border-[#EFE7D4] text-xs text-[#9A7B2C]">
                    No top-up packages are currently available.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    {packages.map((pkg) => {
                      const isSelected = selectedPackageId === pkg.id;
                      return (
                        <button
                          key={pkg.id}
                          type="button"
                          onClick={() => {
                            setSelectedPackageId(pkg.id);
                            setTopupBanner(null);
                          }}
                          className={`text-start rounded-xl p-4 sm:p-5 border-2 transition-all cursor-pointer flex flex-col justify-between gap-4 ${
                            isSelected
                              ? 'bg-black border-[#D4AF37] shadow-lg'
                              : 'bg-[#FCFBF7] border-[#E8DFC8] hover:border-[#D4AF37]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`font-display text-sm font-bold tracking-wide ${
                                isSelected ? 'text-[#ECD06F]' : 'text-[#7A5B11]'
                              }`}
                            >
                              {pkg.name}
                            </span>
                            {isSelected && (
                              <CheckCircle2 className="w-4 h-4 text-[#ECD06F] shrink-0" />
                            )}
                          </div>

                          <div className="space-y-2">
                            <div>
                              <p
                                className={`text-[11px] uppercase font-semibold ${
                                  isSelected ? 'text-[#BFA043]' : 'text-[#9A7B2C]'
                                }`}
                              >
                                Payment
                              </p>
                              <p
                                className={`font-mono-tabular text-base sm:text-lg font-bold ${
                                  isSelected ? 'text-white' : 'text-[#5F4509]'
                                }`}
                              >
                                {pkg.stars_amount} Telegram Stars
                              </p>
                              {pkg.usd_equivalent !== undefined && (
                                <p
                                  className={`text-[11px] font-mono-tabular font-semibold ${
                                    isSelected ? 'text-slate-300' : 'text-[#8C6D1F]'
                                  }`}
                                >
                                  ~${pkg.usd_equivalent.toFixed(2)} USD
                                </p>
                              )}
                            </div>

                            <div
                              className={`pt-2 border-t ${
                                isSelected ? 'border-[#D4AF37]/30' : 'border-[#E8DFC8]'
                              }`}
                            >
                              <p
                                className={`text-[11px] uppercase font-semibold ${
                                  isSelected ? 'text-[#BFA043]' : 'text-[#9A7B2C]'
                                }`}
                              >
                                Customer Receives
                              </p>
                              <p
                                className={`font-mono-tabular text-lg sm:text-xl font-bold ${
                                  isSelected ? 'text-[#ECD06F]' : 'text-[#7A5B11]'
                                }`}
                              >
                                {formatPoints(pkg.credited_balance)} balance points
                              </p>
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}

                {topupBanner && (
                  <div
                    className={`p-3.5 rounded-xl border text-xs sm:text-sm font-medium ${
                      topupBanner.type === 'ok'
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                        : 'border-red-200 bg-red-50 text-red-800'
                    }`}
                  >
                    {topupBanner.text}
                  </div>
                )}

                {telegramPurchaseBot?.enabled && (
                  <div className="rounded-xl border-2 border-[#D4AF37] bg-[#FCFBF7] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <div className="text-sm font-bold text-[#7A5B11] flex items-center gap-2">
                        <Sparkles className="w-4 h-4 text-[#C69316] shrink-0" />
                        <span>AUTOMATED TELEGRAM BOT RECHARGE ACTIVE</span>
                      </div>
                      <p className="text-xs text-[#8C6D1F]">
                        Purchase any Stars, USDT, GRAM, or VIP package directly in our Telegram bot
                        {telegramPurchaseBot.username ? ` (@${telegramPurchaseBot.username})` : ''}, then
                        redeem the delivered code on this website under REDEEM BALANCE CODE.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                      {!getSafeHttpUrl(telegramPurchaseBot.botUrl) && (
                        <span className="px-4 py-2 rounded-lg border border-amber-300 bg-amber-50 text-amber-800 text-xs font-semibold">
                          Telegram bot link pending verification
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => setSubTab('redeem')}
                        className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg border border-[#D4AF37] bg-white hover:bg-[#F5EEDB] text-[#7A5B11] text-xs font-bold uppercase cursor-pointer"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        <span>REDEEM BALANCE CODE</span>
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="text-xs text-[#8C6D1F]">
                    {selectedPackageId &&
                      (() => {
                        const sel = packages.find((p) => p.id === selectedPackageId);
                        if (!sel) return null;
                        return (
                          <span>
                            Selected: <strong>{sel.name}</strong> ({sel.stars_amount} Telegram Stars
                            &rarr; <strong>{formatPoints(sel.credited_balance)} balance points</strong>)
                          </span>
                        );
                      })()}
                  </div>
                  {telegramPurchaseBot?.enabled ? (
                    getSafeHttpUrl(telegramPurchaseBot.botUrl) ? (
                      <a
                        href={getSafeHttpUrl(telegramPurchaseBot.botUrl)}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => void refreshBotStatus()}
                        className="inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs sm:text-sm font-bold tracking-wide uppercase transition-colors"
                      >
                        <span>REQUEST TOP-UP</span>
                        <ExternalLink className="w-4 h-4" />
                      </a>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleBotRedirectClick()}
                        className="inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs sm:text-sm font-bold tracking-wide uppercase transition-colors cursor-pointer"
                      >
                        <span>REQUEST TOP-UP</span>
                        <ExternalLink className="w-4 h-4" />
                      </button>
                    )
                  ) : (
                    <button
                      type="button"
                      disabled={!selectedPackageId || requestingTopup}
                      onClick={() => void handleRequestTopup()}
                      className="px-6 py-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 text-white text-xs sm:text-sm font-bold tracking-wide uppercase transition-colors cursor-pointer"
                    >
                      {requestingTopup ? 'SUBMITTING...' : 'REQUEST TOP-UP'}
                    </button>
                  )}
                </div>
              </>
            )}

            {/* CRYPTOCURRENCY PAYMENT FLOW (USDT – TRON TRC20 / GRAM – TON) */}
            {paymentMethod !== 'TELEGRAM_STARS' && (
              <>
                {cryptoPackages.length === 0 ? (
                  <div className="p-6 text-center rounded-xl border border-[#EFE7D4] text-xs text-[#9A7B2C]">
                    No cryptocurrency packages are currently available.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
                    {cryptoPackages.map((pkg) => {
                      const isSelected = selectedCryptoPkgId === pkg.id;
                      const outOfStock = !pkg.in_stock;
                      return (
                        <button
                          key={pkg.id}
                          type="button"
                          onClick={() => {
                            setSelectedCryptoPkgId(pkg.id);
                            if (outOfStock) {
                              setTopupBanner({
                                type: 'err',
                                text: 'There are currently no available codes for this package. Please try again later.',
                              });
                            } else {
                              setTopupBanner(null);
                            }
                          }}
                          className={`text-start rounded-xl p-4 border-2 transition-all cursor-pointer flex flex-col justify-between gap-3 ${
                            outOfStock
                              ? 'bg-neutral-50 border-red-200 opacity-85'
                              : isSelected
                              ? 'bg-black border-[#D4AF37] shadow-lg'
                              : 'bg-[#FCFBF7] border-[#E8DFC8] hover:border-[#D4AF37]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`font-display text-sm font-bold ${
                                outOfStock
                                  ? 'text-neutral-600'
                                  : isSelected
                                  ? 'text-[#ECD06F]'
                                  : 'text-[#7A5B11]'
                              }`}
                            >
                              {pkg.name}
                            </span>
                            {outOfStock ? (
                              <span className="px-2 py-0.5 rounded bg-red-100 text-red-700 text-[10px] font-bold uppercase">
                                OUT OF STOCK
                              </span>
                            ) : (
                              isSelected && <CheckCircle2 className="w-4 h-4 text-[#ECD06F] shrink-0" />
                            )}
                          </div>

                          <div className="space-y-1.5">
                            <p
                              className={`font-mono-tabular text-lg font-bold ${
                                outOfStock
                                  ? 'text-neutral-600'
                                  : isSelected
                                  ? 'text-white'
                                  : 'text-[#5F4509]'
                              }`}
                            >
                              ${pkg.usdt_amount.toFixed(2)} USD
                            </p>
                            <p
                              className={`text-xs font-bold font-mono-tabular ${
                                outOfStock
                                  ? 'text-neutral-500'
                                  : isSelected
                                  ? 'text-[#ECD06F]'
                                  : 'text-emerald-700'
                              }`}
                            >
                              +{formatPoints(pkg.computed_website_stars)} Stars
                            </p>
                            <p className="text-[11px] text-[#9A7B2C]">
                              {outOfStock
                                ? 'No codes available'
                                : `${pkg.available_codes_count} code(s) ready`}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}

                {paymentMethod === 'USDT_TRC20' && (
                  <div className="p-3.5 rounded-xl bg-[#FCFBF7] border border-[#EFE7D4] space-y-1.5">
                    <label className="block text-xs font-bold text-[#7A5B11]">
                      Your Sending TRON Wallet Address (Optional — helps match instant TRC20 transfers)
                    </label>
                    <input
                      type="text"
                      value={cryptoSenderWalletInput}
                      onChange={(e) => setCryptoSenderWalletInput(e.target.value)}
                      placeholder="Optional: T... TRON wallet address you will pay from"
                      className="w-full px-3 py-2 text-xs font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                    />
                  </div>
                )}

                {topupBanner && (
                  <div
                    className={`p-3.5 rounded-xl border text-xs sm:text-sm font-medium ${
                      topupBanner.type === 'ok'
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                        : 'border-red-200 bg-red-50 text-red-800'
                    }`}
                  >
                    {topupBanner.text}
                  </div>
                )}

                {(() => {
                  const chosen = cryptoPackages.find((p) => p.id === selectedCryptoPkgId);
                  const isOutOfStock = !chosen || !chosen.in_stock;
                  return (
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <div className="text-xs text-[#8C6D1F]">
                        {chosen ? (
                          isOutOfStock ? (
                            <span className="font-bold text-red-700">
                              OUT OF STOCK — There are currently no available codes for this package. Please try again later.
                            </span>
                          ) : (
                            <span>
                              Selected: <strong>{chosen.name}</strong> (${chosen.usdt_amount.toFixed(2)}{' '}
                              via{' '}
                              <strong>
                                {paymentMethod === 'USDT_TRC20' ? 'USDT (TRON TRC20)' : 'GRAM (TON)'}
                              </strong>{' '}
                              &rarr; <strong>+{formatPoints(chosen.computed_website_stars)} Stars</strong>)
                            </span>
                          )
                        ) : null}
                      </div>
                      <button
                        type="button"
                        disabled={isOutOfStock || creatingCryptoOrder}
                        onClick={() => void handleCreateCryptoOrder()}
                        className="px-6 py-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 text-white text-xs sm:text-sm font-bold tracking-wide uppercase transition-colors cursor-pointer"
                      >
                        {creatingCryptoOrder ? 'CREATING ORDER...' : 'CREATE CRYPTO PAYMENT ORDER'}
                      </button>
                    </div>
                  );
                })()}
              </>
            )}
          </section>

          {/* ACTIVE CRYPTO PAYMENT DETAILS & DELIVERY BOX */}
          {activeCryptoOrder && (
            <section className="rounded-xl border-2 border-[#D4AF37] bg-[#FCFBF7] p-5 sm:p-6 space-y-4 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E8DFC8] pb-3">
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#9A7B2C]">
                    Order ID: <span className="font-mono-tabular text-[#5F4509]">{activeCryptoOrder.order_uid}</span>
                  </p>
                  <h3 className="font-display text-base sm:text-lg font-bold text-[#7A5B11]">
                    {activeCryptoOrder.package_name_snapshot} &middot;{' '}
                    {activeCryptoOrder.currency} ({activeCryptoOrder.network})
                  </h3>
                </div>
                <span
                  className={`px-3 py-1 rounded-full text-xs font-bold border ${
                    activeCryptoOrder.status === 'CODE DELIVERED'
                      ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                      : activeCryptoOrder.status === 'PAYMENT CONFIRMED'
                      ? 'bg-blue-100 text-blue-800 border-blue-300'
                      : activeCryptoOrder.status === 'EXPIRED' ||
                        activeCryptoOrder.status === 'PAYMENT FAILED'
                      ? 'bg-red-100 text-red-700 border-red-200'
                      : 'bg-amber-100 text-amber-800 border-amber-300'
                  }`}
                >
                  {activeCryptoOrder.status}
                </span>
              </div>

              {activeCryptoOrder.status === 'CODE DELIVERED' &&
              activeCryptoOrder.delivered_code_snapshot ? (
                <div className="rounded-xl border-2 border-emerald-400 bg-emerald-50 p-5 space-y-3">
                  <div className="flex items-center gap-2 text-emerald-900 font-bold text-sm sm:text-base">
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                    <span>PAYMENT SUCCESSFUL!</span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-emerald-200 rounded-lg p-3.5">
                    <div>
                      <p className="text-[11px] font-bold uppercase text-emerald-700">
                        YOUR PACKAGE CODE:
                      </p>
                      <code className="font-mono-tabular text-base sm:text-lg font-bold text-[#5F4509]">
                        {activeCryptoOrder.delivered_code_snapshot}
                      </code>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          void copyToClipboard(
                            activeCryptoOrder.delivered_code_snapshot,
                            `crypto-code-${activeCryptoOrder.order_uid}`
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-bold cursor-pointer"
                      >
                        {copiedKey === `crypto-code-${activeCryptoOrder.order_uid}` ? (
                          <Check className="w-3.5 h-3.5" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>COPY CODE</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRedeemCodeInput(activeCryptoOrder.delivered_code_snapshot);
                          setSubTab('redeem');
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        <span>REDEEM BALANCE CODE</span>
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="bg-white border border-[#E8DFC8] rounded-xl p-4 space-y-2">
                      <div className="text-[11px] font-bold uppercase text-[#9A7B2C]">
                        Required Payment Amount
                      </div>
                      <div className="font-mono-tabular text-xl font-bold text-[#5F4509]">
                        {activeCryptoOrder.expected_amount_display} {activeCryptoOrder.currency}
                      </div>
                      <div className="text-xs text-[#8C6D1F]">
                        Network: <strong>{activeCryptoOrder.network}</strong> &middot; Value: $
                        {activeCryptoOrder.usd_price_snapshot.toFixed(2)} USD
                        {activeCryptoOrder.currency === 'GRAM' &&
                          ` (Rate: $${activeCryptoOrder.exchange_rate_usd.toFixed(6)}/GRAM via ${activeCryptoOrder.exchange_rate_source})`}
                      </div>
                      <div className="text-[11px] font-mono-tabular text-[#9A7B2C]">
                        Expires: {new Date(activeCryptoOrder.expires_at).toLocaleString()}
                      </div>
                    </div>

                    <div className="bg-white border border-[#E8DFC8] rounded-xl p-4 space-y-2.5">
                      <div>
                        <div className="text-[11px] font-bold uppercase text-[#9A7B2C] mb-1">
                          Receiving Wallet Address ({activeCryptoOrder.network})
                        </div>
                        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                          <code className="flex-1 min-w-0 px-2.5 py-1.5 rounded bg-[#FCFBF7] border border-[#DFD2B2] font-mono-tabular text-xs text-[#5F4509] break-all">
                            {activeCryptoOrder.receiving_wallet_address}
                          </code>
                          <button
                            type="button"
                            onClick={() =>
                              void copyToClipboard(
                                activeCryptoOrder.receiving_wallet_address,
                                `wallet-${activeCryptoOrder.order_uid}`
                              )
                            }
                            className="inline-flex items-center justify-center gap-1 px-3 py-2 sm:py-1.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-bold shrink-0 cursor-pointer"
                          >
                            {copiedKey === `wallet-${activeCryptoOrder.order_uid}` ? (
                              <Check className="w-3.5 h-3.5" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            <span>COPY WALLET ADDRESS</span>
                          </button>
                        </div>
                      </div>

                      <div>
                        <div className="text-[11px] font-bold uppercase text-[#9A7B2C] mb-1">
                          Unique Memo / Reference (Include in transfer comment/memo)
                        </div>
                        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                          <code className="flex-1 min-w-0 px-2.5 py-1.5 rounded bg-[#FCFBF7] border border-[#DFD2B2] font-mono-tabular text-xs font-bold text-[#5F4509] break-all">
                            {activeCryptoOrder.payment_memo}
                          </code>
                          <button
                            type="button"
                            onClick={() =>
                              void copyToClipboard(
                                activeCryptoOrder.payment_memo,
                                `memo-${activeCryptoOrder.order_uid}`
                              )
                            }
                            className="inline-flex items-center justify-center gap-1 px-3 py-2 sm:py-1.5 rounded-lg border border-[#D4AF37] bg-[#FCFBF7] hover:bg-[#F5EEDB] text-[#7A5B11] text-xs font-bold shrink-0 cursor-pointer"
                          >
                            {copiedKey === `memo-${activeCryptoOrder.order_uid}` ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            <span>COPY MEMO</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>

                  {activeCryptoOrder.verification_note && (
                    <div className="p-3 rounded-lg bg-white border border-[#E8DFC8] text-xs text-[#7A5B11]">
                      {activeCryptoOrder.verification_note}
                    </div>
                  )}

                  {activeCryptoOrder.status !== 'EXPIRED' &&
                    activeCryptoOrder.status !== 'PAYMENT FAILED' && (
                      <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
                        <input
                          type="text"
                          value={cryptoTxHashHint}
                          onChange={(e) => setCryptoTxHashHint(e.target.value)}
                          placeholder="Optional: Paste Transaction Hash (TXID) after sending to speed up lookup"
                          className="flex-1 px-3.5 py-2 text-xs font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                        />
                        <button
                          type="button"
                          disabled={verifyingCryptoOrder}
                          onClick={() => void handleVerifyCryptoOrder(activeCryptoOrder.order_uid)}
                          className="inline-flex items-center justify-center gap-2 px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-bold uppercase cursor-pointer shrink-0"
                        >
                          <ShieldCheck className="w-4 h-4" />
                          <span>
                            {verifyingCryptoOrder ? 'VERIFYING...' : 'VERIFY BLOCKCHAIN PAYMENT'}
                          </span>
                        </button>
                      </div>
                    )}
                </>
              )}
            </section>
          )}

          {/* Customer Crypto Payment Orders History */}
          {cryptoOrders.length > 0 && (
            <section className="bg-white border border-[#E8DFC8] rounded-xl p-5 sm:p-6 space-y-4">
              <h3 className="font-display text-base sm:text-lg font-bold tracking-wide text-[#7A5B11]">
                YOUR CRYPTO PAYMENT ORDERS
              </h3>
              <div className="overflow-x-auto border border-[#EFE7D4] rounded-xl">
                <table className="w-full text-left border-collapse text-xs sm:text-sm">
                  <thead>
                    <tr className="bg-[#FCFBF7] border-b border-[#EFE7D4] text-[#7A5B11]">
                      <th className="py-2.5 px-3 font-bold">Order ID</th>
                      <th className="py-2.5 px-3 font-bold">Method / Amount</th>
                      <th className="py-2.5 px-3 font-bold">Status</th>
                      <th className="py-2.5 px-3 font-bold">Package Code</th>
                      <th className="py-2.5 px-3 font-bold text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFE7D4]">
                    {cryptoOrders.map((ord) => (
                      <tr key={ord.id} className="hover:bg-[#FCFBF7]/70">
                        <td className="py-2.5 px-3 font-mono-tabular font-bold text-[#5F4509]">
                          {ord.order_uid}
                        </td>
                        <td className="py-2.5 px-3 font-mono-tabular text-[#5F4509]">
                          {ord.expected_amount_display} {ord.currency}{' '}
                          <span className="text-[11px] text-[#9A7B2C]">({ord.network})</span>
                        </td>
                        <td className="py-2.5 px-3">
                          <span className="inline-flex px-2 py-0.5 rounded text-[11px] font-bold bg-[#FCFBF7] border border-[#E8DFC8] text-[#7A5B11]">
                            {ord.status}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-mono-tabular font-bold text-emerald-700">
                          {ord.status === 'CODE DELIVERED' && ord.delivered_code_snapshot ? (
                            <div className="inline-flex items-center gap-1.5">
                              <code>{ord.delivered_code_snapshot}</code>
                              <button
                                type="button"
                                onClick={() =>
                                  void copyToClipboard(
                                    ord.delivered_code_snapshot,
                                    `ord-code-${ord.id}`
                                  )
                                }
                                className="p-1 text-[#7A5B11] cursor-pointer"
                              >
                                {copiedKey === `ord-code-${ord.id}` ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </div>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <button
                            type="button"
                            onClick={() => setActiveCryptoOrderUid(ord.order_uid)}
                            className="px-3 py-1 rounded-lg border border-[#DFD2B2] bg-[#FCFBF7] hover:bg-[#F5EEDB] text-xs font-bold text-[#7A5B11] cursor-pointer"
                          >
                            View Details
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Customer Top-Up Requests Notification — Strictly 4 Columns (Hidden when Bot is active & no legacy orders exist) */}
          {(!telegramPurchaseBot?.enabled || orders.length > 0) && (
            <section className="bg-white border border-[#E8DFC8] rounded-xl p-5 sm:p-6 space-y-4">
              <h3 className="font-display text-base sm:text-lg font-bold tracking-wide text-[#7A5B11]">
                YOUR TOP-UP REQUESTS
              </h3>
              <div className="overflow-x-auto border border-[#EFE7D4] rounded-xl">
                <table className="w-full text-left border-collapse text-xs sm:text-sm">
                  <thead>
                    <tr className="bg-[#FCFBF7] border-b border-[#EFE7D4] text-[#7A5B11]">
                      <th className="py-2.5 px-3.5 font-bold whitespace-nowrap">Order ID</th>
                      <th className="py-2.5 px-3.5 font-bold whitespace-nowrap">Payment</th>
                      <th className="py-2.5 px-3.5 font-bold whitespace-nowrap">Credited</th>
                      <th className="py-2.5 px-3.5 font-bold whitespace-nowrap text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFE7D4]">
                    {orders.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-6 px-4 text-center text-[#9A7B2C] text-xs">
                          You have not submitted any balance top-up requests yet.
                        </td>
                      </tr>
                    ) : (
                      orders.map((ord) => {
                        const safePayUrl = getSafeHttpUrl(ord.payment_url);
                        return (
                          <tr key={ord.id} className="hover:bg-[#FCFBF7]/70">
                            <td className="py-3 px-3.5 font-mono-tabular font-bold text-[#5F4509] whitespace-nowrap">
                              {ord.order_uid}
                            </td>
                            <td className="py-3 px-3.5 font-mono-tabular whitespace-nowrap text-[#5F4509]">
                              {ord.stars_amount_snapshot} Stars
                            </td>
                            <td className="py-3 px-3.5 font-mono-tabular font-bold text-emerald-700 whitespace-nowrap">
                              +{formatPoints(ord.credited_balance_snapshot)} Stars
                            </td>
                            <td className="py-3 px-3.5 whitespace-nowrap text-right">
                              {ord.status === 'COMPLETED' ? (
                                <span className="text-xs font-bold text-emerald-700">Completed</span>
                              ) : ord.payment_status === 'PAID' ? (
                                <button
                                  type="button"
                                  onClick={() => setSubTab('redeem')}
                                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer"
                                >
                                  <KeyRound className="w-3.5 h-3.5" />
                                  <span>REDEEM CODE</span>
                                </button>
                              ) : ord.payment_status === 'UNPAID' &&
                                ord.status !== 'CANCELLED' &&
                                safePayUrl ? (
                                <a
                                  href={safePayUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-bold"
                                >
                                  <span>PAY NOW</span>
                                  <ExternalLink className="w-3 h-3" />
                                </a>
                              ) : ord.status === 'CANCELLED' ? (
                                <span className="text-xs font-semibold text-red-700">Cancelled</span>
                              ) : (
                                <span className="text-xs text-[#9A7B2C]">Pending</span>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>
      )}

      {/* ================= TAB 2: REDEEM BALANCE CODE ================= */}
      {subTab === 'redeem' && (
        <section className="bg-white border border-[#E8DFC8] rounded-xl p-5 sm:p-6 max-w-xl space-y-4">
          <div>
            <h2 className="font-display text-lg sm:text-xl font-bold text-[#7A5B11]">
              REDEEM BALANCE CODE
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-[#9A7B2C]">
              Enter your recharge code below (supports codes issued by admin or purchased via our Telegram Bot).
            </p>
          </div>

          <form onSubmit={handleRedeemCode} className="space-y-4">
            <input
              type="text"
              required
              autoComplete="off"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              value={redeemCodeInput}
              onChange={(e) => {
                setRedeemCodeInput(e.target.value);
                if (redeemError) setRedeemError(null);
              }}
              placeholder="Paste your code here"
              className="w-full px-4 py-3 text-sm font-mono-tabular uppercase bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] placeholder:normal-case focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
            />

            {redeemError && (
              <div className="p-3.5 rounded-lg border border-red-200 bg-red-50 text-red-700 text-xs font-semibold">
                {redeemError}
              </div>
            )}

            {redeemSuccess && (
              <div className="p-4 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-900 text-xs sm:text-sm font-bold flex items-center gap-2">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                <span>{redeemSuccess}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={redeeming}
              className="w-full sm:w-auto px-6 py-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 text-white text-sm font-bold tracking-wide uppercase transition-colors cursor-pointer"
            >
              {redeeming ? 'REDEEMING...' : 'REDEEM CODE'}
            </button>
          </form>
        </section>
      )}

      {/* ================= TAB 3: TRANSACTION HISTORY ================= */}
      {subTab === 'transactions' && (
        <section className="bg-white border border-[#E8DFC8] rounded-xl p-5 sm:p-6 space-y-4">
          <h2 className="font-display text-lg font-bold text-[#7A5B11]">TRANSACTION HISTORY</h2>
          <div className="overflow-x-auto border border-[#EFE7D4] rounded-xl">
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="bg-[#FCFBF7] border-b border-[#EFE7D4] text-[#7A5B11]">
                  <th className="py-2.5 px-3 font-bold whitespace-nowrap">Transaction ID</th>
                  <th className="py-2.5 px-3 font-bold whitespace-nowrap">Type</th>
                  <th className="py-2.5 px-3 font-bold whitespace-nowrap">Added</th>
                  <th className="py-2.5 px-3 font-bold whitespace-nowrap">Deducted</th>
                  <th className="py-2.5 px-3 font-bold whitespace-nowrap">Balance After</th>
                  <th className="py-2.5 px-3 font-bold whitespace-nowrap">Order ID</th>
                  <th className="py-2.5 px-3 font-bold whitespace-nowrap">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFE7D4]">
                {transactions.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-6 px-4 text-center text-[#9A7B2C] text-xs">
                      No balance transactions recorded yet.
                    </td>
                  </tr>
                ) : (
                  transactions.map((tx) => (
                    <tr key={tx.id} className="hover:bg-[#FCFBF7]/70">
                      <td className="py-2.5 px-3 font-mono-tabular font-semibold text-[#5F4509] whitespace-nowrap">
                        {tx.tx_uid}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded text-[11px] font-bold ${
                            tx.tx_type === 'TOP-UP CREDIT'
                              ? 'bg-emerald-100 text-emerald-800'
                              : tx.tx_type === 'PRODUCT PURCHASE'
                              ? 'bg-blue-100 text-blue-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {tx.tx_type}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-mono-tabular font-bold text-emerald-700 whitespace-nowrap">
                        {tx.amount_added > 0 ? `+${formatPoints(tx.amount_added)}` : '—'}
                      </td>
                      <td className="py-2.5 px-3 font-mono-tabular font-bold text-red-700 whitespace-nowrap">
                        {tx.amount_deducted > 0 ? `-${formatPoints(tx.amount_deducted)}` : '—'}
                      </td>
                      <td className="py-2.5 px-3 font-mono-tabular font-bold text-[#7A5B11] whitespace-nowrap">
                        {formatPoints(tx.balance_after)} pts
                      </td>
                      <td className="py-2.5 px-3 font-mono-tabular text-xs text-[#8C6D1F] whitespace-nowrap">
                        {tx.related_order_id || '—'}
                      </td>
                      <td className="py-2.5 px-3 font-mono-tabular text-xs text-[#9A7B2C] whitespace-nowrap">
                        {new Date(tx.created_at).toLocaleString()}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* ================= TAB 4: PURCHASE HISTORY ================= */}
      {subTab === 'purchases' && (
        <section className="bg-white border border-[#E8DFC8] rounded-xl p-5 sm:p-6 space-y-4">
          <h2 className="font-display text-lg font-bold text-[#7A5B11]">PURCHASE HISTORY</h2>
          <div className="overflow-x-auto border border-[#EFE7D4] rounded-xl">
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="bg-[#FCFBF7] border-b border-[#EFE7D4] text-[#7A5B11]">
                  <th className="py-2.5 px-3 font-bold whitespace-nowrap">Order ID</th>
                  <th className="py-2.5 px-3 font-bold">Product</th>
                  <th className="py-2.5 px-3 font-bold whitespace-nowrap">Deducted</th>
                  <th className="py-2.5 px-3 font-bold whitespace-nowrap">Product Code</th>
                  <th className="py-2.5 px-3 font-bold whitespace-nowrap">Date</th>
                  <th className="py-2.5 px-3 font-bold whitespace-nowrap text-right">Access</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFE7D4]">
                {purchases.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 px-4 text-center text-[#9A7B2C] text-xs">
                      No completed product purchases yet.
                    </td>
                  </tr>
                ) : (
                  purchases.map((pur) => {
                    const safeDl = getSafeHttpUrl(pur.download_link);
                    return (
                      <tr key={pur.id} className="hover:bg-[#FCFBF7]/70">
                        <td className="py-2.5 px-3 font-mono-tabular font-semibold text-[#5F4509] whitespace-nowrap">
                          {pur.order_uid}
                        </td>
                        <td className="py-2.5 px-3 font-bold text-[#7A5B11]">
                          {pur.file_name_snapshot}
                        </td>
                        <td className="py-2.5 px-3 font-mono-tabular font-bold text-red-700 whitespace-nowrap">
                          -{formatPoints(pur.amount_deducted)} pts
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <code className="px-2 py-0.5 rounded bg-[#FCFBF7] border border-[#DFD2B2] font-mono-tabular font-bold text-[#5F4509]">
                              {pur.product_code}
                            </code>
                            <button
                              type="button"
                              onClick={() =>
                                void copyToClipboard(pur.product_code, `pur-code-${pur.id}`)
                              }
                              className="p-1 rounded hover:bg-[#FAF7F0] text-[#7A5B11] cursor-pointer"
                              title="Copy Product Code"
                            >
                              {copiedKey === `pur-code-${pur.id}` ? (
                                <Check className="w-3.5 h-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-mono-tabular text-xs text-[#9A7B2C] whitespace-nowrap">
                          {new Date(pur.created_at).toLocaleString()}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap text-right">
                          {onOpenDownloadForPurchase ? (
                            <button
                              type="button"
                              onClick={() => onOpenDownloadForPurchase(pur)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-bold cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>DOWNLOAD NOW</span>
                            </button>
                          ) : safeDl ? (
                            <a
                              href={safeDl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-bold"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>DOWNLOAD NOW</span>
                            </a>
                          ) : (
                            <span className="text-xs text-[#9A7B2C]">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
