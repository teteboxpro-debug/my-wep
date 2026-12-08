import { useEffect, useState } from 'react';
import { ExternalLink, KeyRound, Sparkles, X } from 'lucide-react';
import { ApiError, apiRequest } from '../api';
import type { Language } from '../types';

export interface CloudStorageButtonItem {
  slot: number;
  label: string;
  url: string;
}

export interface GetFreeSession {
  token: string;
  telegramChannelUrl: string;
  freeStorageUrl: string;
  supportContactUrl?: string;
  requestAccessEnabled?: boolean;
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
    lang === 'ar' ? 'المتجر المجاني · FREE STORE' : lang === 'ru' ? 'БЕСПЛАТНЫЙ МАГАЗИН · FREE STORE' : 'FREE STORE';

  const modalTitle =
    lang === 'ar'
      ? 'أدخل رمز الدخول'
      : lang === 'ru'
      ? 'Введите код доступа'
      : 'Enter Access Code';

  const modalSubtitle =
    lang === 'ar'
      ? 'بوابة المتجر المجاني'
      : lang === 'ru'
      ? 'Доступ в Бесплатный магазин'
      : 'FREE STORE Access';

  const accessCodeLabel =
    lang === 'ar' ? 'رمز الدخول' : lang === 'ru' ? 'Код доступа' : 'Access Code';

  const accessCodePlaceholder =
    lang === 'ar'
      ? 'أدخل رمز الدخول الخاص بك'
      : lang === 'ru'
      ? 'Введите код доступа'
      : 'Enter access code';

  const enterLabel =
    lang === 'ar' ? 'دخول' : lang === 'ru' ? 'ВОЙТИ' : 'ENTER';

  const verifyingLabel =
    lang === 'ar' ? 'جارٍ التحقق...' : lang === 'ru' ? 'ПРОВЕРКА...' : 'VERIFYING...';

  async function handleVerifyAccessCode(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const trimmed = accessCode.trim();
    if (!trimmed) {
      setError(
        lang === 'ar'
          ? 'يرجى إدخال رمز الدخول.'
          : lang === 'ru'
          ? 'Пожалуйста, введите код доступа.'
          : 'Please enter the access code.'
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
          free_storage_url: string;
          support_contact_url?: string;
          request_access_enabled?: number;
          cloud_buttons?: CloudStorageButtonItem[];
        };
      }>('/api/get-free/verify-access', {
        method: 'POST',
        body: { code: trimmed },
      });

      const verifiedTelegramUrl =
        getSafeHttpUrl(res.content?.telegram_channel_url) ||
        getSafeHttpUrl(fallbackTelegramUrl);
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

      setModalOpen(false);
      setAccessCode('');
      setError(null);

      onUnlocked({
        token: res.token,
        telegramChannelUrl: verifiedTelegramUrl,
        freeStorageUrl: verifiedStorageUrl,
        supportContactUrl: verifiedSupportUrl,
        requestAccessEnabled: res.content?.request_access_enabled === 1,
        cloudButtons: verifiedCloudButtons,
      });
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError(
          lang === 'ar'
            ? 'رمز الدخول غير صحيح. يرجى التحقق والمحاولة مرة أخرى.'
            : lang === 'ru'
            ? 'Неверный код доступа. Проверьте код и повторите попытку.'
            : 'Incorrect access code. Please check your code and try again.'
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
            setModalOpen(true);
          }}
          className="w-full inline-flex items-center justify-center gap-2.5 py-3.5 px-5 rounded-xl bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] hover:from-[#B48410] hover:via-[#D4A629] hover:to-[#B48410] text-[#1A1200] font-display text-sm sm:text-base font-bold tracking-wider uppercase border border-[#D4AF37] shadow-md hover:shadow-lg transition-all cursor-pointer"
        >
          <Sparkles className="w-4 h-4 shrink-0" />
          <span>{buttonLabel}</span>
        </button>
      </div>

      {/* FREE STORE Shared Entry Code Verification Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="get-free-modal-title"
        >
          <div className="bg-white border border-[#DFD2B2] rounded-xl w-full max-w-md p-6 sm:p-7 shadow-2xl">
            <div className="flex items-start justify-between gap-4 mb-5">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-black border border-[#D4AF37] flex items-center justify-center shrink-0">
                  <KeyRound className="w-5 h-5 text-[#E5B83B]" />
                </div>
                <div>
                  <h3
                    id="get-free-modal-title"
                    className="font-display text-lg font-bold text-[#7A5B11]"
                  >
                    {modalTitle}
                  </h3>
                  <p className="text-xs text-[#9A7B2C]">{modalSubtitle}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setModalOpen(false);
                  setError(null);
                }}
                aria-label="Close"
                className="p-1.5 rounded-lg text-[#8C6D1F] hover:bg-[#FAF7F0] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleVerifyAccessCode} className="space-y-4">
              {getCodeEnabled && getCodeUrl && (
                <div className="p-3.5 rounded-xl border border-[#DFD2B2] bg-[#FAF6EA] space-y-2.5">
                  <div className="text-[11px] font-bold tracking-wider uppercase text-[#7A5B11]">
                    GET FREE STORE ACCESS CODE
                  </div>
                  <a
                    href={getCodeUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] hover:from-[#B48410] hover:via-[#D4A629] hover:to-[#B48410] text-[#1A1200] font-display text-xs font-bold tracking-wider uppercase shadow transition-all"
                  >
                    <KeyRound className="w-3.5 h-3.5 shrink-0" />
                    <span>GET ACCESS CODE</span>
                    <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                  </a>
                </div>
              )}

              <div>
                <label
                  htmlFor="get-free-access-code-input"
                  className="block text-xs font-semibold text-[#7A5B11] mb-1.5"
                >
                  {accessCodeLabel}
                </label>
                <input
                  id="get-free-access-code-input"
                  type="text"
                  required
                  autoFocus
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={accessCode}
                  onChange={(e) => {
                    setAccessCode(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder={accessCodePlaceholder}
                  className="w-full px-3.5 py-2.5 text-sm font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#D4AF37] focus:border-[#D4AF37]"
                />
              </div>

              {error && (
                <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-red-700 text-xs font-medium">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 text-white text-sm font-bold tracking-wide uppercase transition-colors cursor-pointer"
              >
                {submitting ? verifyingLabel : enterLabel}
              </button>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
