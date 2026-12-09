import { useEffect, useState } from 'react';
import { AlertTriangle, ArrowLeft, Eye, EyeOff, Lock, Shield, User } from 'lucide-react';
import { ApiError, apiRequest } from '../api';
import { TRANSLATIONS } from '../i18n';
import type { AdminUser, Language } from '../types';
import { LanguageSwitcher } from './LanguageSwitcher';

interface AdminLoginViewProps {
  lang: Language;
  onLangChange: (lang: Language) => void;
  onBack: () => void;
  onAdminLoginSuccess: (admin: AdminUser) => void;
}

function formatCountdown(seconds: number): string {
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function AdminLoginView({
  lang,
  onLangChange,
  onBack,
  onAdminLoginSuccess,
}: AdminLoginViewProps) {
  const t = TRANSLATIONS[lang];
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  const [challengeUsername, setChallengeUsername] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lockRemainingSec, setLockRemainingSec] = useState(0);

  useEffect(() => {
    if (lockRemainingSec <= 0) return;
    const id = window.setInterval(() => {
      setLockRemainingSec((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(id);
  }, [lockRemainingSec]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{
        admin?: AdminUser;
        requires2fa?: boolean;
        challengeToken?: string;
        username?: string;
      }>('/api/admin/login', {
        method: 'POST',
        body: { username: username.trim(), password },
      });

      if (res.requires2fa && res.challengeToken) {
        setChallengeToken(res.challengeToken);
        setChallengeUsername(res.username || username.trim());
        setTotpCode('');
        setPassword('');
        return;
      }

      if (res.admin) {
        onAdminLoginSuccess(res.admin);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
        if (err.data.locked && typeof err.data.remainingSec === 'number') {
          setLockRemainingSec(err.data.remainingSec);
        }
      } else {
        setError(lang === 'ar' ? 'تعذر تسجيل الدخول.' : 'Unable to sign in.');
      }
    } finally {
      setLoading(false);
    }
  }

  async function handleVerify2fa(e: React.FormEvent) {
    e.preventDefault();
    if (!challengeToken) return;
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ admin: AdminUser }>('/api/admin/login/verify-2fa', {
        method: 'POST',
        body: { challengeToken, code: totpCode.trim() },
      });
      onAdminLoginSuccess(res.admin);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
        if (err.data.challengeExpired) {
          setChallengeToken(null);
          setTotpCode('');
        }
        if (err.data.locked && typeof err.data.remainingSec === 'number') {
          setLockRemainingSec(err.data.remainingSec);
        }
      } else {
        setError(lang === 'ar' ? 'تعذر التحقق من رمز المصادقة الثنائية.' : 'Unable to verify 2FA code.');
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-white text-[#8C6D1F] flex flex-col">
      <header className="w-full border-b border-[#E8DFC8] bg-white px-4 sm:px-8 py-4">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{t.backToLogin}</span>
          </button>

          <LanguageSwitcher lang={lang} onChange={onLangChange} />
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-md bg-white border border-[#E8DFC8] rounded-xl p-6 sm:p-8 shadow-sm">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-10 h-10 rounded-lg bg-black text-[#D4AF37] flex items-center justify-center shrink-0">
              <Shield className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-display text-lg font-bold text-[#7A5B11]">
                {t.adminLoginTitle}
              </h1>
              <p className="text-xs text-[#9A7B2C]">{t.adminLoginDesc}</p>
            </div>
          </div>

          <p className="mb-5 text-xs text-[#9A7B2C] border-b border-[#EFE7D4] pb-4">
            {challengeToken
              ? lang === 'ar'
                ? `أدخل رمز تطبيق المصادقة المكون من 6 أرقام أو رمز الاسترداد للحساب "${challengeUsername}".`
                : `Enter the 6-digit authenticator code or a one-time recovery code for "${challengeUsername}".`
              : t.adminLockoutWarning}
          </p>

          {!challengeToken ? (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="admin-username"
                  className="block text-xs font-semibold text-[#7A5B11] mb-1.5"
                >
                  {t.adminUsername}
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-[#A68942] absolute top-1/2 -translate-y-1/2 start-3.5 pointer-events-none" />
                  <input
                    id="admin-username"
                    type="text"
                    required
                    disabled={lockRemainingSec > 0}
                    autoComplete="username"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className="w-full ps-10 pe-3.5 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] disabled:opacity-50"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="admin-password"
                  className="block text-xs font-semibold text-[#7A5B11] mb-1.5"
                >
                  {t.adminPassword}
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[#A68942] absolute top-1/2 -translate-y-1/2 start-3.5 pointer-events-none" />
                  <input
                    id="admin-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    disabled={lockRemainingSec > 0}
                    autoComplete="current-password"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full ps-10 pe-11 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] disabled:opacity-50"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute top-1/2 -translate-y-1/2 end-2.5 p-1.5 text-[#8C6D1F] hover:text-[#5F4509] cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {error && (
                <div className="p-3.5 rounded-lg border border-red-300 bg-red-50 text-red-800 text-xs font-semibold space-y-1">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{error}</span>
                  </div>
                  {lockRemainingSec > 0 && (
                    <p className="font-mono-tabular text-sm text-red-900 pt-1">
                      {formatCountdown(lockRemainingSec)}
                    </p>
                  )}
                </div>
              )}

              <button
                type="submit"
                disabled={loading || lockRemainingSec > 0}
                className="w-full py-2.5 px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                {loading ? t.signingIn : t.adminSignIn}
              </button>
            </form>
          ) : (
            <form onSubmit={handleVerify2fa} className="space-y-4">
              <div>
                <label
                  htmlFor="admin-totp-code"
                  className="block text-xs font-semibold text-[#7A5B11] mb-1.5"
                >
                  {lang === 'ar' ? 'رمز المصادقة / الاسترداد' : 'Authenticator / Recovery Code'}
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[#A68942] absolute top-1/2 -translate-y-1/2 start-3.5 pointer-events-none" />
                  <input
                    id="admin-totp-code"
                    type="text"
                    required
                    disabled={lockRemainingSec > 0}
                    autoComplete="one-time-code"
                    autoCapitalize="characters"
                    autoCorrect="off"
                    spellCheck={false}
                    placeholder="123456 or XXXX-XXXX"
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value)}
                    className="w-full ps-10 pe-3.5 py-2.5 text-sm font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] disabled:opacity-50"
                  />
                </div>
              </div>

              {error && (
                <div className="p-3.5 rounded-lg border border-red-300 bg-red-50 text-red-800 text-xs font-semibold space-y-1">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{error}</span>
                  </div>
                  {lockRemainingSec > 0 && (
                    <p className="font-mono-tabular text-sm text-red-900 pt-1">
                      {formatCountdown(lockRemainingSec)}
                    </p>
                  )}
                </div>
              )}

              <div className="flex flex-col gap-2">
                <button
                  type="submit"
                  disabled={loading || lockRemainingSec > 0}
                  className="w-full py-2.5 px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 text-white text-sm font-semibold transition-colors cursor-pointer"
                >
                  {loading
                    ? t.signingIn
                    : lang === 'ar'
                    ? 'التحقق والدخول'
                    : 'VERIFY 2FA & SIGN IN'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setChallengeToken(null);
                    setTotpCode('');
                    setError(null);
                  }}
                  className="w-full py-2 px-4 rounded-lg border border-[#E8DFC8] text-[#7A5B11] hover:bg-[#FAF7F0] text-xs font-semibold cursor-pointer"
                >
                  {lang === 'ar' ? 'العودة لتسجيل الدخول بكلمة المرور' : 'Back to Password Login'}
                </button>
              </div>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
