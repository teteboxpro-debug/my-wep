import { useCallback, useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Bell,
  Bot,
  Check,
  CheckCircle2,
  Coins,
  Copy,
  Eye,
  EyeOff,
  Film,
  FolderKanban,
  History,
  ImagePlus,
  KeyRound,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  MessageSquare,
  Package,
  Plus,
  RefreshCw,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Trash2,
  Upload,
  UserCog,
  Users,
  X,
} from 'lucide-react';
import { apiRequest } from '../api';
import { TRANSLATIONS } from '../i18n';
import type {
  AccessRequestRow,
  AdminFileRow,
  AdminManagedUser,
  AdminNotification,
  AdminStats,
  AdminUser,
  Category,
  ContactType,
  Language,
  LoginAttemptRow,
  PaymentTransactionRow,
  PublicSettings,
  RecoveryRequestRow,
} from '../types';
import {
  AdminBalanceHistoryPanel,
  AdminTopupPackagesPanel,
  AdminTopupRequestsPanel,
} from './AdminBalancePanels';
import { AdminBotPurchasePanel } from './AdminBotPurchasePanel';
import { AdminDeliveryBotPanel } from './AdminDeliveryBotPanel';
import { AdminFraudProtectionPanel } from './AdminFraudProtectionPanel';
import { AdminFreePointsPanel } from './AdminFreePointsPanel';
import { AdminGetFreePanel } from './AdminGetFreePanel';
import { AdminMessagesPanel } from './AdminMessagesPanel';
import { AdminPackageCodesPanel } from './AdminPackageCodesPanel';
import { LanguageSwitcher } from './LanguageSwitcher';
import { StarPrice } from './StarPrice';

interface AdminDashboardProps {
  admin: AdminUser;
  lang: Language;
  onLangChange: (lang: Language) => void;
  onSettingsUpdated: (settings: PublicSettings) => void;
  onAdminUpdated: (admin: AdminUser) => void;
  onLogout: () => Promise<void>;
  onGoToStore: () => void;
}

type AdminSection =
  | 'overview'
  | 'notifications'
  | 'messages'
  | 'users'
  | 'login-attempts'
  | 'categories'
  | 'files'
  | 'samples'
  | 'topup-packages'
  | 'topup-requests'
  | 'balance-history'
  | 'package-codes'
  | 'delivery-bot'
  | 'bot-purchase-settings'
  | 'bot-purchase-orders'
  | 'get-free'
  | 'free-points-management'
  | 'fraud-protection'
  | 'app-downloads'
  | 'settings'
  | 'admin-account';

type UserSubTab = 'new' | 'paid' | 'active' | 'all' | 'access' | 'recovery' | 'payments';

export function AdminDashboard({
  admin,
  lang,
  onLangChange,
  onSettingsUpdated,
  onAdminUpdated,
  onLogout,
  onGoToStore,
}: AdminDashboardProps) {
  const t = TRANSLATIONS[lang];
  const isAr = lang === 'ar';
  const tr = (en: string, ar: string) => (isAr ? ar : en);

  const [section, setSection] = useState<AdminSection>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Core data states
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [notifications, setNotifications] = useState<AdminNotification[]>([]);
  const [users, setUsers] = useState<AdminManagedUser[]>([]);
  const [loginAttempts, setLoginAttempts] = useState<LoginAttemptRow[]>([]);
  const [accessRequests, setAccessRequests] = useState<AccessRequestRow[]>([]);
  const [recoveryRequests, setRecoveryRequests] = useState<RecoveryRequestRow[]>([]);
  const [payments, setPayments] = useState<PaymentTransactionRow[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [files, setFiles] = useState<AdminFileRow[]>([]);
  const [unreadSupportMessages, setUnreadSupportMessages] = useState(0);
  const [selectedNotifIds, setSelectedNotifIds] = useState<number[]>([]);
  const [notifConfirmAction, setNotifConfirmAction] = useState<
    { kind: 'single'; id: number } | { kind: 'selected' } | { kind: 'read' } | null
  >(null);
  const [notifDeleting, setNotifDeleting] = useState(false);
  const [settingsForm, setSettingsForm] = useState<PublicSettings>({
    telegram_link: '',
    whatsapp_link: '',
    support_link: '',
    vip_support_contact_url: '',
    vip_request_button_enabled: '1',
    vip_bot_redirect_enabled: '1',
    vip_bot_url: '',
    vip_bot_disabled_message: 'VIP code requests are temporarily unavailable.',
    payment_url: '',
    instagram_link: '',
    twitter_link: '',
    youtube_link: '',
    store_contact_info: '',
    android_app_url: '',
    android_app_enabled: '1',
    apple_app_url: '',
    apple_app_enabled: '1',
  });

  // User sub-tab, search & copied code feedback
  const [userSubTab, setUserSubTab] = useState<UserSubTab>('new');
  const [userSearch, setUserSearch] = useState('');
  const [copiedCodeUserId, setCopiedCodeUserId] = useState<number | null>(null);

  // Admin Account Settings & Security state
  const [adminCurrentPwd, setAdminCurrentPwd] = useState('');
  const [adminNewUsername, setAdminNewUsername] = useState(admin.username);
  const [adminNewPwd, setAdminNewPwd] = useState('');
  const [adminConfirmPwd, setAdminConfirmPwd] = useState('');
  const [adminAccountTotp, setAdminAccountTotp] = useState('');
  const [showAdminPwds, setShowAdminPwds] = useState(false);

  const [twoFactorEnabled, setTwoFactorEnabled] = useState(Boolean(admin.totpEnabled));
  const [recoveryCodesRemaining, setRecoveryCodesRemaining] = useState(
    admin.recoveryCodesRemaining ?? 0
  );
  const [twoFactorSetup, setTwoFactorSetup] = useState<{
    secret: string;
    otpauthUri: string;
    setupToken: string;
  } | null>(null);
  const [enable2faPwd, setEnable2faPwd] = useState('');
  const [enable2faCode, setEnable2faCode] = useState('');
  const [generatedRecoveryCodes, setGeneratedRecoveryCodes] = useState<string[] | null>(null);
  const [disable2faPwd, setDisable2faPwd] = useState('');
  const [disable2faCode, setDisable2faCode] = useState('');
  const [copied2faKey, setCopied2faKey] = useState(false);

  const [reauthPwd, setReauthPwd] = useState('');
  const [reauthTotp, setReauthTotp] = useState('');
  const [reauthConfirmedAt, setReauthConfirmedAt] = useState<string | null>(null);

  const [securityLogsLoading, setSecurityLogsLoading] = useState(false);
  const [auditLogs, setAuditLogs] = useState<
    {
      id: number;
      admin_username: string | null;
      action: string;
      target_type: string | null;
      target_id: string | null;
      details: string | null;
      ip_address: string | null;
      created_at: string;
    }[]
  >([]);
  const [securityEvents, setSecurityEvents] = useState<
    {
      id: number;
      severity: string;
      event_type: string;
      actor_type: string | null;
      actor_identifier: string | null;
      ip_address: string | null;
      path: string | null;
      details: string | null;
      created_at: string;
    }[]
  >([]);

  // Modals
  const [detailUser, setDetailUser] = useState<AdminManagedUser | null>(null);
  const [resetPwdUser, setResetPwdUser] = useState<AdminManagedUser | null>(null);
  const [resetPwdValue, setResetPwdValue] = useState('');
  const [showAddUser, setShowAddUser] = useState(false);
  const [newUserForm, setNewUserForm] = useState<{
    username: string;
    contactType: ContactType;
    contactValue: string;
    password: string;
  }>({ username: '', contactType: 'telegram', contactValue: '', password: '' });

  // Category modal state
  const [catModal, setCatModal] = useState<{
    mode: 'add' | 'edit';
    id?: number;
    name: string;
    samplePassword: string;
    sortOrder: number;
  } | null>(null);

  // File modal state (includes up to 3 optional sample image uploads & per-slot removals)
  const [fileModal, setFileModal] = useState<{
    mode: 'add' | 'edit';
    id?: number;
    categoryId: number;
    name: string;
    price: string;
    downloadCode: string;
    downloadLink: string;
    existingSlots: number[];
    pendingSlotFiles: Partial<Record<1 | 2 | 3, File>>;
    pendingSlotPreviews: Partial<Record<1 | 2 | 3, string>>;
    deletedSlots: (1 | 2 | 3)[];
  } | null>(null);

  // Confirm delete modal
  const [confirmDelete, setConfirmDelete] = useState<{
    kind: 'category' | 'file' | 'sample';
    id: number;
    slot?: 1 | 2 | 3;
    label: string;
  } | null>(null);

  // Individual Product Sample Management state (Category -> Product -> Up to 3 Sample Images)
  const [selectedSampleCategoryId, setSelectedSampleCategoryId] = useState<number>(0);
  const [selectedSampleFileId, setSelectedSampleFileId] = useState<number>(0);
  const [slotUploadFiles, setSlotUploadFiles] = useState<Partial<Record<1 | 2 | 3, File>>>({});
  const [slotPreviewUrls, setSlotPreviewUrls] = useState<Partial<Record<1 | 2 | 3, string>>>({});
  const [uploadingSample, setUploadingSample] = useState(false);
  const [sampleCacheBust, setSampleCacheBust] = useState<number>(Date.now());

  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setAdminNewUsername(admin.username);
  }, [admin.username]);

  function notify(type: 'ok' | 'err', text: string) {
    setBanner({ type, text });
    window.setTimeout(() => {
      setBanner((prev) => (prev?.text === text ? null : prev));
    }, 5500);
  }

  const refreshAll = useCallback(async () => {
    try {
      const [st, nt, us, la, ar, rr, pm, ct, fl, sg] = await Promise.all([
        apiRequest<{ stats: AdminStats }>('/api/admin/stats'),
        apiRequest<{ notifications: AdminNotification[] }>('/api/admin/notifications'),
        apiRequest<{ users: AdminManagedUser[] }>('/api/admin/users'),
        apiRequest<{ attempts: LoginAttemptRow[] }>('/api/admin/login-attempts'),
        apiRequest<{ requests: AccessRequestRow[] }>('/api/admin/access-requests'),
        apiRequest<{ requests: RecoveryRequestRow[] }>('/api/admin/recovery-requests'),
        apiRequest<{ transactions: PaymentTransactionRow[] }>('/api/admin/payments'),
        apiRequest<{ categories: Category[] }>('/api/admin/categories'),
        apiRequest<{ files: AdminFileRow[] }>('/api/admin/files'),
        apiRequest<{ settings: PublicSettings }>('/api/admin/settings'),
      ]);
      setStats(st.stats);
      setUnreadSupportMessages(st.stats.unreadSupportMessages || 0);
      setNotifications(nt.notifications);
      setUsers(us.users);
      setLoginAttempts(la.attempts);
      setAccessRequests(ar.requests);
      setRecoveryRequests(rr.requests);
      setPayments(pm.transactions);
      setCategories(ct.categories);
      setFiles(fl.files);
      setSettingsForm({
        telegram_link: sg.settings.telegram_link || '',
        whatsapp_link: sg.settings.whatsapp_link || '',
        support_link: sg.settings.support_link || '',
        vip_support_contact_url: sg.settings.vip_support_contact_url || '',
        vip_request_button_enabled: sg.settings.vip_request_button_enabled === '0' ? '0' : '1',
        vip_bot_redirect_enabled: sg.settings.vip_bot_redirect_enabled === '0' ? '0' : '1',
        vip_bot_url: sg.settings.vip_bot_url || '',
        vip_bot_disabled_message:
          sg.settings.vip_bot_disabled_message || 'VIP code requests are temporarily unavailable.',
        payment_url: sg.settings.payment_url || '',
        instagram_link: sg.settings.instagram_link || '',
        twitter_link: sg.settings.twitter_link || '',
        youtube_link: sg.settings.youtube_link || '',
        store_contact_info: sg.settings.store_contact_info || '',
        android_app_url: sg.settings.android_app_url || '',
        android_app_enabled: sg.settings.android_app_enabled === '1' ? '1' : '0',
        apple_app_url: sg.settings.apple_app_url || '',
        apple_app_enabled: sg.settings.apple_app_enabled === '1' ? '1' : '0',
      });
      if (ct.categories.length > 0 && selectedSampleCategoryId === 0) {
        const firstCatId = ct.categories[0].id;
        setSelectedSampleCategoryId(firstCatId);
        const firstCatFile = fl.files.find((f) => f.category_id === firstCatId);
        if (firstCatFile && selectedSampleFileId === 0) {
          setSelectedSampleFileId(firstCatFile.id);
        }
      }
    } catch (err) {
      notify(
        'err',
        err instanceof Error ? err.message : tr('Failed to load dashboard data.', 'فشل تحميل بيانات لوحة التحكم.')
      );
    }
  }, [selectedSampleCategoryId, selectedSampleFileId]);

  const loadAdminSecurityState = useCallback(async () => {
    setSecurityLogsLoading(true);
    try {
      const [statusRes, logsRes] = await Promise.all([
        apiRequest<{ ok: boolean; totpEnabled: boolean; recoveryCodesRemaining: number }>(
          '/api/admin/2fa/status'
        ),
        apiRequest<{
          ok: boolean;
          auditLogs: {
            id: number;
            admin_username: string | null;
            action: string;
            target_type: string | null;
            target_id: string | null;
            details: string | null;
            ip_address: string | null;
            created_at: string;
          }[];
          securityEvents: {
            id: number;
            severity: string;
            event_type: string;
            actor_type: string | null;
            actor_identifier: string | null;
            ip_address: string | null;
            path: string | null;
            details: string | null;
            created_at: string;
          }[];
        }>('/api/admin/security-logs'),
      ]);
      setTwoFactorEnabled(Boolean(statusRes.totpEnabled));
      setRecoveryCodesRemaining(statusRes.recoveryCodesRemaining || 0);
      setAuditLogs(logsRes.auditLogs || []);
      setSecurityEvents(logsRes.securityEvents || []);
    } catch (err) {
      notify(
        'err',
        err instanceof Error ? err.message : tr('Failed to load security status.', 'فشل تحميل حالة الأمان.')
      );
    } finally {
      setSecurityLogsLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    if (section === 'admin-account') {
      void loadAdminSecurityState();
    }
  }, [section, loadAdminSecurityState]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      apiRequest<{ ok: boolean; unreadCount: number }>('/api/admin/support/unread-count')
        .then((res) => {
          if (typeof res.unreadCount === 'number') {
            setUnreadSupportMessages(res.unreadCount);
          }
        })
        .catch(() => {
          // ignore transient poll failures
        });
    }, 25000);
    return () => window.clearInterval(timer);
  }, []);

  // ---------- Handlers ----------

  async function handleCopyText(text: string, userId: number) {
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
    setCopiedCodeUserId(userId);
    window.setTimeout(() => {
      setCopiedCodeUserId((prev) => (prev === userId ? null : prev));
    }, 2000);
  }

  async function handleMarkRead(id: number) {
    try {
      await apiRequest(`/api/admin/notifications/${id}/read`, { method: 'POST' });
      await refreshAll();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : tr('Action failed.', 'فشل تنفيذ الإجراء.'));
    }
  }

  async function handleMarkAllRead() {
    try {
      await apiRequest('/api/admin/notifications/read-all', { method: 'POST' });
      await refreshAll();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : tr('Action failed.', 'فشل تنفيذ الإجراء.'));
    }
  }

  function toggleNotifSelected(id: number) {
    setSelectedNotifIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  function toggleSelectAllNotifs() {
    if (selectedNotifIds.length === notifications.length && notifications.length > 0) {
      setSelectedNotifIds([]);
    } else {
      setSelectedNotifIds(notifications.map((n) => n.id));
    }
  }

  async function handleConfirmNotifDelete() {
    if (!notifConfirmAction || notifDeleting) return;
    setNotifDeleting(true);
    try {
      if (notifConfirmAction.kind === 'single') {
        await apiRequest(`/api/admin/notifications/${notifConfirmAction.id}`, {
          method: 'DELETE',
        });
        setSelectedNotifIds((prev) => prev.filter((id) => id !== notifConfirmAction.id));
        notify('ok', tr('Notification deleted.', 'تم حذف الإشعار.'));
      } else if (notifConfirmAction.kind === 'selected') {
        await apiRequest('/api/admin/notifications/delete-selected', {
          method: 'POST',
          body: { ids: selectedNotifIds },
        });
        setSelectedNotifIds([]);
        notify('ok', tr('Selected notifications deleted.', 'تم حذف الإشعارات المحددة.'));
      } else {
        await apiRequest('/api/admin/notifications/delete-read', { method: 'POST' });
        setSelectedNotifIds([]);
        notify('ok', tr('Read notifications deleted.', 'تم حذف الإشعارات المقروءة.'));
      }
      setNotifConfirmAction(null);
      await refreshAll();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : tr('Delete failed.', 'فشل الحذف.'));
    } finally {
      setNotifDeleting(false);
    }
  }

  async function handleAddAccessCode(userId: number) {
    setBusy(true);
    try {
      const res = await apiRequest<{ accessCode: string; userCode: string }>(
        `/api/admin/users/${userId}/add-access-code`,
        { method: 'POST' }
      );
      notify(
        'ok',
        isAr
          ? `تم تعيين كود الدخول ${res.accessCode} للمستخدم ${res.userCode} ونقله إلى المستخدمين المدفوعين.`
          : `Access code ${res.accessCode} assigned to User ID ${res.userCode}. Moved to PAID USERS.`
      );
      await refreshAll();
    } catch (err) {
      notify(
        'err',
        err instanceof Error ? err.message : tr('Failed to assign access code.', 'فشل تعيين كود الدخول.')
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleRejectUser(userId: number) {
    setBusy(true);
    try {
      await apiRequest(`/api/admin/users/${userId}/reject`, { method: 'POST' });
      notify('ok', tr('User rejected.', 'تم رفض المستخدم.'));
      await refreshAll();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : tr('Failed to reject user.', 'فشل رفض المستخدم.'));
    } finally {
      setBusy(false);
    }
  }

  async function handleApproveAccessRequest(id: number) {
    setBusy(true);
    try {
      const res = await apiRequest<{ accessCode: string; userCode?: string }>(
        `/api/admin/access-requests/${id}/approve`,
        { method: 'POST' }
      );
      notify(
        'ok',
        isAr
          ? `تمت الموافقة! معرف المستخدم: ${res.userCode || '—'} · كود الدخول: ${res.accessCode}`
          : `Approved! User ID: ${res.userCode || '—'} · Generated Access Code: ${res.accessCode}`
      );
      await refreshAll();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : tr('Approval failed.', 'فشلت الموافقة.'));
    } finally {
      setBusy(false);
    }
  }

  async function handleRejectAccessRequest(id: number) {
    setBusy(true);
    try {
      await apiRequest(`/api/admin/access-requests/${id}/reject`, { method: 'POST' });
      notify('ok', t.savedSuccessfully);
      await refreshAll();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : tr('Rejection failed.', 'فشل الرفض.'));
    } finally {
      setBusy(false);
    }
  }

  async function handleResolveRecovery(id: number) {
    try {
      await apiRequest(`/api/admin/recovery-requests/${id}/resolve`, { method: 'POST' });
      notify('ok', t.savedSuccessfully);
      await refreshAll();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : tr('Failed.', 'فشل الإجراء.'));
    }
  }

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await apiRequest<{ accessCode: string; userCode: string }>('/api/admin/users', {
        method: 'POST',
        body: newUserForm,
      });
      setShowAddUser(false);
      setNewUserForm({ username: '', contactType: 'telegram', contactValue: '', password: '' });
      notify(
        'ok',
        isAr
          ? `تم إنشاء المستخدم. المعرف: ${res.userCode} · كود الدخول: ${res.accessCode}`
          : `User created. User ID: ${res.userCode} · Access Code: ${res.accessCode}`
      );
      await refreshAll();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : tr('Failed to create user.', 'فشل إنشاء المستخدم.'));
    } finally {
      setBusy(false);
    }
  }

  async function handleGenerateCode(userId: number) {
    setBusy(true);
    try {
      const res = await apiRequest<{ accessCode: string }>(
        `/api/admin/users/${userId}/generate-code`,
        { method: 'POST' }
      );
      notify(
        'ok',
        isAr
          ? `كود الدخول الجديد (5 أحرف): ${res.accessCode}`
          : `New 5-Character Access Code: ${res.accessCode}`
      );
      await refreshAll();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : tr('Failed.', 'فشل الإجراء.'));
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleBlock(userId: number, block: boolean) {
    setBusy(true);
    try {
      await apiRequest(`/api/admin/users/${userId}/${block ? 'block' : 'unblock'}`, {
        method: 'POST',
      });
      notify(
        'ok',
        block
          ? tr('User account blocked.', 'تم حظر حساب المستخدم.')
          : tr(
              'User unblocked, failed attempts reset to 0, and previous account status restored.',
              'تم إلغاء حظر المستخدم وتصفير المحاولات الفاشلة واستعادة حالة الحساب السابقة.'
            )
      );
      await refreshAll();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : tr('Failed.', 'فشل الإجراء.'));
    } finally {
      setBusy(false);
    }
  }

  async function handleResetUserPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!resetPwdUser) return;
    setBusy(true);
    try {
      await apiRequest(`/api/admin/users/${resetPwdUser.id}/reset-password`, {
        method: 'POST',
        body: { newPassword: resetPwdValue },
      });
      setResetPwdUser(null);
      setResetPwdValue('');
      notify('ok', t.passwordUpdated);
      await refreshAll();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : tr('Failed.', 'فشل الإجراء.'));
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveAdminAccount(e: React.FormEvent) {
    e.preventDefault();
    if (adminNewPwd && adminNewPwd !== adminConfirmPwd) {
      notify('err', t.passwordMismatch);
      return;
    }
    setBusy(true);
    try {
      const res = await apiRequest<{ ok: boolean; admin: AdminUser }>('/api/admin/account', {
        method: 'PUT',
        body: {
          currentPassword: adminCurrentPwd,
          newUsername: adminNewUsername.trim(),
          newPassword: adminNewPwd || undefined,
          totpCode: adminAccountTotp.trim() || undefined,
        },
      });
      onAdminUpdated(res.admin);
      setAdminCurrentPwd('');
      setAdminNewPwd('');
      setAdminConfirmPwd('');
      setAdminAccountTotp('');
      notify('ok', tr('Administrator credentials updated securely.', 'تم تحديث بيانات دخول المدير بأمان.'));
      await loadAdminSecurityState();
    } catch (err) {
      notify(
        'err',
        err instanceof Error ? err.message : tr('Failed to update credentials.', 'فشل تحديث بيانات الدخول.')
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleStart2faSetup() {
    setBusy(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        secret: string;
        otpauthUri: string;
        setupToken: string;
      }>('/api/admin/2fa/setup', { method: 'POST' });
      setTwoFactorSetup({
        secret: res.secret,
        otpauthUri: res.otpauthUri,
        setupToken: res.setupToken,
      });
      setGeneratedRecoveryCodes(null);
      setEnable2faCode('');
      setEnable2faPwd('');
    } catch (err) {
      notify(
        'err',
        err instanceof Error ? err.message : tr('Failed to initialize 2FA setup.', 'فشل تهيئة التحقق بخطوتين.')
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleEnable2fa(e: React.FormEvent) {
    e.preventDefault();
    if (!twoFactorSetup) return;
    setBusy(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        totpEnabled: boolean;
        recoveryCodes: string[];
      }>('/api/admin/2fa/enable', {
        method: 'POST',
        body: {
          currentPassword: enable2faPwd,
          setupToken: twoFactorSetup.setupToken,
          code: enable2faCode.trim(),
        },
      });
      setTwoFactorEnabled(true);
      setRecoveryCodesRemaining(res.recoveryCodes.length);
      setGeneratedRecoveryCodes(res.recoveryCodes);
      setTwoFactorSetup(null);
      setEnable2faPwd('');
      setEnable2faCode('');
      onAdminUpdated({
        ...admin,
        totpEnabled: true,
        recoveryCodesRemaining: res.recoveryCodes.length,
      });
      notify(
        'ok',
        tr(
          'Two-factor authentication (TOTP) enabled. Save your recovery codes safely!',
          'تم تفعيل التحقق بخطوتين (TOTP). احفظ رموز الاسترداد في مكان آمن!'
        )
      );
      await loadAdminSecurityState();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : tr('Failed to enable 2FA.', 'فشل تفعيل التحقق بخطوتين.'));
    } finally {
      setBusy(false);
    }
  }

  async function handleDisable2fa(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiRequest<{ ok: boolean; totpEnabled: boolean }>('/api/admin/2fa/disable', {
        method: 'POST',
        body: {
          currentPassword: disable2faPwd,
          code: disable2faCode.trim(),
        },
      });
      setTwoFactorEnabled(false);
      setRecoveryCodesRemaining(0);
      setGeneratedRecoveryCodes(null);
      setDisable2faPwd('');
      setDisable2faCode('');
      onAdminUpdated({
        ...admin,
        totpEnabled: false,
        recoveryCodesRemaining: 0,
      });
      notify('ok', tr('Two-factor authentication disabled.', 'تم تعطيل التحقق بخطوتين.'));
      await loadAdminSecurityState();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : tr('Failed to disable 2FA.', 'فشل تعطيل التحقق بخطوتين.'));
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyReauth(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await apiRequest<{ ok: boolean; reauthenticatedAt: string }>(
        '/api/admin/verify-reauth',
        {
          method: 'POST',
          body: {
            currentPassword: reauthPwd,
            totpCode: reauthTotp.trim() || undefined,
          },
        }
      );
      setReauthConfirmedAt(res.reauthenticatedAt);
      setReauthPwd('');
      setReauthTotp('');
      notify(
        'ok',
        tr(
          'Session unlocked for sensitive operations for 15 minutes.',
          'تم فتح الجلسة للعمليات الحساسة لمدة 15 دقيقة.'
        )
      );
    } catch (err) {
      notify(
        'err',
        err instanceof Error ? err.message : tr('Session verification failed.', 'فشل التحقق من الجلسة.')
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveCategory(e: React.FormEvent) {
    e.preventDefault();
    if (!catModal) return;
    setBusy(true);
    try {
      if (catModal.mode === 'add') {
        await apiRequest('/api/admin/categories', {
          method: 'POST',
          body: {
            name: catModal.name,
            samplePassword: catModal.samplePassword,
            sortOrder: catModal.sortOrder,
          },
        });
      } else {
        await apiRequest(`/api/admin/categories/${catModal.id}`, {
          method: 'PUT',
          body: {
            name: catModal.name,
            samplePassword: catModal.samplePassword || undefined,
            sortOrder: catModal.sortOrder,
          },
        });
      }
      setCatModal(null);
      notify('ok', t.savedSuccessfully);
      await refreshAll();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to save category.');
    } finally {
      setBusy(false);
    }
  }

  async function handleReorderCategory(index: number, delta: -1 | 1) {
    const targetIndex = index + delta;
    if (targetIndex < 0 || targetIndex >= categories.length) return;
    const reordered = [...categories];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(targetIndex, 0, moved);

    try {
      await apiRequest('/api/admin/categories/reorder', {
        method: 'POST',
        body: { orderedIds: reordered.map((c) => c.id) },
      });
      await refreshAll();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Reorder failed.');
    }
  }

  function closeFileModal() {
    if (fileModal) {
      Object.values(fileModal.pendingSlotPreviews).forEach((url) => {
        if (url) URL.revokeObjectURL(url);
      });
    }
    setFileModal(null);
  }

  function clearSampleSlotUploads() {
    Object.values(slotPreviewUrls).forEach((url) => {
      if (url) URL.revokeObjectURL(url);
    });
    setSlotUploadFiles({});
    setSlotPreviewUrls({});
  }

  function handleModalSlotFileChange(slot: 1 | 2 | 3, picked: File | null) {
    if (picked && picked.size > 5 * 1024 * 1024) {
      notify('err', 'Each sample image must be 5 MB or smaller.');
      return;
    }
    setFileModal((prev) => {
      if (!prev) return null;
      const oldUrl = prev.pendingSlotPreviews[slot];
      if (oldUrl) URL.revokeObjectURL(oldUrl);
      const nextFiles = { ...prev.pendingSlotFiles };
      const nextPreviews = { ...prev.pendingSlotPreviews };
      if (picked) {
        nextFiles[slot] = picked;
        nextPreviews[slot] = URL.createObjectURL(picked);
      } else {
        delete nextFiles[slot];
        delete nextPreviews[slot];
      }
      return {
        ...prev,
        pendingSlotFiles: nextFiles,
        pendingSlotPreviews: nextPreviews,
        deletedSlots: prev.deletedSlots.filter((s) => s !== slot),
      };
    });
  }

  function handleModalMultiSelect(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    const picked = Array.from(fileList).slice(0, 3);
    for (const f of picked) {
      if (f.size > 5 * 1024 * 1024) {
        notify('err', 'Each sample image must be 5 MB or smaller.');
        return;
      }
    }
    setFileModal((prev) => {
      if (!prev) return null;
      const nextFiles = { ...prev.pendingSlotFiles };
      const nextPreviews = { ...prev.pendingSlotPreviews };
      let nextDeleted = [...prev.deletedSlots];

      // Fill empty slots first, then overwrite in order 1..3
      const activeExisting = new Set(
        prev.existingSlots.filter((s) => !prev.deletedSlots.includes(s as 1 | 2 | 3))
      );
      const allSlots: (1 | 2 | 3)[] = [1, 2, 3];
      const targets = [
        ...allSlots.filter((s) => !activeExisting.has(s) && !nextFiles[s]),
        ...allSlots.filter((s) => activeExisting.has(s) || Boolean(nextFiles[s])),
      ];

      picked.forEach((f, idx) => {
        const slot = targets[idx];
        if (!slot) return;
        if (nextPreviews[slot]) URL.revokeObjectURL(nextPreviews[slot]!);
        nextFiles[slot] = f;
        nextPreviews[slot] = URL.createObjectURL(f);
        nextDeleted = nextDeleted.filter((s) => s !== slot);
      });

      return {
        ...prev,
        pendingSlotFiles: nextFiles,
        pendingSlotPreviews: nextPreviews,
        deletedSlots: nextDeleted,
      };
    });
  }

  async function handleSaveFile(e: React.FormEvent) {
    e.preventDefault();
    if (!fileModal) return;
    setBusy(true);
    try {
      let targetFileId: number;
      if (fileModal.mode === 'add') {
        const created = await apiRequest<{ ok: boolean; id: number }>('/api/admin/files', {
          method: 'POST',
          body: {
            categoryId: fileModal.categoryId,
            name: fileModal.name,
            price: fileModal.price,
            downloadCode: fileModal.downloadCode,
            downloadLink: fileModal.downloadLink,
          },
        });
        targetFileId = created.id;
      } else {
        targetFileId = fileModal.id!;
        await apiRequest(`/api/admin/files/${targetFileId}`, {
          method: 'PUT',
          body: {
            categoryId: fileModal.categoryId,
            name: fileModal.name,
            price: fileModal.price,
            downloadCode: fileModal.downloadCode || undefined,
            downloadLink: fileModal.downloadLink,
          },
        });
      }

      // Apply any explicit per-slot deletions on edit (preserves untouched slots)
      for (const delSlot of fileModal.deletedSlots) {
        if (!fileModal.pendingSlotFiles[delSlot]) {
          await apiRequest(`/api/admin/files/${targetFileId}/sample-image?slot=${delSlot}`, {
            method: 'DELETE',
          });
        }
      }

      // Upload any new/replacement sample images (1 to 3 slots)
      const pendingSlots = ([1, 2, 3] as const).filter((s) => Boolean(fileModal.pendingSlotFiles[s]));
      if (pendingSlots.length > 0) {
        const formData = new FormData();
        for (const s of pendingSlots) {
          formData.append(`slot${s}`, fileModal.pendingSlotFiles[s]!);
        }
        await apiRequest(`/api/admin/files/${targetFileId}/sample-images`, {
          method: 'POST',
          formData,
        });
      }

      setSampleCacheBust(Date.now());
      closeFileModal();
      notify('ok', t.savedSuccessfully);
      await refreshAll();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to save file.');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmDelete() {
    if (!confirmDelete) return;
    setBusy(true);
    try {
      if (confirmDelete.kind === 'category') {
        await apiRequest(`/api/admin/categories/${confirmDelete.id}`, {
          method: 'DELETE',
        });
      } else if (confirmDelete.kind === 'file') {
        await apiRequest(`/api/admin/files/${confirmDelete.id}`, {
          method: 'DELETE',
        });
      } else if (confirmDelete.kind === 'sample') {
        const slotQuery = confirmDelete.slot ? `?slot=${confirmDelete.slot}` : '';
        await apiRequest(`/api/admin/files/${confirmDelete.id}/sample-image${slotQuery}`, {
          method: 'DELETE',
        });
        setSampleCacheBust(Date.now());
      }
      setConfirmDelete(null);
      notify('ok', t.savedSuccessfully);
      await refreshAll();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Delete failed.');
    } finally {
      setBusy(false);
    }
  }

  function handleSampleSectionSlotPick(slot: 1 | 2 | 3, picked: File | null) {
    if (picked && picked.size > 5 * 1024 * 1024) {
      notify('err', 'Each image must be 5 MB or smaller.');
      return;
    }
    setSlotPreviewUrls((prev) => {
      if (prev[slot]) URL.revokeObjectURL(prev[slot]!);
      const next = { ...prev };
      if (picked) {
        next[slot] = URL.createObjectURL(picked);
      } else {
        delete next[slot];
      }
      return next;
    });
    setSlotUploadFiles((prev) => {
      const next = { ...prev };
      if (picked) {
        next[slot] = picked;
      } else {
        delete next[slot];
      }
      return next;
    });
  }

  function handleSampleSectionMultiPick(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    const picked = Array.from(fileList).slice(0, 3);
    for (const f of picked) {
      if (f.size > 5 * 1024 * 1024) {
        notify('err', 'Each image must be 5 MB or smaller.');
        return;
      }
    }
    const existingSlots = new Set(selectedSampleFile?.sample_slots || []);
    const allSlots: (1 | 2 | 3)[] = [1, 2, 3];
    const targets = [
      ...allSlots.filter((s) => !existingSlots.has(s)),
      ...allSlots.filter((s) => existingSlots.has(s)),
    ];
    picked.forEach((f, idx) => {
      const targetSlot = targets[idx];
      if (targetSlot) {
        handleSampleSectionSlotPick(targetSlot, f);
      }
    });
  }

  async function handleUploadSample(e: React.FormEvent) {
    e.preventDefault();
    const chosenSlots = ([1, 2, 3] as const).filter((s) => Boolean(slotUploadFiles[s]));
    if (!selectedSampleFileId || chosenSlots.length === 0) return;

    setUploadingSample(true);
    try {
      const formData = new FormData();
      for (const s of chosenSlots) {
        formData.append(`slot${s}`, slotUploadFiles[s]!);
      }
      await apiRequest(`/api/admin/files/${selectedSampleFileId}/sample-images`, {
        method: 'POST',
        formData,
      });
      clearSampleSlotUploads();
      setSampleCacheBust(Date.now());
      notify('ok', t.savedSuccessfully);
      await refreshAll();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploadingSample(false);
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await apiRequest<{ settings: PublicSettings }>('/api/admin/settings', {
        method: 'PUT',
        body: settingsForm,
      });
      setSettingsForm({
        telegram_link: res.settings.telegram_link || '',
        whatsapp_link: res.settings.whatsapp_link || '',
        support_link: res.settings.support_link || '',
        vip_support_contact_url: res.settings.vip_support_contact_url || '',
        vip_request_button_enabled: res.settings.vip_request_button_enabled === '0' ? '0' : '1',
        vip_bot_redirect_enabled: res.settings.vip_bot_redirect_enabled === '0' ? '0' : '1',
        vip_bot_url: res.settings.vip_bot_url || '',
        vip_bot_disabled_message:
          res.settings.vip_bot_disabled_message || 'VIP code requests are temporarily unavailable.',
        payment_url: res.settings.payment_url || '',
        instagram_link: res.settings.instagram_link || '',
        twitter_link: res.settings.twitter_link || '',
        youtube_link: res.settings.youtube_link || '',
        store_contact_info: res.settings.store_contact_info || '',
        android_app_url: res.settings.android_app_url || '',
        android_app_enabled: res.settings.android_app_enabled === '1' ? '1' : '0',
        apple_app_url: res.settings.apple_app_url || '',
        apple_app_enabled: res.settings.apple_app_enabled === '1' ? '1' : '0',
      });
      onSettingsUpdated(res.settings);
      notify('ok', t.savedSuccessfully);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setBusy(false);
    }
  }

  function matchesUserSearch(u: AdminManagedUser): boolean {
    const q = userSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      u.user_code.toLowerCase().includes(q) ||
      u.username.toLowerCase().includes(q) ||
      u.contact_value.toLowerCase().includes(q) ||
      (u.access_code || '').toLowerCase().includes(q) ||
      u.status.toLowerCase().includes(q) ||
      u.account_stage.toLowerCase().includes(q)
    );
  }

  const newUsersList = users.filter((u) => u.account_stage === 'new' && matchesUserSearch(u));
  const paidUsersList = users.filter((u) => u.account_stage === 'paid' && matchesUserSearch(u));
  const activeUsersList = users.filter((u) => u.account_stage === 'active' && matchesUserSearch(u));
  const allFilteredUsers = users.filter(matchesUserSearch);

  const newUsersCount = users.filter((u) => u.account_stage === 'new').length;
  const paidUsersCount = users.filter((u) => u.account_stage === 'paid').length;
  const activeUsersCount = users.filter((u) => u.account_stage === 'active').length;

  const sampleCategoryFiles = files.filter((f) => f.category_id === selectedSampleCategoryId);
  const selectedSampleFile =
    sampleCategoryFiles.find((f) => f.id === selectedSampleFileId) || null;

  const navItems: {
    id: AdminSection;
    label: string;
    icon: typeof LayoutDashboard;
    count?: number;
  }[] = [
    { id: 'overview', label: t.overview, icon: LayoutDashboard },
    {
      id: 'notifications',
      label: t.notifications,
      icon: Bell,
      count: stats?.unreadNotifications || 0,
    },
    {
      id: 'messages',
      label:
        lang === 'ar'
          ? 'الرسائل 💬'
          : lang === 'ru'
          ? 'Сообщения 💬'
          : 'Messages 💬',
      icon: MessageSquare,
      count: unreadSupportMessages,
    },
    {
      id: 'users',
      label:
        lang === 'ar'
          ? 'مستخدمو VIP (VIP USERS)'
          : lang === 'ru'
          ? 'VIP ПОЛЬЗОВАТЕЛИ'
          : 'VIP USERS',
      icon: Users,
      count: newUsersCount,
    },
    {
      id: 'login-attempts',
      label:
        lang === 'ar'
          ? 'محاولات تسجيل الدخول'
          : lang === 'ru'
          ? 'Попытки входа'
          : 'LOGIN ATTEMPTS',
      icon: ShieldAlert,
      count: loginAttempts.filter((a) => a.current_status === 'blocked').length,
    },
    { id: 'categories', label: t.categoriesManagement, icon: FolderKanban },
    { id: 'files', label: t.filesManagement, icon: Film },
    { id: 'samples', label: t.sampleUpload, icon: ImagePlus },
    {
      id: 'topup-packages',
      label: tr('TOP-UP PACKAGES MANAGEMENT', 'إدارة باقات الشحن'),
      icon: Package,
    },
    {
      id: 'topup-requests',
      label: tr('MANUAL TOP-UP REQUEST MANAGEMENT', 'إدارة طلبات الشحن اليدوي'),
      icon: Coins,
    },
    {
      id: 'balance-history',
      label: tr('BALANCE TRANSACTION HISTORY', 'سجل معاملات الرصيد'),
      icon: History,
    },
    {
      id: 'package-codes',
      label: tr('PACKAGE CODES MANAGEMENT', 'إدارة أكواد الباقات'),
      icon: KeyRound,
    },
    {
      id: 'delivery-bot',
      label: tr('DELIVERY BOT SETTINGS', 'إعدادات بوت التسليم'),
      icon: Bot,
    },
    {
      id: 'bot-purchase-settings',
      label: tr('TELEGRAM BOT PACKAGE PURCHASE SETTINGS', 'إعدادات بوت شراء الباقات'),
      icon: Bot,
    },
    {
      id: 'bot-purchase-orders',
      label: tr('BOT PURCHASE ORDERS', 'طلبات الشراء عبر البوت'),
      icon: Coins,
    },
    {
      id: 'get-free',
      label: tr('FREE STORE & CLOUD SETTINGS', 'إعدادات المتجر المجاني والتخزين'),
      icon: Sparkles,
    },
    {
      id: 'free-points-management',
      label: tr('FREE STORE POINTS MANAGEMENT', 'إدارة نقاط المتجر المجاني'),
      icon: Coins,
    },
    {
      id: 'fraud-protection',
      label: tr('DEVICE & REFERRAL FRAUD PROTECTION', 'الحماية من تعدد الحسابات والاحتيال'),
      icon: ShieldCheck,
    },
    {
      id: 'app-downloads',
      label: tr('App Download Links', 'روابط تحميل التطبيق'),
      icon: Smartphone,
    },
    {
      id: 'settings',
      label: tr('VIP STORE & GENERAL SETTINGS', 'إعدادات متجر VIP والإعدادات العامة'),
      icon: Settings,
    },
    {
      id: 'admin-account',
      label:
        lang === 'ar'
          ? 'إعدادات حساب المدير'
          : lang === 'ru'
          ? 'Аккаунт администратора'
          : 'ADMIN ACCOUNT SETTINGS',
      icon: UserCog,
    },
  ];

  const sidebarNav = (
    <div className="bg-white h-full flex flex-col">
      <div className="px-5 py-4 border-b border-[#E8DFC8] flex items-center justify-between">
        <span className="font-display text-sm font-bold text-[#7A5B11]">
          {t.adminPanelTitle}
        </span>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden p-1 text-[#8C6D1F] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <nav className="flex-1 overflow-y-auto p-3 space-y-1">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setSection(item.id);
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                active
                  ? 'bg-[#1D4ED8] text-white'
                  : 'text-[#7A5B11] hover:bg-[#FAF7F0]'
              }`}
            >
              <span className="flex items-center gap-2.5 truncate">
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </span>
              {item.count !== undefined && item.count > 0 && (
                <span
                  className={`font-mono-tabular text-xs font-bold shrink-0 ${
                    active ? 'text-blue-100' : 'text-[#1D4ED8]'
                  }`}
                >
                  {item.count}
                </span>
              )}
            </button>
          );
        })}
      </nav>
      <div className="p-3 border-t border-[#E8DFC8] space-y-2">
        <button
          type="button"
          onClick={onGoToStore}
          className="w-full py-2 px-3 rounded-lg border border-[#E8DFC8] text-[#7A5B11] hover:bg-[#FAF7F0] text-xs font-semibold cursor-pointer"
        >
          {t.backToStore}
        </button>
        <button
          type="button"
          onClick={onLogout}
          className="w-full inline-flex items-center justify-center gap-2 py-2 px-3 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>{t.logout}</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-white text-[#8C6D1F] flex flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 bg-white border-b border-[#E8DFC8] px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className="lg:hidden p-2 rounded-lg border border-[#E8DFC8] text-[#8C6D1F] cursor-pointer"
          >
            <Menu className="w-4 h-4" />
          </button>
          <span className="font-display text-sm sm:text-lg font-bold tracking-wider text-[#7A5B11] truncate">
            {t.storeName} · {t.adminPanelTitle}
          </span>
        </div>

        <LanguageSwitcher lang={lang} onChange={onLangChange} />
      </header>

      <div className="flex-1 flex max-w-[1600px] w-full mx-auto">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:block w-68 shrink-0 border-e border-[#E8DFC8] bg-white">
          {sidebarNav}
        </aside>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-40 lg:hidden flex">
            <div
              className="fixed inset-0 bg-black/45"
              onClick={() => setMobileMenuOpen(false)}
            />
            <aside className="relative z-10 w-72 max-w-[85vw] bg-white h-full shadow-xl border-e border-[#E8DFC8]">
              {sidebarNav}
            </aside>
          </div>
        )}

        {/* Main Workspace */}
        <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8 space-y-6">
          {banner && (
            <div
              className={`p-3.5 rounded-lg border text-xs sm:text-sm font-semibold flex items-center justify-between gap-4 ${
                banner.type === 'ok'
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                  : 'border-red-300 bg-red-50 text-red-800'
              }`}
            >
              <span>{banner.text}</span>
              <button
                type="button"
                onClick={() => setBanner(null)}
                className="p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* ================= OVERVIEW ================= */}
          {section === 'overview' && (
            <div className="space-y-6">
              <h1 className="font-display text-2xl font-bold text-[#7A5B11]">
                {t.overview}
              </h1>
              <div className="grid grid-cols-2 lg:grid-cols-3 gap-4">
                {[
                  { label: tr('NEW USERS', 'مستخدمون جدد'), value: newUsersCount },
                  { label: tr('PAID USERS', 'مستخدمون مدفوعون'), value: paidUsersCount },
                  { label: tr('ACTIVE USERS', 'مستخدمون نشطون'), value: activeUsersCount },
                  { label: t.blockedUsers, value: stats?.blockedUsers ?? 0 },
                  { label: t.unreadAlerts, value: stats?.unreadNotifications ?? 0 },
                  { label: `${t.totalCategories} / ${t.totalFiles}`, value: `${stats?.totalCategories ?? 0} / ${stats?.totalFiles ?? 0}` },
                ].map((metric) => (
                  <div
                    key={metric.label}
                    className="bg-black border border-[#292317] rounded-xl p-5"
                  >
                    <p className="text-xs text-[#BFA043]">{metric.label}</p>
                    <p className="mt-2 font-mono-tabular text-3xl font-bold text-[#ECD06F]">
                      {metric.value}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ================= NOTIFICATIONS ================= */}
          {section === 'notifications' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h1 className="font-display text-2xl font-bold text-[#7A5B11]">
                  {t.notifications}
                </h1>
                <div className="flex flex-wrap items-center gap-2">
                  {notifications.length > 0 && (
                    <button
                      type="button"
                      onClick={toggleSelectAllNotifs}
                      className="px-3 py-2 rounded-lg border border-[#E8DFC8] bg-white hover:bg-[#FAF7F0] text-[#5F4509] text-xs font-semibold cursor-pointer"
                    >
                      {selectedNotifIds.length === notifications.length
                        ? tr('Deselect All', 'إلغاء التحديد')
                        : tr('Select All', 'تحديد الكل')}
                    </button>
                  )}
                  {selectedNotifIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setNotifConfirmAction({ kind: 'selected' })}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>
                        {tr('DELETE SELECTED', 'حذف المحدد')} ({selectedNotifIds.length})
                      </span>
                    </button>
                  )}
                  {notifications.some((n) => n.is_read === 1) && (
                    <button
                      type="button"
                      onClick={() => setNotifConfirmAction({ kind: 'read' })}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-bold cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{tr('DELETE ALL READ NOTIFICATIONS', 'حذف جميع الإشعارات المقروءة')}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleMarkAllRead}
                    className="px-4 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold cursor-pointer"
                  >
                    {t.markAllRead}
                  </button>
                </div>
              </div>

              {notifConfirmAction && (
                <div className="p-4 rounded-xl bg-[#FFFBEB] border border-[#F59E0B] flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs sm:text-sm font-semibold text-[#78350F]">
                    {notifConfirmAction.kind === 'read'
                      ? tr(
                          'Delete all read notifications? Unread notifications will stay intact.',
                          'هل تريد حذف جميع الإشعارات المقروءة؟ ستبقى الإشعارات غير المقروءة كما هي.'
                        )
                      : notifConfirmAction.kind === 'selected'
                      ? tr(
                          'Are you sure you want to delete the selected notifications?',
                          'هل أنت متأكد من حذف الإشعارات المحددة؟'
                        )
                      : tr(
                          'Are you sure you want to delete this notification?',
                          'هل أنت متأكد من حذف هذا الإشعار؟'
                        )}
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={notifDeleting}
                      onClick={() => setNotifConfirmAction(null)}
                      className="px-3 py-1.5 rounded-lg border border-[#E2D6B8] bg-white text-xs font-semibold text-[#5F4509] cursor-pointer"
                    >
                      {tr('CANCEL', 'إلغاء')}
                    </button>
                    <button
                      type="button"
                      disabled={notifDeleting}
                      onClick={() => void handleConfirmNotifDelete()}
                      className="px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                    >
                      {notifDeleting ? '...' : tr('DELETE', 'حذف')}
                    </button>
                  </div>
                </div>
              )}

              {notifications.length === 0 ? (
                <div className="p-8 text-center border border-[#E8DFC8] rounded-xl text-sm text-[#9A7B2C]">
                  {t.noNotifications}
                </div>
              ) : (
                <div className="border border-[#E8DFC8] rounded-xl divide-y divide-[#EFE7D4]">
                  {notifications.map((n) => {
                    const checked = selectedNotifIds.includes(n.id);
                    return (
                      <div
                        key={n.id}
                        className={`p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                          n.is_read ? 'bg-white' : 'bg-[#FCFBF7]'
                        }`}
                      >
                        <div className="flex items-start gap-3 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleNotifSelected(n.id)}
                            aria-label="Select notification"
                            className="mt-1 w-4 h-4 accent-[#1D4ED8] shrink-0 cursor-pointer"
                          />
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2 text-xs text-[#A68942]">
                              <span className="font-semibold text-[#7A5B11]">
                                {n.type === 'access_request'
                                  ? t.accessRequests
                                  : n.type === 'blocked_user'
                                  ? t.blockedUsers
                                  : n.type === 'security_alert'
                                  ? tr('Security Alert', 'تنبيه أمني')
                                  : t.recoveryRequests}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono-tabular">
                                {new Date(n.created_at).toLocaleString()}
                              </span>
                              {!n.is_read && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-bold text-[#1D4ED8]">
                                    {tr('Unread', 'غير مقروء')}
                                  </span>
                                </>
                              )}
                            </div>
                            <p className="text-sm text-[#5F4509] break-words">{n.message}</p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                          {!n.is_read && (
                            <button
                              type="button"
                              onClick={() => handleMarkRead(n.id)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold shrink-0 cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>{t.markRead}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setNotifConfirmAction({ kind: 'single', id: n.id })}
                            title={tr('Delete notification', 'حذف الإشعار')}
                            className="inline-flex items-center justify-center p-2 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ================= CUSTOMER SUPPORT MESSAGES ================= */}
          {section === 'messages' && (
            <AdminMessagesPanel
              lang={lang}
              onUnreadCountChange={setUnreadSupportMessages}
              onNotify={notify}
            />
          )}

          {/* ================= USER MANAGEMENT (NEW / PAID / ACTIVE + EXISTING) ================= */}
          {section === 'users' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h1 className="font-display text-2xl font-bold text-[#7A5B11]">
                    {lang === 'ar'
                      ? 'إدارة مستخدمي VIP (VIP USERS)'
                      : lang === 'ru'
                      ? 'Управление VIP-пользователями'
                      : 'VIP USERS MANAGEMENT'}
                  </h1>
                  <p className="text-xs text-[#9A7B2C] mt-0.5">
                    {tr(
                      'VIP Store accounts only (separate from FREE STORE USERS).',
                      'حسابات متجر VIP فقط (منفصلة تماماً عن مستخدمي المتجر المجاني).'
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddUser(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs sm:text-sm font-semibold cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>{t.addUser}</span>
                </button>
              </div>

              {/* Sub-tabs: 3 Dedicated User Management Sections + All + Existing Tabs */}
              <div className="flex flex-wrap items-center gap-2 border-b border-[#E8DFC8] pb-3">
                {(
                  [
                    ['new', `${tr('NEW USERS', 'مستخدمون جدد')} (${newUsersCount})`],
                    ['paid', `${tr('PAID USERS', 'مستخدمون مدفوعون')} (${paidUsersCount})`],
                    ['active', `${tr('ACTIVE USERS', 'مستخدمون نشطون')} (${activeUsersCount})`],
                    ['all', `${tr('All Users', 'جميع المستخدمين')} (${users.length})`],
                    ['access', `${t.accessRequests} (${accessRequests.length})`],
                    ['recovery', `${t.recoveryRequests} (${recoveryRequests.length})`],
                    ['payments', `${t.paymentsLog} (${payments.length})`],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setUserSubTab(id)}
                    className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      userSubTab === id
                        ? 'bg-[#1D4ED8] text-white'
                        : 'border border-[#E8DFC8] text-[#7A5B11] hover:bg-[#FAF7F0]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {(userSubTab === 'new' ||
                userSubTab === 'paid' ||
                userSubTab === 'active' ||
                userSubTab === 'all') && (
                <div className="relative max-w-sm">
                  <Search className="w-4 h-4 text-[#A68942] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
                  <input
                    type="text"
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                    placeholder={tr(
                      'Search 7-digit ID, username, contact, code...',
                      'ابحث بالمعرف من 7 أرقام أو الاسم أو جهة الاتصال أو الكود...'
                    )}
                    className="w-full ps-9 pe-3 py-2 text-xs bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                  />
                </div>
              )}

              {/* A. NEW USERS */}
              {userSubTab === 'new' && (
                <div className="overflow-x-auto border border-[#E8DFC8] rounded-xl">
                  <table className="w-full text-xs text-start border-collapse">
                    <thead>
                      <tr className="bg-[#FCFBF7] border-b border-[#E8DFC8] text-[#7A5B11]">
                        <th className="py-3 px-3 text-start font-bold">
                          {tr('7-Digit User ID', 'معرف المستخدم (7 أرقام)')}
                        </th>
                        <th className="py-3 px-3 text-start font-bold">{t.username}</th>
                        <th className="py-3 px-3 text-start font-bold">{t.contactMethod}</th>
                        <th className="py-3 px-3 text-start font-bold">{t.contactValue}</th>
                        <th className="py-3 px-3 text-start font-bold">{t.registrationDate}</th>
                        <th className="py-3 px-3 text-start font-bold">{t.accountStatus}</th>
                        <th className="py-3 px-3 text-end font-bold">{t.actions}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFE7D4]">
                      {newUsersList.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-8 text-center text-[#9A7B2C]">
                            {tr(
                              'No new users awaiting access code assignment.',
                              'لا يوجد مستخدمون جدد بانتظار تعيين كود الدخول.'
                            )}
                          </td>
                        </tr>
                      ) : (
                        newUsersList.map((u) => (
                          <tr key={u.id} className="hover:bg-[#FCFBF7]">
                            <td className="py-3 px-3 font-mono-tabular font-bold text-[#7A5B11]">
                              {u.user_code}
                            </td>
                            <td className="py-3 px-3 font-semibold text-[#5F4509]">
                              {u.username}
                            </td>
                            <td className="py-3 px-3 uppercase">{u.contact_type}</td>
                            <td className="py-3 px-3 font-mono-tabular">{u.contact_value}</td>
                            <td className="py-3 px-3 font-mono-tabular">
                              {new Date(u.created_at).toLocaleString()}
                            </td>
                            <td className="py-3 px-3 font-semibold text-amber-700">
                              {tr('NEW (Awaiting Code)', 'جديد (بانتظار الكود)')}
                            </td>
                            <td className="py-3 px-3">
                              <div className="flex flex-wrap items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleAddAccessCode(u.id)}
                                  className="px-3 py-1.5 rounded bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-semibold whitespace-nowrap cursor-pointer"
                                >
                                  {tr('ADD ACCESS CODE', 'تعيين كود دخول')}
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleRejectUser(u.id)}
                                  className="px-3 py-1.5 rounded border border-red-200 text-red-700 hover:bg-red-50 font-semibold whitespace-nowrap cursor-pointer"
                                >
                                  {tr('REJECT USER', 'رفض المستخدم')}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDetailUser(u)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-[#E8DFC8] text-[#7A5B11] hover:bg-[#FAF7F0] font-semibold whitespace-nowrap cursor-pointer"
                                >
                                  <Eye className="w-3 h-3" />
                                  <span>{t.viewDetails}</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {/* B. PAID USERS */}
              {userSubTab === 'paid' && (
                <div className="overflow-x-auto border border-[#E8DFC8] rounded-xl">
                  <table className="w-full text-xs text-start border-collapse">
                    <thead>
                      <tr className="bg-[#FCFBF7] border-b border-[#E8DFC8] text-[#7A5B11]">
                        <th className="py-3 px-3 text-start font-bold">
                          {tr('7-Digit User ID', 'معرف المستخدم (7 أرقام)')}
                        </th>
                        <th className="py-3 px-3 text-start font-bold">{t.username}</th>
                        <th className="py-3 px-3 text-start font-bold">{t.contactInfo}</th>
                        <th className="py-3 px-3 text-start font-bold">
                          {tr('Assigned Access Code', 'كود الدخول المعين')}
                        </th>
                        <th className="py-3 px-3 text-start font-bold">{t.accountStatus}</th>
                        <th className="py-3 px-3 text-end font-bold">{t.actions}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFE7D4]">
                      {paidUsersList.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-8 text-center text-[#9A7B2C]">
                            {tr(
                              'No paid users currently awaiting activation.',
                              'لا يوجد مستخدمون مدفوعون بانتظار التفعيل حالياً.'
                            )}
                          </td>
                        </tr>
                      ) : (
                        paidUsersList.map((u) => (
                          <tr key={u.id} className="hover:bg-[#FCFBF7]">
                            <td className="py-3 px-3 font-mono-tabular font-bold text-[#7A5B11]">
                              {u.user_code}
                            </td>
                            <td className="py-3 px-3 font-semibold text-[#5F4509]">
                              {u.username}
                            </td>
                            <td className="py-3 px-3 font-mono-tabular">
                              {u.contact_type.toUpperCase()}: {u.contact_value}
                            </td>
                            <td className="py-3 px-3">
                              <div className="inline-flex items-center gap-2">
                                <code className="px-2.5 py-1 rounded bg-black text-[#ECD06F] font-mono-tabular font-bold tracking-widest">
                                  {u.access_code || '—'}
                                </code>
                                {u.access_code && (
                                  <button
                                    type="button"
                                    onClick={() => handleCopyText(u.access_code!, u.id)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-semibold cursor-pointer"
                                  >
                                    {copiedCodeUserId === u.id ? (
                                      <>
                                        <Check className="w-3 h-3" />
                                        <span>{t.copied}</span>
                                      </>
                                    ) : (
                                      <>
                                        <Copy className="w-3 h-3" />
                                        <span>{tr('COPY', 'نسخ')}</span>
                                      </>
                                    )}
                                  </button>
                                )}
                              </div>
                            </td>
                            <td className="py-3 px-3 font-semibold">
                              <span
                                className={
                                  u.status === 'blocked' ? 'text-red-700' : 'text-[#1D4ED8]'
                                }
                              >
                                {u.status === 'blocked'
                                  ? tr('BLOCKED', 'محظور')
                                  : tr('PAID (Awaiting Activation)', 'مدفوع (بانتظار التفعيل)')}
                              </span>
                            </td>
                            <td className="py-3 px-3">
                              <div className="flex flex-wrap items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleGenerateCode(u.id)}
                                  className="px-2.5 py-1 rounded bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-semibold whitespace-nowrap cursor-pointer"
                                >
                                  {t.generateCode}
                                </button>
                                {u.status === 'blocked' ? (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => handleToggleBlock(u.id, false)}
                                    className="px-2.5 py-1 rounded bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-semibold whitespace-nowrap cursor-pointer"
                                  >
                                    {t.unblockUser}
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => handleToggleBlock(u.id, true)}
                                    className="px-2.5 py-1 rounded bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-semibold whitespace-nowrap cursor-pointer"
                                  >
                                    {t.blockUser}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => setDetailUser(u)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#E8DFC8] text-[#7A5B11] hover:bg-[#FAF7F0] font-semibold whitespace-nowrap cursor-pointer"
                                >
                                  <Eye className="w-3 h-3" />
                                  <span>{t.viewDetails}</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {/* C. ACTIVE USERS */}
              {userSubTab === 'active' && (
                <div className="overflow-x-auto border border-[#E8DFC8] rounded-xl">
                  <table className="w-full text-xs text-start border-collapse">
                    <thead>
                      <tr className="bg-[#FCFBF7] border-b border-[#E8DFC8] text-[#7A5B11]">
                        <th className="py-3 px-3 text-start font-bold">
                          {tr('7-Digit User ID', 'معرف المستخدم (7 أرقام)')}
                        </th>
                        <th className="py-3 px-3 text-start font-bold">{t.username}</th>
                        <th className="py-3 px-3 text-start font-bold">{t.contactInfo}</th>
                        <th className="py-3 px-3 text-start font-bold">{t.accountStatus}</th>
                        <th className="py-3 px-3 text-start font-bold">
                          {tr('Activated At', 'تاريخ التفعيل')}
                        </th>
                        <th className="py-3 px-3 text-end font-bold">{t.actions}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFE7D4]">
                      {activeUsersList.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-8 text-center text-[#9A7B2C]">
                            {tr('No active users yet.', 'لا يوجد مستخدمون نشطون بعد.')}
                          </td>
                        </tr>
                      ) : (
                        activeUsersList.map((u) => (
                          <tr key={u.id} className="hover:bg-[#FCFBF7]">
                            <td className="py-3 px-3 font-mono-tabular font-bold text-[#7A5B11]">
                              {u.user_code}
                            </td>
                            <td className="py-3 px-3 font-semibold text-[#5F4509]">
                              {u.username}
                            </td>
                            <td className="py-3 px-3 font-mono-tabular">
                              {u.contact_type.toUpperCase()}: {u.contact_value}
                            </td>
                            <td className="py-3 px-3 font-semibold">
                              <span
                                className={
                                  u.status === 'blocked' ? 'text-red-700' : 'text-emerald-700'
                                }
                              >
                                {u.status === 'blocked'
                                  ? `${t.statusBlocked}`
                                  : tr('ACTIVE', 'نشط')}
                              </span>
                            </td>
                            <td className="py-3 px-3 font-mono-tabular">
                              {u.activated_at
                                ? new Date(u.activated_at).toLocaleString()
                                : new Date(u.created_at).toLocaleDateString()}
                            </td>
                            <td className="py-3 px-3">
                              <div className="flex flex-wrap items-center justify-end gap-1.5">
                                {u.status === 'blocked' ? (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => handleToggleBlock(u.id, false)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-semibold whitespace-nowrap cursor-pointer"
                                  >
                                    <ShieldCheck className="w-3 h-3" />
                                    <span>{t.unblockUser}</span>
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => handleToggleBlock(u.id, true)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-semibold whitespace-nowrap cursor-pointer"
                                  >
                                    <ShieldAlert className="w-3 h-3" />
                                    <span>{t.blockUser}</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setResetPwdUser(u);
                                    setResetPwdValue('');
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-semibold whitespace-nowrap cursor-pointer"
                                >
                                  <KeyRound className="w-3 h-3" />
                                  <span>{t.resetPassword}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDetailUser(u)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#E8DFC8] text-[#7A5B11] hover:bg-[#FAF7F0] font-semibold whitespace-nowrap cursor-pointer"
                                >
                                  <Eye className="w-3 h-3" />
                                  <span>{t.viewDetails}</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {/* ALL USERS TABLE */}
              {userSubTab === 'all' && (
                <div className="overflow-x-auto border border-[#E8DFC8] rounded-xl">
                  <table className="w-full text-xs text-start border-collapse">
                    <thead>
                      <tr className="bg-[#FCFBF7] border-b border-[#E8DFC8] text-[#7A5B11]">
                        <th className="py-3 px-3 text-start font-bold">
                          {tr('7-Digit ID', 'معرف المستخدم')}
                        </th>
                        <th className="py-3 px-3 text-start font-bold">{t.username}</th>
                        <th className="py-3 px-3 text-start font-bold">{t.contactInfo}</th>
                        <th className="py-3 px-3 text-start font-bold">{t.accessCode}</th>
                        <th className="py-3 px-3 text-start font-bold">
                          {tr('Stage / Status', 'المرحلة / الحالة')}
                        </th>
                        <th className="py-3 px-3 text-start font-bold">{t.registrationDate}</th>
                        <th className="py-3 px-3 text-end font-bold">{t.actions}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFE7D4]">
                      {allFilteredUsers.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-8 text-center text-[#9A7B2C]">
                            {tr('No users found.', 'لا يوجد مستخدمون.')}
                          </td>
                        </tr>
                      ) : (
                        allFilteredUsers.map((u) => (
                          <tr key={u.id} className="hover:bg-[#FCFBF7]">
                            <td className="py-3 px-3 font-mono-tabular font-bold text-[#7A5B11]">
                              {u.user_code}
                            </td>
                            <td className="py-3 px-3 font-semibold text-[#5F4509]">
                              {u.username}
                            </td>
                            <td className="py-3 px-3 font-mono-tabular">
                              {u.contact_type.toUpperCase()}: {u.contact_value}
                            </td>
                            <td className="py-3 px-3 font-mono-tabular font-bold text-[#5F4509]">
                              {u.access_code || '—'}
                            </td>
                            <td className="py-3 px-3 font-semibold">
                              <span
                                className={
                                  u.status === 'blocked'
                                    ? 'text-red-700'
                                    : u.account_stage === 'active'
                                    ? 'text-emerald-700'
                                    : 'text-amber-700'
                                }
                              >
                                {u.account_stage.toUpperCase()} · {u.status.toUpperCase()}
                              </span>
                            </td>
                            <td className="py-3 px-3 font-mono-tabular">
                              {new Date(u.created_at).toLocaleDateString()}
                            </td>
                            <td className="py-3 px-3">
                              <div className="flex flex-wrap items-center justify-end gap-1.5">
                                {u.status === 'blocked' ? (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => handleToggleBlock(u.id, false)}
                                    className="px-2.5 py-1 rounded bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-semibold cursor-pointer"
                                  >
                                    {t.unblockUser}
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => handleToggleBlock(u.id, true)}
                                    className="px-2.5 py-1 rounded bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-semibold cursor-pointer"
                                  >
                                    {t.blockUser}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setResetPwdUser(u);
                                    setResetPwdValue('');
                                  }}
                                  className="px-2.5 py-1 rounded bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-semibold cursor-pointer"
                                >
                                  {t.resetPassword}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDetailUser(u)}
                                  className="px-2.5 py-1 rounded border border-[#E8DFC8] text-[#7A5B11] hover:bg-[#FAF7F0] font-semibold cursor-pointer"
                                >
                                  {t.viewDetails}
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {userSubTab === 'access' && (
                <div className="overflow-x-auto border border-[#E8DFC8] rounded-xl">
                  <table className="w-full text-xs text-start border-collapse">
                    <thead>
                      <tr className="bg-[#FCFBF7] border-b border-[#E8DFC8] text-[#7A5B11]">
                        <th className="py-3 px-3 text-start font-bold">{t.username}</th>
                        <th className="py-3 px-3 text-start font-bold">{t.contactType}</th>
                        <th className="py-3 px-3 text-start font-bold">{t.contactValue}</th>
                        <th className="py-3 px-3 text-start font-bold">{t.paymentStatus}</th>
                        <th className="py-3 px-3 text-start font-bold">{t.requestStatus}</th>
                        <th className="py-3 px-3 text-start font-bold">
                          {t.registrationDate}
                        </th>
                        <th className="py-3 px-3 text-end font-bold">{t.actions}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFE7D4]">
                      {accessRequests.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-8 text-center text-[#9A7B2C]">
                            {tr('No access requests yet.', 'لا توجد طلبات دخول بعد.')}
                          </td>
                        </tr>
                      ) : (
                        accessRequests.map((r) => (
                          <tr key={r.id} className="hover:bg-[#FCFBF7]">
                            <td className="py-3 px-3 font-semibold text-[#5F4509]">
                              {r.username}
                            </td>
                            <td className="py-3 px-3 uppercase">{r.contact_type}</td>
                            <td className="py-3 px-3 font-mono-tabular">
                              {r.contact_value}
                            </td>
                            <td className="py-3 px-3 font-semibold">
                              <span
                                className={
                                  r.payment_status === 'paid'
                                    ? 'text-emerald-700'
                                    : 'text-amber-700'
                                }
                              >
                                {r.payment_status === 'paid' ? t.paid : t.unpaid}
                              </span>
                            </td>
                            <td className="py-3 px-3 font-semibold">
                              {r.request_status === 'approved'
                                ? t.approved
                                : r.request_status === 'rejected'
                                ? t.rejected
                                : t.statusPending}
                            </td>
                            <td className="py-3 px-3 font-mono-tabular">
                              {new Date(r.created_at).toLocaleString()}
                            </td>
                            <td className="py-3 px-3">
                              {r.request_status === 'pending' && (
                                <div className="flex items-center justify-end gap-1.5">
                                  <button
                                    type="button"
                                    disabled={busy || r.payment_status !== 'paid'}
                                    onClick={() => handleApproveAccessRequest(r.id)}
                                    className="px-2.5 py-1 rounded bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-40 text-white font-semibold whitespace-nowrap cursor-pointer"
                                  >
                                    {t.approveAndGenerate}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => handleRejectAccessRequest(r.id)}
                                    className="px-2.5 py-1 rounded border border-[#E8DFC8] text-[#7A5B11] hover:bg-[#FAF7F0] font-semibold whitespace-nowrap cursor-pointer"
                                  >
                                    {t.reject}
                                  </button>
                                </div>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {userSubTab === 'recovery' && (
                <div className="overflow-x-auto border border-[#E8DFC8] rounded-xl">
                  <table className="w-full text-xs text-start border-collapse">
                    <thead>
                      <tr className="bg-[#FCFBF7] border-b border-[#E8DFC8] text-[#7A5B11]">
                        <th className="py-3 px-3 text-start font-bold">{t.contactType}</th>
                        <th className="py-3 px-3 text-start font-bold">{t.contactValue}</th>
                        <th className="py-3 px-3 text-start font-bold">{t.username}</th>
                        <th className="py-3 px-3 text-start font-bold">{t.requestStatus}</th>
                        <th className="py-3 px-3 text-start font-bold">
                          {t.registrationDate}
                        </th>
                        <th className="py-3 px-3 text-end font-bold">{t.actions}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFE7D4]">
                      {recoveryRequests.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-8 text-center text-[#9A7B2C]">
                            {tr(
                              'No password recovery requests yet.',
                              'لا توجد طلبات استعادة كلمة مرور بعد.'
                            )}
                          </td>
                        </tr>
                      ) : (
                        recoveryRequests.map((r) => {
                          const matchedUser = r.user_id
                            ? users.find((u) => u.id === r.user_id) || null
                            : null;
                          return (
                            <tr key={r.id} className="hover:bg-[#FCFBF7]">
                              <td className="py-3 px-3 uppercase">{r.contact_type}</td>
                              <td className="py-3 px-3 font-mono-tabular">
                                {r.contact_value}
                              </td>
                              <td className="py-3 px-3 font-semibold text-[#5F4509]">
                                {r.username || '—'}
                              </td>
                              <td className="py-3 px-3 font-semibold">
                                {r.request_status === 'resolved'
                                  ? t.resolved
                                  : t.statusPending}
                              </td>
                              <td className="py-3 px-3 font-mono-tabular">
                                {new Date(r.created_at).toLocaleString()}
                              </td>
                              <td className="py-3 px-3">
                                <div className="flex items-center justify-end gap-1.5">
                                  {matchedUser && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setResetPwdUser(matchedUser);
                                        setResetPwdValue('');
                                      }}
                                      className="px-2.5 py-1 rounded bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-semibold whitespace-nowrap cursor-pointer"
                                    >
                                      {t.resetPassword}
                                    </button>
                                  )}
                                  {r.request_status === 'pending' && (
                                    <button
                                      type="button"
                                      onClick={() => handleResolveRecovery(r.id)}
                                      className="px-2.5 py-1 rounded border border-[#E8DFC8] text-[#7A5B11] hover:bg-[#FAF7F0] font-semibold whitespace-nowrap cursor-pointer"
                                    >
                                      {t.resolve}
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {userSubTab === 'payments' && (
                <div className="overflow-x-auto border border-[#E8DFC8] rounded-xl">
                  <table className="w-full text-xs text-start border-collapse">
                    <thead>
                      <tr className="bg-[#FCFBF7] border-b border-[#E8DFC8] text-[#7A5B11]">
                        <th className="py-3 px-3 text-start font-bold">
                          {tr('Payload', 'المعرف')}
                        </th>
                        <th className="py-3 px-3 text-start font-bold">{t.username}</th>
                        <th className="py-3 px-3 text-start font-bold">
                          {tr('Stars', 'النجوم')}
                        </th>
                        <th className="py-3 px-3 text-start font-bold">
                          {tr('Charge ID', 'معرف الدفع')}
                        </th>
                        <th className="py-3 px-3 text-start font-bold">{t.paymentStatus}</th>
                        <th className="py-3 px-3 text-start font-bold">
                          {tr('Date', 'التاريخ')}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFE7D4]">
                      {payments.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-8 text-center text-[#9A7B2C]">
                            {tr(
                              'No Telegram Stars transactions recorded yet.',
                              'لا توجد معاملات نجوم تيليجرام مسجلة بعد.'
                            )}
                          </td>
                        </tr>
                      ) : (
                        payments.map((p) => (
                          <tr key={p.id} className="hover:bg-[#FCFBF7]">
                            <td className="py-3 px-3 font-mono-tabular">{p.invoice_payload}</td>
                            <td className="py-3 px-3">
                              {p.username || '—'} {p.contact_value ? `(${p.contact_value})` : ''}
                            </td>
                            <td className="py-3 px-3 font-mono-tabular font-bold">
                              {p.amount_stars} {p.currency}
                            </td>
                            <td className="py-3 px-3 font-mono-tabular">
                              {p.telegram_payment_charge_id || '—'}
                            </td>
                            <td className="py-3 px-3 font-semibold">{p.status}</td>
                            <td className="py-3 px-3 font-mono-tabular">
                              {new Date(p.paid_at || p.created_at).toLocaleString()}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* ================= LOGIN ATTEMPTS MONITORING ================= */}
          {section === 'login-attempts' && (
            <div className="space-y-5">
              <div>
                <h1 className="font-display text-2xl font-bold text-[#7A5B11]">
                  {tr('LOGIN ATTEMPTS', 'محاولات تسجيل الدخول')}
                </h1>
                <p className="mt-1 text-xs text-[#9A7B2C]">
                  {tr(
                    'Track failed login attempts across registered accounts and unblock blocked users while preserving historical security logs.',
                    'تتبع محاولات تسجيل الدخول الفاشلة عبر الحسابات المسجلة وفك حظر المستخدمين مع الاحتفاظ بسجلات الأمان.'
                  )}
                </p>
              </div>

              <div className="overflow-x-auto border border-[#E8DFC8] rounded-xl">
                <table className="w-full text-xs text-start border-collapse">
                  <thead>
                    <tr className="bg-[#FCFBF7] border-b border-[#E8DFC8] text-[#7A5B11]">
                      <th className="py-3 px-3 text-start font-bold">
                        {tr('User ID', 'معرف المستخدم')}
                      </th>
                      <th className="py-3 px-3 text-start font-bold">{t.username}</th>
                      <th className="py-3 px-3 text-start font-bold">
                        {tr('Login Method', 'طريقة الدخول')}
                      </th>
                      <th className="py-3 px-3 text-start font-bold">
                        {tr('Failed Attempts', 'المحاولات الفاشلة')}
                      </th>
                      <th className="py-3 px-3 text-start font-bold">
                        {tr('Date & Time', 'التاريخ والوقت')}
                      </th>
                      <th className="py-3 px-3 text-start font-bold">{t.accountStatus}</th>
                      <th className="py-3 px-3 text-start font-bold">
                        {tr('IP Address', 'عنوان IP')}
                      </th>
                      <th className="py-3 px-3 text-end font-bold">{t.actions}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFE7D4]">
                    {loginAttempts.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-8 text-center text-[#9A7B2C]">
                          {tr(
                            'No failed login attempts recorded yet.',
                            'لا توجد محاولات دخول فاشلة مسجلة بعد.'
                          )}
                        </td>
                      </tr>
                    ) : (
                      loginAttempts.map((a) => {
                        const isCurrentlyBlocked = a.current_status === 'blocked';
                        return (
                          <tr key={a.id} className="hover:bg-[#FCFBF7]">
                            <td className="py-3 px-3 font-mono-tabular font-bold text-[#7A5B11]">
                              {a.user_code || '—'}
                            </td>
                            <td className="py-3 px-3">
                              <div className="font-semibold text-[#5F4509]">{a.username}</div>
                              {a.contact_value && (
                                <div className="text-[11px] font-mono-tabular text-[#9A7B2C]">
                                  {a.contact_value}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-3 uppercase font-semibold text-[#7A5B11]">
                              {a.login_method}
                            </td>
                            <td className="py-3 px-3 font-mono-tabular font-bold">
                              {a.failed_attempts_count} / 5
                            </td>
                            <td className="py-3 px-3 font-mono-tabular">
                              {new Date(a.created_at).toLocaleString()}
                            </td>
                            <td className="py-3 px-3 font-semibold">
                              <span
                                className={
                                  isCurrentlyBlocked
                                    ? 'text-red-700'
                                    : a.current_status === 'active'
                                    ? 'text-emerald-700'
                                    : 'text-amber-700'
                                }
                              >
                                {(a.current_status || a.recorded_status).toUpperCase()}
                              </span>
                            </td>
                            <td className="py-3 px-3 font-mono-tabular">
                              {a.ip_address || '—'}
                            </td>
                            <td className="py-3 px-3 text-end">
                              {isCurrentlyBlocked ? (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleToggleBlock(a.user_id, false)}
                                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-semibold whitespace-nowrap cursor-pointer"
                                >
                                  <ShieldCheck className="w-3.5 h-3.5" />
                                  <span>{tr('UNBLOCK USER', 'فك حظر المستخدم')}</span>
                                </button>
                              ) : (
                                <span className="text-[#A68942]">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ================= CATEGORY MANAGEMENT ================= */}
          {section === 'categories' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <h1 className="font-display text-2xl font-bold text-[#7A5B11]">
                  {t.categoriesManagement}
                </h1>
                <button
                  type="button"
                  onClick={() =>
                    setCatModal({
                      mode: 'add',
                      name: '',
                      samplePassword: '',
                      sortOrder: categories.length + 1,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs sm:text-sm font-semibold cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>{t.addCategory}</span>
                </button>
              </div>

              <div className="overflow-x-auto border border-[#E8DFC8] rounded-xl">
                <table className="w-full text-xs text-start border-collapse">
                  <thead>
                    <tr className="bg-[#FCFBF7] border-b border-[#E8DFC8] text-[#7A5B11]">
                      <th className="py-3 px-3 text-start font-bold">{t.sortOrder}</th>
                      <th className="py-3 px-3 text-start font-bold">{t.categoryName}</th>
                      <th className="py-3 px-3 text-start font-bold">
                        {t.samplePasswordLabel}
                      </th>
                      <th className="py-3 px-3 text-start font-bold">{t.filesManagement}</th>
                      <th className="py-3 px-3 text-end font-bold">{t.actions}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFE7D4]">
                    {categories.map((cat, idx) => (
                      <tr key={cat.id} className="hover:bg-[#FCFBF7]">
                        <td className="py-3 px-3 font-mono-tabular">
                          <div className="flex items-center gap-1.5">
                            <span className="w-6">{cat.sort_order}</span>
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => handleReorderCategory(idx, -1)}
                              aria-label={t.moveUp}
                              className="p-1 rounded border border-[#E8DFC8] disabled:opacity-30 hover:bg-[#FAF7F0] cursor-pointer"
                            >
                              <ArrowUp className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === categories.length - 1}
                              onClick={() => handleReorderCategory(idx, 1)}
                              aria-label={t.moveDown}
                              className="p-1 rounded border border-[#E8DFC8] disabled:opacity-30 hover:bg-[#FAF7F0] cursor-pointer"
                            >
                              <ArrowDown className="w-3 h-3" />
                            </button>
                          </div>
                        </td>
                        <td className="py-3 px-3 font-bold text-[#5F4509]">{cat.name}</td>
                        <td className="py-3 px-3 font-mono-tabular">
                          {cat.sample_password_display}
                        </td>
                        <td className="py-3 px-3 font-mono-tabular">{cat.file_count}</td>
                        <td className="py-3 px-3">
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setCatModal({
                                  mode: 'edit',
                                  id: cat.id,
                                  name: cat.name,
                                  samplePassword: cat.sample_password_display,
                                  sortOrder: cat.sort_order,
                                })
                              }
                              className="px-3 py-1.5 rounded bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-semibold cursor-pointer"
                            >
                              {t.editCategory}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmDelete({
                                  kind: 'category',
                                  id: cat.id,
                                  label: cat.name,
                                })
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-red-200 text-red-700 hover:bg-red-50 font-semibold cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>{t.deleteCategory}</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ================= FILE MANAGEMENT ================= */}
          {section === 'files' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <h1 className="font-display text-2xl font-bold text-[#7A5B11]">
                  {t.filesManagement}
                </h1>
                <button
                  type="button"
                  disabled={categories.length === 0}
                  onClick={() =>
                    setFileModal({
                      mode: 'add',
                      categoryId: categories[0]?.id || 0,
                      name: '',
                      price: '',
                      downloadCode: '',
                      downloadLink: '',
                      existingSlots: [],
                      pendingSlotFiles: {},
                      pendingSlotPreviews: {},
                      deletedSlots: [],
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 text-white text-xs sm:text-sm font-semibold cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>{t.addFile}</span>
                </button>
              </div>

              <div className="overflow-x-auto border border-[#E8DFC8] rounded-xl">
                <table className="w-full text-xs text-start border-collapse">
                  <thead>
                    <tr className="bg-[#FCFBF7] border-b border-[#E8DFC8] text-[#7A5B11]">
                      <th className="py-3 px-3 text-start font-bold">{t.fileName}</th>
                      <th className="py-3 px-3 text-start font-bold">{t.categoryName}</th>
                      <th className="py-3 px-3 text-start font-bold">{t.price}</th>
                      <th className="py-3 px-3 text-start font-bold">{t.downloadCode}</th>
                      <th className="py-3 px-3 text-start font-bold">{t.sampleUpload}</th>
                      <th className="py-3 px-3 text-end font-bold">{t.actions}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFE7D4]">
                    {files.map((f) => {
                      const imgCount =
                        f.sample_image_count ?? (f.has_sample_image ? 1 : 0);
                      return (
                        <tr key={f.id} className="hover:bg-[#FCFBF7]">
                          <td className="py-3 px-3 font-bold text-[#5F4509]">{f.name}</td>
                          <td className="py-3 px-3">{f.category_name}</td>
                          <td className="py-3 px-3">
                            <StarPrice price={f.price} size="sm" tone="on-white" />
                          </td>
                          <td className="py-3 px-3 text-[#7A5B11]">
                            {f.has_exact_product_code
                              ? tr('Secured (Ready)', 'محمي (جاهز)')
                              : f.has_download_code
                              ? tr('Secured (Re-save for balance)', 'محمي (أعد الحفظ للشراء بالرصيد)')
                              : tr('Missing', 'غير محدد')}
                          </td>
                          <td className="py-3 px-3">
                            <span
                              className={
                                imgCount > 0
                                  ? 'text-emerald-700 font-semibold'
                                  : 'text-amber-700'
                              }
                            >
                              {imgCount > 0
                                ? `${imgCount} / 3 ${tr('Uploaded', 'تم الرفع')}`
                                : t.noSampleUploaded}
                            </span>
                          </td>
                          <td className="py-3 px-3">
                            <div className="flex flex-wrap items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedSampleCategoryId(f.category_id);
                                  setSelectedSampleFileId(f.id);
                                  clearSampleSlotUploads();
                                  setSection('samples');
                                }}
                                className="px-2.5 py-1.5 rounded bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-semibold whitespace-nowrap cursor-pointer"
                              >
                                {t.uploadSampleImage}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setFileModal({
                                    mode: 'edit',
                                    id: f.id,
                                    categoryId: f.category_id,
                                    name: f.name,
                                    price: f.price,
                                    downloadCode: '',
                                    downloadLink: f.download_link,
                                    existingSlots:
                                      f.sample_slots && f.sample_slots.length > 0
                                        ? f.sample_slots
                                        : f.has_sample_image
                                        ? [1]
                                        : [],
                                    pendingSlotFiles: {},
                                    pendingSlotPreviews: {},
                                    deletedSlots: [],
                                  })
                                }
                                className="px-2.5 py-1.5 rounded bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-semibold whitespace-nowrap cursor-pointer"
                              >
                                {t.editFile}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmDelete({
                                    kind: 'file',
                                    id: f.id,
                                    label: f.name,
                                  })
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-red-200 text-red-700 hover:bg-red-50 font-semibold cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>{t.deleteFile}</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ================= INDIVIDUAL PRODUCT SAMPLE MANAGEMENT ================= */}
          {section === 'samples' && (
            <div className="space-y-6">
              <div>
                <h1 className="font-display text-2xl font-bold text-[#7A5B11]">
                  {t.uploadSampleImage}
                </h1>
                <p className="mt-1 text-xs text-[#9A7B2C]">
                  {tr(
                    '1. Select a category → 2. View all products in that category → 3. Select a specific product → 4. Add, replace, or delete its individual sample.',
                    '1. اختر قسماً ← 2. اعرض جميع المنتجات في القسم ← 3. اختر منتجاً محدداً ← 4. أضف أو استبدل أو احذف صور المعاينة الخاصة به.'
                  )}
                </p>
              </div>

              {/* Step 1: Select Store Category */}
              <div className="bg-white border border-[#E8DFC8] rounded-xl p-5 space-y-3">
                <label className="block text-xs font-bold text-[#7A5B11]">
                  1. {t.selectCategory}
                </label>
                <div className="flex flex-wrap gap-2">
                  {categories.map((cat) => {
                    const active = selectedSampleCategoryId === cat.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => {
                          setSelectedSampleCategoryId(cat.id);
                          const firstInCat = files.find((f) => f.category_id === cat.id);
                          setSelectedSampleFileId(firstInCat ? firstInCat.id : 0);
                          clearSampleSlotUploads();
                        }}
                        className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#1D4ED8] text-white'
                            : 'border border-[#E8DFC8] text-[#7A5B11] hover:bg-[#FAF7F0]'
                        }`}
                      >
                        {cat.name} ({cat.file_count})
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Step 2 & 3: Products in Selected Category + Individual Sample Editor (Up to 3 Images) */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Product Selector List */}
                <div className="lg:col-span-5 bg-white border border-[#E8DFC8] rounded-xl p-4 space-y-3">
                  <h2 className="text-xs font-bold text-[#7A5B11]">
                    2. {tr('Select Product', 'اختر المنتج')} ({sampleCategoryFiles.length})
                  </h2>
                  {sampleCategoryFiles.length === 0 ? (
                    <p className="text-xs text-[#9A7B2C] py-6 text-center">
                      {tr('No products in this category.', 'لا توجد منتجات في هذا القسم.')}
                    </p>
                  ) : (
                    <div className="space-y-2 max-h-[480px] overflow-y-auto pe-1">
                      {sampleCategoryFiles.map((f) => {
                        const selected = selectedSampleFileId === f.id;
                        const count = f.sample_image_count ?? (f.has_sample_image ? 1 : 0);
                        return (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() => {
                              setSelectedSampleFileId(f.id);
                              clearSampleSlotUploads();
                            }}
                            className={`w-full text-start p-3 rounded-lg border transition-colors flex items-center justify-between gap-3 cursor-pointer ${
                              selected
                                ? 'bg-black border-[#D4AF37] text-[#ECD06F]'
                                : 'bg-white border-[#E8DFC8] text-[#5F4509] hover:bg-[#FAF7F0]'
                            }`}
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-bold truncate">{f.name}</p>
                              <div className="mt-1">
                                <StarPrice
                                  price={f.price}
                                  size="sm"
                                  tone={selected ? 'on-black' : 'on-white'}
                                />
                              </div>
                            </div>
                            <span
                              className={`text-[11px] font-semibold shrink-0 ${
                                count > 0
                                  ? selected
                                    ? 'text-emerald-400'
                                    : 'text-emerald-700'
                                  : selected
                                  ? 'text-amber-300'
                                  : 'text-amber-700'
                              }`}
                            >
                              {count > 0
                                ? `${count} / 3 ${tr('Images', 'صور')}`
                                : t.noSampleUploaded}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Step 4: Upload / Replace / Delete up to 3 Sample Images for Selected Product */}
                <div className="lg:col-span-7 space-y-5">
                  {!selectedSampleFile ? (
                    <div className="bg-white border border-[#E8DFC8] rounded-xl p-8 text-center text-xs text-[#9A7B2C]">
                      {tr(
                        'Select a product from the list to manage its sample images (up to 3).',
                        'اختر منتجاً من القائمة لإدارة صور المعاينة الخاصة به (حتى 3 صور).'
                      )}
                    </div>
                  ) : (
                    <form
                      onSubmit={handleUploadSample}
                      className="bg-white border border-[#E8DFC8] rounded-xl p-6 space-y-5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#EFE7D4]">
                        <div>
                          <p className="text-xs text-[#9A7B2C]">
                            {tr('Selected Product', 'المنتج المختار')} ·{' '}
                            {selectedSampleFile.category_name}
                          </p>
                          <h3 className="text-base font-bold text-[#7A5B11]">
                            {selectedSampleFile.name}
                          </h3>
                        </div>
                        <span
                          className={`text-xs font-bold ${
                            selectedSampleFile.has_sample_image
                              ? 'text-emerald-700'
                              : 'text-amber-700'
                          }`}
                        >
                          {selectedSampleFile.sample_image_count ??
                            (selectedSampleFile.has_sample_image ? 1 : 0)}{' '}
                          / 3 {tr('Sample Images Active', 'صور معاينة مفعّلة')}
                        </span>
                      </div>

                      {/* Multi-select quick picker (1 to 3 images at once) */}
                      <div className="p-3.5 rounded-xl bg-[#FCFBF7] border border-[#EFE7D4] space-y-2">
                        <label className="block text-xs font-bold text-[#7A5B11]">
                          {tr(
                            'Quick Multi-Select (Pick 1 to 3 Sample Images at once — 3rd image optional)',
                            'اختيار متعدد سريع (اختر من 1 إلى 3 صور معاً — الصورة الثالثة اختيارية)'
                          )}
                        </label>
                        <input
                          type="file"
                          multiple
                          accept="image/jpeg,image/png,image/webp,image/gif"
                          onChange={(e) => {
                            handleSampleSectionMultiPick(e.target.files);
                            e.target.value = '';
                          }}
                          className="w-full text-xs text-[#5F4509] file:me-3 file:py-1.5 file:px-3.5 file:rounded-lg file:border-0 file:bg-[#1D4ED8] file:text-white file:font-semibold hover:file:bg-[#1E40AF] cursor-pointer"
                        />
                      </div>

                      {/* 3 Individual Sample Slots with Previews, Replace & Delete */}
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                        {([1, 2, 3] as const).map((slot) => {
                          const existingSlots =
                            selectedSampleFile.sample_slots &&
                            selectedSampleFile.sample_slots.length > 0
                              ? selectedSampleFile.sample_slots
                              : selectedSampleFile.has_sample_image
                              ? [1]
                              : [];
                          const hasExisting = existingSlots.includes(slot);
                          const pendingPreview = slotPreviewUrls[slot];
                          return (
                            <div
                              key={slot}
                              className="border border-[#E8DFC8] rounded-xl p-3 bg-[#FCFBF7] flex flex-col justify-between gap-2.5"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-bold text-[#7A5B11]">
                                  {tr(`Sample ${slot}`, `صورة ${slot}`)}{' '}
                                  {slot === 3 ? tr('(Optional)', '(اختيارية)') : ''}
                                </span>
                                {pendingPreview ? (
                                  <span className="text-[10px] font-bold text-[#1D4ED8]">
                                    {tr('Ready to save', 'جاهزة للحفظ')}
                                  </span>
                                ) : hasExisting ? (
                                  <span className="text-[10px] font-bold text-emerald-700">
                                    {tr('Uploaded', 'مرفوعة')}
                                  </span>
                                ) : (
                                  <span className="text-[10px] text-[#9A7B2C]">
                                    {tr('Empty', 'فارغة')}
                                  </span>
                                )}
                              </div>

                              <div className="aspect-[4/3] rounded-lg bg-black/90 border border-[#292317] flex items-center justify-center overflow-hidden">
                                {pendingPreview ? (
                                  <img
                                    src={pendingPreview}
                                    alt={`New sample ${slot} preview`}
                                    className="w-full h-full object-contain"
                                  />
                                ) : hasExisting ? (
                                  <img
                                    src={`/api/admin/files/${selectedSampleFile.id}/sample-image?slot=${slot}&v=${sampleCacheBust}`}
                                    alt={`${selectedSampleFile.name} sample ${slot}`}
                                    referrerPolicy="no-referrer"
                                    className="w-full h-full object-contain"
                                  />
                                ) : (
                                  <span className="text-[11px] text-[#BFA043]/70">
                                    {tr('No Image', 'لا توجد صورة')}
                                  </span>
                                )}
                              </div>

                              <div className="space-y-1.5">
                                <label className="block w-full text-center py-1.5 px-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-[11px] font-semibold cursor-pointer">
                                  <span>
                                    {pendingPreview || hasExisting
                                      ? tr('Replace Image', 'استبدال الصورة')
                                      : tr('Choose Image', 'اختر صورة')}
                                  </span>
                                  <input
                                    type="file"
                                    accept="image/jpeg,image/png,image/webp,image/gif"
                                    onChange={(e) => {
                                      handleSampleSectionSlotPick(
                                        slot,
                                        e.target.files?.[0] || null
                                      );
                                      e.target.value = '';
                                    }}
                                    className="hidden"
                                  />
                                </label>

                                {pendingPreview ? (
                                  <button
                                    type="button"
                                    onClick={() => handleSampleSectionSlotPick(slot, null)}
                                    className="w-full py-1 px-2 rounded-lg border border-[#E8DFC8] text-[#7A5B11] hover:bg-white text-[11px] font-semibold cursor-pointer"
                                  >
                                    {tr('Cancel Selection', 'إلغاء الاختيار')}
                                  </button>
                                ) : hasExisting ? (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      setConfirmDelete({
                                        kind: 'sample',
                                        id: selectedSampleFile.id,
                                        slot,
                                        label: isAr
                                          ? `حذف صورة المعاينة ${slot} للمنتج "${selectedSampleFile.name}"؟ ستبقى الصور الأخرى والمنتج كما هي.`
                                          : `Delete Sample Image ${slot} for "${selectedSampleFile.name}"? Other images and the product will remain intact.`,
                                      })
                                    }
                                    className="w-full inline-flex items-center justify-center gap-1 py-1 px-2 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 text-[11px] font-semibold cursor-pointer"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                    <span>{tr(`Delete Image ${slot}`, `حذف صورة ${slot}`)}</span>
                                  </button>
                                ) : null}
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      <div className="flex flex-wrap items-center gap-3 pt-1">
                        <button
                          type="submit"
                          disabled={
                            uploadingSample || Object.keys(slotUploadFiles).length === 0
                          }
                          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 text-white text-sm font-semibold cursor-pointer"
                        >
                          <Upload className="w-4 h-4" />
                          <span>
                            {uploadingSample
                              ? t.submitting
                              : `${tr('Save Selected Sample Images', 'حفظ صور المعاينة المحددة')} (${Object.keys(slotUploadFiles).length})`}
                          </span>
                        </button>

                        {selectedSampleFile.has_sample_image === 1 && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              setConfirmDelete({
                                kind: 'sample',
                                id: selectedSampleFile.id,
                                label: isAr
                                  ? `حذف جميع صور المعاينة للمنتج "${selectedSampleFile.name}"؟ لن يتم حذف المنتج نفسه.`
                                  : `Delete ALL sample images for "${selectedSampleFile.name}"? The product itself will not be deleted.`,
                              })
                            }
                            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 text-xs font-semibold cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>{tr('Delete All Samples', 'حذف جميع العينات')}</span>
                          </button>
                        )}
                      </div>
                    </form>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ================= PACKAGE CODES MANAGEMENT ================= */}
          {section === 'package-codes' && <AdminPackageCodesPanel lang={lang} />}

          {/* ================= APP DOWNLOAD LINKS ================= */}
          {section === 'app-downloads' && (
            <div className="space-y-6 max-w-2xl">
              <div>
                <h1 className="font-display text-2xl font-bold text-[#7A5B11]">
                  {tr('App Download Links', 'روابط تحميل التطبيق')}
                </h1>
                <p className="mt-1 text-xs text-[#9A7B2C]">
                  {tr(
                    'Manage the Apple App Store and Android App download buttons shown directly below “Private Digital Cinema Archive” on the public login page. Each button appears automatically when enabled with a saved URL, and hides when empty or disabled.',
                    'إدارة أزرار تحميل تطبيق App Store و Android المعروضة أسفل شعار المنصة في الصفحة الرئيسية. يظهر كل زر تلقائياً عند تفعيله وحفظ الرابط الخاص به.'
                  )}
                </p>
              </div>

              <form
                onSubmit={handleSaveSettings}
                className="bg-white border border-[#E8DFC8] rounded-xl p-6 space-y-5"
              >
                {/* 1. Apple App Store URL + Toggle (Left Button) */}
                <div className="p-4 rounded-xl border border-[#EFE7D4] bg-[#FCFBF7] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="admin-apple-app-url"
                      className="text-xs font-bold text-[#7A5B11]"
                    >
                      {tr('Apple App Store URL (Left Button)', 'رابط متجر Apple App Store (الزر الأيسر)')}
                    </label>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={settingsForm.apple_app_enabled === '1'}
                      onClick={() =>
                        setSettingsForm((prev) => ({
                          ...prev,
                          apple_app_enabled:
                            prev.apple_app_enabled === '1' ? '0' : '1',
                        }))
                      }
                      className={`inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                        settingsForm.apple_app_enabled === '1'
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                          : 'bg-white text-[#9A7B2C] border-[#DFD2B2]'
                      }`}
                    >
                      <span
                        className={`w-2 h-2 rounded-full ${
                          settingsForm.apple_app_enabled === '1'
                            ? 'bg-emerald-600'
                            : 'bg-[#C7B484]'
                        }`}
                      />
                      <span>
                        {settingsForm.apple_app_enabled === '1'
                          ? tr('Enabled', 'مفعّل')
                          : tr('Disabled', 'معطّل')}
                      </span>
                    </button>
                  </div>
                  <input
                    id="admin-apple-app-url"
                    type="url"
                    value={settingsForm.apple_app_url}
                    onChange={(e) => {
                      const nextVal = e.target.value;
                      setSettingsForm((prev) => ({
                        ...prev,
                        apple_app_url: nextVal,
                        apple_app_enabled:
                          !prev.apple_app_url.trim() && nextVal.trim()
                            ? '1'
                            : prev.apple_app_enabled,
                      }));
                    }}
                    placeholder="https://apps.apple.com/app/..."
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                  />
                </div>

                {/* 2. Android Download URL + Toggle (Right Button) */}
                <div className="p-4 rounded-xl border border-[#EFE7D4] bg-[#FCFBF7] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="admin-android-app-url"
                      className="text-xs font-bold text-[#7A5B11]"
                    >
                      {tr('Android Download URL (Right Button)', 'رابط تحميل Android (الزر الأيمن)')}
                    </label>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={settingsForm.android_app_enabled === '1'}
                      onClick={() =>
                        setSettingsForm((prev) => ({
                          ...prev,
                          android_app_enabled:
                            prev.android_app_enabled === '1' ? '0' : '1',
                        }))
                      }
                      className={`inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                        settingsForm.android_app_enabled === '1'
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                          : 'bg-white text-[#9A7B2C] border-[#DFD2B2]'
                      }`}
                    >
                      <span
                        className={`w-2 h-2 rounded-full ${
                          settingsForm.android_app_enabled === '1'
                            ? 'bg-emerald-600'
                            : 'bg-[#C7B484]'
                        }`}
                      />
                      <span>
                        {settingsForm.android_app_enabled === '1'
                          ? tr('Enabled', 'مفعّل')
                          : tr('Disabled', 'معطّل')}
                      </span>
                    </button>
                  </div>
                  <input
                    id="admin-android-app-url"
                    type="url"
                    value={settingsForm.android_app_url}
                    onChange={(e) => {
                      const nextVal = e.target.value;
                      setSettingsForm((prev) => ({
                        ...prev,
                        android_app_url: nextVal,
                        android_app_enabled:
                          !prev.android_app_url.trim() && nextVal.trim()
                            ? '1'
                            : prev.android_app_enabled,
                      }));
                    }}
                    placeholder="https://play.google.com/store/apps/details?id=... or https://..."
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                  />
                </div>

                {/* Live Login Page Button Preview */}
                <div className="p-4 rounded-xl border border-[#E8DFC8] bg-white space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#8C6D1F]">
                    <span className="font-bold text-[#7A5B11]">
                      {tr('Login Page Preview', 'معاينة أزرار الصفحة الرئيسية')}
                    </span>
                    <span>
                      App Store:{' '}
                      <strong>
                        {settingsForm.apple_app_enabled === '1' &&
                        settingsForm.apple_app_url.trim()
                          ? tr('Visible', 'ظاهر')
                          : tr('Hidden', 'مخفي')}
                      </strong>{' '}
                      · Android App:{' '}
                      <strong>
                        {settingsForm.android_app_enabled === '1' &&
                        settingsForm.android_app_url.trim()
                          ? tr('Visible', 'ظاهر')
                          : tr('Hidden', 'مخفي')}
                      </strong>
                    </span>
                  </div>

                  {(settingsForm.apple_app_enabled === '1' &&
                    settingsForm.apple_app_url.trim()) ||
                  (settingsForm.android_app_enabled === '1' &&
                    settingsForm.android_app_url.trim()) ? (
                    <div
                      dir="ltr"
                      className="pt-1 flex items-center justify-center gap-2 flex-nowrap"
                    >
                      {settingsForm.apple_app_enabled === '1' &&
                        settingsForm.apple_app_url.trim() && (
                          <span className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#D9C698] bg-[#FCFBF7] text-[#6B4F0E] text-xs font-semibold">
                            <svg
                              viewBox="0 0 24 24"
                              fill="currentColor"
                              aria-hidden="true"
                              className="w-3.5 h-3.5 shrink-0"
                            >
                              <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M15.97 6.33c.64-.78 1.08-1.86.96-2.94-.93.04-2.05.62-2.71 1.4-.58.68-1.1 1.79-.96 2.84 1.04.08 2.07-.52 2.71-1.3z" />
                            </svg>
                            <span>App Store</span>
                          </span>
                        )}
                      {settingsForm.android_app_enabled === '1' &&
                        settingsForm.android_app_url.trim() && (
                          <span className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#D9C698] bg-[#FCFBF7] text-[#6B4F0E] text-xs font-semibold">
                            <svg
                              viewBox="0 0 24 24"
                              fill="currentColor"
                              aria-hidden="true"
                              className="w-3.5 h-3.5 shrink-0"
                            >
                              <path d="M17.6 9.48l1.84-3.18c.16-.31.04-.69-.26-.85-.29-.15-.65-.06-.83.22l-1.88 3.24a11.463 11.463 0 0 0-8.94 0L5.65 5.67c-.19-.29-.58-.38-.87-.2-.28.18-.37.54-.22.83L6.4 9.48A10.78 10.78 0 0 0 1 18h22a10.78 10.78 0 0 0-5.4-8.52zM7 15.25a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5zm10 0a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5z" />
                            </svg>
                            <span>Android App</span>
                          </span>
                        )}
                    </div>
                  ) : (
                    <p className="text-[11px] text-[#9A7B2C]">
                      {tr(
                        'Enter an Apple App Store URL or Android Download URL above and click Save Changes to display the compact download buttons on the login page.',
                        'أدخل رابط متجر Apple أو Android أعلاه واضغط على حفظ التغييرات لإظهار أزرار التحميل في الصفحة الرئيسية.'
                      )}
                    </p>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 text-white text-sm font-semibold cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{t.saveChanges}</span>
                </button>
              </form>
            </div>
          )}

          {/* ================= SETTINGS ================= */}
          {section === 'settings' && (
            <div className="space-y-6 max-w-2xl">
              <h1 className="font-display text-2xl font-bold text-[#7A5B11]">
                {tr('VIP STORE & GENERAL SETTINGS', 'إعدادات متجر VIP والإعدادات العامة')}
              </h1>

              <form
                onSubmit={handleSaveSettings}
                className="bg-white border border-[#E8DFC8] rounded-xl p-6 space-y-5"
              >
                <div className="p-4 rounded-xl border border-[#D4AF37]/60 bg-[#FCFBF7] space-y-4">
                  <div className="text-xs font-bold uppercase tracking-wider text-[#7A5B11]">
                    {tr(
                      'VIP ACCESS CODE REQUEST & BOT REDIRECT CONTROLS',
                      'إعدادات زر طلب رمز دخول VIP والتوجيه إلى البوت'
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="flex items-center gap-2.5 p-3 rounded-lg border border-[#E8DFC8] bg-white text-xs font-semibold text-[#5F4509] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={settingsForm.vip_request_button_enabled !== '0'}
                        onChange={(e) =>
                          setSettingsForm((prev) => ({
                            ...prev,
                            vip_request_button_enabled: e.target.checked ? '1' : '0',
                          }))
                        }
                        className="w-4 h-4 accent-[#1D4ED8]"
                      />
                      <span>
                        {tr(
                          'Enable VIP Access-Code Request Button',
                          'تفعيل زر طلب رمز دخول VIP'
                        )}
                      </span>
                    </label>

                    <label className="flex items-center gap-2.5 p-3 rounded-lg border border-[#E8DFC8] bg-white text-xs font-semibold text-[#5F4509] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={settingsForm.vip_bot_redirect_enabled !== '0'}
                        onChange={(e) =>
                          setSettingsForm((prev) => ({
                            ...prev,
                            vip_bot_redirect_enabled: e.target.checked ? '1' : '0',
                          }))
                        }
                        className="w-4 h-4 accent-[#1D4ED8]"
                      />
                      <span>
                        {tr(
                          'Enable Telegram Bot Redirect',
                          'تفعيل التوجيه إلى بوت تيليجرام'
                        )}
                      </span>
                    </label>
                  </div>

                  <div>
                    <label
                      htmlFor="admin-vip-bot-url"
                      className="block text-xs font-semibold text-[#7A5B11] mb-1.5"
                    >
                      {tr(
                        'Configured Telegram Bot URL',
                        'رابط بوت تيليجرام المخصص لطلبات VIP'
                      )}
                    </label>
                    <input
                      id="admin-vip-bot-url"
                      type="url"
                      value={settingsForm.vip_bot_url || ''}
                      onChange={(e) =>
                        setSettingsForm((prev) => ({
                          ...prev,
                          vip_bot_url: e.target.value,
                        }))
                      }
                      placeholder="https://t.me/your_purchase_bot"
                      className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                    />
                    <p className="mt-1 text-[11px] text-[#9A7B2C]">
                      {tr(
                        'When bot redirect is enabled, clicking the VIP access-code request button opens this Telegram bot link directly.',
                        'عند تفعيل التوجيه، يؤدي النقر على زر طلب رمز VIP إلى فتح رابط البوت هذا مباشرة.'
                      )}
                    </p>
                  </div>

                  <div>
                    <label
                      htmlFor="admin-vip-bot-disabled-msg"
                      className="block text-xs font-semibold text-[#7A5B11] mb-1.5"
                    >
                      {tr(
                        'Disabled Bot Message (shown when redirect is OFF)',
                        'الرسالة الظاهرة عند تعطيل التوجيه للبوت'
                      )}
                    </label>
                    <input
                      id="admin-vip-bot-disabled-msg"
                      type="text"
                      maxLength={300}
                      value={settingsForm.vip_bot_disabled_message || ''}
                      onChange={(e) =>
                        setSettingsForm((prev) => ({
                          ...prev,
                          vip_bot_disabled_message: e.target.value,
                        }))
                      }
                      placeholder="VIP code requests are temporarily unavailable."
                      className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                    />
                  </div>
                </div>

                <div className="p-4 rounded-xl border border-[#D4AF37]/60 bg-[#FCFBF7] space-y-2.5">
                  <div className="text-xs font-bold uppercase tracking-wider text-[#7A5B11]">
                    {tr('VIP STORE SETTINGS', 'إعدادات متجر VIP')}
                  </div>
                  <label
                    htmlFor="admin-vip-support-url"
                    className="block text-xs font-semibold text-[#7A5B11]"
                  >
                    {tr(
                      'VIP Support Contact URL (fallback / general support button)',
                      'رابط دعم متجر VIP (الرابط الاحتياطي / الدعم العام)'
                    )}
                  </label>
                  <input
                    id="admin-vip-support-url"
                    type="url"
                    value={settingsForm.vip_support_contact_url || ''}
                    onChange={(e) =>
                      setSettingsForm((prev) => ({
                        ...prev,
                        vip_support_contact_url: e.target.value,
                      }))
                    }
                    placeholder="https://t.me/your_vip_support or https://wa.me/15551234567"
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                  />
                  <p className="text-[11px] text-[#9A7B2C]">
                    {tr(
                      'Used as the support contact link on activation & login screens and as fallback if Telegram Bot URL above is empty.',
                      'يُستخدم كرابط دعم في شاشات التفعيل وتسجيل الدخول وكاحتياطي إذا كان رابط البوت أعلاه فارغاً.'
                    )}
                  </p>
                </div>

                {(
                  [
                    [
                      'payment_url',
                      tr('Payment URL (External Store Payment Link)', 'رابط الدفع (رابط الدفع الخارجي للمتجر)'),
                      'https://t.me/...',
                    ],
                    ['telegram_link', t.telegramLink, 'https://t.me/...'],
                    ['whatsapp_link', t.whatsappLink, 'https://wa.me/...'],
                    ['support_link', t.supportLink, 'https://t.me/...'],
                    ['instagram_link', t.instagramLink, 'https://instagram.com/...'],
                    ['twitter_link', t.twitterLink, 'https://x.com/...'],
                    ['youtube_link', t.youtubeLink, 'https://youtube.com/...'],
                  ] as const
                ).map(([key, label, placeholder]) => (
                  <div key={key}>
                    <label className="block text-xs font-semibold text-[#7A5B11] mb-1.5">
                      {label}
                    </label>
                    <input
                      type="url"
                      value={settingsForm[key]}
                      onChange={(e) =>
                        setSettingsForm((prev) => ({ ...prev, [key]: e.target.value }))
                      }
                      placeholder={placeholder}
                      className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                    />
                  </div>
                ))}

                <div>
                  <label className="block text-xs font-semibold text-[#7A5B11] mb-1.5">
                    {t.storeContactInfo}
                  </label>
                  <textarea
                    rows={3}
                    value={settingsForm.store_contact_info}
                    onChange={(e) =>
                      setSettingsForm((prev) => ({
                        ...prev,
                        store_contact_info: e.target.value,
                      }))
                    }
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                  />
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 text-white text-sm font-semibold cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{t.saveChanges}</span>
                </button>
              </form>
            </div>
          )}

          {/* ================= ADMIN ACCOUNT SETTINGS ================= */}
          {section === 'admin-account' && (
            <div className="space-y-6 max-w-4xl">
              <div>
                <h1 className="font-display text-2xl font-bold text-[#7A5B11]">
                  {tr('ADMIN ACCOUNT SETTINGS & SECURITY', 'إعدادات حساب المدير والأمان')}
                </h1>
                <p className="mt-1 text-xs text-[#9A7B2C]">
                  {tr(
                    'Manage administrator credentials, Two-Factor Authentication (TOTP), sensitive-action session verification, and recent security audit logs.',
                    'إدارة بيانات دخول المدير والتحقق بخطوتين (TOTP) وتأكيد الجلسة للعمليات الحساسة وسجلات التدقيق الأمني.'
                  )}
                </p>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <form
                  onSubmit={handleSaveAdminAccount}
                  className="bg-white border border-[#E8DFC8] rounded-xl p-6 space-y-4"
                >
                  <div className="flex items-center gap-2 border-b border-[#EFE7D4] pb-3">
                    <UserCog className="w-4 h-4 text-[#C69316]" />
                    <h2 className="text-sm font-bold text-[#7A5B11]">
                      {tr('Administrator Credentials', 'بيانات دخول المدير')}
                    </h2>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#7A5B11] mb-1.5">
                      {t.currentPassword} ({tr('Required', 'مطلوب')})
                    </label>
                    <div className="relative">
                      <input
                        type={showAdminPwds ? 'text' : 'password'}
                        required
                        autoCapitalize="none"
                        autoCorrect="off"
                        value={adminCurrentPwd}
                        onChange={(e) => setAdminCurrentPwd(e.target.value)}
                        placeholder={tr('Enter current admin password', 'أدخل كلمة مرور المدير الحالية')}
                        className="w-full ps-3.5 pe-10 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowAdminPwds((v) => !v)}
                        aria-label={showAdminPwds ? tr('Hide passwords', 'إخفاء') : tr('Show passwords', 'إظهار')}
                        className="absolute top-1/2 -translate-y-1/2 end-3 text-[#A68942] hover:text-[#7A5B11] cursor-pointer"
                      >
                        {showAdminPwds ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#7A5B11] mb-1.5">
                      {tr(
                        'Admin Username (English letters, case-insensitive)',
                        'اسم مستخدم المدير (أحرف إنجليزية، غير حساس لحالة الأحرف)'
                      )}
                    </label>
                    <input
                      type="text"
                      required
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      value={adminNewUsername}
                      onChange={(e) => setAdminNewUsername(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#7A5B11] mb-1.5">
                      {t.newPassword}{' '}
                      {tr('(Optional — leave blank to keep current)', '(اختياري — اتركه فارغاً للإبقاء على الحالية)')}
                    </label>
                    <input
                      type={showAdminPwds ? 'text' : 'password'}
                      minLength={6}
                      autoCapitalize="none"
                      autoCorrect="off"
                      value={adminNewPwd}
                      onChange={(e) => setAdminNewPwd(e.target.value)}
                      placeholder={tr('Enter new password (case-sensitive)', 'أدخل كلمة المرور الجديدة')}
                      className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#7A5B11] mb-1.5">
                      {t.confirmNewPassword}
                    </label>
                    <input
                      type={showAdminPwds ? 'text' : 'password'}
                      minLength={6}
                      required={Boolean(adminNewPwd)}
                      autoCapitalize="none"
                      autoCorrect="off"
                      value={adminConfirmPwd}
                      onChange={(e) => setAdminConfirmPwd(e.target.value)}
                      placeholder={tr('Confirm new password', 'تأكيد كلمة المرور الجديدة')}
                      className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                    />
                  </div>

                  {twoFactorEnabled && Boolean(adminNewPwd) && (
                    <div>
                      <label className="block text-xs font-semibold text-[#7A5B11] mb-1.5">
                        {tr('2FA Code (Required to change password)', 'رمز التحقق بخطوتين (مطلوب لتغيير كلمة المرور)')}
                      </label>
                      <input
                        type="text"
                        required
                        autoComplete="one-time-code"
                        value={adminAccountTotp}
                        onChange={(e) => setAdminAccountTotp(e.target.value)}
                        placeholder={tr('6-digit authenticator code', 'رمز من 6 أرقام')}
                        className="w-full px-3.5 py-2.5 text-sm font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                      />
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={busy}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 text-white text-sm font-semibold cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>{t.saveChanges}</span>
                  </button>
                </form>

                {/* Two-Factor Authentication + Session Re-auth */}
                <div className="space-y-6">
                  <div className="bg-white border border-[#E8DFC8] rounded-xl p-6 space-y-4">
                    <div className="flex items-center justify-between gap-2 border-b border-[#EFE7D4] pb-3">
                      <div className="flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-[#C69316]" />
                        <h2 className="text-sm font-bold text-[#7A5B11]">
                          {tr('Two-Factor Authentication (TOTP)', 'المصادقة الثنائية (TOTP)')}
                        </h2>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                          twoFactorEnabled
                            ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                            : 'bg-amber-50 text-amber-800 border border-amber-200'
                        }`}
                      >
                        {twoFactorEnabled ? tr('ENABLED', 'مفعّلة') : tr('NOT ENABLED', 'غير مفعّلة')}
                      </span>
                    </div>

                    {!twoFactorEnabled && !twoFactorSetup && (
                      <div className="space-y-3">
                        <p className="text-xs text-[#9A7B2C]">
                          {tr(
                            'Protect your administrator dashboard with an authenticator app (Google Authenticator, 1Password, or Authy). One-time recovery codes are issued when enabled.',
                            'احمِ لوحة تحكم المدير بتطبيق المصادقة (Google Authenticator أو 1Password أو Authy). يتم إصدار رموز استرداد لمرة واحدة عند التفعيل.'
                          )}
                        </p>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={handleStart2faSetup}
                          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                        >
                          <KeyRound className="w-3.5 h-3.5" />
                          <span>{tr('Set Up 2FA Authenticator', 'إعداد تطبيق المصادقة 2FA')}</span>
                        </button>
                      </div>
                    )}

                    {!twoFactorEnabled && twoFactorSetup && (
                      <form onSubmit={handleEnable2fa} className="space-y-3">
                        <div className="p-3 rounded-lg bg-[#FCFBF7] border border-[#E8DFC8] space-y-2">
                          <p className="text-[11px] font-bold text-[#7A5B11]">
                            {tr(
                              '1. Add this Setup Key to your Authenticator App',
                              '1. أضف مفتاح الإعداد هذا إلى تطبيق المصادقة'
                            )}
                          </p>
                          <div className="flex items-center justify-between gap-2 bg-white border border-[#DFD2B2] rounded px-2.5 py-1.5">
                            <code className="text-xs font-mono-tabular font-bold text-[#5F4509] break-all">
                              {twoFactorSetup.secret}
                            </code>
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await navigator.clipboard.writeText(twoFactorSetup.secret);
                                } catch {
                                  // ignore clipboard fallback failure
                                }
                                setCopied2faKey(true);
                                window.setTimeout(() => setCopied2faKey(false), 2000);
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#DFD2B2] text-[10px] font-semibold text-[#7A5B11] shrink-0 cursor-pointer"
                            >
                              {copied2faKey ? (
                                <>
                                  <Check className="w-3 h-3 text-emerald-700" />
                                  <span>{tr('Copied', 'تم النسخ')}</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3" />
                                  <span>{tr('Copy', 'نسخ')}</span>
                                </>
                              )}
                            </button>
                          </div>
                          <p className="text-[10px] text-[#9A7B2C] break-all">
                            URI: <span className="font-mono-tabular">{twoFactorSetup.otpauthUri}</span>
                          </p>
                        </div>

                        <div>
                          <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                            {tr('2. Confirm Current Admin Password', '2. تأكيد كلمة مرور المدير الحالية')}
                          </label>
                          <input
                            type="password"
                            required
                            value={enable2faPwd}
                            onChange={(e) => setEnable2faPwd(e.target.value)}
                            className="w-full px-3 py-2 text-xs bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                          />
                        </div>

                        <div>
                          <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                            {tr('3. Enter 6-Digit Authenticator Code', '3. أدخل رمز التطبيق المكون من 6 أرقام')}
                          </label>
                          <input
                            type="text"
                            required
                            autoComplete="one-time-code"
                            placeholder="123456"
                            value={enable2faCode}
                            onChange={(e) => setEnable2faCode(e.target.value)}
                            className="w-full px-3 py-2 text-xs font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                          />
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="submit"
                            disabled={busy}
                            className="px-4 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold cursor-pointer"
                          >
                            {tr('Verify & Enable 2FA', 'تحقق وفعّل 2FA')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setTwoFactorSetup(null)}
                            className="px-3 py-2 rounded-lg border border-[#E8DFC8] text-[#7A5B11] text-xs font-semibold cursor-pointer"
                          >
                            {t.cancel}
                          </button>
                        </div>
                      </form>
                    )}

                    {generatedRecoveryCodes && (
                      <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-300 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-amber-900">
                            {tr('Save Your One-Time Recovery Codes Now', 'احفظ رموز الاسترداد لمرة واحدة الآن')}
                          </span>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await navigator.clipboard.writeText(
                                  generatedRecoveryCodes.join('\n')
                                );
                                notify('ok', tr('Recovery codes copied to clipboard.', 'تم نسخ رموز الاسترداد.'));
                              } catch {
                                // ignore
                              }
                            }}
                            className="px-2 py-1 rounded bg-white border border-amber-300 text-[10px] font-bold text-amber-900 cursor-pointer"
                          >
                            {tr('Copy All', 'نسخ الكل')}
                          </button>
                        </div>
                        <div className="grid grid-cols-2 gap-1.5 font-mono-tabular text-xs text-amber-950">
                          {generatedRecoveryCodes.map((c) => (
                            <div
                              key={c}
                              className="px-2 py-1 rounded bg-white border border-amber-200 text-center"
                            >
                              {c}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {twoFactorEnabled && (
                      <form onSubmit={handleDisable2fa} className="space-y-3">
                        <p className="text-xs text-[#9A7B2C]">
                          {tr('2FA is active. Remaining unused recovery codes:', 'المصادقة الثنائية نشطة. رموز الاسترداد المتبقية:')}{' '}
                          <strong className="font-mono-tabular text-[#7A5B11]">
                            {recoveryCodesRemaining}
                          </strong>
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <input
                            type="password"
                            required
                            placeholder={tr('Current password', 'كلمة المرور الحالية')}
                            value={disable2faPwd}
                            onChange={(e) => setDisable2faPwd(e.target.value)}
                            className="px-3 py-2 text-xs bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                          />
                          <input
                            type="text"
                            required
                            placeholder={tr('6-digit or recovery code', 'رمز من 6 أرقام أو رمز استرداد')}
                            value={disable2faCode}
                            onChange={(e) => setDisable2faCode(e.target.value)}
                            className="px-3 py-2 text-xs font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={busy}
                          className="px-3.5 py-2 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 text-xs font-semibold cursor-pointer"
                        >
                          {tr('Disable 2FA', 'تعطيل 2FA')}
                        </button>
                      </form>
                    )}
                  </div>

                  {/* Sensitive-Action Session Re-authentication */}
                  <form
                    onSubmit={handleVerifyReauth}
                    className="bg-white border border-[#E8DFC8] rounded-xl p-6 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2 border-b border-[#EFE7D4] pb-2.5">
                      <div className="flex items-center gap-2">
                        <Lock className="w-4 h-4 text-[#C69316]" />
                        <h2 className="text-sm font-bold text-[#7A5B11]">
                          {tr('Sensitive Action Unlock (15 min)', 'فتح العمليات الحساسة (15 دقيقة)')}
                        </h2>
                      </div>
                      {reauthConfirmedAt && (
                        <span className="text-[10px] font-semibold text-emerald-700">
                          {tr('Unlocked', 'تم الفتح')} {new Date(reauthConfirmedAt).toLocaleTimeString()}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-[#9A7B2C]">
                      {tr(
                        'Re-verify your identity to unlock Delivery Bot token updates, balance/points adjustments, and ad reward settings if your session is older than 15 minutes.',
                        'أعد التحقق من هويتك لتحديث رمز بوت التسليم وتعديل الأرصدة/النقاط وإعدادات مكافآت الإعلانات إذا مضى أكثر من 15 دقيقة على جلستك.'
                      )}
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <input
                        type="password"
                        required
                        placeholder={tr('Current admin password', 'كلمة مرور المدير الحالية')}
                        value={reauthPwd}
                        onChange={(e) => setReauthPwd(e.target.value)}
                        className="px-3 py-2 text-xs bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                      />
                      {twoFactorEnabled && (
                        <input
                          type="text"
                          required
                          placeholder={tr('2FA code', 'رمز 2FA')}
                          value={reauthTotp}
                          onChange={(e) => setReauthTotp(e.target.value)}
                          className="px-3 py-2 text-xs font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                        />
                      )}
                    </div>
                    <button
                      type="submit"
                      disabled={busy}
                      className="px-4 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold cursor-pointer"
                    >
                      {tr('Verify Session Now', 'تحقق من الجلسة الآن')}
                    </button>
                  </form>
                </div>
              </div>

              {/* Security & Admin Audit Logs */}
              <div className="bg-white border border-[#E8DFC8] rounded-xl p-6 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-[#7A5B11]">
                      {tr('Recent Administrator Audit & Security Events', 'أحدث سجلات تدقيق المدير والأحداث الأمنية')}
                    </h2>
                    <p className="text-xs text-[#9A7B2C]">
                      {tr(
                        'Tracks privileged changes, lockouts, bot token updates, and manual adjustments.',
                        'يتتبع التغييرات الحساسة وحالات الحظر وتحديثات رمز البوت والتعديلات اليدوية.'
                      )}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={securityLogsLoading}
                    onClick={() => void loadAdminSecurityState()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#DFD2B2] text-xs font-semibold text-[#7A5B11] hover:bg-[#FAF7F0] cursor-pointer"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${securityLogsLoading ? 'animate-spin' : ''}`}
                    />
                    <span>{tr('Refresh', 'تحديث')}</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="border border-[#E8DFC8] rounded-lg overflow-hidden">
                    <div className="bg-[#FAF7F0] px-3 py-2 border-b border-[#E8DFC8] text-xs font-bold text-[#7A5B11]">
                      {tr('Admin Audit Trail', 'سجل تدقيق المدير')} ({auditLogs.length})
                    </div>
                    <div className="max-h-64 overflow-y-auto divide-y divide-[#EFE7D4]">
                      {auditLogs.length === 0 ? (
                        <p className="p-3 text-xs text-[#9A7B2C]">
                          {tr('No audit entries recorded yet.', 'لا توجد سجلات تدقيق بعد.')}
                        </p>
                      ) : (
                        auditLogs.slice(0, 25).map((log) => (
                          <div key={log.id} className="p-2.5 text-xs space-y-0.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono-tabular font-bold text-[#7A5B11]">
                                {log.action}
                              </span>
                              <span className="text-[10px] text-[#A68942] font-mono-tabular">
                                {new Date(log.created_at).toLocaleString()}
                              </span>
                            </div>
                            {log.details && <p className="text-[#5F4509]">{log.details}</p>}
                            <p className="text-[10px] text-[#9A7B2C] font-mono-tabular">
                              {log.admin_username || 'admin'} · {log.ip_address || '—'}
                            </p>
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  <div className="border border-[#E8DFC8] rounded-lg overflow-hidden">
                    <div className="bg-[#FAF7F0] px-3 py-2 border-b border-[#E8DFC8] text-xs font-bold text-[#7A5B11]">
                      {tr('Security Events', 'الأحداث الأمنية')} ({securityEvents.length})
                    </div>
                    <div className="max-h-64 overflow-y-auto divide-y divide-[#EFE7D4]">
                      {securityEvents.length === 0 ? (
                        <p className="p-3 text-xs text-[#9A7B2C]">
                          {tr('No security events recorded yet.', 'لا توجد أحداث أمنية مسجلة بعد.')}
                        </p>
                      ) : (
                        securityEvents.slice(0, 25).map((ev) => (
                          <div key={ev.id} className="p-2.5 text-xs space-y-0.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono-tabular font-bold text-[#7A5B11]">
                                [{ev.severity.toUpperCase()}] {ev.event_type}
                              </span>
                              <span className="text-[10px] text-[#A68942] font-mono-tabular">
                                {new Date(ev.created_at).toLocaleString()}
                              </span>
                            </div>
                            {ev.details && <p className="text-[#5F4509]">{ev.details}</p>}
                            <p className="text-[10px] text-[#9A7B2C] font-mono-tabular">
                              {ev.actor_identifier || ev.actor_type || 'anonymous'} ·{' '}
                              {ev.ip_address || '—'}
                            </p>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
          {/* ================= BALANCE & TOP-UP MANAGEMENT ================= */}
          {section === 'topup-packages' && <AdminTopupPackagesPanel lang={lang} />}
          {section === 'topup-requests' && <AdminTopupRequestsPanel lang={lang} />}
          {section === 'balance-history' && <AdminBalanceHistoryPanel users={users} lang={lang} />}

          {/* ================= DELIVERY BOT SETTINGS ================= */}
          {section === 'delivery-bot' && <AdminDeliveryBotPanel lang={lang} />}

          {/* ================= TELEGRAM BOT PACKAGE PURCHASE ================= */}
          {section === 'bot-purchase-settings' && (
            <AdminBotPurchasePanel mode="settings" lang={lang} />
          )}
          {section === 'bot-purchase-orders' && (
            <AdminBotPurchasePanel mode="orders" lang={lang} />
          )}

          {/* ================= GET FREE MANAGEMENT ================= */}
          {section === 'get-free' && <AdminGetFreePanel lang={lang} />}

          {/* ================= FREE STORE POINTS MANAGEMENT ================= */}
          {section === 'free-points-management' && <AdminFreePointsPanel lang={lang} />}

          {/* ================= DEVICE & REFERRAL FRAUD PROTECTION ================= */}
          {section === 'fraud-protection' && <AdminFraudProtectionPanel lang={lang} />}
        </main>
      </div>

      {/* ================= MODALS ================= */}

      {/* User Details Modal */}
      {detailUser && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E8DFC8] rounded-xl w-full max-w-md p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-[#7A5B11]">{detailUser.username}</h3>
              <button
                type="button"
                onClick={() => setDetailUser(null)}
                className="p-1 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <dl className="space-y-2 text-xs">
              <div className="flex justify-between gap-2 py-1.5 border-b border-[#EFE7D4]">
                <dt className="text-[#A68942]">
                  {tr('7-Digit User ID', 'معرف المستخدم (7 أرقام)')}
                </dt>
                <dd className="font-mono-tabular font-bold text-[#7A5B11]">
                  {detailUser.user_code}
                </dd>
              </div>
              <div className="flex justify-between gap-2 py-1.5 border-b border-[#EFE7D4]">
                <dt className="text-[#A68942]">{t.contactType}</dt>
                <dd className="font-semibold uppercase">{detailUser.contact_type}</dd>
              </div>
              <div className="flex justify-between gap-2 py-1.5 border-b border-[#EFE7D4]">
                <dt className="text-[#A68942]">{t.contactValue}</dt>
                <dd className="font-mono-tabular font-semibold">{detailUser.contact_value}</dd>
              </div>
              <div className="flex justify-between gap-2 py-1.5 border-b border-[#EFE7D4]">
                <dt className="text-[#A68942]">{t.passwordStatus}</dt>
                <dd className="font-semibold">{detailUser.password_status}</dd>
              </div>
              <div className="flex justify-between gap-2 py-1.5 border-b border-[#EFE7D4]">
                <dt className="text-[#A68942]">{t.accessCode}</dt>
                <dd className="font-mono-tabular font-bold">
                  {detailUser.access_code || '—'}
                  {detailUser.access_code && detailUser.access_code_used === 1
                    ? tr(' (Used)', ' (مستخدم)')
                    : ''}
                </dd>
              </div>
              <div className="flex justify-between gap-2 py-1.5 border-b border-[#EFE7D4]">
                <dt className="text-[#A68942]">
                  {tr('Account Stage / Status', 'مرحلة / حالة الحساب')}
                </dt>
                <dd className="font-semibold uppercase">
                  {detailUser.account_stage} · {detailUser.status}
                </dd>
              </div>
              <div className="flex justify-between gap-2 py-1.5 border-b border-[#EFE7D4]">
                <dt className="text-[#A68942]">
                  {tr('Failed Login Attempts', 'محاولات الدخول الفاشلة')}
                </dt>
                <dd className="font-mono-tabular font-bold">
                  {detailUser.login_failed_attempts} / 5
                </dd>
              </div>
              <div className="flex justify-between gap-2 py-1.5 border-b border-[#EFE7D4]">
                <dt className="text-[#A68942]">
                  {tr('Failed Download Attempts', 'محاولات التنزيل الفاشلة')}
                </dt>
                <dd className="font-mono-tabular font-bold">{detailUser.failed_attempts} / 5</dd>
              </div>
              <div className="flex justify-between gap-2 py-1.5 border-b border-[#EFE7D4]">
                <dt className="text-[#A68942]">{tr('Activated At', 'تاريخ التفعيل')}</dt>
                <dd className="font-mono-tabular">
                  {detailUser.activated_at
                    ? new Date(detailUser.activated_at).toLocaleString()
                    : '—'}
                </dd>
              </div>
              <div className="flex justify-between gap-2 py-1.5 border-b border-[#EFE7D4]">
                <dt className="text-[#A68942]">{t.lastLogin}</dt>
                <dd className="font-mono-tabular">
                  {detailUser.last_login
                    ? new Date(detailUser.last_login).toLocaleString()
                    : '—'}
                </dd>
              </div>
              <div className="flex justify-between gap-2 py-1.5">
                <dt className="text-[#A68942]">{t.registrationDate}</dt>
                <dd className="font-mono-tabular">
                  {new Date(detailUser.created_at).toLocaleString()}
                </dd>
              </div>
            </dl>
            <button
              type="button"
              onClick={() => setDetailUser(null)}
              className="w-full py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-sm font-semibold cursor-pointer"
            >
              {t.close}
            </button>
          </div>
        </div>
      )}

      {/* Reset User Password Modal */}
      {resetPwdUser && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E8DFC8] rounded-xl w-full max-w-md p-6 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold text-[#7A5B11]">
                {t.resetPassword} · {resetPwdUser.username} ({resetPwdUser.user_code})
              </h3>
              <button
                type="button"
                onClick={() => setResetPwdUser(null)}
                className="p-1 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleResetUserPassword} className="space-y-4">
              <input
                type="password"
                required
                minLength={6}
                value={resetPwdValue}
                onChange={(e) => setResetPwdValue(e.target.value)}
                placeholder={t.newPassword}
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
              />
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={busy}
                  className="flex-1 py-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-sm font-semibold cursor-pointer"
                >
                  {t.saveChanges}
                </button>
                <button
                  type="button"
                  onClick={() => setResetPwdUser(null)}
                  className="px-4 py-2.5 rounded-lg border border-[#E8DFC8] text-[#7A5B11] text-sm font-semibold cursor-pointer"
                >
                  {t.cancel}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add User Modal */}
      {showAddUser && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E8DFC8] rounded-xl w-full max-w-md p-6 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold text-[#7A5B11]">{t.addUser}</h3>
              <button
                type="button"
                onClick={() => setShowAddUser(false)}
                className="p-1 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreateUser} className="space-y-3.5">
              <input
                type="text"
                required
                value={newUserForm.username}
                onChange={(e) =>
                  setNewUserForm((p) => ({ ...p, username: e.target.value }))
                }
                placeholder={t.username}
                className="w-full px-3.5 py-2 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
              />
              <select
                value={newUserForm.contactType}
                onChange={(e) =>
                  setNewUserForm((p) => ({
                    ...p,
                    contactType: e.target.value as ContactType,
                  }))
                }
                className="w-full px-3.5 py-2 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
              >
                <option value="telegram">{t.telegramUsername}</option>
                <option value="whatsapp">{t.whatsappNumber}</option>
                <option value="email">{tr('Email', 'البريد الإلكتروني')}</option>
              </select>
              <input
                type={newUserForm.contactType === 'email' ? 'email' : 'text'}
                required
                value={newUserForm.contactValue}
                onChange={(e) =>
                  setNewUserForm((p) => ({ ...p, contactValue: e.target.value }))
                }
                placeholder={
                  newUserForm.contactType === 'telegram'
                    ? '@username'
                    : newUserForm.contactType === 'whatsapp'
                    ? '+967771234567'
                    : tr('Enter your email address.', 'أدخل البريد الإلكتروني.')
                }
                className="w-full px-3.5 py-2 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
              />
              <input
                type="password"
                required
                minLength={6}
                value={newUserForm.password}
                onChange={(e) =>
                  setNewUserForm((p) => ({ ...p, password: e.target.value }))
                }
                placeholder={t.password}
                className="w-full px-3.5 py-2 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
              />
              <div className="flex gap-2 pt-2">
                <button
                  type="submit"
                  disabled={busy}
                  className="flex-1 py-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-sm font-semibold cursor-pointer"
                >
                  {t.addUser}
                </button>
                <button
                  type="button"
                  onClick={() => setShowAddUser(false)}
                  className="px-4 py-2.5 rounded-lg border border-[#E8DFC8] text-[#7A5B11] text-sm font-semibold cursor-pointer"
                >
                  {t.cancel}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Category Add/Edit Modal */}
      {catModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E8DFC8] rounded-xl w-full max-w-md p-6 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold text-[#7A5B11]">
                {catModal.mode === 'add' ? t.addCategory : t.editCategory}
              </h3>
              <button
                type="button"
                onClick={() => setCatModal(null)}
                className="p-1 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveCategory} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                  {t.categoryName}
                </label>
                <input
                  type="text"
                  required
                  value={catModal.name}
                  onChange={(e) =>
                    setCatModal((prev) => (prev ? { ...prev, name: e.target.value } : null))
                  }
                  placeholder="FILE 101 TO 150"
                  className="w-full px-3.5 py-2 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                  {t.samplePasswordLabel}
                </label>
                <input
                  type="text"
                  required={catModal.mode === 'add'}
                  value={catModal.samplePassword}
                  onChange={(e) =>
                    setCatModal((prev) =>
                      prev ? { ...prev, samplePassword: e.target.value } : null
                    )
                  }
                  placeholder="VIP-SAMPLE-300"
                  className="w-full px-3.5 py-2 text-sm font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                  {t.sortOrder}
                </label>
                <input
                  type="number"
                  value={catModal.sortOrder}
                  onChange={(e) =>
                    setCatModal((prev) =>
                      prev ? { ...prev, sortOrder: Number(e.target.value) } : null
                    )
                  }
                  className="w-full px-3.5 py-2 text-sm font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                />
              </div>
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={busy}
                  className="flex-1 py-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-sm font-semibold cursor-pointer"
                >
                  {t.saveChanges}
                </button>
                <button
                  type="button"
                  onClick={() => setCatModal(null)}
                  className="px-4 py-2.5 rounded-lg border border-[#E8DFC8] text-[#7A5B11] text-sm font-semibold cursor-pointer"
                >
                  {t.cancel}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* File Add/Edit Modal */}
      {fileModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E8DFC8] rounded-xl w-full max-w-xl p-6 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold text-[#7A5B11]">
                {fileModal.mode === 'add' ? t.addFile : t.editFile}
              </h3>
              <button
                type="button"
                onClick={closeFileModal}
                className="p-1 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveFile} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                  {t.selectCategory}
                </label>
                <select
                  value={fileModal.categoryId}
                  onChange={(e) =>
                    setFileModal((p) =>
                      p ? { ...p, categoryId: Number(e.target.value) } : null
                    )
                  }
                  className="w-full px-3.5 py-2 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                  {t.fileName}
                </label>
                <input
                  type="text"
                  required
                  value={fileModal.name}
                  onChange={(e) =>
                    setFileModal((p) => (p ? { ...p, name: e.target.value } : null))
                  }
                  className="w-full px-3.5 py-2 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                  {t.price} ({tr('Telegram Stars', 'نجوم تيليجرام')})
                </label>
                <input
                  type="text"
                  required
                  value={fileModal.price}
                  onChange={(e) =>
                    setFileModal((p) => (p ? { ...p, price: e.target.value } : null))
                  }
                  placeholder="20"
                  className="w-full px-3.5 py-2 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                  {t.downloadCode}{' '}
                  {fileModal.mode === 'edit'
                    ? tr('(leave blank to keep current)', '(اتركه فارغاً للإبقاء على الحالي)')
                    : ''}
                </label>
                <input
                  type="text"
                  required={fileModal.mode === 'add'}
                  value={fileModal.downloadCode}
                  onChange={(e) =>
                    setFileModal((p) => (p ? { ...p, downloadCode: e.target.value } : null))
                  }
                  placeholder="e.g. MOVIE-2026-001"
                  className="w-full px-3.5 py-2 text-sm font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                  {t.downloadLink} ({tr('Full URL or Short Delivery Reference', 'رابط كامل أو مرجع تسليم مختصر')})
                </label>
                <input
                  type="text"
                  required
                  value={fileModal.downloadLink}
                  onChange={(e) =>
                    setFileModal((p) => (p ? { ...p, downloadLink: e.target.value } : null))
                  }
                  placeholder="e.g. LTEwMDQzMjEyMjUxNzM6NzI or https://t.me/..."
                  className="w-full px-3.5 py-2 text-sm font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                />
                <p className="mt-1 text-[11px] text-[#9A7B2C]">
                  {tr(
                    'Accepts a bot-independent short reference from /addlink or any existing https:// URL.',
                    'يقبل مرجعاً مختصراً من /addlink أو أي رابط https://.'
                  )}
                </p>
              </div>

              {/* Extended Sample Images Field: Upload up to 3 Sample Images (3rd optional) */}
              <div className="pt-2 border-t border-[#EFE7D4] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-bold text-[#7A5B11]">
                    {tr('Sample Images (Up to 3 — 3rd image optional)', 'صور المعاينة (حتى 3 صور — الثالثة اختيارية)')}
                  </label>
                  <label className="px-2.5 py-1 rounded bg-[#FCFBF7] border border-[#DFD2B2] text-[11px] font-semibold text-[#7A5B11] hover:bg-[#FAF7F0] cursor-pointer">
                    <span>{tr('Multi-Select (1-3)', 'اختيار متعدد (1-3)')}</span>
                    <input
                      type="file"
                      multiple
                      accept="image/jpeg,image/png,image/webp,image/gif"
                      onChange={(e) => {
                        handleModalMultiSelect(e.target.files);
                        e.target.value = '';
                      }}
                      className="hidden"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-3 gap-2.5">
                  {([1, 2, 3] as const).map((slot) => {
                    const isDeleted = fileModal.deletedSlots.includes(slot);
                    const hasExisting =
                      fileModal.mode === 'edit' &&
                      fileModal.existingSlots.includes(slot) &&
                      !isDeleted;
                    const pendingUrl = fileModal.pendingSlotPreviews[slot];
                    return (
                      <div
                        key={slot}
                        className="border border-[#E8DFC8] rounded-lg p-2 bg-[#FCFBF7] space-y-1.5"
                      >
                        <p className="text-[11px] font-bold text-[#7A5B11]">
                          {tr(`Image ${slot}`, `صورة ${slot}`)}
                          {slot === 3 ? tr(' (Opt)', ' (اختياري)') : ''}
                        </p>
                        <div className="aspect-[4/3] rounded bg-black/90 flex items-center justify-center overflow-hidden">
                          {pendingUrl ? (
                            <img
                              src={pendingUrl}
                              alt={`Sample ${slot} preview`}
                              className="w-full h-full object-contain"
                            />
                          ) : hasExisting && fileModal.id ? (
                            <img
                              src={`/api/admin/files/${fileModal.id}/sample-image?slot=${slot}&v=${sampleCacheBust}`}
                              alt={`Current sample ${slot}`}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-contain"
                            />
                          ) : (
                            <span className="text-[10px] text-[#BFA043]/70">
                              {tr('Empty', 'فارغة')}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-col gap-1">
                          <label className="text-center py-1 px-1.5 rounded bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-[10px] font-semibold cursor-pointer">
                            <span>
                              {pendingUrl || hasExisting
                                ? tr('Replace', 'استبدال')
                                : tr('Select', 'اختيار')}
                            </span>
                            <input
                              type="file"
                              accept="image/jpeg,image/png,image/webp,image/gif"
                              onChange={(e) => {
                                handleModalSlotFileChange(slot, e.target.files?.[0] || null);
                                e.target.value = '';
                              }}
                              className="hidden"
                            />
                          </label>
                          {(pendingUrl || hasExisting) && (
                            <button
                              type="button"
                              onClick={() => {
                                if (pendingUrl) {
                                  handleModalSlotFileChange(slot, null);
                                } else {
                                  setFileModal((prev) =>
                                    prev
                                      ? {
                                          ...prev,
                                          deletedSlots: [...prev.deletedSlots, slot],
                                        }
                                      : null
                                  );
                                }
                              }}
                              className="py-1 px-1.5 rounded border border-red-200 text-red-700 hover:bg-red-50 text-[10px] font-semibold cursor-pointer"
                            >
                              {tr('Remove', 'إزالة')}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="submit"
                  disabled={busy}
                  className="flex-1 py-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-sm font-semibold cursor-pointer"
                >
                  {t.saveChanges}
                </button>
                <button
                  type="button"
                  onClick={closeFileModal}
                  className="px-4 py-2.5 rounded-lg border border-[#E8DFC8] text-[#7A5B11] text-sm font-semibold cursor-pointer"
                >
                  {t.cancel}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirm Delete Modal */}
      {confirmDelete && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E8DFC8] rounded-xl w-full max-w-sm p-6 shadow-xl space-y-4">
            <h3 className="text-base font-bold text-[#7A5B11]">{t.confirmDelete}</h3>
            <p className="text-xs text-[#9A7B2C]">{confirmDelete.label}</p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmDelete}
                className="flex-1 py-2.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-semibold cursor-pointer"
              >
                {t.confirmDelete}
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="px-4 py-2.5 rounded-lg border border-[#E8DFC8] text-[#7A5B11] text-sm font-semibold cursor-pointer"
              >
                {t.cancel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
