import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, type PanInfo } from 'motion/react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  ImageOff,
  Lock,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { apiRequest } from '../api';
import { TRANSLATIONS } from '../i18n';
import type { Language, StoreFile } from '../types';
import { ScreenProtectionGuard } from './ScreenProtectionGuard';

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
  const [sampleSlots, setSampleSlots] = useState<number[]>([1]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(25);
  const [failedSlots, setFailedSlots] = useState<Record<number, boolean>>({});
  const [enlarged, setEnlarged] = useState(false);

  // Touch swipe tracking for horizontal gallery navigation on mobile
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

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

  // Keyboard arrow navigation when multiple sample images exist
  useEffect(() => {
    if (!sampleToken || sampleSlots.length <= 1) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'ArrowRight') {
        setActiveIndex((prev) => (prev + 1) % sampleSlots.length);
      } else if (e.key === 'ArrowLeft') {
        setActiveIndex((prev) => (prev - 1 + sampleSlots.length) % sampleSlots.length);
      } else if (e.key === 'Escape' && enlarged) {
        setEnlarged(false);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sampleToken, sampleSlots.length, enlarged]);

  async function handleVerify(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        sampleToken: string;
        durationSeconds: number;
        sampleSlots?: number[];
      }>(`/api/files/${file.id}/verify-sample`, {
        method: 'POST',
        body: { password },
      });
      setFailedSlots({});
      setEnlarged(false);
      setActiveIndex(0);
      setSampleSlots(
        Array.isArray(res.sampleSlots) && res.sampleSlots.length > 0 ? res.sampleSlots : [1]
      );
      setSecondsLeft(res.durationSeconds || 25);
      setSampleToken(res.sampleToken);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Incorrect sample password.');
    } finally {
      setLoading(false);
    }
  }

  function handleDragEnd(_event: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) {
    if (enlarged) return;
    if (info.offset.y > 110 || info.velocity.y > 400) {
      onClose();
    }
  }

  function handlePrev() {
    if (sampleSlots.length <= 1) return;
    setActiveIndex((prev) => (prev - 1 + sampleSlots.length) % sampleSlots.length);
  }

  function handleNext() {
    if (sampleSlots.length <= 1) return;
    setActiveIndex((prev) => (prev + 1) % sampleSlots.length);
  }

  function handleTouchStart(e: React.TouchEvent) {
    if (e.touches.length !== 1) return;
    touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  }

  function handleTouchEnd(e: React.TouchEvent) {
    if (!touchStartRef.current || sampleSlots.length <= 1) return;
    const endX = e.changedTouches[0]?.clientX ?? touchStartRef.current.x;
    const endY = e.changedTouches[0]?.clientY ?? touchStartRef.current.y;
    const dx = endX - touchStartRef.current.x;
    const dy = endY - touchStartRef.current.y;
    touchStartRef.current = null;

    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      if (dx < 0) {
        handleNext();
      } else {
        handlePrev();
      }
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

  const currentSlot = sampleSlots[activeIndex] ?? sampleSlots[0] ?? 1;
  const imageUrl = `/api/files/${file.id}/sample-image?token=${encodeURIComponent(
    sampleToken
  )}&slot=${currentSlot}`;
  const hasMultiple = sampleSlots.length > 1;
  const imgFailed = Boolean(failedSlots[currentSlot]);
  const progressPct = Math.max(0, Math.min(100, (secondsLeft / 25) * 100));

  return (
    <ScreenProtectionGuard enabled={Boolean(sampleToken)} lang={lang}>
      <AnimatePresence>
        <motion.div
          key="sample-viewer-overlay"
          initial={{ y: '100%' }}
          animate={{ y: 0 }}
          exit={{ y: '100%' }}
          transition={{ duration: 0.36, ease: [0.16, 1, 0.3, 1] }}
          drag={enlarged ? false : 'y'}
          dragConstraints={{ top: 0, bottom: 0 }}
          dragElastic={{ top: 0, bottom: 0.45 }}
          onDragEnd={handleDragEnd}
          className="fixed inset-0 z-50 bg-black text-[#D4AF37] flex flex-col select-none"
        >
        {/* Top Countdown Bar */}
        <div className="w-full px-4 sm:px-8 pt-4 pb-3 border-b border-[#292317] bg-black/95 shrink-0">
          <div className="max-w-5xl mx-auto flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs text-[#BFA043] truncate">{t.sampleViewerNotice}</p>
              <div className="flex items-center gap-2 min-w-0">
                <h3 className="text-sm sm:text-base font-bold text-[#ECD06F] truncate">
                  {file.name}
                </h3>
                {hasMultiple && (
                  <span className="text-xs font-mono-tabular text-[#D4AF37] bg-[#1A160E] border border-[#3B311B] px-2 py-0.5 rounded shrink-0">
                    {activeIndex + 1} / {sampleSlots.length}
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 sm:gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setEnlarged((v) => !v)}
                aria-label={enlarged ? 'Zoom out' : 'Enlarge image'}
                title={enlarged ? 'Exit zoom' : 'Tap to enlarge'}
                className="p-1.5 sm:px-2.5 sm:py-1.5 rounded-lg border border-[#3B311B] bg-[#14120D] hover:bg-[#1F1B12] text-[#ECD06F] inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
              >
                {enlarged ? (
                  <ZoomOut className="w-4 h-4" />
                ) : (
                  <ZoomIn className="w-4 h-4" />
                )}
                <span className="hidden sm:inline">{enlarged ? 'Reset' : 'Zoom'}</span>
              </button>
              <div className="inline-flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3 py-1.5 rounded-lg border border-[#3B311B] bg-[#14120D] font-mono-tabular text-xs sm:text-sm font-bold text-[#ECD06F]">
                <Clock className="w-4 h-4 text-[#D4AF37]" />
                <span>
                  {secondsLeft} {t.secondsRemaining}
                </span>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="px-3 sm:px-3.5 py-1.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold transition-colors cursor-pointer"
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

        {/* Sample Image Gallery Viewport (supports 1, 2, or 3 images with swipe & tap-to-enlarge) */}
        <div
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
          className={`relative flex-1 flex items-center justify-center ${
            enlarged ? 'p-1 sm:p-3 overflow-auto' : 'p-4 sm:p-8 overflow-hidden'
          }`}
        >
          {hasMultiple && (
            <button
              type="button"
              onClick={handlePrev}
              aria-label="Previous sample image"
              className="absolute start-2 sm:start-5 top-1/2 -translate-y-1/2 z-20 p-2 sm:p-2.5 rounded-full bg-black/75 border border-[#3B311B] text-[#ECD06F] hover:bg-[#1F1B12] transition-colors cursor-pointer"
            >
              <ChevronLeft className="w-5 h-5 sm:w-6 sm:h-6" />
            </button>
          )}

          {!imgFailed ? (
            <img
              key={`${file.id}-${currentSlot}`}
              src={imageUrl}
              alt={`${file.name} — Sample ${activeIndex + 1}`}
              referrerPolicy="no-referrer"
              draggable={false}
              onClick={() => setEnlarged((v) => !v)}
              onContextMenu={(e) => e.preventDefault()}
              onError={() =>
                setFailedSlots((prev) => ({
                  ...prev,
                  [currentSlot]: true,
                }))
              }
              className={`rounded-lg border border-[#292317] shadow-2xl transition-all duration-200 ${
                enlarged
                  ? 'max-w-none w-auto max-h-[92vh] sm:max-h-none sm:h-[90vh] object-contain cursor-zoom-out'
                  : 'max-h-full max-w-full object-contain cursor-zoom-in'
              }`}
            />
          ) : (
            <div className="flex flex-col items-center justify-center gap-3 p-10 rounded-xl border border-[#292317] bg-[#11100C] text-[#D4AF37]">
              <ImageOff className="w-10 h-10 opacity-75" />
              <p className="text-sm font-semibold">{file.name}</p>
            </div>
          )}

          {hasMultiple && (
            <button
              type="button"
              onClick={handleNext}
              aria-label="Next sample image"
              className="absolute end-2 sm:end-5 top-1/2 -translate-y-1/2 z-20 p-2 sm:p-2.5 rounded-full bg-black/75 border border-[#3B311B] text-[#ECD06F] hover:bg-[#1F1B12] transition-colors cursor-pointer"
            >
              <ChevronRight className="w-5 h-5 sm:w-6 sm:h-6" />
            </button>
          )}
        </div>

        {/* Bottom Indicators & Swipe Down Affordance */}
        <div className="pb-5 pt-2 px-4 flex flex-col items-center justify-center gap-2 text-xs text-[#BFA043] shrink-0">
          {hasMultiple && (
            <div className="flex items-center gap-2">
              {sampleSlots.map((slot, idx) => (
                <button
                  key={slot}
                  type="button"
                  onClick={() => setActiveIndex(idx)}
                  aria-label={`View sample image ${idx + 1}`}
                  className={`h-2 rounded-full transition-all cursor-pointer ${
                    idx === activeIndex
                      ? 'w-6 bg-[#ECD06F]'
                      : 'w-2 bg-[#4A3D22] hover:bg-[#8C6D1F]'
                  }`}
                />
              ))}
            </div>
          )}
          <div className="flex items-center gap-2 text-[11px] text-[#BFA043]/90">
            <ChevronDown className="w-3.5 h-3.5" />
            <span>
              {t.swipeDownToClose}
              {hasMultiple ? ' · Swipe left/right · Tap image to zoom' : ' · Tap image to zoom'}
            </span>
          </div>
        </div>
      </motion.div>
    </AnimatePresence>
    </ScreenProtectionGuard>
  );
}
