import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from './api';
import { ActivationView } from './components/ActivationView';
import { AdminDashboard } from './components/AdminDashboard';
import { AdminLoginView } from './components/AdminLoginView';
import { AuthView } from './components/AuthView';
import { GetFreeContentPage } from './components/GetFreeContentPage';
import type { GetFreeSession } from './components/GetFreeEntrySection';
import { StoreView } from './components/StoreView';
import { SupportChatWidget } from './components/SupportChatWidget';
import type { AdminUser, FreeStoreUser, Language, PublicSettings, User } from './types';
import { syncDeviceIdentity } from './utils/deviceIdentity';

const EMPTY_SETTINGS: PublicSettings = {
  telegram_link: '',
  whatsapp_link: '',
  support_link: '',
  vip_support_contact_url: '',
  vip_request_button_enabled: '1',
  vip_bot_redirect_enabled: '1',
  vip_bot_url: '',
  vip_bot_disabled_message: 'VIP code requests are temporarily unavailable.',
  resolved_vip_bot_url: '',
  existing_telegram_bot_url: '',
  payment_url: '',
  instagram_link: '',
  twitter_link: '',
  youtube_link: '',
  store_contact_info: '',
  android_app_url: '',
  android_app_enabled: '1',
  apple_app_url: '',
  apple_app_enabled: '1',
};

export default function App() {
  const [lang, setLang] = useState<Language>(() => {
    const saved = window.localStorage.getItem('etebox_lang');
    if (saved === 'ar' || saved === 'en' || saved === 'ru') return saved;
    return 'en';
  });

  const [mode, setMode] = useState<'store' | 'admin'>('store');
  const [initializing, setInitializing] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [freeStoreUser, setFreeStoreUser] = useState<FreeStoreUser | null>(null);
  const [admin, setAdmin] = useState<AdminUser | null>(null);
  const [settings, setSettings] = useState<PublicSettings>(EMPTY_SETTINGS);
  const [blockedNotice, setBlockedNotice] = useState<string | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [getFreeSession, setGetFreeSession] = useState<GetFreeSession | null>(null);
  const [pendingReferralCode, setPendingReferralCode] = useState<string>(() => {
    try {
      const urlRef = new URLSearchParams(window.location.search).get('ref')?.trim() || '';
      if (urlRef) {
        window.sessionStorage.setItem('etebox_pending_ref', urlRef);
        return urlRef;
      }
      return window.sessionStorage.getItem('etebox_pending_ref') || '';
    } catch {
      return '';
    }
  });

  // Sync HTML lang and RTL/LTR direction dynamically
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    window.localStorage.setItem('etebox_lang', lang);
  }, [lang]);

  const refreshPublicSettings = useCallback(async () => {
    try {
      const settingsRes = await apiRequest<{ settings: PublicSettings }>(
        '/api/settings/public'
      );
      setSettings(settingsRes.settings);
    } catch {
      // keep existing settings
    }
  }, []);

  const loadInitialState = useCallback(async () => {
    setInitializing(true);
    await refreshPublicSettings();

    try {
      const userRes = await apiRequest<{ user: User }>('/api/auth/me');
      setUser(userRes.user);
    } catch {
      setUser(null);
    }

    try {
      const freeRes = await apiRequest<{ user: FreeStoreUser }>('/api/get-free/auth/me');
      setFreeStoreUser(freeRes.user);
    } catch {
      setFreeStoreUser(null);
    }

    try {
      const adminRes = await apiRequest<{ admin: AdminUser }>('/api/admin/me');
      setAdmin(adminRes.admin);
    } catch {
      setAdmin(null);
    }

    setInitializing(false);
  }, [refreshPublicSettings]);

  useEffect(() => {
    void syncDeviceIdentity();
    loadInitialState();
  }, [loadInitialState]);

  const handleSessionExpired = useCallback((message?: string) => {
    void apiRequest('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
    setUser(null);
    setSessionNotice(
      message || 'Your 3-hour session has expired. Please sign in again.'
    );
    setMode('store');
  }, []);

  // Automatically enforce the exact 3-hour user session expiration without extending on refresh
  useEffect(() => {
    if (!user?.session_expires_at) return;
    const expiresMs = Date.parse(user.session_expires_at);
    if (Number.isNaN(expiresMs)) return;

    const remainingMs = expiresMs - Date.now();
    if (remainingMs <= 0) {
      handleSessionExpired();
      return;
    }

    const timer = window.setTimeout(() => {
      handleSessionExpired();
    }, remainingMs);

    return () => window.clearTimeout(timer);
  }, [user?.session_expires_at, handleSessionExpired]);

  const handleFreeSessionExpired = useCallback(() => {
    void apiRequest('/api/get-free/auth/logout', { method: 'POST' }).catch(() => undefined);
    setFreeStoreUser(null);
  }, []);

  useEffect(() => {
    if (!freeStoreUser?.session_expires_at) return;
    const expiresMs = Date.parse(freeStoreUser.session_expires_at);
    if (Number.isNaN(expiresMs)) return;

    const remainingMs = expiresMs - Date.now();
    if (remainingMs <= 0) {
      handleFreeSessionExpired();
      return;
    }

    const timer = window.setTimeout(() => {
      handleFreeSessionExpired();
    }, remainingMs);

    return () => window.clearTimeout(timer);
  }, [freeStoreUser?.session_expires_at, handleFreeSessionExpired]);

  async function handleUserLogout() {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setUser(null);
  }

  async function handleFreeUserLogout() {
    try {
      await apiRequest('/api/get-free/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setFreeStoreUser(null);
  }

  async function handleAdminLogout() {
    try {
      await apiRequest('/api/admin/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setAdmin(null);
    setMode('store');
  }

  function handleAccountBlocked(message: string) {
    setUser(null);
    setBlockedNotice(message);
    setMode('store');
  }

  function handleClearPendingReferral() {
    setPendingReferralCode('');
    try {
      window.sessionStorage.removeItem('etebox_pending_ref');
    } catch {
      // ignore
    }
  }

  if (initializing) {
    return (
      <div className="min-h-screen bg-white flex flex-col items-center justify-center gap-3 text-[#7A5B11]">
        <div className="font-display text-xl font-bold tracking-wider">
          ETEBOX VIP FOR MOVIES
        </div>
        <div className="w-8 h-8 rounded-full border-2 border-[#E8DFC8] border-t-[#1D4ED8] animate-spin" />
      </div>
    );
  }

  if (mode === 'admin') {
    if (!admin) {
      return (
        <AdminLoginView
          lang={lang}
          onLangChange={setLang}
          onBack={() => setMode('store')}
          onAdminLoginSuccess={(loggedAdmin) => setAdmin(loggedAdmin)}
        />
      );
    }
    return (
      <AdminDashboard
        admin={admin}
        lang={lang}
        onLangChange={setLang}
        onSettingsUpdated={(updated) => setSettings(updated)}
        onAdminUpdated={(updated) => setAdmin(updated)}
        onLogout={handleAdminLogout}
        onGoToStore={() => {
          void refreshPublicSettings();
          setMode('store');
        }}
      />
    );
  }

  if (getFreeSession) {
    return (
      <GetFreeContentPage
        lang={lang}
        onLangChange={setLang}
        session={getFreeSession}
        currentFreeUser={freeStoreUser}
        pendingReferralCode={pendingReferralCode}
        onFreeUserAuthenticated={(loggedFreeUser) => {
          handleClearPendingReferral();
          setFreeStoreUser(loggedFreeUser);
        }}
        onFreeUserLogout={handleFreeUserLogout}
        onBack={() => setGetFreeSession(null)}
      />
    );
  }

  if (!user) {
    return (
      <AuthView
        lang={lang}
        onLangChange={setLang}
        settings={settings}
        pendingReferralCode={pendingReferralCode}
        blockedNotice={blockedNotice}
        onClearBlockedNotice={() => setBlockedNotice(null)}
        sessionNotice={sessionNotice}
        onClearSessionNotice={() => setSessionNotice(null)}
        onLoginSuccess={(loggedUser) => {
          setBlockedNotice(null);
          setSessionNotice(null);
          setGetFreeSession(null);
          handleClearPendingReferral();
          setUser(loggedUser);
        }}
        onOpenAdmin={() => setMode('admin')}
        onOpenGetFree={(session) => setGetFreeSession(session)}
      />
    );
  }

  if (user.account_stage !== 'active') {
    return (
      <>
        <ActivationView
          user={user}
          lang={lang}
          onLangChange={setLang}
          settings={settings}
          onActivated={(updatedUser) => setUser(updatedUser)}
          onLogout={handleUserLogout}
        />
        <SupportChatWidget user={user} lang={lang} />
      </>
    );
  }

  return (
    <>
      <StoreView
        user={user}
        lang={lang}
        onLangChange={setLang}
        settings={settings}
        onLogout={handleUserLogout}
        onAccountBlocked={handleAccountBlocked}
        onSessionExpired={handleSessionExpired}
      />
      <SupportChatWidget user={user} lang={lang} />
    </>
  );
}
