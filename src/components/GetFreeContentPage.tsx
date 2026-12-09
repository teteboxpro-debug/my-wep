import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Cloud,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Film,
  Images,
  Lock,
  RefreshCw,
  Send,
  ShieldCheck,
  Unlock,
  X,
} from 'lucide-react';
import { ApiError, apiRequest } from '../api';
import type { FreeStoreUser, Language } from '../types';
import type { CloudStorageButtonItem, GetFreeSession } from './GetFreeEntrySection';
import { GetFreeRewardsSection, type PointsStoreProduct } from './GetFreeRewardsSection';
import { LanguageSwitcher } from './LanguageSwitcher';
import { ProtectedFreeMedia } from './ProtectedFreeMedia';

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

  // Separate SAMPLE ACCESS & signed protected media URLs
  const sampleSectionRef = useRef<HTMLElement | null>(null);
  const [sampleToken, setSampleToken] = useState('');
  const [samplePassword, setSamplePassword] = useState('');
  const [showSamplePwd, setShowSamplePwd] = useState(false);
  const [verifyingSample, setVerifyingSample] = useState(false);
  const [sampleError, setSampleError] = useState<string | null>(null);
  const [sampleProducts, setSampleProducts] = useState<PointsStoreProduct[]>([]);
  const [signedSampleUrls, setSignedSampleUrls] = useState<Record<string, string>>({});
  const [loadingSampleUrls, setLoadingSampleUrls] = useState(false);
  const [sampleLightboxUrl, setSampleLightboxUrl] = useState<string | null>(null);

  const safeTelegramUrl = session.channelEnabled
    ? getSafeHttpUrl(session.telegramChannelUrl)
    : '';
  const showChannelCard = Boolean(session.channelEnabled && safeTelegramUrl);
  const sampleUnlocked = !session.sampleAccessRequired || Boolean(sampleToken);

  const watermarkText = currentFreeUser?.user_code
    ? `${currentFreeUser.user_code} · ETEBOX`
    : 'FREE-GUEST · ETEBOX';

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

  const fetchSampleMediaUrls = useCallback(
    async (activeSampleToken: string) => {
      if (session.sampleAccessRequired && !activeSampleToken) {
        setSignedSampleUrls({});
        return;
      }
      setLoadingSampleUrls(true);
      try {
        const res = await apiRequest<{
          ok: boolean;
          signedUrls: Record<string, string>;
        }>('/api/get-free/sample-media-urls', {
          method: 'POST',
          headers: {
            'X-Get-Free-Token': session.token,
            ...(activeSampleToken ? { 'X-Sample-Access-Token': activeSampleToken } : {}),
          },
          body: {
            token: session.token,
            ...(activeSampleToken ? { sampleToken: activeSampleToken } : {}),
          },
        });
        setSignedSampleUrls(res.signedUrls || {});
      } catch (err) {
        if (err instanceof ApiError) {
          if (err.status === 401) {
            setSessionExpired(true);
          } else if (err.status === 403) {
            setSampleToken('');
            setSignedSampleUrls({});
          }
        }
      } finally {
        setLoadingSampleUrls(false);
      }
    },
    [session.sampleAccessRequired, session.token]
  );

  useEffect(() => {
    setCloudButtons(session.cloudButtons || []);
  }, [session.cloudButtons]);

  useEffect(() => {
    void apiRequest<{ ok: boolean; products: PointsStoreProduct[] }>(
      '/api/get-free/points-store/products'
    )
      .then((res) => setSampleProducts(res.products || []))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!sampleUnlocked) {
      setSignedSampleUrls({});
      return;
    }
    void fetchSampleMediaUrls(sampleToken);
    const interval = window.setInterval(() => {
      void fetchSampleMediaUrls(sampleToken);
    }, 4 * 60 * 1000);
    return () => window.clearInterval(interval);
  }, [fetchSampleMediaUrls, sampleToken, sampleUnlocked]);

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

  async function handleUnlockSampleAccess(e: React.FormEvent) {
    e.preventDefault();
    setSampleError(null);
    const trimmed = samplePassword.trim();
    if (!trimmed) {
      setSampleError(
        lang === 'ar'
          ? 'يرجى إدخال كلمة مرور العينات.'
          : lang === 'ru'
          ? 'Введите пароль доступа к образцам.'
          : 'Please enter the Sample Access password.'
      );
      return;
    }

    setVerifyingSample(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        sampleRequired: boolean;
        sampleToken: string;
      }>('/api/get-free/verify-sample-access', {
        method: 'POST',
        headers: {
          'X-Get-Free-Token': session.token,
        },
        body: {
          token: session.token,
          samplePassword: trimmed,
        },
      });
      setSampleToken(res.sampleToken || 'unlocked');
      setSamplePassword('');
      setSampleError(null);
      await fetchSampleMediaUrls(res.sampleToken || '');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        if (err.message.toLowerCase().includes('session has expired')) {
          setSessionExpired(true);
        }
        setSampleError(err.message);
      } else {
        setSampleError(
          lang === 'ar'
            ? 'كلمة مرور العينات غير صحيحة.'
            : lang === 'ru'
            ? 'Неверный пароль образцов.'
            : 'Incorrect Sample Access password.'
        );
      }
    } finally {
      setVerifyingSample(false);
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

  const productsWithSamples = sampleProducts.filter((p) => p.sample_slots.length > 0);

  return (
    <div className="min-h-screen bg-[#FFF8FB] text-[#5F4509] flex flex-col">
      {/* Compact Sticky Header */}
      <header
        dir="ltr"
        className="w-full border-b border-[#D4AF37]/40 bg-white/95 backdrop-blur px-3 sm:px-6 py-2.5 sticky top-0 z-30"
      >
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => {
                if (subView === 'cloud-storage') {
                  setSubView('portal');
                } else {
                  onBack();
                }
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#D4AF37] bg-[#FFF0F6] hover:bg-[#FCE7F1] text-[#5F4509] text-xs font-bold transition-colors cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
              <span>{backLabel}</span>
            </button>
            <div className="min-w-0">
              <div className="font-display text-xs sm:text-base font-bold tracking-wider text-[#5F4509] truncate">
                ETEBOX VIP FOR MOVIES
              </div>
              <div className="text-[10px] font-semibold tracking-widest uppercase text-[#9A7B2C]">
                {subView === 'cloud-storage' ? 'FREE STORE · CLOUD STORAGE' : 'FREE STORE'}
              </div>
            </div>
          </div>

          <div className="shrink-0">
            <LanguageSwitcher lang={lang} onChange={onLangChange} />
          </div>
        </div>
      </header>

      {/* Sub-view 2: Dedicated CLOUD STORAGE Page */}
      {subView === 'cloud-storage' ? (
        <main className="flex-1 w-full max-w-4xl mx-auto px-3 sm:px-6 py-5 sm:py-8 space-y-4">
          <section className="rounded-2xl bg-[#FFF0F6] border border-[#D4AF37] p-4 sm:p-6 shadow-md space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#D4AF37]/30 pb-3.5">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-white border border-[#D4AF37] flex items-center justify-center shrink-0">
                  <Cloud className="w-4 h-4 text-[#C69316]" />
                </div>
                <div>
                  <h1 className="font-display text-base sm:text-xl font-bold text-[#5F4509]">
                    {lang === 'ar' ? 'التخزين السحابي · CLOUD STORAGE' : 'CLOUD STORAGE'}
                  </h1>
                  <p className="text-[11px] sm:text-xs text-[#8C6D1F]">
                    {lang === 'ar'
                      ? 'اختر أحد روابط التخزين السحابي المتاحة أدناه.'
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
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#D4AF37] bg-white hover:bg-[#FDF2F7] text-[#7A5B11] text-xs font-bold cursor-pointer disabled:opacity-60"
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
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {cloudButtons.map((btn) => (
                  <a
                    key={btn.slot}
                    href={btn.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full inline-flex items-center justify-between gap-2.5 py-3 px-4 rounded-xl bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] hover:from-[#B48410] hover:via-[#D4A629] hover:to-[#B48410] text-[#1A1200] text-xs sm:text-sm font-bold border border-[#D4AF37] shadow-sm transition-all"
                  >
                    <span className="inline-flex items-center gap-2 min-w-0">
                      <Cloud className="w-4 h-4 shrink-0" />
                      <span className="truncate">{btn.label}</span>
                    </span>
                    <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                  </a>
                ))}
              </div>
            ) : (
              <div className="p-4 rounded-xl border border-[#D4AF37]/40 bg-white text-[#8C6D1F] text-xs text-center">
                {lang === 'ar'
                  ? 'لا توجد روابط تخزين سحابي مفعّلة حالياً.'
                  : lang === 'ru'
                  ? 'Активные ссылки облачного хранилища пока не настроены.'
                  : 'No Cloud Storage destinations are currently enabled.'}
              </div>
            )}

            <div className="pt-1">
              <button
                type="button"
                onClick={() => setSubView('portal')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#D4AF37] bg-white hover:bg-[#FDF2F7] text-[#5F4509] text-xs font-bold cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
                <span>{backLabel}</span>
              </button>
            </div>
          </section>
        </main>
      ) : (
        /* Sub-view 1: Compact Mobile-Friendly Pink & Gold FREE STORE Page */
        <main className="flex-1 w-full max-w-5xl mx-auto px-3 sm:px-6 py-4 sm:py-6 space-y-4 sm:space-y-5">
          {/* Compact Top Two Side-by-Side Pink & Gold Cards: Channel + Cloud Storage */}
          <section
            className={
              showChannelCard
                ? 'grid grid-cols-2 gap-2.5 sm:gap-3'
                : 'max-w-xs mx-auto w-full'
            }
          >
            {showChannelCard && (
              <div className="rounded-xl bg-[#FFF0F6] border border-[#D4AF37] p-3 sm:p-4 shadow-sm flex flex-col items-center justify-between text-center gap-2.5">
                <div className="flex flex-col items-center gap-1.5">
                  <div className="w-8 h-8 rounded-lg bg-white border border-[#D4AF37] flex items-center justify-center shrink-0">
                    <Send className="w-4 h-4 text-[#C69316]" />
                  </div>
                  <h2 className="font-display text-sm sm:text-base font-bold text-[#5F4509] leading-tight">
                    القناة
                  </h2>
                </div>
                <a
                  href={safeTelegramUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] hover:from-[#B48410] hover:via-[#D4A629] hover:to-[#B48410] text-[#1A1200] text-[11px] sm:text-xs font-bold border border-[#D4AF37] shadow-xs transition-all"
                >
                  <Send className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    {lang === 'ar' ? 'فتح القناة' : lang === 'ru' ? 'Открыть' : 'OPEN CHANNEL'}
                  </span>
                </a>
              </div>
            )}

            <div className="rounded-xl bg-[#FFF0F6] border border-[#D4AF37] p-3 sm:p-4 shadow-sm flex flex-col items-center justify-between text-center gap-2.5">
              <div className="flex flex-col items-center gap-1.5">
                <div className="w-8 h-8 rounded-lg bg-white border border-[#D4AF37] flex items-center justify-center shrink-0">
                  <Cloud className="w-4 h-4 text-[#C69316]" />
                </div>
                <h2 className="font-display text-sm sm:text-base font-bold text-[#5F4509] leading-tight">
                  التخزين السحابي
                </h2>
              </div>
              <button
                type="button"
                onClick={() => void handleOpenCloudStoragePage()}
                className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] hover:from-[#B48410] hover:via-[#D4A629] hover:to-[#B48410] text-[#1A1200] text-[11px] sm:text-xs font-bold border border-[#D4AF37] shadow-xs transition-all cursor-pointer"
              >
                <Cloud className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">
                  {lang === 'ar' ? 'فتح التخزين' : lang === 'ru' ? 'Открыть' : 'CLOUD STORAGE'}
                </span>
              </button>
            </div>
          </section>

          {/* Compact Pink & Gold Card: Free Videos · Download Access Code */}
          <section className="rounded-2xl bg-[#FFF0F6] border border-[#D4AF37] p-4 sm:p-5 shadow-sm space-y-3.5">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-white border border-[#D4AF37] flex items-center justify-center shrink-0">
                <Film className="w-4 h-4 text-[#C69316]" />
              </div>
              <div className="space-y-0.5 min-w-0">
                <h2 className="font-display text-base sm:text-lg font-bold text-[#5F4509]">
                  {lang === 'ar'
                    ? 'الفيديوهات المجانية · رمز التنزيل'
                    : lang === 'ru'
                    ? 'Бесплатные видео · Код загрузки'
                    : 'Free Videos · Download Access Code'}
                </h2>
                <p className="text-xs text-[#8C6D1F] leading-relaxed">
                  {lang === 'ar'
                    ? 'أدخل رمز الفيديو للتحقق وكشف رابط التنزيل المباشر.'
                    : lang === 'ru'
                    ? 'Введите уникальный код видео для получения ссылки на скачивание.'
                    : 'Enter your video download code below to reveal your direct download link.'}
                </p>
              </div>
            </div>

            <form onSubmit={handleVerifyVideoCode} className="space-y-2.5">
              <div className="flex flex-col sm:flex-row gap-2">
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
                  placeholder={
                    lang === 'ar'
                      ? 'أدخل رمز الفيديو هنا'
                      : lang === 'ru'
                      ? 'Введите код видео'
                      : 'Enter video code here'
                  }
                  className="flex-1 px-3.5 py-2.5 text-sm font-mono-tabular bg-white border border-[#D4AF37] rounded-xl text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]"
                />
                <button
                  type="submit"
                  disabled={verifying}
                  className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] hover:from-[#B48410] hover:via-[#D4A629] hover:to-[#B48410] disabled:opacity-60 text-[#1A1200] font-display text-xs sm:text-sm font-bold tracking-wider uppercase border border-[#D4AF37] shadow-xs cursor-pointer shrink-0"
                >
                  {verifying
                    ? lang === 'ar'
                      ? 'جارٍ التحقق...'
                      : 'CHECKING...'
                    : lang === 'ar'
                    ? 'دخول'
                    : 'ENTER'}
                </button>
              </div>
            </form>

            {videoError && (
              <div className="p-3 rounded-xl border border-red-300 bg-red-50 text-red-700 text-xs font-medium space-y-2">
                <p>{videoError}</p>
                {sessionExpired && (
                  <button
                    type="button"
                    onClick={onBack}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gradient-to-r from-[#C69316] to-[#E5B83B] text-[#1A1200] text-xs font-bold cursor-pointer"
                  >
                    <span>
                      {lang === 'ar' ? 'العودة وإعادة إدخال الرمز' : 'Return & Re-enter Access Code'}
                    </span>
                  </button>
                )}
              </div>
            )}

            {verifiedVideo && (
              <div className="p-3.5 rounded-xl border border-[#D4AF37] bg-white space-y-2.5">
                <div className="flex items-center gap-2 text-xs font-bold text-[#5F4509]">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>
                    {lang === 'ar' ? (
                      <>
                        تم التحقق من الرمز <span className="font-mono-tabular">{verifiedVideo.code}</span> بنجاح.
                      </>
                    ) : (
                      <>
                        Code <span className="font-mono-tabular">{verifiedVideo.code}</span> verified! Ready to download.
                      </>
                    )}
                  </span>
                </div>
                <a
                  href={verifiedVideo.downloadUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] hover:from-[#B48410] hover:via-[#D4A629] hover:to-[#B48410] text-[#1A1200] font-display text-xs sm:text-sm font-bold tracking-wider uppercase shadow-sm transition-all"
                >
                  <Download className="w-4 h-4 shrink-0" />
                  <span>{lang === 'ar' ? 'تنزيل' : 'DOWNLOAD'}</span>
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                </a>
              </div>
            )}
          </section>

          {/* Compact Pink & Gold Dedicated SAMPLE ACCESS Section */}
          <section
            ref={sampleSectionRef}
            className="rounded-2xl bg-[#FFF0F6] border border-[#D4AF37] p-4 sm:p-5 shadow-sm space-y-3.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-white border border-[#D4AF37] flex items-center justify-center shrink-0">
                  {sampleUnlocked ? (
                    <Unlock className="w-4 h-4 text-emerald-600" />
                  ) : (
                    <Lock className="w-4 h-4 text-[#C69316]" />
                  )}
                </div>
                <div className="min-w-0">
                  <h2 className="font-display text-sm sm:text-base font-bold text-[#5F4509]">
                    {lang === 'ar' ? 'دخول العينات · SAMPLE ACCESS' : 'SAMPLE ACCESS'}
                  </h2>
                  <p className="text-[11px] sm:text-xs text-[#8C6D1F]">
                    {sampleUnlocked
                      ? lang === 'ar'
                        ? 'عرض العينات المحمية لمنتجات المتجر المجاني.'
                        : lang === 'ru'
                        ? 'Просмотр защищённых образцов.'
                        : 'Protected sample previews unlocked.'
                      : lang === 'ar'
                      ? 'أدخل كلمة مرور العينات المنفصلة لفتح الصور المحمية.'
                      : lang === 'ru'
                      ? 'Введите пароль образцов для просмотра защищённых изображений.'
                      : 'Enter the Sample Access password to unlock protected samples.'}
                  </p>
                </div>
              </div>

              {(session.screenProtection.watermark_enabled ||
                session.screenProtection.capture_detection_enabled ||
                session.screenProtection.protected_media_enabled) && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-[#D4AF37]/60 text-[10px] font-bold text-[#7A5B11]">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#C69316]" />
                  <span>{lang === 'ar' ? 'حماية شاشة مفعّلة' : 'Screen Shield Active'}</span>
                </span>
              )}
            </div>

            {!sampleUnlocked ? (
              <form onSubmit={handleUnlockSampleAccess} className="space-y-2.5">
                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="relative flex-1">
                    <input
                      type={showSamplePwd ? 'text' : 'password'}
                      required
                      maxLength={64}
                      autoComplete="off"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      value={samplePassword}
                      onChange={(e) => {
                        setSamplePassword(e.target.value);
                        if (sampleError) setSampleError(null);
                      }}
                      placeholder={
                        lang === 'ar'
                          ? 'كلمة مرور دخول العينات'
                          : lang === 'ru'
                          ? 'Пароль доступа к образцам'
                          : 'Sample access password'
                      }
                      className="w-full ps-3.5 pe-9 py-2.5 text-sm font-mono-tabular bg-white border border-[#D4AF37] rounded-xl text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowSamplePwd((v) => !v)}
                      aria-label="Toggle sample password"
                      className="absolute top-1/2 -translate-y-1/2 end-2.5 text-[#9A7B2C] hover:text-[#5F4509] cursor-pointer"
                    >
                      {showSamplePwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  <button
                    type="submit"
                    disabled={verifyingSample}
                    className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] hover:from-[#B48410] hover:via-[#D4A629] hover:to-[#B48410] disabled:opacity-60 text-[#1A1200] font-display text-xs sm:text-sm font-bold tracking-wider uppercase border border-[#D4AF37] shadow-xs cursor-pointer shrink-0"
                  >
                    {verifyingSample
                      ? '...'
                      : lang === 'ar'
                      ? 'فتح العينات'
                      : 'ENTER'}
                  </button>
                </div>
                {sampleError && (
                  <div className="p-2.5 rounded-xl border border-red-300 bg-red-50 text-red-700 text-xs font-medium">
                    {sampleError}
                  </div>
                )}
              </form>
            ) : loadingSampleUrls && Object.keys(signedSampleUrls).length === 0 ? (
              <div className="p-3 rounded-xl bg-white border border-[#D4AF37]/40 text-xs text-[#8C6D1F] text-center">
                {lang === 'ar' ? 'جارٍ تحميل العينات المحمية...' : 'Loading protected samples...'}
              </div>
            ) : productsWithSamples.length > 0 ? (
              <div className="space-y-2.5">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {productsWithSamples.flatMap((product) =>
                    product.sample_slots.map((slot) => {
                      const signedUrl = signedSampleUrls[`${product.id}:${slot}`];
                      if (!signedUrl) return null;
                      return (
                        <div
                          key={`${product.id}:${slot}`}
                          className="rounded-xl bg-white border border-[#D4AF37]/60 p-1.5 space-y-1"
                        >
                          <ProtectedFreeMedia
                            src={signedUrl}
                            alt={`${product.name} ${slot}`}
                            watermarkText={watermarkText}
                            screenProtection={session.screenProtection}
                            lang={lang}
                            onClick={() => setSampleLightboxUrl(signedUrl)}
                            className="aspect-video rounded-lg bg-[#FDF2F7]"
                          />
                          <div className="text-[10px] font-bold text-[#7A5B11] truncate px-0.5">
                            {product.name}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            ) : (
              <div className="p-3 rounded-xl bg-white border border-[#D4AF37]/40 text-xs text-[#8C6D1F] flex items-center justify-center gap-1.5">
                <Images className="w-3.5 h-3.5 text-[#C69316]" />
                <span>
                  {lang === 'ar'
                    ? 'تم فتح دخول العينات. لا توجد صور عينات مضافة بعد.'
                    : 'Sample Access unlocked. No sample images uploaded yet.'}
                </span>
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
            sampleAccessRequired={session.sampleAccessRequired}
            sampleUnlocked={sampleUnlocked}
            signedSampleUrls={signedSampleUrls}
            screenProtection={session.screenProtection}
            onRequireSampleUnlock={() =>
              sampleSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
            }
            onFreeUserAuthenticated={onFreeUserAuthenticated}
            onFreeUserLogout={onFreeUserLogout}
          />
        </main>
      )}

      {sampleLightboxUrl && (
        <div
          className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4"
          onClick={() => setSampleLightboxUrl(null)}
        >
          <div className="relative max-w-2xl w-full" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setSampleLightboxUrl(null)}
              aria-label="Close"
              className="absolute -top-10 end-0 p-2 rounded-lg bg-white/15 hover:bg-white/25 text-white cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
            <ProtectedFreeMedia
              src={sampleLightboxUrl}
              alt="Protected product sample"
              watermarkText={watermarkText}
              screenProtection={session.screenProtection}
              lang={lang}
              className="rounded-2xl border-2 border-[#D4AF37] bg-[#FFF0F6]"
              imgClassName="w-full max-h-[78vh] object-contain"
            />
          </div>
        </div>
      )}

      <footer className="border-t border-[#D4AF37]/30 bg-white px-4 py-3 text-center text-[11px] text-[#9A7B2C]">
        ETEBOX VIP FOR MOVIES &mdash; FREE STORE
      </footer>
    </div>
  );
}
