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
import type {
  DeliveryMode,
  Language,
  PreferredDelivery,
  VideoAdminMeta,
} from '../types';
import {
  AdminGetFreeRewardsTabs,
  type RewardsAdminSubTab,
} from './AdminGetFreeRewardsTabs';
import { AdminFreePointsPanel } from './AdminFreePointsPanel';
import { VideoDeliveryField } from './VideoDeliveryField';

interface GetFreeSettings {
  id: number;
  access_code: string;
  access_display_code?: string;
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
  free_videos_archive_password?: string;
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

interface GetFreeVideoCode {
  id: number;
  code: string;
  video_url: string;
  video_id?: number | null;
  delivery_mode?: DeliveryMode;
  preferred_delivery?: PreferredDelivery;
  playback_enabled?: number;
  download_enabled?: number;
  has_video?: number;
  video?: VideoAdminMeta | null;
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
  const [accessDisplayCode, setAccessDisplayCode] = useState('');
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
  const [freeVideosArchivePassword, setFreeVideosArchivePassword] = useState('');
  const [savingArchivePassword, setSavingArchivePassword] = useState(false);

  // Section A2: 5 Cloud Storage Buttons
  const [cloudButtons, setCloudButtons] =
    useState<CloudStorageButtonAdmin[]>(DEFAULT_CLOUD_BUTTONS);

  // Section B: Video Codes
  const [videoCodes, setVideoCodes] = useState<GetFreeVideoCode[]>([]);
  const [newCode, setNewCode] = useState('');
  const [newVideoUrl, setNewVideoUrl] = useState('');
  const [newDeliveryMode, setNewDeliveryMode] = useState<DeliveryMode>('link');
  const [newPreferredDelivery, setNewPreferredDelivery] =
    useState<PreferredDelivery>('video');
  const [newVideo, setNewVideo] = useState<VideoAdminMeta | null>(null);
  const [newPlaybackEnabled, setNewPlaybackEnabled] = useState(true);
  const [newDownloadEnabled, setNewDownloadEnabled] = useState(true);
  const [newVideoUploading, setNewVideoUploading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Edit & Delete Modals
  const [editModal, setEditModal] = useState<{
    id: number;
    code: string;
    video_url: string;
    delivery_mode: DeliveryMode;
    preferred_delivery: PreferredDelivery;
    video: VideoAdminMeta | null;
    playback_enabled: boolean;
    download_enabled: boolean;
    is_active: boolean;
  } | null>(null);
  const [editVideoUploading, setEditVideoUploading] = useState(false);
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
      setAccessDisplayCode(s.access_display_code || '');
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
      setFreeVideosArchivePassword(
        typeof s.free_videos_archive_password === 'string' ? s.free_videos_archive_password : ''
      );
      if (nextCounters) {
        setCounters(nextCounters);
      }
    },
    []
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [settingsRes, codesRes, cloudRes] = await Promise.all([
        apiRequest<{ settings: GetFreeSettings; counters?: FreeStoreDashboardCounters }>(
          '/api/admin/get-free/settings'
        ),
        apiRequest<{ codes: GetFreeVideoCode[] }>('/api/admin/get-free/video-codes'),
        apiRequest<{ buttons: CloudStorageButtonAdmin[] }>('/api/admin/get-free/cloud-buttons'),
      ]);
      applySettingsPayload(settingsRes.settings, settingsRes.counters);
      setVideoCodes(codesRes.codes || []);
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
        access_display_code: accessDisplayCode.trim(),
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
        free_videos_archive_password: freeVideosArchivePassword.trim(),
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

  async function handleSaveArchivePassword(nextValue: string) {
    setSavingArchivePassword(true);
    setBanner(null);
    try {
      const cleaned = nextValue.trim();
      const res = await apiRequest<{
        ok: boolean;
        free_videos_archive_password: string;
        settings: GetFreeSettings;
      }>('/api/admin/get-free/archive-password', {
        method: 'PUT',
        body: { free_videos_archive_password: cleaned },
      });
      setFreeVideosArchivePassword(res.free_videos_archive_password || '');
      notify(
        'ok',
        cleaned
          ? tr('FREE VIDEOS archive password saved successfully.', 'تم حفظ كلمة سر فك الضغط بنجاح.')
          : tr(
              'FREE VIDEOS archive password deleted. It is now hidden from the homepage.',
              'تم حذف كلمة سر فك الضغط ولن تظهر في الصفحة الرئيسية.'
            )
      );
    } catch (err) {
      notify(
        'err',
        err instanceof Error
          ? err.message
          : tr('Failed to save archive password.', 'فشل حفظ كلمة سر الأرشيف.')
      );
    } finally {
      setSavingArchivePassword(false);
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
    if (newVideoUploading) return;
    if ((newDeliveryMode === 'link' || newDeliveryMode === 'both') && !newVideoUrl.trim()) {
      notify(
        'err',
        tr(
          'External download link is required for the selected delivery option.',
          'رابط التحميل الخارجي مطلوب لطريقة التسليم المختارة.'
        )
      );
      return;
    }
    if ((newDeliveryMode === 'video' || newDeliveryMode === 'both') && !newVideo) {
      notify(
        'err',
        tr('Please upload an MP4 video before adding.', 'يرجى رفع ملف فيديو MP4 قبل الإضافة.')
      );
      return;
    }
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
            delivery_mode: newDeliveryMode,
            preferred_delivery: newPreferredDelivery,
            video_id: newDeliveryMode === 'link' ? null : (newVideo?.id ?? null),
            playback_enabled: newPlaybackEnabled ? 1 : 0,
            download_enabled: newDownloadEnabled ? 1 : 0,
            is_active: 1,
          },
        }
      );
      setVideoCodes((prev) => [res.videoCode, ...prev]);
      setNewCode('');
      setNewVideoUrl('');
      setNewDeliveryMode('link');
      setNewPreferredDelivery('video');
      setNewVideo(null);
      setNewPlaybackEnabled(true);
      setNewDownloadEnabled(true);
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
    if (!editModal || editVideoUploading) return;
    if (
      (editModal.delivery_mode === 'link' || editModal.delivery_mode === 'both') &&
      !editModal.video_url.trim()
    ) {
      notify(
        'err',
        tr(
          'External download link is required for the selected delivery option.',
          'رابط التحميل الخارجي مطلوب لطريقة التسليم المختارة.'
        )
      );
      return;
    }
    if (
      (editModal.delivery_mode === 'video' || editModal.delivery_mode === 'both') &&
      !editModal.video
    ) {
      notify(
        'err',
        tr('Please upload an MP4 video before saving.', 'يرجى رفع ملف فيديو MP4 قبل الحفظ.')
      );
      return;
    }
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
            delivery_mode: editModal.delivery_mode,
            preferred_delivery: editModal.preferred_delivery,
            video_id: editModal.delivery_mode === 'link' ? null : (editModal.video?.id ?? null),
            playback_enabled: editModal.playback_enabled ? 1 : 0,
            download_enabled: editModal.download_enabled ? 1 : 0,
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

      {subTab === 'points_management' && (
        <AdminFreePointsPanel
          lang={lang}
          onPointsUpdated={() => void handleRefreshCounters()}
        />
      )}

      {subTab !== 'access_codes' &&
        subTab !== 'points_management' &&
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
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setAccessCode(nextVal);
                    if (accessDisplayCode.trim() !== '') {
                      setAccessDisplayCode(nextVal);
                    }
                  }}
                  placeholder="00000"
                  className="w-full px-3.5 py-2.5 text-sm font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                />
              </div>

              {/* FREE STORE ACCESS DISPLAY CODE */}
              <div className="p-4 rounded-xl border border-[#D4AF37]/60 bg-[#FCFBF7] space-y-2">
                <label
                  htmlFor="gf-access-display-code"
                  className="block text-xs font-bold text-[#7A5B11]"
                >
                  {tr(
                    'FREE STORE ACCESS DISPLAY CODE',
                    'كود الدخول المعروض للمتجر المجاني (FREE STORE ACCESS DISPLAY CODE)'
                  )}
                </label>
                <input
                  id="gf-access-display-code"
                  type="text"
                  maxLength={64}
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={accessDisplayCode}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setAccessDisplayCode(nextVal);
                    if (nextVal.trim() !== '') {
                      setAccessCode(nextVal);
                    }
                  }}
                  placeholder={tr(
                    'Leave blank to hide displayed code in login modal',
                    'اتركه فارغاً لإخفاء عرض الرمز في نافذة الدخول'
                  )}
                  className="w-full px-3.5 py-2.5 text-sm font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                />
                <p className="text-[11px] text-[#9A7B2C]">
                  {tr(
                    'Shared code displayed with a COPY button below the LOGIN button inside the FREE STORE login modal. Leave empty to hide the display section.',
                    'رمز وصول مشترك يُعرض مع زر نسخ أسفل زر الدخول داخل نافذة دخول المتجر المجاني. اتركه فارغاً لإخفاء قسم العرض.'
                  )}
                </p>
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
                      {tr('POINTS STORE SAMPLES ACCESS CODE', 'رمز دخول العينات في متجر النقاط')}
                    </label>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                        hasSamplePassword
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {hasSamplePassword ? tr('Configured', 'مضبوط') : tr('Not Set', 'غير مضبوط')}
                    </span>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#7A5B11] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={sampleAccessEnabled}
                      onChange={(e) => setSampleAccessEnabled(e.target.checked)}
                      className="w-4 h-4 rounded border-[#DFD2B2] text-[#1D4ED8] focus:ring-[#1D4ED8]"
                    />
                    <span>
                      {tr(
                        'Require access code to unlock samples inside POINTS STORE',
                        'طلب رمز دخول لفتح العينات داخل متجر النقاط'
                      )}
                    </span>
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
                          'Leave blank to keep existing Samples Access Code',
                          'اتركه فارغاً للإبقاء على رمز العينات الحالي'
                        )
                      : tr(
                          'Enter a new Samples Access Code (hashed securely)',
                          'أدخل رمز دخول جديد للعينات (يُحفظ مشفراً)'
                        )
                  }
                  className="w-full px-3.5 py-2.5 text-sm font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                />
                <p className="text-[11px] text-[#9A7B2C]">
                  {tr(
                    'Single global access code unlocking all product sample images inside FREE STORE POINTS SHOP. Stored securely as a bcrypt hash and never exposed publicly.',
                    'رمز دخول واحد شامل لفتح صور عينات المنتجات داخل متجر النقاط في المتجر المجاني. يُحفظ مشفراً ولا يُعرض للزوار أبداً.'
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
                    {tr('FREE STORE LOGIN MODAL "GET ACCESS CODE" LINK', 'رابط "الحصول على رمز الدخول" في نافذة دخول المتجر المجاني')}
                  </label>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#7A5B11] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={entryGetCodeEnabled}
                      onChange={(e) => setEntryGetCodeEnabled(e.target.checked)}
                      className="w-4 h-4 rounded border-[#DFD2B2] text-[#1D4ED8] focus:ring-[#1D4ED8]"
                    />
                    <span>{tr('Show "Get Access Code" link in FREE STORE login modal', 'إظهار رابط الحصول على رمز الدخول في نافذة الدخول')}</span>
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
                    'When enabled with a valid URL, displays "Don\'t have an access code? Click here to get your access code." inside the FREE STORE login modal.',
                    'عند التفعيل مع رابط صحيح، يظهر الرابط "ليس لديك رمز دخول؟ اضغط هنا للحصول على رمز الدخول" داخل نافذة دخول المتجر المجاني.'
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

            {/* FREE VIDEOS ARCHIVE PASSWORD */}
            <div className="p-4 rounded-xl border border-[#D4AF37]/60 bg-[#FCFBF7] space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="gf-archive-password"
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-[#7A5B11]"
                >
                  <Lock className="w-3.5 h-3.5 text-[#C69316]" />
                  <span>
                    {tr(
                      'FREE VIDEOS ARCHIVE PASSWORD',
                      'كلمة سر أرشيف الفيديوهات المجانية (FREE VIDEOS ARCHIVE PASSWORD)'
                    )}
                  </span>
                </label>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                    freeVideosArchivePassword.trim()
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-neutral-100 text-neutral-600'
                  }`}
                >
                  {freeVideosArchivePassword.trim()
                    ? tr('Active on Homepage', 'مفعلة في الصفحة الرئيسية')
                    : tr('Empty / Hidden', 'فارغة / مخفية')}
                </span>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  id="gf-archive-password"
                  type="text"
                  maxLength={128}
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={freeVideosArchivePassword}
                  onChange={(e) => setFreeVideosArchivePassword(e.target.value)}
                  placeholder={tr(
                    'Enter archive password or leave empty to hide',
                    'أدخل كلمة سر فك الضغط أو اتركها فارغة للإخفاء'
                  )}
                  className="flex-1 px-3.5 py-2.5 text-sm font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                />
                <button
                  type="button"
                  disabled={savingArchivePassword}
                  onClick={() => void handleSaveArchivePassword(freeVideosArchivePassword)}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 text-white text-xs font-bold uppercase tracking-wide cursor-pointer shrink-0"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>
                    {savingArchivePassword
                      ? tr('SAVING...', 'جارٍ الحفظ...')
                      : tr('SAVE PASSWORD', 'حفظ كلمة السر')}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={savingArchivePassword}
                  onClick={() => void handleSaveArchivePassword('')}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-xs font-bold uppercase tracking-wide cursor-pointer shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{tr('DELETE', 'حذف')}</span>
                </button>
              </div>
              <p className="text-[11px] text-[#9A7B2C]">
                {tr(
                  'Displayed inside the FREE VIDEOS box on the homepage for extracting compressed archives. Clear or click DELETE to leave it empty and hide it from visitors.',
                  'تُعرض داخل مربع الفيديوهات المجانية في الصفحة الرئيسية لفك ضغط الملفات. اضغط حذف أو اترك الحقل فارغاً لإخفائها عن الزوار.'
                )}
              </p>
            </div>

            {/* Add Video Code Form */}
            <form
              onSubmit={handleAddVideoCode}
              className="space-y-3 bg-[#FCFBF7] border border-[#EFE7D4] rounded-xl p-4"
            >
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                <div className="md:col-span-9">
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
                <div className="md:col-span-3">
                  <button
                    type="submit"
                    disabled={addingCode || newVideoUploading}
                    className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 text-white text-sm font-bold tracking-wide uppercase cursor-pointer"
                  >
                    <Plus className="w-4 h-4 shrink-0" />
                    <span>
                      {newVideoUploading
                        ? tr('UPLOADING...', 'جارٍ الرفع...')
                        : addingCode
                        ? tr('ADDING...', 'جارٍ الإضافة...')
                        : tr('ADD', 'إضافة')}
                    </span>
                  </button>
                </div>
              </div>

              <VideoDeliveryField
                uploadEndpoint="/api/admin/get-free/video-codes/upload-video"
                maxSizeMb={100}
                deliveryMode={newDeliveryMode}
                onDeliveryModeChange={setNewDeliveryMode}
                preferredDelivery={newPreferredDelivery}
                onPreferredDeliveryChange={setNewPreferredDelivery}
                externalUrl={newVideoUrl}
                onExternalUrlChange={setNewVideoUrl}
                externalUrlLabel={tr('Video URL', 'رابط الفيديو')}
                externalUrlPlaceholder="https://example.com/video-download-link"
                externalUrlType="url"
                video={newVideo}
                onVideoChange={setNewVideo}
                playbackEnabled={newPlaybackEnabled}
                onPlaybackEnabledChange={setNewPlaybackEnabled}
                downloadEnabled={newDownloadEnabled}
                onDownloadEnabledChange={setNewDownloadEnabled}
                onUploadBusyChange={setNewVideoUploading}
                lang={lang}
              />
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
                          <td className="py-3 px-4 max-w-xs sm:max-w-md space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                              <span className="px-1.5 py-0.5 rounded bg-amber-50 border border-[#DFD2B2] text-[#7A5B11] font-bold">
                                {(item.delivery_mode || (item.video ? 'video' : 'link')) === 'both'
                                  ? tr('MP4 + Link', 'فيديو + رابط')
                                  : (item.delivery_mode || (item.video ? 'video' : 'link')) === 'video'
                                  ? tr('Direct MP4', 'فيديو MP4 مباشر')
                                  : tr('External Link', 'رابط خارجي')}
                              </span>
                              {item.video && (
                                <span className="font-mono-tabular text-[#5F4509]">
                                  {item.video.original_display_name} (
                                  {(item.video.file_size_bytes / (1024 * 1024)).toFixed(1)} MB)
                                </span>
                              )}
                            </div>
                            {item.video_url && (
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
                            )}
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
                                    video_url: item.video_url || '',
                                    delivery_mode:
                                      item.delivery_mode || (item.video ? 'video' : 'link'),
                                    preferred_delivery: item.preferred_delivery || 'video',
                                    video: item.video || null,
                                    playback_enabled: item.video
                                      ? item.video.playback_enabled === 1
                                      : item.playback_enabled !== 0,
                                    download_enabled: item.video
                                      ? item.video.download_enabled === 1
                                      : item.download_enabled !== 0,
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
          <div className="bg-white border border-[#E8DFC8] rounded-xl w-full max-w-xl max-h-[90vh] overflow-y-auto p-6 shadow-xl space-y-4">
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

              <VideoDeliveryField
                uploadEndpoint="/api/admin/get-free/video-codes/upload-video"
                maxSizeMb={100}
                deliveryMode={editModal.delivery_mode}
                onDeliveryModeChange={(delivery_mode) =>
                  setEditModal((prev) => (prev ? { ...prev, delivery_mode } : null))
                }
                preferredDelivery={editModal.preferred_delivery}
                onPreferredDeliveryChange={(preferred_delivery) =>
                  setEditModal((prev) => (prev ? { ...prev, preferred_delivery } : null))
                }
                externalUrl={editModal.video_url}
                onExternalUrlChange={(video_url) =>
                  setEditModal((prev) => (prev ? { ...prev, video_url } : null))
                }
                externalUrlLabel={tr('Video URL', 'رابط الفيديو')}
                externalUrlPlaceholder="https://example.com/video-download-link"
                externalUrlType="url"
                video={editModal.video}
                onVideoChange={(video) =>
                  setEditModal((prev) => (prev ? { ...prev, video } : null))
                }
                playbackEnabled={editModal.playback_enabled}
                onPlaybackEnabledChange={(playback_enabled) =>
                  setEditModal((prev) => (prev ? { ...prev, playback_enabled } : null))
                }
                downloadEnabled={editModal.download_enabled}
                onDownloadEnabledChange={(download_enabled) =>
                  setEditModal((prev) => (prev ? { ...prev, download_enabled } : null))
                }
                onUploadBusyChange={setEditVideoUploading}
                lang={lang}
              />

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
                  disabled={savingEdit || editVideoUploading}
                  className="px-4 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
                >
                  {editVideoUploading
                    ? tr('Uploading video...', 'جارٍ رفع الفيديو...')
                    : savingEdit
                    ? tr('Saving...', 'جارٍ الحفظ...')
                    : tr('Save Changes', 'حفظ التغييرات')}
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
