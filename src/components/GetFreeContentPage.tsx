import { useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Cloud,
  Download,
  ExternalLink,
  Film,
  Send,
  Sparkles,
} from 'lucide-react';
import { ApiError, apiRequest } from '../api';
import type { Language, User } from '../types';
import type { GetFreeSession } from './GetFreeEntrySection';
import { GetFreeRewardsSection } from './GetFreeRewardsSection';
import { LanguageSwitcher } from './LanguageSwitcher';

interface GetFreeContentPageProps {
  lang: Language;
  onLangChange: (lang: Language) => void;
  session: GetFreeSession;
  currentUser: User | null;
  pendingReferralCode?: string;
  onUserAuthenticated: (user: User) => void;
  onUserLogout: () => Promise<void>;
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
  currentUser,
  pendingReferralCode = '',
  onUserAuthenticated,
  onUserLogout,
  onBack,
}: GetFreeContentPageProps) {
  const [videoCode, setVideoCode] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [verifiedVideo, setVerifiedVideo] = useState<{
    code: string;
    downloadUrl: string;
  } | null>(null);

  const safeTelegramUrl = getSafeHttpUrl(session.telegramChannelUrl);
  const safeStorageUrl = getSafeHttpUrl(session.freeStorageUrl);

  async function handleVerifyVideoCode(e: React.FormEvent) {
    e.preventDefault();
    setVideoError(null);
    setSessionExpired(false);
    setVerifiedVideo(null);

    const trimmed = videoCode.trim();
    if (!trimmed) {
      setVideoError('Please enter a video code.');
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
              onClick={onBack}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#DFD2B2] bg-[#FCFBF7] hover:bg-[#F5EEDB] text-[#7A5B11] text-xs sm:text-sm font-semibold transition-colors cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-4 h-4 shrink-0" />
              <span>Back</span>
            </button>
            <div className="min-w-0">
              <div className="font-display text-sm sm:text-lg font-bold tracking-wider text-[#7A5B11] truncate">
                ETEBOX VIP FOR MOVIES
              </div>
              <div className="text-[11px] font-semibold tracking-widest uppercase text-[#B48410]">
                GET FREE PORTAL
              </div>
            </div>
          </div>

          <div className="shrink-0">
            <LanguageSwitcher lang={lang} onChange={onLangChange} />
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-8 py-8 sm:py-12 space-y-8">
        {/* Top Subscribe Banner CTA */}
        <section className="rounded-2xl bg-black border border-[#D4AF37]/70 p-6 sm:p-8 shadow-xl text-center space-y-4">
          <div className="inline-flex items-center gap-2 text-xs font-bold tracking-widest uppercase text-[#E5B83B]">
            <Sparkles className="w-4 h-4" />
            <span>FREE ACCESS UNLOCKED</span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#F3D27A] tracking-wide">
            GET FREE MOVIES &amp; CLOUD ACCESS
          </h1>
          <p className="text-xs sm:text-sm text-[#D6BE82] max-w-xl mx-auto leading-relaxed">
            Access our public Free Storage Cloud or enter a unique video code below to unlock direct video downloads.
          </p>

          <div className="pt-2 flex justify-center">
            {safeTelegramUrl ? (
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
            ) : (
              <div className="inline-flex items-center gap-2 py-3 px-5 rounded-xl border border-[#D4AF37]/40 text-[#D6BE82] text-xs font-semibold">
                <Send className="w-4 h-4 shrink-0" />
                <span>SUBSCRIBE TO OUR CHANNEL FOR MORE CODES</span>
              </div>
            )}
          </div>
        </section>

        {/* Two Independent Sections: Free Storage Cloud + Free Videos */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
          {/* Section A: Free Storage Cloud */}
          <section className="rounded-2xl bg-black border border-[#D4AF37]/50 p-6 sm:p-7 shadow-lg flex flex-col justify-between space-y-6">
            <div className="space-y-3">
              <div className="w-12 h-12 rounded-xl bg-[#1A1508] border border-[#D4AF37]/60 flex items-center justify-center">
                <Cloud className="w-6 h-6 text-[#E5B83B]" />
              </div>
              <h2 className="font-display text-xl font-bold text-[#F3D27A] tracking-wide">
                Free Storage Cloud
              </h2>
              <p className="text-xs sm:text-sm text-[#D6BE82] leading-relaxed">
                Open our public cloud storage folder to browse and access available free releases directly.
              </p>
            </div>

            <div>
              {safeStorageUrl ? (
                <a
                  href={safeStorageUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full inline-flex items-center justify-center gap-2 py-3 px-5 rounded-xl bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-sm font-bold tracking-wide transition-colors"
                >
                  <Cloud className="w-4 h-4 shrink-0" />
                  <span>Open Free Storage Cloud</span>
                  <ExternalLink className="w-4 h-4 shrink-0" />
                </a>
              ) : (
                <div className="p-4 rounded-xl border border-[#D4AF37]/30 bg-[#14110A] text-[#D6BE82] text-xs text-center">
                  The Free Storage Cloud link is currently being updated. Please check back shortly.
                </div>
              )}
            </div>
          </section>

          {/* Section B: Free Videos */}
          <section className="rounded-2xl bg-black border border-[#D4AF37]/50 p-6 sm:p-7 shadow-lg space-y-5">
            <div className="space-y-3">
              <div className="w-12 h-12 rounded-xl bg-[#1A1508] border border-[#D4AF37]/60 flex items-center justify-center">
                <Film className="w-6 h-6 text-[#E5B83B]" />
              </div>
              <h2 className="font-display text-xl font-bold text-[#F3D27A] tracking-wide">
                Free Videos
              </h2>
              <p className="text-xs sm:text-sm text-[#D6BE82] leading-relaxed">
                Enter the unique video code from our channel to verify and reveal your direct download link.
              </p>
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
        </div>

        {/* Integrated GET FREE Points, Referrals, Video Ads & PAY WITH POINTS Store */}
        <GetFreeRewardsSection
          lang={lang}
          currentUser={currentUser}
          pendingReferralCode={pendingReferralCode}
          onUserAuthenticated={onUserAuthenticated}
          onUserLogout={onUserLogout}
        />
      </main>

      <footer className="border-t border-[#E8DFC8] bg-white px-4 sm:px-8 py-4 text-center text-xs text-[#9A7B2C]">
        ETEBOX VIP FOR MOVIES &mdash; Independent Free Access Portal
      </footer>
    </div>
  );
}
