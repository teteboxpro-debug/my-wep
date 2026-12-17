import { useCallback, useEffect, useRef, useState } from 'react';
import { MessageCircle, RefreshCw, Send, X } from 'lucide-react';
import { apiRequest } from '../api';
import type { Language, SupportMessageItem, User } from '../types';

interface SupportChatWidgetProps {
  user: User;
  lang: Language;
}

export function SupportChatWidget({ user, lang }: SupportChatWidgetProps) {
  const isRtl = lang === 'ar';
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<SupportMessageItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [showOriginalIds, setShowOriginalIds] = useState<Record<number, boolean>>({});

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const sendInFlightRef = useRef(false);

  const labels = {
    buttonTitle:
      lang === 'ar'
        ? 'الدعم الفني المباشر'
        : lang === 'ru'
        ? 'Служба поддержки'
        : 'Customer Support',
    headerTitle:
      lang === 'ar'
        ? 'رسائل الدعم الفني'
        : lang === 'ru'
        ? 'Чат поддержки'
        : 'Customer Support',
    headerSubtitle:
      lang === 'ar'
        ? `معرّف VIP: ${user.user_code}`
        : lang === 'ru'
        ? `VIP ID: ${user.user_code}`
        : `VIP ID: ${user.user_code}`,
    emptyState:
      lang === 'ar'
        ? 'أرسل رسالتك مباشرة إلى الإدارة وسنرد عليك هنا تلقائياً بلغتك.'
        : lang === 'ru'
        ? 'Напишите ваше сообщение напрямую администратору — ответ придёт прямо сюда.'
        : 'Send a direct message to our support team. Replies appear right here in your language.',
    placeholder:
      lang === 'ar'
        ? 'اكتب رسالتك هنا...'
        : lang === 'ru'
        ? 'Введите сообщение...'
        : 'Type your message here...',
    send: lang === 'ar' ? 'إرسال' : lang === 'ru' ? 'Отправить' : 'Send',
    sending: lang === 'ar' ? 'جارٍ الإرسال...' : lang === 'ru' ? 'Отправка...' : 'Sending...',
    adminTag: lang === 'ar' ? 'الإدارة' : lang === 'ru' ? 'Администратор' : 'Support',
    youTag: lang === 'ar' ? 'أنت' : lang === 'ru' ? 'Вы' : 'You',
    showOriginal:
      lang === 'ar'
        ? 'عرض النص الأصلي'
        : lang === 'ru'
        ? 'Показать оригинал'
        : 'View original',
    hideOriginal:
      lang === 'ar'
        ? 'إخفاء النص الأصلي'
        : lang === 'ru'
        ? 'Скрыть оригинал'
        : 'Hide original',
    close: lang === 'ar' ? 'إغلاق' : lang === 'ru' ? 'Закрыть' : 'Close',
  };

  const loadThread = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const res = await apiRequest<{
          messages: SupportMessageItem[];
          unreadCount: number;
        }>(`/api/support/messages?lang=${encodeURIComponent(lang)}`);
        setMessages(res.messages || []);
        setUnreadCount(res.unreadCount || 0);
        if (open && (res.unreadCount || 0) > 0) {
          void apiRequest('/api/support/messages/read', { method: 'POST' })
            .then(() => setUnreadCount(0))
            .catch(() => undefined);
        }
      } catch {
        // Keep existing state quietly on transient poll error
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [lang, open]
  );

  useEffect(() => {
    void loadThread(false);
  }, [loadThread]);

  useEffect(() => {
    const intervalMs = open ? 8000 : 22000;
    const id = window.setInterval(() => {
      void loadThread(true);
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [open, loadThread]);

  useEffect(() => {
    if (open) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
      if (unreadCount > 0) {
        void apiRequest('/api/support/messages/read', { method: 'POST' })
          .then(() => setUnreadCount(0))
          .catch(() => undefined);
      }
    }
  }, [open, messages.length, unreadCount]);

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (sendInFlightRef.current || sending) return;
    const text = draft.trim();
    if (!text) return;

    sendInFlightRef.current = true;
    setSending(true);
    setError(null);
    try {
      const res = await apiRequest<{ ok: boolean; message: SupportMessageItem }>(
        '/api/support/messages',
        {
          method: 'POST',
          body: {
            supportMessageText: text,
            lang,
          },
        }
      );
      setMessages((prev) => [...prev, res.message]);
      setDraft('');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : lang === 'ar'
          ? 'تعذر إرسال الرسالة. يرجى المحاولة مرة أخرى.'
          : lang === 'ru'
          ? 'Не удалось отправить сообщение.'
          : 'Failed to send message.'
      );
    } finally {
      setSending(false);
      sendInFlightRef.current = false;
    }
  }

  return (
    <div dir={isRtl ? 'rtl' : 'ltr'} className="fixed bottom-5 end-5 z-40">
      {open && (
        <div className="mb-3 w-[calc(100vw-2.25rem)] sm:w-96 max-h-[76vh] bg-white border border-[#D4AF37] rounded-2xl shadow-[0_18px_45px_rgba(0,0,0,0.22)] flex flex-col overflow-hidden">
          {/* Header */}
          <div className="bg-black text-[#ECD06F] px-4 py-3.5 border-b border-[#292317] flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <MessageCircle className="w-4 h-4 text-[#D4AF37] shrink-0" />
                <h3 className="text-sm font-bold truncate">{labels.headerTitle}</h3>
              </div>
              <p className="mt-0.5 text-[11px] text-[#BFA043] font-mono-tabular truncate">
                {labels.headerSubtitle} · {user.username}
              </p>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => void loadThread(false)}
                aria-label="Refresh"
                className="p-1.5 rounded-lg text-[#D4AF37] hover:bg-white/10 transition-colors cursor-pointer"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label={labels.close}
                className="p-1.5 rounded-lg text-[#D4AF37] hover:bg-white/10 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Messages */}
          <div className="flex-1 overflow-y-auto p-3.5 space-y-3 bg-[#FCFBF7] min-h-[240px] max-h-[48vh]">
            {loading && messages.length === 0 ? (
              <div className="h-40 flex items-center justify-center">
                <div className="w-6 h-6 rounded-full border-2 border-[#E8DFC8] border-t-[#1D4ED8] animate-spin" />
              </div>
            ) : messages.length === 0 ? (
              <div className="p-4 rounded-xl border border-[#E8DFC8] bg-white text-xs text-[#8C6D1F] leading-relaxed text-center my-6">
                {labels.emptyState}
              </div>
            ) : (
              messages.map((msg) => {
                const isUser = msg.sender_role === 'user';
                const displayText = isUser
                  ? msg.original_text
                  : msg.translated_text || msg.original_text;
                const hasDistinctOriginal =
                  !isUser &&
                  Boolean(msg.translated_text) &&
                  msg.translated_text!.trim() !== msg.original_text.trim();
                const originalVisible = Boolean(showOriginalIds[msg.id]);

                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs sm:text-[13px] leading-relaxed shadow-xs ${
                        isUser
                          ? 'bg-[#1D4ED8] text-white rounded-ee-sm'
                          : 'bg-white border border-[#DFD2B2] text-[#5F4509] rounded-es-sm'
                      }`}
                    >
                      <div
                        className={`text-[10px] font-bold mb-1 ${
                          isUser ? 'text-blue-100' : 'text-[#A68942]'
                        }`}
                      >
                        {isUser ? labels.youTag : labels.adminTag}
                      </div>
                      <p className="whitespace-pre-wrap break-words">{displayText}</p>

                      {hasDistinctOriginal && (
                        <div className="mt-2 pt-1.5 border-t border-[#EFE7D4]">
                          <button
                            type="button"
                            onClick={() =>
                              setShowOriginalIds((prev) => ({
                                ...prev,
                                [msg.id]: !prev[msg.id],
                              }))
                            }
                            className="text-[10px] font-semibold text-[#1D4ED8] hover:underline cursor-pointer"
                          >
                            {originalVisible ? labels.hideOriginal : labels.showOriginal}
                          </button>
                          {originalVisible && (
                            <p className="mt-1 text-[11px] text-[#8C6D1F] whitespace-pre-wrap break-words">
                              {msg.original_text}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                    <span className="mt-1 px-1 text-[10px] text-[#A68942] font-mono-tabular">
                      {new Date(msg.created_at).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                );
              })
            )}
            <div ref={bottomRef} />
          </div>

          {/* Input */}
          <form
            onSubmit={handleSend}
            className="p-3 border-t border-[#E8DFC8] bg-white space-y-2"
          >
            {error && (
              <div className="px-2.5 py-1.5 rounded-lg bg-red-50 border border-red-200 text-red-700 text-[11px] font-medium">
                {error}
              </div>
            )}
            <div className="flex items-end gap-2">
              <textarea
                rows={2}
                maxLength={2000}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleSend(e);
                  }
                }}
                placeholder={labels.placeholder}
                className="flex-1 resize-none px-3 py-2 text-xs sm:text-sm bg-[#FCFBF7] border border-[#DFD2B2] rounded-xl text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
              />
              <button
                type="submit"
                disabled={sending || !draft.trim()}
                aria-label={labels.send}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 text-white text-xs font-semibold shrink-0 cursor-pointer transition-colors"
              >
                <Send className="w-4 h-4" />
                <span className="hidden sm:inline">{sending ? labels.sending : labels.send}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Floating Trigger Button */}
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label={labels.buttonTitle}
        className="relative inline-flex items-center justify-center gap-2 px-4 py-3.5 rounded-2xl bg-black hover:bg-[#1A150B] text-[#ECD06F] border border-[#D4AF37] shadow-[0_10px_28px_rgba(0,0,0,0.28)] transition-all cursor-pointer"
      >
        <MessageCircle className="w-5 h-5 text-[#D4AF37]" />
        <span className="hidden sm:inline text-xs font-bold tracking-wide">
          {labels.buttonTitle}
        </span>
        {unreadCount > 0 && (
          <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#1D4ED8] text-white text-[11px] font-bold font-mono-tabular flex items-center justify-center">
            {unreadCount}
          </span>
        )}
      </button>
    </div>
  );
}
