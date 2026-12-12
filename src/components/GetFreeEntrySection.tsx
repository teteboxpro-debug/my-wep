import { useEffect, useState } from 'react';
import { ExternalLink, Eye, EyeOff, KeyRound, Sparkles, X } from 'lucide-react';
import { ApiError, apiRequest } from '../api';
import type { Language } from '../types';
import type { ScreenProtectionConfig } from './ProtectedFreeMedia';

export interface CloudStorageButtonItem {
  slot: number;
  label: string;
  url: string;
}

export interface GetFreeSession {
  token: string;
  telegramChannelUrl: string;
  channelEnabled: boolean;
  freeStorageUrl: string;
  supportContactUrl?: string;
  requestAccessEnabled?: boolean;
  sampleAccessRequired: boolean;
  sampleCodeConfigured?: boolean;
  screenProtection: ScreenProtectionConfig;
  cloudButtons: CloudStorageButtonItem[];
}

interface GetFreeEntrySectionProps {
  lang?: Language;
  fallbackTelegramUrl?: string;
  variant?: 'card-divider' | 'store-button';
  onUnlocked: (session: GetFreeSession) => void;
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

export function GetFreeEntrySection({
  lang = 'en',
  fallbackTelegramUrl = '',
  variant = 'store-button',
  onUnlocked,
}: GetFreeEntrySectionProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [accessCode, setAccessCode] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [getCodeEnabled, setGetCodeEnabled] = useState(false);
  const [getCodeUrl, setGetCodeUrl] = useState('');

  useEffect(() => {
    if (!modalOpen) return;
    let active = true;
    void apiRequest<{ ok: boolean; get_code_enabled?: boolean; get_code_url?: string }>(
      '/api/get-free/public'
    )
      .then((res) => {
        if (!active) return;
        const safeUrl = getSafeHttpUrl(res.get_code_url);
        setGetCodeEnabled(Boolean(res.get_code_enabled && safeUrl));
        setGetCodeUrl(safeUrl);
      })
      .catch(() => {
        if (!active) return;
        setGetCodeEnabled(false);
        setGetCodeUrl('');
      });
    return () => {
      active = false;
    };
  }, [modalOpen]);

  const buttonLabel =
    lang === 'ar'
      ? 'المتجر المجاني · FREE STORE'
      : lang === 'ru'
      ? 'БЕСПЛАТНЫЙ МАГАЗИН · FREE STORE'
      : 'FREE STORE';

  const modalSubtitle =
    lang === 'ar'
      ? 'أدخل كلمة مرور المتجر المجاني'
      : lang === 'ru'
      ? 'Введите пароль доступа'
      : 'Enter entry password';

  const passwordPlaceholder =
    lang === 'ar'
      ? 'كلمة المرور'
      : lang === 'ru'
      ? 'Пароль доступа'
      : 'Password';

  const enterLabel = lang === 'ar' ? 'دخول' : lang === 'ru' ? 'ВОЙТИ' : 'ENTER';
  const verifyingLabel = lang === 'ar' ? 'جارٍ التحقق...' : lang === 'ru' ? 'ПРОВЕРКА...' : 'VERIFYING...';
  const getCodeLabel =
    lang === 'ar'
      ? 'ليس لديك رمز دخول؟ اضغط هنا للحصول على رمز الدخول'
      : lang === 'ru'
      ? 'Нет кода доступа? Нажмите здесь, чтобы получить код доступа.'
      : "Don't have an access code? Click here to get your access code.";

  async function handleVerifyAccessCode(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const trimmed = accessCode.trim();
    if (!trimmed) {
      setError(
        lang === 'ar'
          ? 'يرجى إدخال كلمة المرور.'
          : lang === 'ru'
          ? 'Пожалуйста, введите пароль доступа.'
          : 'Please enter the access password.'
      );
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        token: string;
        content: {
          telegram_channel_url: string;
          channel_enabled?: number;
          free_storage_url: string;
          support_contact_url?: string;
          request_access_enabled?: number;
          sample_code_configured?: number;
          sample_access_required?: number;
          screen_protection?: ScreenProtectionConfig;
          cloud_buttons?: CloudStorageButtonItem[];
        };
      }>('/api/get-free/verify-access', {
        method: 'POST',
        body: { code: trimmed },
      });

      const channelEnabled = res.content?.channel_enabled !== 0;
      const verifiedTelegramUrl = channelEnabled
        ? getSafeHttpUrl(res.content?.telegram_channel_url) ||
          getSafeHttpUrl(fallbackTelegramUrl)
        : '';
      const verifiedStorageUrl = getSafeHttpUrl(res.content?.free_storage_url);
      const verifiedSupportUrl = getSafeHttpUrl(res.content?.support_contact_url);
      const verifiedCloudButtons = Array.isArray(res.content?.cloud_buttons)
        ? res.content.cloud_buttons
            .map((btn) => ({
              slot: Number(btn.slot),
              label: String(btn.label || '').trim(),
              url: getSafeHttpUrl(btn.url),
            }))
            .filter((btn) => Boolean(btn.label && btn.url))
        : [];

      const screenProtection: ScreenProtectionConfig = {
        watermark_enabled: res.content?.screen_protection?.watermark_enabled ?? true,
        capture_detection_enabled: res.content?.screen_protection?.capture_detection_enabled ?? true,
        protected_media_enabled: res.content?.screen_protection?.protected_media_enabled ?? true,
      };

      setModalOpen(false);
      setAccessCode('');
      setError(null);

      onUnlocked({
        token: res.token,
        telegramChannelUrl: verifiedTelegramUrl,
        channelEnabled: channelEnabled && Boolean(verifiedTelegramUrl),
        freeStorageUrl: verifiedStorageUrl,
        supportContactUrl: verifiedSupportUrl,
        requestAccessEnabled: res.content?.request_access_enabled === 1,
        sampleCodeConfigured: res.content?.sample_code_configured === 1,
        sampleAccessRequired: res.content?.sample_access_required === 1,
        screenProtection,
        cloudButtons: verifiedCloudButtons,
      });
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError(
          lang === 'ar'
            ? 'كلمة المرور غير صحيحة. يرجى التحقق والمحاولة مرة أخرى.'
            : lang === 'ru'
            ? 'Неверный пароль. Проверьте и повторите попытку.'
            : 'Incorrect password. Please check and try again.'
        );
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <div
        className={
          variant === 'card-divider' ? 'mt-4 pt-4 border-t border-[#EFE7D4]' : ''
        }
      >
        <button
          type="button"
          onClick={() => {
            setError(null);
            setAccessCode('');
            setShowPassword(false);
            setModalOpen(true);
          }}
          className="w-full inline-flex items-center justify-center gap-2.5 py-3.5 px-5 rounded-xl bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] hover:from-[#B48410] hover:via-[#D4A629] hover:to-[#B48410] text-[#1A1200] font-display text-sm sm:text-base font-bold tracking-wider uppercase border border-[#D4AF37] shadow-md hover:shadow-lg transition-all cursor-pointer"
        >
          <Sparkles className="w-4 h-4 shrink-0" />
          <span>{buttonLabel}</span>
        </button>
      </div>

      {/* Compact FREE STORE Access Window */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="get-free-modal-title"
        >
          <div className="bg-[#FFF5F9] border-2 border-[#D4AF37] rounded-2xl w-full max-w-xs p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-[#C69316] to-[#E5B83B] flex items-center justify-center shrink-0">
                  <KeyRound className="w-4 h-4 text-[#1A1200]" />
                </div>
                <div className="min-w-0">
                  <h3
                    id="get-free-modal-title"
                    className="font-display text-base font-bold text-[#5F4509] tracking-wide truncate"
                  >
                    FREE STORE
                  </h3>
                  <p className="text-[11px] text-[#8C6D1F] truncate">{modalSubtitle}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setModalOpen(false);
                  setError(null);
                }}
                aria-label="Close"
                className="p-1 rounded-lg text-[#7A5B11] hover:bg-[#FCE7F1] cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleVerifyAccessCode} className="space-y-3">
              <div className="relative">
                <input
                  id="get-free-access-code-input"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoFocus
                  maxLength={64}
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={accessCode}
                  onChange={(e) => {
                    setAccessCode(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder={passwordPlaceholder}
                  className="w-full ps-3 pe-9 py-2 text-sm font-mono-tabular bg-white border border-[#D4AF37] rounded-xl text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label="Toggle password visibility"
                  className="absolute top-1/2 -translate-y-1/2 end-2.5 text-[#9A7B2C] hover:text-[#5F4509] cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>

              {error && (
                <div className="p-2.5 rounded-xl border border-red-300 bg-red-50 text-red-700 text-xs font-medium">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] hover:from-[#B48410] hover:via-[#D4A629] hover:to-[#B48410] disabled:opacity-60 text-[#1A1200] font-display text-xs sm:text-sm font-bold tracking-wider uppercase shadow transition-all cursor-pointer"
              >
                {submitting ? verifyingLabel : enterLabel}
              </button>

              {getCodeEnabled && getCodeUrl && (
                <a
                  href={getCodeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border border-[#D4AF37] bg-white hover:bg-[#FDF2F7] text-[#7A5B11] text-[11px] font-bold leading-snug text-center transition-colors"
                >
                  <KeyRound className="w-3.5 h-3.5 shrink-0 text-[#C69316]" />
                  <span className="break-words">{getCodeLabel}</span>
                  <ExternalLink className="w-3 h-3 shrink-0" />
                </a>
              )}
            </form>
          </div>
        </div>
      )}
    </>
  );
}
