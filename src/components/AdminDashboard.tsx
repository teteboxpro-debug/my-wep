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
import { AdminDeliveryBotPanel } from './AdminDeliveryBotPanel';
import { AdminFraudProtectionPanel } from './AdminFraudProtectionPanel';
import { AdminGetFreePanel } from './AdminGetFreePanel';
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
  | 'users'
  | 'login-attempts'
  | 'categories'
  | 'files'
  | 'samples'
  | 'topup-packages'
  | 'topup-requests'
  | 'balance-history'
  | 'delivery-bot'
  | 'get-free'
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
  const [settingsForm, setSettingsForm] = useState<PublicSettings>({
    telegram_link: '',
    whatsapp_link: '',
    support_link: '',
    vip_support_contact_url: '',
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
    buyLink: string;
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
      notify('err', err instanceof Error ? err.message : 'Failed to load dashboard data.');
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
      notify('err', err instanceof Error ? err.message : 'Failed to load security status.');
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
      notify('err', err instanceof Error ? err.message : 'Action failed.');
    }
  }

  async function handleMarkAllRead() {
    try {
      await apiRequest('/api/admin/notifications/read-all', { method: 'POST' });
      await refreshAll();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Action failed.');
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
        `Access code ${res.accessCode} assigned to User ID ${res.userCode}. Moved to PAID USERS.`
      );
      await refreshAll();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to assign access code.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRejectUser(userId: number) {
    setBusy(true);
    try {
      await apiRequest(`/api/admin/users/${userId}/reject`, { method: 'POST' });
      notify('ok', 'User rejected.');
      await refreshAll();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to reject user.');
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
        `Approved! User ID: ${res.userCode || '—'} · Generated Access Code: ${res.accessCode}`
      );
      await refreshAll();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Approval failed.');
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
      notify('err', err instanceof Error ? err.message : 'Rejection failed.');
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
      notify('err', err instanceof Error ? err.message : 'Failed.');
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
      notify('ok', `User created. User ID: ${res.userCode} · Access Code: ${res.accessCode}`);
      await refreshAll();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to create user.');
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
      notify('ok', `New 5-Character Access Code: ${res.accessCode}`);
      await refreshAll();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed.');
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
          ? 'User account blocked.'
          : 'User unblocked, failed attempts reset to 0, and previous account status restored.'
      );
      await refreshAll();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed.');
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
      notify('err', err instanceof Error ? err.message : 'Failed.');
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
      notify('ok', 'Administrator credentials updated securely.');
      await loadAdminSecurityState();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to update credentials.');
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
      notify('err', err instanceof Error ? err.message : 'Failed to initialize 2FA setup.');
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
      notify('ok', 'Two-factor authentication (TOTP) enabled. Save your recovery codes safely!');
      await loadAdminSecurityState();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to enable 2FA.');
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
      notify('ok', 'Two-factor authentication disabled.');
      await loadAdminSecurityState();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to disable 2FA.');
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
      notify('ok', 'Session unlocked for sensitive operations for 15 minutes.');
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Session verification failed.');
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
            buyLink: fileModal.buyLink,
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
            buyLink: fileModal.buyLink,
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
    { id: 'topup-packages', label: 'TOP-UP PACKAGES MANAGEMENT', icon: Package },
    { id: 'topup-requests', label: 'MANUAL TOP-UP REQUEST MANAGEMENT', icon: Coins },
    { id: 'balance-history', label: 'BALANCE TRANSACTION HISTORY', icon: History },
    { id: 'delivery-bot', label: 'DELIVERY BOT SETTINGS', icon: Bot },
    { id: 'get-free', label: 'FREE STORE & CLOUD SETTINGS', icon: Sparkles },
    {
      id: 'fraud-protection',
      label: 'DEVICE & REFERRAL FRAUD PROTECTION',
      icon: ShieldCheck,
    },
    { id: 'app-downloads', label: 'App Download Links', icon: Smartphone },
    { id: 'settings', label: 'VIP STORE & GENERAL SETTINGS', icon: Settings },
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
                  { label: 'NEW USERS', value: newUsersCount },
                  { label: 'PAID USERS', value: paidUsersCount },
                  { label: 'ACTIVE USERS', value: activeUsersCount },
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
              <div className="flex flex-wrap items-center justify-between gap-4">
                <h1 className="font-display text-2xl font-bold text-[#7A5B11]">
                  {t.notifications}
                </h1>
                <button
                  type="button"
                  onClick={handleMarkAllRead}
                  className="px-4 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold cursor-pointer"
                >
                  {t.markAllRead}
                </button>
              </div>

              {notifications.length === 0 ? (
                <div className="p-8 text-center border border-[#E8DFC8] rounded-xl text-sm text-[#9A7B2C]">
                  {t.noNotifications}
                </div>
              ) : (
                <div className="border border-[#E8DFC8] rounded-xl divide-y divide-[#EFE7D4]">
                  {notifications.map((n) => (
                    <div
                      key={n.id}
                      className={`p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                        n.is_read ? 'bg-white' : 'bg-[#FCFBF7]'
                      }`}
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 text-xs text-[#A68942]">
                          <span className="font-semibold text-[#7A5B11]">
                            {n.type === 'access_request'
                              ? t.accessRequests
                              : n.type === 'blocked_user'
                              ? t.blockedUsers
                              : t.recoveryRequests}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-tabular">
                            {new Date(n.created_at).toLocaleString()}
                          </span>
                          {!n.is_read && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-bold text-[#1D4ED8]">Unread</span>
                            </>
                          )}
                        </div>
                        <p className="text-sm text-[#5F4509] break-words">{n.message}</p>
                      </div>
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
                    </div>
                  ))}
                </div>
              )}
            </div>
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
                    VIP Store accounts only (separate from FREE STORE USERS).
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
                    ['new', `NEW USERS (${newUsersCount})`],
                    ['paid', `PAID USERS (${paidUsersCount})`],
                    ['active', `ACTIVE USERS (${activeUsersCount})`],
                    ['all', `All Users (${users.length})`],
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
                    placeholder="Search 7-digit ID, username, contact, code..."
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
                        <th className="py-3 px-3 text-start font-bold">7-Digit User ID</th>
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
                            No new users awaiting access code assignment.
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
                              NEW (Awaiting Code)
                            </td>
                            <td className="py-3 px-3">
                              <div className="flex flex-wrap items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleAddAccessCode(u.id)}
                                  className="px-3 py-1.5 rounded bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-semibold whitespace-nowrap cursor-pointer"
                                >
                                  ADD ACCESS CODE
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleRejectUser(u.id)}
                                  className="px-3 py-1.5 rounded border border-red-200 text-red-700 hover:bg-red-50 font-semibold whitespace-nowrap cursor-pointer"
                                >
                                  REJECT USER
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
                        <th className="py-3 px-3 text-start font-bold">7-Digit User ID</th>
                        <th className="py-3 px-3 text-start font-bold">{t.username}</th>
                        <th className="py-3 px-3 text-start font-bold">{t.contactInfo}</th>
                        <th className="py-3 px-3 text-start font-bold">Assigned Access Code</th>
                        <th className="py-3 px-3 text-start font-bold">{t.accountStatus}</th>
                        <th className="py-3 px-3 text-end font-bold">{t.actions}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFE7D4]">
                      {paidUsersList.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-8 text-center text-[#9A7B2C]">
                            No paid users currently awaiting activation.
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
                                        <span>COPY</span>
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
                                {u.status === 'blocked' ? 'BLOCKED' : 'PAID (Awaiting Activation)'}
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
                        <th className="py-3 px-3 text-start font-bold">7-Digit User ID</th>
                        <th className="py-3 px-3 text-start font-bold">{t.username}</th>
                        <th className="py-3 px-3 text-start font-bold">{t.contactInfo}</th>
                        <th className="py-3 px-3 text-start font-bold">{t.accountStatus}</th>
                        <th className="py-3 px-3 text-start font-bold">Activated At</th>
                        <th className="py-3 px-3 text-end font-bold">{t.actions}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFE7D4]">
                      {activeUsersList.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-8 text-center text-[#9A7B2C]">
                            No active users yet.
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
                                  : `ACTIVE`}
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
                        <th className="py-3 px-3 text-start font-bold">7-Digit ID</th>
                        <th className="py-3 px-3 text-start font-bold">{t.username}</th>
                        <th className="py-3 px-3 text-start font-bold">{t.contactInfo}</th>
                        <th className="py-3 px-3 text-start font-bold">{t.accessCode}</th>
                        <th className="py-3 px-3 text-start font-bold">Stage / Status</th>
                        <th className="py-3 px-3 text-start font-bold">{t.registrationDate}</th>
                        <th className="py-3 px-3 text-end font-bold">{t.actions}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFE7D4]">
                      {allFilteredUsers.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-8 text-center text-[#9A7B2C]">
                            No users found.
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
                            No access requests yet.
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
                            No password recovery requests yet.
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
                        <th className="py-3 px-3 text-start font-bold">Payload</th>
                        <th className="py-3 px-3 text-start font-bold">{t.username}</th>
                        <th className="py-3 px-3 text-start font-bold">Stars</th>
                        <th className="py-3 px-3 text-start font-bold">Charge ID</th>
                        <th className="py-3 px-3 text-start font-bold">{t.paymentStatus}</th>
                        <th className="py-3 px-3 text-start font-bold">Date</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFE7D4]">
                      {payments.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-8 text-center text-[#9A7B2C]">
                            No Telegram Stars transactions recorded yet.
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
                  LOGIN ATTEMPTS
                </h1>
                <p className="mt-1 text-xs text-[#9A7B2C]">
                  Track failed login attempts across registered accounts and unblock blocked users while preserving historical security logs.
                </p>
              </div>

              <div className="overflow-x-auto border border-[#E8DFC8] rounded-xl">
                <table className="w-full text-xs text-start border-collapse">
                  <thead>
                    <tr className="bg-[#FCFBF7] border-b border-[#E8DFC8] text-[#7A5B11]">
                      <th className="py-3 px-3 text-start font-bold">User ID</th>
                      <th className="py-3 px-3 text-start font-bold">{t.username}</th>
                      <th className="py-3 px-3 text-start font-bold">Login Method</th>
                      <th className="py-3 px-3 text-start font-bold">Failed Attempts</th>
                      <th className="py-3 px-3 text-start font-bold">Date &amp; Time</th>
                      <th className="py-3 px-3 text-start font-bold">{t.accountStatus}</th>
                      <th className="py-3 px-3 text-start font-bold">IP Address</th>
                      <th className="py-3 px-3 text-end font-bold">{t.actions}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFE7D4]">
                    {loginAttempts.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-8 text-center text-[#9A7B2C]">
                          No failed login attempts recorded yet.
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
                                  <span>UNBLOCK USER</span>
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
                      buyLink: settingsForm.payment_url || '',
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
                              ? 'Secured (Ready)'
                              : f.has_download_code
                              ? 'Secured (Re-save for balance)'
                              : 'Missing'}
                          </td>
                          <td className="py-3 px-3">
                            <span
                              className={
                                imgCount > 0
                                  ? 'text-emerald-700 font-semibold'
                                  : 'text-amber-700'
                              }
                            >
                              {imgCount > 0 ? `${imgCount} / 3 Uploaded` : t.noSampleUploaded}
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
                                    buyLink: f.buy_link,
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
                  1. Select a category → 2. View all products in that category → 3. Select a specific product → 4. Add, replace, or delete its individual sample.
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
                    2. Select Product ({sampleCategoryFiles.length})
                  </h2>
                  {sampleCategoryFiles.length === 0 ? (
                    <p className="text-xs text-[#9A7B2C] py-6 text-center">
                      No products in this category.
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
                              {count > 0 ? `${count} / 3 Images` : t.noSampleUploaded}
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
                      Select a product from the list to manage its sample images (up to 3).
                    </div>
                  ) : (
                    <form
                      onSubmit={handleUploadSample}
                      className="bg-white border border-[#E8DFC8] rounded-xl p-6 space-y-5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#EFE7D4]">
                        <div>
                          <p className="text-xs text-[#9A7B2C]">
                            Selected Product · {selectedSampleFile.category_name}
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
                          / 3 Sample Images Active
                        </span>
                      </div>

                      {/* Multi-select quick picker (1 to 3 images at once) */}
                      <div className="p-3.5 rounded-xl bg-[#FCFBF7] border border-[#EFE7D4] space-y-2">
                        <label className="block text-xs font-bold text-[#7A5B11]">
                          Quick Multi-Select (Pick 1 to 3 Sample Images at once — 3rd image optional)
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
                                  Sample {slot} {slot === 3 ? '(Optional)' : ''}
                                </span>
                                {pendingPreview ? (
                                  <span className="text-[10px] font-bold text-[#1D4ED8]">
                                    Ready to save
                                  </span>
                                ) : hasExisting ? (
                                  <span className="text-[10px] font-bold text-emerald-700">
                                    Uploaded
                                  </span>
                                ) : (
                                  <span className="text-[10px] text-[#9A7B2C]">Empty</span>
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
                                  <span className="text-[11px] text-[#BFA043]/70">No Image</span>
                                )}
                              </div>

                              <div className="space-y-1.5">
                                <label className="block w-full text-center py-1.5 px-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-[11px] font-semibold cursor-pointer">
                                  <span>
                                    {pendingPreview || hasExisting ? 'Replace Image' : 'Choose Image'}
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
                                    Cancel Selection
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
                                        label: `Delete Sample Image ${slot} for "${selectedSampleFile.name}"? Other images and the product will remain intact.`,
                                      })
                                    }
                                    className="w-full inline-flex items-center justify-center gap-1 py-1 px-2 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 text-[11px] font-semibold cursor-pointer"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                    <span>Delete Image {slot}</span>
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
                              : `Save Selected Sample Images (${Object.keys(slotUploadFiles).length})`}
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
                                label: `Delete ALL sample images for "${selectedSampleFile.name}"? The product itself will not be deleted.`,
                              })
                            }
                            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 text-xs font-semibold cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Delete All Samples</span>
                          </button>
                        )}
                      </div>
                    </form>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ================= APP DOWNLOAD LINKS ================= */}
          {section === 'app-downloads' && (
            <div className="space-y-6 max-w-2xl">
              <div>
                <h1 className="font-display text-2xl font-bold text-[#7A5B11]">
                  App Download Links
                </h1>
                <p className="mt-1 text-xs text-[#9A7B2C]">
                  Manage the Apple App Store and Android App download buttons shown directly below
                  &ldquo;Private Digital Cinema Archive&rdquo; on the public login page. Each button
                  appears automatically when enabled with a saved URL, and hides when empty or
                  disabled.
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
                      Apple App Store URL (Left Button)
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
                        {settingsForm.apple_app_enabled === '1' ? 'Enabled' : 'Disabled'}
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
                      Android Download URL (Right Button)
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
                        {settingsForm.android_app_enabled === '1' ? 'Enabled' : 'Disabled'}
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
                    <span className="font-bold text-[#7A5B11]">Login Page Preview</span>
                    <span>
                      App Store:{' '}
                      <strong>
                        {settingsForm.apple_app_enabled === '1' &&
                        settingsForm.apple_app_url.trim()
                          ? 'Visible'
                          : 'Hidden'}
                      </strong>{' '}
                      · Android App:{' '}
                      <strong>
                        {settingsForm.android_app_enabled === '1' &&
                        settingsForm.android_app_url.trim()
                          ? 'Visible'
                          : 'Hidden'}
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
                      Enter an Apple App Store URL or Android Download URL above and click Save
                      Changes to display the compact download buttons on the login page.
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
                VIP STORE &amp; GENERAL SETTINGS
              </h1>

              <form
                onSubmit={handleSaveSettings}
                className="bg-white border border-[#E8DFC8] rounded-xl p-6 space-y-5"
              >
                <div className="p-4 rounded-xl border border-[#D4AF37]/60 bg-[#FCFBF7] space-y-2.5">
                  <div className="text-xs font-bold uppercase tracking-wider text-[#7A5B11]">
                    VIP STORE SETTINGS
                  </div>
                  <label
                    htmlFor="admin-vip-support-url"
                    className="block text-xs font-semibold text-[#7A5B11]"
                  >
                    VIP Support Contact URL (for REQUEST ACCESS CODE after registration)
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
                    Newly registered VIP users see a REQUEST ACCESS CODE button on their activation screen that opens this link with their 7-digit User ID prefilled. Falls back to the Store Support Link below if left empty.
                  </p>
                </div>

                {(
                  [
                    ['payment_url', 'Payment URL (External Store Payment Link)', 'https://t.me/...'],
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
                  ADMIN ACCOUNT SETTINGS & SECURITY
                </h1>
                <p className="mt-1 text-xs text-[#9A7B2C]">
                  Manage administrator credentials, Two-Factor Authentication (TOTP), sensitive-action session verification, and recent security audit logs.
                </p>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <form
                  onSubmit={handleSaveAdminAccount}
                  className="bg-white border border-[#E8DFC8] rounded-xl p-6 space-y-4"
                >
                  <div className="flex items-center gap-2 border-b border-[#EFE7D4] pb-3">
                    <UserCog className="w-4 h-4 text-[#C69316]" />
                    <h2 className="text-sm font-bold text-[#7A5B11]">Administrator Credentials</h2>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#7A5B11] mb-1.5">
                      {t.currentPassword} (Required)
                    </label>
                    <div className="relative">
                      <input
                        type={showAdminPwds ? 'text' : 'password'}
                        required
                        autoCapitalize="none"
                        autoCorrect="off"
                        value={adminCurrentPwd}
                        onChange={(e) => setAdminCurrentPwd(e.target.value)}
                        placeholder="Enter current admin password"
                        className="w-full ps-3.5 pe-10 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowAdminPwds((v) => !v)}
                        aria-label={showAdminPwds ? 'Hide passwords' : 'Show passwords'}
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
                      Admin Username (English letters, case-insensitive)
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
                      {t.newPassword} (Optional — leave blank to keep current)
                    </label>
                    <input
                      type={showAdminPwds ? 'text' : 'password'}
                      minLength={6}
                      autoCapitalize="none"
                      autoCorrect="off"
                      value={adminNewPwd}
                      onChange={(e) => setAdminNewPwd(e.target.value)}
                      placeholder="Enter new password (case-sensitive)"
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
                      placeholder="Confirm new password"
                      className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                    />
                  </div>

                  {twoFactorEnabled && Boolean(adminNewPwd) && (
                    <div>
                      <label className="block text-xs font-semibold text-[#7A5B11] mb-1.5">
                        2FA Code (Required to change password)
                      </label>
                      <input
                        type="text"
                        required
                        autoComplete="one-time-code"
                        value={adminAccountTotp}
                        onChange={(e) => setAdminAccountTotp(e.target.value)}
                        placeholder="6-digit authenticator code"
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
                          Two-Factor Authentication (TOTP)
                        </h2>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                          twoFactorEnabled
                            ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                            : 'bg-amber-50 text-amber-800 border border-amber-200'
                        }`}
                      >
                        {twoFactorEnabled ? 'ENABLED' : 'NOT ENABLED'}
                      </span>
                    </div>

                    {!twoFactorEnabled && !twoFactorSetup && (
                      <div className="space-y-3">
                        <p className="text-xs text-[#9A7B2C]">
                          Protect your administrator dashboard with an authenticator app (Google Authenticator, 1Password, or Authy). One-time recovery codes are issued when enabled.
                        </p>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={handleStart2faSetup}
                          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                        >
                          <KeyRound className="w-3.5 h-3.5" />
                          <span>Set Up 2FA Authenticator</span>
                        </button>
                      </div>
                    )}

                    {!twoFactorEnabled && twoFactorSetup && (
                      <form onSubmit={handleEnable2fa} className="space-y-3">
                        <div className="p-3 rounded-lg bg-[#FCFBF7] border border-[#E8DFC8] space-y-2">
                          <p className="text-[11px] font-bold text-[#7A5B11]">
                            1. Add this Setup Key to your Authenticator App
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
                                  <span>Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3" />
                                  <span>Copy</span>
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
                            2. Confirm Current Admin Password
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
                            3. Enter 6-Digit Authenticator Code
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
                            Verify & Enable 2FA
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
                            Save Your One-Time Recovery Codes Now
                          </span>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await navigator.clipboard.writeText(
                                  generatedRecoveryCodes.join('\n')
                                );
                                notify('ok', 'Recovery codes copied to clipboard.');
                              } catch {
                                // ignore
                              }
                            }}
                            className="px-2 py-1 rounded bg-white border border-amber-300 text-[10px] font-bold text-amber-900 cursor-pointer"
                          >
                            Copy All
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
                          2FA is active. Remaining unused recovery codes:{' '}
                          <strong className="font-mono-tabular text-[#7A5B11]">
                            {recoveryCodesRemaining}
                          </strong>
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <input
                            type="password"
                            required
                            placeholder="Current password"
                            value={disable2faPwd}
                            onChange={(e) => setDisable2faPwd(e.target.value)}
                            className="px-3 py-2 text-xs bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                          />
                          <input
                            type="text"
                            required
                            placeholder="6-digit or recovery code"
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
                          Disable 2FA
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
                          Sensitive Action Unlock (15 min)
                        </h2>
                      </div>
                      {reauthConfirmedAt && (
                        <span className="text-[10px] font-semibold text-emerald-700">
                          Unlocked {new Date(reauthConfirmedAt).toLocaleTimeString()}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-[#9A7B2C]">
                      Re-verify your identity to unlock Delivery Bot token updates, balance/points adjustments, and ad reward settings if your session is older than 15 minutes.
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <input
                        type="password"
                        required
                        placeholder="Current admin password"
                        value={reauthPwd}
                        onChange={(e) => setReauthPwd(e.target.value)}
                        className="px-3 py-2 text-xs bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                      />
                      {twoFactorEnabled && (
                        <input
                          type="text"
                          required
                          placeholder="2FA code"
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
                      Verify Session Now
                    </button>
                  </form>
                </div>
              </div>

              {/* Security & Admin Audit Logs */}
              <div className="bg-white border border-[#E8DFC8] rounded-xl p-6 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-[#7A5B11]">
                      Recent Administrator Audit & Security Events
                    </h2>
                    <p className="text-xs text-[#9A7B2C]">
                      Tracks privileged changes, lockouts, bot token updates, and manual adjustments.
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
                    <span>Refresh</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="border border-[#E8DFC8] rounded-lg overflow-hidden">
                    <div className="bg-[#FAF7F0] px-3 py-2 border-b border-[#E8DFC8] text-xs font-bold text-[#7A5B11]">
                      Admin Audit Trail ({auditLogs.length})
                    </div>
                    <div className="max-h-64 overflow-y-auto divide-y divide-[#EFE7D4]">
                      {auditLogs.length === 0 ? (
                        <p className="p-3 text-xs text-[#9A7B2C]">No audit entries recorded yet.</p>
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
                      Security Events ({securityEvents.length})
                    </div>
                    <div className="max-h-64 overflow-y-auto divide-y divide-[#EFE7D4]">
                      {securityEvents.length === 0 ? (
                        <p className="p-3 text-xs text-[#9A7B2C]">No security events recorded yet.</p>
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
          {section === 'topup-packages' && <AdminTopupPackagesPanel />}
          {section === 'topup-requests' && <AdminTopupRequestsPanel />}
          {section === 'balance-history' && <AdminBalanceHistoryPanel users={users} />}

          {/* ================= DELIVERY BOT SETTINGS ================= */}
          {section === 'delivery-bot' && <AdminDeliveryBotPanel />}

          {/* ================= GET FREE MANAGEMENT ================= */}
          {section === 'get-free' && <AdminGetFreePanel />}

          {/* ================= DEVICE & REFERRAL FRAUD PROTECTION ================= */}
          {section === 'fraud-protection' && <AdminFraudProtectionPanel />}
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
                <dt className="text-[#A68942]">7-Digit User ID</dt>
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
                    ? ' (Used)'
                    : ''}
                </dd>
              </div>
              <div className="flex justify-between gap-2 py-1.5 border-b border-[#EFE7D4]">
                <dt className="text-[#A68942]">Account Stage / Status</dt>
                <dd className="font-semibold uppercase">
                  {detailUser.account_stage} · {detailUser.status}
                </dd>
              </div>
              <div className="flex justify-between gap-2 py-1.5 border-b border-[#EFE7D4]">
                <dt className="text-[#A68942]">Failed Login Attempts</dt>
                <dd className="font-mono-tabular font-bold">
                  {detailUser.login_failed_attempts} / 5
                </dd>
              </div>
              <div className="flex justify-between gap-2 py-1.5 border-b border-[#EFE7D4]">
                <dt className="text-[#A68942]">Failed Download Attempts</dt>
                <dd className="font-mono-tabular font-bold">{detailUser.failed_attempts} / 5</dd>
              </div>
              <div className="flex justify-between gap-2 py-1.5 border-b border-[#EFE7D4]">
                <dt className="text-[#A68942]">Activated At</dt>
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
                <option value="email">Email</option>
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
                    : 'Enter your email address.'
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
                  {t.price} (Telegram Stars)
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
                  {fileModal.mode === 'edit' ? '(leave blank to keep current)' : ''}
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
                  {t.downloadLink} (Full URL or Short Delivery Reference)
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
                  Accepts a bot-independent short reference from /addlink or any existing https://
                  URL.
                </p>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                  {t.purchaseLink}
                </label>
                <input
                  type="url"
                  required
                  value={fileModal.buyLink}
                  onChange={(e) =>
                    setFileModal((p) => (p ? { ...p, buyLink: e.target.value } : null))
                  }
                  placeholder="https://..."
                  className="w-full px-3.5 py-2 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                />
              </div>

              {/* Extended Sample Images Field: Upload up to 3 Sample Images (3rd optional) */}
              <div className="pt-2 border-t border-[#EFE7D4] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-bold text-[#7A5B11]">
                    Sample Images (Up to 3 — 3rd image optional)
                  </label>
                  <label className="px-2.5 py-1 rounded bg-[#FCFBF7] border border-[#DFD2B2] text-[11px] font-semibold text-[#7A5B11] hover:bg-[#FAF7F0] cursor-pointer">
                    <span>Multi-Select (1-3)</span>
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
                          Image {slot}
                          {slot === 3 ? ' (Opt)' : ''}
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
                            <span className="text-[10px] text-[#BFA043]/70">Empty</span>
                          )}
                        </div>
                        <div className="flex flex-col gap-1">
                          <label className="text-center py-1 px-1.5 rounded bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-[10px] font-semibold cursor-pointer">
                            <span>{pendingUrl || hasExisting ? 'Replace' : 'Select'}</span>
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
                              Remove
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
