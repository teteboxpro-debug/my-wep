import { useEffect } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Coins,
  History,
  KeyRound,
  RefreshCw,
  Star,
  X,
} from 'lucide-react';
import type { Language } from '../types';
import type { BalanceSubTab } from './BalancePortal';

interface BalanceCardModalProps {
  isOpen: boolean;
  balance: number | null;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  lang: Language;
  onClose: () => void;
  onRefresh: () => void;
  onAction: (tab: BalanceSubTab) => void;
}

export function formatBalanceNumber(value: number): string {
  const safeValue = Number.isFinite(value) ? value : 0;
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: Number.isInteger(safeValue) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(safeValue);
}

export function BalanceCardModal({
  isOpen,
  balance,
  loading,
  refreshing,
  error,
  lang,
  onClose,
  onRefresh,
  onAction,
}: BalanceCardModalProps) {
  const isRtl = lang === 'ar';
  const ActionChevron = isRtl ? ChevronLeft : ChevronRight;

  useEffect(() => {
    if (!isOpen) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        onClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[2px] balance-backdrop-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="star-balance-card-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="w-full max-w-md bg-white border border-[#E8DFC8] rounded-[22px] p-5 sm:p-6 shadow-2xl space-y-5 balance-panel-in overflow-hidden">
        {/* Premium Animated STAR BALANCE Card */}
        <section className="relative overflow-hidden rounded-[14px] bg-gradient-to-br from-[#0A162E] via-[#102A4C] to-[#0E4A60] text-white p-6 sm:p-7 shadow-lg border border-white/10">
          {/* Subtle atmospheric sheen */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-16 -right-16 w-48 h-48 rounded-full bg-[#38BDF8]/15 blur-2xl"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-16 -left-12 w-44 h-44 rounded-full bg-[#ECD06F]/16 blur-2xl"
          />

          {/* Subtle floating accent stars (compositor-only, non-interactive) */}
          <Star
            aria-hidden="true"
            className="pointer-events-none absolute top-16 left-7 w-3 h-3 text-[#FFD75E]/70 fill-[#FFD75E]/70 star-float-1"
          />
          <Star
            aria-hidden="true"
            className="pointer-events-none absolute bottom-10 right-8 w-3.5 h-3.5 text-[#ECD06F]/70 fill-[#ECD06F]/70 star-float-2"
          />
          <Star
            aria-hidden="true"
            className="pointer-events-none absolute top-24 right-14 w-2.5 h-2.5 text-[#93C5FD]/70 fill-[#93C5FD]/70 star-float-3"
          />

          {/* Top Bar: Animated Star Emblem + STAR BALANCE Title + Refresh & Close */}
          <div className="relative flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-11 h-11 rounded-xl bg-white/10 border border-white/15 flex items-center justify-center shrink-0 shadow-inner">
                <Star className="w-5 h-5 text-[#FFD75E] fill-[#FFD75E] star-balance-pulse" />
              </div>
              <h2
                id="star-balance-card-title"
                className="font-display text-sm sm:text-base font-bold tracking-[0.16em] text-slate-100 whitespace-nowrap"
              >
                STAR BALANCE
              </h2>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={onRefresh}
                disabled={refreshing || loading}
                aria-label="Refresh star balance"
                title="Refresh star balance"
                className="w-10 h-10 rounded-xl inline-flex items-center justify-center text-slate-200 hover:text-white hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ECD06F] disabled:opacity-50 transition-colors cursor-pointer"
              >
                <RefreshCw className={`w-4 h-4 ${refreshing || loading ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                title="Close"
                className="w-10 h-10 rounded-xl inline-flex items-center justify-center text-slate-200 hover:text-white hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ECD06F] transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Center Prominent Star Balance Amount */}
          <div className="relative pt-7 pb-3 text-center">
            {loading && balance === null ? (
              <div className="flex flex-col items-center gap-3 py-1">
                <div className="h-11 sm:h-12 w-36 rounded-lg bg-white/15 animate-pulse" />
                <div className="h-4 w-24 rounded bg-white/10 animate-pulse" />
              </div>
            ) : error && balance === null ? (
              <div className="space-y-3 py-1">
                <p className="text-xs sm:text-sm text-rose-200">{error}</p>
                <button
                  type="button"
                  onClick={onRefresh}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-semibold transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Try Again</span>
                </button>
              </div>
            ) : (
              <>
                <p
                  data-testid="star-balance-amount"
                  className="font-mono-tabular tabular-nums text-4xl sm:text-5xl font-bold tracking-tight text-white leading-none break-all"
                >
                  {formatBalanceNumber(balance ?? 0)}
                </p>
                <p className="mt-3 text-xs sm:text-sm font-bold tracking-[0.22em] text-[#ECD06F]">
                  STARS
                </p>
                {error && <p className="mt-2 text-[11px] text-rose-200">{error}</p>}
              </>
            )}
          </div>
        </section>

        {/* Three Balance Action Buttons Below the Card */}
        <div className="space-y-2.5">
          <button
            type="button"
            onClick={() => onAction('topup')}
            className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-[#1D4ED8] hover:bg-[#1E40AF] active:scale-[0.99] text-white text-xs sm:text-sm font-bold tracking-wide flex items-center justify-between gap-3 shadow-sm hover:shadow transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] focus-visible:ring-offset-2 cursor-pointer"
          >
            <span className="inline-flex items-center gap-3 min-w-0">
              <span className="w-8 h-8 rounded-lg bg-white/15 flex items-center justify-center shrink-0">
                <Coins className="w-4 h-4 text-[#ECD06F]" />
              </span>
              <span className="truncate whitespace-nowrap">TOP UP BALANCE</span>
            </span>
            <ActionChevron className="w-4 h-4 opacity-80 shrink-0" />
          </button>

          <button
            type="button"
            onClick={() => onAction('redeem')}
            className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-[#FCFBF7] hover:bg-[#F5EEDB] active:scale-[0.99] border border-[#E5D7B7] text-[#5F4509] text-xs sm:text-sm font-bold tracking-wide flex items-center justify-between gap-3 transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] focus-visible:ring-offset-2 cursor-pointer"
          >
            <span className="inline-flex items-center gap-3 min-w-0">
              <span className="w-8 h-8 rounded-lg bg-[#EFE4C6]/80 flex items-center justify-center shrink-0">
                <KeyRound className="w-4 h-4 text-[#8C6510]" />
              </span>
              <span className="truncate whitespace-nowrap">REDEEM BALANCE CODE</span>
            </span>
            <ActionChevron className="w-4 h-4 text-[#9A7B2C] shrink-0" />
          </button>

          <button
            type="button"
            onClick={() => onAction('transactions')}
            className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-[#FCFBF7] hover:bg-[#F5EEDB] active:scale-[0.99] border border-[#E5D7B7] text-[#5F4509] text-xs sm:text-sm font-bold tracking-wide flex items-center justify-between gap-3 transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] focus-visible:ring-offset-2 cursor-pointer"
          >
            <span className="inline-flex items-center gap-3 min-w-0">
              <span className="w-8 h-8 rounded-lg bg-[#E6EFFC] flex items-center justify-center shrink-0">
                <History className="w-4 h-4 text-[#1D4ED8]" />
              </span>
              <span className="truncate whitespace-nowrap">TRANSACTION HISTORY</span>
            </span>
            <ActionChevron className="w-4 h-4 text-[#9A7B2C] shrink-0" />
          </button>
        </div>
      </div>
    </div>
  );
}
