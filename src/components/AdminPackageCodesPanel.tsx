import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Coins,
  Crown,
  History,
  KeyRound,
  Link2,
  Package,
  Plus,
  Power,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  Wallet,
  Wand2,
  X,
} from 'lucide-react';
import { ApiError, apiRequest } from '../api';
import type { Language } from '../types';

type PackageCodeSection = 'STARS' | 'USDT' | 'VIP_ACCESS' | 'FREE_ACCESS';
type PackageAutoGenSection = 'STARS' | 'USDT' | 'VIP_ACCESS';
type PackageAutoGenStatus = 'IDLE' | 'GENERATED' | 'AT_TARGET' | 'PACKAGE_DISABLED' | 'ERROR';
type PanelSubTab =
  | 'stars'
  | 'usdt'
  | 'vip_access'
  | 'free_access'
  | 'app_connection'
  | 'crypto_settings'
  | 'crypto_history';
type UsdtRoundingMode = 'EXACT_2DP' | 'FLOOR' | 'ROUND';

interface PackageCodeSettings {
  id: number;
  stars_unit_amount: number;
  usd_per_stars_unit: number;
  usdt_rounding_mode: UsdtRoundingMode;
  vip_stars_price: number;
  vip_usdt_price: number;
  free_store_app_verification_enabled: number;
  free_app_code_ttl_minutes: number;
  updated_at: string;
}

interface TopupPackageItem {
  id: number;
  package_code: string;
  name: string;
  stars_amount: number;
  credited_balance: number;
  is_active: number;
}

interface UsdtPackageItem {
  id: number;
  package_code: string;
  name: string;
  usdt_amount: number;
  is_active: number;
  sort_order: number;
  computed_website_stars: number;
}

interface VipOptionItem {
  key: 'VIP_200_STARS' | 'VIP_USDT_2_55';
  label: string;
  paymentMethod: string;
  defaultAmountLabel: string;
}

interface SectionStats {
  total: number;
  available: number;
  reserved: number;
  delivered: number;
  redeemed: number;
  expired: number;
  disabled: number;
}

interface PackageCodeRow {
  id: number;
  section: PackageCodeSection;
  package_ref_key: string;
  package_label_snapshot: string;
  batch_id: number | null;
  code: string;
  status: 'AVAILABLE' | 'RESERVED' | 'SOLD' | 'DELIVERED' | 'REDEEMED' | 'EXPIRED' | 'DISABLED';
  payment_method: string;
  payment_reference: string;
  assigned_customer_id: number | null;
  assigned_customer_code: string;
  telegram_user_id: string;
  reserved_at: string | null;
  delivered_at: string | null;
  redeemed_at: string | null;
  expires_at: string | null;
  created_at: string;
}

interface BatchRow {
  id: number;
  batch_uid: string;
  section: PackageCodeSection;
  package_ref_key: string;
  package_label_snapshot: string;
  code_count: number;
  note: string;
  created_by_admin: string;
  created_at: string;
}

interface DeliveryHistoryRow {
  id: number;
  code_id: number | null;
  section: string;
  package_ref_key: string;
  action: string;
  customer_code: string;
  telegram_user_id: string;
  payment_method: string;
  payment_reference: string;
  admin_username: string;
  details: string;
  created_at: string;
}

interface FreeVerificationLogRow {
  id: number;
  code_hint: string;
  code_source: 'FUTURE_APP' | 'ADMIN_BATCH';
  telegram_user_id: string;
  status: string;
  expires_at: string;
  created_at: string;
  redeemed_at: string | null;
  resulting_free_user_code: string;
  note: string;
}

interface AppConnectionConfig {
  api_base_url: string;
  has_api_secret: boolean;
  api_secret_hint: string;
  connection_status: 'NOT_CONNECTED' | 'CONNECTED' | 'ERROR';
  auto_sync_enabled: boolean;
  last_sync_at: string | null;
  last_error: string;
  updated_at: string;
}

interface PerPackageInventoryStat {
  section: PackageAutoGenSection;
  package_ref_key: string;
  package_label: string;
  is_active: boolean;
  available: number;
  reserved: number;
  sold_delivered: number;
  redeemed: number;
  disabled: number;
  auto_generate_enabled: boolean;
  target_available_count: number;
  last_generated_at: string | null;
  last_generation_status: PackageAutoGenStatus;
  last_generation_note: string;
}

interface PackageCodeGenerationLogRow {
  id: number;
  section: PackageAutoGenSection;
  package_ref_key: string;
  package_label_snapshot: string;
  trigger_reason: string;
  previous_available_count: number;
  target_count: number;
  generated_count: number;
  available_after_count: number;
  status: string;
  note: string;
  created_at: string;
}

interface OverviewPayload {
  ok: boolean;
  settings: PackageCodeSettings;
  starsPackages: TopupPackageItem[];
  usdtPackages: UsdtPackageItem[];
  vipOptions: VipOptionItem[];
  statsBySection: Record<PackageCodeSection, SectionStats>;
  batches: BatchRow[];
  history: DeliveryHistoryRow[];
  freeVerificationLogs: FreeVerificationLogRow[];
  appConnection: AppConnectionConfig;
  packageInventoryStats?: PerPackageInventoryStat[];
  generationLogs?: PackageCodeGenerationLogRow[];
}

interface CryptoPaymentSettingsData {
  usdt_enabled: boolean;
  has_trongrid_api_key: boolean;
  trongrid_api_key_hint: string;
  usdt_wallet_address: string;
  usdt_wallet_hex: string;
  usdt_network: string;
  usdt_contract_address: string;
  usdt_decimals: number;
  usdt_required_confirmations: number;
  usdt_verification_status: string;
  usdt_connection_status: string;
  usdt_last_verified_at: string | null;
  usdt_last_error: string;
  gram_enabled: boolean;
  has_toncenter_api_key: boolean;
  toncenter_api_key_hint: string;
  gram_wallet_address: string;
  gram_wallet_raw: string;
  gram_contract_address: string;
  gram_contract_raw: string;
  gram_contract_verified: boolean;
  gram_verified_decimals: number | null;
  gram_verified_symbol: string;
  gram_verified_name: string;
  gram_network: string;
  gram_verification_status: string;
  gram_connection_status: string;
  gram_last_verified_at: string | null;
  gram_last_error: string;
  updated_at: string;
}

interface CryptoPaymentOrderAdminRow {
  id: number;
  order_uid: string;
  user_id: number;
  user_code_snapshot: string;
  username_snapshot: string;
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

const EMPTY_STATS: SectionStats = {
  total: 0,
  available: 0,
  reserved: 0,
  delivered: 0,
  redeemed: 0,
  expired: 0,
  disabled: 0,
};

function generateClientRandomCode(prefix = 'FSAPP'): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const arr = new Uint8Array(12);
  window.crypto.getRandomValues(arr);
  let out = '';
  for (let i = 0; i < arr.length; i++) {
    out += alphabet[arr[i] % alphabet.length];
  }
  return `${prefix}-${out.slice(0, 4)}-${out.slice(4, 8)}-${out.slice(8, 12)}`;
}

function getStatusBadgeClass(status: string): string {
  switch (status) {
    case 'AVAILABLE':
    case 'GENERATED':
      return 'bg-emerald-100 text-emerald-800 border-emerald-200';
    case 'RESERVED':
    case 'AT_TARGET':
      return 'bg-sky-100 text-sky-800 border-sky-200';
    case 'SOLD':
    case 'DELIVERED':
      return 'bg-blue-100 text-blue-800 border-blue-200';
    case 'REDEEMED':
    case 'PACKAGE_DISABLED':
      return 'bg-amber-100 text-amber-800 border-amber-200';
    case 'EXPIRED':
    case 'ERROR':
      return 'bg-red-100 text-red-700 border-red-200';
    default:
      return 'bg-neutral-100 text-neutral-600 border-neutral-200';
  }
}

export function AdminPackageCodesPanel({ lang = 'en' }: { lang?: Language }) {
  const isAr = lang === 'ar';
  const tr = useCallback((en: string, ar: string) => (isAr ? ar : en), [isAr]);

  const [subTab, setSubTab] = useState<PanelSubTab>('stars');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [overview, setOverview] = useState<OverviewPayload | null>(null);
  const [codes, setCodes] = useState<PackageCodeRow[]>([]);
  const [searchQ, setSearchQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [pkgFilter, setPkgFilter] = useState('');

  // Stars batch inputs (5 codes)
  const [starsTargetPkgId, setStarsTargetPkgId] = useState('');
  const [starsBatchInputs, setStarsBatchInputs] = useState<string[]>(['', '', '', '', '']);
  const [starsBatchNote, setStarsBatchNote] = useState('');

  // USDT batch & conversion settings (5 codes)
  const [usdtTargetPkgId, setUsdtTargetPkgId] = useState('');
  const [usdtBatchInputs, setUsdtBatchInputs] = useState<string[]>(['', '', '', '', '']);
  const [usdtBatchNote, setUsdtBatchNote] = useState('');
  const [convStarsUnit, setConvStarsUnit] = useState('100');
  const [convUsdPrice, setConvUsdPrice] = useState('1.60');
  const [convRounding, setConvRounding] = useState<UsdtRoundingMode>('EXACT_2DP');
  const [newUsdtName, setNewUsdtName] = useState('');
  const [newUsdtAmount, setNewUsdtAmount] = useState('');

  // VIP ACCESS batch & assignment (10 codes)
  const [vipOptionKey, setVipOptionKey] = useState<'VIP_200_STARS' | 'VIP_USDT_2_55'>('VIP_200_STARS');
  const [vipBatchInputs, setVipBatchInputs] = useState<string[]>(Array(10).fill(''));
  const [vipBatchNote, setVipBatchNote] = useState('');
  const [vipStarsPriceInput, setVipStarsPriceInput] = useState('200');
  const [vipUsdtPriceInput, setVipUsdtPriceInput] = useState('2.55');
  const [vipAssignCustomerId, setVipAssignCustomerId] = useState('');
  const [vipAssignPaymentRef, setVipAssignPaymentRef] = useState('');
  const [vipAssignNote, setVipAssignNote] = useState('');

  // Verified Stars/USDT delivery helper
  const [deliverPkgCustomer, setDeliverPkgCustomer] = useState('');
  const [deliverPkgRef, setDeliverPkgRef] = useState('');
  const [deliverCreditNow, setDeliverCreditNow] = useState(true);

  // FREE STORE ACCESS (10 codes + verification toggle)
  const [freeBatchInputs, setFreeBatchInputs] = useState<string[]>(Array(10).fill(''));
  const [freeBatchNote, setFreeBatchNote] = useState('');
  const [confirmEnableFreeVerifyOpen, setConfirmEnableFreeVerifyOpen] = useState(false);

  // Per-package auto-generation form drafts
  const [autoGenDrafts, setAutoGenDrafts] = useState<
    Record<string, { enabled: boolean; target: string }>
  >({});

  // On-demand VIP Package Code Generator state (STARS, USDT, VIP_ACCESS)
  const [genCountInput, setGenCountInput] = useState('10');
  const [genNoteInput, setGenNoteInput] = useState('');

  // APP CONNECTION
  const [appBaseUrl, setAppBaseUrl] = useState('');
  const [appSecretInput, setAppSecretInput] = useState('');
  const [appAutoSync, setAppAutoSync] = useState(false);

  // CRYPTO PAYMENT SETTINGS & HISTORY
  const [cryptoSettings, setCryptoSettings] = useState<CryptoPaymentSettingsData | null>(null);
  const [cryptoOrders, setCryptoOrders] = useState<CryptoPaymentOrderAdminRow[]>([]);
  const [cryptoUsdtEnabled, setCryptoUsdtEnabled] = useState(false);
  const [cryptoUsdtWallet, setCryptoUsdtWallet] = useState('');
  const [cryptoTrongridKeyInput, setCryptoTrongridKeyInput] = useState('');
  const [cryptoUsdtConfs, setCryptoUsdtConfs] = useState('19');
  const [cryptoGramEnabled, setCryptoGramEnabled] = useState(false);
  const [cryptoGramWallet, setCryptoGramWallet] = useState('');
  const [cryptoGramContract, setCryptoGramContract] = useState('');
  const [cryptoToncenterKeyInput, setCryptoToncenterKeyInput] = useState('');
  const [cryptoOrderSearch, setCryptoOrderSearch] = useState('');
  const [cryptoOrderStatusFilter, setCryptoOrderStatusFilter] = useState('ALL');
  const [cryptoOrderMethodFilter, setCryptoOrderMethodFilter] = useState('ALL');
  const [inspectedCryptoOrder, setInspectedCryptoOrder] =
    useState<CryptoPaymentOrderAdminRow | null>(null);
  const [inspectVerifyTxHash, setInspectVerifyTxHash] = useState('');
  const [resolveNoteInput, setResolveNoteInput] = useState('');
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
    }, 6000);
  }, []);

  const sectionForTab: PackageCodeSection | null =
    subTab === 'stars'
      ? 'STARS'
      : subTab === 'usdt'
      ? 'USDT'
      : subTab === 'vip_access'
      ? 'VIP_ACCESS'
      : subTab === 'free_access'
      ? 'FREE_ACCESS'
      : null;

  const loadOverviewAndCodes = useCallback(async () => {
    try {
      const ov = await apiRequest<OverviewPayload>('/api/admin/package-codes/overview');
      setOverview(ov);
      setConvStarsUnit(String(ov.settings.stars_unit_amount));
      setConvUsdPrice(String(ov.settings.usd_per_stars_unit));
      setConvRounding(ov.settings.usdt_rounding_mode);
      setVipStarsPriceInput(String(ov.settings.vip_stars_price));
      setVipUsdtPriceInput(String(ov.settings.vip_usdt_price));

      if (ov.packageInventoryStats) {
        const nextDrafts: Record<string, { enabled: boolean; target: string }> = {};
        for (const item of ov.packageInventoryStats) {
          nextDrafts[`${item.section}:${item.package_ref_key}`] = {
            enabled: item.auto_generate_enabled,
            target: String(item.target_available_count),
          };
        }
        setAutoGenDrafts(nextDrafts);
      }

      setStarsTargetPkgId((prev) => prev || (ov.starsPackages[0] ? String(ov.starsPackages[0].id) : ''));
      setUsdtTargetPkgId((prev) => prev || (ov.usdtPackages[0] ? String(ov.usdtPackages[0].id) : ''));

      setAppBaseUrl(ov.appConnection.api_base_url || '');
      setAppAutoSync(Boolean(ov.appConnection.auto_sync_enabled));

      if (sectionForTab) {
        const qs = new URLSearchParams({ section: sectionForTab, limit: '500' });
        if (pkgFilter) qs.set('packageRefKey', pkgFilter);
        if (statusFilter !== 'ALL') qs.set('status', statusFilter);
        if (searchQ.trim()) qs.set('q', searchQ.trim());
        const codeRes = await apiRequest<{ ok: boolean; codes: PackageCodeRow[] }>(
          `/api/admin/package-codes/codes?${qs.toString()}`
        );
        setCodes(codeRes.codes || []);
      }

      if (subTab === 'crypto_settings' || subTab === 'crypto_history') {
        const qs = new URLSearchParams();
        if (cryptoOrderStatusFilter !== 'ALL') qs.set('status', cryptoOrderStatusFilter);
        if (cryptoOrderMethodFilter !== 'ALL') qs.set('method', cryptoOrderMethodFilter);
        if (cryptoOrderSearch.trim()) qs.set('q', cryptoOrderSearch.trim());
        const cryptoRes = await apiRequest<{
          ok: boolean;
          settings: CryptoPaymentSettingsData;
          orders: CryptoPaymentOrderAdminRow[];
        }>(`/api/admin/package-codes/crypto/overview?${qs.toString()}`);
        setCryptoSettings(cryptoRes.settings);
        setCryptoOrders(cryptoRes.orders || []);
        setCryptoUsdtEnabled(cryptoRes.settings.usdt_enabled);
        setCryptoUsdtWallet(cryptoRes.settings.usdt_wallet_address || '');
        setCryptoUsdtConfs(String(cryptoRes.settings.usdt_required_confirmations || 19));
        setCryptoGramEnabled(cryptoRes.settings.gram_enabled);
        setCryptoGramWallet(cryptoRes.settings.gram_wallet_address || '');
        setCryptoGramContract(cryptoRes.settings.gram_contract_address || '');
      }
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to load package codes data.');
    } finally {
      setLoading(false);
    }
  }, [
    cryptoOrderMethodFilter,
    cryptoOrderSearch,
    cryptoOrderStatusFilter,
    notify,
    pkgFilter,
    searchQ,
    sectionForTab,
    statusFilter,
    subTab,
  ]);

  useEffect(() => {
    void loadOverviewAndCodes();
  }, [loadOverviewAndCodes]);

  async function handleSaveBatch(
    section: PackageCodeSection,
    packageRefKey: string,
    inputs: string[],
    note: string,
    resetFn: () => void,
    extra?: { telegramUserId?: string; ttlMinutes?: number }
  ) {
    const nonEmpty = inputs.map((c) => c.trim()).filter(Boolean);
    if (nonEmpty.length === 0) {
      notify('err', tr('Please enter at least one code before saving.', 'يرجى إدخال كود واحد على الأقل قبل الحفظ.'));
      return;
    }

    setBusy(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        addedCount: number;
        codes?: PackageCodeRow[];
        stats?: SectionStats;
        packageInventoryStats?: PerPackageInventoryStat[];
      }>('/api/admin/package-codes/batches', {
        method: 'POST',
        body: {
          section,
          packageRefKey,
          codes: nonEmpty,
          note,
          ...(extra || {}),
        },
      });
      resetFn();
      if (res.stats || res.packageInventoryStats) {
        setOverview((prev) =>
          prev
            ? {
                ...prev,
                statsBySection: res.stats
                  ? { ...prev.statsBySection, [section]: res.stats }
                  : prev.statsBySection,
                packageInventoryStats: res.packageInventoryStats
                  ? [
                      ...(prev.packageInventoryStats || []).filter((p) => p.section !== section),
                      ...res.packageInventoryStats,
                    ]
                  : prev.packageInventoryStats,
              }
            : prev
        );
      }
      if (statusFilter !== 'ALL' && statusFilter !== 'AVAILABLE') {
        setStatusFilter('ALL');
      }
      if (searchQ.trim()) {
        setSearchQ('');
      }
      notify(
        'ok',
        isAr
          ? `تم حفظ ${res.addedCount} كود بنجاح.`
          : `Successfully saved ${res.addedCount} code(s) to ${section} inventory.`
      );
      await loadOverviewAndCodes();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to save code batch.');
    } finally {
      setBusy(false);
    }
  }

  async function handleGenerateCodes(section: PackageAutoGenSection, packageRefKey: string) {
    if (!packageRefKey.trim()) {
      notify('err', tr('Please select a package before generating codes.', 'يرجى اختيار الباقة قبل توليد الأكواد.'));
      return;
    }
    const count = Number(genCountInput);
    if (!Number.isInteger(count) || count < 1 || count > 500) {
      notify(
        'err',
        tr(
          'Please enter a valid number of codes between 1 and 500.',
          'يرجى إدخال عدد صحيح للأكواد بين 1 و 500.'
        )
      );
      return;
    }

    setBusy(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        generatedCount: number;
        availableBefore: number;
        availableAfter: number;
        packageRefKey: string;
        packageLabel: string;
        codes: PackageCodeRow[];
        stats: SectionStats;
        packageInventoryStats: PerPackageInventoryStat[];
        generationLogs: PackageCodeGenerationLogRow[];
      }>('/api/admin/package-codes/generate', {
        method: 'POST',
        body: {
          section,
          packageRefKey: packageRefKey.trim(),
          count,
          note: genNoteInput.trim(),
        },
      });

      if (!res.ok || res.generatedCount !== count) {
        notify(
          'err',
          tr(
            `Code generation did not complete the full batch (${res.generatedCount ?? 0}/${count}).`,
            `لم يكتمل توليد الكمية المطلوبة (${res.generatedCount ?? 0}/${count}).`
          )
        );
        return;
      }

      setGenNoteInput('');
      setOverview((prev) =>
        prev
          ? {
              ...prev,
              statsBySection: {
                ...prev.statsBySection,
                [section]: res.stats,
              },
              packageInventoryStats: [
                ...(prev.packageInventoryStats || []).filter((p) => p.section !== section),
                ...res.packageInventoryStats,
              ],
              generationLogs: [
                ...res.generationLogs,
                ...(prev.generationLogs || []).filter((l) => l.section !== section),
              ],
            }
          : prev
      );

      // Ensure newly generated AVAILABLE codes are immediately visible in the inventory table
      if (statusFilter !== 'ALL' && statusFilter !== 'AVAILABLE') {
        setStatusFilter('ALL');
      }
      if (searchQ.trim()) {
        setSearchQ('');
      }
      if (pkgFilter && pkgFilter !== packageRefKey.trim()) {
        setPkgFilter(packageRefKey.trim());
      }
      setCodes((prev) => {
        const newIds = new Set(res.codes.map((c) => c.id));
        const merged = [...res.codes, ...prev.filter((c) => !newIds.has(c.id))];
        return merged.slice(0, 500);
      });

      notify(
        'ok',
        isAr
          ? `تم توليد ${res.generatedCount} كود بنجاح.`
          : `Successfully generated ${res.generatedCount} codes.`
      );
      await loadOverviewAndCodes();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : tr('Failed to generate codes.', 'فشل توليد الأكواد.'));
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleCodeStatus(item: PackageCodeRow) {
    setBusy(true);
    try {
      await apiRequest(`/api/admin/package-codes/codes/${item.id}/toggle-status`, {
        method: 'PATCH',
      });
      notify('ok', tr('Code status updated.', 'تم تحديث حالة الكود.'));
      await loadOverviewAndCodes();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to update code status.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveUsdtConversion(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiRequest('/api/admin/package-codes/settings', {
        method: 'PUT',
        body: {
          stars_unit_amount: Number(convStarsUnit),
          usd_per_stars_unit: Number(convUsdPrice),
          usdt_rounding_mode: convRounding,
        },
      });
      notify('ok', tr('USDT conversion formula saved.', 'تم حفظ معادلة تحويل USDT.'));
      await loadOverviewAndCodes();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to save conversion settings.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateUsdtPackage(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiRequest('/api/admin/package-codes/usdt-packages', {
        method: 'POST',
        body: {
          name: newUsdtName.trim(),
          usdt_amount: Number(newUsdtAmount),
        },
      });
      setNewUsdtName('');
      setNewUsdtAmount('');
      notify('ok', tr('USDT package created.', 'تمت إضافة باقة USDT.'));
      await loadOverviewAndCodes();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to create USDT package.');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleUsdtPackage(pkgId: number) {
    setBusy(true);
    try {
      await apiRequest(`/api/admin/package-codes/usdt-packages/${pkgId}/toggle`, {
        method: 'PATCH',
      });
      await loadOverviewAndCodes();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to toggle USDT package.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteUsdtPackage(pkgId: number) {
    setBusy(true);
    try {
      await apiRequest(`/api/admin/package-codes/usdt-packages/${pkgId}`, {
        method: 'DELETE',
      });
      notify('ok', tr('USDT package deleted.', 'تم حذف باقة USDT.'));
      await loadOverviewAndCodes();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to delete USDT package.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveVipPrices(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiRequest('/api/admin/package-codes/settings', {
        method: 'PUT',
        body: {
          vip_stars_price: Number(vipStarsPriceInput),
          vip_usdt_price: Number(vipUsdtPriceInput),
        },
      });
      notify('ok', tr('VIP Access pricing updated.', 'تم تحديث أسعار VIP.'));
      await loadOverviewAndCodes();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to save VIP Access prices.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAssignVipCode(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        assigned: { code: string; customer: { user_code: string } };
      }>('/api/admin/package-codes/vip/assign-verified', {
        method: 'POST',
        body: {
          optionKey: vipOptionKey,
          customerIdentifier: vipAssignCustomerId.trim(),
          paymentReference: vipAssignPaymentRef.trim(),
          note: vipAssignNote.trim(),
        },
      });
      setVipAssignCustomerId('');
      setVipAssignPaymentRef('');
      setVipAssignNote('');
      notify(
        'ok',
        `Assigned VIP ACCESS code ${res.assigned.code} to VIP user ${res.assigned.customer.user_code}.`
      );
      await loadOverviewAndCodes();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to assign VIP Access code.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeliverVerifiedPackageCode(section: 'STARS' | 'USDT', pkgId: string) {
    if (!deliverPkgCustomer.trim() || !deliverPkgRef.trim()) {
      notify('err', tr('Enter customer User ID and payment reference.', 'أدخل معرف العميل ومرجع الدفع.'));
      return;
    }
    setBusy(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        delivered: { code: string; creditedStars: number };
      }>('/api/admin/package-codes/deliver-verified', {
        method: 'POST',
        body: {
          section,
          packageRefKey: pkgId,
          customerIdentifier: deliverPkgCustomer.trim(),
          paymentReference: deliverPkgRef.trim(),
          creditStarsImmediately: deliverCreditNow,
        },
      });
      setDeliverPkgCustomer('');
      setDeliverPkgRef('');
      notify(
        'ok',
        res.delivered.creditedStars > 0
          ? `Delivered code ${res.delivered.code} & credited ${res.delivered.creditedStars} Website Stars.`
          : `Delivered code ${res.delivered.code} to customer.`
      );
      await loadOverviewAndCodes();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to deliver package code.');
    } finally {
      setBusy(false);
    }
  }

  async function applyFreeVerificationToggle(enabled: boolean) {
    setBusy(true);
    try {
      await apiRequest('/api/admin/package-codes/free-verification', {
        method: 'PUT',
        body: { enabled },
      });
      setConfirmEnableFreeVerifyOpen(false);
      notify(
        'ok',
        enabled
          ? tr(
              'FREE STORE APP REGISTRATION VERIFICATION is now ON.',
              'تم تفعيل التحقق من تسجيل المتجر المجاني عبر التطبيق.'
            )
          : tr(
              'FREE STORE APP REGISTRATION VERIFICATION is now OFF.',
              'تم إيقاف التحقق من تسجيل المتجر المجاني عبر التطبيق.'
            )
      );
      await loadOverviewAndCodes();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to toggle verification setting.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveAutoGen(stat: PerPackageInventoryStat) {
    const key = `${stat.section}:${stat.package_ref_key}`;
    const draft = autoGenDrafts[key] || {
      enabled: stat.auto_generate_enabled,
      target: String(stat.target_available_count),
    };
    const parsedTarget = Math.trunc(Number(draft.target));
    if (!Number.isInteger(parsedTarget) || parsedTarget < 0 || parsedTarget > 5000) {
      notify(
        'err',
        tr('Target available quantity must be an integer between 0 and 5000.', 'الكمية المستهدفة يجب أن تكون عدداً صحيحاً بين 0 و 5000.')
      );
      return;
    }

    setBusy(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        replenishResult?: {
          generatedCount: number;
          availableBefore: number;
          availableAfter: number;
          status: string;
          note: string;
        };
        packageInventoryStats?: PerPackageInventoryStat[];
        generationLogs?: PackageCodeGenerationLogRow[];
        stats?: SectionStats;
      }>('/api/admin/package-codes/auto-generation', {
        method: 'PUT',
        body: {
          section: stat.section,
          packageRefKey: stat.package_ref_key,
          autoGenerateEnabled: draft.enabled,
          targetAvailableCount: parsedTarget,
        },
      });

      const status = res.replenishResult?.status || 'IDLE';
      const genCount = res.replenishResult?.generatedCount || 0;

      if (res.stats || res.packageInventoryStats || res.generationLogs) {
        setOverview((prev) =>
          prev
            ? {
                ...prev,
                statsBySection: res.stats
                  ? { ...prev.statsBySection, [stat.section]: res.stats }
                  : prev.statsBySection,
                packageInventoryStats: res.packageInventoryStats
                  ? [
                      ...(prev.packageInventoryStats || []).filter(
                        (p) => p.section !== stat.section
                      ),
                      ...res.packageInventoryStats,
                    ]
                  : prev.packageInventoryStats,
                generationLogs: res.generationLogs
                  ? [
                      ...res.generationLogs,
                      ...(prev.generationLogs || []).filter((l) => l.section !== stat.section),
                    ]
                  : prev.generationLogs,
              }
            : prev
        );
      }

      if (status === 'PACKAGE_DISABLED' || status === 'ERROR') {
        notify(
          'err',
          res.replenishResult?.note ||
            tr('Unable to auto-generate codes because this package is disabled.', 'تعذر التوليد التلقائي لأن الباقة معطلة.')
        );
      } else if (!draft.enabled && parsedTarget > 0) {
        notify(
          'err',
          tr(
            'Auto-Gen is OFF for this package — enable the Auto-Gen checkbox to trigger automatic generation, or use Generate Codes above.',
            'خيار التوليد التلقائي غير مفعّل — فعّل مربع التوليد التلقائي أو استخدم قسم توليد الأكواد أعلاه.'
          )
        );
      } else if (genCount > 0) {
        if (statusFilter !== 'ALL' && statusFilter !== 'AVAILABLE') {
          setStatusFilter('ALL');
        }
        if (searchQ.trim()) {
          setSearchQ('');
        }
        notify(
          'ok',
          isAr
            ? `تم توليد ${genCount} كود بنجاح.`
            : `Successfully generated ${genCount} codes.`
        );
      } else {
        notify(
          'ok',
          res.replenishResult?.note ||
            tr(
              `Auto-generation settings updated for ${stat.package_label}.`,
              `تم تحديث إعدادات التوليد التلقائي للباقة.`
            )
        );
      }
      await loadOverviewAndCodes();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to save auto-generation setting.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveAppConnection(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiRequest('/api/admin/package-codes/app-connection', {
        method: 'PUT',
        body: {
          api_base_url: appBaseUrl.trim(),
          ...(appSecretInput.trim() ? { api_secret: appSecretInput.trim() } : {}),
          auto_sync_enabled: appAutoSync,
        },
      });
      setAppSecretInput('');
      notify('ok', tr('App Connection settings saved.', 'تم حفظ إعدادات ربط التطبيق.'));
      await loadOverviewAndCodes();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to save App Connection settings.');
    } finally {
      setBusy(false);
    }
  }

  async function handleTestAppConnection() {
    setBusy(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        connected: boolean;
        appConnection: AppConnectionConfig;
      }>('/api/admin/package-codes/app-connection/test', {
        method: 'POST',
      });
      if (res.connected) {
        notify('ok', tr('Connection test succeeded.', 'نجح اختبار الاتصال بالتطبيق.'));
      } else {
        notify(
          'err',
          res.appConnection.last_error ||
            tr('NOT CONNECTED — FUTURE SETUP', 'غير متصل — إعداد مستقبلي')
        );
      }
      await loadOverviewAndCodes();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Connection test failed.');
    } finally {
      setBusy(false);
    }
  }

  async function saveCryptoUsdt(confirmPassword?: string, totpCode?: string) {
    setBusy(true);
    try {
      await apiRequest('/api/admin/package-codes/crypto/usdt', {
        method: 'PUT',
        body: {
          usdt_enabled: cryptoUsdtEnabled,
          usdt_wallet_address: cryptoUsdtWallet.trim(),
          usdt_required_confirmations: Number(cryptoUsdtConfs) || 19,
          ...(cryptoTrongridKeyInput.trim()
            ? { trongrid_api_key: cryptoTrongridKeyInput.trim() }
            : {}),
          ...(confirmPassword ? { confirmPassword } : {}),
          ...(totpCode ? { totpCode } : {}),
        },
      });
      setCryptoTrongridKeyInput('');
      setReauthPrompt(null);
      setReauthPasswordInput('');
      setReauthTotpInput('');
      notify('ok', tr('USDT (TRON TRC20) settings saved.', 'تم حفظ إعدادات USDT (TRON TRC20).'));
      await loadOverviewAndCodes();
    } catch (err) {
      if (err instanceof ApiError && err.data?.reauthRequired) {
        setReauthPrompt({
          pendingFn: (pwd, totp) => saveCryptoUsdt(pwd, totp),
          totpRequired: Boolean(err.data?.totpRequired),
          errorText: confirmPassword ? err.message : undefined,
        });
      } else {
        notify('err', err instanceof Error ? err.message : 'Failed to save USDT settings.');
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleTestUsdtConnection() {
    setBusy(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        connected: boolean;
        message: string;
        settings: CryptoPaymentSettingsData;
      }>('/api/admin/package-codes/crypto/usdt/test', { method: 'POST' });
      setCryptoSettings(res.settings);
      notify(res.connected ? 'ok' : 'err', res.message);
      await loadOverviewAndCodes();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'TronGrid connection test failed.');
    } finally {
      setBusy(false);
    }
  }

  async function saveCryptoGram(confirmPassword?: string, totpCode?: string) {
    setBusy(true);
    try {
      await apiRequest('/api/admin/package-codes/crypto/gram', {
        method: 'PUT',
        body: {
          gram_enabled: cryptoGramEnabled,
          gram_wallet_address: cryptoGramWallet.trim(),
          gram_contract_address: cryptoGramContract.trim(),
          ...(cryptoToncenterKeyInput.trim()
            ? { toncenter_api_key: cryptoToncenterKeyInput.trim() }
            : {}),
          ...(confirmPassword ? { confirmPassword } : {}),
          ...(totpCode ? { totpCode } : {}),
        },
      });
      setCryptoToncenterKeyInput('');
      setReauthPrompt(null);
      setReauthPasswordInput('');
      setReauthTotpInput('');
      notify('ok', tr('GRAM (TON) settings saved.', 'تم حفظ إعدادات GRAM (TON).'));
      await loadOverviewAndCodes();
    } catch (err) {
      if (err instanceof ApiError && err.data?.reauthRequired) {
        setReauthPrompt({
          pendingFn: (pwd, totp) => saveCryptoGram(pwd, totp),
          totpRequired: Boolean(err.data?.totpRequired),
          errorText: confirmPassword ? err.message : undefined,
        });
      } else {
        notify('err', err instanceof Error ? err.message : 'Failed to save GRAM settings.');
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleTestGramConnection() {
    setBusy(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        connected: boolean;
        message: string;
        settings: CryptoPaymentSettingsData;
      }>('/api/admin/package-codes/crypto/gram/test', { method: 'POST' });
      setCryptoSettings(res.settings);
      notify(res.connected ? 'ok' : 'err', res.message);
      await loadOverviewAndCodes();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'TON Center verification test failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAdminVerifyCryptoOrder(orderId: number, txHash?: string) {
    setBusy(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        verified: boolean;
        order: CryptoPaymentOrderAdminRow;
        message: string;
      }>(`/api/admin/package-codes/crypto/orders/${orderId}/verify`, {
        method: 'POST',
        body: txHash ? { txHash: txHash.trim() } : {},
      });
      if (inspectedCryptoOrder?.id === orderId) {
        setInspectedCryptoOrder(res.order);
      }
      notify(res.verified ? 'ok' : 'err', res.message);
      await loadOverviewAndCodes();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Blockchain verification failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAdminResolveCryptoOrder(
    orderId: number,
    action: 'DELIVER_VERIFIED_CODE' | 'MARK_FAILED_RELEASE_STOCK',
    confirmPassword?: string,
    totpCode?: string
  ) {
    if (!resolveNoteInput.trim() || resolveNoteInput.trim().length < 5) {
      notify('err', tr('Please enter an audit note (at least 5 characters).', 'يرجى إدخال ملاحظة تدقيق (5 أحرف على الأقل).'));
      return;
    }
    setBusy(true);
    try {
      const res = await apiRequest<{ ok: boolean; order: CryptoPaymentOrderAdminRow }>(
        `/api/admin/package-codes/crypto/orders/${orderId}/resolve`,
        {
          method: 'POST',
          body: {
            action,
            note: resolveNoteInput.trim(),
            ...(confirmPassword ? { confirmPassword } : {}),
            ...(totpCode ? { totpCode } : {}),
          },
        }
      );
      setInspectedCryptoOrder(res.order);
      setResolveNoteInput('');
      setReauthPrompt(null);
      setReauthPasswordInput('');
      setReauthTotpInput('');
      notify('ok', tr(`Order ${res.order.order_uid} updated to ${res.order.status}.`, `تم تحديث الطلب ${res.order.order_uid} إلى ${res.order.status}.`));
      await loadOverviewAndCodes();
    } catch (err) {
      if (err instanceof ApiError && err.data?.reauthRequired) {
        setReauthPrompt({
          pendingFn: (pwd, totp) => handleAdminResolveCryptoOrder(orderId, action, pwd, totp),
          totpRequired: Boolean(err.data?.totpRequired),
          errorText: confirmPassword ? err.message : undefined,
        });
      } else {
        notify('err', err instanceof Error ? err.message : 'Failed to resolve crypto order.');
      }
    } finally {
      setBusy(false);
    }
  }

  if (loading && !overview) {
    return (
      <div className="p-8 text-center text-sm font-semibold text-[#8C6D1F]">
        {tr('Loading Package Codes Management...', 'جارٍ تحميل إدارة أكواد الباقات...')}
      </div>
    );
  }

  const activeStats = sectionForTab
    ? overview?.statsBySection?.[sectionForTab] || EMPTY_STATS
    : EMPTY_STATS;
  const freeVerifyEnabled = overview?.settings.free_store_app_verification_enabled === 1;
  const appConn = overview?.appConnection;

  const renderStatsBar = (stats: SectionStats) => (
    <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
      {[
        { label: tr('Total Codes', 'إجمالي الأكواد'), val: stats.total, cls: 'text-[#7A5B11]' },
        { label: tr('Available', 'المتاحة'), val: stats.available, cls: 'text-emerald-700' },
        { label: tr('Reserved', 'محجوزة'), val: stats.reserved, cls: 'text-sky-700' },
        { label: tr('Delivered', 'المُسلّمة'), val: stats.delivered, cls: 'text-blue-700' },
        {
          label: sectionForTab === 'FREE_ACCESS' ? tr('Used / Expired', 'مستخدم / منتهي') : tr('Redeemed', 'المُستردة'),
          val: sectionForTab === 'FREE_ACCESS' ? stats.redeemed + stats.expired : stats.redeemed,
          cls: 'text-amber-700',
        },
      ].map((card) => (
        <div key={card.label} className="bg-white border border-[#E8DFC8] rounded-xl p-3.5">
          <div className="text-[11px] font-bold uppercase text-[#9A7B2C]">{card.label}</div>
          <div className={`text-xl font-mono-tabular font-bold mt-1 ${card.cls}`}>{card.val}</div>
        </div>
      ))}
    </div>
  );

  const renderCodesTable = (section: PackageCodeSection) => (
    <section className="bg-white border border-[#E8DFC8] rounded-xl p-5 space-y-4">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <h3 className="text-sm font-bold text-[#7A5B11]">
          {tr('Stored Code Inventory & Status Tracking', 'مخزون الأكواد وحالة التتبع')}
        </h3>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-4 h-4 text-[#A68942] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
            <input
              type="text"
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
              placeholder={tr('Search code, customer ID, ref...', 'ابحث بالكود أو العميل...')}
              className="ps-9 pe-3 py-1.5 text-xs bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
            />
          </div>
          {section !== 'FREE_ACCESS' && (
            <select
              aria-label={tr('Filter by Package', 'تصفية حسب الباقة')}
              value={pkgFilter}
              onChange={(e) => setPkgFilter(e.target.value)}
              className="px-3 py-1.5 text-xs font-semibold bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] max-w-[230px]"
            >
              <option value="">{tr('All Packages', 'جميع الباقات')}</option>
              {section === 'STARS' &&
                (overview?.starsPackages || []).map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {p.name} ({p.stars_amount} TG ★)
                  </option>
                ))}
              {section === 'USDT' &&
                (overview?.usdtPackages || []).map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {p.name} (${p.usdt_amount})
                  </option>
                ))}
              {section === 'VIP_ACCESS' &&
                (overview?.vipOptions || []).map((opt) => (
                  <option key={opt.key} value={opt.key}>
                    {opt.label}
                  </option>
                ))}
            </select>
          )}
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-1.5 text-xs font-semibold bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
          >
            <option value="ALL">{tr('All Statuses', 'جميع الحالات')}</option>
            <option value="AVAILABLE">AVAILABLE</option>
            <option value="RESERVED">RESERVED</option>
            <option value="DELIVERED">DELIVERED</option>
            <option value="REDEEMED">REDEEMED</option>
            <option value="EXPIRED">EXPIRED</option>
            <option value="DISABLED">DISABLED</option>
          </select>
        </div>
      </div>

      <div className="overflow-x-auto border border-[#EFE7D4] rounded-xl">
        <table className="w-full text-start border-collapse text-xs">
          <thead>
            <tr className="bg-[#FCFBF7] border-b border-[#EFE7D4] text-[#7A5B11]">
              <th className="py-2.5 px-3 text-start font-bold">Code</th>
              <th className="py-2.5 px-3 text-start font-bold">Package / Target</th>
              <th className="py-2.5 px-3 text-start font-bold">Status</th>
              <th className="py-2.5 px-3 text-start font-bold">
                {section === 'FREE_ACCESS' ? 'Telegram ID / Account' : 'Customer / Payment Ref'}
              </th>
              <th className="py-2.5 px-3 text-start font-bold">Timestamps</th>
              <th className="py-2.5 px-3 text-end font-bold">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#EFE7D4]">
            {codes.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-6 px-4 text-center text-[#9A7B2C]">
                  {tr('No codes match the current filter.', 'لا توجد أكواد مطابقة للبحث.')}
                </td>
              </tr>
            ) : (
              codes.map((item) => {
                const lockedHistory = item.status === 'DELIVERED' || item.status === 'REDEEMED';
                return (
                  <tr key={item.id} className="hover:bg-[#FCFBF7]/70">
                    <td className="py-2.5 px-3 font-mono-tabular font-bold text-[#5F4509] whitespace-nowrap">
                      {item.code}
                    </td>
                    <td className="py-2.5 px-3 text-[#7A5B11] max-w-xs truncate">
                      {item.package_label_snapshot}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold border ${getStatusBadgeClass(
                          item.status
                        )}`}
                      >
                        {item.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono-tabular text-[#8C6D1F]">
                      {section === 'FREE_ACCESS' ? (
                        <div>
                          <div>TG: {item.telegram_user_id || '—'}</div>
                          {item.assigned_customer_code && (
                            <div className="text-[11px] text-emerald-700 font-bold">
                              Account: {item.assigned_customer_code}
                            </div>
                          )}
                        </div>
                      ) : (
                        <div>
                          <div>{item.assigned_customer_code || '—'}</div>
                          {item.payment_reference && (
                            <div className="text-[11px] text-[#9A7B2C]">
                              Ref: {item.payment_reference}
                            </div>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-[11px] text-[#9A7B2C] whitespace-nowrap">
                      <div>Added: {new Date(item.created_at).toLocaleDateString()}</div>
                      {item.delivered_at && (
                        <div>Delivered: {new Date(item.delivered_at).toLocaleString()}</div>
                      )}
                      {item.redeemed_at && (
                        <div>Redeemed: {new Date(item.redeemed_at).toLocaleString()}</div>
                      )}
                      {item.expires_at && (
                        <div>Expires: {new Date(item.expires_at).toLocaleString()}</div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-end whitespace-nowrap">
                      {!lockedHistory && item.status !== 'EXPIRED' && item.status !== 'RESERVED' ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleToggleCodeStatus(item)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold border cursor-pointer disabled:opacity-50 ${
                            item.status === 'AVAILABLE'
                              ? 'border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900'
                              : 'border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900'
                          }`}
                        >
                          <Power className="w-3 h-3" />
                          <span>{item.status === 'AVAILABLE' ? 'Disable' : 'Enable'}</span>
                        </button>
                      ) : (
                        <span className="text-[11px] font-semibold text-[#A68942]">
                          {lockedHistory ? tr('Preserved', 'محفوظ') : '—'}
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
  );

  const renderDeliveryHistory = (section: PackageCodeSection) => {
    const rows = (overview?.history || []).filter((h) => h.section === section);
    return (
      <section className="bg-white border border-[#E8DFC8] rounded-xl p-5 space-y-3">
        <div className="flex items-center gap-2 border-b border-[#EFE7D4] pb-2.5">
          <History className="w-4 h-4 text-[#C69316]" />
          <h3 className="text-sm font-bold text-[#7A5B11]">
            {tr('Audit & Delivery History', 'سجل التسليم والتدقيق')}
          </h3>
        </div>
        <div className="overflow-x-auto border border-[#EFE7D4] rounded-xl max-h-72">
          <table className="w-full text-start border-collapse text-xs">
            <thead>
              <tr className="bg-[#FCFBF7] border-b border-[#EFE7D4] text-[#7A5B11]">
                <th className="py-2 px-3 text-start font-bold">Time</th>
                <th className="py-2 px-3 text-start font-bold">Action</th>
                <th className="py-2 px-3 text-start font-bold">Customer / TG</th>
                <th className="py-2 px-3 text-start font-bold">Payment Ref</th>
                <th className="py-2 px-3 text-start font-bold">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFE7D4]">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-5 px-4 text-center text-[#9A7B2C]">
                    {tr('No history events yet.', 'لا توجد أحداث مسجلة بعد.')}
                  </td>
                </tr>
              ) : (
                rows.map((h) => (
                  <tr key={h.id}>
                    <td className="py-2 px-3 whitespace-nowrap text-[#9A7B2C]">
                      {new Date(h.created_at).toLocaleString()}
                    </td>
                    <td className="py-2 px-3 font-mono-tabular font-bold text-[#5F4509]">
                      {h.action}
                    </td>
                    <td className="py-2 px-3 font-mono-tabular text-[#7A5B11]">
                      {h.customer_code || h.telegram_user_id || '—'}
                    </td>
                    <td className="py-2 px-3 font-mono-tabular text-[#8C6D1F]">
                      {h.payment_reference || '—'}
                    </td>
                    <td className="py-2 px-3 text-[#7A5B11]">{h.details}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    );
  };

  const renderAutoGenerationSection = (section: PackageAutoGenSection) => {
    const pkgStats = (overview?.packageInventoryStats || []).filter((p) => p.section === section);
    const logs = (overview?.generationLogs || []).filter((l) => l.section === section);

    return (
      <div className="space-y-4">
        <section className="bg-white border border-[#E8DFC8] rounded-xl p-5 space-y-3">
          <div className="border-b border-[#EFE7D4] pb-2.5">
            <h3 className="text-sm font-bold text-[#7A5B11] flex items-center gap-2">
              <Wand2 className="w-4 h-4 text-[#C69316]" />
              <span>
                {tr(
                  'Automatic Code Generation & Per-Package Stock',
                  'التوليد التلقائي للأكواد ومخزون كل باقة'
                )}
              </span>
            </h3>
            <p className="text-xs text-[#9A7B2C] mt-0.5">
              {tr(
                'Enable Auto-Gen per package and set the Target Available Quantity. Only AVAILABLE codes count toward target stock; sold, reserved, disabled, or redeemed codes trigger automatic replenishment.',
                'فعّل التوليد التلقائي لكل باقة وحدد العدد المستهدف للأكواد المتاحة. يتم احتساب الأكواد المتاحة فقط.'
              )}
            </p>
          </div>

          <div className="overflow-x-auto border border-[#EFE7D4] rounded-xl">
            <table className="w-full text-start border-collapse text-xs">
              <thead>
                <tr className="bg-[#FCFBF7] border-b border-[#EFE7D4] text-[#7A5B11]">
                  <th className="py-2.5 px-3 text-start font-bold">Package</th>
                  <th className="py-2.5 px-3 text-start font-bold">Avail / Res / Sold / Red</th>
                  <th className="py-2.5 px-3 text-start font-bold">Auto-Gen</th>
                  <th className="py-2.5 px-3 text-start font-bold">Target Available</th>
                  <th className="py-2.5 px-3 text-start font-bold">Last Generated / Status</th>
                  <th className="py-2.5 px-3 text-end font-bold">Save</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFE7D4]">
                {pkgStats.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-5 px-4 text-center text-[#9A7B2C]">
                      {tr('No packages found in this section.', 'لا توجد باقات في هذا القسم.')}
                    </td>
                  </tr>
                ) : (
                  pkgStats.map((stat) => {
                    const key = `${stat.section}:${stat.package_ref_key}`;
                    const draft = autoGenDrafts[key] || {
                      enabled: stat.auto_generate_enabled,
                      target: String(stat.target_available_count),
                    };
                    return (
                      <tr key={key} className="hover:bg-[#FCFBF7]/70">
                        <td className="py-2.5 px-3">
                          <div className="font-bold text-[#5F4509]">{stat.package_label}</div>
                          {!stat.is_active && (
                            <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-red-100 text-red-700 text-[10px] font-bold">
                              DISABLED
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-mono-tabular whitespace-nowrap">
                          <span className="font-bold text-emerald-700">{stat.available}</span>
                          {' / '}
                          <span className="text-sky-700">{stat.reserved}</span>
                          {' / '}
                          <span className="text-blue-700">{stat.sold_delivered}</span>
                          {' / '}
                          <span className="text-amber-700">{stat.redeemed}</span>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <label className="inline-flex items-center gap-1.5 cursor-pointer font-bold text-[#7A5B11]">
                            <input
                              type="checkbox"
                              checked={draft.enabled}
                              onChange={(e) =>
                                setAutoGenDrafts((prev) => ({
                                  ...prev,
                                  [key]: { ...draft, enabled: e.target.checked },
                                }))
                              }
                              className="w-4 h-4 rounded border-[#DFD2B2]"
                            />
                            <span>{draft.enabled ? 'ON' : 'OFF'}</span>
                          </label>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <input
                            type="number"
                            min={0}
                            max={5000}
                            value={draft.target}
                            onChange={(e) =>
                              setAutoGenDrafts((prev) => ({
                                ...prev,
                                [key]: { ...draft, target: e.target.value },
                              }))
                            }
                            className="w-24 px-2.5 py-1 text-xs font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                          />
                        </td>
                        <td className="py-2.5 px-3 text-[11px] text-[#8C6D1F]">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded text-[10px] font-bold border ${getStatusBadgeClass(
                              stat.last_generation_status
                            )}`}
                          >
                            {stat.last_generation_status}
                          </span>
                          {stat.last_generated_at && (
                            <div className="mt-0.5 font-mono-tabular">
                              {new Date(stat.last_generated_at).toLocaleString()}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-end whitespace-nowrap">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleSaveAutoGen(stat)}
                            className="px-3 py-1.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                          >
                            {tr('Save', 'حفظ')}
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>

        {logs.length > 0 && (
          <section className="bg-white border border-[#E8DFC8] rounded-xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-[#7A5B11]">
              {tr('Automatic Generation Log', 'سجل التوليد التلقائي')}
            </h3>
            <div className="overflow-x-auto border border-[#EFE7D4] rounded-xl max-h-56">
              <table className="w-full text-start border-collapse text-xs">
                <thead>
                  <tr className="bg-[#FCFBF7] border-b border-[#EFE7D4] text-[#7A5B11]">
                    <th className="py-2 px-3 text-start font-bold">Time</th>
                    <th className="py-2 px-3 text-start font-bold">Package</th>
                    <th className="py-2 px-3 text-start font-bold">Trigger</th>
                    <th className="py-2 px-3 text-start font-bold">Stock</th>
                    <th className="py-2 px-3 text-start font-bold">Generated</th>
                    <th className="py-2 px-3 text-start font-bold">Status / Note</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFE7D4]">
                  {logs.map((lg) => (
                    <tr key={lg.id}>
                      <td className="py-2 px-3 whitespace-nowrap text-[#9A7B2C]">
                        {new Date(lg.created_at).toLocaleString()}
                      </td>
                      <td className="py-2 px-3 text-[#5F4509] font-semibold">
                        {lg.package_label_snapshot}
                      </td>
                      <td className="py-2 px-3 font-mono-tabular text-[#8C6D1F]">
                        {lg.trigger_reason}
                      </td>
                      <td className="py-2 px-3 font-mono-tabular whitespace-nowrap">
                        {lg.previous_available_count} &rarr; {lg.available_after_count} (Target:{' '}
                        {lg.target_count})
                      </td>
                      <td className="py-2 px-3 font-mono-tabular font-bold text-emerald-700">
                        +{lg.generated_count}
                      </td>
                      <td className="py-2 px-3 text-[#7A5B11]">
                        <span
                          className={`inline-flex me-1.5 px-1.5 py-0.5 rounded text-[10px] font-bold border ${getStatusBadgeClass(
                            lg.status
                          )}`}
                        >
                          {lg.status}
                        </span>
                        {lg.note}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    );
  };

  const renderGenerateCodesSection = (
    section: PackageAutoGenSection,
    selectedPkgKey: string,
    onSelectPkgKey: (val: string) => void,
    packageOptions: { value: string; label: string; disabled?: boolean }[]
  ) => (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void handleGenerateCodes(section, selectedPkgKey);
      }}
      className="bg-white border border-[#E8DFC8] rounded-xl p-5 space-y-3"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#EFE7D4] pb-2.5">
        <div>
          <h2 className="text-sm font-bold text-[#7A5B11] flex items-center gap-2">
            <Wand2 className="w-4 h-4 text-[#1D4ED8]" />
            <span>
              {tr(
                'Generate Package Codes Automatically',
                'توليد أكواد الباقة تلقائياً وحفظها في المخزون'
              )}
            </span>
          </h2>
          <p className="text-xs text-[#9A7B2C] mt-0.5">
            {tr(
              'Select a package, enter the number of unique codes to generate (1–500), and click Generate to save them directly into that package’s independent inventory.',
              'اختر الباقة وحدد عدد الأكواد المطلوب توليدها (1–500) ثم اضغط توليد لحفظها مباشرة في مخزون الباقة المحددة.'
            )}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
        <div className="md:col-span-5">
          <label className="block text-[11px] font-bold text-[#7A5B11] mb-1">
            {tr('Select Package', 'اختر الباقة')}
          </label>
          <select
            required
            value={selectedPkgKey}
            onChange={(e) => onSelectPkgKey(e.target.value)}
            className="w-full px-3 py-2 text-xs font-semibold bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
          >
            {packageOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}{opt.disabled ? ` (${tr('Disabled', 'معطلة')})` : ''}
              </option>
            ))}
          </select>
        </div>

        <div className="md:col-span-2">
          <label className="block text-[11px] font-bold text-[#7A5B11] mb-1">
            {tr('Number of Codes', 'عدد الأكواد')}
          </label>
          <input
            type="number"
            min={1}
            max={500}
            required
            value={genCountInput}
            onChange={(e) => setGenCountInput(e.target.value)}
            className="w-full px-3 py-2 text-xs font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
          />
        </div>

        <div className="md:col-span-3">
          <label className="block text-[11px] font-bold text-[#7A5B11] mb-1">
            {tr('Note (Optional)', 'ملاحظة (اختياري)')}
          </label>
          <input
            type="text"
            maxLength={200}
            value={genNoteInput}
            onChange={(e) => setGenNoteInput(e.target.value)}
            placeholder={tr('Optional generation note...', 'ملاحظة اختيارية...')}
            className="w-full px-3 py-2 text-xs bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
          />
        </div>

        <div className="md:col-span-2">
          <button
            type="submit"
            disabled={busy || !selectedPkgKey}
            className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 text-white text-xs font-bold uppercase cursor-pointer"
          >
            <Wand2 className="w-3.5 h-3.5" />
            <span>{tr('Generate', 'توليد')}</span>
          </button>
        </div>
      </div>
    </form>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#7A5B11] flex items-center gap-2.5">
            <KeyRound className="w-6 h-6 text-[#C69316]" />
            <span>{tr('PACKAGE CODES MANAGEMENT', 'إدارة أكواد الباقات')}</span>
          </h1>
          <p className="text-xs text-[#9A7B2C] mt-1">
            {tr(
              'Independent code inventories for Stars Packages, USDT Packages, VIP Access, FREE STORE Access Verification, and Future App Connection.',
              'مخازن أكواد مستقلة لباقات النجوم، باقات USDT، وصول VIP، التحقق من المتجر المجاني، وإعداد ربط التطبيق المستقبلي.'
            )}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadOverviewAndCodes()}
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
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} className="p-1 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 5 Independent Pages Sub-Navigation */}
      <div className="flex flex-wrap gap-2 border-b border-[#E8DFC8] pb-3">
        {(
          [
            { id: 'stars', label: tr('STARS PACKAGES', 'باقات النجوم'), icon: Star },
            { id: 'usdt', label: tr('USDT PACKAGES', 'باقات USDT'), icon: Coins },
            { id: 'vip_access', label: tr('VIP ACCESS', 'وصول VIP'), icon: Crown },
            { id: 'free_access', label: tr('FREE STORE ACCESS', 'دخول المتجر المجاني'), icon: Sparkles },
            { id: 'app_connection', label: tr('APP CONNECTION', 'ربط التطبيق'), icon: Link2 },
            { id: 'crypto_settings', label: tr('CRYPTO PAYMENT SETTINGS', 'إعدادات الدفع بالعملات الرقمية'), icon: Wallet },
            { id: 'crypto_history', label: tr('CRYPTO PAYMENT HISTORY', 'سجل المدفوعات الرقمية'), icon: History },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setSubTab(tab.id);
                setPkgFilter('');
                setStatusFilter('ALL');
                setSearchQ('');
              }}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                active
                  ? 'bg-[#1D4ED8] text-white border-[#1D4ED8]'
                  : 'bg-white text-[#7A5B11] border-[#DFD2B2] hover:bg-[#FCFBF7]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* ================= 1. STARS PACKAGES ================= */}
      {subTab === 'stars' && (
        <div className="space-y-5">
          {renderStatsBar(activeStats)}

          {renderGenerateCodesSection(
            'STARS',
            starsTargetPkgId,
            setStarsTargetPkgId,
            (overview?.starsPackages || []).map((pkg) => ({
              value: String(pkg.id),
              label: `${pkg.name} (${pkg.stars_amount} TG Stars → ${pkg.credited_balance} Website Stars)`,
              disabled: pkg.is_active !== 1,
            }))
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSaveBatch('STARS', starsTargetPkgId, starsBatchInputs, starsBatchNote, () => {
                  setStarsBatchInputs(['', '', '', '', '']);
                  setStarsBatchNote('');
                });
              }}
              className="lg:col-span-7 bg-white border border-[#E8DFC8] rounded-xl p-5 space-y-4"
            >
              <div className="border-b border-[#EFE7D4] pb-2.5">
                <h2 className="text-base font-bold text-[#7A5B11]">
                  {tr('STARS PACKAGES — Add Batch (5 Codes)', 'باقات النجوم — إضافة دفعة (5 أكواد)')}
                </h2>
                <p className="text-xs text-[#9A7B2C] mt-0.5">
                  {tr(
                    'Select an existing Stars package and enter up to 5 codes per batch. Submit multiple times to add unlimited batches.',
                    'اختر باقة النجوم وأدخل حتى 5 أكواد في كل دفعة مع رفض الأكواد المكررة تلقائياً.'
                  )}
                </p>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#7A5B11] mb-1">
                  {tr('Select Stars Package', 'اختر باقة النجوم')}
                </label>
                <select
                  required
                  value={starsTargetPkgId}
                  onChange={(e) => setStarsTargetPkgId(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-semibold bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                >
                  {(overview?.starsPackages || []).map((pkg) => (
                    <option key={pkg.id} value={String(pkg.id)}>
                      {pkg.name} ({pkg.stars_amount} TG Stars → {pkg.credited_balance} Website Stars)
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {starsBatchInputs.map((val, idx) => (
                  <input
                    key={idx}
                    type="text"
                    maxLength={128}
                    value={val}
                    onChange={(e) =>
                      setStarsBatchInputs((prev) => prev.map((x, i) => (i === idx ? e.target.value : x)))
                    }
                    placeholder={`${tr('Code', 'كود')} #${idx + 1}`}
                    className="px-3 py-2 text-xs font-mono-tabular bg-[#FCFBF7] border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                  />
                ))}
              </div>

              <input
                type="text"
                maxLength={200}
                value={starsBatchNote}
                onChange={(e) => setStarsBatchNote(e.target.value)}
                placeholder={tr('Optional batch note...', 'ملاحظة اختيارية للدفعة...')}
                className="w-full px-3 py-2 text-xs bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
              />

              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 text-white text-xs font-bold uppercase cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{tr('SAVE CODES', 'حفظ الأكواد')}</span>
              </button>
            </form>

            <div className="lg:col-span-5 bg-white border border-[#E8DFC8] rounded-xl p-5 space-y-4">
              <div className="border-b border-[#EFE7D4] pb-2.5">
                <h2 className="text-sm font-bold text-[#7A5B11]">
                  {tr('Verified Payment → Code Delivery', 'تسليم كود عند تأكيد الدفع')}
                </h2>
                <p className="text-xs text-[#9A7B2C] mt-0.5">
                  {tr(
                    'Atomically assigns an available Stars package code to a verified customer and optionally credits Website Stars.',
                    'تسليم كود متاح للعميل وتوثيق معرف العميل ومرجع الدفع.'
                  )}
                </p>
              </div>
              <input
                type="text"
                value={deliverPkgCustomer}
                onChange={(e) => setDeliverPkgCustomer(e.target.value)}
                placeholder={tr('VIP Customer 7-digit ID', 'معرف عميل VIP (7 أرقام)')}
                className="w-full px-3 py-2 text-xs font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
              />
              <input
                type="text"
                value={deliverPkgRef}
                onChange={(e) => setDeliverPkgRef(e.target.value)}
                placeholder={tr('Verified Payment Reference / TX ID', 'مرجع الدفع المعتمد')}
                className="w-full px-3 py-2 text-xs font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
              />
              <label className="flex items-center gap-2 text-xs font-semibold text-[#7A5B11] cursor-pointer">
                <input
                  type="checkbox"
                  checked={deliverCreditNow}
                  onChange={(e) => setDeliverCreditNow(e.target.checked)}
                  className="w-4 h-4 rounded border-[#DFD2B2]"
                />
                <span>{tr('Also credit Website Stars to customer balance', 'شحن رصيد نجوم الموقع للعميل فوراً')}</span>
              </label>
              <button
                type="button"
                disabled={busy || !starsTargetPkgId}
                onClick={() => void handleDeliverVerifiedPackageCode('STARS', starsTargetPkgId)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#C69316] hover:bg-[#B48410] disabled:opacity-50 text-white text-xs font-bold uppercase cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{tr('DELIVER CODE', 'تسليم الكود')}</span>
              </button>
            </div>
          </div>

          {renderAutoGenerationSection('STARS')}
          {renderCodesTable('STARS')}
          {renderDeliveryHistory('STARS')}
        </div>
      )}

      {/* ================= 2. USDT PACKAGES ================= */}
      {subTab === 'usdt' && (
        <div className="space-y-5">
          {renderStatsBar(activeStats)}

          {/* Configurable USDT Conversion Formula + Packages List */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <form
              onSubmit={handleSaveUsdtConversion}
              className="lg:col-span-5 bg-white border border-[#E8DFC8] rounded-xl p-5 space-y-3.5"
            >
              <h2 className="text-sm font-bold text-[#7A5B11] border-b border-[#EFE7D4] pb-2">
                {tr('USDT Conversion Formula Setting', 'إعداد معادلة تحويل USDT إلى نجوم الموقع')}
              </h2>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-[#7A5B11] mb-1">
                    {tr('Website Stars Unit', 'وحدة نجوم الموقع')}
                  </label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={convStarsUnit}
                    onChange={(e) => setConvStarsUnit(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-[#7A5B11] mb-1">
                    {tr('USD Equivalent ($)', 'المقابل بالدولار ($)')}
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={convUsdPrice}
                    onChange={(e) => setConvUsdPrice(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#7A5B11] mb-1">
                  {tr('Rounding Mode', 'وضع التقريب')}
                </label>
                <select
                  value={convRounding}
                  onChange={(e) => setConvRounding(e.target.value as UsdtRoundingMode)}
                  className="w-full px-3 py-2 text-xs font-semibold bg-white border border-[#DFD2B2] rounded-lg"
                >
                  <option value="EXACT_2DP">EXACT_2DP (e.g. $5 = 312.5 Stars)</option>
                  <option value="FLOOR">FLOOR (truncate decimals)</option>
                  <option value="ROUND">ROUND (nearest integer)</option>
                </select>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-bold uppercase cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{tr('SAVE CONVERSION RULE', 'حفظ معادلة التحويل')}</span>
              </button>
            </form>

            <div className="lg:col-span-7 bg-white border border-[#E8DFC8] rounded-xl p-5 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EFE7D4] pb-2">
                <h2 className="text-sm font-bold text-[#7A5B11]">
                  {tr('Independent USDT Packages ($5, $10, $20, $50, $100)', 'باقات USDT المستقلة')}
                </h2>
                <span className="text-[11px] font-mono-tabular text-[#8C6D1F]">
                  {convStarsUnit} Website Stars = ${convUsdPrice} USD
                </span>
              </div>

              <div className="overflow-x-auto border border-[#EFE7D4] rounded-lg">
                <table className="w-full text-start text-xs">
                  <thead>
                    <tr className="bg-[#FCFBF7] border-b border-[#EFE7D4] text-[#7A5B11]">
                      <th className="py-2 px-3 text-start">Package</th>
                      <th className="py-2 px-3 text-start">USDT ($)</th>
                      <th className="py-2 px-3 text-start">Website Stars</th>
                      <th className="py-2 px-3 text-end">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFE7D4]">
                    {(overview?.usdtPackages || []).map((pkg) => (
                      <tr key={pkg.id}>
                        <td className="py-2 px-3 font-semibold text-[#5F4509]">{pkg.name}</td>
                        <td className="py-2 px-3 font-mono-tabular font-bold">${pkg.usdt_amount}</td>
                        <td className="py-2 px-3 font-mono-tabular font-bold text-emerald-700">
                          {pkg.computed_website_stars} ★
                        </td>
                        <td className="py-2 px-3 text-end space-x-1.5">
                          <button
                            type="button"
                            onClick={() => void handleToggleUsdtPackage(pkg.id)}
                            className="px-2 py-1 rounded border border-[#DFD2B2] text-[11px] font-semibold cursor-pointer"
                          >
                            {pkg.is_active === 1 ? 'Active' : 'Disabled'}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteUsdtPackage(pkg.id)}
                            className="p-1 rounded bg-red-50 text-red-700 hover:bg-red-100 cursor-pointer"
                            title="Delete package if unused"
                          >
                            <Trash2 className="w-3.5 h-3.5 inline" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <form onSubmit={handleCreateUsdtPackage} className="grid grid-cols-1 sm:grid-cols-12 gap-2 pt-1">
                <input
                  type="text"
                  required
                  value={newUsdtName}
                  onChange={(e) => setNewUsdtName(e.target.value)}
                  placeholder={tr('New package name (e.g. $250 USDT)', 'اسم باقة جديدة')}
                  className="sm:col-span-6 px-3 py-1.5 text-xs bg-white border border-[#DFD2B2] rounded-lg"
                />
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={newUsdtAmount}
                  onChange={(e) => setNewUsdtAmount(e.target.value)}
                  placeholder="USD $"
                  className="sm:col-span-3 px-3 py-1.5 text-xs font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="sm:col-span-3 inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg bg-[#1D4ED8] text-white text-xs font-bold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{tr('Add', 'إضافة')}</span>
                </button>
              </form>
            </div>
          </div>

          {renderGenerateCodesSection(
            'USDT',
            usdtTargetPkgId,
            setUsdtTargetPkgId,
            (overview?.usdtPackages || []).map((pkg) => ({
              value: String(pkg.id),
              label: `${pkg.name} ($${pkg.usdt_amount} USD → ${pkg.computed_website_stars} Website Stars)`,
              disabled: pkg.is_active !== 1,
            }))
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSaveBatch('USDT', usdtTargetPkgId, usdtBatchInputs, usdtBatchNote, () => {
                  setUsdtBatchInputs(['', '', '', '', '']);
                  setUsdtBatchNote('');
                });
              }}
              className="lg:col-span-7 bg-white border border-[#E8DFC8] rounded-xl p-5 space-y-4"
            >
              <h2 className="text-base font-bold text-[#7A5B11] border-b border-[#EFE7D4] pb-2">
                {tr('USDT PACKAGES — Add Batch (5 Codes)', 'باقات USDT — إضافة دفعة (5 أكواد)')}
              </h2>
              <select
                required
                value={usdtTargetPkgId}
                onChange={(e) => setUsdtTargetPkgId(e.target.value)}
                className="w-full px-3 py-2 text-xs font-semibold bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
              >
                {(overview?.usdtPackages || []).map((pkg) => (
                  <option key={pkg.id} value={String(pkg.id)}>
                    {pkg.name} (${pkg.usdt_amount} USD → {pkg.computed_website_stars} Website Stars)
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {usdtBatchInputs.map((val, idx) => (
                  <input
                    key={idx}
                    type="text"
                    maxLength={128}
                    value={val}
                    onChange={(e) =>
                      setUsdtBatchInputs((prev) => prev.map((x, i) => (i === idx ? e.target.value : x)))
                    }
                    placeholder={`${tr('Code', 'كود')} #${idx + 1}`}
                    className="px-3 py-2 text-xs font-mono-tabular bg-[#FCFBF7] border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                  />
                ))}
              </div>
              <input
                type="text"
                maxLength={200}
                value={usdtBatchNote}
                onChange={(e) => setUsdtBatchNote(e.target.value)}
                placeholder={tr('Optional batch note...', 'ملاحظة اختيارية للدفعة...')}
                className="w-full px-3 py-2 text-xs bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
              />
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-bold uppercase cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{tr('SAVE CODES', 'حفظ الأكواد')}</span>
              </button>
            </form>

            <div className="lg:col-span-5 bg-white border border-[#E8DFC8] rounded-xl p-5 space-y-4">
              <h2 className="text-sm font-bold text-[#7A5B11] border-b border-[#EFE7D4] pb-2">
                {tr('Verified USDT Payment → Code Delivery', 'تسليم كود USDT عند تأكيد الدفع')}
              </h2>
              <input
                type="text"
                value={deliverPkgCustomer}
                onChange={(e) => setDeliverPkgCustomer(e.target.value)}
                placeholder={tr('VIP Customer 7-digit ID', 'معرف عميل VIP (7 أرقام)')}
                className="w-full px-3 py-2 text-xs font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
              />
              <input
                type="text"
                value={deliverPkgRef}
                onChange={(e) => setDeliverPkgRef(e.target.value)}
                placeholder={tr('Verified USDT TX / Payment Reference', 'مرجع معاملة USDT')}
                className="w-full px-3 py-2 text-xs font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
              />
              <label className="flex items-center gap-2 text-xs font-semibold text-[#7A5B11] cursor-pointer">
                <input
                  type="checkbox"
                  checked={deliverCreditNow}
                  onChange={(e) => setDeliverCreditNow(e.target.checked)}
                  className="w-4 h-4 rounded border-[#DFD2B2]"
                />
                <span>{tr('Credit exact computed Website Stars immediately', 'شحن نجوم الموقع المحسوبة للعميل فوراً')}</span>
              </label>
              <button
                type="button"
                disabled={busy || !usdtTargetPkgId}
                onClick={() => void handleDeliverVerifiedPackageCode('USDT', usdtTargetPkgId)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#C69316] hover:bg-[#B48410] text-white text-xs font-bold uppercase cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{tr('DELIVER USDT CODE', 'تسليم كود USDT')}</span>
              </button>
            </div>
          </div>

          {renderAutoGenerationSection('USDT')}
          {renderCodesTable('USDT')}
          {renderDeliveryHistory('USDT')}
        </div>
      )}

      {/* ================= 3. VIP ACCESS ================= */}
      {subTab === 'vip_access' && (
        <div className="space-y-5">
          {renderStatsBar(activeStats)}

          {renderGenerateCodesSection(
            'VIP_ACCESS',
            vipOptionKey,
            (val) => setVipOptionKey(val as 'VIP_200_STARS' | 'VIP_USDT_2_55'),
            (overview?.vipOptions || []).map((opt) => ({
              value: opt.key,
              label: opt.label,
            }))
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSaveBatch('VIP_ACCESS', vipOptionKey, vipBatchInputs, vipBatchNote, () => {
                  setVipBatchInputs(Array(10).fill(''));
                  setVipBatchNote('');
                });
              }}
              className="lg:col-span-7 bg-white border border-[#E8DFC8] rounded-xl p-5 space-y-4"
            >
              <h2 className="text-base font-bold text-[#7A5B11] border-b border-[#EFE7D4] pb-2">
                {tr('VIP ACCESS — Add Batch (10 Codes)', 'وصول VIP — إضافة دفعة (10 أكواد)')}
              </h2>

              <select
                value={vipOptionKey}
                onChange={(e) =>
                  setVipOptionKey(e.target.value as 'VIP_200_STARS' | 'VIP_USDT_2_55')
                }
                className="w-full px-3 py-2 text-xs font-semibold bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
              >
                {(overview?.vipOptions || []).map((opt) => (
                  <option key={opt.key} value={opt.key}>
                    {opt.label}
                  </option>
                ))}
              </select>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {vipBatchInputs.map((val, idx) => (
                  <input
                    key={idx}
                    type="text"
                    maxLength={128}
                    value={val}
                    onChange={(e) =>
                      setVipBatchInputs((prev) => prev.map((x, i) => (i === idx ? e.target.value : x)))
                    }
                    placeholder={`${tr('VIP Code', 'كود VIP')} #${idx + 1}`}
                    className="px-3 py-2 text-xs font-mono-tabular bg-[#FCFBF7] border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                  />
                ))}
              </div>

              <input
                type="text"
                maxLength={200}
                value={vipBatchNote}
                onChange={(e) => setVipBatchNote(e.target.value)}
                placeholder={tr('Optional batch note...', 'ملاحظة اختيارية للدفعة...')}
                className="w-full px-3 py-2 text-xs bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
              />

              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-bold uppercase cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{tr('SAVE CODES', 'حفظ الأكواد')}</span>
              </button>
            </form>

            <div className="lg:col-span-5 space-y-4">
              <form
                onSubmit={handleAssignVipCode}
                className="bg-white border border-[#E8DFC8] rounded-xl p-5 space-y-3"
              >
                <h2 className="text-sm font-bold text-[#7A5B11] border-b border-[#EFE7D4] pb-2">
                  {tr('Verified Payment → Assign VIP Code', 'تخصيص كود VIP بعد تأكيد الدفع')}
                </h2>
                <input
                  type="text"
                  required
                  value={vipAssignCustomerId}
                  onChange={(e) => setVipAssignCustomerId(e.target.value)}
                  placeholder={tr('VIP Customer 7-digit User ID', 'معرف عميل VIP (7 أرقام)')}
                  className="w-full px-3 py-2 text-xs font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg"
                />
                <input
                  type="text"
                  required
                  value={vipAssignPaymentRef}
                  onChange={(e) => setVipAssignPaymentRef(e.target.value)}
                  placeholder={tr('Verified Payment Reference (Stars / USDT TX)', 'مرجع الدفع المؤكد')}
                  className="w-full px-3 py-2 text-xs font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg"
                />
                <input
                  type="text"
                  value={vipAssignNote}
                  onChange={(e) => setVipAssignNote(e.target.value)}
                  placeholder={tr('Note (optional)', 'ملاحظة (اختياري)')}
                  className="w-full px-3 py-2 text-xs bg-white border border-[#DFD2B2] rounded-lg"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#C69316] hover:bg-[#B48410] text-white text-xs font-bold uppercase cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{tr('ASSIGN VERIFIED VIP CODE', 'تخصيص وتسليم كود VIP')}</span>
                </button>
              </form>

              <form
                onSubmit={handleSaveVipPrices}
                className="bg-white border border-[#E8DFC8] rounded-xl p-5 space-y-3"
              >
                <h3 className="text-xs font-bold uppercase text-[#7A5B11]">
                  {tr('VIP Access Pricing Options', 'خيارات أسعار وصول VIP')}
                </h3>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-[#7A5B11] mb-1">
                      Telegram Stars
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={vipStarsPriceInput}
                      onChange={(e) => setVipStarsPriceInput(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-[#7A5B11] mb-1">
                      USDT (USD $)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      required
                      value={vipUsdtPriceInput}
                      onChange={(e) => setVipUsdtPriceInput(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-3.5 py-1.5 rounded-lg border border-[#1D4ED8] text-[#1D4ED8] hover:bg-blue-50 text-xs font-bold cursor-pointer"
                >
                  {tr('Update VIP Pricing', 'تحديث أسعار VIP')}
                </button>
              </form>
            </div>
          </div>

          {renderAutoGenerationSection('VIP_ACCESS')}
          {renderCodesTable('VIP_ACCESS')}
          {renderDeliveryHistory('VIP_ACCESS')}
        </div>
      )}

      {/* ================= 4. FREE STORE ACCESS ================= */}
      {subTab === 'free_access' && (
        <div className="space-y-5">
          {renderStatsBar(activeStats)}

          {/* Toggle Card: FREE STORE APP REGISTRATION VERIFICATION */}
          <section className="bg-white border-2 border-[#D4AF37]/70 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                {freeVerifyEnabled ? (
                  <ShieldCheck className="w-5 h-5 text-emerald-700" />
                ) : (
                  <ShieldAlert className="w-5 h-5 text-amber-700" />
                )}
                <h2 className="text-base font-bold text-[#7A5B11]">
                  {tr(
                    'FREE STORE APP REGISTRATION VERIFICATION',
                    'التحقق من تسجيل المتجر المجاني عبر التطبيق'
                  )}
                </h2>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-xs font-bold border ${
                    freeVerifyEnabled
                      ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                      : 'bg-neutral-100 text-neutral-700 border-neutral-300'
                  }`}
                >
                  {freeVerifyEnabled ? 'ON' : 'OFF'}
                </span>
              </div>
              <p className="text-xs text-[#9A7B2C]">
                {freeVerifyEnabled
                  ? tr(
                      'ON: Create Free Account requires a single-use registration code issued through our Telegram bot (1 code per Telegram account, never expires).',
                      'مفعّل: يتطلب إنشاء حساب مجاني رمز تسجيل أحادي الاستخدام من بوت تيليجرام (رمز واحد لكل حساب تيليجرام ولا تنتهي صلاحيته).'
                    )
                  : tr(
                      'OFF (Default): Existing Create Free Account registration works directly without a registration code. Existing accounts, points, referrals, and purchases remain untouched.',
                      'متوقف (الافتراضي): يعمل إنشاء الحساب المجاني بالطريقة الحالية دون طلب كود تسجيل.'
                    )}
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (!freeVerifyEnabled) {
                    setConfirmEnableFreeVerifyOpen(true);
                  } else {
                    void applyFreeVerificationToggle(false);
                  }
                }}
                className={`px-4 py-2.5 rounded-lg text-xs font-bold uppercase cursor-pointer ${
                  freeVerifyEnabled
                    ? 'bg-amber-600 hover:bg-amber-700 text-white'
                    : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                }`}
              >
                {freeVerifyEnabled
                  ? tr('TURN OFF VERIFICATION', 'إيقاف التحقق (OFF)')
                  : tr('TURN ON VERIFICATION', 'تفعيل التحقق (ON)')}
              </button>
            </div>
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSaveBatch(
                  'FREE_ACCESS',
                  'FREE_APP_REGISTRATION',
                  freeBatchInputs,
                  freeBatchNote,
                  () => {
                    setFreeBatchInputs(Array(10).fill(''));
                    setFreeBatchNote('');
                  }
                );
              }}
              className="lg:col-span-8 bg-white border border-[#E8DFC8] rounded-xl p-5 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EFE7D4] pb-2">
                <div>
                  <h2 className="text-base font-bold text-[#7A5B11]">
                    {tr('FREE STORE ACCESS — Add Batch (10 Codes)', 'دخول المتجر المجاني — إضافة دفعة (10 أكواد)')}
                  </h2>
                  <p className="text-xs text-[#9A7B2C]">
                    {tr(
                      'Add shared single-use Free Store registration codes. The Telegram bot automatically assigns 1 unique code per Telegram User ID when requested.',
                      'أضف أكواد تسجيل المتجر المجاني إلى المخزون المشترك. يقوم بوت تيليجرام بتسليم كود واحد فقط لكل معرّف تيليجرام.'
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setFreeBatchInputs(
                      Array.from({ length: 10 }, () => generateClientRandomCode('FSAPP'))
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#D4AF37] bg-[#FCFBF7] hover:bg-[#FAF3DC] text-xs font-bold text-[#7A5B11] cursor-pointer"
                >
                  <Wand2 className="w-3.5 h-3.5" />
                  <span>{tr('Generate 10 Random Codes', 'توليد 10 أكواد عشوائية')}</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {freeBatchInputs.map((val, idx) => (
                  <input
                    key={idx}
                    type="text"
                    maxLength={128}
                    value={val}
                    onChange={(e) =>
                      setFreeBatchInputs((prev) => prev.map((x, i) => (i === idx ? e.target.value : x)))
                    }
                    placeholder={`${tr('Verification Code', 'كود التحقق')} #${idx + 1} (min 8 chars)`}
                    className="px-3 py-2 text-xs font-mono-tabular bg-[#FCFBF7] border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                  />
                ))}
              </div>

              <input
                type="text"
                maxLength={200}
                value={freeBatchNote}
                onChange={(e) => setFreeBatchNote(e.target.value)}
                placeholder={tr('Optional batch note...', 'ملاحظة اختيارية للدفعة...')}
                className="w-full px-3 py-2 text-xs bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
              />

              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-bold uppercase cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{tr('SAVE CODES', 'حفظ الأكواد')}</span>
              </button>
            </form>

            <div className="lg:col-span-4 bg-white border border-[#E8DFC8] rounded-xl p-5 space-y-3 self-start">
              <h3 className="text-sm font-bold text-[#7A5B11] border-b border-[#EFE7D4] pb-2">
                {tr('Telegram Bot Pool Rules', 'قواعد توزيع أكواد المتجر المجاني')}
              </h3>
              <ul className="text-xs text-[#8C6D1F] space-y-2 list-disc ps-4">
                <li>
                  {tr(
                    'Batch codes enter the shared pool and are issued on demand via the Telegram bot.',
                    'تدخل الأكواد المضافة في المخزون المشترك ويوزعها بوت تيليجرام عند الطلب.'
                  )}
                </li>
                <li>
                  {tr(
                    'Strictly 1 registration code per Telegram User ID; repeat requests return the same code.',
                    'كود واحد فقط لكل حساب تيليجرام؛ الطلب المتكرر يعيد نفس الكود.'
                  )}
                </li>
                <li>
                  {tr(
                    'Registration codes are single-use and do not expire automatically.',
                    'الأكواد أحادية الاستخدام ولا تنتهي صلاحيتها تلقائياً.'
                  )}
                </li>
                <li>
                  {tr(
                    'Verified registration always starts with 0 points.',
                    'يبدأ الحساب الجديد الموثق برصيد 0 نقطة دائماً.'
                  )}
                </li>
              </ul>
            </div>
          </div>

          {renderCodesTable('FREE_ACCESS')}

          {/* Verification Audit Log */}
          <section className="bg-white border border-[#E8DFC8] rounded-xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-[#7A5B11]">
              {tr('Verification Code Audit Log', 'سجل تدقيق أكواد التحقق')}
            </h3>
            <div className="overflow-x-auto border border-[#EFE7D4] rounded-xl max-h-72">
              <table className="w-full text-start border-collapse text-xs">
                <thead>
                  <tr className="bg-[#FCFBF7] border-b border-[#EFE7D4] text-[#7A5B11]">
                    <th className="py-2 px-3 text-start font-bold">Hint</th>
                    <th className="py-2 px-3 text-start font-bold">Source</th>
                    <th className="py-2 px-3 text-start font-bold">Telegram ID</th>
                    <th className="py-2 px-3 text-start font-bold">Status</th>
                    <th className="py-2 px-3 text-start font-bold">Resulting Account</th>
                    <th className="py-2 px-3 text-start font-bold">Created / Redeemed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFE7D4]">
                  {(overview?.freeVerificationLogs || []).map((log) => (
                    <tr key={log.id}>
                      <td className="py-2 px-3 font-mono-tabular font-bold">{log.code_hint}</td>
                      <td className="py-2 px-3 text-[#8C6D1F]">{log.code_source}</td>
                      <td className="py-2 px-3 font-mono-tabular text-[#5F4509]">
                        {log.telegram_user_id || 'Pool (Unissued)'}
                      </td>
                      <td className="py-2 px-3">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded text-[11px] font-bold border ${getStatusBadgeClass(
                            log.status
                          )}`}
                        >
                          {log.status}
                        </span>
                      </td>
                      <td className="py-2 px-3 font-mono-tabular text-emerald-700 font-bold">
                        {log.resulting_free_user_code || '—'}
                      </td>
                      <td className="py-2 px-3 text-[#9A7B2C]">
                        <div>Added: {new Date(log.created_at).toLocaleString()}</div>
                        {log.redeemed_at && (
                          <div>Used: {new Date(log.redeemed_at).toLocaleString()}</div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* ================= 5. APP CONNECTION (FUTURE SETUP) ================= */}
      {subTab === 'app_connection' && (
        <div className="max-w-3xl space-y-5">
          <div className="bg-white border border-[#E8DFC8] rounded-xl p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EFE7D4] pb-3">
              <div>
                <h2 className="text-base font-bold text-[#7A5B11] flex items-center gap-2">
                  <Package className="w-4 h-4 text-[#C69316]" />
                  <span>{tr('APP CONNECTION (FUTURE ETEBOX APP INTEGRATION)', 'إعداد ربط التطبيق المستقبلي')}</span>
                </h2>
                <p className="text-xs text-[#9A7B2C] mt-0.5">
                  {tr(
                    'Prepared integration settings for connecting the future external store app via HMAC-signed server-to-server requests.',
                    'تهيئة إعدادات الربط المستقبلي لتطبيق المتجر الخارجي عبر طلبات موقّعة بين الخوادم.'
                  )}
                </p>
              </div>
              <span
                className={`px-3 py-1 rounded-full text-xs font-bold border ${
                  appConn?.connection_status === 'CONNECTED'
                    ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                    : appConn?.connection_status === 'ERROR'
                    ? 'bg-red-100 text-red-800 border-red-300'
                    : 'bg-amber-100 text-amber-800 border-amber-300'
                }`}
              >
                {appConn?.connection_status === 'CONNECTED'
                  ? 'CONNECTED'
                  : appConn?.connection_status === 'ERROR'
                  ? 'CONNECTION ERROR'
                  : 'NOT CONNECTED — FUTURE SETUP'}
              </span>
            </div>

            <form onSubmit={handleSaveAppConnection} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-[#7A5B11] mb-1">
                  API BASE URL
                </label>
                <input
                  type="url"
                  value={appBaseUrl}
                  onChange={(e) => setAppBaseUrl(e.target.value)}
                  placeholder="https://app-api.example.com"
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-bold text-[#7A5B11]">
                    API SECRET CONFIGURATION
                  </label>
                  <span className="text-[11px] font-mono-tabular text-[#9A7B2C]">
                    {appConn?.has_api_secret
                      ? `Stored encrypted (${appConn.api_secret_hint})`
                      : 'Not Configured'}
                  </span>
                </div>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={appSecretInput}
                  onChange={(e) => setAppSecretInput(e.target.value)}
                  placeholder={
                    appConn?.has_api_secret
                      ? 'Leave blank to keep stored encrypted secret (min 16 chars to replace)'
                      : 'Enter shared HMAC secret (minimum 16 characters)'
                  }
                  className="w-full px-3.5 py-2.5 text-sm font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                />
              </div>

              <label className="flex items-center gap-2.5 text-xs font-semibold text-[#7A5B11] cursor-pointer">
                <input
                  type="checkbox"
                  checked={appAutoSync}
                  onChange={(e) => setAppAutoSync(e.target.checked)}
                  className="w-4 h-4 rounded border-[#DFD2B2]"
                />
                <span>AUTOMATIC CODE SYNCHRONIZATION</span>
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-[#FCFBF7] border border-[#EFE7D4] text-xs">
                <div>
                  <div className="font-bold text-[#7A5B11]">LAST SUCCESSFUL SYNCHRONIZATION</div>
                  <div className="font-mono-tabular text-[#8C6D1F] mt-0.5">
                    {appConn?.last_sync_at
                      ? new Date(appConn.last_sync_at).toLocaleString()
                      : 'Never synchronized'}
                  </div>
                </div>
                <div>
                  <div className="font-bold text-[#7A5B11]">LAST CONNECTION ERROR</div>
                  <div className="text-red-700 mt-0.5">
                    {appConn?.last_error || 'None'}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-bold uppercase cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{tr('SAVE SETTINGS', 'حفظ الإعدادات')}</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleTestAppConnection()}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg border border-[#D4AF37] bg-[#FCFBF7] hover:bg-[#FAF3DC] text-[#7A5B11] text-xs font-bold uppercase cursor-pointer"
                >
                  <Link2 className="w-4 h-4" />
                  <span>{tr('TEST CONNECTION', 'اختبار الاتصال')}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================= 6. CRYPTO PAYMENT SETTINGS ================= */}
      {subTab === 'crypto_settings' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* A. USDT – TRON TRC20 SETTINGS */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void saveCryptoUsdt();
            }}
            className="bg-white border border-[#E8DFC8] rounded-xl p-6 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EFE7D4] pb-3">
              <div>
                <h2 className="text-base font-bold text-[#7A5B11]">
                  USDT – TRON TRC20 SETTINGS
                </h2>
                <p className="text-xs text-[#9A7B2C] mt-0.5">
                  Network: <span className="font-mono-tabular font-bold">TRON TRC20</span> &middot; Contract:{' '}
                  <span className="font-mono-tabular">TR7NHq...jLj6t</span> (6 decimals)
                </p>
              </div>
              <span
                className={`px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                  cryptoSettings?.usdt_connection_status === 'CONNECTED'
                    ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                    : cryptoSettings?.usdt_connection_status === 'ERROR'
                    ? 'bg-red-100 text-red-800 border-red-300'
                    : 'bg-amber-100 text-amber-800 border-amber-300'
                }`}
              >
                {cryptoSettings?.usdt_connection_status || 'NOT_CONNECTED'}
              </span>
            </div>

            <label className="flex items-center justify-between gap-3 p-3 rounded-lg bg-[#FCFBF7] border border-[#EFE7D4] cursor-pointer">
              <span className="text-xs font-bold text-[#7A5B11]">
                {tr('Enable USDT (TRON TRC20) Payments', 'تفعيل الدفع عبر USDT (TRON TRC20)')}
              </span>
              <input
                type="checkbox"
                checked={cryptoUsdtEnabled}
                onChange={(e) => setCryptoUsdtEnabled(e.target.checked)}
                className="w-4 h-4 rounded border-[#DFD2B2]"
              />
            </label>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-bold text-[#7A5B11]">TronGrid API Key</label>
                <span className="text-[11px] font-mono-tabular text-[#9A7B2C]">
                  {cryptoSettings?.has_trongrid_api_key
                    ? `Encrypted (${cryptoSettings.trongrid_api_key_hint})`
                    : 'Not Configured'}
                </span>
              </div>
              <input
                type="password"
                autoComplete="new-password"
                value={cryptoTrongridKeyInput}
                onChange={(e) => setCryptoTrongridKeyInput(e.target.value)}
                placeholder={
                  cryptoSettings?.has_trongrid_api_key
                    ? 'Leave blank to keep stored encrypted TronGrid API Key'
                    : 'Paste TronGrid API Key (TRON-PRO-API-KEY)'
                }
                className="w-full px-3.5 py-2.5 text-sm font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-[#7A5B11] mb-1">
                USDT Receiving Wallet Address (TRON)
              </label>
              <input
                type="text"
                value={cryptoUsdtWallet}
                onChange={(e) => setCryptoUsdtWallet(e.target.value)}
                placeholder="T... (34-character TRON mainnet wallet)"
                className="w-full px-3.5 py-2.5 text-sm font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-[#7A5B11] mb-1">Network</label>
                <input
                  type="text"
                  readOnly
                  value="TRON TRC20"
                  className="w-full px-3 py-2 text-xs font-mono-tabular bg-[#FCFBF7] border border-[#EFE7D4] rounded-lg text-[#7A5B11]"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-[#7A5B11] mb-1">
                  Required Confirmations
                </label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={cryptoUsdtConfs}
                  onChange={(e) => setCryptoUsdtConfs(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                />
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-[#FCFBF7] border border-[#EFE7D4] space-y-1.5 text-xs">
              <div>
                <span className="font-bold text-[#7A5B11]">Payment Verification Status: </span>
                <span className="font-mono-tabular text-[#5F4509]">
                  {cryptoSettings?.usdt_verification_status || 'NOT CONFIGURED'}
                </span>
              </div>
              <div>
                <span className="font-bold text-[#7A5B11]">Last Successful Verification: </span>
                <span className="font-mono-tabular text-[#8C6D1F]">
                  {cryptoSettings?.usdt_last_verified_at
                    ? new Date(cryptoSettings.usdt_last_verified_at).toLocaleString()
                    : 'Never verified'}
                </span>
              </div>
              <div>
                <span className="font-bold text-[#7A5B11]">Last Connection Error: </span>
                <span className="text-red-700">{cryptoSettings?.usdt_last_error || 'None'}</span>
              </div>
            </div>

            <div className="flex flex-wrap gap-2.5 pt-1">
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-bold uppercase cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{tr('SAVE USDT SETTINGS', 'حفظ إعدادات USDT')}</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleTestUsdtConnection()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-[#D4AF37] bg-[#FCFBF7] hover:bg-[#FAF3DC] text-[#7A5B11] text-xs font-bold uppercase cursor-pointer"
              >
                <Link2 className="w-4 h-4" />
                <span>TEST API CONNECTION</span>
              </button>
            </div>
          </form>

          {/* B. GRAM – TON SETTINGS */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void saveCryptoGram();
            }}
            className="bg-white border border-[#E8DFC8] rounded-xl p-6 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EFE7D4] pb-3">
              <div>
                <h2 className="text-base font-bold text-[#7A5B11]">GRAM – TON SETTINGS</h2>
                <p className="text-xs text-[#9A7B2C] mt-0.5">
                  Network: <span className="font-mono-tabular font-bold">TON</span> &middot; Verification via TON Center Jetton API
                </p>
              </div>
              <span
                className={`px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                  cryptoSettings?.gram_contract_verified &&
                  cryptoSettings?.gram_connection_status === 'CONNECTED'
                    ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                    : 'bg-amber-100 text-amber-800 border-amber-300'
                }`}
              >
                {cryptoSettings?.gram_verification_status ||
                  'NOT CONFIGURED – VERIFICATION REQUIRED'}
              </span>
            </div>

            <label className="flex items-center justify-between gap-3 p-3 rounded-lg bg-[#FCFBF7] border border-[#EFE7D4] cursor-pointer">
              <span className="text-xs font-bold text-[#7A5B11]">
                {tr('Enable GRAM (TON) Payments', 'تفعيل الدفع عبر GRAM (TON)')}
              </span>
              <input
                type="checkbox"
                checked={cryptoGramEnabled}
                onChange={(e) => setCryptoGramEnabled(e.target.checked)}
                className="w-4 h-4 rounded border-[#DFD2B2]"
              />
            </label>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-bold text-[#7A5B11]">
                  TON Center API Key
                </label>
                <span className="text-[11px] font-mono-tabular text-[#9A7B2C]">
                  {cryptoSettings?.has_toncenter_api_key
                    ? `Encrypted (${cryptoSettings.toncenter_api_key_hint})`
                    : 'Not Configured'}
                </span>
              </div>
              <input
                type="password"
                autoComplete="new-password"
                value={cryptoToncenterKeyInput}
                onChange={(e) => setCryptoToncenterKeyInput(e.target.value)}
                placeholder={
                  cryptoSettings?.has_toncenter_api_key
                    ? 'Leave blank to keep stored encrypted TON Center API Key'
                    : 'Paste TON Center API Key (X-API-Key)'
                }
                className="w-full px-3.5 py-2.5 text-sm font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-[#7A5B11] mb-1">
                GRAM Receiving Wallet Address (TON)
              </label>
              <input
                type="text"
                value={cryptoGramWallet}
                onChange={(e) => setCryptoGramWallet(e.target.value)}
                placeholder="EQ... / UQ... / 0:... TON mainnet address"
                className="w-full px-3.5 py-2.5 text-sm font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-[#7A5B11] mb-1">
                GRAM Token Contract Address (Jetton Master)
              </label>
              <input
                type="text"
                value={cryptoGramContract}
                onChange={(e) => setCryptoGramContract(e.target.value)}
                placeholder="Verified Jetton Master address (must verify via TON Center)"
                className="w-full px-3.5 py-2.5 text-sm font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
              />
              {cryptoSettings?.gram_contract_verified ? (
                <p className="mt-1 text-[11px] font-semibold text-emerald-700">
                  Verified Jetton: {cryptoSettings.gram_verified_name || 'GRAM'} (
                  {cryptoSettings.gram_verified_symbol || 'GRAM'}) &middot; Decimals:{' '}
                  {cryptoSettings.gram_verified_decimals}
                </p>
              ) : (
                <p className="mt-1 text-[11px] font-semibold text-amber-800">
                  NOT CONFIGURED – VERIFICATION REQUIRED: Save contract &amp; click TEST API CONNECTION before enabling GRAM.
                </p>
              )}
            </div>

            <div className="p-3.5 rounded-xl bg-[#FCFBF7] border border-[#EFE7D4] space-y-1.5 text-xs">
              <div>
                <span className="font-bold text-[#7A5B11]">API Connection Status: </span>
                <span className="font-mono-tabular text-[#5F4509]">
                  {cryptoSettings?.gram_connection_status || 'NOT_CONNECTED'}
                </span>
              </div>
              <div>
                <span className="font-bold text-[#7A5B11]">Last Successful Verification: </span>
                <span className="font-mono-tabular text-[#8C6D1F]">
                  {cryptoSettings?.gram_last_verified_at
                    ? new Date(cryptoSettings.gram_last_verified_at).toLocaleString()
                    : 'Never verified'}
                </span>
              </div>
              <div>
                <span className="font-bold text-[#7A5B11]">Last Connection Error: </span>
                <span className="text-red-700">{cryptoSettings?.gram_last_error || 'None'}</span>
              </div>
            </div>

            <div className="flex flex-wrap gap-2.5 pt-1">
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-bold uppercase cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{tr('SAVE GRAM SETTINGS', 'حفظ إعدادات GRAM')}</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleTestGramConnection()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-[#D4AF37] bg-[#FCFBF7] hover:bg-[#FAF3DC] text-[#7A5B11] text-xs font-bold uppercase cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>TEST API CONNECTION</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ================= 7. CRYPTO PAYMENT HISTORY ================= */}
      {subTab === 'crypto_history' && (
        <div className="space-y-4">
          <section className="bg-white border border-[#E8DFC8] rounded-xl p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-[#7A5B11]">CRYPTO PAYMENT HISTORY</h2>
                <p className="text-xs text-[#9A7B2C]">
                  Inspect blockchain payment orders, verified transaction hashes, delivered codes, and audit manual resolutions.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={cryptoOrderSearch}
                  onChange={(e) => setCryptoOrderSearch(e.target.value)}
                  placeholder="Search Order ID, User, TX, Memo..."
                  className="px-3 py-1.5 text-xs bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                />
                <select
                  value={cryptoOrderMethodFilter}
                  onChange={(e) => setCryptoOrderMethodFilter(e.target.value)}
                  className="px-2.5 py-1.5 text-xs font-semibold bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                >
                  <option value="ALL">All Methods</option>
                  <option value="USDT_TRC20">USDT – TRON TRC20</option>
                  <option value="GRAM_TON">GRAM – TON</option>
                </select>
                <select
                  value={cryptoOrderStatusFilter}
                  onChange={(e) => setCryptoOrderStatusFilter(e.target.value)}
                  className="px-2.5 py-1.5 text-xs font-semibold bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="PENDING PAYMENT">PENDING PAYMENT</option>
                  <option value="VERIFYING PAYMENT">VERIFYING PAYMENT</option>
                  <option value="PAYMENT CONFIRMED">PAYMENT CONFIRMED</option>
                  <option value="CODE DELIVERED">CODE DELIVERED</option>
                  <option value="EXPIRED">EXPIRED</option>
                  <option value="UNDERPAID">UNDERPAID</option>
                  <option value="OVERPAID">OVERPAID</option>
                  <option value="MANUAL REVIEW REQUIRED">MANUAL REVIEW REQUIRED</option>
                  <option value="PAYMENT FAILED">PAYMENT FAILED</option>
                </select>
              </div>
            </div>

            <div className="overflow-x-auto border border-[#EFE7D4] rounded-xl">
              <table className="w-full text-start border-collapse text-xs">
                <thead>
                  <tr className="bg-[#FCFBF7] border-b border-[#EFE7D4] text-[#7A5B11]">
                    <th className="py-2.5 px-3 text-start font-bold">Order ID / Memo</th>
                    <th className="py-2.5 px-3 text-start font-bold">Customer ID</th>
                    <th className="py-2.5 px-3 text-start font-bold">Package</th>
                    <th className="py-2.5 px-3 text-start font-bold">Currency / Network</th>
                    <th className="py-2.5 px-3 text-start font-bold">Expected / Received</th>
                    <th className="py-2.5 px-3 text-start font-bold">Transaction Hash</th>
                    <th className="py-2.5 px-3 text-start font-bold">Status</th>
                    <th className="py-2.5 px-3 text-start font-bold">Assigned Code</th>
                    <th className="py-2.5 px-3 text-start font-bold">Created / Verified</th>
                    <th className="py-2.5 px-3 text-end font-bold">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFE7D4]">
                  {cryptoOrders.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="py-8 px-4 text-center text-[#9A7B2C]">
                        No cryptocurrency payment orders recorded yet.
                      </td>
                    </tr>
                  ) : (
                    cryptoOrders.map((ord) => (
                      <tr key={ord.id} className="hover:bg-[#FCFBF7]/70">
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="font-mono-tabular font-bold text-[#5F4509]">{ord.order_uid}</div>
                          <div className="text-[11px] font-mono-tabular text-[#9A7B2C]">
                            Memo: {ord.payment_memo}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="font-mono-tabular font-bold text-[#5F4509]">
                            {ord.user_code_snapshot}
                          </div>
                          <div className="text-[11px] text-[#9A7B2C]">{ord.username_snapshot}</div>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-bold text-[#7A5B11]">{ord.package_name_snapshot}</div>
                          <div className="text-[11px] text-[#9A7B2C]">
                            ${ord.usd_price_snapshot.toFixed(2)} &rarr; +{ord.credited_stars_snapshot} Stars
                          </div>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="font-bold text-[#5F4509]">{ord.currency}</div>
                          <div className="text-[11px] text-[#9A7B2C]">{ord.network}</div>
                        </td>
                        <td className="py-2.5 px-3 font-mono-tabular whitespace-nowrap">
                          <div className="font-bold text-[#5F4509]">
                            {ord.expected_amount_display} {ord.currency}
                          </div>
                          <div className="text-[11px] text-[#8C6D1F]">
                            Recv: {ord.received_amount_display ? `${ord.received_amount_display} ${ord.currency}` : '—'}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-mono-tabular text-[11px] text-[#7A5B11] max-w-[140px] truncate">
                          {ord.verified_tx_hash || '—'}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded text-[11px] font-bold border ${
                              ord.status === 'CODE DELIVERED'
                                ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                                : ord.status === 'PAYMENT CONFIRMED'
                                ? 'bg-blue-100 text-blue-800 border-blue-300'
                                : ord.status === 'MANUAL REVIEW REQUIRED' ||
                                  ord.status === 'UNDERPAID' ||
                                  ord.status === 'OVERPAID'
                                ? 'bg-amber-100 text-amber-800 border-amber-300'
                                : ord.status === 'EXPIRED' || ord.status === 'PAYMENT FAILED'
                                ? 'bg-red-100 text-red-700 border-red-200'
                                : 'bg-sky-100 text-sky-800 border-sky-200'
                            }`}
                          >
                            {ord.status}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-mono-tabular font-bold text-emerald-700 whitespace-nowrap">
                          {ord.delivered_code_snapshot || (
                            <span className="text-[11px] text-[#9A7B2C]">{ord.delivery_status}</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-[11px] text-[#9A7B2C] whitespace-nowrap">
                          <div>Cr: {new Date(ord.created_at).toLocaleString()}</div>
                          {ord.verified_at && (
                            <div>Ver: {new Date(ord.verified_at).toLocaleString()}</div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-end whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => {
                              setInspectedCryptoOrder(ord);
                              setInspectVerifyTxHash(ord.verified_tx_hash || '');
                              setResolveNoteInput('');
                            }}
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
        </div>
      )}

      {/* Crypto Order Inspection & Audited Resolution Modal */}
      {inspectedCryptoOrder && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-[#E8DFC8] rounded-xl w-full max-w-xl p-6 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-[#EFE7D4] pb-3">
              <div>
                <h3 className="text-base font-bold text-[#7A5B11]">
                  Crypto Order {inspectedCryptoOrder.order_uid}
                </h3>
                <p className="text-xs text-[#9A7B2C]">
                  {inspectedCryptoOrder.package_name_snapshot} &middot; {inspectedCryptoOrder.currency} (
                  {inspectedCryptoOrder.network})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectedCryptoOrder(null)}
                className="p-1 text-[#7A5B11] hover:bg-[#FCFBF7] rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs bg-[#FCFBF7] border border-[#EFE7D4] rounded-xl p-3.5">
              <div>
                <span className="font-bold text-[#7A5B11]">Status:</span>{' '}
                <span className="font-mono-tabular">{inspectedCryptoOrder.status}</span>
              </div>
              <div>
                <span className="font-bold text-[#7A5B11]">Delivery:</span>{' '}
                <span className="font-mono-tabular">{inspectedCryptoOrder.delivery_status}</span>
              </div>
              <div>
                <span className="font-bold text-[#7A5B11]">Expected:</span>{' '}
                <span className="font-mono-tabular">
                  {inspectedCryptoOrder.expected_amount_display} {inspectedCryptoOrder.currency}
                </span>
              </div>
              <div>
                <span className="font-bold text-[#7A5B11]">Received:</span>{' '}
                <span className="font-mono-tabular">
                  {inspectedCryptoOrder.received_amount_display || '—'}
                </span>
              </div>
              <div className="col-span-2">
                <span className="font-bold text-[#7A5B11]">Memo:</span>{' '}
                <span className="font-mono-tabular">{inspectedCryptoOrder.payment_memo}</span>
              </div>
              <div className="col-span-2 break-all">
                <span className="font-bold text-[#7A5B11]">TX Hash:</span>{' '}
                <span className="font-mono-tabular">
                  {inspectedCryptoOrder.verified_tx_hash || 'None'}
                </span>
              </div>
              {inspectedCryptoOrder.verification_note && (
                <div className="col-span-2 text-[#5F4509]">
                  <span className="font-bold text-[#7A5B11]">Verification Note:</span>{' '}
                  {inspectedCryptoOrder.verification_note}
                </div>
              )}
            </div>

            {inspectedCryptoOrder.status !== 'CODE DELIVERED' && (
              <div className="space-y-3 border-t border-[#EFE7D4] pt-3">
                <div className="space-y-2">
                  <label className="block text-xs font-bold text-[#7A5B11]">
                    Re-Verify Against Blockchain API (Optional TX Hash)
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={inspectVerifyTxHash}
                      onChange={(e) => setInspectVerifyTxHash(e.target.value)}
                      placeholder="Optional TX Hash to inspect on TronGrid / TON Center"
                      className="flex-1 px-3 py-2 text-xs font-mono-tabular border border-[#DFD2B2] rounded-lg"
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void handleAdminVerifyCryptoOrder(
                          inspectedCryptoOrder.id,
                          inspectVerifyTxHash
                        )
                      }
                      className="px-3.5 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-bold cursor-pointer"
                    >
                      Verify On-Chain
                    </button>
                  </div>
                </div>

                <div className="space-y-2 border-t border-[#EFE7D4] pt-3">
                  <label className="block text-xs font-bold text-[#7A5B11]">
                    Audited Manual Resolution Note (Required)
                  </label>
                  <input
                    type="text"
                    value={resolveNoteInput}
                    onChange={(e) => setResolveNoteInput(e.target.value)}
                    placeholder="Reason for manual approval/rejection (recorded in security audit)"
                    className="w-full px-3 py-2 text-xs border border-[#DFD2B2] rounded-lg"
                  />
                  <div className="flex flex-wrap gap-2">
                    {(inspectedCryptoOrder.status === 'PAYMENT CONFIRMED' ||
                      inspectedCryptoOrder.status === 'OVERPAID' ||
                      inspectedCryptoOrder.status === 'MANUAL REVIEW REQUIRED') &&
                      Boolean(inspectedCryptoOrder.verified_tx_hash) && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void handleAdminResolveCryptoOrder(
                              inspectedCryptoOrder.id,
                              'DELIVER_VERIFIED_CODE'
                            )
                          }
                          className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                        >
                          Deliver Package Code (TX Verified)
                        </button>
                      )}
                    {inspectedCryptoOrder.status !== 'PAYMENT CONFIRMED' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void handleAdminResolveCryptoOrder(
                            inspectedCryptoOrder.id,
                            'MARK_FAILED_RELEASE_STOCK'
                          )
                        }
                        className="px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer"
                      >
                        Mark Failed &amp; Release Code
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Admin Re-Authentication Confirmation Modal for High-Risk Crypto Actions */}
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
              Please enter your administrator password to confirm modifying wallet settings or resolving a cryptocurrency order.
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
                placeholder="6-digit 2FA Authenticator Code"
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
                Confirm &amp; Continue
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Explicit Confirmation Modal before Turning ON Free Store Verification */}
      {confirmEnableFreeVerifyOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-[#E8DFC8] rounded-xl w-full max-w-md p-6 shadow-xl space-y-4">
            <div className="flex items-center gap-2.5 text-amber-700">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <h3 className="text-base font-bold text-[#7A5B11]">
                {tr(
                  'Enable FREE STORE App Registration Verification?',
                  'تفعيل التحقق من التسجيل في المتجر المجاني؟'
                )}
              </h3>
            </div>
            <p className="text-xs text-[#7A5B11] leading-relaxed">
              {tr(
                'When turned ON, visitors using "Create Free Account" will be required to enter a single-use registration code obtained from our Telegram bot (1 code per Telegram account). Existing FREE STORE accounts, points, referrals, and purchases will NOT be altered.',
                'عند التفعيل، سيتطلب إنشاء أي حساب مجاني جديد إدخال رمز تسجيل أحادي الاستخدام من بوت تيليجرام (رمز واحد لكل حساب تيليجرام). لن تتأثر الحسابات أو النقاط أو الإحالات الحالية.'
              )}
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmEnableFreeVerifyOpen(false)}
                className="px-4 py-2 rounded-lg border border-[#DFD2B2] text-[#7A5B11] text-xs font-semibold hover:bg-[#FAF7F0] cursor-pointer"
              >
                {tr('Cancel', 'إلغاء')}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void applyFreeVerificationToggle(true)}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
              >
                {tr('CONFIRM TURN ON', 'تأكيد التفعيل')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
