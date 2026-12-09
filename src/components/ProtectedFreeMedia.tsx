import { useEffect, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import type { Language } from '../types';

export interface ScreenProtectionConfig {
  watermark_enabled: boolean;
  capture_detection_enabled: boolean;
  protected_media_enabled: boolean;
}

interface ProtectedFreeMediaProps {
  src: string;
  alt: string;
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
  'bottom-2 start-2',
  'bottom-2 end-2',
  'top-1/3 end-3',
] as const;

export function ProtectedFreeMedia({
  src,
  alt,
  watermarkText,
  screenProtection,
  lang,
  className = '',
  imgClassName = 'w-full h-full object-cover',
  onClick,
}: ProtectedFreeMediaProps) {
  const [shieldActive, setShieldActive] = useState(false);
  const [posIndex, setPosIndex] = useState(() => Math.floor(Math.random() * WATERMARK_POSITIONS.length));

  // Rotate moving watermark coordinates periodically when enabled
  useEffect(() => {
    if (!screenProtection.watermark_enabled) return;
    const timer = window.setInterval(() => {
      setPosIndex((prev) => (prev + 1) % WATERMARK_POSITIONS.length);
    }, 3200);
    return () => window.clearInterval(timer);
  }, [screenProtection.watermark_enabled]);

  // Browser-side screen capture & focus/visibility detection
  useEffect(() => {
    if (!screenProtection.capture_detection_enabled) {
      setShieldActive(false);
      return;
    }

    let tempHoldTimer: number | undefined;

    const triggerTemporaryShield = (ms = 2600) => {
      setShieldActive(true);
      if (tempHoldTimer) window.clearTimeout(tempHoldTimer);
      tempHoldTimer = window.setTimeout(() => {
        if (document.visibilityState === 'visible' && document.hasFocus()) {
          setShieldActive(false);
        }
      }, ms);
    };

    const syncVisibilityAndFocus = () => {
      const hiddenOrUnfocused =
        document.visibilityState !== 'visible' || !document.hasFocus();
      if (hiddenOrUnfocused) {
        setShieldActive(true);
      } else if (!tempHoldTimer) {
        setShieldActive(false);
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') {
        setShieldActive(true);
      } else if (document.hasFocus()) {
        setShieldActive(false);
      }
    };

    const handleBlur = () => {
      setShieldActive(true);
    };

    const handleFocus = () => {
      if (document.visibilityState === 'visible') {
        if (tempHoldTimer) {
          window.clearTimeout(tempHoldTimer);
          tempHoldTimer = undefined;
        }
        setShieldActive(false);
      }
    };

    const handleKeyCaptureSignal = (e: KeyboardEvent) => {
      const key = (e.key || '').toLowerCase();
      const isPrintScreen = e.key === 'PrintScreen' || e.code === 'PrintScreen' || e.keyCode === 44;
      const isMacOrWinSnip =
        (e.metaKey || e.ctrlKey) &&
        e.shiftKey &&
        (key === '3' || key === '4' || key === '5' || key === 's' || key === 'r');

      if (isPrintScreen || isMacOrWinSnip) {
        triggerTemporaryShield(2800);
      }
    };

    syncVisibilityAndFocus();
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleBlur);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('keydown', handleKeyCaptureSignal, true);
    window.addEventListener('keyup', handleKeyCaptureSignal, true);

    return () => {
      if (tempHoldTimer) window.clearTimeout(tempHoldTimer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('keydown', handleKeyCaptureSignal, true);
      window.removeEventListener('keyup', handleKeyCaptureSignal, true);
    };
  }, [screenProtection.capture_detection_enabled]);

  const hiddenLabel =
    lang === 'ar'
      ? 'تم إخفاء المحتوى المحمي مؤقتاً'
      : lang === 'ru'
      ? 'Защищённый контент временно скрыт'
      : 'Protected media temporarily hidden';

  return (
    <div
      onClick={onClick}
      onContextMenu={(e) => e.preventDefault()}
      onDragStart={(e) => e.preventDefault()}
      className={`relative overflow-hidden select-none [-webkit-touch-callout:none] ${
        onClick ? 'cursor-pointer' : ''
      } ${className}`}
    >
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

      {/* Transparent protective shield preventing direct right-click / drag-save on img */}
      <div
        aria-hidden="true"
        onContextMenu={(e) => e.preventDefault()}
        className="absolute inset-0 z-10 bg-transparent"
      />

      {/* Moving dynamic non-PII watermark */}
      {screenProtection.watermark_enabled && !shieldActive && (
        <div
          aria-hidden="true"
          className="absolute inset-0 z-20 pointer-events-none overflow-hidden select-none"
        >
          <div className="absolute inset-0 flex items-center justify-center opacity-20 -rotate-12">
            <span className="text-[10px] sm:text-xs font-mono-tabular font-bold tracking-widest text-[#7A5B11] bg-[#FFF0F6]/70 px-2 py-0.5 rounded border border-[#D4AF37]/40 whitespace-nowrap">
              {watermarkText}
            </span>
          </div>
          <div
            className={`absolute transition-all duration-700 ${WATERMARK_POSITIONS[posIndex]}`}
          >
            <span className="inline-block px-1.5 py-0.5 rounded bg-[#FFF0F6]/80 border border-[#D4AF37]/50 text-[9px] sm:text-[10px] font-mono-tabular font-bold text-[#5F4509] shadow-xs whitespace-nowrap">
              {watermarkText}
            </span>
          </div>
        </div>
      )}

      {/* Opaque protective overlay shown during capture signals / tab blur / visibility loss */}
      {shieldActive && (
        <div className="absolute inset-0 z-30 bg-[#FFF0F6] border border-[#D4AF37] flex flex-col items-center justify-center gap-1.5 p-2 text-center">
          <ShieldAlert className="w-5 h-5 text-[#9A7B2C] shrink-0" />
          <span className="text-[10px] sm:text-xs font-bold text-[#5F4509] leading-tight">
            {hiddenLabel}
          </span>
        </div>
      )}
    </div>
  );
}
