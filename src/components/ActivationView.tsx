import { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, KeyRound, LogOut, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../api';
import { TRANSLATIONS } from '../i18n';
import type { Language, PublicSettings, User } from '../types';
import { LanguageSwitcher } from './LanguageSwitcher';

interface ActivationViewProps {
  user: User;
  lang: Language;
  onLangChange: (lang: Language) => void;
  settings: PublicSettings;
  onActivated: (updatedUser: User) => void;
  onLogout: () => Promise<void>;
}

function getSafeHttpUrl(raw?: string | null): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

function buildVipAccessRequestMessage(userCode: string): string {
  return `Hello, I would like to request my VIP Store activation access code.\n\nMy User ID: ${userCode}`;
}

export function ActivationView({
  user,
  lang,
  onLangChange,
  settings,
  onActivated,
  onLogout,
}: ActivationViewProps) {
  const t = TRANSLATIONS[lang];
  const [liveSettings, setLiveSettings] = useState<PublicSettings>(settings);
  const [accessCode, setAccessCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState(false);
  const [copiedReqMsg, setCopiedReqMsg] = useState(false);
  const [botDisabledNotice, setBotDisabledNotice] = useState<string | null>(null);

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

  const vipRequestButtonEnabled = liveSettings.vip_request_button_enabled !== '0';
  const vipBotRedirectEnabled = liveSettings.vip_bot_redirect_enabled !== '0';
  const configuredBotUrl = getSafeHttpUrl(
    liveSettings.vip_bot_url ||
      liveSettings.resolved_vip_bot_url ||
      liveSettings.vip_support_contact_url ||
      liveSettings.existing_telegram_bot_url ||
      ''
  );
  const supportHref = getSafeHttpUrl(
    liveSettings.vip_support_contact_url || liveSettings.support_link || liveSettings.telegram_link || ''
  );
  const disabledMessageText =
    (liveSettings.vip_bot_disabled_message || '').trim() ||
    (lang === 'ar'
      ? 'طلبات رمز VIP غير متاحة مؤقتاً.'
      : lang === 'ru'
      ? 'Запросы VIP-кода временно недоступны.'
      : 'VIP code requests are temporarily unavailable.');

  const requestAccessLabel =
    lang === 'ar'
      ? 'طلب رمز دخول VIP'
      : lang === 'ru'
      ? 'ЗАПРОСИТЬ VIP КОД ДОСТУПА'
      : 'REQUEST VIP ACCESS CODE';

  const copyRequestMsgLabel =
    lang === 'ar'
      ? 'نسخ رسالة الطلب'
      : lang === 'ru'
      ? 'Скопировать запрос'
      : 'Copy Request Message';

  const copiedMsgLabel =
    lang === 'ar' ? 'تم النسخ!' : lang === 'ru' ? 'Скопировано!' : 'Copied!';

  async function handleCopyUserId() {
    try {
      await navigator.clipboard.writeText(user.user_code);
      setCopiedId(true);
      window.setTimeout(() => setCopiedId(false), 2000);
    } catch {
      // ignore clipboard fallback
    }
  }

  async function handleCopyRequestMessage() {
    try {
      await navigator.clipboard.writeText(buildVipAccessRequestMessage(user.user_code));
      setCopiedReqMsg(true);
      window.setTimeout(() => setCopiedReqMsg(false), 2200);
    } catch {
      // ignore clipboard restrictions
    }
  }

  async function handleActivate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ ok: boolean; user: User }>('/api/auth/activate', {
        method: 'POST',
        body: { accessCode: accessCode.trim().toUpperCase() },
      });
      onActivated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Activation failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-white text-[#8C6D1F] flex flex-col">
      <header className="w-full border-b border-[#E8DFC8] bg-white px-4 sm:px-8 py-4">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-4">
          <div className="font-display text-base sm:text-xl font-bold tracking-wider text-[#7A5B11]">
            {t.storeName}
          </div>
          <div className="flex items-center gap-3">
            <LanguageSwitcher lang={lang} onChange={onLangChange} />
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{t.logout}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-lg bg-white border border-[#E8DFC8] rounded-xl p-6 sm:p-8 shadow-sm space-y-6">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-black text-[#D4AF37] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-display text-xl font-bold text-[#7A5B11]">
                {lang === 'ar'
                  ? 'تفعيل حساب VIP'
                  : lang === 'ru'
                  ? 'Активация VIP-аккаунта'
                  : 'VIP Account Activation'}
              </h1>
              <p className="text-xs text-[#9A7B2C]">
                {user.contact_type.toUpperCase()} · {user.contact_value}
              </p>
            </div>
          </div>

          {/* Permanent 7-digit User ID Card */}
          <div className="bg-black border border-[#292317] rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <p className="text-xs text-[#BFA043]">
                {lang === 'ar'
                  ? 'معرّف المستخدم الدائم (7 أرقام)'
                  : lang === 'ru'
                  ? 'Ваш постоянный 7-значный ID'
                  : 'Your Permanent 7-Digit User ID'}
              </p>
              <p className="mt-1 font-mono-tabular text-2xl font-bold tracking-widest text-[#ECD06F]">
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
          </div>

          {/* VIP ACCESS CODE REQUEST BUTTON (Admin-Configurable Bot Redirect) */}
          {vipRequestButtonEnabled && (
            <div className="p-4 rounded-xl border border-[#D4AF37]/60 bg-[#FAF6EA] space-y-3">
              <p className="text-xs font-bold text-[#7A5B11]">
                {lang === 'ar'
                  ? 'طلب رمز التفعيل باستخدام معرّف المستخدم الخاص بك'
                  : lang === 'ru'
                  ? 'Запросите код активации с вашим ID пользователя'
                  : 'Request Your VIP Activation Code with Your User ID'}
              </p>
              <div className="flex flex-wrap items-center gap-2.5">
                {vipBotRedirectEnabled && configuredBotUrl ? (
                  <a
                    href={configuredBotUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => {
                      setBotDisabledNotice(null);
                      void handleCopyRequestMessage();
                    }}
                    className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] hover:from-[#B48410] hover:via-[#D4A629] hover:to-[#B48410] text-[#1A1200] font-display text-xs font-bold tracking-wider uppercase shadow transition-all"
                  >
                    <KeyRound className="w-3.5 h-3.5 shrink-0" />
                    <span>{requestAccessLabel}</span>
                    <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                  </a>
                ) : (
                  <button
                    type="button"
                    onClick={() => setBotDisabledNotice(disabledMessageText)}
                    className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] hover:from-[#B48410] hover:via-[#D4A629] hover:to-[#B48410] text-[#1A1200] font-display text-xs font-bold tracking-wider uppercase shadow cursor-pointer"
                  >
                    <KeyRound className="w-3.5 h-3.5 shrink-0" />
                    <span>{requestAccessLabel}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleCopyRequestMessage}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#DFD2B2] bg-white hover:bg-[#FAF7F0] text-[#7A5B11] text-xs font-semibold cursor-pointer"
                >
                  {copiedReqMsg ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                      <span>{copiedMsgLabel}</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>{copyRequestMsgLabel}</span>
                    </>
                  )}
                </button>
              </div>

              {botDisabledNotice && (
                <div className="p-3 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 text-xs font-medium">
                  {botDisabledNotice}
                </div>
              )}
            </div>
          )}

          {/* Step 1: Support & activation instructions */}
          <div className="p-4 rounded-xl border border-[#E8DFC8] bg-[#FCFBF7] space-y-3">
            <p className="text-xs font-bold text-[#7A5B11]">
              {lang === 'ar'
                ? '1. أكمل الدفع واحصل على رمز التفعيل الخاص بك من الإدارة'
                : lang === 'ru'
                ? '1. Оплатите доступ и получите код активации от администратора'
                : '1. Complete payment and receive your activation code from the administrator'}
            </p>
            <p className="text-xs text-[#9A7B2C] leading-relaxed">
              {lang === 'ar'
                ? 'رمز التفعيل مرتبط بمعرّف المستخدم الخاص بك ويُستخدم مرة واحدة فقط لتفعيل حسابك بشكل دائم.'
                : lang === 'ru'
                ? 'Код активации привязан к вашему 7-значному ID и используется один раз для постоянной активации.'
                : 'Your activation code is uniquely linked to your 7-digit User ID and is used once to activate your account permanently.'}
            </p>
            {supportHref && (
              <div className="flex flex-wrap items-center gap-2.5">
                <a
                  href={supportHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-[#E8DFC8] text-[#7A5B11] hover:bg-[#FAF7F0] text-xs font-semibold transition-colors"
                >
                  <span>{t.contactSupport}</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            )}
          </div>

          {/* Step 2: Enter activation code */}
          <form onSubmit={handleActivate} className="space-y-4">
            <div>
              <label
                htmlFor="activation-code"
                className="block text-xs font-semibold text-[#7A5B11] mb-1.5"
              >
                {lang === 'ar'
                  ? '2. أدخل رمز التفعيل'
                  : lang === 'ru'
                  ? '2. Введите код активации'
                  : '2. Enter Activation Code'}
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-[#A68942] absolute top-1/2 -translate-y-1/2 start-3.5 pointer-events-none" />
                <input
                  id="activation-code"
                  type="text"
                  required
                  maxLength={14}
                  autoCapitalize="characters"
                  autoCorrect="off"
                  spellCheck={false}
                  value={accessCode}
                  onChange={(e) => setAccessCode(e.target.value.toUpperCase())}
                  placeholder={
                    lang === 'ar'
                      ? 'أدخل رمز التفعيل'
                      : lang === 'ru'
                      ? 'Введите код активации'
                      : 'Enter activation code'
                  }
                  className="w-full ps-10 pe-3.5 py-2.5 text-sm font-mono-tabular uppercase tracking-widest bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                />
              </div>
            </div>

            {error && (
              <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-red-700 text-xs font-medium">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              {loading
                ? t.verifying
                : lang === 'ar'
                ? 'تفعيل الحساب'
                : lang === 'ru'
                ? 'Активировать аккаунт'
                : 'Activate Account'}
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}
