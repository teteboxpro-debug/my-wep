import { useCallback, useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Bell,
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
  LogOut,
  Menu,
  Package,
  Plus,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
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
  | 'get-free'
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
    payment_url: '',
    instagram_link: '',
    twitter_link: '',
    youtube_link: '',
    store_contact_info: '',
  });

  // User sub-tab, search & copied code feedback
  const [userSubTab, setUserSubTab] = useState<UserSubTab>('new');
  const [userSearch, setUserSearch] = useState('');
  const [copiedCodeUserId, setCopiedCodeUserId] = useState<number | null>(null);

  // Admin Account Settings form state
  const [adminCurrentPwd, setAdminCurrentPwd] = useState('');
  const [adminNewUsername, setAdminNewUsername] = useState(admin.username);
  const [adminNewPwd, setAdminNewPwd] = useState('');
  const [adminConfirmPwd, setAdminConfirmPwd] = useState('');
  const [showAdminPwds, setShowAdminPwds] = useState(false);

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

  // File modal state
  const [fileModal, setFileModal] = useState<{
    mode: 'add' | 'edit';
    id?: number;
    categoryId: number;
    name: string;
    price: string;
    downloadCode: string;
    downloadLink: string;
    buyLink: string;
  } | null>(null);

  // Confirm delete modal
  const [confirmDelete, setConfirmDelete] = useState<{
    kind: 'category' | 'file' | 'sample';
    id: number;
    label: string;
  } | null>(null);

  // Individual Product Sample Management state (Category -> Product -> Sample)
  const [selectedSampleCategoryId, setSelectedSampleCategoryId] = useState<number>(0);
  const [selectedSampleFileId, setSelectedSampleFileId] = useState<number>(0);
  const [uploadImageFile, setUploadImageFile] = useState<File | null>(null);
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
        payment_url: sg.settings.payment_url || '',
        instagram_link: sg.settings.instagram_link || '',
        twitter_link: sg.settings.twitter_link || '',
        youtube_link: sg.settings.youtube_link || '',
        store_contact_info: sg.settings.store_contact_info || '',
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

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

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
        },
      });
      onAdminUpdated(res.admin);
      setAdminCurrentPwd('');
      setAdminNewPwd('');
      setAdminConfirmPwd('');
      notify('ok', 'Administrator credentials updated securely.');
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to update credentials.');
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

  async function handleSaveFile(e: React.FormEvent) {
    e.preventDefault();
    if (!fileModal) return;
    setBusy(true);
    try {
      if (fileModal.mode === 'add') {
        await apiRequest('/api/admin/files', {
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
      } else {
        await apiRequest(`/api/admin/files/${fileModal.id}`, {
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
      setFileModal(null);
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
        await apiRequest(`/api/admin/files/${confirmDelete.id}/sample-image`, {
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

  async function handleUploadSample(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedSampleFileId || !uploadImageFile) return;

    if (uploadImageFile.size > 5 * 1024 * 1024) {
      notify('err', 'Image must be 5 MB or smaller.');
      return;
    }

    setUploadingSample(true);
    try {
      const formData = new FormData();
      formData.append('image', uploadImageFile);
      await apiRequest(`/api/admin/files/${selectedSampleFileId}/sample-image`, {
        method: 'POST',
        formData,
      });
      setUploadImageFile(null);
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
    { id: 'users', label: t.usersManagement, icon: Users, count: newUsersCount },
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
    { id: 'get-free', label: 'GET FREE MANAGEMENT', icon: Sparkles },
    { id: 'settings', label: t.settings, icon: Settings },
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
                <h1 className="font-display text-2xl font-bold text-[#7A5B11]">
                  {t.usersManagement}
                </h1>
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
                    {files.map((f) => (
                      <tr key={f.id} className="hover:bg-[#FCFBF7]">
                        <td className="py-3 px-3 font-bold text-[#5F4509]">{f.name}</td>
                        <td className="py-3 px-3">{f.category_name}</td>
                        <td className="py-3 px-3">
                          <StarPrice price={f.price} size="sm" tone="on-white" />
                        </td>
                        <td className="py-3 px-3 text-[#7A5B11]">
                          {f.has_download_code ? 'Secured (bcrypt)' : 'Missing'}
                        </td>
                        <td className="py-3 px-3">
                          <span
                            className={
                              f.has_sample_image
                                ? 'text-emerald-700 font-semibold'
                                : 'text-amber-700'
                            }
                          >
                            {f.has_sample_image ? t.sampleUploaded : t.noSampleUploaded}
                          </span>
                        </td>
                        <td className="py-3 px-3">
                          <div className="flex flex-wrap items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedSampleCategoryId(f.category_id);
                                setSelectedSampleFileId(f.id);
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
                    ))}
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
                          setUploadImageFile(null);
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

              {/* Step 2 & 3: Products in Selected Category + Individual Sample Editor */}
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
                        return (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() => {
                              setSelectedSampleFileId(f.id);
                              setUploadImageFile(null);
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
                                f.has_sample_image
                                  ? selected
                                    ? 'text-emerald-400'
                                    : 'text-emerald-700'
                                  : selected
                                  ? 'text-amber-300'
                                  : 'text-amber-700'
                              }`}
                            >
                              {f.has_sample_image ? t.sampleUploaded : t.noSampleUploaded}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Step 4: Add / Replace / Delete Sample for Selected Product */}
                <div className="lg:col-span-7 space-y-5">
                  {!selectedSampleFile ? (
                    <div className="bg-white border border-[#E8DFC8] rounded-xl p-8 text-center text-xs text-[#9A7B2C]">
                      Select a product from the list to manage its sample image.
                    </div>
                  ) : (
                    <>
                      <form
                        onSubmit={handleUploadSample}
                        className="bg-white border border-[#E8DFC8] rounded-xl p-6 space-y-4"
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
                            {selectedSampleFile.has_sample_image
                              ? 'WATCH SAMPLE Visible in Store'
                              : 'WATCH SAMPLE Hidden in Store'}
                          </span>
                        </div>

                        <div>
                          <label className="block text-xs font-semibold text-[#7A5B11] mb-1.5">
                            {t.selectImageFile}
                          </label>
                          <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp,image/gif"
                            onChange={(e) => setUploadImageFile(e.target.files?.[0] || null)}
                            className="w-full text-xs text-[#5F4509] file:me-3 file:py-2 file:px-4 file:rounded-lg file:border-0 file:bg-[#1D4ED8] file:text-white file:font-semibold hover:file:bg-[#1E40AF] cursor-pointer"
                          />
                        </div>

                        <div className="flex flex-wrap items-center gap-3">
                          <button
                            type="submit"
                            disabled={uploadingSample || !uploadImageFile}
                            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 text-white text-sm font-semibold cursor-pointer"
                          >
                            <Upload className="w-4 h-4" />
                            <span>
                              {uploadingSample
                                ? t.submitting
                                : selectedSampleFile.has_sample_image
                                ? 'Replace Sample Image'
                                : t.upload}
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
                                  label: `Delete sample image for "${selectedSampleFile.name}"? WATCH SAMPLE will be hidden for this product.`,
                                })
                              }
                              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 text-sm font-semibold cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                              <span>Delete Sample</span>
                            </button>
                          )}
                        </div>
                      </form>

                      {selectedSampleFile.has_sample_image === 1 && (
                        <div className="bg-black border border-[#292317] rounded-xl p-5 space-y-3">
                          <p className="text-xs font-semibold text-[#D4AF37]">
                            Current Protected Sample · {selectedSampleFile.name}
                          </p>
                          <img
                            src={`/api/admin/files/${selectedSampleFile.id}/sample-image?v=${sampleCacheBust}`}
                            alt={selectedSampleFile.name}
                            referrerPolicy="no-referrer"
                            className="max-h-72 w-auto rounded-lg border border-[#292317] object-contain"
                          />
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ================= SETTINGS ================= */}
          {section === 'settings' && (
            <div className="space-y-6 max-w-2xl">
              <h1 className="font-display text-2xl font-bold text-[#7A5B11]">
                {t.settings}
              </h1>

              <form
                onSubmit={handleSaveSettings}
                className="bg-white border border-[#E8DFC8] rounded-xl p-6 space-y-4"
              >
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
            <div className="space-y-6 max-w-xl">
              <div>
                <h1 className="font-display text-2xl font-bold text-[#7A5B11]">
                  ADMIN ACCOUNT SETTINGS
                </h1>
                <p className="mt-1 text-xs text-[#9A7B2C]">
                  Update your administrator username or password securely. Your current password is required to save changes.
                </p>
              </div>

              <form
                onSubmit={handleSaveAdminAccount}
                className="bg-white border border-[#E8DFC8] rounded-xl p-6 space-y-4"
              >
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
          {/* ================= BALANCE & TOP-UP MANAGEMENT ================= */}
          {section === 'topup-packages' && <AdminTopupPackagesPanel />}
          {section === 'topup-requests' && <AdminTopupRequestsPanel />}
          {section === 'balance-history' && <AdminBalanceHistoryPanel users={users} />}

          {/* ================= GET FREE MANAGEMENT ================= */}
          {section === 'get-free' && <AdminGetFreePanel />}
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
              </select>
              <input
                type="text"
                required
                value={newUserForm.contactValue}
                onChange={(e) =>
                  setNewUserForm((p) => ({ ...p, contactValue: e.target.value }))
                }
                placeholder={
                  newUserForm.contactType === 'telegram' ? '@username' : '+967771234567'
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
          <div className="bg-white border border-[#E8DFC8] rounded-xl w-full max-w-lg p-6 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold text-[#7A5B11]">
                {fileModal.mode === 'add' ? t.addFile : t.editFile}
              </h3>
              <button
                type="button"
                onClick={() => setFileModal(null)}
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
                  className="w-full px-3.5 py-2 text-sm font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#7A5B11] mb-1">
                  {t.downloadLink}
                </label>
                <input
                  type="url"
                  required
                  value={fileModal.downloadLink}
                  onChange={(e) =>
                    setFileModal((p) => (p ? { ...p, downloadLink: e.target.value } : null))
                  }
                  placeholder="https://..."
                  className="w-full px-3.5 py-2 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509]"
                />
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
                  onClick={() => setFileModal(null)}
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
