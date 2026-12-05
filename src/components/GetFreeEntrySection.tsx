import { useEffect, useState } from 'react';
import { ExternalLink, KeyRound, Send, Sparkles, X } from 'lucide-react';
import { ApiError, apiRequest } from '../api';

export interface GetFreeSession {
  token: string;
  telegramChannelUrl: string;
  freeStorageUrl: string;
}

interface GetFreeEntrySectionProps {
  fallbackTelegramUrl?: string;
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
  fallbackTelegramUrl = '',
  onUnlocked,
}: GetFreeEntrySectionProps) {
  const [telegramChannelUrl, setTelegramChannelUrl] = useState<string>(
    getSafeHttpUrl(fallbackTelegramUrl)
  );
  const [modalOpen, setModalOpen] = useState(false);
  const [accessCode, setAccessCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    apiRequest<{ telegram_channel_url?: string }>('/api/get-free/public')
      .then((res) => {
        if (!active) return;
        const safe = getSafeHttpUrl(res.telegram_channel_url);
        if (safe) {
          setTelegramChannelUrl(safe);
        } else {
          setTelegramChannelUrl(getSafeHttpUrl(fallbackTelegramUrl));
        }
      })
      .catch(() => {
        if (!active) return;
        setTelegramChannelUrl(getSafeHttpUrl(fallbackTelegramUrl));
      });

    return () => {
      active = false;
    };
  }, [fallbackTelegramUrl]);

  async function handleVerifyAccessCode(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const trimmed = accessCode.trim();
    if (!trimmed) {
      setError('Please enter the access code.');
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
        };
      }>('/api/get-free/verify-access', {
        method: 'POST',
        body: { code: trimmed },
      });

      const verifiedTelegramUrl =
        getSafeHttpUrl(res.content?.telegram_channel_url) || telegramChannelUrl;
      const verifiedStorageUrl = getSafeHttpUrl(res.content?.free_storage_url);

      setModalOpen(false);
      setAccessCode('');
      setError(null);

      onUnlocked({
        token: res.token,
        telegramChannelUrl: verifiedTelegramUrl,
        freeStorageUrl: verifiedStorageUrl,
      });
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Incorrect access code. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <div className="mt-4 pt-4 border-t border-[#EFE7D4] space-y-3">
        <button
          type="button"
          onClick={() => {
            setError(null);
            setAccessCode('');
            setModalOpen(true);
          }}
          className="w-full inline-flex items-center justify-center gap-2 py-3 px-4 rounded-lg bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] hover:from-[#B48410] hover:via-[#D4A629] hover:to-[#B48410] text-[#1A1200] font-display text-sm sm:text-base font-bold tracking-wider uppercase border border-[#D4AF37] shadow-md hover:shadow-lg transition-all cursor-pointer"
        >
          <Sparkles className="w-4 h-4 shrink-0" />
          <span>GET FREE</span>
        </button>

        <div className="flex flex-col items-center justify-center gap-2 text-center pt-1">
          <p className="text-xs font-medium text-[#8C6D1F]">
            Don&apos;t have an access code?
          </p>
          {telegramChannelUrl ? (
            <a
              href={telegramChannelUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full inline-flex items-center justify-center gap-2 py-2 px-3.5 rounded-lg border border-[#D9C590] bg-[#FCFBF7] hover:bg-[#F5EEDB] text-[#7A5B11] text-xs font-semibold transition-colors"
            >
              <Send className="w-3.5 h-3.5 shrink-0 text-[#B48410]" />
              <span>Get the code from our Telegram channel</span>
              <ExternalLink className="w-3.5 h-3.5 shrink-0 opacity-75" />
            </a>
          ) : (
            <button
              type="button"
              disabled
              className="w-full inline-flex items-center justify-center gap-2 py-2 px-3.5 rounded-lg border border-[#E8DFC8] bg-[#FCFBF7] text-[#B59B5C] text-xs font-semibold opacity-70 cursor-not-allowed"
            >
              <Send className="w-3.5 h-3.5 shrink-0" />
              <span>Get the code from our Telegram channel</span>
            </button>
          )}
        </div>
      </div>

      {/* GET FREE Access Code Popup Modal */}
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
                    Enter the access code
                  </h3>
                  <p className="text-xs text-[#9A7B2C]">GET FREE Portal</p>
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
              <div>
                <label
                  htmlFor="get-free-access-code-input"
                  className="block text-xs font-semibold text-[#7A5B11] mb-1.5"
                >
                  Access Code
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
                  placeholder="Enter access code"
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
                {submitting ? 'VERIFYING...' : 'ENTER'}
              </button>
            </form>

            <div className="mt-5 pt-4 border-t border-[#EFE7D4] space-y-2.5 text-center">
              <p className="text-xs text-[#8C6D1F]">
                If you don&apos;t have a code, you can get one from our channel.
              </p>
              {telegramChannelUrl ? (
                <a
                  href={telegramChannelUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-gradient-to-r from-[#C69316] via-[#E5B83B] to-[#C69316] hover:from-[#B48410] hover:via-[#D4A629] hover:to-[#B48410] text-[#1A1200] text-xs font-bold transition-all"
                >
                  <Send className="w-3.5 h-3.5 shrink-0" />
                  <span>Open Telegram Channel</span>
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                </a>
              ) : (
                <p className="text-xs text-[#B59B5C]">
                  Telegram channel link is not configured yet.
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
