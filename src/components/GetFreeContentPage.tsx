import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Cloud,
  Download,
  ExternalLink,
  Film,
  RefreshCw,
  Send,
  Sparkles,
} from 'lucide-react';
import { ApiError, apiRequest } from '../api';
import type { FreeStoreUser, Language } from '../types';
import type { CloudStorageButtonItem, GetFreeSession } from './GetFreeEntrySection';
import { GetFreeRewardsSection } from './GetFreeRewardsSection';
import { LanguageSwitcher } from './LanguageSwitcher';

interface GetFreeContentPageProps {
  lang: Language;
  onLangChange: (lang: Language) => void;
  session: GetFreeSession;
  currentFreeUser: FreeStoreUser | null;
  pendingReferralCode?: string;
  onFreeUserAuthenticated: (user: FreeStoreUser) => void;
  onFreeUserLogout: () => Promise<void>;
  onBack: () => void;
}

function getSafeHttpUrl(raw?: string): string {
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

export function GetFreeContentPage({
  lang,
  onLangChange,
  session,
  currentFreeUser,
  pendingReferralCode = '',
  onFreeUserAuthenticated,
  onFreeUserLogout,
  onBack,
}: GetFreeContentPageProps) {
  const [subView, setSubView] = useState<'portal' | 'cloud-storage'>('portal');
  const [cloudButtons, setCloudButtons] = useState<CloudStorageButtonItem[]>(
    () => session.cloudButtons || []
  );
  const [loadingCloudButtons, setLoadingCloudButtons] = useState(false);

  const [videoCode, setVideoCode] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [verifiedVideo, setVerifiedVideo] = useState<{
    code: string;
    downloadUrl: string;
  } | null>(null);

  const safeTelegramUrl = getSafeHttpUrl(session.telegramChannelUrl);

  const fetchLiveCloudButtons = useCallback(async () => {
    setLoadingCloudButtons(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        cloud_buttons: CloudStorageButtonItem[];
      }>('/api/get-free/cloud-buttons', {
        headers: {
          'X-Get-Free-Token': session.token,
        },
      });
      if (Array.isArray(res.cloud_buttons)) {
        setCloudButtons(
          res.cloud_buttons
            .map((btn) => ({
              slot: Number(btn.slot),
              label: String(btn.label || '').trim(),
              url: getSafeHttpUrl(btn.url),
            }))
            .filter((btn) => Boolean(btn.label && btn.url))
        );
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setSessionExpired(true);
      }
    } finally {
      setLoadingCloudButtons(false);
    }
  }, [session.token]);

  useEffect(() => {
    setCloudButtons(session.cloudButtons || []);
  }, [session.cloudButtons]);

  async function handleOpenCloudStoragePage() {
    setSubView('cloud-storage');
    await fetchLiveCloudButtons();
  }

  async function handleVerifyVideoCode(e: React.FormEvent) {
    e.preventDefault();
    setVideoError(null);
    setSessionExpired(false);
    setVerifiedVideo(null);

    const trimmed = videoCode.trim();
    if (!trimmed) {
      setVideoError(
        lang === 'ar'
          ? 'يرجى إدخال رمز الفيديو.'
          : lang === 'ru'
          ? 'Пожалуйста, введите код видео.'
          : 'Please enter a video code.'
      );
      return;
    }

    setVerifying(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        code: string;
        downloadUrl: string;
      }>('/api/get-free/verify-video', {
        method: 'POST',
        body: {
          token: session.token,
          videoCode: trimmed,
        },
      });

      const safeUrl = getSafeHttpUrl(res.downloadUrl);
      if (!safeUrl) {
        setVideoError('This video link is currently unavailable.');
        return;
      }

      setVerifiedVideo({
        code: res.code,
        downloadUrl: safeUrl,
      });
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 401) {
          setSessionExpired(true);
        }
        setVideoError(err.message);
      } else {
        setVideoError('Invalid or inactive video code.');
      }
    } finally {
      setVerifying(false);
    }
  }

  const backLabel =
    subView === 'cloud-storage'
      ? lang === 'ar'
        ? 'العودة للمتجر المجاني'
        : lang === 'ru'
        ? 'Назад в Free Store'
        : 'Back to FREE STORE'
      : lang === 'ar'
      ? 'رجوع'
      : lang === 'ru'
      ? 'Назад'
      : 'Back';

  return (
    <div className="min-h-screen bg-white text-[#8C6D1F] flex flex-col">
      {/* Top Bar */}
      <header
        dir="ltr"
        className="w-full border-b border-[#E8DFC8] bg-white px-4 sm:px-8 py-4 sticky top-0 z-30"
      >
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => {
                if (subView === 'cloud-storage') {
                  setSubView('portal');
                } else {
                  onBack();
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#DFD2B2] bg-[#FCFBF7] hover:bg-[#F5EEDB] text-[#7A5B11] text-xs sm:text-sm font-semibold transition-colors cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-4 h-4 shrink-0" />
              <span>{backLabel}</span>
            </button>
            <div className="min-w-0">
              <div className="font-display text-sm sm:text-lg font-bold tracking-wider text-[#7A5B11] truncate">
                ETEBOX VIP FOR MOVIES
              </div>
              <div className="text-[11px] font-semibold tracking-widest uppercase text-[#B48410]">
                {subView === 'cloud-storage' ? 'FREE STORE · CLOUD STORAGE' : 'FREE STORE PORTAL'}
              </div>
            </div>
          </div>

          <div className="shrink-0">
            <LanguageSwitcher lang={lang} onChange={onLangChange} />
          </div>
        </div>
      </header>

      {/* Sub-view 2: Separate CLOUD STORAGE Page with up to 5 Admin-Configured Buttons */}
      {subView === 'cloud-storage' ? (
        <main className="flex-1 w-full max-w-4xl mx-auto px-4 sm:px-8 py-8 sm:py-12 space-y-6">
          <section className="rounded-2xl bg-black border border-[#D4AF37]/70 p-6 sm:p-8 shadow-xl space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#D4AF37]/30 pb-5">
              <div className="flex items-center gap-3.5">
                <div className="w-12 h-12 rounded-xl bg-[#1A1508] border border-[#D4AF37]/60 flex items-center justify-center shrink-0">
                  <Cloud className="w-6 h-6 text-[#E5B83B]" />
                </div>
                <div>
                  <h1 className="font-display text-xl sm:text-2xl font-bold text-[#F3D27A] tracking-wide">
                    CLOUD STORAGE
                  </h1>
                  <p className="text-xs sm:text-sm text-[#D6BE82] mt-0.5">
                    {lang === 'ar'
                      ? 'اختر أحد خوادم التخزين السحابي المتاحة أدناه.'
                      : lang === 'ru'
                      ? 'Выберите один из доступных облачных разделов ниже.'
                      : 'Select any enabled Cloud Storage destination below.'}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => void fetchLiveCloudButtons()}
                disabled={loadingCloudButtons}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#D4AF37]/50 bg-[#171307] hover:bg-[#241E0A] text-[#F3D27A] text-xs font-semibold cursor-pointer disabled:opacity-60 self-start sm:self-auto"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${loadingCloudButtons ? 'animate-spin' : ''}`}
                />
                <span>
                  {lang === 'ar' ? 'تحديث' : lang === 'ru' ? 'Обновить' : 'Refresh'}
                </span>
              </button>
            </div>

            {cloudButtons.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {cloudButtons.map((btn) => (
                  <a
                    key={btn.slot}
                    href={btn.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full inline-flex items-center justify-between gap-3 py-3.5 px-5 rounded-xl bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-sm font-bold tracking-wide shadow-md transition-colors"
                  >
                    <span className="inline-flex items-center gap-2.5 min-w-0">
                      <Cloud className="w-4 h-4 shrink-0 text-[#E5B83B]" />
                      <span className="truncate">{btn.label}</span>
                    </span>
                    <ExternalLink className="w-4 h-4 shrink-0 opacity-85" />
                  </a>
                ))}
              </div>
            ) : (
              <div className="p-5 rounded-xl border border-[#D4AF37]/30 bg-[#14110A] text-[#D6BE82] text-xs sm:text-sm text-center">
                {lang === 'ar'
                  ? 'لا توجد روابط تخزين سحابي مفعّلة حالياً.'
                  : lang === 'ru'
                  ? 'Активные ссылки облачного хранилища пока не настроены.'
                  : 'No Cloud Storage destinations are currently enabled. Please check back later.'}
              </div>
            )}

            <div className="pt-2">
              <button
                type="button"
                onClick={() => setSubView('portal')}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-[#D4AF37]/50 bg-[#14110A] hover:bg-[#221C0D] text-[#F3D27A] text-xs font-bold tracking-wide uppercase cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4 shrink-0" />
                <span>{backLabel}</span>
              </button>
            </div>
          </section>
        </main>
      ) : (
        /* Sub-view 1: Main FREE STORE Page */
        <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-8 py-8 sm:py-12 space-y-8">
          {/* Top Subscribe Banner CTA */}
          <section className="rounded-2xl bg-black border border-[#D4AF37]/70 p-6 sm:p-8 shadow-xl text-center space-y-4">
            <div className="inline-flex items-center gap-2 text-xs font-bold tracking-widest uppercase text-[#E5B83B]">
              <Sparkles className="w-4 h-4" />
              <span>FREE STORE UNLOCKED</span>
            </div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#F3D27A] tracking-wide">
              GET FREE MOVIES &amp; CLOUD ACCESS
            </h1>
            <p className="text-xs sm:text-sm text-[#D6BE82] max-w-xl mx-auto leading-relaxed">
              Open Cloud Storage below or enter your unique download access code to reveal direct video downloads.
            </p>

            {safeTelegramUrl && (
              <div className="pt-2 flex justify-center">
                <a
                  href={safeTelegramUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2.5 py-3.5 px-6 sm:px-8 rounded-xl bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] hover:from-[#B48410] hover:via-[#D4A629] hover:to-[#B48410] text-[#1A1200] font-display text-xs sm:text-sm font-bold tracking-wider uppercase shadow-lg transition-all"
                >
                  <Send className="w-4 h-4 shrink-0" />
                  <span>SUBSCRIBE TO OUR CHANNEL FOR MORE CODES</span>
                  <ExternalLink className="w-4 h-4 shrink-0" />
                </a>
              </div>
            )}
          </section>

          {/* Main Section 1: CLOUD STORAGE (opens separate Cloud Storage page with up to 5 buttons) */}
          <section className="rounded-2xl bg-black border border-[#D4AF37]/60 p-6 sm:p-7 shadow-lg flex flex-col sm:flex-row sm:items-center justify-between gap-6">
            <div className="flex items-start gap-4">
              <div className="w-12 h-12 rounded-xl bg-[#1A1508] border border-[#D4AF37]/60 flex items-center justify-center shrink-0">
                <Cloud className="w-6 h-6 text-[#E5B83B]" />
              </div>
              <div className="space-y-1.5">
                <h2 className="font-display text-xl font-bold text-[#F3D27A] tracking-wide">
                  CLOUD STORAGE
                </h2>
                <p className="text-xs sm:text-sm text-[#D6BE82] leading-relaxed max-w-xl">
                  {lang === 'ar'
                    ? 'افتح صفحة التخزين السحابي للوصول إلى روابط التخزين السحابي المجانية المتاحة.'
                    : lang === 'ru'
                    ? 'Откройте раздел облачного хранилища для доступа к настроенным облачным ресурсам.'
                    : 'Open the dedicated Cloud Storage page to access available free cloud folders and links.'}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleOpenCloudStoragePage()}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2.5 py-3.5 px-6 rounded-xl bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] hover:from-[#B48410] hover:via-[#D4A629] hover:to-[#B48410] text-[#1A1200] font-display text-sm font-bold tracking-wider uppercase shadow-lg transition-all cursor-pointer shrink-0"
            >
              <Cloud className="w-4 h-4 shrink-0" />
              <span>CLOUD STORAGE</span>
            </button>
          </section>

          {/* Main Section 2 (Below CLOUD STORAGE): Preserved Existing Access-Code Video Download System */}
          <section className="rounded-2xl bg-black border border-[#D4AF37]/50 p-6 sm:p-7 shadow-lg space-y-5">
            <div className="flex items-start gap-4">
              <div className="w-12 h-12 rounded-xl bg-[#1A1508] border border-[#D4AF37]/60 flex items-center justify-center shrink-0">
                <Film className="w-6 h-6 text-[#E5B83B]" />
              </div>
              <div className="space-y-1.5">
                <h2 className="font-display text-xl font-bold text-[#F3D27A] tracking-wide">
                  Free Videos · Download Access Code
                </h2>
                <p className="text-xs sm:text-sm text-[#D6BE82] leading-relaxed">
                  Enter your unique video download code below to validate access and reveal your download link.
                </p>
              </div>
            </div>

            <form onSubmit={handleVerifyVideoCode} className="space-y-3">
              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  type="text"
                  required
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={videoCode}
                  onChange={(e) => {
                    setVideoCode(e.target.value);
                    if (videoError) setVideoError(null);
                  }}
                  placeholder="Enter video code here"
                  className="flex-1 px-4 py-3 text-sm font-mono-tabular bg-white border border-[#D4AF37]/60 rounded-xl text-[#1A1200] placeholder:text-[#9A7B2C] focus:outline-none focus:ring-2 focus:ring-[#E5B83B]"
                />
                <button
                  type="submit"
                  disabled={verifying}
                  className="px-6 py-3 rounded-xl bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 text-white text-sm font-bold tracking-wide uppercase transition-colors cursor-pointer shrink-0"
                >
                  {verifying ? 'CHECKING...' : 'ENTER'}
                </button>
              </div>
            </form>

            {videoError && (
              <div className="p-3.5 rounded-xl border border-red-400/50 bg-red-950/60 text-red-200 text-xs font-medium space-y-2.5">
                <p>{videoError}</p>
                {sessionExpired && (
                  <button
                    type="button"
                    onClick={onBack}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#E5B83B] hover:bg-[#D4A629] text-[#1A1200] text-xs font-bold cursor-pointer"
                  >
                    <span>Return &amp; Re-enter Access Code</span>
                  </button>
                )}
              </div>
            )}

            {verifiedVideo && (
              <div className="p-4 rounded-xl border border-[#D4AF37] bg-[#171307] space-y-3">
                <div className="flex items-center gap-2 text-xs font-bold text-[#F3D27A]">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>
                    Code <span className="font-mono-tabular">{verifiedVideo.code}</span> verified! Your download is ready.
                  </span>
                </div>
                <a
                  href={verifiedVideo.downloadUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full inline-flex items-center justify-center gap-2 py-3 px-5 rounded-xl bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] hover:from-[#B48410] hover:via-[#D4A629] hover:to-[#B48410] text-[#1A1200] font-display text-sm font-bold tracking-wider uppercase shadow-md transition-all"
                >
                  <Download className="w-4 h-4 shrink-0" />
                  <span>DOWNLOAD</span>
                  <ExternalLink className="w-4 h-4 shrink-0" />
                </a>
              </div>
            )}
          </section>

          {/* Integrated GET FREE Points, Referrals, Video Ads & PAY WITH POINTS Store */}
          <GetFreeRewardsSection
            lang={lang}
            currentFreeUser={currentFreeUser}
            pendingReferralCode={pendingReferralCode}
            fallbackSupportContactUrl={session.supportContactUrl}
            fallbackRequestAccessEnabled={session.requestAccessEnabled}
            onFreeUserAuthenticated={onFreeUserAuthenticated}
            onFreeUserLogout={onFreeUserLogout}
          />
        </main>
      )}

      <footer className="border-t border-[#E8DFC8] bg-white px-4 sm:px-8 py-4 text-center text-xs text-[#9A7B2C]">
        ETEBOX VIP FOR MOVIES &mdash; FREE STORE Portal
      </footer>
    </div>
  );
}
