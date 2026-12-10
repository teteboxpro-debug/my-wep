import { useCallback, useEffect, useState } from 'react';
import {
  Award,
  CheckCircle2,
  Cloud,
  ExternalLink,
  Lock,
  Package,
  Pencil,
  Plus,
  Power,
  RefreshCw,
  Search,
  Shield,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { apiRequest } from '../api';
import type { Language } from '../types';
import {
  AdminGetFreeRewardsTabs,
  type RewardsAdminSubTab,
} from './AdminGetFreeRewardsTabs';
import { AdminFreePointsPanel } from './AdminFreePointsPanel';

interface GetFreeSettings {
  id: number;
  access_code: string;
  telegram_channel_url: string;
  free_storage_url: string;
  support_contact_url: string;
  request_access_enabled: number;
  entry_get_code_enabled?: number;
  entry_get_code_url?: string;
  channel_enabled?: number;
  sample_access_enabled?: number;
  has_sample_password?: boolean;
  screen_watermark_enabled?: number;
  screen_capture_detection_enabled?: number;
  screen_protected_media_enabled?: number;
  updated_at: string;
}

interface FreeStoreDashboardCounters {
  users: {
    totalUsers: number;
    newRegistrations24h: number;
    newRegistrations7d: number;
    activeUsers: number;
  };
  pointsAndReferrals: {
    totalPoints: number;
    referralRegistrations: number;
    approvedRewards: number;
    pendingRewards: number;
    rejectedRewards: number;
    manualPointsAdded: number;
  };
  productsAndDownloads: {
    totalProducts: number;
    pointsPurchasesCount: number;
    downloadRequests: number;
    successfulDownloads: number;
  };
  security: {
    suspiciousRegistrations: number;
    duplicateDeviceWarnings: number;
    pendingFraudReviews: number;
    activeSampleSessions: number;
  };
}

interface FreeStoreActivationCode {
  id: number;
  code: string;
  is_active: number;
  single_use: number;
  used_count: number;
  used_at: string | null;
  used_by_free_user_id: number | null;
  used_by_user_code?: string | null;
  used_by_username?: string | null;
  expires_at: string | null;
  note: string;
  created_at: string;
  updated_at: string;
}

interface GetFreeVideoCode {
  id: number;
  code: string;
  video_url: string;
  is_active: number;
  created_at: string;
  updated_at: string;
}

interface CloudStorageButtonAdmin {
  slot: number;
  label: string;
  url: string;
  is_enabled: number;
  updated_at?: string;
}

const DEFAULT_CLOUD_BUTTONS: CloudStorageButtonAdmin[] = [1, 2, 3, 4, 5].map((slot) => ({
  slot,
  label: `Cloud Storage ${slot}`,
  url: '',
  is_enabled: 0,
}));

const EMPTY_COUNTERS: FreeStoreDashboardCounters = {
  users: {
    totalUsers: 0,
    newRegistrations24h: 0,
    newRegistrations7d: 0,
    activeUsers: 0,
  },
  pointsAndReferrals: {
    totalPoints: 0,
    referralRegistrations: 0,
    approvedRewards: 0,
    pendingRewards: 0,
    rejectedRewards: 0,
    manualPointsAdded: 0,
  },
  productsAndDownloads: {
    totalProducts: 0,
    pointsPurchasesCount: 0,
    downloadRequests: 0,
    successfulDownloads: 0,
  },
  security: {
    suspiciousRegistrations: 0,
    duplicateDeviceWarnings: 0,
    pendingFraudReviews: 0,
    activeSampleSessions: 0,
  },
};

export function AdminGetFreePanel({ lang = 'en' }: { lang?: Language }) {
  const isAr = lang === 'ar';
  const tr = useCallback((en: string, ar: string) => (isAr ? ar : en), [isAr]);

  const [subTab, setSubTab] = useState<
    | 'access_codes'
    | 'points_management'
    | 'fs_activation_codes'
    | 'cloud_storage'
    | RewardsAdminSubTab
  >('access_codes');
  const [loading, setLoading] = useState(true);
  const [refreshingCounters, setRefreshingCounters] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [savingCloudButtons, setSavingCloudButtons] = useState(false);
  const [addingCode, setAddingCode] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Counters
  const [counters, setCounters] = useState<FreeStoreDashboardCounters>(EMPTY_COUNTERS);

  // Section A: General Settings
  const [accessCode, setAccessCode] = useState('00000');
  const [telegramChannelUrl, setTelegramChannelUrl] = useState('');
  const [channelEnabled, setChannelEnabled] = useState(true);
  const [freeStorageUrl, setFreeStorageUrl] = useState('');
  const [supportContactUrl, setSupportContactUrl] = useState('');
  const [requestAccessEnabled, setRequestAccessEnabled] = useState(true);
  const [entryGetCodeEnabled, setEntryGetCodeEnabled] = useState(false);
  const [entryGetCodeUrl, setEntryGetCodeUrl] = useState('');

  // Sample Access & Screen Protection settings
  const [sampleAccessEnabled, setSampleAccessEnabled] = useState(false);
  const [hasSamplePassword, setHasSamplePassword] = useState(false);
  const [sampleAccessPassword, setSampleAccessPassword] = useState('');
  const [screenWatermarkEnabled, setScreenWatermarkEnabled] = useState(true);
  const [screenCaptureDetectionEnabled, setScreenCaptureDetectionEnabled] = useState(true);
  const [screenProtectedMediaEnabled, setScreenProtectedMediaEnabled] = useState(true);

  // Section A1: FREE STORE Registration Activation Codes
  const [activationCodes, setActivationCodes] = useState<FreeStoreActivationCode[]>([]);
  const [newActCode, setNewActCode] = useState('');
  const [newActSingleUse, setNewActSingleUse] = useState(true);
  const [newActExpiresAt, setNewActExpiresAt] = useState('');
  const [newActNote, setNewActNote] = useState('');
  const [addingActCode, setAddingActCode] = useState(false);
  const [busyActId, setBusyActId] = useState<number | null>(null);

  // Section A2: 5 Cloud Storage Buttons
  const [cloudButtons, setCloudButtons] =
    useState<CloudStorageButtonAdmin[]>(DEFAULT_CLOUD_BUTTONS);

  // Section B: Video Codes
  const [videoCodes, setVideoCodes] = useState<GetFreeVideoCode[]>([]);
  const [newCode, setNewCode] = useState('');
  const [newVideoUrl, setNewVideoUrl] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  // Edit & Delete Modals
  const [editModal, setEditModal] = useState<{
    id: number;
    code: string;
    video_url: string;
    is_active: boolean;
  } | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<GetFreeVideoCode | null>(null);

  const notify = useCallback((type: 'ok' | 'err', text: string) => {
    setBanner({ type, text });
    window.setTimeout(() => {
      setBanner((prev) => (prev?.text === text ? null : prev));
    }, 5500);
  }, []);

  const applySettingsPayload = useCallback(
    (s: GetFreeSettings, nextCounters?: FreeStoreDashboardCounters) => {
      setAccessCode(s.access_code || '00000');
      setTelegramChannelUrl(s.telegram_channel_url || '');
      setChannelEnabled(s.channel_enabled !== 0);
      setFreeStorageUrl(s.free_storage_url || '');
      setSupportContactUrl(s.support_contact_url || '');
      setRequestAccessEnabled(s.request_access_enabled !== 0);
      setEntryGetCodeEnabled(s.entry_get_code_enabled === 1);
      setEntryGetCodeUrl(s.entry_get_code_url || '');
      setSampleAccessEnabled(s.sample_access_enabled === 1);
      setHasSamplePassword(Boolean(s.has_sample_password));
      setScreenWatermarkEnabled(s.screen_watermark_enabled !== 0);
      setScreenCaptureDetectionEnabled(s.screen_capture_detection_enabled !== 0);
      setScreenProtectedMediaEnabled(s.screen_protected_media_enabled !== 0);
      if (nextCounters) {
        setCounters(nextCounters);
      }
    },
    []
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [settingsRes, codesRes, cloudRes, actRes] = await Promise.all([
        apiRequest<{ settings: GetFreeSettings; counters?: FreeStoreDashboardCounters }>(
          '/api/admin/get-free/settings'
        ),
        apiRequest<{ codes: GetFreeVideoCode[] }>('/api/admin/get-free/video-codes'),
        apiRequest<{ buttons: CloudStorageButtonAdmin[] }>('/api/admin/get-free/cloud-buttons'),
        apiRequest<{ ok: boolean; codes: FreeStoreActivationCode[] }>(
          '/api/admin/get-free/rewards/activation-codes'
        ),
      ]);
      applySettingsPayload(settingsRes.settings, settingsRes.counters);
      setVideoCodes(codesRes.codes || []);
      setActivationCodes(actRes.codes || []);
      if (Array.isArray(cloudRes.buttons) && cloudRes.buttons.length === 5) {
        setCloudButtons(cloudRes.buttons);
      }
    } catch (err) {
      notify(
        'err',
        err instanceof Error
          ? err.message
          : tr('Failed to load FREE STORE configuration.', 'فشل تحميل إعدادات المتجر المجاني.')
      );
    } finally {
      setLoading(false);
    }
  }, [applySettingsPayload, notify, tr]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleRefreshCounters() {
    setRefreshingCounters(true);
    try {
      const res = await apiRequest<{ ok: boolean; counters: FreeStoreDashboardCounters }>(
        '/api/admin/get-free/counters'
      );
      if (res.counters) {
        setCounters(res.counters);
      }
    } catch (err) {
      notify(
        'err',
        err instanceof Error
          ? err.message
          : tr('Failed to refresh counters.', 'فشل تحديث العدادات.')
      );
    } finally {
      setRefreshingCounters(false);
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setSavingSettings(true);
    setBanner(null);
    try {
      const payload: Record<string, unknown> = {
        access_code: accessCode.trim(),
        telegram_channel_url: telegramChannelUrl.trim(),
        channel_enabled: channelEnabled ? 1 : 0,
        free_storage_url: freeStorageUrl.trim(),
        support_contact_url: supportContactUrl.trim(),
        request_access_enabled: requestAccessEnabled ? 1 : 0,
        entry_get_code_enabled: entryGetCodeEnabled ? 1 : 0,
        entry_get_code_url: entryGetCodeUrl.trim(),
        sample_access_enabled: sampleAccessEnabled ? 1 : 0,
        screen_watermark_enabled: screenWatermarkEnabled ? 1 : 0,
        screen_capture_detection_enabled: screenCaptureDetectionEnabled ? 1 : 0,
        screen_protected_media_enabled: screenProtectedMediaEnabled ? 1 : 0,
      };
      if (sampleAccessPassword.trim()) {
        payload.sample_access_password = sampleAccessPassword.trim();
      }
      const res = await apiRequest<{
        ok: boolean;
        settings: GetFreeSettings;
        counters?: FreeStoreDashboardCounters;
      }>('/api/admin/get-free/settings', {
        method: 'PUT',
        body: payload,
      });
      applySettingsPayload(res.settings, res.counters);
      setSampleAccessPassword('');
      notify(
        'ok',
        tr('FREE STORE settings saved successfully.', 'تم حفظ إعدادات المتجر المجاني بنجاح.')
      );
    } catch (err) {
      notify(
        'err',
        err instanceof Error
          ? err.message
          : tr('Failed to save FREE STORE settings.', 'فشل حفظ إعدادات المتجر المجاني.')
      );
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleCreateActivationCode(e: React.FormEvent) {
    e.preventDefault();
    setAddingActCode(true);
    setBanner(null);
    try {
      const res = await apiRequest<{ ok: boolean; code: FreeStoreActivationCode }>(
        '/api/admin/get-free/rewards/activation-codes',
        {
          method: 'POST',
          body: {
            code: newActCode.trim(),
            single_use: newActSingleUse ? 1 : 0,
            is_active: 1,
            expires_at: newActExpiresAt.trim() || null,
            note: newActNote.trim(),
          },
        }
      );
      setActivationCodes((prev) => [res.code, ...prev]);
      setNewActCode('');
      setNewActExpiresAt('');
      setNewActNote('');
      notify(
        'ok',
        isAr
          ? `تم إنشاء رمز التفعيل "${res.code.code}".`
          : `FREE STORE activation code "${res.code.code}" created.`
      );
    } catch (err) {
      notify(
        'err',
        err instanceof Error
          ? err.message
          : tr('Failed to create activation code.', 'فشل إنشاء رمز التفعيل.')
      );
    } finally {
      setAddingActCode(false);
    }
  }

  async function handleToggleActivationCode(item: FreeStoreActivationCode) {
    setBusyActId(item.id);
    setBanner(null);
    try {
      const res = await apiRequest<{ ok: boolean; code: FreeStoreActivationCode }>(
        `/api/admin/get-free/rewards/activation-codes/${item.id}/toggle`,
        { method: 'PATCH' }
      );
      setActivationCodes((prev) =>
        prev.map((row) => (row.id === res.code.id ? res.code : row))
      );
      notify(
        'ok',
        isAr
          ? `حالة رمز التفعيل "${res.code.code}" الآن: ${
              res.code.is_active === 1 ? 'مفعّل' : 'معطّل'
            }.`
          : `Activation code "${res.code.code}" is now ${
              res.code.is_active === 1 ? 'Enabled' : 'Disabled'
            }.`
      );
    } catch (err) {
      notify(
        'err',
        err instanceof Error
          ? err.message
          : tr('Failed to update activation code.', 'فشل تحديث رمز التفعيل.')
      );
    } finally {
      setBusyActId(null);
    }
  }

  async function handleDeleteActivationCode(item: FreeStoreActivationCode) {
    setBusyActId(item.id);
    setBanner(null);
    try {
      await apiRequest(`/api/admin/get-free/rewards/activation-codes/${item.id}`, {
        method: 'DELETE',
      });
      setActivationCodes((prev) => prev.filter((row) => row.id !== item.id));
      notify(
        'ok',
        isAr
          ? `تم حذف رمز التفعيل "${item.code}".`
          : `Activation code "${item.code}" deleted.`
      );
    } catch (err) {
      notify(
        'err',
        err instanceof Error
          ? err.message
          : tr('Failed to delete activation code.', 'فشل حذف رمز التفعيل.')
      );
    } finally {
      setBusyActId(null);
    }
  }

  async function handleSaveCloudButtons(e: React.FormEvent) {
    e.preventDefault();
    setSavingCloudButtons(true);
    setBanner(null);
    try {
      const res = await apiRequest<{ ok: boolean; buttons: CloudStorageButtonAdmin[] }>(
        '/api/admin/get-free/cloud-buttons',
        {
          method: 'PUT',
          body: {
            buttons: cloudButtons.map((btn) => ({
              slot: btn.slot,
              label: btn.label.trim(),
              url: btn.url.trim(),
              is_enabled: btn.is_enabled === 1 ? 1 : 0,
            })),
          },
        }
      );
      if (Array.isArray(res.buttons)) {
        setCloudButtons(res.buttons);
      }
      notify(
        'ok',
        tr(
          'Cloud Storage Settings (5 buttons) saved successfully.',
          'تم حفظ إعدادات التخزين السحابي (5 أزرار) بنجاح.'
        )
      );
    } catch (err) {
      notify(
        'err',
        err instanceof Error
          ? err.message
          : tr('Failed to save Cloud Storage settings.', 'فشل حفظ إعدادات التخزين السحابي.')
      );
    } finally {
      setSavingCloudButtons(false);
    }
  }

  async function handleAddVideoCode(e: React.FormEvent) {
    e.preventDefault();
    setAddingCode(true);
    setBanner(null);
    try {
      const res = await apiRequest<{ ok: boolean; videoCode: GetFreeVideoCode }>(
        '/api/admin/get-free/video-codes',
        {
          method: 'POST',
          body: {
            code: newCode.trim(),
            video_url: newVideoUrl.trim(),
            is_active: 1,
          },
        }
      );
      setVideoCodes((prev) => [res.videoCode, ...prev]);
      setNewCode('');
      setNewVideoUrl('');
      notify(
        'ok',
        isAr
          ? `تمت إضافة رمز الفيديو "${res.videoCode.code}".`
          : `Video code "${res.videoCode.code}" added.`
      );
    } catch (err) {
      notify(
        'err',
        err instanceof Error ? err.message : tr('Failed to add video code.', 'فشل إضافة رمز الفيديو.')
      );
    } finally {
      setAddingCode(false);
    }
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editModal) return;
    setSavingEdit(true);
    setBanner(null);
    try {
      const res = await apiRequest<{ ok: boolean; videoCode: GetFreeVideoCode }>(
        `/api/admin/get-free/video-codes/${editModal.id}`,
        {
          method: 'PUT',
          body: {
            code: editModal.code.trim(),
            video_url: editModal.video_url.trim(),
            is_active: editModal.is_active ? 1 : 0,
          },
        }
      );
      setVideoCodes((prev) =>
        prev.map((item) => (item.id === res.videoCode.id ? res.videoCode : item))
      );
      setEditModal(null);
      notify(
        'ok',
        isAr
          ? `تم تحديث رمز الفيديو "${res.videoCode.code}".`
          : `Video code "${res.videoCode.code}" updated.`
      );
    } catch (err) {
      notify(
        'err',
        err instanceof Error
          ? err.message
          : tr('Failed to update video code.', 'فشل تحديث رمز الفيديو.')
      );
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleToggleCode(item: GetFreeVideoCode) {
    setBusyId(item.id);
    setBanner(null);
    try {
      const res = await apiRequest<{ ok: boolean; videoCode: GetFreeVideoCode }>(
        `/api/admin/get-free/video-codes/${item.id}/toggle`,
        { method: 'PATCH' }
      );
      setVideoCodes((prev) =>
        prev.map((row) => (row.id === res.videoCode.id ? res.videoCode : row))
      );
      notify(
        'ok',
        isAr
          ? `حالة رمز الفيديو "${res.videoCode.code}" الآن: ${
              res.videoCode.is_active === 1 ? 'نشط' : 'غير نشط'
            }.`
          : `Video code "${res.videoCode.code}" is now ${
              res.videoCode.is_active === 1 ? 'Active' : 'Inactive'
            }.`
      );
    } catch (err) {
      notify(
        'err',
        err instanceof Error ? err.message : tr('Failed to toggle status.', 'فشل تغيير الحالة.')
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setBusyId(deleteTarget.id);
    setBanner(null);
    try {
      await apiRequest(`/api/admin/get-free/video-codes/${deleteTarget.id}`, {
        method: 'DELETE',
      });
      setVideoCodes((prev) => prev.filter((row) => row.id !== deleteTarget.id));
      notify(
        'ok',
        isAr
          ? `تم حذف رمز الفيديو "${deleteTarget.code}".`
          : `Video code "${deleteTarget.code}" deleted.`
      );
      setDeleteTarget(null);
    } catch (err) {
      notify(
        'err',
        err instanceof Error
          ? err.message
          : tr('Failed to delete video code.', 'فشل حذف رمز الفيديو.')
      );
    } finally {
      setBusyId(null);
    }
  }

  const filteredCodes = videoCodes.filter((item) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      item.code.toLowerCase().includes(q) || item.video_url.toLowerCase().includes(q)
    );
  });

  if (loading) {
    return (
      <div className="bg-white border border-[#E8DFC8] rounded-xl p-8 text-center text-sm text-[#9A7B2C]">
        {tr('Loading FREE STORE management...', 'جارٍ تحميل إدارة المتجر المجاني...')}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <Sparkles className="w-6 h-6 text-[#C69316]" />
            <h1 className="font-display text-2xl font-bold text-[#7A5B11]">
              {tr('FREE STORE SETTINGS & MANAGEMENT', 'إدارة وإعدادات المتجر المجاني')}
            </h1>
          </div>
          <p className="mt-1 text-xs text-[#9A7B2C]">
            {tr(
              'Manage FREE STORE counters, entry password, Sample Access protection, screen protection, Cloud Storage buttons, Video codes, and Points & Rewards.',
              'إدارة إحصائيات المتجر المجاني، كلمة مرور الدخول، حماية دخول العينات، حماية الشاشة، أزرار التخزين السحابي، أكواد الفيديو، والنقاط والمكافآت.'
            )}
          </p>
        </div>
        <button
          type="button"
          disabled={refreshingCounters}
          onClick={() => void handleRefreshCounters()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#DFD2B2] bg-[#FCFBF7] hover:bg-[#F5EEDB] text-[#7A5B11] text-xs font-semibold cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshingCounters ? 'animate-spin' : ''}`} />
          <span>{tr('Refresh Counters', 'تحديث العدادات')}</span>
        </button>
      </div>

      {/* Organized FREE STORE Counters (4 Sections: Users, Points/Referrals, Products/Purchases, Security) */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5">
        {/* A. USERS */}
        <div className="bg-white border border-[#E8DFC8] rounded-xl p-4 space-y-2.5">
          <div className="flex items-center gap-2 border-b border-[#EFE7D4] pb-2">
            <Users className="w-4 h-4 text-[#C69316]" />
            <h2 className="text-xs font-bold uppercase tracking-wide text-[#7A5B11]">
              {tr('Users', 'المستخدمون')}
            </h2>
          </div>
          <dl className="grid grid-cols-2 gap-2 text-xs">
            <div className="bg-[#FCFBF7] border border-[#EFE7D4] rounded-lg p-2">
              <dt className="text-[11px] text-[#9A7B2C]">{tr('Total Users', 'إجمالي المستخدمين')}</dt>
              <dd className="font-mono-tabular text-base font-bold text-[#5F4509]">
                {counters.users.totalUsers}
              </dd>
            </div>
            <div className="bg-[#FCFBF7] border border-[#EFE7D4] rounded-lg p-2">
              <dt className="text-[11px] text-[#9A7B2C]">{tr('Active Users', 'المستخدمون النشطون')}</dt>
              <dd className="font-mono-tabular text-base font-bold text-emerald-700">
                {counters.users.activeUsers}
              </dd>
            </div>
            <div className="bg-[#FCFBF7] border border-[#EFE7D4] rounded-lg p-2">
              <dt className="text-[11px] text-[#9A7B2C]">{tr('New Registrations (24h)', 'التسجيلات الجديدة')}</dt>
              <dd className="font-mono-tabular text-base font-bold text-[#1D4ED8]">
                {counters.users.newRegistrations24h}
              </dd>
            </div>
            <div className="bg-[#FCFBF7] border border-[#EFE7D4] rounded-lg p-2">
              <dt className="text-[11px] text-[#9A7B2C]">{tr('New (7d)', 'تسجيلات 7 أيام')}</dt>
              <dd className="font-mono-tabular text-base font-bold text-[#7A5B11]">
                {counters.users.newRegistrations7d}
              </dd>
            </div>
          </dl>
        </div>

        {/* B. POINTS AND REFERRALS */}
        <div className="bg-white border border-[#E8DFC8] rounded-xl p-4 space-y-2.5">
          <div className="flex items-center gap-2 border-b border-[#EFE7D4] pb-2">
            <Award className="w-4 h-4 text-[#C69316]" />
            <h2 className="text-xs font-bold uppercase tracking-wide text-[#7A5B11]">
              {tr('Points & Referrals', 'النقاط والإحالات')}
            </h2>
          </div>
          <dl className="grid grid-cols-2 gap-2 text-xs">
            <div className="bg-[#FCFBF7] border border-[#EFE7D4] rounded-lg p-2">
              <dt className="text-[11px] text-[#9A7B2C]">{tr('Total Points', 'إجمالي النقاط')}</dt>
              <dd className="font-mono-tabular text-base font-bold text-[#1D4ED8]">
                {counters.pointsAndReferrals.totalPoints}
              </dd>
            </div>
            <div className="bg-[#FCFBF7] border border-[#EFE7D4] rounded-lg p-2">
              <dt className="text-[11px] text-[#9A7B2C]">{tr('Referral Rewards', 'مكافآت الإحالات')}</dt>
              <dd className="font-mono-tabular text-base font-bold text-emerald-700">
                {counters.pointsAndReferrals.approvedRewards}
              </dd>
            </div>
            <div className="bg-[#FCFBF7] border border-[#EFE7D4] rounded-lg p-2">
              <dt className="text-[11px] text-[#9A7B2C]">{tr('Pending Rewards', 'المكافآت المعلقة')}</dt>
              <dd className="font-mono-tabular text-base font-bold text-amber-700">
                {counters.pointsAndReferrals.pendingRewards}
              </dd>
            </div>
            <div className="bg-[#FCFBF7] border border-[#EFE7D4] rounded-lg p-2">
              <dt className="text-[11px] text-[#9A7B2C]">{tr('Manual Points Added', 'النقاط المضافة يدوياً')}</dt>
              <dd className="font-mono-tabular text-base font-bold text-[#5F4509]">
                +{counters.pointsAndReferrals.manualPointsAdded}
              </dd>
            </div>
          </dl>
        </div>

        {/* C. PRODUCTS AND PURCHASES */}
        <div className="bg-white border border-[#E8DFC8] rounded-xl p-4 space-y-2.5">
          <div className="flex items-center gap-2 border-b border-[#EFE7D4] pb-2">
            <Package className="w-4 h-4 text-[#C69316]" />
            <h2 className="text-xs font-bold uppercase tracking-wide text-[#7A5B11]">
              {tr('Products & Purchases', 'المنتجات والمشتريات')}
            </h2>
          </div>
          <dl className="grid grid-cols-2 gap-2 text-xs">
            <div className="bg-[#FCFBF7] border border-[#EFE7D4] rounded-lg p-2">
              <dt className="text-[11px] text-[#9A7B2C]">{tr('Total Products', 'إجمالي المنتجات')}</dt>
              <dd className="font-mono-tabular text-base font-bold text-[#5F4509]">
                {counters.productsAndDownloads.totalProducts}
              </dd>
            </div>
            <div className="bg-[#FCFBF7] border border-[#EFE7D4] rounded-lg p-2">
              <dt className="text-[11px] text-[#9A7B2C]">{tr('Points Purchases', 'مشتريات النقاط')}</dt>
              <dd className="font-mono-tabular text-base font-bold text-[#1D4ED8]">
                {counters.productsAndDownloads.pointsPurchasesCount}
              </dd>
            </div>
            <div className="bg-[#FCFBF7] border border-[#EFE7D4] rounded-lg p-2">
              <dt className="text-[11px] text-[#9A7B2C]">{tr('Download Requests', 'طلبات التحميل')}</dt>
              <dd className="font-mono-tabular text-base font-bold text-[#7A5B11]">
                {counters.productsAndDownloads.downloadRequests}
              </dd>
            </div>
            <div className="bg-[#FCFBF7] border border-[#EFE7D4] rounded-lg p-2">
              <dt className="text-[11px] text-[#9A7B2C]">{tr('Successful Orders / Downloads', 'عمليات الشراء / التحميل الناجحة')}</dt>
              <dd className="font-mono-tabular text-base font-bold text-emerald-700">
                {counters.productsAndDownloads.successfulDownloads}
              </dd>
            </div>
          </dl>
        </div>

        {/* D. SECURITY */}
        <div className="bg-white border border-[#E8DFC8] rounded-xl p-4 space-y-2.5">
          <div className="flex items-center gap-2 border-b border-[#EFE7D4] pb-2">
            <Shield className="w-4 h-4 text-[#C69316]" />
            <h2 className="text-xs font-bold uppercase tracking-wide text-[#7A5B11]">
              {tr('Security', 'الأمان')}
            </h2>
          </div>
          <dl className="grid grid-cols-2 gap-2 text-xs">
            <div className="bg-[#FCFBF7] border border-[#EFE7D4] rounded-lg p-2">
              <dt className="text-[11px] text-[#9A7B2C]">{tr('Suspicious Signups', 'محاولات التسجيل المشبوهة')}</dt>
              <dd className="font-mono-tabular text-base font-bold text-red-700">
                {counters.security.suspiciousRegistrations}
              </dd>
            </div>
            <div className="bg-[#FCFBF7] border border-[#EFE7D4] rounded-lg p-2">
              <dt className="text-[11px] text-[#9A7B2C]">{tr('Same-Device Accounts', 'الحسابات المرتبطة بالجهاز نفسه')}</dt>
              <dd className="font-mono-tabular text-base font-bold text-amber-700">
                {counters.security.duplicateDeviceWarnings}
              </dd>
            </div>
            <div className="bg-[#FCFBF7] border border-[#EFE7D4] rounded-lg p-2">
              <dt className="text-[11px] text-[#9A7B2C]">{tr('Pending Referral Reviews', 'مراجعات الإحالات المعلقة')}</dt>
              <dd className="font-mono-tabular text-base font-bold text-[#1D4ED8]">
                {counters.security.pendingFraudReviews}
              </dd>
            </div>
            <div className="bg-[#FCFBF7] border border-[#EFE7D4] rounded-lg p-2">
              <dt className="text-[11px] text-[#9A7B2C]">{tr('Active Sample Sessions', 'جلسات العينات النشطة')}</dt>
              <dd className="font-mono-tabular text-base font-bold text-emerald-700">
                {counters.security.activeSampleSessions}
              </dd>
            </div>
          </dl>
        </div>
      </div>

      {banner && (
        <div
          className={`p-3.5 rounded-xl border text-xs sm:text-sm font-medium flex items-center justify-between gap-3 ${
            banner.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-800'
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="p-1 opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* FREE STORE MANAGEMENT Sub-Navigation */}
      <div className="flex flex-wrap gap-2 border-b border-[#E8DFC8] pb-3">
        {(
          [
            {
              id: 'access_codes',
              label: tr('FREE STORE SETTINGS & Video Codes', 'إعدادات المتجر وأكواد الفيديو'),
            },
            {
              id: 'points_management',
              label: tr('FREE STORE POINTS MANAGEMENT', 'إدارة نقاط المتجر المجاني'),
            },
            {
              id: 'fs_activation_codes',
              label: tr('FREE STORE ACTIVATION CODES', 'أكواد التفعيل'),
            },
            {
              id: 'cloud_storage',
              label: tr('CLOUD STORAGE SETTINGS', 'إعدادات التخزين السحابي'),
            },
            {
              id: 'store',
              label: tr('Points Store Management', 'إدارة متجر النقاط'),
            },
            {
              id: 'ads',
              label: tr('Advertisement Management', 'إدارة إعلانات الفيديو'),
            },
            {
              id: 'users',
              label: tr('FREE STORE USERS', 'مستخدمو المتجر المجاني'),
            },
            {
              id: 'referrals',
              label: tr('Referral Management', 'إدارة الإحالات'),
            },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSubTab(tab.id)}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
              subTab === tab.id
                ? 'bg-[#1D4ED8] text-white border-[#1D4ED8]'
                : 'bg-white text-[#7A5B11] border-[#DFD2B2] hover:bg-[#FCFBF7]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {subTab === 'cloud_storage' && (
        <section className="bg-white border border-[#E8DFC8] rounded-xl p-6 space-y-5 max-w-3xl">
          <div className="flex items-start gap-3 border-b border-[#EFE7D4] pb-3">
            <Cloud className="w-5 h-5 text-[#C69316] shrink-0 mt-0.5" />
            <div>
              <h2 className="text-base font-bold text-[#7A5B11]">
                {tr(
                  'CLOUD STORAGE SETTINGS (5 Configurable Buttons)',
                  'إعدادات التخزين السحابي (5 أزرار قابلة للتخصيص)'
                )}
              </h2>
              <p className="text-xs text-[#9A7B2C] mt-0.5">
                {tr(
                  'Configure up to 5 buttons displayed on the separate FREE STORE Cloud Storage page. Only enabled buttons with valid URLs appear to visitors.',
                  'إعداد حتى 5 أزرار تظهر داخل صفحة التخزين السحابي في المتجر المجاني. تظهر الأزرار المفعّلة التي تحتوي على روابط صحيحة فقط.'
                )}
              </p>
            </div>
          </div>

          <form onSubmit={handleSaveCloudButtons} className="space-y-4">
            {cloudButtons.map((btn) => {
              const enabled = btn.is_enabled === 1;
              return (
                <div
                  key={btn.slot}
                  className="p-4 rounded-xl border border-[#EFE7D4] bg-[#FCFBF7] space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-[#7A5B11]">
                      {isAr ? `زر رقم ${btn.slot}` : `Button ${btn.slot}`}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={enabled}
                      onClick={() =>
                        setCloudButtons((prev) =>
                          prev.map((row) =>
                            row.slot === btn.slot
                              ? { ...row, is_enabled: row.is_enabled === 1 ? 0 : 1 }
                              : row
                          )
                        )
                      }
                      className={`inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                        enabled
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                          : 'bg-white text-[#9A7B2C] border-[#DFD2B2]'
                      }`}
                    >
                      <span
                        className={`w-2 h-2 rounded-full ${
                          enabled ? 'bg-emerald-600' : 'bg-[#C7B484]'
                        }`}
                      />
                      <span>{enabled ? tr('Enabled', 'مفعّل') : tr('Disabled', 'معطّل')}</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor={`cloud-btn-label-${btn.slot}`}
                        className="block text-xs font-semibold text-[#7A5B11] mb-1"
                      >
                        {isAr ? `اسم الزر ${btn.slot}` : `Button ${btn.slot} Name`}
                      </label>
                      <input
                        id={`cloud-btn-label-${btn.slot}`}
                        type="text"
                        required
                        maxLength={60}
                        value={btn.label}
                        onChange={(e) =>
                          setCloudButtons((prev) =>
                            prev.map((row) =>
                              row.slot === btn.slot ? { ...row, label: e.target.value } : row
                            )
                          )
                        }
                        placeholder={`Cloud Storage ${btn.slot}`}
                        className="w-full px-3 py-2 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor={`cloud-btn-url-${btn.slot}`}
                        className="block text-xs font-semibold text-[#7A5B11] mb-1"
                      >
                        {tr('Destination URL (http:// or https://)', 'الرابط الوجهة (http:// أو https://)')}
                      </label>
                      <input
                        id={`cloud-btn-url-${btn.slot}`}
                        type="url"
                        required={enabled}
                        value={btn.url}
                        onChange={(e) =>
                          setCloudButtons((prev) =>
                            prev.map((row) =>
                              row.slot === btn.slot ? { ...row, url: e.target.value } : row
                            )
                          )
                        }
                        placeholder="https://mega.nz/folder/..."
                        className="w-full px-3 py-2 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                      />
                    </div>
                  </div>
                </div>
              );
            })}

            <button
              type="submit"
              disabled={savingCloudButtons}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 text-white text-sm font-bold tracking-wide uppercase cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>
                {savingCloudButtons
                  ? tr('SAVING...', 'جارٍ الحفظ...')
                  : tr('SAVE CLOUD STORAGE SETTINGS', 'حفظ إعدادات التخزين السحابي')}
              </span>
            </button>
          </form>
        </section>
      )}

      {subTab === 'fs_activation_codes' && (
        <section className="bg-white border border-[#E8DFC8] rounded-xl p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#EFE7D4] pb-3">
            <div>
              <h2 className="text-base font-bold text-[#7A5B11]">
                {tr('FREE STORE ACCOUNT ACTIVATION CODES', 'أكواد تفعيل حسابات المتجر المجاني')}
              </h2>
              <p className="text-xs text-[#9A7B2C] mt-0.5">
                {tr(
                  'Legacy / optional activation codes archive (no longer required for FREE STORE account registration; strictly separate from VIP codes, entry passwords, and video download codes).',
                  'أرشيف أكواد التفعيل الاختيارية القديمة (لم تعد مطلوبة للتسجيل في المتجر المجاني؛ منفصلة تماماً عن أكواد VIP وكلمات مرور الدخول وأكواد الفيديو).'
                )}
              </p>
            </div>
            <div className="text-xs font-semibold text-[#7A5B11] bg-[#FCFBF7] border border-[#E8DFC8] px-3 py-1.5 rounded-lg self-start sm:self-auto">
              {tr('Total Codes:', 'إجمالي الأكواد:')}{' '}
              <span className="font-mono-tabular font-bold">{activationCodes.length}</span>
            </div>
          </div>

          <form
            onSubmit={handleCreateActivationCode}
            className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end bg-[#FCFBF7] border border-[#EFE7D4] rounded-xl p-4"
          >
            <div className="md:col-span-3">
              <label
                htmlFor="fs-new-activation-code"
                className="block text-xs font-semibold text-[#7A5B11] mb-1.5"
              >
                {tr('Activation Code (Manual Entry)', 'رمز التفعيل (إدخال يدوي)')}
              </label>
              <input
                id="fs-new-activation-code"
                type="text"
                required
                minLength={3}
                maxLength={64}
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={newActCode}
                onChange={(e) => setNewActCode(e.target.value)}
                placeholder="e.g. FREE2026JOIN"
                className="w-full px-3.5 py-2.5 text-sm font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-[#7A5B11] mb-1.5">
                {tr('Usage Mode', 'نظام الاستخدام')}
              </label>
              <select
                value={newActSingleUse ? 'single' : 'multi'}
                onChange={(e) => setNewActSingleUse(e.target.value === 'single')}
                className="w-full px-3 py-2.5 text-xs font-semibold bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
              >
                <option value="single">{tr('Single-Use (1 account)', 'استخدام واحد (حساب 1)')}</option>
                <option value="multi">{tr('Multi-Use (reusable)', 'متعدد الاستخدام')}</option>
              </select>
            </div>

            <div className="md:col-span-2">
              <label
                htmlFor="fs-new-activation-expiry"
                className="block text-xs font-semibold text-[#7A5B11] mb-1.5"
              >
                {tr('Expires At (Optional)', 'تاريخ الانتهاء (اختياري)')}
              </label>
              <input
                id="fs-new-activation-expiry"
                type="date"
                value={newActExpiresAt}
                onChange={(e) => setNewActExpiresAt(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
              />
            </div>

            <div className="md:col-span-3">
              <label
                htmlFor="fs-new-activation-note"
                className="block text-xs font-semibold text-[#7A5B11] mb-1.5"
              >
                {tr('Note (Optional)', 'ملاحظة (اختياري)')}
              </label>
              <input
                id="fs-new-activation-note"
                type="text"
                maxLength={200}
                value={newActNote}
                onChange={(e) => setNewActNote(e.target.value)}
                placeholder={tr('e.g. Telegram channel batch', 'مثال: دفعة قناة تيليجرام')}
                className="w-full px-3 py-2.5 text-xs bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
              />
            </div>

            <div className="md:col-span-2">
              <button
                type="submit"
                disabled={addingActCode}
                className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 text-white text-xs font-bold tracking-wide uppercase cursor-pointer"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>{addingActCode ? tr('CREATING...', 'جارٍ الإنشاء...') : tr('CREATE', 'إنشاء')}</span>
              </button>
            </div>
          </form>

          <div className="overflow-x-auto border border-[#EFE7D4] rounded-xl">
            <table className="w-full text-start border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="bg-[#FCFBF7] border-b border-[#EFE7D4] text-[#7A5B11]">
                  <th className="py-3 px-4 text-start font-bold">{tr('Activation Code', 'رمز التفعيل')}</th>
                  <th className="py-3 px-4 text-start font-bold">{tr('Type', 'النوع')}</th>
                  <th className="py-3 px-4 text-start font-bold">{tr('Status', 'الحالة')}</th>
                  <th className="py-3 px-4 text-start font-bold">{tr('Used By / Count', 'المستخدم / العدد')}</th>
                  <th className="py-3 px-4 text-start font-bold">{tr('Expires', 'الانتهاء')}</th>
                  <th className="py-3 px-4 text-start font-bold">{tr('Note', 'ملاحظة')}</th>
                  <th className="py-3 px-4 text-end font-bold">{tr('Actions', 'الإجراءات')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFE7D4]">
                {activationCodes.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 px-4 text-center text-[#9A7B2C] text-xs">
                      {tr(
                        'No FREE STORE activation codes created yet. Create your first code above.',
                        'لم يتم إنشاء أي رموز تفعيل للمتجر المجاني بعد.'
                      )}
                    </td>
                  </tr>
                ) : (
                  activationCodes.map((item) => {
                    const isExpired =
                      Boolean(item.expires_at) &&
                      !Number.isNaN(Date.parse(item.expires_at!)) &&
                      Date.parse(item.expires_at!) <= Date.now();
                    const isConsumed = item.single_use === 1 && item.used_count > 0;
                    const rowBusy = busyActId === item.id;
                    const statusBadge =
                      item.is_active !== 1
                        ? { text: tr('Disabled', 'معطّل'), cls: 'bg-neutral-100 text-neutral-600 border-neutral-200' }
                        : isConsumed
                        ? { text: tr('Used', 'مستخدم'), cls: 'bg-amber-100 text-amber-800 border-amber-200' }
                        : isExpired
                        ? { text: tr('Expired', 'منتهي'), cls: 'bg-red-100 text-red-700 border-red-200' }
                        : { text: tr('Active', 'نشط'), cls: 'bg-emerald-100 text-emerald-800 border-emerald-200' };

                    return (
                      <tr key={item.id} className="hover:bg-[#FCFBF7]/70">
                        <td className="py-3 px-4 font-mono-tabular font-bold text-[#5F4509] whitespace-nowrap">
                          {item.code}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap text-xs">
                          {item.single_use === 1
                            ? tr('Single-Use', 'استخدام واحد')
                            : tr('Multi-Use', 'متعدد الاستخدام')}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-bold border ${statusBadge.cls}`}
                          >
                            {statusBadge.text}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-xs font-mono-tabular text-[#8C6D1F]">
                          {item.used_by_user_code
                            ? `${item.used_by_user_code} (${item.used_by_username || '-'})`
                            : `${item.used_count} ${tr('uses', 'مرات')}`}
                        </td>
                        <td className="py-3 px-4 text-xs text-[#8C6D1F] whitespace-nowrap">
                          {item.expires_at
                            ? new Date(item.expires_at).toLocaleDateString()
                            : tr('Never', 'دائم')}
                        </td>
                        <td className="py-3 px-4 text-xs text-[#8C6D1F] max-w-xs truncate">
                          {item.note || '—'}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap text-end">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={rowBusy}
                              onClick={() => void handleToggleActivationCode(item)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer disabled:opacity-50 ${
                                item.is_active === 1
                                  ? 'border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900'
                                  : 'border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900'
                              }`}
                            >
                              <Power className="w-3.5 h-3.5" />
                              <span>{item.is_active === 1 ? tr('Disable', 'تعطيل') : tr('Enable', 'تفعيل')}</span>
                            </button>
                            <button
                              type="button"
                              disabled={rowBusy}
                              onClick={() => void handleDeleteActivationCode(item)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>{tr('DELETE', 'حذف')}</span>
                            </button>
                          </div>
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

      {subTab === 'points_management' && (
        <AdminFreePointsPanel
          lang={lang}
          onPointsUpdated={() => void handleRefreshCounters()}
        />
      )}

      {subTab !== 'access_codes' &&
        subTab !== 'points_management' &&
        subTab !== 'fs_activation_codes' &&
        subTab !== 'cloud_storage' && (
          <AdminGetFreeRewardsTabs activeTab={subTab} notify={notify} lang={lang} />
        )}

      {subTab === 'access_codes' && (
        <>
          {/* A. FREE STORE SETTINGS */}
          <section className="bg-white border border-[#E8DFC8] rounded-xl p-6 space-y-5 max-w-3xl">
            <div className="border-b border-[#EFE7D4] pb-3">
              <h2 className="text-base font-bold text-[#7A5B11]">
                {tr('FREE STORE SETTINGS', 'إعدادات المتجر المجاني')}
              </h2>
              <p className="text-xs text-[#9A7B2C] mt-0.5">
                {tr(
                  'Configure entry password, Channel visibility, Sample Access password, Screen Protection, support contact link, and external GET ACCESS CODE button.',
                  'ضبط كلمة مرور الدخول، إظهار بطاقة القناة، كلمة مرور دخول العينات، حماية الشاشة، رابط الدعم، وزر الحصول على الرمز.'
                )}
              </p>
            </div>

            <form onSubmit={handleSaveSettings} className="space-y-4">
              <div>
                <label
                  htmlFor="gf-general-access-code"
                  className="block text-xs font-semibold text-[#7A5B11] mb-1.5"
                >
                  {tr('FREE STORE Entry Password (default: 00000)', 'كلمة مرور دخول المتجر المجاني (الافتراضي: 00000)')}
                </label>
                <input
                  id="gf-general-access-code"
                  type="text"
                  required
                  maxLength={64}
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={accessCode}
                  onChange={(e) => setAccessCode(e.target.value)}
                  placeholder="00000"
                  className="w-full px-3.5 py-2.5 text-sm font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                />
              </div>

              {/* Channel Card Toggle & URL */}
              <div className="p-4 rounded-xl border border-[#EFE7D4] bg-[#FCFBF7] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="gf-telegram-url"
                    className="block text-xs font-bold text-[#7A5B11]"
                  >
                    {tr('Channel Card (القناة)', 'بطاقة القناة (تيليجرام)')}
                  </label>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#7A5B11] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={channelEnabled}
                      onChange={(e) => setChannelEnabled(e.target.checked)}
                      className="w-4 h-4 rounded border-[#DFD2B2] text-[#1D4ED8] focus:ring-[#1D4ED8]"
                    />
                    <span>{tr('Enable Channel card in FREE STORE', 'إظهار بطاقة القناة في المتجر المجاني')}</span>
                  </label>
                </div>
                <input
                  id="gf-telegram-url"
                  type="url"
                  value={telegramChannelUrl}
                  onChange={(e) => setTelegramChannelUrl(e.target.value)}
                  placeholder="https://t.me/your_channel"
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                />
              </div>

              <div>
                <label
                  htmlFor="gf-storage-url"
                  className="block text-xs font-semibold text-[#7A5B11] mb-1.5"
                >
                  {tr('Free Storage Fallback URL', 'رابط التخزين السحابي الاحتياطي')}
                </label>
                <input
                  id="gf-storage-url"
                  type="url"
                  value={freeStorageUrl}
                  onChange={(e) => setFreeStorageUrl(e.target.value)}
                  placeholder="https://mega.nz/folder/... or https://drive.google.com/..."
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                />
              </div>

              {/* Separate SAMPLE ACCESS PASSWORD */}
              <div className="p-4 rounded-xl border border-[#D4AF37]/60 bg-[#FCFBF7] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Lock className="w-4 h-4 text-[#C69316]" />
                    <label
                      htmlFor="gf-sample-access-password"
                      className="text-xs font-bold text-[#7A5B11]"
                    >
                      {tr('SAMPLE ACCESS PASSWORD', 'كلمة مرور دخول العينات')}
                    </label>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                        hasSamplePassword
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {hasSamplePassword ? tr('Configured', 'مضبوطة') : tr('Not Set', 'غير مضبوطة')}
                    </span>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#7A5B11] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={sampleAccessEnabled}
                      onChange={(e) => setSampleAccessEnabled(e.target.checked)}
                      className="w-4 h-4 rounded border-[#DFD2B2] text-[#1D4ED8] focus:ring-[#1D4ED8]"
                    />
                    <span>{tr('Require password for SAMPLE ACCESS', 'تفعيل قفل العينات بكلمة مرور')}</span>
                  </label>
                </div>
                <input
                  id="gf-sample-access-password"
                  type="password"
                  autoComplete="new-password"
                  maxLength={64}
                  value={sampleAccessPassword}
                  onChange={(e) => setSampleAccessPassword(e.target.value)}
                  placeholder={
                    hasSamplePassword
                      ? tr(
                          'Leave blank to keep existing Sample Access password',
                          'اتركه فارغاً للإبقاء على كلمة المرور الحالية'
                        )
                      : tr(
                          'Enter a new Sample Access password (hashed securely)',
                          'أدخل كلمة مرور جديدة للعينات (تُحفظ مشفرة)'
                        )
                  }
                  className="w-full px-3.5 py-2.5 text-sm font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                />
                <p className="text-[11px] text-[#9A7B2C]">
                  {tr(
                    'Stored securely as a bcrypt hash and never exposed publicly. Separate from the FREE STORE entry password and VIP sample passwords.',
                    'تُحفظ مشفرة ولا تُعرض للزوار أبداً. منفصلة عن كلمة مرور دخول المتجر المجاني وعن كلمات مرور عينات VIP.'
                  )}
                </p>
              </div>

              {/* SCREEN PROTECTION TOGGLES (FREE STORE ONLY) */}
              <div className="p-4 rounded-xl border border-[#EFE7D4] bg-[#FCFBF7] space-y-3">
                <div className="flex items-center gap-2">
                  <Shield className="w-4 h-4 text-[#C69316]" />
                  <h3 className="text-xs font-bold text-[#7A5B11]">
                    {tr('SCREEN PROTECTION (FREE STORE ONLY)', 'حماية الشاشة (للمتجر المجاني فقط)')}
                  </h3>
                </div>
                <div className="space-y-2 text-xs font-semibold text-[#7A5B11]">
                  <label className="flex items-center gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={screenWatermarkEnabled}
                      onChange={(e) => setScreenWatermarkEnabled(e.target.checked)}
                      className="w-4 h-4 rounded border-[#DFD2B2] text-[#1D4ED8] focus:ring-[#1D4ED8]"
                    />
                    <span>
                      {tr(
                        'Enable moving watermark (FREE STORE User ID / Guest label)',
                        'تفعيل العلامة المائية المتحركة (معرف المستخدم / زائر)'
                      )}
                    </span>
                  </label>
                  <label className="flex items-center gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={screenCaptureDetectionEnabled}
                      onChange={(e) => setScreenCaptureDetectionEnabled(e.target.checked)}
                      className="w-4 h-4 rounded border-[#DFD2B2] text-[#1D4ED8] focus:ring-[#1D4ED8]"
                    />
                    <span>
                      {tr(
                        'Enable capture detection shield (tab switch, blur, PrintScreen / shortcuts)',
                        'تفعيل غطاء الحماية عند كشف الالتقاط أو فقدان التركيز'
                      )}
                    </span>
                  </label>
                  <label className="flex items-center gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={screenProtectedMediaEnabled}
                      onChange={(e) => setScreenProtectedMediaEnabled(e.target.checked)}
                      className="w-4 h-4 rounded border-[#DFD2B2] text-[#1D4ED8] focus:ring-[#1D4ED8]"
                    />
                    <span>
                      {tr(
                        'Enable short-lived signed media URLs & no-store headers',
                        'تفعيل روابط الصور الموقعة قصيرة العمر ومنع التخزين المؤقت'
                      )}
                    </span>
                  </label>
                </div>
              </div>

              <div className="p-4 rounded-xl border border-[#EFE7D4] bg-[#FCFBF7] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="gf-support-contact-url"
                    className="block text-xs font-bold text-[#7A5B11]"
                  >
                    {tr('FREE STORE SUPPORT CONTACT LINK', 'رابط دعم المتجر المجاني')}
                  </label>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#7A5B11] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={requestAccessEnabled}
                      onChange={(e) => setRequestAccessEnabled(e.target.checked)}
                      className="w-4 h-4 rounded border-[#DFD2B2] text-[#1D4ED8] focus:ring-[#1D4ED8]"
                    />
                    <span>{tr('Enable REQUEST ACCESS CODE button', 'تفعيل زر طلب رمز الوصول')}</span>
                  </label>
                </div>
                <input
                  id="gf-support-contact-url"
                  type="url"
                  value={supportContactUrl}
                  onChange={(e) => setSupportContactUrl(e.target.value)}
                  placeholder="https://t.me/your_support or https://wa.me/15551234567"
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                />
                <p className="text-[11px] text-[#9A7B2C]">
                  {tr(
                    'When enabled with a valid link, signed-in FREE STORE users see a contact support button beside their User ID.',
                    'عند تفعيله مع رابط صحيح، يظهر للمستخدمين المسجلين زر طلب الدعم مع معرف المستخدم.'
                  )}
                </p>
              </div>

              <div className="p-4 rounded-xl border border-[#EFE7D4] bg-[#FCFBF7] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="gf-entry-get-code-url"
                    className="block text-xs font-bold text-[#7A5B11]"
                  >
                    {tr('ENTRY MODAL "GET ACCESS CODE" BUTTON', 'زر "الحصول على رمز الدخول" في نافذة الدخول')}
                  </label>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#7A5B11] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={entryGetCodeEnabled}
                      onChange={(e) => setEntryGetCodeEnabled(e.target.checked)}
                      className="w-4 h-4 rounded border-[#DFD2B2] text-[#1D4ED8] focus:ring-[#1D4ED8]"
                    />
                    <span>{tr('Show GET ACCESS CODE link in entry modal', 'إظهار رابط الحصول على الرمز في نافذة الدخول')}</span>
                  </label>
                </div>
                <input
                  id="gf-entry-get-code-url"
                  type="url"
                  value={entryGetCodeUrl}
                  onChange={(e) => setEntryGetCodeUrl(e.target.value)}
                  placeholder="https://t.me/your_channel or external URL"
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                />
                <p className="text-[11px] text-[#9A7B2C]">
                  {tr(
                    'When enabled with a valid URL, the FREE STORE entry modal shows the GET ACCESS CODE link.',
                    'عند التفعيل مع رابط صحيح، يظهر رابط GET ACCESS CODE داخل نافذة دخول المتجر المجاني.'
                  )}
                </p>
              </div>

              <button
                type="submit"
                disabled={savingSettings}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 text-white text-sm font-bold tracking-wide uppercase cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{savingSettings ? tr('SAVING...', 'جارٍ الحفظ...') : tr('SAVE SETTINGS', 'حفظ الإعدادات')}</span>
              </button>
            </form>
          </section>

          {/* B. VIDEO CODES */}
          <section className="bg-white border border-[#E8DFC8] rounded-xl p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#EFE7D4] pb-3">
              <div>
                <h2 className="text-base font-bold text-[#7A5B11]">
                  {tr('VIDEO CODES', 'أكواد تحميل الفيديو')}
                </h2>
                <p className="text-xs text-[#9A7B2C] mt-0.5">
                  {tr(
                    'Add unlimited unique video codes (e.g. 0200, 0300, 0400) mapped to exact video download URLs.',
                    'أضف عدداً غير محدود من أكواد الفيديو المرتبطة مباشرة بروابط التحميل.'
                  )}
                </p>
              </div>
              <div className="text-xs font-semibold text-[#7A5B11] bg-[#FCFBF7] border border-[#E8DFC8] px-3 py-1.5 rounded-lg self-start sm:self-auto">
                {tr('Total Codes:', 'إجمالي الأكواد:')}{' '}
                <span className="font-mono-tabular font-bold">{videoCodes.length}</span>
              </div>
            </div>

            {/* Add Video Code Form */}
            <form
              onSubmit={handleAddVideoCode}
              className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end bg-[#FCFBF7] border border-[#EFE7D4] rounded-xl p-4"
            >
              <div className="md:col-span-3">
                <label
                  htmlFor="gf-new-video-code"
                  className="block text-xs font-semibold text-[#7A5B11] mb-1.5"
                >
                  {tr('Video Code', 'كود الفيديو')}
                </label>
                <input
                  id="gf-new-video-code"
                  type="text"
                  required
                  maxLength={64}
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={newCode}
                  onChange={(e) => setNewCode(e.target.value)}
                  placeholder="e.g. 0200"
                  className="w-full px-3.5 py-2.5 text-sm font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                />
              </div>

              <div className="md:col-span-7">
                <label
                  htmlFor="gf-new-video-url"
                  className="block text-xs font-semibold text-[#7A5B11] mb-1.5"
                >
                  {tr('Video URL', 'رابط الفيديو')}
                </label>
                <input
                  id="gf-new-video-url"
                  type="url"
                  required
                  value={newVideoUrl}
                  onChange={(e) => setNewVideoUrl(e.target.value)}
                  placeholder="https://example.com/video-download-link"
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                />
              </div>

              <div className="md:col-span-2">
                <button
                  type="submit"
                  disabled={addingCode}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 text-white text-sm font-bold tracking-wide uppercase cursor-pointer"
                >
                  <Plus className="w-4 h-4 shrink-0" />
                  <span>{addingCode ? tr('ADDING...', 'جارٍ الإضافة...') : tr('ADD', 'إضافة')}</span>
                </button>
              </div>
            </form>

            {/* Search Filter */}
            {videoCodes.length > 0 && (
              <div className="relative max-w-sm">
                <Search className="w-4 h-4 text-[#A68942] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={tr('Search video code or URL...', 'ابحث عن كود الفيديو أو الرابط...')}
                  className="w-full ps-9 pe-3.5 py-2 text-xs sm:text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                />
              </div>
            )}

            {/* Table */}
            <div className="overflow-x-auto border border-[#EFE7D4] rounded-xl">
              <table className="w-full text-start border-collapse text-xs sm:text-sm">
                <thead>
                  <tr className="bg-[#FCFBF7] border-b border-[#EFE7D4] text-[#7A5B11]">
                    <th className="py-3 px-4 text-start font-bold whitespace-nowrap">
                      {tr('Video Code', 'كود الفيديو')}
                    </th>
                    <th className="py-3 px-4 text-start font-bold">
                      {tr('Video URL', 'رابط الفيديو')}
                    </th>
                    <th className="py-3 px-4 text-start font-bold whitespace-nowrap">
                      {tr('Status', 'الحالة')}
                    </th>
                    <th className="py-3 px-4 text-end font-bold whitespace-nowrap">
                      {tr('Actions', 'الإجراءات')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFE7D4]">
                  {filteredCodes.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-8 px-4 text-center text-[#9A7B2C] text-xs sm:text-sm">
                        {videoCodes.length === 0
                          ? tr('No video codes added yet. Add your first code above.', 'لم يتم إضافة أي أكواد فيديو بعد.')
                          : tr('No matching video codes found.', 'لا توجد نتائج مطابقة.')}
                      </td>
                    </tr>
                  ) : (
                    filteredCodes.map((item) => {
                      const isActive = item.is_active === 1;
                      const rowBusy = busyId === item.id;
                      return (
                        <tr key={item.id} className="hover:bg-[#FCFBF7]/70">
                          <td className="py-3 px-4 font-mono-tabular font-bold text-[#5F4509] whitespace-nowrap">
                            {item.code}
                          </td>
                          <td className="py-3 px-4 max-w-xs sm:max-w-md">
                            <a
                              href={item.video_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 text-[#1D4ED8] hover:underline break-all"
                            >
                              <span className="truncate max-w-[240px] sm:max-w-[360px]">
                                {item.video_url}
                              </span>
                              <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                            </a>
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center px-2.5 py-1 rounded-md text-xs font-bold ${
                                isActive
                                  ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                                  : 'bg-neutral-100 text-neutral-600 border border-neutral-200'
                              }`}
                            >
                              {isActive ? tr('Active', 'نشط') : tr('Inactive', 'غير نشط')}
                            </span>
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap text-end">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={rowBusy}
                                onClick={() =>
                                  setEditModal({
                                    id: item.id,
                                    code: item.code,
                                    video_url: item.video_url,
                                    is_active: isActive,
                                  })
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                                <span>{tr('EDIT', 'تعديل')}</span>
                              </button>
                              <button
                                type="button"
                                disabled={rowBusy}
                                onClick={() => void handleToggleCode(item)}
                                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer disabled:opacity-50 ${
                                  isActive
                                    ? 'border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900'
                                    : 'border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900'
                                }`}
                              >
                                <Power className="w-3.5 h-3.5" />
                                <span>
                                  {isActive ? tr('Deactivate', 'تعطيل') : tr('Activate', 'تفعيل')}
                                </span>
                              </button>
                              <button
                                type="button"
                                disabled={rowBusy}
                                onClick={() => setDeleteTarget(item)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>{tr('DELETE', 'حذف')}</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {/* Edit Video Code Modal */}
      {editModal && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-[#E8DFC8] rounded-xl w-full max-w-md p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-[#7A5B11]">
                {tr('Edit Video Code', 'تعديل كود الفيديو')}
              </h3>
              <button
                type="button"
                onClick={() => setEditModal(null)}
                aria-label={tr('Close', 'إغلاق')}
                className="p-1 text-[#8C6D1F] hover:bg-[#FAF7F0] rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#7A5B11] mb-1.5">
                  {tr('Video Code', 'كود الفيديو')}
                </label>
                <input
                  type="text"
                  required
                  maxLength={64}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={editModal.code}
                  onChange={(e) =>
                    setEditModal((prev) => (prev ? { ...prev, code: e.target.value } : null))
                  }
                  className="w-full px-3.5 py-2.5 text-sm font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#7A5B11] mb-1.5">
                  {tr('Video URL', 'رابط الفيديو')}
                </label>
                <input
                  type="url"
                  required
                  value={editModal.video_url}
                  onChange={(e) =>
                    setEditModal((prev) =>
                      prev ? { ...prev, video_url: e.target.value } : null
                    )
                  }
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                />
              </div>

              <label className="flex items-center gap-2.5 text-xs font-semibold text-[#7A5B11] cursor-pointer">
                <input
                  type="checkbox"
                  checked={editModal.is_active}
                  onChange={(e) =>
                    setEditModal((prev) =>
                      prev ? { ...prev, is_active: e.target.checked } : null
                    )
                  }
                  className="w-4 h-4 rounded border-[#DFD2B2] text-[#1D4ED8] focus:ring-[#1D4ED8]"
                />
                <span>
                  {tr(
                    'Active (visitors can unlock and download this code)',
                    'نشط (يمكن للزوار استخدام هذا الكود للتحميل)'
                  )}
                </span>
              </label>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditModal(null)}
                  className="px-4 py-2 rounded-lg border border-[#DFD2B2] text-[#7A5B11] text-xs font-semibold hover:bg-[#FAF7F0] cursor-pointer"
                >
                  {tr('Cancel', 'إلغاء')}
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="px-4 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
                >
                  {savingEdit ? tr('Saving...', 'جارٍ الحفظ...') : tr('Save Changes', 'حفظ التغييرات')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-[#E8DFC8] rounded-xl w-full max-w-sm p-6 shadow-xl space-y-4">
            <h3 className="text-base font-bold text-[#7A5B11]">
              {tr('Delete Video Code?', 'حذف كود الفيديو؟')}
            </h3>
            <p className="text-xs text-[#8C6D1F] leading-relaxed">
              {isAr ? (
                <>
                  هل أنت متأكد من حذف كود الفيديو{' '}
                  <span className="font-mono-tabular font-bold text-[#5F4509]">
                    {deleteTarget.code}
                  </span>{' '}
                  نهائياً؟
                </>
              ) : (
                <>
                  Are you sure you want to permanently delete video code{' '}
                  <span className="font-mono-tabular font-bold text-[#5F4509]">
                    {deleteTarget.code}
                  </span>
                  ? Visitors will no longer be able to use this code.
                </>
              )}
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 rounded-lg border border-[#DFD2B2] text-[#7A5B11] text-xs font-semibold hover:bg-[#FAF7F0] cursor-pointer"
              >
                {tr('Cancel', 'إلغاء')}
              </button>
              <button
                type="button"
                disabled={busyId === deleteTarget.id}
                onClick={() => void handleConfirmDelete()}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
              >
                {busyId === deleteTarget.id ? tr('Deleting...', 'جارٍ الحذف...') : tr('DELETE', 'حذف')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
