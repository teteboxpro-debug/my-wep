import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Eye,
  Lock,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Unlock,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { apiRequest } from '../api';
import type { Language } from '../types';

type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH';

interface FraudSummary {
  totalTrackedDevices: number;
  multiAccountDevices: number;
  pendingReferralReviews: number;
  blockedAbuseReferrals: number;
  restrictedDevices: number;
  totalFraudAttempts: number;
}

interface FraudRegistrationRow {
  free_user_id: number;
  user_code: string;
  username: string;
  contact_type: string;
  contact_value: string;
  user_status: string;
  points_balance: number;
  registration_date: string;
  device_id: number | null;
  masked_device_id: string | null;
  accounts_on_device: number;
  referral_reward_claimed: boolean;
  referral_restricted: boolean;
  restriction_reason: string | null;
  is_flagged_multi_account: boolean;
  legitimate_override: boolean;
  risk_flags: string[];
  risk_level: RiskLevel;
  referral_id: number | null;
  referrer_free_user_id: number | null;
  referrer_user_code: string | null;
  referrer_username: string | null;
  reward_status: string;
  points_awarded: number;
  rejection_reason: string | null;
  reviewed_by_admin: string | null;
  reviewed_at: string | null;
}

interface FraudAttemptRow {
  id: number;
  free_user_id: number | null;
  free_user_code: string | null;
  device_id: number | null;
  masked_device_id: string | null;
  referrer_free_user_id: number | null;
  referrer_user_code: string | null;
  attempt_type: string;
  risk_level: RiskLevel;
  details: string;
  created_at: string;
}

interface TrackedDeviceRow {
  device_id: number;
  masked_device_id: string;
  accounts_count: number;
  referral_reward_claimed: boolean;
  first_rewarded_user_code: string | null;
  referral_restricted: boolean;
  restriction_reason: string | null;
  risk_level: RiskLevel;
  last_seen_at: string;
  created_at: string;
}

interface RelatedDeviceAccountsResponse {
  device: {
    device_id: number;
    masked_device_id: string;
    accounts_count: number;
    referral_reward_claimed: boolean;
    referral_restricted: boolean;
    restriction_reason: string | null;
    risk_level: RiskLevel;
    created_at: string;
    last_seen_at: string;
  };
  accounts: Array<{
    free_user_id: number;
    user_code: string;
    username: string;
    contact_type: string;
    contact_value: string;
    status: string;
    points_balance: number;
    registration_date: string;
    link_source: string;
    is_flagged_multi_account: number;
    risk_level: RiskLevel;
    risk_flags: string;
    legitimate_override: number;
    last_seen_at: string;
    referral_id: number | null;
    referrer_user_code: string | null;
    reward_status: string | null;
    points_awarded: number | null;
  }>;
  attempts: Array<{
    id: number;
    free_user_code: string | null;
    referrer_user_code: string | null;
    attempt_type: string;
    risk_level: RiskLevel;
    details: string;
    created_at: string;
  }>;
}

export function AdminFraudProtectionPanel({ lang = 'en' }: { lang?: Language }) {
  const isAr = lang === 'ar';
  const tr = useCallback((en: string, ar: string) => (isAr ? ar : en), [isAr]);

  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [summary, setSummary] = useState<FraudSummary>({
    totalTrackedDevices: 0,
    multiAccountDevices: 0,
    pendingReferralReviews: 0,
    blockedAbuseReferrals: 0,
    restrictedDevices: 0,
    totalFraudAttempts: 0,
  });
  const [registrations, setRegistrations] = useState<FraudRegistrationRow[]>([]);
  const [devices, setDevices] = useState<TrackedDeviceRow[]>([]);
  const [attempts, setAttempts] = useState<FraudAttemptRow[]>([]);

  const [subTab, setSubTab] = useState<'registrations' | 'devices' | 'attempts'>('registrations');
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<
    'ALL' | 'PENDING' | 'BLOCKED_ABUSE' | 'HIGH' | 'MULTI_ACCOUNT'
  >('ALL');

  const [relatedModal, setRelatedModal] = useState<RelatedDeviceAccountsResponse | null>(null);

  const showNotice = useCallback((type: 'ok' | 'err', text: string) => {
    setBanner({ type, text });
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{
        summary: FraudSummary;
        registrations: FraudRegistrationRow[];
        devices: TrackedDeviceRow[];
        attempts: FraudAttemptRow[];
      }>('/api/admin/get-free/rewards/fraud/overview');
      setSummary(res.summary);
      setRegistrations(res.registrations || []);
      setDevices(res.devices || []);
      setAttempts(res.attempts || []);
    } catch (err) {
      showNotice(
        'err',
        err instanceof Error
          ? err.message
          : tr('Failed to load device fraud protection data.', 'فشل تحميل بيانات الحماية من الاحتيال.')
      );
    } finally {
      setLoading(false);
    }
  }, [showNotice, tr]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleApproveReferral(row: FraudRegistrationRow) {
    if (!row.referral_id) return;
    setBusyKey(`approve:${row.referral_id}`);
    setBanner(null);
    try {
      const res = await apiRequest<{
        points_awarded: number;
        referrer_user_code: string;
        referred_user_code: string;
      }>(`/api/admin/get-free/rewards/fraud/referrals/${row.referral_id}/approve`, {
        method: 'POST',
      });
      showNotice(
        'ok',
        isAr
          ? `تمت الموافقة على إحالة ${res.referred_user_code}: أضيفت +${res.points_awarded} نقطة إلى ${res.referrer_user_code}.`
          : `Approved referral for ${res.referred_user_code}: +${res.points_awarded} pts credited to ${res.referrer_user_code}.`
      );
      await loadData();
    } catch (err) {
      showNotice(
        'err',
        err instanceof Error
          ? err.message
          : tr('Failed to approve referral reward.', 'فشل قبول مكافأة الإحالة.')
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function handleRejectReferral(row: FraudRegistrationRow) {
    if (!row.referral_id) return;
    setBusyKey(`reject:${row.referral_id}`);
    setBanner(null);
    try {
      const res = await apiRequest<{ referred_user_code: string }>(
        `/api/admin/get-free/rewards/fraud/referrals/${row.referral_id}/reject`,
        {
          method: 'POST',
          body: {
            reason: 'Rejected by administrator during device fraud review.',
          },
        }
      );
      showNotice(
        'ok',
        isAr
          ? `تم رفض مكافأة الإحالة للمستخدم ${res.referred_user_code}.`
          : `Rejected referral reward for ${res.referred_user_code}.`
      );
      await loadData();
    } catch (err) {
      showNotice(
        'err',
        err instanceof Error
          ? err.message
          : tr('Failed to reject referral reward.', 'فشل رفض مكافأة الإحالة.')
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function handleMarkLegitimate(row: FraudRegistrationRow) {
    setBusyKey(`legit:${row.free_user_id}`);
    setBanner(null);
    try {
      const res = await apiRequest<{ user_code: string }>(
        `/api/admin/get-free/rewards/fraud/users/${row.free_user_id}/mark-legitimate`,
        {
          method: 'POST',
        }
      );
      showNotice(
        'ok',
        isAr
          ? `تم تصنيف تسجيل ${res.user_code} كحساب شرعي.`
          : `Marked registration ${res.user_code} as legitimate.`
      );
      await loadData();
    } catch (err) {
      showNotice(
        'err',
        err instanceof Error
          ? err.message
          : tr('Failed to mark registration as legitimate.', 'فشل تحديث حالة الحساب.')
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function handleToggleDeviceRestrict(deviceId: number, restricted: boolean) {
    setBusyKey(`restrict:${deviceId}`);
    setBanner(null);
    try {
      const res = await apiRequest<{ masked_device_id: string; referral_restricted: boolean }>(
        `/api/admin/get-free/rewards/fraud/devices/${deviceId}/restrict`,
        {
          method: 'POST',
          body: {
            restricted,
            reason: restricted
              ? 'Device referral eligibility restricted by administrator.'
              : '',
          },
        }
      );
      showNotice(
        'ok',
        isAr
          ? `${res.referral_restricted ? 'تم تقييد' : 'تم رفع التقييد عن'} أهلية الإحالة للجهاز ${
              res.masked_device_id
            }.`
          : `${res.referral_restricted ? 'Restricted' : 'Restored'} referral eligibility for ${
              res.masked_device_id
            }.`
      );
      await loadData();
      if (relatedModal?.device.device_id === deviceId) {
        const refreshed = await apiRequest<RelatedDeviceAccountsResponse>(
          `/api/admin/get-free/rewards/fraud/devices/${deviceId}/accounts`
        );
        setRelatedModal(refreshed);
      }
    } catch (err) {
      showNotice(
        'err',
        err instanceof Error
          ? err.message
          : tr('Failed to update device restriction.', 'فشل تحديث تقييد الجهاز.')
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function handleViewRelatedAccounts(deviceId: number) {
    setBusyKey(`related:${deviceId}`);
    setBanner(null);
    try {
      const res = await apiRequest<RelatedDeviceAccountsResponse>(
        `/api/admin/get-free/rewards/fraud/devices/${deviceId}/accounts`
      );
      setRelatedModal(res);
    } catch (err) {
      showNotice(
        'err',
        err instanceof Error
          ? err.message
          : tr('Failed to load related accounts for device.', 'فشل تحميل الحسابات المرتبطة بالجهاز.')
      );
    } finally {
      setBusyKey(null);
    }
  }

  function renderRiskBadge(level: RiskLevel) {
    if (level === 'HIGH') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-100 text-red-800 text-[11px] font-bold">
          <ShieldAlert className="w-3 h-3" />
          {tr('HIGH', 'عالي')}
        </span>
      );
    }
    if (level === 'MEDIUM') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 text-amber-800 text-[11px] font-bold">
          <AlertTriangle className="w-3 h-3" />
          {tr('MEDIUM', 'متوسط')}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[11px] font-bold">
        <ShieldCheck className="w-3 h-3" />
        {tr('LOW', 'منخفض')}
      </span>
    );
  }

  function renderRewardStatusBadge(status: string) {
    switch (status) {
      case 'CREDITED':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[11px] font-bold">
            {tr('CREDITED', 'مقبولة')}
          </span>
        );
      case 'PENDING':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 text-amber-800 text-[11px] font-bold">
            {tr('PENDING REVIEW', 'قيد المراجعة')}
          </span>
        );
      case 'BLOCKED_ABUSE':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-100 text-red-800 text-[11px] font-bold">
            {tr('BLOCKED ABUSE', 'محظور إساءة استخدام')}
          </span>
        );
      case 'REJECTED':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-100 text-red-800 text-[11px] font-bold">
            {tr('REJECTED', 'مرفوضة')}
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-stone-100 text-stone-700 text-[11px] font-semibold">
            {tr('NO REFERRAL', 'بدون إحالة')}
          </span>
        );
    }
  }

  const q = search.trim().toLowerCase();

  const filteredRegistrations = registrations.filter((r) => {
    if (filterMode === 'PENDING' && r.reward_status !== 'PENDING') return false;
    if (filterMode === 'BLOCKED_ABUSE' && r.reward_status !== 'BLOCKED_ABUSE') return false;
    if (filterMode === 'HIGH' && r.risk_level !== 'HIGH') return false;
    if (filterMode === 'MULTI_ACCOUNT' && !r.is_flagged_multi_account && r.accounts_on_device <= 1) {
      return false;
    }

    if (!q) return true;
    return (
      r.user_code.toLowerCase().includes(q) ||
      r.username.toLowerCase().includes(q) ||
      r.contact_value.toLowerCase().includes(q) ||
      (r.referrer_user_code || '').toLowerCase().includes(q) ||
      (r.masked_device_id || '').toLowerCase().includes(q) ||
      r.reward_status.toLowerCase().includes(q)
    );
  });

  const filteredDevices = devices.filter((d) => {
    if (filterMode === 'HIGH' && d.risk_level !== 'HIGH') return false;
    if (filterMode === 'MULTI_ACCOUNT' && d.accounts_count <= 1) return false;
    if (!q) return true;
    return (
      d.masked_device_id.toLowerCase().includes(q) ||
      (d.first_rewarded_user_code || '').toLowerCase().includes(q)
    );
  });

  const filteredAttempts = attempts.filter((a) => {
    if (filterMode === 'HIGH' && a.risk_level !== 'HIGH') return false;
    if (!q) return true;
    return (
      (a.free_user_code || '').toLowerCase().includes(q) ||
      (a.referrer_user_code || '').toLowerCase().includes(q) ||
      (a.masked_device_id || '').toLowerCase().includes(q) ||
      a.attempt_type.toLowerCase().includes(q) ||
      a.details.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#7A5B11]">
            {tr('DEVICE & REFERRAL FRAUD PROTECTION', 'حماية الأجهزة ومكافحة احتيال الإحالات')}
          </h1>
          <p className="text-xs text-[#9A7B2C] mt-1">
            {tr(
              'Website-only device tracking, one-device-one-referral-reward enforcement, pending referral review queue, and multi-account controls.',
              'تتبع الأجهزة عبر الموقع فقط، تطبيق قاعدة مكافأة إحالة واحدة لكل جهاز، قائمة مراجعة الإحالات المعلقة، وضبط تعدد الحسابات.'
            )}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadData()}
          disabled={loading}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-[#DFD2B2] bg-[#FCFBF7] hover:bg-[#F5EEDB] text-[#7A5B11] text-xs font-semibold cursor-pointer self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{tr('Refresh', 'تحديث')}</span>
        </button>
      </div>

      {banner && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-medium flex items-center justify-between gap-3 ${
            banner.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-800'
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="p-1 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Summary Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-white border border-[#E8DFC8] rounded-xl p-4">
          <p className="text-[11px] font-semibold text-[#9A7B2C] uppercase">
            {tr('Tracked Devices', 'الأجهزة المتتبعة')}
          </p>
          <p className="mt-1 font-mono-tabular text-2xl font-bold text-[#7A5B11]">
            {summary.totalTrackedDevices}
          </p>
        </div>
        <div className="bg-white border border-[#E8DFC8] rounded-xl p-4">
          <p className="text-[11px] font-semibold text-[#9A7B2C] uppercase">
            {tr('Multi-Account', 'تعدد الحسابات')}
          </p>
          <p className="mt-1 font-mono-tabular text-2xl font-bold text-amber-700">
            {summary.multiAccountDevices}
          </p>
        </div>
        <div className="bg-white border border-[#E8DFC8] rounded-xl p-4">
          <p className="text-[11px] font-semibold text-[#9A7B2C] uppercase">
            {tr('Pending Reviews', 'مراجعات معلقة')}
          </p>
          <p className="mt-1 font-mono-tabular text-2xl font-bold text-[#1D4ED8]">
            {summary.pendingReferralReviews}
          </p>
        </div>
        <div className="bg-white border border-[#E8DFC8] rounded-xl p-4">
          <p className="text-[11px] font-semibold text-[#9A7B2C] uppercase">
            {tr('Blocked Abuse', 'إساءة محظورة')}
          </p>
          <p className="mt-1 font-mono-tabular text-2xl font-bold text-red-700">
            {summary.blockedAbuseReferrals}
          </p>
        </div>
        <div className="bg-white border border-[#E8DFC8] rounded-xl p-4">
          <p className="text-[11px] font-semibold text-[#9A7B2C] uppercase">
            {tr('Restricted Devices', 'أجهزة مقيدة')}
          </p>
          <p className="mt-1 font-mono-tabular text-2xl font-bold text-red-700">
            {summary.restrictedDevices}
          </p>
        </div>
        <div className="bg-white border border-[#E8DFC8] rounded-xl p-4">
          <p className="text-[11px] font-semibold text-[#9A7B2C] uppercase">
            {tr('Suspicious Attempts', 'محاولات مشبوهة')}
          </p>
          <p className="mt-1 font-mono-tabular text-2xl font-bold text-[#7A5B11]">
            {summary.totalFraudAttempts}
          </p>
        </div>
      </div>

      {/* Sub-navigation & Filters */}
      <div className="bg-white border border-[#E8DFC8] rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSubTab('registrations')}
              className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                subTab === 'registrations'
                  ? 'bg-[#1D4ED8] text-white'
                  : 'bg-[#FCFBF7] text-[#7A5B11] border border-[#DFD2B2] hover:bg-[#F5EEDB]'
              }`}
            >
              {tr('Registrations & Referrals', 'التسجيلات والإحالات')} ({registrations.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('devices')}
              className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                subTab === 'devices'
                  ? 'bg-[#1D4ED8] text-white'
                  : 'bg-[#FCFBF7] text-[#7A5B11] border border-[#DFD2B2] hover:bg-[#F5EEDB]'
              }`}
            >
              {tr('Tracked Devices', 'الأجهزة المتتبعة')} ({devices.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('attempts')}
              className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                subTab === 'attempts'
                  ? 'bg-[#1D4ED8] text-white'
                  : 'bg-[#FCFBF7] text-[#7A5B11] border border-[#DFD2B2] hover:bg-[#F5EEDB]'
              }`}
            >
              {tr('Suspicious Attempts Log', 'سجل المحاولات المشبوهة')} ({attempts.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#A68942] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={tr('Search User ID, device, referrer...', 'بحث بالمعرف، الجهاز، المُحيل...')}
                className="ps-8 pe-3 py-1.5 text-xs bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
              />
            </div>

            <select
              value={filterMode}
              onChange={(e) => setFilterMode(e.target.value as typeof filterMode)}
              className="px-3 py-1.5 text-xs font-semibold bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
            >
              <option value="ALL">{tr('All Records', 'كل السجلات')}</option>
              <option value="PENDING">{tr('Pending Review', 'قيد المراجعة')}</option>
              <option value="BLOCKED_ABUSE">{tr('Blocked Abuse', 'إساءة محظورة')}</option>
              <option value="HIGH">{tr('High Risk', 'خطورة عالية')}</option>
              <option value="MULTI_ACCOUNT">{tr('Multi-Account Devices', 'أجهزة متعددة الحسابات')}</option>
            </select>
          </div>
        </div>
      </div>

      {/* Tab 1: Registrations & Referrals */}
      {subTab === 'registrations' && (
        <div className="bg-white border border-[#E8DFC8] rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-start text-xs">
              <thead className="bg-[#FAF7F0] border-b border-[#E8DFC8] text-[#7A5B11] uppercase text-[11px]">
                <tr>
                  <th className="px-4 py-3 text-start font-bold">{tr('User', 'المستخدم')}</th>
                  <th className="px-4 py-3 text-start font-bold">{tr('Referrer', 'المُحيل')}</th>
                  <th className="px-4 py-3 text-start font-bold">{tr('Date', 'التاريخ')}</th>
                  <th className="px-4 py-3 text-start font-bold">{tr('Device (Masked)', 'الجهاز (مقنّع)')}</th>
                  <th className="px-4 py-3 text-start font-bold">{tr('Accounts / Risk', 'الحسابات / الخطورة')}</th>
                  <th className="px-4 py-3 text-start font-bold">{tr('Reward Status', 'حالة المكافأة')}</th>
                  <th className="px-4 py-3 text-start font-bold">{tr('Admin Actions', 'الإجراءات')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFE7D4]">
                {filteredRegistrations.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-[#9A7B2C]">
                      {loading
                        ? tr('Loading fraud protection records...', 'جارٍ تحميل السجلات...')
                        : tr('No matching registrations found.', 'لا توجد سجلات مطابقة.')}
                    </td>
                  </tr>
                ) : (
                  filteredRegistrations.map((row) => (
                    <tr key={row.free_user_id} className="hover:bg-[#FCFBF7] align-top">
                      <td className="px-4 py-3 space-y-0.5">
                        <div className="font-mono-tabular font-bold text-[#7A5B11]">
                          {row.user_code}
                        </div>
                        <div className="font-semibold text-[#5F4509]">{row.username}</div>
                        <div className="text-[11px] text-[#9A7B2C]">
                          {row.contact_type.toUpperCase()}: {row.contact_value}
                        </div>
                      </td>

                      <td className="px-4 py-3">
                        {row.referrer_user_code ? (
                          <div>
                            <div className="font-mono-tabular font-bold text-[#7A5B11]">
                              {row.referrer_user_code}
                            </div>
                            <div className="text-[11px] text-[#9A7B2C]">
                              {row.referrer_username || '—'}
                            </div>
                          </div>
                        ) : (
                          <span className="text-[#B59B5C]">
                            {tr('Direct (No Referrer)', 'مباشر (بدون مُحيل)')}
                          </span>
                        )}
                      </td>

                      <td className="px-4 py-3 font-mono-tabular text-[11px] text-[#7A5B11] whitespace-nowrap">
                        {new Date(row.registration_date).toLocaleString()}
                      </td>

                      <td className="px-4 py-3 space-y-1">
                        <div className="font-mono-tabular font-semibold text-[#5F4509]">
                          {row.masked_device_id || tr('Unknown', 'غير معروف')}
                        </div>
                        {row.referral_restricted && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-red-100 text-red-800 text-[10px] font-bold">
                            <Ban className="w-3 h-3" />
                            {tr('DEVICE RESTRICTED', 'الجهاز مقيد')}
                          </span>
                        )}
                      </td>

                      <td className="px-4 py-3 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono-tabular font-bold text-[#7A5B11]">
                            {row.accounts_on_device} {tr('acct(s)', 'حساب')}
                          </span>
                          {renderRiskBadge(row.risk_level)}
                        </div>
                        {row.legitimate_override && (
                          <span className="inline-block px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-semibold">
                            {tr('Legitimate Override', 'تم التوثيق كحساب شرعي')}
                          </span>
                        )}
                        {row.risk_flags.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {row.risk_flags.map((flag) => (
                              <span
                                key={flag}
                                className="px-1.5 py-0.5 rounded bg-[#FAF7F0] border border-[#E8DFC8] text-[#7A5B11] text-[10px] font-mono-tabular"
                              >
                                {flag}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-3 space-y-1 max-w-[220px]">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {renderRewardStatusBadge(row.reward_status)}
                          {row.points_awarded > 0 && (
                            <span className="font-mono-tabular text-[11px] font-bold text-emerald-700">
                              +{row.points_awarded} {tr('pts', 'نقطة')}
                            </span>
                          )}
                        </div>
                        {row.rejection_reason && (
                          <p className="text-[11px] text-[#7A5B11] leading-snug">
                            {row.rejection_reason}
                          </p>
                        )}
                        {row.reviewed_by_admin && (
                          <p className="text-[10px] text-[#9A7B2C]">
                            {tr('Reviewed by', 'تمت المراجعة بواسطة')} {row.reviewed_by_admin}
                          </p>
                        )}
                      </td>

                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1.5">
                          {row.referral_id && row.reward_status === 'PENDING' && (
                            <button
                              type="button"
                              disabled={busyKey === `approve:${row.referral_id}`}
                              onClick={() => void handleApproveReferral(row)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-[11px] font-bold cursor-pointer"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              <span>{tr('Approve', 'موافقة')}</span>
                            </button>
                          )}

                          {row.referral_id &&
                            (row.reward_status === 'PENDING' ||
                              row.reward_status === 'BLOCKED_ABUSE') && (
                              <button
                                type="button"
                                disabled={busyKey === `reject:${row.referral_id}`}
                                onClick={() => void handleRejectReferral(row)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-[11px] font-bold cursor-pointer"
                              >
                                <XCircle className="w-3 h-3" />
                                <span>{tr('Reject', 'رفض')}</span>
                              </button>
                            )}

                          {(row.is_flagged_multi_account || row.risk_level !== 'LOW') &&
                            !row.legitimate_override && (
                              <button
                                type="button"
                                disabled={busyKey === `legit:${row.free_user_id}`}
                                onClick={() => void handleMarkLegitimate(row)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-50 text-emerald-800 text-[11px] font-bold cursor-pointer"
                              >
                                <ShieldCheck className="w-3 h-3" />
                                <span>{tr('Mark Legitimate', 'توثيق كحساب شرعي')}</span>
                              </button>
                            )}

                          {row.device_id && (
                            <>
                              <button
                                type="button"
                                disabled={busyKey === `restrict:${row.device_id}`}
                                onClick={() =>
                                  void handleToggleDeviceRestrict(
                                    row.device_id!,
                                    !row.referral_restricted
                                  )
                                }
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border text-[11px] font-bold cursor-pointer disabled:opacity-50 ${
                                  row.referral_restricted
                                    ? 'border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800'
                                    : 'border-red-300 bg-red-50 hover:bg-red-100 text-red-800'
                                }`}
                              >
                                {row.referral_restricted ? (
                                  <>
                                    <Unlock className="w-3 h-3" />
                                    <span>{tr('Unrestrict', 'رفع التقييد')}</span>
                                  </>
                                ) : (
                                  <>
                                    <Lock className="w-3 h-3" />
                                    <span>{tr('Restrict', 'تقييد')}</span>
                                  </>
                                )}
                              </button>

                              <button
                                type="button"
                                disabled={busyKey === `related:${row.device_id}`}
                                onClick={() => void handleViewRelatedAccounts(row.device_id!)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#DFD2B2] bg-[#FCFBF7] hover:bg-[#F5EEDB] text-[#7A5B11] text-[11px] font-bold cursor-pointer"
                              >
                                <Eye className="w-3 h-3" />
                                <span>{tr('Related Accounts', 'الحسابات المرتبطة')}</span>
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab 2: Tracked Devices */}
      {subTab === 'devices' && (
        <div className="bg-white border border-[#E8DFC8] rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-start text-xs">
              <thead className="bg-[#FAF7F0] border-b border-[#E8DFC8] text-[#7A5B11] uppercase text-[11px]">
                <tr>
                  <th className="px-4 py-3 text-start font-bold">{tr('Masked Device ID', 'معرف الجهاز (مقنّع)')}</th>
                  <th className="px-4 py-3 text-start font-bold">{tr('Accounts', 'الحسابات')}</th>
                  <th className="px-4 py-3 text-start font-bold">{tr('Reward Claimed', 'استلام المكافأة')}</th>
                  <th className="px-4 py-3 text-start font-bold">{tr('Risk Level', 'مستوى الخطورة')}</th>
                  <th className="px-4 py-3 text-start font-bold">{tr('Status', 'الحالة')}</th>
                  <th className="px-4 py-3 text-start font-bold">{tr('Last Seen', 'آخر ظهور')}</th>
                  <th className="px-4 py-3 text-start font-bold">{tr('Actions', 'الإجراءات')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFE7D4]">
                {filteredDevices.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-[#9A7B2C]">
                      {tr('No tracked devices found.', 'لا توجد أجهزة متتبعة.')}
                    </td>
                  </tr>
                ) : (
                  filteredDevices.map((d) => (
                    <tr key={d.device_id} className="hover:bg-[#FCFBF7]">
                      <td className="px-4 py-3 font-mono-tabular font-bold text-[#7A5B11]">
                        {d.masked_device_id}
                      </td>
                      <td className="px-4 py-3 font-mono-tabular font-bold text-[#5F4509]">
                        {d.accounts_count}
                      </td>
                      <td className="px-4 py-3">
                        {d.referral_reward_claimed ? (
                          <span className="font-mono-tabular font-bold text-emerald-700">
                            {tr('YES', 'نعم')} ({d.first_rewarded_user_code || tr('Claimed', 'مستلمة')})
                          </span>
                        ) : (
                          <span className="text-[#9A7B2C]">{tr('NO', 'لا')}</span>
                        )}
                      </td>
                      <td className="px-4 py-3">{renderRiskBadge(d.risk_level)}</td>
                      <td className="px-4 py-3">
                        {d.referral_restricted ? (
                          <span className="px-2 py-0.5 rounded bg-red-100 text-red-800 text-[11px] font-bold">
                            {tr('RESTRICTED', 'مقيد')}
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[11px] font-bold">
                            {tr('ELIGIBLE', 'مؤهل')}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono-tabular text-[11px] text-[#7A5B11]">
                        {new Date(d.last_seen_at).toLocaleString()}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleViewRelatedAccounts(d.device_id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#DFD2B2] bg-[#FCFBF7] hover:bg-[#F5EEDB] text-[#7A5B11] text-[11px] font-bold cursor-pointer"
                          >
                            <Users className="w-3 h-3" />
                            <span>{tr('Related Accounts', 'الحسابات المرتبطة')}</span>
                          </button>
                          <button
                            type="button"
                            disabled={busyKey === `restrict:${d.device_id}`}
                            onClick={() =>
                              void handleToggleDeviceRestrict(d.device_id, !d.referral_restricted)
                            }
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border text-[11px] font-bold cursor-pointer ${
                              d.referral_restricted
                                ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                                : 'border-red-300 bg-red-50 text-red-800'
                            }`}
                          >
                            {d.referral_restricted
                              ? tr('Unrestrict', 'رفع التقييد')
                              : tr('Restrict', 'تقييد')}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab 3: Suspicious Attempts Log */}
      {subTab === 'attempts' && (
        <div className="bg-white border border-[#E8DFC8] rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-start text-xs">
              <thead className="bg-[#FAF7F0] border-b border-[#E8DFC8] text-[#7A5B11] uppercase text-[11px]">
                <tr>
                  <th className="px-4 py-3 text-start font-bold">{tr('Time', 'الوقت')}</th>
                  <th className="px-4 py-3 text-start font-bold">{tr('Attempt Type', 'نوع المحاولة')}</th>
                  <th className="px-4 py-3 text-start font-bold">{tr('User / Referrer', 'المستخدم / المُحيل')}</th>
                  <th className="px-4 py-3 text-start font-bold">{tr('Device (Masked)', 'الجهاز (مقنّع)')}</th>
                  <th className="px-4 py-3 text-start font-bold">{tr('Risk', 'الخطورة')}</th>
                  <th className="px-4 py-3 text-start font-bold">{tr('Details', 'التفاصيل')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFE7D4]">
                {filteredAttempts.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-[#9A7B2C]">
                      {tr('No suspicious attempts logged.', 'لا توجد محاولات مشبوهة مسجلة.')}
                    </td>
                  </tr>
                ) : (
                  filteredAttempts.map((a) => (
                    <tr key={a.id} className="hover:bg-[#FCFBF7]">
                      <td className="px-4 py-3 font-mono-tabular text-[11px] text-[#7A5B11] whitespace-nowrap">
                        {new Date(a.created_at).toLocaleString()}
                      </td>
                      <td className="px-4 py-3 font-mono-tabular font-bold text-[#7A5B11]">
                        {a.attempt_type}
                      </td>
                      <td className="px-4 py-3 font-mono-tabular text-[11px] text-[#5F4509]">
                        <div>
                          {tr('User:', 'المستخدم:')} {a.free_user_code || '—'}
                        </div>
                        <div>
                          {tr('Referrer:', 'المُحيل:')} {a.referrer_user_code || '—'}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono-tabular text-[#5F4509]">
                        {a.masked_device_id || '—'}
                      </td>
                      <td className="px-4 py-3">{renderRiskBadge(a.risk_level)}</td>
                      <td className="px-4 py-3 text-[#5F4509] max-w-md">{a.details}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Related Accounts Modal */}
      {relatedModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E8DFC8] rounded-xl w-full max-w-3xl p-6 shadow-xl max-h-[90vh] overflow-y-auto space-y-5">
            <div className="flex items-start justify-between gap-4 border-b border-[#EFE7D4] pb-3">
              <div>
                <h3 className="text-lg font-bold text-[#7A5B11] flex items-center gap-2">
                  <span>
                    {tr('Related Accounts', 'الحسابات المرتبطة')} — {relatedModal.device.masked_device_id}
                  </span>
                  {renderRiskBadge(relatedModal.device.risk_level)}
                </h3>
                <p className="text-xs text-[#9A7B2C] mt-1">
                  {tr('Accounts Linked:', 'الحسابات المرتبطة:')}{' '}
                  <strong>{relatedModal.device.accounts_count}</strong> ·{' '}
                  {tr('Referral Reward Claimed:', 'تم استلام مكافأة الإحالة:')}{' '}
                  <strong>
                    {relatedModal.device.referral_reward_claimed ? tr('YES', 'نعم') : tr('NO', 'لا')}
                  </strong>{' '}
                  · {tr('Status:', 'الحالة:')}{' '}
                  <strong>
                    {relatedModal.device.referral_restricted
                      ? tr('RESTRICTED', 'مقيد')
                      : tr('ELIGIBLE', 'مؤهل')}
                  </strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRelatedModal(null)}
                className="p-1.5 rounded-lg text-[#8C6D1F] hover:bg-[#FAF7F0] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex items-center justify-between gap-3 bg-[#FCFBF7] border border-[#E8DFC8] rounded-lg p-3">
              <span className="text-xs text-[#7A5B11]">
                {relatedModal.device.restriction_reason ||
                  tr(
                    'All accounts registered or accessed on this first-party browser device ID are listed below.',
                    'جميع الحسابات المسجلة أو المستخدمة من معرف الجهاز هذا معروضة أدناه.'
                  )}
              </span>
              <button
                type="button"
                disabled={busyKey === `restrict:${relatedModal.device.device_id}`}
                onClick={() =>
                  void handleToggleDeviceRestrict(
                    relatedModal.device.device_id,
                    !relatedModal.device.referral_restricted
                  )
                }
                className={`px-3 py-1.5 rounded-lg text-xs font-bold shrink-0 cursor-pointer ${
                  relatedModal.device.referral_restricted
                    ? 'bg-emerald-600 text-white'
                    : 'bg-red-600 text-white'
                }`}
              >
                {relatedModal.device.referral_restricted
                  ? tr('Unrestrict Device', 'رفع تقييد الجهاز')
                  : tr('Restrict Device', 'تقييد الجهاز')}
              </button>
            </div>

            <div>
              <h4 className="text-xs font-bold uppercase text-[#7A5B11] mb-2">
                {tr('Linked FREE STORE Accounts', 'حسابات المتجر المجاني المرتبطة')} (
                {relatedModal.accounts.length})
              </h4>
              <div className="border border-[#E8DFC8] rounded-lg overflow-x-auto">
                <table className="w-full text-start text-xs">
                  <thead className="bg-[#FAF7F0] border-b border-[#E8DFC8] text-[#7A5B11] text-[11px] uppercase">
                    <tr>
                      <th className="px-3 py-2 text-start font-bold">{tr('User ID', 'معرف المستخدم')}</th>
                      <th className="px-3 py-2 text-start font-bold">{tr('Username', 'اسم المستخدم')}</th>
                      <th className="px-3 py-2 text-start font-bold">{tr('Contact', 'التواصل')}</th>
                      <th className="px-3 py-2 text-start font-bold">{tr('Referrer', 'المُحيل')}</th>
                      <th className="px-3 py-2 text-start font-bold">{tr('Reward', 'المكافأة')}</th>
                      <th className="px-3 py-2 text-start font-bold">{tr('Source', 'المصدر')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFE7D4]">
                    {relatedModal.accounts.map((acc) => (
                      <tr key={acc.free_user_id}>
                        <td className="px-3 py-2 font-mono-tabular font-bold text-[#7A5B11]">
                          {acc.user_code}
                        </td>
                        <td className="px-3 py-2 font-semibold text-[#5F4509]">{acc.username}</td>
                        <td className="px-3 py-2 text-[#9A7B2C]">
                          {acc.contact_type}: {acc.contact_value}
                        </td>
                        <td className="px-3 py-2 font-mono-tabular">
                          {acc.referrer_user_code || '—'}
                        </td>
                        <td className="px-3 py-2">
                          {renderRewardStatusBadge(acc.reward_status || 'NO_REFERRAL')}
                        </td>
                        <td className="px-3 py-2 uppercase text-[10px] font-bold text-[#9A7B2C]">
                          {acc.link_source}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {relatedModal.attempts.length > 0 && (
              <div>
                <h4 className="text-xs font-bold uppercase text-[#7A5B11] mb-2">
                  {tr('Device Risk Events', 'سجل مخاطر الجهاز')} ({relatedModal.attempts.length})
                </h4>
                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {relatedModal.attempts.map((ev) => (
                    <div
                      key={ev.id}
                      className="p-2.5 rounded-lg border border-[#E8DFC8] bg-[#FCFBF7] text-xs flex items-start justify-between gap-3"
                    >
                      <div>
                        <span className="font-mono-tabular font-bold text-[#7A5B11]">
                          {ev.attempt_type}
                        </span>{' '}
                        {ev.free_user_code && (
                          <span className="font-mono-tabular text-[#9A7B2C]">
                            ({ev.free_user_code})
                          </span>
                        )}
                        <p className="text-[#5F4509] mt-0.5">{ev.details}</p>
                      </div>
                      <span className="font-mono-tabular text-[10px] text-[#9A7B2C] shrink-0">
                        {new Date(ev.created_at).toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
