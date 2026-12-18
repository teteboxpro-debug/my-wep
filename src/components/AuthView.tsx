import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Crown,
  ExternalLink,
  KeyRound,
  MessageSquare,
  Shield,
} from 'lucide-react';
import { ApiError, apiRequest } from '../api';
import { TRANSLATIONS } from '../i18n';
import type { Language, PublicSettings, User } from '../types';
import { FreeVideosDownloadBox } from './FreeVideosDownloadBox';
import { GetFreeEntrySection, type GetFreeSession } from './GetFreeEntrySection';
import { HomepageVideoBackground } from './HomepageVideoBackground';
import { LanguageSwitcher } from './LanguageSwitcher';
import { ScreenProtectionGuard } from './ScreenProtectionGuard';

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

export function AuthView({
  lang,
  onLangChange,
  settings,
  blockedNotice,
  onClearBlockedNotice,
  sessionNotice,
  onClearSessionNotice,
  onLoginSuccess,
  onOpenAdmin,
  onOpenGetFree,
}: AuthViewProps) {
  const t = TRANSLATIONS[lang];

  // Simplified VIP Access-Code Login state
  const [vipAccessCode, setVipAccessCode] = useState('');
  const [vipLoading, setVipLoading] = useState(false);
  const [vipError, setVipError] = useState<string | null>(null);
  const [vipBlocked, setVipBlocked] = useState(false);
  const [vipSupportLink, setVipSupportLink] = useState('');

  // Two-store homepage toggle (false = VIP STORE & FREE STORE buttons; true = VIP STORE ACCESS panel)
  const [vipPanelOpen, setVipPanelOpen] = useState<boolean>(() =>
    Boolean(blockedNotice || sessionNotice)
  );

  useEffect(() => {
    if (blockedNotice || sessionNotice) {
      setVipPanelOpen(true);
    }
  }, [blockedNotice, sessionNotice]);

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

  const supportHref =
    vipSupportLink ||
    liveSettings.vip_support_contact_url ||
    liveSettings.support_link ||
    liveSettings.telegram_link ||
    '';

  const appleDownloadHref =
    liveSettings.apple_app_enabled === '1' ? safeHttpUrl(liveSettings.apple_app_url) : null;
  const androidDownloadHref =
    liveSettings.android_app_enabled === '1' ? safeHttpUrl(liveSettings.android_app_url) : null;

  const showVipRequestButton = liveSettings.vip_request_button_enabled !== '0';
  const botRedirectEnabled = liveSettings.vip_bot_redirect_enabled !== '0';
  const resolvedVipBotUrl = safeHttpUrl(
    liveSettings.resolved_vip_bot_url ||
      liveSettings.vip_bot_url ||
      liveSettings.existing_telegram_bot_url ||
      ''
  );
  const canRedirectToBot = botRedirectEnabled && Boolean(resolvedVipBotUrl);

  async function handleVipAccessLogin(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = vipAccessCode.trim();
    if (!cleaned || vipLoading) return;

    setVipError(null);
    setVipBlocked(false);
    onClearBlockedNotice();
    onClearSessionNotice();
    setVipLoading(true);

    try {
      const res = await apiRequest<{ ok: boolean; user: User }>('/api/auth/vip-access', {
        method: 'POST',
        body: { accessCode: cleaned },
      });
      onLoginSuccess(res.user);
    } catch (err) {
      if (err instanceof ApiError) {
        if (typeof err.data.supportLink === 'string' && err.data.supportLink) {
          setVipSupportLink(err.data.supportLink);
        }
        if (err.data.blocked) {
          setVipBlocked(true);
        }
        setVipError(err.message);
      } else {
        setVipError(
          lang === 'ar'
            ? 'تعذر التحقق من رمز الدخول حالياً.'
            : lang === 'ru'
            ? 'Не удалось проверить VIP-код доступа.'
            : 'Unable to verify VIP Access Code.'
        );
      }
    } finally {
      setVipLoading(false);
    }
  }

  const vipTitle =
    lang === 'ar'
      ? 'دخول متجر VIP'
      : lang === 'ru'
      ? 'ДОСТУП К VIP STORE'
      : 'VIP STORE ACCESS';

  const vipSubtitle =
    lang === 'ar'
      ? 'أدخل رمز دخول VIP الخاص بك'
      : lang === 'ru'
      ? 'Введите ваш VIP-код доступа'
      : 'Enter Your VIP Access Code';

  const enterLabel = lang === 'ar' ? 'دخول' : lang === 'ru' ? 'ВОЙТИ' : 'ENTER';

  const requestCodeLabel =
    lang === 'ar'
      ? 'طلب رمز دخول VIP'
      : lang === 'ru'
      ? 'ЗАПРОСИТЬ VIP КОД ДОСТУПА'
      : 'REQUEST VIP ACCESS CODE';

  return (
    <ScreenProtectionGuard lang={lang}>
      <div className="min-h-screen bg-transparent text-[#8C6D1F] flex flex-col relative overflow-x-clip">
        <HomepageVideoBackground />

        {/* Ambient Animated Text & Floating Hearts in Empty Desktop Side Areas */}
        <div
          aria-hidden="true"
          className="hidden lg:flex pointer-events-none select-none absolute inset-y-24 left-4 xl:left-10 w-44 xl:w-60 z-[1] flex-col justify-evenly items-center"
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
          className="hidden lg:flex pointer-events-none select-none absolute inset-y-24 right-4 xl:right-10 w-44 xl:w-60 z-[1] flex-col justify-evenly items-center"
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
          className="relative z-10 w-full border-b border-[#E8DFC8] bg-white/92 backdrop-blur-sm px-3 sm:px-8 py-3 sm:py-4"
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

        {/* Main Centered VIP & FREE STORE Portal */}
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
              <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-wide text-[#7A5B11] drop-shadow-[0_1px_8px_rgba(255,253,247,0.95)]">
                {t.storeName}
              </h1>
              <p className="mt-2 text-sm font-medium text-[#7A5B11] drop-shadow-[0_1px_6px_rgba(255,253,247,0.95)]">
                {t.tagline}
              </p>

              {(appleDownloadHref || androidDownloadHref) && (
                <div
                  dir="ltr"
                  aria-label="Mobile App Downloads"
                  className="mt-3.5 flex items-center justify-center gap-2 flex-wrap"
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

            {(blockedNotice || (vipBlocked && vipError)) && (
              <div className="mb-6 p-4 rounded-xl border border-red-300 bg-red-50 text-red-800 text-sm">
                <p className="font-semibold">{blockedNotice || vipError}</p>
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
              <section className="bg-white/95 backdrop-blur-xs border border-[#E8DFC8] rounded-xl p-6 sm:p-8 shadow-md space-y-4">
                <div className="space-y-3">
                  {/* 1. VIP STORE Main Button */}
                  <button
                    type="button"
                    onClick={() => {
                      setVipError(null);
                      setVipPanelOpen(true);
                    }}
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
              <section className="bg-white/95 backdrop-blur-xs border border-[#E8DFC8] rounded-xl p-6 sm:p-8 shadow-md">
                <div className="flex items-start justify-between gap-3 mb-5">
                  <div>
                    <div className="inline-flex items-center gap-2 text-[#7A5B11]">
                      <Crown className="w-4 h-4 text-[#C69316] shrink-0" />
                      <h2 className="font-display text-base sm:text-lg font-bold tracking-wide">
                        {vipTitle}
                      </h2>
                    </div>
                    <p className="mt-1 text-xs font-medium text-[#9A7B2C]">{vipSubtitle}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setVipPanelOpen(false)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#DFD2B2] bg-[#FCFBF7] hover:bg-[#F5EEDB] text-[#7A5B11] text-xs font-semibold transition-colors cursor-pointer shrink-0"
                  >
                    <ArrowLeft className={`w-3.5 h-3.5 ${lang === 'ar' ? 'rotate-180' : ''}`} />
                    <span>{lang === 'ar' ? 'العودة' : lang === 'ru' ? 'Назад' : 'Back'}</span>
                  </button>
                </div>

                <form onSubmit={handleVipAccessLogin} className="space-y-4">
                  <div>
                    <label
                      htmlFor="vip-access-code-input"
                      className="block text-xs font-bold tracking-wider uppercase text-[#7A5B11] mb-1.5"
                    >
                      ACCESS CODE
                    </label>
                    <div className="relative">
                      <KeyRound className="w-4 h-4 text-[#A68942] absolute top-1/2 -translate-y-1/2 start-3.5 pointer-events-none" />
                      <input
                        id="vip-access-code-input"
                        type="text"
                        required
                        autoFocus
                        maxLength={64}
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        value={vipAccessCode}
                        onChange={(e) => {
                          setVipAccessCode(e.target.value);
                          if (vipError) setVipError(null);
                        }}
                        placeholder="ACCESS CODE"
                        className="w-full ps-10 pe-3.5 py-3 text-sm font-mono-tabular tracking-wider bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] focus:border-[#1D4ED8]"
                      />
                    </div>
                  </div>

                  {vipError && !vipBlocked && (
                    <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-red-700 text-xs font-medium space-y-2">
                      <p>{vipError}</p>
                      {supportHref && (
                        <a
                          href={supportHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold transition-colors"
                        >
                          <span>{t.contactSupport}</span>
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      )}
                    </div>
                  )}

                  <div className="space-y-2.5 pt-1">
                    <button
                      type="submit"
                      disabled={vipLoading || !vipAccessCode.trim()}
                      className="w-full py-3 px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 text-white text-sm font-bold tracking-wider uppercase transition-colors cursor-pointer"
                    >
                      {vipLoading ? t.signingIn : enterLabel}
                    </button>

                    {showVipRequestButton &&
                      (canRedirectToBot && resolvedVipBotUrl ? (
                        <a
                          href={resolvedVipBotUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-black hover:bg-[#1E1A10] text-[#E5B83B] border border-[#D4AF37] text-xs sm:text-sm font-bold tracking-wide text-center leading-snug transition-colors"
                        >
                          <ExternalLink className="w-4 h-4 shrink-0" />
                          <span>{requestCodeLabel}</span>
                        </a>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            window.dispatchEvent(new CustomEvent('etebox:open-vip-request-messages'))
                          }
                          className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-black hover:bg-[#1E1A10] text-[#E5B83B] border border-[#D4AF37] text-xs sm:text-sm font-bold tracking-wide text-center leading-snug transition-colors cursor-pointer"
                        >
                          <MessageSquare className="w-4 h-4 shrink-0" />
                          <span>{requestCodeLabel}</span>
                        </button>
                      ))}
                  </div>
                </form>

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
                    <span>APPLE APP STORE</span>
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
        <footer className="relative z-10 border-t border-[#E8DFC8] bg-white/92 backdrop-blur-sm px-4 sm:px-8 pt-5 pb-20 sm:pb-5">
          <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[#9A7B2C] text-center sm:text-start">
            <span>{settings.store_contact_info || t.storeName}</span>
            <div className="flex flex-wrap items-center justify-center gap-4">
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
      </div>
    </ScreenProtectionGuard>
  );
}
