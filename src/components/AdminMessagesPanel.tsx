import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Languages,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
  Trash2,
} from 'lucide-react';
import { apiRequest } from '../api';
import type { Language, SupportConversationSummary, SupportMessageItem } from '../types';

interface AdminMessagesPanelProps {
  lang: Language;
  onUnreadCountChange: (count: number) => void;
  onNotify: (type: 'ok' | 'err', text: string) => void;
}

export function AdminMessagesPanel({
  lang,
  onUnreadCountChange,
  onNotify,
}: AdminMessagesPanelProps) {
  const isAr = lang === 'ar';
  const tr = (en: string, ar: string) => (isAr ? ar : en);

  const [conversations, setConversations] = useState<SupportConversationSummary[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [selectedConv, setSelectedConv] = useState<SupportConversationSummary | null>(null);
  const [messages, setMessages] = useState<SupportMessageItem[]>([]);
  const [search, setSearch] = useState('');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [loadingList, setLoadingList] = useState(false);
  const [loadingThread, setLoadingThread] = useState(false);
  const [replyDraft, setReplyDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [showOriginalIds, setShowOriginalIds] = useState<Record<number, boolean>>({});
  const [confirmDeleteConv, setConfirmDeleteConv] = useState(false);

  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const replyLockRef = useRef(false);

  const loadConversations = useCallback(
    async (silent = false) => {
      if (!silent) setLoadingList(true);
      try {
        const qParam = search.trim() ? `?q=${encodeURIComponent(search.trim())}` : '';
        const res = await apiRequest<{
          conversations: SupportConversationSummary[];
          totalUnread: number;
        }>(`/api/admin/support/conversations${qParam}`);
        setConversations(res.conversations || []);
        onUnreadCountChange(res.totalUnread || 0);
      } catch (err) {
        if (!silent) {
          onNotify('err', err instanceof Error ? err.message : tr('Failed to load messages.', 'فشل تحميل الرسائل.'));
        }
      } finally {
        if (!silent) setLoadingList(false);
      }
    },
    [search, onUnreadCountChange, onNotify]
  );

  const loadConversationDetail = useCallback(
    async (convId: number, markRead = true, silent = false) => {
      if (!silent) setLoadingThread(true);
      try {
        const res = await apiRequest<{
          conversation: SupportConversationSummary;
          messages: SupportMessageItem[];
          totalUnread: number;
        }>(`/api/admin/support/conversations/${convId}?markRead=${markRead ? '1' : '0'}`);
        setSelectedConv(res.conversation);
        setMessages(res.messages || []);
        onUnreadCountChange(res.totalUnread || 0);
        setConversations((prev) =>
          prev.map((c) => (c.id === convId ? { ...c, unread_for_admin: 0 } : c))
        );
      } catch (err) {
        if (!silent) {
          onNotify('err', err instanceof Error ? err.message : tr('Failed to open conversation.', 'تعذر فتح المحادثة.'));
        }
      } finally {
        if (!silent) setLoadingThread(false);
      }
    },
    [onUnreadCountChange, onNotify]
  );

  useEffect(() => {
    void loadConversations(false);
  }, [loadConversations]);

  useEffect(() => {
    const id = window.setInterval(() => {
      void loadConversations(true);
      if (selectedId) {
        void loadConversationDetail(selectedId, false, true);
      }
    }, 10000);
    return () => window.clearInterval(id);
  }, [loadConversations, loadConversationDetail, selectedId]);

  useEffect(() => {
    if (selectedId) {
      setConfirmDeleteConv(false);
      void loadConversationDetail(selectedId, true, false);
    } else {
      setSelectedConv(null);
      setMessages([]);
    }
  }, [selectedId, loadConversationDetail]);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  async function handleMarkRead(convId: number) {
    try {
      const res = await apiRequest<{ ok: boolean; totalUnread: number }>(
        `/api/admin/support/conversations/${convId}/read`,
        { method: 'POST' }
      );
      onUnreadCountChange(res.totalUnread || 0);
      setConversations((prev) =>
        prev.map((c) => (c.id === convId ? { ...c, unread_for_admin: 0 } : c))
      );
      setSelectedConv((prev) => (prev && prev.id === convId ? { ...prev, unread_for_admin: 0 } : prev));
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Failed to mark read.');
    }
  }

  async function handleSendReply(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedId || replyLockRef.current || sending) return;
    const text = replyDraft.trim();
    if (!text) return;

    replyLockRef.current = true;
    setSending(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        conversation: SupportConversationSummary;
        message: SupportMessageItem;
        totalUnread: number;
      }>(`/api/admin/support/conversations/${selectedId}/reply`, {
        method: 'POST',
        body: { supportMessageText: text },
      });
      setMessages((prev) => [...prev, res.message]);
      setSelectedConv(res.conversation);
      onUnreadCountChange(res.totalUnread || 0);
      setReplyDraft('');
      void loadConversations(true);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : tr('Failed to send reply.', 'فشل إرسال الرد.'));
    } finally {
      setSending(false);
      replyLockRef.current = false;
    }
  }

  async function handleDeleteMessage(messageId: number) {
    try {
      const res = await apiRequest<{ ok: boolean; totalUnread: number }>(
        `/api/admin/support/messages/${messageId}`,
        { method: 'DELETE' }
      );
      onUnreadCountChange(res.totalUnread || 0);
      setMessages((prev) => prev.filter((m) => m.id !== messageId));
      void loadConversations(true);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Failed to delete message.');
    }
  }

  async function handleDeleteConversation(convId: number) {
    try {
      const res = await apiRequest<{ ok: boolean; totalUnread: number }>(
        `/api/admin/support/conversations/${convId}`,
        { method: 'DELETE' }
      );
      onUnreadCountChange(res.totalUnread || 0);
      setSelectedId(null);
      setSelectedConv(null);
      setMessages([]);
      setConfirmDeleteConv(false);
      await loadConversations(true);
      onNotify('ok', tr('Conversation deleted.', 'تم حذف المحادثة.'));
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Failed to delete conversation.');
    }
  }

  const filteredConversations = unreadOnly
    ? conversations.filter((c) => c.unread_for_admin > 0)
    : conversations;

  const langLabel = (code?: string | null) => {
    if (code === 'ar') return isAr ? 'العربية (AR)' : 'Arabic (AR)';
    if (code === 'ru') return isAr ? 'الروسية (RU)' : 'Russian (RU)';
    return isAr ? 'الإنجليزية (EN)' : 'English (EN)';
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#7A5B11]">
            {tr('CUSTOMER SUPPORT MESSAGES 💬', 'رسائل الدعم الفني 💬')}
          </h1>
          <p className="text-xs text-[#9A7B2C] mt-0.5">
            {tr(
              'Direct VIP member support conversations — separate from system notifications. Incoming messages auto-translate to Arabic; Arabic replies auto-translate to the user language.',
              'محادثات الدعم الفني المباشرة لأعضاء VIP — منفصلة تماماً عن إشعارات النظام. تتم ترجمة رسائل الأعضاء تلقائياً إلى العربية، وتُترجم ردودك العربية تلقائياً إلى لغة المستخدم.'
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadConversations(false)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#E8DFC8] text-[#7A5B11] hover:bg-[#FAF7F0] text-xs font-semibold cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingList ? 'animate-spin' : ''}`} />
          <span>{tr('Refresh', 'تحديث')}</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Conversation List */}
        <div
          className={`lg:col-span-5 border border-[#E8DFC8] rounded-xl bg-white overflow-hidden ${
            selectedId ? 'hidden lg:block' : 'block'
          }`}
        >
          <div className="p-3.5 border-b border-[#E8DFC8] bg-[#FCFBF7] space-y-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-[#A68942] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={tr(
                  'Search 7-digit ID, username, or contact...',
                  'ابحث بالمعرف من 7 أرقام أو الاسم أو جهة الاتصال...'
                )}
                className="w-full ps-9 pe-3 py-2 text-xs bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
              />
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setUnreadOnly(false)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                  !unreadOnly
                    ? 'bg-[#1D4ED8] text-white'
                    : 'border border-[#E8DFC8] text-[#7A5B11] bg-white'
                }`}
              >
                {tr('All Conversations', 'كل المحادثات')} ({conversations.length})
              </button>
              <button
                type="button"
                onClick={() => setUnreadOnly(true)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                  unreadOnly
                    ? 'bg-[#1D4ED8] text-white'
                    : 'border border-[#E8DFC8] text-[#7A5B11] bg-white'
                }`}
              >
                {tr('Unread', 'غير مقروءة')} ({conversations.filter((c) => c.unread_for_admin > 0).length})
              </button>
            </div>
          </div>

          <div className="divide-y divide-[#EFE7D4] max-h-[600px] overflow-y-auto">
            {filteredConversations.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#9A7B2C]">
                {tr('No support conversations yet.', 'لا توجد محادثات دعم فني حالياً.')}
              </div>
            ) : (
              filteredConversations.map((c) => {
                const active = selectedId === c.id;
                const hasUnread = c.unread_for_admin > 0;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setSelectedId(c.id)}
                    className={`w-full text-start p-3.5 transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#EEF4FF] border-s-4 border-[#1D4ED8]'
                        : hasUnread
                        ? 'bg-[#FCFBF7] hover:bg-[#FAF6EA]'
                        : 'bg-white hover:bg-[#FAF7F0]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono-tabular text-xs font-bold text-[#7A5B11]">
                            #{c.user_code || '—'}
                          </span>
                          <span className="text-xs font-bold text-[#5F4509] truncate">
                            {c.username || 'User'}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-black text-[#ECD06F] text-[10px] font-bold uppercase">
                            {c.preferred_lang}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[11px] font-mono-tabular text-[#8C6D1F] truncate">
                          {(c.contact_type || '').toUpperCase()}: {c.contact_value || '—'}
                        </p>
                      </div>
                      {hasUnread && (
                        <span className="min-w-[20px] h-5 px-1.5 rounded bg-[#1D4ED8] text-white text-[11px] font-bold font-mono-tabular flex items-center justify-center shrink-0">
                          {c.unread_for_admin}
                        </span>
                      )}
                    </div>
                    <p className="mt-1.5 text-xs text-[#6B5012] line-clamp-2">
                      {c.last_message_preview || '—'}
                    </p>
                    {c.last_message_at && (
                      <p className="mt-1 text-[10px] text-[#A68942] font-mono-tabular">
                        {new Date(c.last_message_at).toLocaleString()}
                      </p>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Selected Conversation Thread */}
        <div
          className={`lg:col-span-7 border border-[#E8DFC8] rounded-xl bg-white overflow-hidden flex flex-col min-h-[520px] ${
            selectedId ? 'block' : 'hidden lg:flex'
          }`}
        >
          {!selectedConv ? (
            <div className="flex-1 flex flex-col items-center justify-center p-10 text-center text-[#9A7B2C]">
              <MessageSquare className="w-10 h-10 text-[#DFD2B2] mb-3" />
              <p className="text-sm font-semibold text-[#7A5B11]">
                {tr('Select a user conversation to view and reply', 'اختر محادثة لعرضها والرد عليها')}
              </p>
            </div>
          ) : (
            <>
              {/* Conversation Header */}
              <div className="p-4 border-b border-[#E8DFC8] bg-[#FCFBF7] flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() => setSelectedId(null)}
                    className="lg:hidden p-1.5 rounded-lg border border-[#DFD2B2] text-[#7A5B11] bg-white cursor-pointer"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono-tabular text-sm font-bold text-[#7A5B11]">
                        ID {selectedConv.user_code}
                      </span>
                      <span className="text-sm font-bold text-[#5F4509]">
                        {selectedConv.username}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-black text-[#ECD06F] text-[10px] font-bold uppercase">
                        {langLabel(selectedConv.preferred_lang)}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs font-mono-tabular text-[#8C6D1F]">
                      {(selectedConv.contact_type || '').toUpperCase()}: {selectedConv.contact_value}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {selectedConv.unread_for_admin > 0 && (
                    <button
                      type="button"
                      onClick={() => void handleMarkRead(selectedConv.id)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>{tr('Mark Read', 'تحديد كمقروء')}</span>
                    </button>
                  )}

                  {!confirmDeleteConv ? (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteConv(true)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 text-xs font-semibold cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{tr('Delete', 'حذف')}</span>
                    </button>
                  ) : (
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleDeleteConversation(selectedConv.id)}
                        className="px-2.5 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold cursor-pointer"
                      >
                        {tr('Confirm Delete', 'تأكيد الحذف')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteConv(false)}
                        className="px-2.5 py-1.5 rounded-lg border border-[#E8DFC8] text-[#7A5B11] text-xs font-semibold cursor-pointer"
                      >
                        {tr('Cancel', 'إلغاء')}
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Messages Thread */}
              <div className="flex-1 p-4 space-y-3.5 overflow-y-auto max-h-[460px] bg-white">
                {loadingThread && messages.length === 0 ? (
                  <div className="py-12 flex justify-center">
                    <div className="w-6 h-6 rounded-full border-2 border-[#E8DFC8] border-t-[#1D4ED8] animate-spin" />
                  </div>
                ) : (
                  messages.map((m) => {
                    const isAdmin = m.sender_role === 'admin';
                    const hasTranslation =
                      Boolean(m.translated_text) &&
                      m.translated_text!.trim() !== m.original_text.trim();
                    const primaryAdminViewText = isAdmin
                      ? m.original_text
                      : m.translated_text || m.original_text;
                    const originalOpen = Boolean(showOriginalIds[m.id]);

                    return (
                      <div
                        key={m.id}
                        className={`flex flex-col ${isAdmin ? 'items-end' : 'items-start'}`}
                      >
                        <div
                          className={`max-w-[88%] rounded-xl p-3.5 text-xs sm:text-sm leading-relaxed ${
                            isAdmin
                              ? 'bg-[#EEF4FF] border border-[#BFDBFE] text-[#1E3A8A]'
                              : 'bg-[#FCFBF7] border border-[#DFD2B2] text-[#5F4509]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-4 mb-1.5">
                            <span className="text-[11px] font-bold">
                              {isAdmin
                                ? tr('Admin Reply', 'رد الإدارة')
                                : `${selectedConv.username || 'User'} (${selectedConv.user_code})`}
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleDeleteMessage(m.id)}
                              title={tr('Delete message', 'حذف الرسالة')}
                              className="text-[#A68942] hover:text-red-600 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <p className="whitespace-pre-wrap break-words font-medium">
                            {primaryAdminViewText}
                          </p>

                          {!isAdmin && hasTranslation && (
                            <div className="mt-2 pt-2 border-t border-[#E8DFC8] space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#1D4ED8]">
                                  <Languages className="w-3 h-3" />
                                  <span>{tr('Auto-translated to Arabic', 'مترجم تلقائياً للعربية')}</span>
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setShowOriginalIds((prev) => ({
                                      ...prev,
                                      [m.id]: !prev[m.id],
                                    }))
                                  }
                                  className="text-[11px] font-semibold text-[#1D4ED8] hover:underline cursor-pointer"
                                >
                                  {originalOpen
                                    ? tr('Hide original', 'إخفاء الأصل')
                                    : tr('View original message', 'عرض الرسالة الأصلية')}
                                </button>
                              </div>
                              {originalOpen && (
                                <p className="p-2 rounded bg-white border border-[#EFE7D4] text-xs text-[#7A5B11] whitespace-pre-wrap break-words">
                                  {m.original_text}
                                </p>
                              )}
                            </div>
                          )}

                          {isAdmin && hasTranslation && (
                            <div className="mt-2 pt-2 border-t border-[#BFDBFE] text-[11px] text-[#1E40AF]">
                              <div className="font-semibold flex items-center gap-1 mb-0.5">
                                <Languages className="w-3 h-3" />
                                <span>
                                  {tr('Delivered translation', 'الترجمة المرسلة للمستخدم')} (
                                  {(m.translated_lang || selectedConv.preferred_lang).toUpperCase()}):
                                </span>
                              </div>
                              <p className="whitespace-pre-wrap break-words bg-white/80 rounded p-2 border border-[#DBEAFE]">
                                {m.translated_text}
                              </p>
                            </div>
                          )}
                        </div>
                        <span className="mt-1 text-[10px] text-[#A68942] font-mono-tabular">
                          {new Date(m.created_at).toLocaleString()}
                        </span>
                      </div>
                    );
                  })
                )}
                <div ref={threadEndRef} />
              </div>

              {/* Reply Form */}
              <form
                onSubmit={handleSendReply}
                className="p-4 border-t border-[#E8DFC8] bg-[#FCFBF7] space-y-2.5"
              >
                <div className="flex items-center gap-1.5 text-[11px] text-[#8C6D1F]">
                  <Languages className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0" />
                  <span>
                    {tr(
                      `Write your reply (auto-translates to user's language: ${selectedConv.preferred_lang.toUpperCase()})`,
                      `اكتب ردك بالعربية (سيُترجم تلقائياً إلى لغة المستخدم: ${selectedConv.preferred_lang.toUpperCase()})`
                    )}
                  </span>
                </div>
                <div className="flex items-end gap-2.5">
                  <textarea
                    rows={2}
                    maxLength={2000}
                    value={replyDraft}
                    onChange={(e) => setReplyDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        void handleSendReply(e);
                      }
                    }}
                    placeholder={tr('Type your reply...', 'اكتب ردك هنا...')}
                    className="flex-1 resize-none px-3.5 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-xl text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                  />
                  <button
                    type="submit"
                    disabled={sending || !replyDraft.trim()}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 text-white text-xs sm:text-sm font-semibold shrink-0 cursor-pointer"
                  >
                    <Send className="w-4 h-4" />
                    <span>{sending ? tr('Sending...', 'جارٍ الإرسال...') : tr('Send Reply', 'إرسال الرد')}</span>
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
