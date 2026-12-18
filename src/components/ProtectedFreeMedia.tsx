import { useEffect, useState } from 'react';
import { RefreshCw, ShieldAlert } from 'lucide-react';
import type { Language } from '../types';

export interface ScreenProtectionConfig {
  watermark_enabled: boolean;
  capture_detection_enabled: boolean;
  protected_media_enabled: boolean;
}

interface ProtectedFreeMediaProps {
  src: string;
  alt: string;
  mediaType?: 'image' | 'video';
  watermarkText: string;
  screenProtection: ScreenProtectionConfig;
  lang: Language;
  className?: string;
  imgClassName?: string;
  onClick?: () => void;
}

const WATERMARK_POSITIONS = [
  'top-2 start-2',
  'top-2 end-2',
  'top-1/2 start-1/2 -translate-x-1/2 -translate-y-1/2',
  'bottom-3 start-2',
  'bottom-3 end-2',
  'top-1/3 end-3',
] as const;

export function ProtectedFreeMedia({
  src,
  alt,
  mediaType = 'image',
  watermarkText,
  screenProtection,
  lang,
  className = '',
  imgClassName = 'w-full h-full object-cover',
  onClick,
}: ProtectedFreeMediaProps) {
  const [shieldActive, setShieldActive] = useState(false);
  const [requiresReconfirm, setRequiresReconfirm] = useState(false);
  const [posIndex, setPosIndex] = useState(() =>
    Math.floor(Math.random() * WATERMARK_POSITIONS.length)
  );

  // Rotate moving watermark coordinates continuously while protected media is visible
  useEffect(() => {
    if (!screenProtection.watermark_enabled) return;
    const timer = window.setInterval(() => {
      setPosIndex((prev) => (prev + 1) % WATERMARK_POSITIONS.length);
    }, 2400);
    return () => window.clearInterval(timer);
  }, [screenProtection.watermark_enabled]);

  // Browser-side capture shortcut, tab visibility, and window focus detection
  useEffect(() => {
    if (!screenProtection.capture_detection_enabled) {
      setShieldActive(false);
      setRequiresReconfirm(false);
      return;
    }

    let tempHoldTimer: number | undefined;

    const triggerCaptureShield = (ms = 3000) => {
      setShieldActive(true);
      setRequiresReconfirm(true);
      if (tempHoldTimer) window.clearTimeout(tempHoldTimer);
      tempHoldTimer = window.setTimeout(() => {
        tempHoldTimer = undefined;
      }, ms);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') {
        setShieldActive(true);
        setRequiresReconfirm(true);
      }
    };

    const handleBlur = () => {
      setShieldActive(true);
      setRequiresReconfirm(true);
    };

    const handleKeyCaptureSignal = (e: KeyboardEvent) => {
      const key = (e.key || '').toLowerCase();
      const isPrintScreen =
        e.key === 'PrintScreen' || e.code === 'PrintScreen' || e.keyCode === 44;
      const isMacOrWinSnip =
        (e.metaKey || e.ctrlKey) &&
        e.shiftKey &&
        (key === '3' || key === '4' || key === '5' || key === 's' || key === 'r');

      if (isPrintScreen || isMacOrWinSnip) {
        triggerCaptureShield(3000);
      }
    };

    if (document.visibilityState !== 'visible' || !document.hasFocus()) {
      setShieldActive(true);
      setRequiresReconfirm(true);
    }

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleBlur);
    window.addEventListener('keydown', handleKeyCaptureSignal, true);
    window.addEventListener('keyup', handleKeyCaptureSignal, true);

    return () => {
      if (tempHoldTimer) window.clearTimeout(tempHoldTimer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('keydown', handleKeyCaptureSignal, true);
      window.removeEventListener('keyup', handleKeyCaptureSignal, true);
    };
  }, [screenProtection.capture_detection_enabled]);

  function handleRestoreView(e: React.MouseEvent) {
    e.stopPropagation();
    if (document.visibilityState === 'visible' && document.hasFocus()) {
      setShieldActive(false);
      setRequiresReconfirm(false);
    }
  }

  const hiddenLabel =
    lang === 'ar'
      ? 'تم إخفاء المحتوى المحمي مؤقتاً عند فقدان التركيز أو محاولة الالتقاط'
      : lang === 'ru'
      ? 'Защищённый контент скрыт при потере фокуса или попытке захвата'
      : 'Protected media hidden during focus loss or capture activity';

  const restoreBtnLabel =
    lang === 'ar'
      ? 'اضغط لإعادة التحقق وعرض المحتوى'
      : lang === 'ru'
      ? 'Нажмите для повторного подтверждения'
      : 'Tap to re-verify & view';

  return (
    <div
      onClick={!shieldActive ? onClick : undefined}
      onContextMenu={(e) => e.preventDefault()}
      onDragStart={(e) => e.preventDefault()}
      className={`relative overflow-hidden select-none [-webkit-touch-callout:none] ${
        onClick && !shieldActive ? 'cursor-pointer' : ''
      } ${className}`}
    >
      {mediaType === 'video' ? (
        <video
          src={src}
          controls
          controlsList="nodownload noplaybackrate"
          disablePictureInPicture
          playsInline
          onContextMenu={(e) => e.preventDefault()}
          className={`select-none transition-opacity duration-150 ${
            shieldActive ? 'opacity-0 pointer-events-none' : 'opacity-100'
          } ${imgClassName}`}
        />
      ) : (
        <img
          src={src}
          alt={alt}
          draggable={false}
          onContextMenu={(e) => e.preventDefault()}
          onDragStart={(e) => e.preventDefault()}
          className={`pointer-events-none select-none transition-opacity duration-150 ${
            shieldActive ? 'opacity-0' : 'opacity-100'
          } ${imgClassName}`}
        />
      )}

      {/* Transparent protective shield preventing direct right-click / drag-save */}
      <div
        aria-hidden="true"
        onContextMenu={(e) => e.preventDefault()}
        className={`absolute inset-x-0 top-0 ${
          mediaType === 'video' ? 'bottom-11' : 'bottom-0'
        } z-10 bg-transparent`}
      />

      {/* Dynamic moving watermark visible across the protected viewport */}
      {screenProtection.watermark_enabled && !shieldActive && (
        <div
          aria-hidden="true"
          className="absolute inset-0 z-20 pointer-events-none overflow-hidden select-none"
        >
          <div className="absolute inset-0 flex items-center justify-center opacity-25 -rotate-12">
            <span className="text-[10px] sm:text-xs font-mono-tabular font-bold tracking-widest text-[#7A5B11] bg-[#FFF0F6]/75 px-2.5 py-0.5 rounded border border-[#D4AF37]/45 whitespace-nowrap">
              {watermarkText}
            </span>
          </div>
          <div
            className={`absolute transition-all duration-700 ${WATERMARK_POSITIONS[posIndex]}`}
          >
            <span className="inline-block px-1.5 py-0.5 rounded bg-[#FFF0F6]/85 border border-[#D4AF37]/55 text-[9px] sm:text-[10px] font-mono-tabular font-bold text-[#5F4509] shadow-xs whitespace-nowrap">
              {watermarkText}
            </span>
          </div>
        </div>
      )}

      {/* Opaque protective overlay shown during capture signals / tab blur / focus loss */}
      {shieldActive && (
        <div className="absolute inset-0 z-30 bg-black/95 border border-[#D4AF37] flex flex-col items-center justify-center gap-2 p-3 text-center">
          <span className="text-4xl sm:text-5xl leading-none select-none" role="img" aria-label="Prohibited">
            🚫
          </span>
          <ShieldAlert className="w-4 h-4 text-[#D4AF37] shrink-0" />
          <span className="text-[10px] sm:text-xs font-bold text-[#ECD06F] leading-snug max-w-xs">
            {hiddenLabel}
          </span>
          {requiresReconfirm && (
            <button
              type="button"
              onClick={handleRestoreView}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-gradient-to-r from-[#C69316] to-[#E5B83B] text-[#1A1200] text-[10px] sm:text-xs font-bold border border-[#D4AF37] cursor-pointer shadow-xs"
            >
              <RefreshCw className="w-3 h-3 shrink-0" />
              <span>{restoreBtnLabel}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
