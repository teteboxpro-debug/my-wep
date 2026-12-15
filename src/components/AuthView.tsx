import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Crown,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  RefreshCw,
  Shield,
  Sparkles,
  UserPlus,
  X,
} from 'lucide-react';
import { ApiError, apiRequest } from '../api';
import { TRANSLATIONS } from '../i18n';
import type { ContactType, Language, PublicSettings, User } from '../types';
import { FreeVideosDownloadBox } from './FreeVideosDownloadBox';
import { GetFreeEntrySection, type GetFreeSession } from './GetFreeEntrySection';
import { LanguageSwitcher } from './LanguageSwitcher';

interface AuthViewProps {
  lang: Language;
  onLangChange: (lang: Language) => void;
  settings: PublicSettings;
  pendingReferralCode?: string;
  blockedNotice: string | null;
  onClearBlockedNotice: () => void;
  sessionNotice: string | null;
  onClearSessionNotice: () => void;
  onLoginSuccess: (user: User) => void;
  onOpenAdmin: () => void;
  onOpenGetFree: (session: GetFreeSession) => void;
}

interface PendingAccessState {
  requestId: number;
  statusToken: string;
  invoiceUrl: string | null;
  paymentStatus: string;
  requestStatus: string;
  telegramConfigured: boolean;
  paymentNotice?: string;
}

export function AuthView({
  lang,
  onLangChange,
  settings,
  pendingReferralCode = '',
  blockedNotice,
  onClearBlockedNotice,
  sessionNotice,
  onClearSessionNotice,
  onLoginSuccess,
  onOpenAdmin,
  onOpenGetFree,
}: AuthViewProps) {
  const t = TRANSLATIONS[lang];

  // Unified Login form state
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showLoginPwd, setShowLoginPwd] = useState(false);
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loginBlocked, setLoginBlocked] = useState(false);
  const [loginShowSupport, setLoginShowSupport] = useState(false);
  const [loginSupportLink, setLoginSupportLink] = useState('');

  // Two-store homepage toggle (false = show VIP STORE & FREE STORE selector buttons; true = open VIP login/registration panel)
  const [vipPanelOpen, setVipPanelOpen] = useState<boolean>(() =>
    Boolean(blockedNotice || sessionNotice)
  );

  useEffect(() => {
    if (blockedNotice || sessionNotice) {
      setVipPanelOpen(true);
    }
  }, [blockedNotice, sessionNotice]);

  // Modal selector
  const [activeModal, setActiveModal] = useState<'none' | 'register' | 'request' | 'forgot'>(
    'none'
  );

  // Registration form state
  const [regContactType, setRegContactType] = useState<ContactType>('telegram');
  const [regContactValue, setRegContactValue] = useState('');
  const [regUsername, setRegUsername] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirmPassword, setRegConfirmPassword] = useState('');
  const [showRegPwd, setShowRegPwd] = useState(false);
  const [regLoading, setRegLoading] = useState(false);
  const [regError, setRegError] = useState<string | null>(null);

  // Request Access form state (preserved existing 200 Stars flow)
  const [reqUsername, setReqUsername] = useState('');
  const [reqContactType, setReqContactType] = useState<ContactType>('telegram');
  const [reqContactValue, setReqContactValue] = useState('');
  const [reqPassword, setReqPassword] = useState('');
  const [reqLoading, setReqLoading] = useState(false);
  const [reqError, setReqError] = useState<string | null>(null);
  const [pendingAccess, setPendingAccess] = useState<PendingAccessState | null>(null);
  const [checkingStatus, setCheckingStatus] = useState(false);

  // Forgot Password form state
  const [forgotContactType, setForgotContactType] = useState<ContactType>('telegram');
  const [forgotContactValue, setForgotContactValue] = useState('');
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotError, setForgotError] = useState<string | null>(null);
  const [forgotDone, setForgotDone] = useState(false);

  const supportHref =
    loginSupportLink ||
    settings.vip_support_contact_url ||
    settings.support_link ||
    settings.telegram_link ||
    '';

  const loginIdentifierLabel =
    lang === 'ar'
      ? 'معرّف المستخدم / معرف تيليجرام / رقم الهاتف'
      : lang === 'ru'
      ? 'ID пользователя / Telegram / Номер телефона'
      : 'User ID / Telegram Username / Phone Number';

  const loginIdentifierPlaceholder =
    lang === 'ar'
      ? 'مثال: 1234567 أو @username أو +967...'
      : lang === 'ru'
      ? '1234567, @username или +967...'
      : 'e.g. 1234567, @username, or +967...';

  const createAccountLabel =
    lang === 'ar'
      ? 'إنشاء حساب جديد'
      : lang === 'ru'
      ? 'Регистрация'
      : 'Create Account';

  const confirmPasswordLabel =
    lang === 'ar'
      ? 'تأكيد كلمة المرور'
      : lang === 'ru'
      ? 'Подтвердите пароль'
      : 'Confirm Password';

  const emailContactLabel =
    lang === 'ar' ? 'البريد الإلكتروني' : lang === 'ru' ? 'Email' : 'Email';

  const [liveSettings, setLiveSettings] = useState<PublicSettings>(settings);

  useEffect(() => {
    setLiveSettings(settings);
  }, [settings]);

  useEffect(() => {
    let active = true;
    void apiRequest<{ settings: PublicSettings }>('/api/settings/public')
      .then((res) => {
        if (active && res.settings) {
          setLiveSettings(res.settings);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const safeHttpUrl = (raw?: string): string | null => {
    if (!raw) return null;
    const trimmed = raw.trim();
    return /^https?:\/\//i.test(trimmed) ? trimmed : null;
  };

  const appleDownloadHref =
    liveSettings.apple_app_enabled === '1' ? safeHttpUrl(liveSettings.apple_app_url) : null;
  const androidDownloadHref =
    liveSettings.android_app_enabled === '1' ? safeHttpUrl(liveSettings.android_app_url) : null;

  // Poll server payment status while request modal is showing an unpaid Stars invoice
  useEffect(() => {
    if (
      activeModal !== 'request' ||
      !pendingAccess ||
      pendingAccess.paymentStatus === 'paid'
    ) {
      return;
    }

    const interval = window.setInterval(async () => {
      try {
        const res = await apiRequest<{
          paymentStatus: string;
          requestStatus: string;
        }>(
          `/api/auth/request-access/${pendingAccess.requestId}/status?token=${encodeURIComponent(
            pendingAccess.statusToken
          )}`
        );
        setPendingAccess((prev) =>
          prev
            ? {
                ...prev,
                paymentStatus: res.paymentStatus,
                requestStatus: res.requestStatus,
              }
            : null
        );
      } catch {
        // ignore transient poll failures
      }
    }, 5000);

    return () => window.clearInterval(interval);
  }, [activeModal, pendingAccess]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoginError(null);
    setLoginBlocked(false);
    setLoginShowSupport(false);
    onClearBlockedNotice();
    onClearSessionNotice();
    setLoginLoading(true);

    try {
      const res = await apiRequest<{ user: User }>('/api/auth/login', {
        method: 'POST',
        body: { identifier: identifier.trim(), password },
      });
      onLoginSuccess(res.user);
    } catch (err) {
      if (err instanceof ApiError) {
        if (typeof err.data.supportLink === 'string' && err.data.supportLink) {
          setLoginSupportLink(err.data.supportLink);
        }
        if (err.data.blocked) {
          setLoginBlocked(true);
          setLoginShowSupport(true);
          setLoginError(err.message);
        } else {
          setLoginError(err.message);
          if (err.data.showSupport) {
            setLoginShowSupport(true);
          }
        }
      } else {
        setLoginError('Unable to sign in.');
      }
    } finally {
      setLoginLoading(false);
    }
  }

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    setRegError(null);

    if (regContactType === 'whatsapp') {
      const stripped = regContactValue.trim().replace(/[\s\-().]/g, '');
      if (!stripped.startsWith('+') && !stripped.startsWith('00')) {
        setRegError(
          lang === 'ar'
            ? 'يجب إدخال رقم واتساب مع مفتاح الدولة الدولي (مثال: +967, +966, +971, +20).'
            : lang === 'ru'
            ? 'Укажите номер WhatsApp с международным кодом страны (например: +967, +966, +971, +20).'
            : 'WhatsApp phone number must include the international country calling code (e.g. +967, +966, +971, +20).'
        );
        return;
      }
    }

    if (regContactType === 'email') {
      const emailTrimmed = regContactValue.trim();
      if (
        emailTrimmed.length > 254 ||
        emailTrimmed.includes('..') ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(emailTrimmed)
      ) {
        setRegError(
          lang === 'ar'
            ? 'يرجى إدخال عنوان بريد إلكتروني صحيح (مثال: name@example.com).'
            : lang === 'ru'
            ? 'Введите корректный адрес электронной почты (например: name@example.com).'
            : 'Enter a valid email address (e.g. name@example.com).'
        );
        return;
      }
    }

    if (regPassword !== regConfirmPassword) {
      setRegError(t.passwordMismatch);
      return;
    }

    setRegLoading(true);
    try {
      const res = await apiRequest<{ ok: boolean; user: User }>('/api/auth/register', {
        method: 'POST',
        body: {
          contactType: regContactType,
          contactValue: regContactValue.trim(),
          username: regUsername.trim(),
          password: regPassword,
          confirmPassword: regConfirmPassword,
        },
      });
      setActiveModal('none');
      onLoginSuccess(res.user);
    } catch (err) {
      setRegError(err instanceof Error ? err.message : 'Unable to register account.');
    } finally {
      setRegLoading(false);
    }
  }

  async function handleRequestAccess(e: React.FormEvent) {
    e.preventDefault();
    setReqError(null);
    setReqLoading(true);
    try {
      const res = await apiRequest<PendingAccessState>('/api/auth/request-access', {
        method: 'POST',
        body: {
          username: reqUsername,
          contactType: reqContactType,
          contactValue: reqContactValue,
          password: reqPassword,
        },
      });
      setPendingAccess(res);
    } catch (err) {
      setReqError(err instanceof Error ? err.message : 'Unable to submit request.');
    } finally {
      setReqLoading(false);
    }
  }

  async function refreshPaymentStatus() {
    if (!pendingAccess) return;
    setCheckingStatus(true);
    try {
      const res = await apiRequest<{
        paymentStatus: string;
        requestStatus: string;
      }>(
        `/api/auth/request-access/${pendingAccess.requestId}/status?token=${encodeURIComponent(
          pendingAccess.statusToken
        )}`
      );
      setPendingAccess((prev) =>
        prev
          ? {
              ...prev,
              paymentStatus: res.paymentStatus,
              requestStatus: res.requestStatus,
            }
          : null
      );
    } catch {
      // keep existing status
    } finally {
      setCheckingStatus(false);
    }
  }

  async function handleForgotPassword(e: React.FormEvent) {
    e.preventDefault();
    setForgotError(null);
    setForgotLoading(true);
    try {
      await apiRequest('/api/auth/forgot-password', {
        method: 'POST',
        body: {
          contactType: forgotContactType,
          contactValue: forgotContactValue,
        },
      });
      setForgotDone(true);
    } catch (err) {
      setForgotError(err instanceof Error ? err.message : 'Unable to submit request.');
    } finally {
      setForgotLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-white text-[#8C6D1F] flex flex-col relative overflow-x-clip">
      {/* Ambient Animated Text & Floating Hearts in Empty Desktop Side Areas */}
      <div
        aria-hidden="true"
        className="hidden lg:flex pointer-events-none select-none absolute inset-y-24 left-4 xl:left-10 w-44 xl:w-60 z-0 flex-col justify-evenly items-center"
      >
        <div className="flex items-center gap-2 ambient-word-pink font-display text-xs xl:text-sm font-bold tracking-[0.18em]">
          <span className="ambient-heart">💖</span>
          <span>FAMILY</span>
          <span className="ambient-heart" style={{ animationDelay: '0.6s' }}>💗</span>
        </div>
        <div
          className="flex items-center gap-2 ambient-word-gold font-display text-xs xl:text-sm font-bold tracking-[0.16em]"
          style={{ animationDelay: '0.9s' }}
        >
          <span className="ambient-heart" style={{ animationDelay: '1.1s' }}>❤️</span>
          <span>MOTHER</span>
        </div>
        <div
          className="flex items-center gap-2 ambient-word-pink font-display text-xs xl:text-sm font-bold tracking-[0.14em]"
          style={{ animationDelay: '1.5s' }}
        >
          <span>I LOVE MOM</span>
          <span className="ambient-heart" style={{ animationDelay: '0.4s' }}>💘</span>
        </div>
        <div
          className="flex items-center gap-2 ambient-word-gold font-display text-xs xl:text-sm font-bold tracking-[0.18em]"
          style={{ animationDelay: '2.1s' }}
        >
          <span className="ambient-heart" style={{ animationDelay: '1.4s' }}>💗</span>
          <span>SISTER</span>
          <span className="ambient-heart" style={{ animationDelay: '2s' }}>💖</span>
        </div>
      </div>

      <div
        aria-hidden="true"
        className="hidden lg:flex pointer-events-none select-none absolute inset-y-24 right-4 xl:right-10 w-44 xl:w-60 z-0 flex-col justify-evenly items-center"
      >
        <div
          className="flex items-center gap-2 ambient-word-gold font-display text-xs xl:text-sm font-bold tracking-[0.18em]"
          style={{ animationDelay: '0.5s' }}
        >
          <span className="ambient-heart" style={{ animationDelay: '0.3s' }}>❤️</span>
          <span>FATHER</span>
          <span className="ambient-heart" style={{ animationDelay: '1.2s' }}>💘</span>
        </div>
        <div
          className="flex items-center gap-2 ambient-word-pink font-display text-xs xl:text-sm font-bold tracking-[0.16em]"
          style={{ animationDelay: '1.2s' }}
        >
          <span>BROTHER</span>
          <span className="ambient-heart" style={{ animationDelay: '1.7s' }}>💖</span>
        </div>
        <div
          className="flex items-center gap-2 ambient-word-gold font-display text-xs xl:text-sm font-bold tracking-[0.14em]"
          style={{ animationDelay: '1.8s' }}
        >
          <span className="ambient-heart" style={{ animationDelay: '0.8s' }}>💗</span>
          <span>I LOVE SISTER</span>
        </div>
        <div
          className="flex items-center gap-2 ambient-word-pink font-display text-xs xl:text-sm font-bold tracking-[0.14em]"
          style={{ animationDelay: '2.3s' }}
        >
          <span>I LOVE BROTHER</span>
          <span className="ambient-heart" style={{ animationDelay: '1.5s' }}>❤️</span>
        </div>
      </div>

      {/* Top Bar — Language selector on the left, Admin Dashboard button on the right */}
      <header
        dir="ltr"
        className="relative z-10 w-full border-b border-[#E8DFC8] bg-white px-3 sm:px-8 py-3 sm:py-4"
      >
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-2 sm:gap-4">
          <div className="shrink-0">
            <LanguageSwitcher lang={lang} onChange={onLangChange} />
          </div>

          <button
            type="button"
            onClick={onOpenAdmin}
            className="inline-flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Shield className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            <span>{t.adminDashboard}</span>
          </button>
        </div>
      </header>

      {/* Main Centered VIP Login Portal */}
      <main className="relative z-10 flex-1 flex items-center justify-center px-4 py-8 sm:py-12">
        <div className="w-full max-w-md">
          {/* Ambient Animated Ribbon in Empty Mobile/Tablet Top Space */}
          <div
            aria-hidden="true"
            dir="ltr"
            className="flex lg:hidden pointer-events-none select-none flex-wrap items-center justify-center gap-x-3 gap-y-1.5 mb-4 text-[10px] sm:text-[11px] font-display font-bold tracking-[0.14em]"
          >
            <span className="ambient-word-pink">FAMILY</span>
            <span className="ambient-heart">💘</span>
            <span className="ambient-word-gold" style={{ animationDelay: '0.6s' }}>FATHER</span>
            <span className="ambient-heart" style={{ animationDelay: '0.9s' }}>❤️</span>
            <span className="ambient-word-pink" style={{ animationDelay: '1.1s' }}>MOTHER</span>
            <span className="ambient-heart" style={{ animationDelay: '1.4s' }}>💗</span>
            <span className="ambient-word-gold" style={{ animationDelay: '1.6s' }}>I LOVE MOM</span>
          </div>

          <div className="text-center mb-6">
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-wide text-[#7A5B11]">
              {t.storeName}
            </h1>
            <p className="mt-2 text-sm text-[#9A7B2C]">{t.tagline}</p>

            {(appleDownloadHref || androidDownloadHref) && (
              <div
                dir="ltr"
                aria-label="Mobile App Downloads"
                className="mt-3.5 flex items-center justify-center gap-2 flex-nowrap"
              >
                {appleDownloadHref && (
                  <a
                    href={appleDownloadHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#D9C698] bg-[#FCFBF7] hover:bg-[#F3E9D2] hover:border-[#B8994B] text-[#6B4F0E] text-[11px] sm:text-xs font-semibold shadow-xs transition-colors whitespace-nowrap shrink-0"
                  >
                    <svg
                      viewBox="0 0 24 24"
                      fill="currentColor"
                      aria-hidden="true"
                      className="w-3.5 h-3.5 shrink-0"
                    >
                      <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M15.97 6.33c.64-.78 1.08-1.86.96-2.94-.93.04-2.05.62-2.71 1.4-.58.68-1.1 1.79-.96 2.84 1.04.08 2.07-.52 2.71-1.3z" />
                    </svg>
                    <span>App Store</span>
                  </a>
                )}

                {androidDownloadHref && (
                  <a
                    href={androidDownloadHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#D9C698] bg-[#FCFBF7] hover:bg-[#F3E9D2] hover:border-[#B8994B] text-[#6B4F0E] text-[11px] sm:text-xs font-semibold shadow-xs transition-colors whitespace-nowrap shrink-0"
                  >
                    <svg
                      viewBox="0 0 24 24"
                      fill="currentColor"
                      aria-hidden="true"
                      className="w-3.5 h-3.5 shrink-0"
                    >
                      <path d="M17.6 9.48l1.84-3.18c.16-.31.04-.69-.26-.85-.29-.15-.65-.06-.83.22l-1.88 3.24a11.463 11.463 0 0 0-8.94 0L5.65 5.67c-.19-.29-.58-.38-.87-.2-.28.18-.37.54-.22.83L6.4 9.48A10.78 10.78 0 0 0 1 18h22a10.78 10.78 0 0 0-5.4-8.52zM7 15.25a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5zm10 0a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5z" />
                    </svg>
                    <span>Android App</span>
                  </a>
                )}
              </div>
            )}
          </div>

          {sessionNotice && !blockedNotice && (
            <div className="mb-6 p-4 rounded-xl border border-[#DFD2B2] bg-[#FCFBF7] text-[#7A5B11] text-sm font-medium">
              {sessionNotice}
            </div>
          )}

          {(blockedNotice || (loginBlocked && loginError)) && (
            <div className="mb-6 p-4 rounded-xl border border-red-300 bg-red-50 text-red-800 text-sm">
              <p className="font-semibold">{blockedNotice || loginError}</p>
              {supportHref && (
                <a
                  href={supportHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-3 inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold transition-colors"
                >
                  <span>{t.contactSupport}</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          )}

          {!vipPanelOpen ? (
            <section className="bg-white border border-[#E8DFC8] rounded-xl p-6 sm:p-8 shadow-sm space-y-4">
              <div className="space-y-3">
                {/* 1. VIP STORE Main Button */}
                <button
                  type="button"
                  onClick={() => setVipPanelOpen(true)}
                  className="w-full inline-flex items-center justify-center gap-2.5 py-3.5 px-5 rounded-xl bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-display text-sm sm:text-base font-bold tracking-wider uppercase shadow-md hover:shadow-lg transition-all cursor-pointer"
                >
                  <Crown className="w-4 h-4 shrink-0" />
                  <span>
                    {lang === 'ar'
                      ? 'متجر VIP · VIP STORE'
                      : lang === 'ru'
                      ? 'VIP МАГАЗИН · VIP STORE'
                      : 'VIP STORE'}
                  </span>
                </button>

                {/* 2. FREE STORE Main Button */}
                <GetFreeEntrySection
                  lang={lang}
                  fallbackTelegramUrl={settings.telegram_link}
                  variant="store-button"
                  onUnlocked={onOpenGetFree}
                />
              </div>
            </section>
          ) : (
            <section className="bg-white border border-[#E8DFC8] rounded-xl p-6 sm:p-8 shadow-sm">
              <div className="flex items-center justify-between gap-3 mb-5">
                <h2 className="text-lg font-bold text-[#7A5B11]">{t.memberSignIn}</h2>
                <button
                  type="button"
                  onClick={() => setVipPanelOpen(false)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#DFD2B2] bg-[#FCFBF7] hover:bg-[#F5EEDB] text-[#7A5B11] text-xs font-semibold transition-colors cursor-pointer shrink-0"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>
                    {lang === 'ar' ? 'العودة' : lang === 'ru' ? 'Назад' : 'Back'}
                  </span>
                </button>
              </div>

              <form onSubmit={handleLogin} className="space-y-4">
                <div>
                  <label
                    htmlFor="login-identifier"
                    className="block text-sm font-semibold text-[#7A5B11] mb-1.5"
                  >
                    {loginIdentifierLabel}
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-[#A68942] absolute top-1/2 -translate-y-1/2 start-3.5 pointer-events-none" />
                    <input
                      id="login-identifier"
                      type="text"
                      required
                      autoComplete="username"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      placeholder={loginIdentifierPlaceholder}
                      className="w-full ps-10 pe-3.5 py-2.5 text-sm font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] focus:border-[#1D4ED8]"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="login-password"
                    className="block text-sm font-semibold text-[#7A5B11] mb-1.5"
                  >
                    {t.password}
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-[#A68942] absolute top-1/2 -translate-y-1/2 start-3.5 pointer-events-none" />
                    <input
                      id="login-password"
                      type={showLoginPwd ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={t.passwordPlaceholder}
                      className="w-full ps-10 pe-10 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] focus:border-[#1D4ED8]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowLoginPwd((v) => !v)}
                      aria-label={showLoginPwd ? 'Hide password' : 'Show password'}
                      className="absolute top-1/2 -translate-y-1/2 end-3 text-[#A68942] hover:text-[#7A5B11] cursor-pointer"
                    >
                      {showLoginPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {loginError && !loginBlocked && (
                  <div className="p-3.5 rounded-lg border border-red-200 bg-red-50 text-red-700 text-xs font-medium space-y-2.5">
                    <p>{loginError}</p>
                    {loginShowSupport && supportHref && (
                      <a
                        href={supportHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold transition-colors"
                      >
                        <span>{t.contactSupport}</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <button
                    type="submit"
                    disabled={loginLoading}
                    className="w-full py-2.5 px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer"
                  >
                    {loginLoading ? t.signingIn : t.login}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRegError(null);
                      setRegContactValue('');
                      setRegUsername('');
                      setRegPassword('');
                      setRegConfirmPassword('');
                      setActiveModal('register');
                    }}
                    className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-black hover:bg-[#1E1A10] text-[#E5B83B] border border-[#D4AF37] text-sm font-semibold transition-colors cursor-pointer"
                  >
                    <UserPlus className="w-4 h-4 shrink-0" />
                    <span>{createAccountLabel}</span>
                  </button>
                </div>
              </form>

              {/* Preserved Existing Access & Forgot Password options */}
              <div className="mt-5 pt-5 border-t border-[#EFE7D4]">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setReqError(null);
                      setPendingAccess(null);
                      setActiveModal('request');
                    }}
                    className="w-full py-2.5 px-3 rounded-lg border border-[#DFD2B2] bg-[#FCFBF7] hover:bg-[#F5EEDB] text-[#7A5B11] text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer"
                  >
                    {t.requestAccessCode}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setForgotError(null);
                      setForgotDone(false);
                      setActiveModal('forgot');
                    }}
                    className="w-full py-2.5 px-3 rounded-lg border border-[#DFD2B2] bg-[#FCFBF7] hover:bg-[#F5EEDB] text-[#7A5B11] text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer"
                  >
                    {t.forgotPassword}
                  </button>
                </div>
              </div>

              {/* Permanent FREE STORE Entry Button */}
              <GetFreeEntrySection
                lang={lang}
                fallbackTelegramUrl={settings.telegram_link}
                variant="card-divider"
                onUnlocked={onOpenGetFree}
              />
            </section>
          )}

          {/* Relocated FREE VIDEOS Box (below VIP STORE & FREE STORE buttons, above black announcement box) */}
          <div className="mt-5">
            <FreeVideosDownloadBox lang={lang} />
          </div>
        </div>
      </main>

      {/* Bottom Backup Platform Notice & Gold App Download Buttons (slightly above footer) */}
      <section
        aria-label="Backup Platform Notice"
        className="relative z-10 w-full px-4 pt-2 pb-8"
      >
        <div className="max-w-md mx-auto flex flex-col items-center gap-4">
          <div className="w-full max-w-[300px] sm:max-w-[320px] rounded-xl bg-gradient-to-b from-[#12151C] via-[#0B0D12] to-[#08090C] border border-[#D4AF37]/70 shadow-[0_14px_34px_rgba(212,175,55,0.18)] px-5 py-7 text-center">
            <div className="mx-auto mb-3.5 h-0.5 w-12 rounded-full bg-gradient-to-r from-transparent via-[#E5B83B] to-transparent" />
            <p className="text-xs sm:text-[13px] font-medium leading-relaxed text-[#F3D27A]">
              {lang === 'ar'
                ? 'في حال تعذّر الوصول إلى منصتنا، ستجد رابط المنصة الاحتياطية داخل التطبيق.'
                : lang === 'ru'
                ? 'Если платформа станет недоступна, ссылку на резервную платформу вы найдёте внутри приложения.'
                : 'In case this platform becomes unavailable, you can find our backup platform link inside the app.'}
            </p>
            <div className="mx-auto mt-3.5 h-0.5 w-12 rounded-full bg-gradient-to-r from-transparent via-[#E5B83B] to-transparent" />
          </div>

          {(appleDownloadHref || androidDownloadHref) && (
            <div
              dir="ltr"
              className={`w-full grid gap-3 ${
                appleDownloadHref && androidDownloadHref
                  ? 'grid-cols-2 max-w-md'
                  : 'grid-cols-1 max-w-[230px]'
              }`}
            >
              {appleDownloadHref && (
                <a
                  href={appleDownloadHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 min-h-[46px] px-3 py-2.5 rounded-xl bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] hover:from-[#B48410] hover:via-[#D4A629] hover:to-[#B48410] text-[#1A1200] border border-[#F3D27A]/70 shadow-[0_6px_18px_rgba(212,175,55,0.28)] text-[11px] sm:text-xs font-bold tracking-wide uppercase text-center transition-all"
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="currentColor"
                    aria-hidden="true"
                    className="w-4 h-4 shrink-0"
                  >
                    <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M15.97 6.33c.64-.78 1.08-1.86.96-2.94-.93.04-2.05.62-2.71 1.4-.58.68-1.1 1.79-.96 2.84 1.04.08 2.07-.52 2.71-1.3z" />
                  </svg>
                  <span>
                    {lang === 'ar'
                      ? 'متجر آبل ستور'
                      : lang === 'ru'
                      ? 'APPLE APP STORE'
                      : 'APPLE APP STORE'}
                  </span>
                </a>
              )}

              {androidDownloadHref && (
                <a
                  href={androidDownloadHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 min-h-[46px] px-3 py-2.5 rounded-xl bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] hover:from-[#B48410] hover:via-[#D4A629] hover:to-[#B48410] text-[#1A1200] border border-[#F3D27A]/70 shadow-[0_6px_18px_rgba(212,175,55,0.28)] text-[11px] sm:text-xs font-bold tracking-wide uppercase text-center transition-all"
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="currentColor"
                    aria-hidden="true"
                    className="w-4 h-4 shrink-0"
                  >
                    <path d="M17.6 9.48l1.84-3.18c.16-.31.04-.69-.26-.85-.29-.15-.65-.06-.83.22l-1.88 3.24a11.463 11.463 0 0 0-8.94 0L5.65 5.67c-.19-.29-.58-.38-.87-.2-.28.18-.37.54-.22.83L6.4 9.48A10.78 10.78 0 0 0 1 18h22a10.78 10.78 0 0 0-5.4-8.52zM7 15.25a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5zm10 0a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5z" />
                  </svg>
                  <span>
                    {lang === 'ar'
                      ? 'تحميل أندرويد'
                      : lang === 'ru'
                      ? 'СКАЧАТЬ ANDROID'
                      : 'ANDROID DOWNLOAD'}
                  </span>
                </a>
              )}
            </div>
          )}

          {/* Ambient Animated Ribbon in Empty Mobile/Tablet Bottom Space */}
          <div
            aria-hidden="true"
            dir="ltr"
            className="flex lg:hidden pointer-events-none select-none flex-wrap items-center justify-center gap-x-3 gap-y-1.5 pt-2 text-[10px] sm:text-[11px] font-display font-bold tracking-[0.14em]"
          >
            <span className="ambient-word-gold">SISTER</span>
            <span className="ambient-heart">💖</span>
            <span className="ambient-word-pink" style={{ animationDelay: '0.7s' }}>BROTHER</span>
            <span className="ambient-heart" style={{ animationDelay: '1.1s' }}>💘</span>
            <span className="ambient-word-gold" style={{ animationDelay: '1.3s' }}>I LOVE SISTER</span>
            <span className="ambient-heart" style={{ animationDelay: '1.7s' }}>💗</span>
            <span className="ambient-word-pink" style={{ animationDelay: '1.9s' }}>I LOVE BROTHER</span>
          </div>
        </div>
      </section>

      {/* Footer Contact Info */}
      <footer className="relative z-10 border-t border-[#E8DFC8] bg-white px-4 sm:px-8 py-5">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[#9A7B2C]">
          <span>{settings.store_contact_info || t.storeName}</span>
          <div className="flex flex-wrap items-center gap-4">
            {settings.telegram_link && (
              <a
                href={settings.telegram_link}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-[#5F4509] underline-offset-4 hover:underline"
              >
                {t.telegram}
              </a>
            )}
            {settings.whatsapp_link && (
              <a
                href={settings.whatsapp_link}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-[#5F4509] underline-offset-4 hover:underline"
              >
                {t.whatsapp}
              </a>
            )}
            {settings.support_link && (
              <a
                href={settings.support_link}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-[#5F4509] underline-offset-4 hover:underline"
              >
                {t.support}
              </a>
            )}
          </div>
        </div>
      </footer>

      {/* New User Registration Modal */}
      {activeModal === 'register' && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E8DFC8] rounded-xl w-full max-w-lg p-6 sm:p-7 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-4 mb-4">
              <div>
                <h3 className="text-lg font-bold text-[#7A5B11]">{createAccountLabel}</h3>
                <p className="mt-1 text-xs text-[#9A7B2C] leading-relaxed">
                  {lang === 'ar'
                    ? 'اختر وسيلة التواصل المفضلة لديك لاستلام رمز تفعيل الدخول إلى المتجر. قم بتعيين كلمة المرور لإنشاء حساب VIP الخاص بك.'
                    : lang === 'ru'
                    ? 'Выберите удобный способ связи для получения кода активации входа в магазин. Задайте пароль, чтобы создать VIP-аккаунт.'
                    : 'Choose your preferred contact method to receive your store login activation code. Set your password to create your VIP account.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveModal('none')}
                aria-label={t.close}
                className="p-1.5 rounded-lg text-[#8C6D1F] hover:bg-[#FAF7F0] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleRegister} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#7A5B11] mb-1.5">
                  {t.contactMethod}
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setRegContactType('telegram');
                      setRegError(null);
                    }}
                    className={`py-2.5 px-2 rounded-lg text-[11px] sm:text-xs font-semibold border transition-colors text-center leading-tight cursor-pointer ${
                      regContactType === 'telegram'
                        ? 'bg-[#1D4ED8] text-white border-[#1D4ED8]'
                        : 'bg-white text-[#8C6D1F] border-[#DFD2B2] hover:bg-[#FAF7F0]'
                    }`}
                  >
                    {t.telegramUsername}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRegContactType('whatsapp');
                      setRegError(null);
                    }}
                    className={`py-2.5 px-2 rounded-lg text-[11px] sm:text-xs font-semibold border transition-colors text-center leading-tight cursor-pointer ${
                      regContactType === 'whatsapp'
                        ? 'bg-[#1D4ED8] text-white border-[#1D4ED8]'
                        : 'bg-white text-[#8C6D1F] border-[#DFD2B2] hover:bg-[#FAF7F0]'
                    }`}
                  >
                    {t.whatsappNumber}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRegContactType('email');
                      setRegError(null);
                    }}
                    className={`py-2.5 px-2 rounded-lg text-[11px] sm:text-xs font-semibold border transition-colors text-center leading-tight cursor-pointer ${
                      regContactType === 'email'
                        ? 'bg-[#1D4ED8] text-white border-[#1D4ED8]'
                        : 'bg-white text-[#8C6D1F] border-[#DFD2B2] hover:bg-[#FAF7F0]'
                    }`}
                  >
                    {emailContactLabel}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#7A5B11] mb-1.5">
                  {regContactType === 'telegram'
                    ? t.telegramUsername
                    : regContactType === 'whatsapp'
                    ? t.whatsappNumber
                    : emailContactLabel}
                </label>
                <input
                  type={
                    regContactType === 'email'
                      ? 'email'
                      : regContactType === 'whatsapp'
                      ? 'tel'
                      : 'text'
                  }
                  required
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={regContactValue}
                  onChange={(e) => setRegContactValue(e.target.value)}
                  placeholder={
                    regContactType === 'telegram'
                      ? '@username'
                      : regContactType === 'whatsapp'
                      ? lang === 'ar'
                        ? 'أدخل رقم هاتفك مع مفتاح الدولة.'
                        : lang === 'ru'
                        ? 'Введите номер телефона с кодом страны.'
                        : 'Enter your phone number with country code.'
                      : lang === 'ar'
                      ? 'أدخل عنوان بريدك الإلكتروني.'
                      : lang === 'ru'
                      ? 'Введите адрес электронной почты.'
                      : 'Enter your email address.'
                  }
                  className="w-full px-3.5 py-2.5 text-sm font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                />
                {regContactType === 'whatsapp' && (
                  <p className="mt-1.5 text-[11px] text-[#9A7B2C]">
                    {lang === 'ar'
                      ? 'يجب تضمين مفتاح الدولة الدولي (أمثلة: +967 ، +966 ، +971 ، +20).'
                      : lang === 'ru'
                      ? 'Требуется международный код страны (примеры: +967, +966, +971, +20).'
                      : 'International country calling code is required (examples: +967, +966, +971, +20).'}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#7A5B11] mb-1.5">
                  {t.usernameOptional}
                </label>
                <input
                  type="text"
                  value={regUsername}
                  onChange={(e) => setRegUsername(e.target.value)}
                  placeholder={t.usernamePlaceholder}
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#7A5B11] mb-1.5">
                  {t.password}
                </label>
                <div className="relative">
                  <input
                    type={showRegPwd ? 'text' : 'password'}
                    required
                    minLength={6}
                    autoCapitalize="none"
                    autoCorrect="off"
                    value={regPassword}
                    onChange={(e) => setRegPassword(e.target.value)}
                    placeholder={t.passwordPlaceholder}
                    className="w-full ps-3.5 pe-10 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowRegPwd((v) => !v)}
                    aria-label={showRegPwd ? 'Hide password' : 'Show password'}
                    className="absolute top-1/2 -translate-y-1/2 end-3 text-[#A68942] hover:text-[#7A5B11] cursor-pointer"
                  >
                    {showRegPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#7A5B11] mb-1.5">
                  {confirmPasswordLabel}
                </label>
                <input
                  type={showRegPwd ? 'text' : 'password'}
                  required
                  minLength={6}
                  autoCapitalize="none"
                  autoCorrect="off"
                  value={regConfirmPassword}
                  onChange={(e) => setRegConfirmPassword(e.target.value)}
                  placeholder={confirmPasswordLabel}
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                />
              </div>

              {regError && (
                <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-red-700 text-xs font-medium">
                  {regError}
                </div>
              )}

              <button
                type="submit"
                disabled={regLoading}
                className="w-full py-2.5 px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                {regLoading ? t.submitting : createAccountLabel}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Request Access Code Modal */}
      {activeModal === 'request' && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E8DFC8] rounded-xl w-full max-w-lg p-6 sm:p-7 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-4 mb-4">
              <div>
                <h3 className="text-lg font-bold text-[#7A5B11]">{t.requestAccessTitle}</h3>
                <p className="mt-1 text-xs text-[#9A7B2C] leading-relaxed">
                  {t.requestAccessDesc}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveModal('none')}
                aria-label={t.close}
                className="p-1.5 rounded-lg text-[#8C6D1F] hover:bg-[#FAF7F0] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {!pendingAccess ? (
              <form onSubmit={handleRequestAccess} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-[#7A5B11] mb-1.5">
                    {t.contactMethod}
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setReqContactType('telegram')}
                      className={`py-2 px-3 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                        reqContactType === 'telegram'
                          ? 'bg-[#1D4ED8] text-white border-[#1D4ED8]'
                          : 'bg-white text-[#8C6D1F] border-[#DFD2B2] hover:bg-[#FAF7F0]'
                      }`}
                    >
                      {t.telegramUsername}
                    </button>
                    <button
                      type="button"
                      onClick={() => setReqContactType('whatsapp')}
                      className={`py-2 px-3 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                        reqContactType === 'whatsapp'
                          ? 'bg-[#1D4ED8] text-white border-[#1D4ED8]'
                          : 'bg-white text-[#8C6D1F] border-[#DFD2B2] hover:bg-[#FAF7F0]'
                      }`}
                    >
                      {t.whatsappNumber}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#7A5B11] mb-1.5">
                    {reqContactType === 'telegram' ? t.telegramUsername : t.whatsappNumber}
                  </label>
                  <input
                    type="text"
                    required
                    value={reqContactValue}
                    onChange={(e) => setReqContactValue(e.target.value)}
                    placeholder={
                      reqContactType === 'telegram'
                        ? t.telegramPlaceholder
                        : t.whatsappPlaceholder
                    }
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#7A5B11] mb-1.5">
                    {t.usernameOptional}
                  </label>
                  <input
                    type="text"
                    value={reqUsername}
                    onChange={(e) => setReqUsername(e.target.value)}
                    placeholder={t.usernamePlaceholder}
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#7A5B11] mb-1.5">
                    {t.choosePassword}
                  </label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={reqPassword}
                    onChange={(e) => setReqPassword(e.target.value)}
                    placeholder={t.passwordPlaceholder}
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                  />
                </div>

                <div className="p-3.5 rounded-lg border border-[#E8DFC8] bg-[#FCFBF7]">
                  <div className="flex items-center gap-2 text-xs font-bold text-[#7A5B11]">
                    <Sparkles className="w-4 h-4 shrink-0" />
                    <span>{t.starsFeeTitle}</span>
                  </div>
                  <p className="mt-1 text-xs text-[#9A7B2C] leading-relaxed">
                    {t.starsFeeDesc}
                  </p>
                </div>

                {reqError && (
                  <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-red-700 text-xs font-medium">
                    {reqError}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={reqLoading}
                  className="w-full py-2.5 px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer"
                >
                  {reqLoading ? t.submitting : t.submitAndPayStars}
                </button>
              </form>
            ) : pendingAccess.paymentStatus === 'paid' ? (
              <div className="space-y-4 py-2">
                <div className="p-4 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-900">
                  <div className="flex items-center gap-2 font-bold text-sm">
                    <CheckCircle2 className="w-5 h-5 shrink-0" />
                    <span>{t.paymentVerifiedTitle}</span>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed">{t.paymentVerifiedDesc}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveModal('none')}
                  className="w-full py-2.5 px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-sm font-semibold cursor-pointer"
                >
                  {t.close}
                </button>
              </div>
            ) : (
              <div className="space-y-4 py-2">
                {pendingAccess.invoiceUrl ? (
                  <>
                    <div className="p-4 rounded-xl border border-[#E8DFC8] bg-[#FCFBF7] space-y-2">
                      <p className="text-sm font-bold text-[#7A5B11]">
                        {t.starsFeeTitle}
                      </p>
                      <p className="text-xs text-[#9A7B2C]">{t.waitingServerPayment}</p>
                    </div>
                    <a
                      href={pendingAccess.invoiceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-sm font-semibold transition-colors"
                    >
                      <span>{t.openTelegramPayment}</span>
                      <ExternalLink className="w-4 h-4" />
                    </a>
                  </>
                ) : (
                  <div className="p-4 rounded-xl border border-amber-200 bg-amber-50 text-amber-900 text-xs space-y-1.5">
                    <p className="font-semibold">{t.paymentNotConfigured}</p>
                    {pendingAccess.paymentNotice && <p>{pendingAccess.paymentNotice}</p>}
                  </div>
                )}

                <button
                  type="button"
                  onClick={refreshPaymentStatus}
                  disabled={checkingStatus}
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${checkingStatus ? 'animate-spin' : ''}`} />
                  <span>{t.checkPaymentStatus}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Forgot Password Modal */}
      {activeModal === 'forgot' && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E8DFC8] rounded-xl w-full max-w-md p-6 sm:p-7 shadow-xl">
            <div className="flex items-start justify-between gap-4 mb-4">
              <div>
                <h3 className="text-lg font-bold text-[#7A5B11]">{t.forgotPasswordTitle}</h3>
                <p className="mt-1 text-xs text-[#9A7B2C] leading-relaxed">
                  {t.forgotPasswordDesc}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveModal('none')}
                aria-label={t.close}
                className="p-1.5 rounded-lg text-[#8C6D1F] hover:bg-[#FAF7F0] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {forgotDone ? (
              <div className="space-y-4">
                <div className="p-4 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-900 text-xs leading-relaxed font-medium">
                  {t.recoverySubmitted}
                </div>
                <button
                  type="button"
                  onClick={() => setActiveModal('none')}
                  className="w-full py-2.5 px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-sm font-semibold cursor-pointer"
                >
                  {t.close}
                </button>
              </div>
            ) : (
              <form onSubmit={handleForgotPassword} className="space-y-4">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setForgotContactType('telegram')}
                    className={`py-2 px-3 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                      forgotContactType === 'telegram'
                        ? 'bg-[#1D4ED8] text-white border-[#1D4ED8]'
                        : 'bg-white text-[#8C6D1F] border-[#DFD2B2] hover:bg-[#FAF7F0]'
                    }`}
                  >
                    {t.telegramUsername}
                  </button>
                  <button
                    type="button"
                    onClick={() => setForgotContactType('whatsapp')}
                    className={`py-2 px-3 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                      forgotContactType === 'whatsapp'
                        ? 'bg-[#1D4ED8] text-white border-[#1D4ED8]'
                        : 'bg-white text-[#8C6D1F] border-[#DFD2B2] hover:bg-[#FAF7F0]'
                    }`}
                  >
                    {t.whatsappNumber}
                  </button>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#7A5B11] mb-1.5">
                    {forgotContactType === 'telegram'
                      ? t.telegramUsername
                      : t.whatsappNumber}
                  </label>
                  <input
                    type="text"
                    required
                    value={forgotContactValue}
                    onChange={(e) => setForgotContactValue(e.target.value)}
                    placeholder={
                      forgotContactType === 'telegram'
                        ? t.telegramPlaceholder
                        : t.whatsappPlaceholder
                    }
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                  />
                </div>

                {forgotError && (
                  <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-red-700 text-xs font-medium">
                    {forgotError}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={forgotLoading}
                  className="w-full py-2.5 px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer"
                >
                  {forgotLoading ? t.submitting : t.submitRecovery}
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
