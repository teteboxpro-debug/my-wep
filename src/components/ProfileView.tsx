import { useState } from 'react';
import { Check, CheckCircle2, Copy, KeyRound, LogOut, User as UserIcon } from 'lucide-react';
import { apiRequest } from '../api';
import { TRANSLATIONS } from '../i18n';
import type { Language, User } from '../types';
import { BalancePortal } from './BalancePortal';

interface ProfileViewProps {
  user: User;
  lang: Language;
  onLogout: () => Promise<void>;
  onBalanceChanged?: (newBalance: number) => void;
  balanceRefreshTrigger?: number;
}

export function ProfileView({
  user,
  lang,
  onLogout,
  onBalanceChanged,
  balanceRefreshTrigger = 0,
}: ProfileViewProps) {
  const t = TRANSLATIONS[lang];

  const [showChangeForm, setShowChangeForm] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [copiedId, setCopiedId] = useState(false);

  async function handleCopyUserId() {
    try {
      await navigator.clipboard.writeText(user.user_code);
      setCopiedId(true);
      window.setTimeout(() => setCopiedId(false), 2000);
    } catch {
      const el = document.createElement('textarea');
      el.value = user.user_code;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
      setCopiedId(true);
      window.setTimeout(() => setCopiedId(false), 2000);
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(false);

    if (newPassword !== confirmPassword) {
      setError(t.passwordMismatch);
      return;
    }

    setLoading(true);
    try {
      await apiRequest('/api/auth/change-password', {
        method: 'POST',
        body: { currentPassword, newPassword },
      });
      setSuccess(true);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update password.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="max-w-4xl space-y-8">
      <div className="border-b border-[#E8DFC8] pb-5">
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#7A5B11]">
          {t.profileTitle}
        </h1>
      </div>

      {/* Permanent 7-Digit User ID Highlight Card */}
      <section className="bg-black border border-[#292317] rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs text-[#BFA043]">
            {lang === 'ar'
              ? 'معرّف المستخدم الدائم (7 أرقام)'
              : lang === 'ru'
              ? 'Постоянный 7-значный ID пользователя'
              : 'Permanent 7-Digit User ID'}
          </p>
          <p className="mt-1 font-mono-tabular text-2xl sm:text-3xl font-bold tracking-widest text-[#ECD06F]">
            {user.user_code}
          </p>
        </div>
        <button
          type="button"
          onClick={handleCopyUserId}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold shrink-0 cursor-pointer"
        >
          {copiedId ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
          <span>{copiedId ? t.copied : t.copy}</span>
        </button>
      </section>

      {/* Member Info */}
      <section className="bg-white border border-[#E8DFC8] rounded-xl p-4 sm:p-6 space-y-5">
        <div className="flex items-center gap-3.5 pb-4 border-b border-[#EFE7D4]">
          <div className="w-11 h-11 rounded-xl bg-black text-[#D4AF37] flex items-center justify-center shrink-0">
            <UserIcon className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-[#7A5B11] truncate">{user.username}</h2>
            <p className="text-xs text-[#9A7B2C] break-all">
              {user.contact_type.toUpperCase()} · {user.contact_value}
            </p>
          </div>
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
          <div>
            <dt className="text-xs text-[#A68942]">
              {lang === 'ar' ? 'معرّف المستخدم' : lang === 'ru' ? 'ID пользователя' : 'User ID'}
            </dt>
            <dd className="mt-1 font-semibold text-[#5F4509] font-mono-tabular">
              {user.user_code}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[#A68942]">{t.username}</dt>
            <dd className="mt-1 font-semibold text-[#5F4509]">{user.username}</dd>
          </div>
          <div>
            <dt className="text-xs text-[#A68942]">{t.contactInfo}</dt>
            <dd className="mt-1 font-semibold text-[#5F4509] font-mono-tabular break-all">
              {user.contact_type.toUpperCase()}: {user.contact_value}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[#A68942]">{t.accountStatus}</dt>
            <dd className="mt-1 font-semibold text-emerald-700">
              {user.status === 'active'
                ? t.statusActive
                : user.status === 'blocked'
                ? t.statusBlocked
                : t.statusPending}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[#A68942]">
              {lang === 'ar'
                ? 'تاريخ التفعيل'
                : lang === 'ru'
                ? 'Дата активации'
                : 'Activated At'}
            </dt>
            <dd className="mt-1 font-mono-tabular text-xs text-[#5F4509]">
              {user.activated_at ? new Date(user.activated_at).toLocaleString() : '—'}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[#A68942]">
              {lang === 'ar'
                ? 'انتهاء الجلسة (3 ساعات)'
                : lang === 'ru'
                ? 'Окончание сессии (3 ч)'
                : 'Session Expires (3h)'}
            </dt>
            <dd className="mt-1 font-mono-tabular text-xs text-[#5F4509]">
              {user.session_expires_at
                ? new Date(user.session_expires_at).toLocaleString()
                : '—'}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[#A68942]">{t.lastLogin}</dt>
            <dd className="mt-1 font-mono-tabular text-xs text-[#5F4509]">
              {user.last_login ? new Date(user.last_login).toLocaleString() : '—'}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[#A68942]">{t.memberSince}</dt>
            <dd className="mt-1 font-mono-tabular text-xs text-[#5F4509]">
              {user.created_at ? new Date(user.created_at).toLocaleDateString() : '—'}
            </dd>
          </div>
        </dl>

        <div className="pt-4 border-t border-[#EFE7D4] flex flex-wrap items-center gap-3">
          {user.has_password && (
            <button
              type="button"
              onClick={() => {
                setShowChangeForm((v) => !v);
                setError(null);
                setSuccess(false);
              }}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              <KeyRound className="w-4 h-4" />
              <span>{t.changePassword}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-sm font-semibold transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>{t.logout}</span>
          </button>
        </div>
      </section>

      {/* Change Password Form */}
      {user.has_password && showChangeForm && (
        <section className="bg-white border border-[#E8DFC8] rounded-xl p-6">
          <h3 className="text-base font-bold text-[#7A5B11] mb-4">{t.changePassword}</h3>
          <form onSubmit={handleChangePassword} className="space-y-4 max-w-md">
            <div>
              <label className="block text-xs font-semibold text-[#7A5B11] mb-1.5">
                {t.currentPassword}
              </label>
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#7A5B11] mb-1.5">
                {t.newPassword}
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#7A5B11] mb-1.5">
                {t.confirmNewPassword}
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
              />
            </div>

            {error && (
              <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-red-700 text-xs font-medium">
                {error}
              </div>
            )}

            {success && (
              <div className="p-3 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 text-xs font-medium flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{t.passwordUpdated}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="px-5 py-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              {loading ? t.submitting : t.updatePassword}
            </button>
          </form>
        </section>
      )}

      {/* Customer Balance, Top-Up, Redeem Code, Transaction History & Purchase History */}
      <BalancePortal
        initialTab="topup"
        refreshTrigger={balanceRefreshTrigger}
        onBalanceChanged={onBalanceChanged}
      />
    </div>
  );
}
