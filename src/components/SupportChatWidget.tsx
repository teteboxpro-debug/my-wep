import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckSquare,
  Crown,
  Loader2,
  MessageSquare,
  Send,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { apiRequest } from '../api';
import type {
  FreeStoreUser,
  Language,
  SupportConversationSummary,
  SupportMessageItem,
  SupportStoreType,
  User,
} from '../types';

interface SupportChatWidgetProps {
  user: User | null;
  freeStoreUser?: FreeStoreUser | null;
  lang: Language;
}

interface ThreadPayload {
  ok: boolean;
  storeType?: SupportStoreType;
  conversation: SupportConversationSummary | null;
  messages: SupportMessageItem[];
  unreadCount: number;
}

const COPY: Record<
  Language,
  {
    floatingBtn: string;
    inboxTitle: string;
    inboxSubtitle: string;
    vipSectionTitle: string;
    vipSectionDesc: string;
    freeSectionTitle: string;
    freeSectionDesc: string;
    signInVipHint: string;
    signInFreeHint: string;
    openSection: string;
    backToSections: string;
    subtitleVip: string;
    subtitleFree: string;
    emptyVip: string;
    emptyFree: string;
    placeholder: string;
    send: string;
    sending: string;
    youLabel: string;
    adminLabel: string;
    select: string;
    cancelSelect: string;
    selectAll: string;
    deselectAll: string;
    deleteSelected: string;
    deleteConversation: string;
    confirmMessagesText: string;
    confirmConversationText: string;
    confirmDeleteBtn: string;
    confirmCancelBtn: string;
    unreadLabel: string;
    noMessagesYet: string;
  }
> = {
  en: {
    floatingBtn: 'Messages',
    inboxTitle: 'Messages',
    inboxSubtitle: 'Choose a store inbox below',
    vipSectionTitle: 'VIP STORE MESSAGES',
    vipSectionDesc: 'Support & messages for your VIP Store account',
    freeSectionTitle: 'FREE STORE MESSAGES',
    freeSectionDesc: 'Support & messages for your FREE Store account',
    signInVipHint: 'Sign in to VIP STORE to view and send VIP messages.',
    signInFreeHint: 'Sign in to FREE STORE Rewards to view and send FREE STORE messages.',
    openSection: 'Open',
    backToSections: 'Inboxes',
    subtitleVip: 'VIP Store Support · Instant translation',
    subtitleFree: 'FREE Store Support · Instant translation',
    emptyVip: 'Start a conversation with VIP Store support.',
    emptyFree: 'Start a conversation with FREE Store support.',
    placeholder: 'Write your message...',
    send: 'Send',
    sending: 'Sending...',
    youLabel: 'You',
    adminLabel: 'Support',
    select: 'Select',
    cancelSelect: 'Done',
    selectAll: 'Select All',
    deselectAll: 'Deselect All',
    deleteSelected: 'Delete Selected',
    deleteConversation: 'Delete Conversation',
    confirmMessagesText: 'Are you sure you want to delete the selected messages?',
    confirmConversationText: 'Are you sure you want to delete this conversation from your inbox?',
    confirmDeleteBtn: 'DELETE',
    confirmCancelBtn: 'CANCEL',
    unreadLabel: 'unread',
    noMessagesYet: 'No messages yet',
  },
  ar: {
    floatingBtn: 'الرسائل',
    inboxTitle: 'الرسائل',
    inboxSubtitle: 'اختر صندوق رسائل المتجر أدناه',
    vipSectionTitle: 'رسائل متجر VIP',
    vipSectionDesc: 'الدعم والرسائل الخاصة بحساب متجر VIP',
    freeSectionTitle: 'رسائل المتجر المجاني',
    freeSectionDesc: 'الدعم والرسائل الخاصة بحساب المتجر المجاني',
    signInVipHint: 'سجّل الدخول إلى متجر VIP لعرض رسائل VIP وإرسالها.',
    signInFreeHint: 'سجّل الدخول إلى مكافآت المتجر المجاني لعرض الرسائل وإرسالها.',
    openSection: 'فتح',
    backToSections: 'الأقسام',
    subtitleVip: 'دعم متجر VIP · ترجمة فورية',
    subtitleFree: 'دعم المتجر المجاني · ترجمة فورية',
    emptyVip: 'ابدأ محادثة مع دعم متجر VIP.',
    emptyFree: 'ابدأ محادثة مع دعم المتجر المجاني.',
    placeholder: 'اكتب رسالتك هنا...',
    send: 'إرسال',
    sending: 'جارٍ الإرسال...',
    youLabel: 'أنت',
    adminLabel: 'الدعم',
    select: 'تحديد',
    cancelSelect: 'تم',
    selectAll: 'تحديد الكل',
    deselectAll: 'إلغاء التحديد',
    deleteSelected: 'حذف المحدد',
    deleteConversation: 'حذف المحادثة',
    confirmMessagesText: 'هل أنت متأكد من حذف الرسائل المحددة؟',
    confirmConversationText: 'هل أنت متأكد من حذف هذه المحادثة من صندوق الوارد الخاص بك؟',
    confirmDeleteBtn: 'حذف',
    confirmCancelBtn: 'إلغاء',
    unreadLabel: 'غير مقروءة',
    noMessagesYet: 'لا توجد رسائل بعد',
  },
  ru: {
    floatingBtn: 'Сообщения',
    inboxTitle: 'Сообщения',
    inboxSubtitle: 'Выберите раздел сообщений ниже',
    vipSectionTitle: 'СООБЩЕНИЯ VIP STORE',
    vipSectionDesc: 'Поддержка и сообщения аккаунта VIP Store',
    freeSectionTitle: 'СООБЩЕНИЯ FREE STORE',
    freeSectionDesc: 'Поддержка и сообщения аккаунта FREE Store',
    signInVipHint: 'Войдите в VIP STORE для просмотра и отправки сообщений VIP.',
    signInFreeHint: 'Войдите в FREE STORE Rewards для просмотра и отправки сообщений FREE STORE.',
    openSection: 'Открыть',
    backToSections: 'Разделы',
    subtitleVip: 'Поддержка VIP Store · Автоперевод',
    subtitleFree: 'Поддержка FREE Store · Автоперевод',
    emptyVip: 'Начните переписку со службой поддержки VIP Store.',
    emptyFree: 'Начните переписку со службой поддержки FREE Store.',
    placeholder: 'Напишите сообщение...',
    send: 'Отправить',
    sending: 'Отправка...',
    youLabel: 'Вы',
    adminLabel: 'Поддержка',
    select: 'Выбрать',
    cancelSelect: 'Готово',
    selectAll: 'Выбрать все',
    deselectAll: 'Снять выбор',
    deleteSelected: 'Удалить выбранные',
    deleteConversation: 'Удалить чат',
    confirmMessagesText: 'Вы уверены, что хотите удалить выбранные сообщения?',
    confirmConversationText: 'Вы уверены, что хотите удалить этот чат из вашего списка?',
    confirmDeleteBtn: 'УДАЛИТЬ',
    confirmCancelBtn: 'ОТМЕНА',
    unreadLabel: 'непрочит.',
    noMessagesYet: 'Сообщений пока нет',
  },
};

export function SupportChatWidget({ user, freeStoreUser = null, lang }: SupportChatWidgetProps) {
  const c = COPY[lang];
  const isRtl = lang === 'ar';

  const [open, setOpen] = useState(false);
  const [activeStore, setActiveStore] = useState<SupportStoreType | null>(null);

  const [vipMessages, setVipMessages] = useState<SupportMessageItem[]>([]);
  const [vipUnread, setVipUnread] = useState(0);
  const [freeMessages, setFreeMessages] = useState<SupportMessageItem[]>([]);
  const [freeUnread, setFreeUnread] = useState(0);

  const [loadingThread, setLoadingThread] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [confirmAction, setConfirmAction] = useState<'messages' | 'conversation' | null>(null);
  const [deleting, setDeleting] = useState(false);

  const scrollRef = useRef<HTMLDivElement | null>(null);

  const markStoreRead = useCallback(async (store: SupportStoreType) => {
    try {
      const endpoint =
        store === 'free' ? '/api/support/free/messages/read' : '/api/support/messages/read';
      await apiRequest(endpoint, { method: 'POST' });
      if (store === 'free') {
        setFreeUnread(0);
      } else {
        setVipUnread(0);
      }
    } catch {
      // ignore non-fatal read sync errors
    }
  }, []);

  const fetchVipThread = useCallback(
    async (markAsReadIfOpen: boolean) => {
      if (!user) {
        setVipMessages([]);
        setVipUnread(0);
        return;
      }
      try {
        const res = await apiRequest<ThreadPayload>(
          `/api/support/messages?lang=${encodeURIComponent(lang)}`
        );
        const list = res.messages || [];
        setVipMessages(list);
        const unread = res.unreadCount || 0;
        if (markAsReadIfOpen && open && activeStore === 'vip' && unread > 0) {
          await markStoreRead('vip');
        } else {
          setVipUnread(unread);
        }
      } catch {
        // ignore background polling error
      }
    },
    [user, lang, open, activeStore, markStoreRead]
  );

  const fetchFreeThread = useCallback(
    async (markAsReadIfOpen: boolean) => {
      if (!freeStoreUser) {
        setFreeMessages([]);
        setFreeUnread(0);
        return;
      }
      try {
        const res = await apiRequest<ThreadPayload>(
          `/api/support/free/messages?lang=${encodeURIComponent(lang)}`
        );
        const list = res.messages || [];
        setFreeMessages(list);
        const unread = res.unreadCount || 0;
        if (markAsReadIfOpen && open && activeStore === 'free' && unread > 0) {
          await markStoreRead('free');
        } else {
          setFreeUnread(unread);
        }
      } catch {
        // ignore background polling error
      }
    },
    [freeStoreUser, lang, open, activeStore, markStoreRead]
  );

  // Sync threads & independent unread counts
  useEffect(() => {
    void fetchVipThread(false);
    void fetchFreeThread(false);
    const interval = window.setInterval(() => {
      void fetchVipThread(open && activeStore === 'vip');
      void fetchFreeThread(open && activeStore === 'free');
    }, open ? 5000 : 12000);
    return () => window.clearInterval(interval);
  }, [fetchVipThread, fetchFreeThread, open, activeStore]);

  // Reset selection state when switching store sections or closing
  useEffect(() => {
    setSelectionMode(false);
    setSelectedIds([]);
    setConfirmAction(null);
    setErrorMsg(null);
  }, [activeStore, open]);

  // Scroll to bottom when active store messages change
  const currentMessages = activeStore === 'free' ? freeMessages : activeStore === 'vip' ? vipMessages : [];
  useEffect(() => {
    if (open && activeStore && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [open, activeStore, currentMessages.length]);

  async function handleOpenWidget() {
    setOpen(true);
    setErrorMsg(null);
    setLoadingThread(true);
    try {
      await Promise.all([fetchVipThread(false), fetchFreeThread(false)]);
    } finally {
      setLoadingThread(false);
    }
  }

  async function handleEnterStoreSection(store: SupportStoreType) {
    setActiveStore(store);
    setErrorMsg(null);
    setLoadingThread(true);
    try {
      if (store === 'vip') {
        await fetchVipThread(false);
        if (user) {
          await markStoreRead('vip');
        }
      } else {
        await fetchFreeThread(false);
        if (freeStoreUser) {
          await markStoreRead('free');
        }
      }
    } finally {
      setLoadingThread(false);
    }
  }

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (!activeStore) return;
    const isSignedIn = activeStore === 'free' ? Boolean(freeStoreUser) : Boolean(user);
    if (!isSignedIn) return;

    const clean = draft.trim();
    if (!clean || sending) return;

    setSending(true);
    setErrorMsg(null);
    try {
      const endpoint =
        activeStore === 'free' ? '/api/support/free/messages' : '/api/support/messages';
      const res = await apiRequest<{ ok: boolean; message: SupportMessageItem }>(endpoint, {
        method: 'POST',
        body: { supportMessageText: clean, lang },
      });
      if (res.message) {
        if (activeStore === 'free') {
          setFreeMessages((prev) => [...prev, res.message]);
        } else {
          setVipMessages((prev) => [...prev, res.message]);
        }
      }
      setDraft('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to send message.');
    } finally {
      setSending(false);
    }
  }

  function toggleSelectMessage(id: number) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  function toggleSelectAll() {
    if (selectedIds.length === currentMessages.length && currentMessages.length > 0) {
      setSelectedIds([]);
    } else {
      setSelectedIds(currentMessages.map((m) => m.id));
    }
  }

  async function handleConfirmDelete() {
    if (!activeStore || !confirmAction || deleting) return;
    setDeleting(true);
    setErrorMsg(null);
    try {
      if (confirmAction === 'messages') {
        const endpoint =
          activeStore === 'free'
            ? '/api/support/free/messages/delete'
            : '/api/support/messages/delete';
        const res = await apiRequest<{
          ok: boolean;
          messages: SupportMessageItem[];
          unreadCount: number;
        }>(endpoint, {
          method: 'POST',
          body: { messageIds: selectedIds },
        });
        if (activeStore === 'free') {
          setFreeMessages(res.messages || []);
          setFreeUnread(res.unreadCount || 0);
        } else {
          setVipMessages(res.messages || []);
          setVipUnread(res.unreadCount || 0);
        }
        setSelectedIds([]);
        setSelectionMode(false);
      } else {
        const endpoint =
          activeStore === 'free' ? '/api/support/free/conversation' : '/api/support/conversation';
        await apiRequest(endpoint, { method: 'DELETE' });
        if (activeStore === 'free') {
          setFreeMessages([]);
          setFreeUnread(0);
        } else {
          setVipMessages([]);
          setVipUnread(0);
        }
        setSelectedIds([]);
        setSelectionMode(false);
      }
      setConfirmAction(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to delete messages.');
    } finally {
      setDeleting(false);
    }
  }

  const combinedUnread = (user ? vipUnread : 0) + (freeStoreUser ? freeUnread : 0);
  const canSendInActiveStore =
    activeStore === 'vip' ? Boolean(user) : activeStore === 'free' ? Boolean(freeStoreUser) : false;

  const vipLastMessage =
    vipMessages.length > 0
      ? vipMessages[vipMessages.length - 1].sender_role === 'admin'
        ? vipMessages[vipMessages.length - 1].translated_text ||
          vipMessages[vipMessages.length - 1].original_text
        : vipMessages[vipMessages.length - 1].original_text
      : '';

  const freeLastMessage =
    freeMessages.length > 0
      ? freeMessages[freeMessages.length - 1].sender_role === 'admin'
        ? freeMessages[freeMessages.length - 1].translated_text ||
          freeMessages[freeMessages.length - 1].original_text
        : freeMessages[freeMessages.length - 1].original_text
      : '';

  return (
    <div
      dir={isRtl ? 'rtl' : 'ltr'}
      className="fixed bottom-[max(0.85rem,env(safe-area-inset-bottom))] end-[max(0.85rem,env(safe-area-inset-right))] z-40"
    >
      {!open ? (
        <button
          type="button"
          onClick={handleOpenWidget}
          aria-label={c.floatingBtn}
          className="relative inline-flex items-center gap-2 min-h-[46px] px-4 py-2.5 rounded-full bg-[#000000] hover:bg-[#141414] border border-[#D4AF37] text-white font-semibold text-xs sm:text-sm shadow-[0_8px_24px_rgba(0,0,0,0.45)] transition-transform hover:scale-[1.03] active:scale-[0.98] cursor-pointer"
        >
          <MessageSquare className="w-4 h-4 text-[#D4AF37] shrink-0" />
          <span className="whitespace-nowrap">{c.floatingBtn}</span>
          {combinedUnread > 0 && (
            <span className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-[#DC2626] text-white text-[11px] font-bold font-mono-tabular">
              {combinedUnread > 99 ? '99+' : combinedUnread}
            </span>
          )}
        </button>
      ) : (
        <div
          role="dialog"
          aria-label={c.inboxTitle}
          className="w-[calc(100vw-1.5rem)] max-w-[390px] sm:w-96 h-[78dvh] max-h-[540px] bg-white border border-[#D4AF37] rounded-2xl shadow-2xl flex flex-col overflow-hidden"
        >
          {/* Header */}
          <div className="bg-[#000000] border-b border-[#D4AF37]/60 px-3.5 py-3 flex items-center justify-between gap-2 text-white shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              {activeStore ? (
                <button
                  type="button"
                  onClick={() => setActiveStore(null)}
                  className="p-1.5 rounded-lg bg-[#1A1A1A] hover:bg-[#2A2A2A] text-[#D4AF37] transition-colors shrink-0 cursor-pointer"
                  aria-label={c.backToSections}
                >
                  <ArrowLeft className={`w-4 h-4 ${isRtl ? 'rotate-180' : ''}`} />
                </button>
              ) : (
                <div className="w-8 h-8 rounded-full bg-[#171717] border border-[#D4AF37] flex items-center justify-center shrink-0">
                  <MessageSquare className="w-4 h-4 text-[#D4AF37]" />
                </div>
              )}
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <p className="text-sm font-bold text-white truncate">
                    {activeStore === 'vip'
                      ? c.vipSectionTitle
                      : activeStore === 'free'
                      ? c.freeSectionTitle
                      : c.inboxTitle}
                  </p>
                  {!activeStore && combinedUnread > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-[#DC2626] text-white text-[10px] font-bold font-mono-tabular">
                      {combinedUnread}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-[#E5C97B] truncate">
                  {activeStore === 'vip'
                    ? c.subtitleVip
                    : activeStore === 'free'
                    ? c.subtitleFree
                    : c.inboxSubtitle}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setOpen(false)}
              className="p-1.5 rounded-lg text-white/80 hover:text-white hover:bg-white/10 transition-colors shrink-0 cursor-pointer"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Hub View: Separated VIP STORE & FREE STORE Sections */}
          {!activeStore ? (
            <div className="flex-1 overflow-y-auto p-3.5 space-y-3 bg-[#FCFBF7]">
              {loadingThread && (
                <div className="flex items-center justify-center py-2 text-xs text-[#8C6D1F]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin me-1.5" />
                  <span>...</span>
                </div>
              )}

              {/* SECTION A: VIP STORE MESSAGES */}
              <button
                type="button"
                onClick={() => void handleEnterStoreSection('vip')}
                className="w-full text-start p-3.5 rounded-xl bg-white border border-[#D4AF37] hover:bg-[#FAF7EE] transition-colors shadow-sm cursor-pointer"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-9 h-9 rounded-lg bg-[#000000] border border-[#D4AF37] flex items-center justify-center shrink-0">
                      <Crown className="w-4 h-4 text-[#D4AF37]" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-bold tracking-wide text-[#5F4509]">
                        {c.vipSectionTitle}
                      </p>
                      <p className="text-[11px] text-[#8C6D1F] mt-0.5 line-clamp-1">
                        {c.vipSectionDesc}
                      </p>
                    </div>
                  </div>
                  {user && vipUnread > 0 && (
                    <span className="inline-flex items-center justify-center min-w-[22px] h-5 px-1.5 rounded-full bg-[#DC2626] text-white text-[11px] font-bold font-mono-tabular shrink-0">
                      {vipUnread > 99 ? '99+' : vipUnread}
                    </span>
                  )}
                </div>

                <div className="mt-2.5 pt-2.5 border-t border-[#EFE7D4] flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-[#7A5B11] truncate min-w-0">
                    {!user
                      ? c.signInVipHint
                      : vipLastMessage
                      ? vipLastMessage
                      : c.noMessagesYet}
                  </span>
                  <span className="font-bold text-[#1D4ED8] shrink-0">{c.openSection}</span>
                </div>
              </button>

              {/* SECTION B: FREE STORE MESSAGES */}
              <button
                type="button"
                onClick={() => void handleEnterStoreSection('free')}
                className="w-full text-start p-3.5 rounded-xl bg-white border border-[#E2D6B8] hover:border-[#D4AF37] hover:bg-[#FAF7EE] transition-colors shadow-sm cursor-pointer"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-9 h-9 rounded-lg bg-[#1E3A8A] border border-[#93C5FD] flex items-center justify-center shrink-0">
                      <Sparkles className="w-4 h-4 text-[#FDE047]" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-bold tracking-wide text-[#1E3A8A]">
                        {c.freeSectionTitle}
                      </p>
                      <p className="text-[11px] text-[#64748B] mt-0.5 line-clamp-1">
                        {c.freeSectionDesc}
                      </p>
                    </div>
                  </div>
                  {freeStoreUser && freeUnread > 0 && (
                    <span className="inline-flex items-center justify-center min-w-[22px] h-5 px-1.5 rounded-full bg-[#DC2626] text-white text-[11px] font-bold font-mono-tabular shrink-0">
                      {freeUnread > 99 ? '99+' : freeUnread}
                    </span>
                  )}
                </div>

                <div className="mt-2.5 pt-2.5 border-t border-[#EFE7D4] flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-[#475569] truncate min-w-0">
                    {!freeStoreUser
                      ? c.signInFreeHint
                      : freeLastMessage
                      ? freeLastMessage
                      : c.noMessagesYet}
                  </span>
                  <span className="font-bold text-[#1D4ED8] shrink-0">{c.openSection}</span>
                </div>
              </button>
            </div>
          ) : (
            <>
              {/* Action Toolbar inside Store Thread */}
              {canSendInActiveStore && currentMessages.length > 0 && (
                <div className="px-3 py-2 bg-[#FAF7EE] border-b border-[#EFE7D4] flex flex-wrap items-center justify-between gap-2 shrink-0">
                  {selectionMode ? (
                    <>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={toggleSelectAll}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-[#E2D6B8] bg-white text-[11px] font-semibold text-[#5F4509] hover:bg-[#F5EFE0] cursor-pointer"
                        >
                          {selectedIds.length === currentMessages.length ? (
                            <CheckSquare className="w-3.5 h-3.5 text-[#1D4ED8]" />
                          ) : (
                            <Square className="w-3.5 h-3.5 text-[#8C6D1F]" />
                          )}
                          <span>
                            {selectedIds.length === currentMessages.length
                              ? c.deselectAll
                              : c.selectAll}
                          </span>
                        </button>

                        {selectedIds.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setConfirmAction('messages')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>
                              {c.deleteSelected} ({selectedIds.length})
                            </span>
                          </button>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setSelectionMode(false);
                          setSelectedIds([]);
                        }}
                        className="text-[11px] font-semibold text-[#8C6D1F] hover:text-[#5F4509] cursor-pointer"
                      >
                        {c.cancelSelect}
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => setSelectionMode(true)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#E2D6B8] bg-white hover:bg-[#F5EFE0] text-[11px] font-semibold text-[#5F4509] cursor-pointer"
                      >
                        <CheckSquare className="w-3.5 h-3.5 text-[#8C6D1F]" />
                        <span>{c.select}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmAction('conversation')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-red-200 bg-red-50 hover:bg-red-100 text-[11px] font-semibold text-red-700 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>{c.deleteConversation}</span>
                      </button>
                    </>
                  )}
                </div>
              )}

              {/* Messages Body */}
              <div
                ref={scrollRef}
                className="flex-1 overflow-y-auto p-3.5 space-y-3 bg-[#FCFBF7]"
              >
                {!canSendInActiveStore ? (
                  <div className="p-4 rounded-xl bg-white border border-[#E8DFC8] text-center space-y-2 my-6">
                    <p className="text-xs font-semibold text-[#5F4509]">
                      {activeStore === 'vip' ? c.signInVipHint : c.signInFreeHint}
                    </p>
                  </div>
                ) : loadingThread && currentMessages.length === 0 ? (
                  <div className="flex items-center justify-center h-full text-xs text-[#8C6D1F]">
                    <Loader2 className="w-4 h-4 animate-spin me-2" />
                    <span>...</span>
                  </div>
                ) : currentMessages.length === 0 ? (
                  <div className="text-center py-8 px-3">
                    <p className="text-xs text-[#8C6D1F]">
                      {activeStore === 'free' ? c.emptyFree : c.emptyVip}
                    </p>
                  </div>
                ) : (
                  currentMessages.map((msg) => {
                    const isUser = msg.sender_role === 'user';
                    const displayText = isUser
                      ? msg.original_text
                      : msg.translated_text || msg.original_text;
                    const isSelected = selectedIds.includes(msg.id);

                    return (
                      <div
                        key={msg.id}
                        className={`flex items-start gap-2 ${
                          isUser ? 'justify-end' : 'justify-start'
                        }`}
                      >
                        {selectionMode && (
                          <button
                            type="button"
                            onClick={() => toggleSelectMessage(msg.id)}
                            aria-label="Select message"
                            className={`mt-2 w-5 h-5 rounded border flex items-center justify-center shrink-0 cursor-pointer ${
                              isSelected
                                ? 'bg-[#1D4ED8] border-[#1D4ED8] text-white'
                                : 'bg-white border-[#C4B48B] text-transparent'
                            }`}
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <div
                          onClick={selectionMode ? () => toggleSelectMessage(msg.id) : undefined}
                          className={`max-w-[82%] rounded-xl px-3 py-2 text-xs shadow-sm border ${
                            selectionMode ? 'cursor-pointer' : ''
                          } ${
                            isSelected
                              ? 'ring-2 ring-[#1D4ED8]'
                              : ''
                          } ${
                            isUser
                              ? 'bg-[#1D4ED8] text-white border-[#1E40AF]'
                              : 'bg-white text-[#4A3506] border-[#E8DFC8]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 mb-0.5 text-[10px] opacity-80">
                            <span className="font-semibold">
                              {isUser ? c.youLabel : c.adminLabel}
                            </span>
                            <span className="font-mono-tabular">
                              {new Date(msg.created_at).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          </div>
                          <p className="whitespace-pre-wrap break-words leading-relaxed">
                            {displayText}
                          </p>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {errorMsg && (
                <div className="px-3.5 py-2 bg-red-50 border-t border-red-200 text-[11px] text-red-700 shrink-0">
                  {errorMsg}
                </div>
              )}

              {/* Confirmation Prompt Overlay */}
              {confirmAction && (
                <div className="px-3.5 py-3 bg-[#FFFBEB] border-t border-[#FDE68A] space-y-2.5 shrink-0">
                  <p className="text-xs font-semibold text-[#78350F]">
                    {confirmAction === 'messages'
                      ? c.confirmMessagesText
                      : c.confirmConversationText}
                  </p>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={() => setConfirmAction(null)}
                      className="px-3 py-1.5 rounded-lg border border-[#E2D6B8] bg-white text-xs font-semibold text-[#5F4509] cursor-pointer"
                    >
                      {c.confirmCancelBtn}
                    </button>
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={handleConfirmDelete}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                    >
                      {deleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>{c.confirmDeleteBtn}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Composer */}
              {canSendInActiveStore && (
                <form
                  onSubmit={handleSend}
                  className="p-2.5 border-t border-[#EFE7D4] bg-white flex items-end gap-2 shrink-0"
                >
                  <textarea
                    rows={1}
                    maxLength={2000}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        void handleSend(e);
                      }
                    }}
                    placeholder={c.placeholder}
                    className="flex-1 min-w-0 resize-none px-3 py-2 border border-[#E8DFC8] rounded-xl text-xs focus:border-[#1D4ED8] focus:outline-none max-h-24"
                  />
                  <button
                    type="submit"
                    disabled={sending || !draft.trim()}
                    className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold disabled:opacity-50 shrink-0 cursor-pointer"
                  >
                    {sending ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                    <span>{sending ? c.sending : c.send}</span>
                  </button>
                </form>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
