import { useEffect, useState, type ReactNode } from 'react';
import type { Language } from '../types';

interface ScreenProtectionGuardProps {
  enabled?: boolean;
  lang?: Language;
  children: ReactNode;
  className?: string;
}

declare global {
  interface Window {
    Android?: {
      enableSecureScreen?: () => void;
    };
  }
}

export function ScreenProtectionGuard({
  enabled = true,
  lang = 'en',
  children,
  className = '',
}: ScreenProtectionGuardProps) {
  const [shieldActive, setShieldActive] = useState(false);

  useEffect(() => {
    if (!enabled) {
      setShieldActive(false);
      return;
    }

    try {
      window.Android?.enableSecureScreen?.();
    } catch {
      // Ignore if not running inside Android WebView bridge
    }

    let holdTimer: number | undefined;
    const triggerShield = (durationMs = 3500) => {
      setShieldActive(true);
      if (holdTimer) window.clearTimeout(holdTimer);
      holdTimer = window.setTimeout(() => {
        if (document.visibilityState === 'visible') {
          setShieldActive(false);
        }
        holdTimer = undefined;
      }, durationMs);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') {
        setShieldActive(true);
      } else {
        if (holdTimer) window.clearTimeout(holdTimer);
        holdTimer = window.setTimeout(() => {
          setShieldActive(false);
          holdTimer = undefined;
        }, 500);
      }
    };

    const handleKeySignal = (e: KeyboardEvent) => {
      const key = (e.key || '').toLowerCase();
      const isPrintScreen =
        e.key === 'PrintScreen' || e.code === 'PrintScreen' || e.keyCode === 44;
      const isCaptureShortcut =
        (e.metaKey || e.ctrlKey) &&
        e.shiftKey &&
        (key === '3' || key === '4' || key === '5' || key === 's' || key === 'r');
      const isPrintOrSave =
        (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && (key === 'p' || key === 's');

      if (isPrintScreen || isCaptureShortcut) {
        triggerShield(3500);
      } else if (isPrintOrSave) {
        e.preventDefault();
        triggerShield(2800);
      }
    };

    const handleBeforePrint = () => {
      triggerShield(4000);
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('keydown', handleKeySignal, true);
    window.addEventListener('keyup', handleKeySignal, true);
    window.addEventListener('beforeprint', handleBeforePrint);

    return () => {
      if (holdTimer) window.clearTimeout(holdTimer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('keydown', handleKeySignal, true);
      window.removeEventListener('keyup', handleKeySignal, true);
      window.removeEventListener('beforeprint', handleBeforePrint);
    };
  }, [enabled]);

  function handleContextMenu(e: React.MouseEvent) {
    if (!enabled) return;
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
      return;
    }
    e.preventDefault();
  }

  function handleDragStart(e: React.DragEvent) {
    if (!enabled) return;
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'IMG' || target.tagName === 'VIDEO')) {
      e.preventDefault();
    }
  }

  const label =
    lang === 'ar'
      ? 'التصوير أو التسجيل غير مسموح'
      : lang === 'ru'
      ? 'Скриншоты и запись экрана запрещены'
      : 'Screen Capture Protected';

  return (
    <div
      onContextMenu={handleContextMenu}
      onDragStart={handleDragStart}
      className={`etebox-protected-surface relative ${className}`}
    >
      {children}

      {/* Print / PDF export block */}
      {enabled && (
        <div
          id="etebox-print-block"
          aria-hidden="true"
          className="hidden fixed inset-0 z-[9999] bg-black text-white flex-col items-center justify-center gap-3 text-center p-6"
        >
          <span className="text-7xl leading-none select-none" role="img" aria-label="Prohibited">
            🚫
          </span>
          <p className="text-base font-bold tracking-wide text-[#ECD06F]">{label}</p>
        </div>
      )}

      {/* Capture / screenshot / visibility prohibition overlay */}
      {enabled && shieldActive && (
        <div
          onClick={() => setShieldActive(false)}
          role="alert"
          className="fixed inset-0 z-[9998] bg-black/95 backdrop-blur-md flex flex-col items-center justify-center gap-4 p-6 text-center select-none"
        >
          <span className="text-7xl sm:text-8xl leading-none" role="img" aria-label="Prohibited">
            🚫
          </span>
          <p className="text-sm sm:text-base font-bold text-[#ECD06F] tracking-wide max-w-sm">
            {label}
          </p>
        </div>
      )}
    </div>
  );
}
