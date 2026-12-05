import { useEffect, useState } from 'react';
import { AnimatePresence, motion, type PanInfo } from 'motion/react';
import { ChevronDown, Clock, ImageOff, Lock, X } from 'lucide-react';
import { apiRequest } from '../api';
import { TRANSLATIONS } from '../i18n';
import type { Language, StoreFile } from '../types';

interface SampleModalProps {
  file: StoreFile;
  lang: Language;
  onClose: () => void;
}

export function SampleModal({ file, lang, onClose }: SampleModalProps) {
  const t = TRANSLATIONS[lang];
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Full-screen viewer state once password is verified on server
  const [sampleToken, setSampleToken] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(25);
  const [imgFailed, setImgFailed] = useState(false);

  // 25-second auto-close countdown timer
  useEffect(() => {
    if (!sampleToken) return;
    if (secondsLeft <= 0) {
      onClose();
      return;
    }
    const timer = window.setTimeout(() => {
      setSecondsLeft((prev) => prev - 1);
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [sampleToken, secondsLeft, onClose]);

  async function handleVerify(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        sampleToken: string;
        durationSeconds: number;
      }>(`/api/files/${file.id}/verify-sample`, {
        method: 'POST',
        body: { password },
      });
      setImgFailed(false);
      setSecondsLeft(res.durationSeconds || 25);
      setSampleToken(res.sampleToken);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Incorrect sample password.');
    } finally {
      setLoading(false);
    }
  }

  function handleDragEnd(_event: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) {
    if (info.offset.y > 110 || info.velocity.y > 400) {
      onClose();
    }
  }

  if (!sampleToken) {
    return (
      <div className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4">
        <div className="bg-white border border-[#E8DFC8] rounded-xl w-full max-w-md p-6 shadow-xl">
          <div className="flex items-start justify-between gap-4 mb-4">
            <div>
              <h3 className="text-lg font-bold text-[#7A5B11]">{t.samplePasswordTitle}</h3>
              <p className="mt-1 text-xs text-[#9A7B2C]">{file.name}</p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label={t.close}
              className="p-1.5 rounded-lg text-[#8C6D1F] hover:bg-[#FAF7F0] cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <p className="text-xs text-[#9A7B2C] mb-4 leading-relaxed">
            {t.samplePasswordDesc}
          </p>

          <form onSubmit={handleVerify} className="space-y-4">
            <div className="relative">
              <Lock className="w-4 h-4 text-[#A68942] absolute top-1/2 -translate-y-1/2 start-3.5 pointer-events-none" />
              <input
                type="text"
                required
                autoFocus
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={t.enterSamplePassword}
                className="w-full ps-10 pe-3.5 py-2.5 text-sm font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
              />
            </div>

            {error && (
              <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-red-700 text-xs font-medium">
                {error}
              </div>
            )}

            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={loading}
                className="flex-1 py-2.5 px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                {loading ? t.verifying : t.verifySample}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="py-2.5 px-4 rounded-lg border border-[#E8DFC8] text-[#8C6D1F] hover:bg-[#FAF7F0] text-sm font-semibold cursor-pointer"
              >
                {t.cancel}
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  const imageUrl = `/api/files/${file.id}/sample-image?token=${encodeURIComponent(
    sampleToken
  )}`;
  const progressPct = Math.max(0, Math.min(100, (secondsLeft / 25) * 100));

  return (
    <AnimatePresence>
      <motion.div
        key="sample-viewer-overlay"
        initial={{ y: '100%' }}
        animate={{ y: 0 }}
        exit={{ y: '100%' }}
        transition={{ duration: 0.36, ease: [0.16, 1, 0.3, 1] }}
        drag="y"
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={{ top: 0, bottom: 0.45 }}
        onDragEnd={handleDragEnd}
        className="fixed inset-0 z-50 bg-black text-[#D4AF37] flex flex-col select-none touch-pan-x"
      >
        {/* Top Countdown Bar */}
        <div className="w-full px-4 sm:px-8 pt-4 pb-3 border-b border-[#292317] bg-black/95">
          <div className="max-w-5xl mx-auto flex items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="text-xs text-[#BFA043] truncate">{t.sampleViewerNotice}</p>
              <h3 className="text-sm sm:text-base font-bold text-[#ECD06F] truncate">
                {file.name}
              </h3>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-[#3B311B] bg-[#14120D] font-mono-tabular text-sm font-bold text-[#ECD06F]">
                <Clock className="w-4 h-4 text-[#D4AF37]" />
                <span>
                  {secondsLeft} {t.secondsRemaining}
                </span>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-1.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold transition-colors cursor-pointer"
              >
                {t.close}
              </button>
            </div>
          </div>

          <div className="max-w-5xl mx-auto mt-3 h-1 w-full bg-[#241E12] rounded-full overflow-hidden">
            <div
              className="h-full bg-[#D4AF37] transition-all duration-1000 linear"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        {/* Sample Image Viewport */}
        <div className="flex-1 flex items-center justify-center p-4 sm:p-8 overflow-hidden">
          {!imgFailed ? (
            <img
              src={imageUrl}
              alt={file.name}
              referrerPolicy="no-referrer"
              draggable={false}
              onContextMenu={(e) => e.preventDefault()}
              onError={() => setImgFailed(true)}
              className="max-h-full max-w-full object-contain rounded-lg border border-[#292317] shadow-2xl"
            />
          ) : (
            <div className="flex flex-col items-center justify-center gap-3 p-10 rounded-xl border border-[#292317] bg-[#11100C] text-[#D4AF37]">
              <ImageOff className="w-10 h-10 opacity-75" />
              <p className="text-sm font-semibold">{file.name}</p>
            </div>
          )}
        </div>

        {/* Swipe Down Affordance */}
        <div className="pb-5 pt-2 flex flex-col items-center justify-center text-xs text-[#BFA043]">
          <ChevronDown className="w-4 h-4 mb-0.5" />
          <span>{t.swipeDownToClose}</span>
        </div>
      </motion.div>
    </AnimatePresence>
  );
}
