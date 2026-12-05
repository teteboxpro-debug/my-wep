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
  ShoppingBag,
  Sparkles,
  Wallet,
} from 'lucide-react';
import { ApiError, apiRequest } from '../api';

export interface TopupPackage {
  id: number;
  package_code: string;
  name: string;
  stars_amount: number;
  credited_balance: number;
  is_active: number;
  sort_order: number;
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

interface BalancePortalProps {
  initialTab?: BalanceSubTab;
  tabSelectionKey?: number;
  refreshTrigger?: number;
  onBalanceChanged?: (newBalance: number) => void;
}

function formatPoints(val: number): string {
  return Number.isInteger(val) ? String(val) : val.toFixed(2);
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

export function BalancePortal({
  initialTab = 'topup',
  tabSelectionKey = 0,
  refreshTrigger = 0,
  onBalanceChanged,
}: BalancePortalProps) {
  const [subTab, setSubTab] = useState<BalanceSubTab>(initialTab);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [balance, setBalance] = useState<number>(0);
  const [packages, setPackages] = useState<TopupPackage[]>([]);
  const [orders, setOrders] = useState<CustomerTopupOrder[]>([]);
  const [purchases, setPurchases] = useState<CustomerProductPurchase[]>([]);
  const [transactions, setTransactions] = useState<CustomerBalanceTransaction[]>([]);

  // Top-up selection state
  const [selectedPackageId, setSelectedPackageId] = useState<number | null>(null);
  const [requestingTopup, setRequestingTopup] = useState(false);
  const [topupBanner, setTopupBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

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
        const res = await apiRequest<{
          balance: number;
          packages: TopupPackage[];
          orders: CustomerTopupOrder[];
          purchases: CustomerProductPurchase[];
          transactions: CustomerBalanceTransaction[];
        }>('/api/balance/summary');
        setBalance(res.balance);
        setPackages(res.packages || []);
        setOrders(res.orders || []);
        setPurchases(res.purchases || []);
        setTransactions(res.transactions || []);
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

  useEffect(() => {
    void loadSummary(false);
  }, [loadSummary]);

  useEffect(() => {
    if (refreshTrigger > 0) {
      void loadSummary(true);
    }
  }, [refreshTrigger, loadSummary]);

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

  async function handleRequestTopup() {
    if (!selectedPackageId) {
      setTopupBanner({ type: 'err', text: 'Please select a package first.' });
      return;
    }
    setRequestingTopup(true);
    setTopupBanner(null);
    try {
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
      setTopupBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to submit top-up request.',
      });
    } finally {
      setRequestingTopup(false);
    }
  }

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
      }>('/api/balance/redeem', {
        method: 'POST',
        body: { code: cleaned },
      });
      setRedeemSuccess(
        `${res.message} (+${formatPoints(res.creditedAmount)} points — New Balance: ${formatPoints(
          res.newBalance
        )} points)`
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

  // Active customer notifications (Payment Links sent & Unredeemed Confirmed Codes)
  const paymentReadyOrders = orders.filter(
    (o) =>
      o.payment_status === 'UNPAID' &&
      o.status !== 'CANCELLED' &&
      Boolean(getSafeHttpUrl(o.payment_url))
  );
  const codeReadyOrders = orders.filter(
    (o) =>
      o.payment_status === 'PAID' &&
      o.recharge_code_status === 'ISSUED' &&
      Boolean(o.recharge_code)
  );

  return (
    <div className="space-y-6">
      {/* CURRENT BALANCE Header Card */}
      <section className="bg-black border border-[#D4AF37]/60 rounded-xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-md">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-xl bg-[#1A1508] border border-[#D4AF37] flex items-center justify-center shrink-0">
            <Wallet className="w-6 h-6 text-[#ECD06F]" />
          </div>
          <div>
            <p className="text-xs font-bold tracking-widest uppercase text-[#BFA043]">
              CURRENT BALANCE
            </p>
            <p className="mt-0.5 font-mono-tabular text-2xl sm:text-3xl font-bold text-[#ECD06F]">
              {loading ? '...' : formatPoints(balance)}{' '}
              <span className="text-sm font-semibold text-[#D4AF37]">pts</span>
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void loadSummary(true)}
          disabled={refreshing}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          <span>Refresh Balance</span>
        </button>
      </section>

      {/* PART 5 — Payment Link Notifications */}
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
                    <span>To recharge your balance, click PAY.</span>
                  </div>
                  <p className="text-xs text-[#8C6D1F]">
                    Order <span className="font-mono-tabular font-bold">{order.order_uid}</span>{' '}
                    &middot; <span className="font-bold">{order.package_name_snapshot}</span>{' '}
                    &middot; Payment:{' '}
                    <span className="font-mono-tabular font-bold">
                      {order.stars_amount_snapshot} Telegram Stars
                    </span>{' '}
                    &middot; Receives:{' '}
                    <span className="font-mono-tabular font-bold">
                      {formatPoints(order.credited_balance_snapshot)} pts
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

      {/* PART 6 — Confirmed Payment & Recharge Code Notifications */}
      {codeReadyOrders.length > 0 && (
        <div className="space-y-3">
          {codeReadyOrders.map((order) => (
            <div
              key={`code-notif-${order.id}`}
              className="rounded-xl border-2 border-emerald-400 bg-emerald-50 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm"
            >
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-sm font-bold text-emerald-900">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>
                    Your payment has been confirmed. Enter your recharge code to receive your
                    balance.
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2.5 text-xs text-emerald-800">
                  <span>
                    Order <span className="font-mono-tabular font-bold">{order.order_uid}</span> (
                    {order.package_name_snapshot} &rarr;{' '}
                    <span className="font-bold">
                      +{formatPoints(order.credited_balance_snapshot)} pts
                    </span>
                    )
                  </span>
                  <code className="px-2.5 py-1 rounded bg-white border border-emerald-300 font-mono-tabular text-sm font-bold text-emerald-950 tracking-wider">
                    {order.recharge_code}
                  </code>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    order.recharge_code &&
                    void copyToClipboard(order.recharge_code, `order-code-${order.id}`)
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-bold uppercase cursor-pointer"
                >
                  {copiedKey === `order-code-${order.id}` ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>COPIED</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>COPY CODE</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (order.recharge_code) setRedeemCodeInput(order.recharge_code);
                    setSubTab('redeem');
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold uppercase cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>REDEEM</span>
                </button>
              </div>
            </div>
          ))}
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
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold tracking-wide transition-colors cursor-pointer ${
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
            <div>
              <h2 className="font-display text-lg sm:text-xl font-bold text-[#7A5B11]">
                BALANCE TOP-UP
              </h2>
              <p className="mt-1 text-xs text-[#9A7B2C]">
                Select a top-up package and click REQUEST TOP-UP. An administrator will send your
                personal Telegram Stars payment link directly to your account.
              </p>
            </div>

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
              <button
                type="button"
                disabled={!selectedPackageId || requestingTopup}
                onClick={() => void handleRequestTopup()}
                className="px-6 py-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 text-white text-xs sm:text-sm font-bold tracking-wide uppercase transition-colors cursor-pointer"
              >
                {requestingTopup ? 'SUBMITTING...' : 'REQUEST TOP-UP'}
              </button>
            </div>
          </section>

          {/* Customer Top-Up Orders Table */}
          <section className="bg-white border border-[#E8DFC8] rounded-xl p-5 sm:p-6 space-y-4">
            <h3 className="text-base font-bold text-[#7A5B11]">Your Top-Up Requests</h3>
            <div className="overflow-x-auto border border-[#EFE7D4] rounded-xl">
              <table className="w-full text-left border-collapse text-xs sm:text-sm">
                <thead>
                  <tr className="bg-[#FCFBF7] border-b border-[#EFE7D4] text-[#7A5B11]">
                    <th className="py-2.5 px-3 font-bold whitespace-nowrap">Order ID</th>
                    <th className="py-2.5 px-3 font-bold whitespace-nowrap">Package</th>
                    <th className="py-2.5 px-3 font-bold whitespace-nowrap">Payment</th>
                    <th className="py-2.5 px-3 font-bold whitespace-nowrap">Credited</th>
                    <th className="py-2.5 px-3 font-bold whitespace-nowrap">Status</th>
                    <th className="py-2.5 px-3 font-bold whitespace-nowrap">Date</th>
                    <th className="py-2.5 px-3 font-bold whitespace-nowrap text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFE7D4]">
                  {orders.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-6 px-4 text-center text-[#9A7B2C] text-xs">
                        You have not submitted any balance top-up requests yet.
                      </td>
                    </tr>
                  ) : (
                    orders.map((ord) => {
                      const safePayUrl = getSafeHttpUrl(ord.payment_url);
                      return (
                        <tr key={ord.id} className="hover:bg-[#FCFBF7]/70">
                          <td className="py-2.5 px-3 font-mono-tabular font-bold text-[#5F4509] whitespace-nowrap">
                            {ord.order_uid}
                          </td>
                          <td className="py-2.5 px-3 font-semibold text-[#7A5B11] whitespace-nowrap">
                            {ord.package_name_snapshot}
                          </td>
                          <td className="py-2.5 px-3 font-mono-tabular whitespace-nowrap">
                            {ord.stars_amount_snapshot} Stars
                          </td>
                          <td className="py-2.5 px-3 font-mono-tabular font-bold text-emerald-700 whitespace-nowrap">
                            +{formatPoints(ord.credited_balance_snapshot)} pts
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span
                              className={`inline-flex px-2 py-0.5 rounded text-[11px] font-bold ${
                                ord.status === 'COMPLETED'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : ord.status === 'CODE_SENT' || ord.status === 'PAID'
                                  ? 'bg-blue-100 text-blue-800'
                                  : ord.status === 'CANCELLED'
                                  ? 'bg-red-100 text-red-700'
                                  : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {ord.status}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 font-mono-tabular text-xs text-[#9A7B2C] whitespace-nowrap">
                            {new Date(ord.created_at).toLocaleString()}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap text-right">
                            {ord.payment_status === 'UNPAID' &&
                            ord.status !== 'CANCELLED' &&
                            safePayUrl ? (
                              <a
                                href={safePayUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-bold"
                              >
                                <span>PAY NOW</span>
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            ) : ord.payment_status === 'PAID' &&
                              ord.recharge_code &&
                              ord.recharge_code_status === 'ISSUED' ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setRedeemCodeInput(ord.recharge_code || '');
                                  setSubTab('redeem');
                                }}
                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer"
                              >
                                <span>USE CODE</span>
                              </button>
                            ) : (
                              <span className="text-xs text-[#9A7B2C]">
                                {ord.status === 'PENDING'
                                  ? 'Awaiting payment link'
                                  : ord.status === 'COMPLETED'
                                  ? 'Credited'
                                  : ord.status === 'PAID'
                                  ? 'Awaiting code'
                                  : '—'}
                              </span>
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
              Enter your recharge code below.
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
                          {safeDl ? (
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
