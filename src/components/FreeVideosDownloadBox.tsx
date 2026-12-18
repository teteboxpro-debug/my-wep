import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, CheckCircle2, Copy, Download, ExternalLink, Film, Lock } from 'lucide-react';
import { ApiError, apiRequest } from '../api';
import { TRANSLATIONS } from '../i18n';
import type {
  DeliveryMode,
  Language,
  PreferredDelivery,
  VideoPublicMeta,
} from '../types';
import { ProtectedVideoPlayer } from './ProtectedVideoPlayer';

interface FreeVideosDownloadBoxProps {
  lang: Language;
}

type VerifiedFreeVideoMeta = VideoPublicMeta & {
  streamUrl: string;
  downloadEndpointUrl: string;
};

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

export function FreeVideosDownloadBox({ lang }: FreeVideosDownloadBoxProps) {
  const t = TRANSLATIONS[lang];

  const [videoCode, setVideoCode] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [verifiedVideo, setVerifiedVideo] = useState<{
    code: string;
    deliveryMode: DeliveryMode;
    preferredDelivery: PreferredDelivery;
    downloadUrl: string;
    video: VerifiedFreeVideoMeta | null;
  } | null>(null);

  const [archivePassword, setArchivePassword] = useState('');
  const [copiedPassword, setCopiedPassword] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  const loadArchivePassword = useCallback(async () => {
    try {
      const res = await apiRequest<{
        ok: boolean;
        free_videos_archive_password?: string;
      }>('/api/get-free/public');
      setArchivePassword(
        typeof res.free_videos_archive_password === 'string'
          ? res.free_videos_archive_password.trim()
          : ''
      );
    } catch {
      // Keep current state cleanly on transient network error
    }
  }, []);

  useEffect(() => {
    void loadArchivePassword();
    const handleFocus = () => {
      void loadArchivePassword();
    };
    window.addEventListener('focus', handleFocus);
    return () => {
      window.removeEventListener('focus', handleFocus);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, [loadArchivePassword]);

  async function handleVerifyVideoCode(e: React.FormEvent) {
    e.preventDefault();
    setVideoError(null);
    setVerifiedVideo(null);

    const trimmed = videoCode.trim();
    if (!trimmed) {
      setVideoError(t.freeVideosEmptyError);
      return;
    }

    setVerifying(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        code: string;
        deliveryMode?: DeliveryMode;
        preferredDelivery?: PreferredDelivery;
        downloadUrl?: string;
        video?: VerifiedFreeVideoMeta | null;
      }>('/api/get-free/verify-video', {
        method: 'POST',
        body: {
          videoCode: trimmed,
        },
      });

      const safeUrl = getSafeHttpUrl(res.downloadUrl);
      const validVideo =
        res.video && res.video.streamUrl && res.video.downloadEndpointUrl
          ? res.video
          : null;
      if (!safeUrl && !validVideo) {
        setVideoError(t.freeVideosUnavailable);
        return;
      }

      setVerifiedVideo({
        code: res.code,
        deliveryMode:
          res.deliveryMode || (validVideo && safeUrl ? 'both' : validVideo ? 'video' : 'link'),
        preferredDelivery: res.preferredDelivery || 'video',
        downloadUrl: safeUrl,
        video: validVideo,
      });
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 404) {
          setVideoError(t.freeVideosInvalidCode);
        } else if (err.status === 400) {
          setVideoError(t.freeVideosEmptyError);
        } else {
          setVideoError(err.message);
        }
      } else {
        setVideoError(t.freeVideosInvalidCode);
      }
    } finally {
      setVerifying(false);
    }
  }

  async function handleCopyArchivePassword() {
    if (!archivePassword) return;
    let didCopy = false;

    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(archivePassword);
        didCopy = true;
      }
    } catch {
      didCopy = false;
    }

    if (!didCopy) {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = archivePassword;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        didCopy = document.execCommand('copy');
        document.body.removeChild(textarea);
      } catch {
        didCopy = false;
      }
    }

    if (didCopy) {
      setCopiedPassword(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedPassword(false);
        copyTimerRef.current = null;
      }, 2800);
    }
  }

  return (
    <section
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
      className="rounded-2xl bg-[#FFF0F6] border border-[#D4AF37] p-4 sm:p-5 shadow-sm space-y-3.5"
    >
      <div className="flex items-start gap-3">
        <div className="w-9 h-9 rounded-xl bg-white border border-[#D4AF37] flex items-center justify-center shrink-0">
          <Film className="w-4 h-4 text-[#C69316]" />
        </div>
        <div className="space-y-0.5 min-w-0">
          <h2 className="font-display text-sm sm:text-base font-bold text-[#5F4509]">
            {t.freeVideosTitle}
          </h2>
          <p className="text-xs text-[#8C6D1F] leading-relaxed">
            {t.freeVideosSubtitle}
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
            placeholder={t.freeVideosPlaceholder}
            className="flex-1 px-3.5 py-2.5 text-sm font-mono-tabular bg-white border border-[#D4AF37] rounded-xl text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]"
          />
          <button
            type="submit"
            disabled={verifying}
            className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] hover:from-[#B48410] hover:via-[#D4A629] hover:to-[#B48410] disabled:opacity-60 text-[#1A1200] font-display text-xs sm:text-sm font-bold tracking-wider uppercase border border-[#D4AF37] shadow-xs cursor-pointer shrink-0"
          >
            {verifying ? t.freeVideosChecking : t.freeVideosEnter}
          </button>
        </div>
      </form>

      {videoError && (
        <div className="p-3 rounded-xl border border-red-300 bg-red-50 text-red-700 text-xs font-medium">
          <p>{videoError}</p>
        </div>
      )}

      {verifiedVideo && (
        <div className="p-3.5 rounded-xl border border-[#D4AF37] bg-white space-y-3">
          <div className="flex items-center gap-2 text-xs font-bold text-[#5F4509]">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              {t.freeVideosVerifiedPrefix}{' '}
              <span className="font-mono-tabular">{verifiedVideo.code}</span>{' '}
              {t.freeVideosVerifiedSuffix}
            </span>
          </div>

          {(() => {
            const linkBtn = verifiedVideo.downloadUrl ? (
              <a
                href={verifiedVideo.downloadUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] hover:from-[#B48410] hover:via-[#D4A629] hover:to-[#B48410] text-[#1A1200] font-display text-xs sm:text-sm font-bold tracking-wider uppercase shadow-sm transition-all"
              >
                <Download className="w-4 h-4 shrink-0" />
                <span>{t.freeVideosDownloadBtn}</span>
                <ExternalLink className="w-3.5 h-3.5 shrink-0" />
              </a>
            ) : null;

            const player = verifiedVideo.video ? (
              <ProtectedVideoPlayer
                video={verifiedVideo.video}
                title={`FREE VIDEO ${verifiedVideo.code}`}
                lang={lang}
              />
            ) : null;

            if (verifiedVideo.preferredDelivery === 'link') {
              return (
                <>
                  {linkBtn}
                  {player}
                </>
              );
            }
            return (
              <>
                {player}
                {linkBtn}
              </>
            );
          })()}
        </div>
      )}

      {archivePassword !== '' && (
        <div className="pt-2.5 border-t border-[#D4AF37]/40 space-y-2">
          <div className="flex items-center gap-1.5 text-[11px] font-bold tracking-wider uppercase text-[#7A5B11]">
            <Lock className="w-3.5 h-3.5 text-[#C69316] shrink-0" />
            <span>{t.freeVideosArchivePasswordLabel}</span>
          </div>

          <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 rounded-xl bg-white border border-[#D4AF37]/80 px-3 py-2">
            <span
              dir="ltr"
              className="min-w-0 font-mono-tabular text-xs sm:text-sm font-bold text-[#5F4509] select-all break-all"
            >
              {archivePassword}
            </span>
            <button
              type="button"
              onClick={() => void handleCopyArchivePassword()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] hover:from-[#B48410] hover:via-[#D4A629] hover:to-[#B48410] text-[#1A1200] text-[11px] font-bold tracking-wide uppercase border border-[#D4AF37] shadow-xs cursor-pointer shrink-0 transition-all"
            >
              {copiedPassword ? (
                <Check className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Copy className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{t.freeVideosCopyPasswordBtn}</span>
            </button>
          </div>

          {copiedPassword && (
            <p className="text-[11px] font-semibold text-emerald-700">
              {t.freeVideosArchivePasswordCopied}
            </p>
          )}

          <p className="text-[11px] text-[#8C6D1F] leading-relaxed">
            {t.freeVideosArchivePasswordDesc}
          </p>
        </div>
      )}
    </section>
  );
}
