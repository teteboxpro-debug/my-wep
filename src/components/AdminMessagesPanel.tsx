import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckSquare,
  Crown,
  KeyRound,
  Languages,
  Loader2,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import { apiRequest } from '../api';
import type {
  Language,
  SupportConversationSummary,
  SupportMessageItem,
  SupportStoreType,
} from '../types';

interface AdminMessagesPanelProps {
  lang: Language;
  onUnreadCountChange: (count: number) => void;
  onCountsChange?: (counts: {
    totalUnread: number;
    vipUnread: number;
    freeUnread: number;
    vipRequestUnread: number;
  }) => void;
  onNotify: (type: 'ok' | 'err', text: string) => void;
}

type ConfirmTarget =
  | { kind: 'single'; messageId: number }
  | { kind: 'bulk'; messageIds: number[] }
  | { kind: 'conversation'; convId: number };

export function AdminMessagesPanel({
  lang,
  onUnreadCountChange,
  onCountsChange,
  onNotify,
}: AdminMessagesPanelProps) {
  const isAr = lang === 'ar';
  const isRu = lang === 'ru';
  const tr = useCallback(
    (en: string, ar: string, ru?: string) => (isAr ? ar : isRu && ru ? ru : en),
    [isAr, isRu]
  );

  const [storeTab, setStoreTab] = useState<SupportStoreType>('vip_request');
  const [vipUnread, setVipUnread] = useState(0);
  const [freeUnread, setFreeUnread] = useState(0);
  const [vipRequestUnread, setVipRequestUnread] = useState(0);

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

  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedMsgIds, setSelectedMsgIds] = useState<number[]>([]);
  const [confirmTarget, setConfirmTarget] = useState<ConfirmTarget | null>(null);
  const [deleting, setDeleting] = useState(false);

  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const replyLockRef = useRef(false);

  const syncCounts = useCallback(
    (totalUnread?: number, nextVip?: number, nextFree?: number, nextVipReq?: number) => {
      if (typeof nextVip === 'number') setVipUnread(nextVip);
      if (typeof nextFree === 'number') setFreeUnread(nextFree);
      if (typeof nextVipReq === 'number') setVipRequestUnread(nextVipReq);
      if (typeof totalUnread === 'number') onUnreadCountChange(totalUnread);
      if (
        onCountsChange &&
        typeof totalUnread === 'number' &&
        typeof nextVip === 'number' &&
        typeof nextFree === 'number' &&
        typeof nextVipReq === 'number'
      ) {
        onCountsChange({
          totalUnread,
          vipUnread: nextVip,
          freeUnread: nextFree,
          vipRequestUnread: nextVipReq,
        });
      }
    },
    [onUnreadCountChange, onCountsChange]
  );

  const loadConversations = useCallback(
    async (silent = false) => {
      if (!silent) setLoadingList(true);
      try {
        const params = new URLSearchParams();
        params.set('storeType', storeTab);
        if (search.trim()) params.set('q', search.trim());
        const res = await apiRequest<{
          conversations: SupportConversationSummary[];
          totalUnread: number;
          vipUnread?: number;
          freeUnread?: number;
          vipRequestUnread?: number;
        }>(`/api/admin/support/conversations?${params.toString()}`);
        setConversations(res.conversations || []);
        syncCounts(res.totalUnread || 0, res.vipUnread, res.freeUnread, res.vipRequestUnread);
      } catch (err) {
        if (!silent) {
          onNotify(
            'err',
            err instanceof Error
              ? err.message
              : tr('Failed to load messages.', 'فشل تحميل الرسائل.', 'Не удалось загрузить сообщения.')
          );
        }
      } finally {
        if (!silent) setLoadingList(false);
      }
    },
    [storeTab, search, syncCounts, onNotify, tr]
  );

  const loadConversationDetail = useCallback(
    async (convId: number, markRead = true, silent = false) => {
      if (!silent) setLoadingThread(true);
      try {
        const res = await apiRequest<{
          conversation: SupportConversationSummary;
          messages: SupportMessageItem[];
          totalUnread: number;
          vipUnread?: number;
          freeUnread?: number;
          vipRequestUnread?: number;
        }>(`/api/admin/support/conversations/${convId}?markRead=${markRead ? '1' : '0'}`);
        setSelectedConv(res.conversation);
        setMessages(res.messages || []);
        syncCounts(res.totalUnread || 0, res.vipUnread, res.freeUnread, res.vipRequestUnread);
        setConversations((prev) =>
          prev.map((c) => (c.id === convId ? { ...c, unread_for_admin: 0 } : c))
        );
      } catch (err) {
        if (!silent) {
          onNotify(
            'err',
            err instanceof Error
              ? err.message
              : tr('Failed to open conversation.', 'تعذر فتح المحادثة.', 'Не удалось открыть чат.')
          );
        }
      } finally {
        if (!silent) setLoadingThread(false);
      }
    },
    [syncCounts, onNotify, tr]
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
      setSelectionMode(false);
      setSelectedMsgIds([]);
      setConfirmTarget(null);
      void loadConversationDetail(selectedId, true, false);
    } else {
      setSelectedConv(null);
      setMessages([]);
      setSelectionMode(false);
      setSelectedMsgIds([]);
      setConfirmTarget(null);
    }
  }, [selectedId, loadConversationDetail]);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  function handleSwitchStoreTab(nextTab: SupportStoreType) {
    if (nextTab === storeTab) return;
    setStoreTab(nextTab);
    setSelectedId(null);
    setSelectedConv(null);
    setMessages([]);
    setSelectionMode(false);
    setSelectedMsgIds([]);
    setConfirmTarget(null);
  }

  async function handleMarkRead(convId: number) {
    try {
      const res = await apiRequest<{
        ok: boolean;
        totalUnread: number;
        vipUnread?: number;
        freeUnread?: number;
        vipRequestUnread?: number;
      }>(`/api/admin/support/conversations/${convId}/read`, { method: 'POST' });
      syncCounts(res.totalUnread || 0, res.vipUnread, res.freeUnread, res.vipRequestUnread);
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
        vipUnread?: number;
        freeUnread?: number;
        vipRequestUnread?: number;
      }>(`/api/admin/support/conversations/${selectedId}/reply`, {
        method: 'POST',
        body: { supportMessageText: text },
      });
      setMessages((prev) => [...prev, res.message]);
      setSelectedConv(res.conversation);
      syncCounts(res.totalUnread || 0, res.vipUnread, res.freeUnread, res.vipRequestUnread);
      setReplyDraft('');
      void loadConversations(true);
    } catch (err) {
      onNotify(
        'err',
        err instanceof Error
          ? err.message
          : tr('Failed to send reply.', 'فشل إرسال الرد.', 'Не удалось отправить ответ.')
      );
    } finally {
      setSending(false);
      replyLockRef.current = false;
    }
  }

  function toggleMsgSelected(id: number) {
    setSelectedMsgIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  function toggleSelectAllMsgs() {
    if (selectedMsgIds.length === messages.length && messages.length > 0) {
      setSelectedMsgIds([]);
    } else {
      setSelectedMsgIds(messages.map((m) => m.id));
    }
  }

  async function handleExecuteConfirmedDelete() {
    if (!confirmTarget || deleting) return;
    setDeleting(true);
    try {
      if (confirmTarget.kind === 'single') {
        const res = await apiRequest<{
          ok: boolean;
          totalUnread: number;
          vipUnread?: number;
          freeUnread?: number;
          vipRequestUnread?: number;
        }>(`/api/admin/support/messages/${confirmTarget.messageId}`, { method: 'DELETE' });
        syncCounts(res.totalUnread || 0, res.vipUnread, res.freeUnread, res.vipRequestUnread);
        setMessages((prev) => prev.filter((m) => m.id !== confirmTarget.messageId));
        setSelectedMsgIds((prev) => prev.filter((id) => id !== confirmTarget.messageId));
        await loadConversations(true);
        onNotify('ok', tr('Message deleted.', 'تم حذف الرسالة.', 'Сообщение удалено.'));
      } else if (confirmTarget.kind === 'bulk') {
        const res = await apiRequest<{
          ok: boolean;
          deletedCount: number;
          totalUnread: number;
          vipUnread?: number;
          freeUnread?: number;
          vipRequestUnread?: number;
        }>('/api/admin/support/messages/delete', {
          method: 'POST',
          body: { messageIds: confirmTarget.messageIds },
        });
        syncCounts(res.totalUnread || 0, res.vipUnread, res.freeUnread, res.vipRequestUnread);
        const delSet = new Set(confirmTarget.messageIds);
        setMessages((prev) => prev.filter((m) => !delSet.has(m.id)));
        setSelectedMsgIds([]);
        setSelectionMode(false);
        await loadConversations(true);
        onNotify(
          'ok',
          tr('Selected messages deleted.', 'تم حذف الرسائل المحددة.', 'Выбранные сообщения удалены.')
        );
      } else {
        const res = await apiRequest<{
          ok: boolean;
          totalUnread: number;
          vipUnread?: number;
          freeUnread?: number;
          vipRequestUnread?: number;
        }>(`/api/admin/support/conversations/${confirmTarget.convId}`, {
          method: 'DELETE',
        });
        syncCounts(res.totalUnread || 0, res.vipUnread, res.freeUnread, res.vipRequestUnread);
        setSelectedId(null);
        setSelectedConv(null);
        setMessages([]);
        setSelectionMode(false);
        setSelectedMsgIds([]);
        await loadConversations(true);
        onNotify('ok', tr('Conversation deleted.', 'تم حذف المحادثة.', 'Чат удален.'));
      }
      setConfirmTarget(null);
    } catch (err) {
      onNotify(
        'err',
        err instanceof Error
          ? err.message
          : tr('Delete operation failed.', 'فشلت عملية الحذف.', 'Ошибка удаления.')
      );
    } finally {
      setDeleting(false);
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
            {tr('CUSTOMER SUPPORT MESSAGES 💬', 'رسائل الدعم الفني 💬', 'СООБЩЕНИЯ ПОДДЕРЖКИ 💬')}
          </h1>
          <p className="text-xs text-[#9A7B2C] mt-0.5">
            {tr(
              'VIP CODE REQUESTS, VIP STORE, and FREE STORE conversations are strictly separated and independent from system notifications.',
              'طلبات أكواد VIP ومحادثات متجر VIP والمتجر المجاني مفصولة تماماً ومستقلة عن إشعارات النظام.',
              'Запросы VIP-кодов, чаты VIP STORE и FREE STORE полностью разделены и независимы от системных уведомлений.'
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadConversations(false)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#E8DFC8] text-[#7A5B11] hover:bg-[#FAF7F0] text-xs font-semibold cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingList ? 'animate-spin' : ''}`} />
          <span>{tr('Refresh', 'تحديث', 'Обновить')}</span>
        </button>
      </div>

      {/* Store Inbox Separation Tabs (3 Independent Sections) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <button
          type="button"
          onClick={() => handleSwitchStoreTab('vip_request')}
          className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-start transition-colors cursor-pointer ${
            storeTab === 'vip_request'
              ? 'bg-[#78350F] border-[#D4AF37] text-[#FEF3C7] shadow-sm'
              : 'bg-white border-[#E8DFC8] text-[#78350F] hover:bg-[#FFFBEB]'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <KeyRound
              className={`w-4 h-4 shrink-0 ${
                storeTab === 'vip_request' ? 'text-[#FDE047]' : 'text-[#B45309]'
              }`}
            />
            <span className="text-xs sm:text-sm font-bold tracking-wide truncate">
              {tr('VIP CODE REQUESTS', 'طلبات كود VIP', 'ЗАПРОСЫ VIP-КОДОВ')}
            </span>
          </div>
          {vipRequestUnread > 0 && (
            <span className="inline-flex items-center justify-center min-w-[24px] h-6 px-2 rounded-full bg-[#DC2626] text-white text-xs font-bold font-mono-tabular shrink-0">
              {vipRequestUnread}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => handleSwitchStoreTab('vip')}
          className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-start transition-colors cursor-pointer ${
            storeTab === 'vip'
              ? 'bg-[#000000] border-[#D4AF37] text-white shadow-sm'
              : 'bg-white border-[#E8DFC8] text-[#5F4509] hover:bg-[#FAF7F0]'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Crown
              className={`w-4 h-4 shrink-0 ${
                storeTab === 'vip' ? 'text-[#D4AF37]' : 'text-[#8C6D1F]'
              }`}
            />
            <span className="text-xs sm:text-sm font-bold tracking-wide truncate">
              {tr('VIP STORE MESSAGES', 'رسائل متجر VIP', 'СООБЩЕНИЯ VIP STORE')}
            </span>
          </div>
          {vipUnread > 0 && (
            <span className="inline-flex items-center justify-center min-w-[24px] h-6 px-2 rounded-full bg-[#DC2626] text-white text-xs font-bold font-mono-tabular shrink-0">
              {vipUnread}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => handleSwitchStoreTab('free')}
          className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-start transition-colors cursor-pointer ${
            storeTab === 'free'
              ? 'bg-[#1E3A8A] border-[#1D4ED8] text-white shadow-sm'
              : 'bg-white border-[#E8DFC8] text-[#1E3A8A] hover:bg-[#F5F8FF]'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Sparkles
              className={`w-4 h-4 shrink-0 ${
                storeTab === 'free' ? 'text-[#FDE047]' : 'text-[#1D4ED8]'
              }`}
            />
            <span className="text-xs sm:text-sm font-bold tracking-wide truncate">
              {tr('FREE STORE MESSAGES', 'رسائل المتجر المجاني', 'СООБЩЕНИЯ FREE STORE')}
            </span>
          </div>
          {freeUnread > 0 && (
            <span className="inline-flex items-center justify-center min-w-[24px] h-6 px-2 rounded-full bg-[#DC2626] text-white text-xs font-bold font-mono-tabular shrink-0">
              {freeUnread}
            </span>
          )}
        </button>
      </div>

      {/* Delete Confirmation Dialog */}
      {confirmTarget && (
        <div className="p-4 rounded-xl bg-[#FFFBEB] border border-[#F59E0B] flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs sm:text-sm font-semibold text-[#78350F]">
            {confirmTarget.kind === 'conversation'
              ? tr(
                  'Are you sure you want to delete this conversation?',
                  'هل أنت متأكد من حذف هذه المحادثة؟',
                  'Вы уверены, что хотите удалить этот чат?'
                )
              : tr(
                  'Are you sure you want to delete the selected messages?',
                  'هل أنت متأكد من حذف الرسائل المحددة؟',
                  'Вы уверены, что хотите удалить выбранные сообщения?'
                )}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={deleting}
              onClick={() => setConfirmTarget(null)}
              className="px-3 py-1.5 rounded-lg border border-[#E2D6B8] bg-white text-xs font-semibold text-[#5F4509] cursor-pointer"
            >
              {tr('CANCEL', 'إلغاء', 'ОТМЕНА')}
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={() => void handleExecuteConfirmedDelete()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
            >
              {deleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{tr('DELETE', 'حذف', 'УДАЛИТЬ')}</span>
            </button>
          </div>
        </div>
      )}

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
                  'Search ID, username, or contact...',
                  'ابحث بالمعرف أو الاسم أو جهة الاتصال...',
                  'Поиск по ID, имени или контакту...'
                )}
                className="w-full ps-9 pe-3 py-2 text-xs bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setUnreadOnly(false)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                  !unreadOnly
                    ? 'bg-[#1D4ED8] text-white'
                    : 'border border-[#E8DFC8] text-[#7A5B11] bg-white'
                }`}
              >
                {tr('All Conversations', 'كل المحادثات', 'Все чаты')} ({conversations.length})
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
                {tr('Unread', 'غير مقروءة', 'Непрочит.')} (
                {conversations.filter((c) => c.unread_for_admin > 0).length})
              </button>
            </div>
          </div>

          <div className="divide-y divide-[#EFE7D4] max-h-[600px] overflow-y-auto">
            {filteredConversations.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#9A7B2C]">
                {storeTab === 'vip_request'
                  ? tr(
                      'No VIP access code requests yet.',
                      'لا توجد طلبات رموز دخول VIP حالياً.',
                      'Запросов VIP-кодов пока нет.'
                    )
                  : storeTab === 'free'
                  ? tr(
                      'No FREE STORE conversations yet.',
                      'لا توجد محادثات للمتجر المجاني حالياً.',
                      'Чатов FREE STORE пока нет.'
                    )
                  : tr(
                      'No VIP STORE conversations yet.',
                      'لا توجد محادثات لمتجر VIP حالياً.',
                      'Чатов VIP STORE пока нет.'
                    )}
              </div>
            ) : (
              filteredConversations.map((c) => {
                const active = selectedId === c.id;
                const hasUnread = c.unread_for_admin > 0;
                const isVipReq = c.store_type === 'vip_request';
                const requesterHandle =
                  c.requester_telegram_username || c.contact_value || c.username || 'Guest';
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
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                              isVipReq
                                ? 'bg-[#FDE68A] text-[#78350F]'
                                : c.store_type === 'free'
                                ? 'bg-[#DBEAFE] text-[#1E3A8A]'
                                : 'bg-[#FEF3C7] text-[#92400E]'
                            }`}
                          >
                            {isVipReq ? 'VIP REQUEST' : c.store_type === 'free' ? 'FREE' : 'VIP'}
                          </span>
                          {!isVipReq && (
                            <span className="font-mono-tabular text-xs font-bold text-[#7A5B11]">
                              #{c.user_code || '—'}
                            </span>
                          )}
                          <span className="text-xs font-bold text-[#5F4509] truncate">
                            {isVipReq ? requesterHandle : c.username || 'User'}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-black text-[#ECD06F] text-[10px] font-bold uppercase">
                            {c.preferred_lang}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[11px] font-mono-tabular text-[#8C6D1F] truncate">
                          {isVipReq
                            ? `TELEGRAM: ${requesterHandle}`
                            : `${(c.contact_type || '').toUpperCase()}: ${c.contact_value || '—'}`}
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
                {tr(
                  'Select a conversation to view and reply',
                  'اختر محادثة لعرضها والرد عليها',
                  'Выберите чат для просмотра и ответа'
                )}
              </p>
            </div>
          ) : (
            <>
              {/* Conversation Header */}
              <div className="p-4 border-b border-[#E8DFC8] bg-[#FCFBF7] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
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
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                            selectedConv.store_type === 'vip_request'
                              ? 'bg-[#78350F] text-[#FDE68A]'
                              : selectedConv.store_type === 'free'
                              ? 'bg-[#1E3A8A] text-white'
                              : 'bg-black text-[#D4AF37]'
                          }`}
                        >
                          {selectedConv.store_type === 'vip_request'
                            ? 'VIP CODE REQUEST'
                            : selectedConv.store_type === 'free'
                            ? 'FREE STORE'
                            : 'VIP STORE'}
                        </span>
                        {selectedConv.store_type !== 'vip_request' && (
                          <span className="font-mono-tabular text-sm font-bold text-[#7A5B11]">
                            ID {selectedConv.user_code}
                          </span>
                        )}
                        <span className="text-sm font-bold text-[#5F4509]">
                          {selectedConv.store_type === 'vip_request'
                            ? selectedConv.requester_telegram_username ||
                              selectedConv.contact_value ||
                              selectedConv.username ||
                              'Guest'
                            : selectedConv.username}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-black text-[#ECD06F] text-[10px] font-bold uppercase">
                          {langLabel(selectedConv.preferred_lang)}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs font-mono-tabular text-[#8C6D1F] break-all">
                        {selectedConv.store_type === 'vip_request'
                          ? `TELEGRAM: ${
                              selectedConv.requester_telegram_username ||
                              selectedConv.contact_value ||
                              '—'
                            }`
                          : `${(selectedConv.contact_type || '').toUpperCase()}: ${
                              selectedConv.contact_value
                            }`}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {selectedConv.unread_for_admin > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleMarkRead(selectedConv.id)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>{tr('Mark Read', 'تحديد كمقروء', 'Прочитано')}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setConfirmTarget({ kind: 'conversation', convId: selectedConv.id })}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 text-xs font-semibold cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{tr('Delete Chat', 'حذف المحادثة', 'Удалить чат')}</span>
                    </button>
                  </div>
                </div>

                {/* Selection Toolbar */}
                {messages.length > 0 && (
                  <div className="pt-2 border-t border-[#EFE7D4] flex flex-wrap items-center justify-between gap-2">
                    {selectionMode ? (
                      <>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={toggleSelectAllMsgs}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#DFD2B2] bg-white text-xs font-semibold text-[#5F4509] cursor-pointer"
                          >
                            {selectedMsgIds.length === messages.length ? (
                              <CheckSquare className="w-3.5 h-3.5 text-[#1D4ED8]" />
                            ) : (
                              <Square className="w-3.5 h-3.5 text-[#8C6D1F]" />
                            )}
                            <span>
                              {selectedMsgIds.length === messages.length
                                ? tr('Deselect All', 'إلغاء تحديد الكل', 'Снять все')
                                : tr('Select All', 'تحديد الكل', 'Выбрать все')}
                            </span>
                          </button>

                          {selectedMsgIds.length > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmTarget({ kind: 'bulk', messageIds: selectedMsgIds })
                              }
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>
                                {tr('DELETE SELECTED', 'حذف المحدد', 'УДАЛИТЬ ВЫБРАННЫЕ')} (
                                {selectedMsgIds.length})
                              </span>
                            </button>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectionMode(false);
                            setSelectedMsgIds([]);
                          }}
                          className="text-xs font-semibold text-[#7A5B11] hover:underline cursor-pointer"
                        >
                          {tr('Cancel Selection', 'إلغاء التحديد', 'Отмена')}
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setSelectionMode(true)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[#DFD2B2] bg-white hover:bg-[#FAF7F0] text-xs font-semibold text-[#7A5B11] cursor-pointer"
                      >
                        <CheckSquare className="w-3.5 h-3.5" />
                        <span>{tr('Select Messages', 'تحديد الرسائل', 'Выбрать сообщения')}</span>
                      </button>
                    )}
                  </div>
                )}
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
                    const isChecked = selectedMsgIds.includes(m.id);

                    return (
                      <div
                        key={m.id}
                        className={`flex flex-col ${isAdmin ? 'items-end' : 'items-start'}`}
                      >
                        <div className={`flex items-start gap-2 max-w-[90%] ${isAdmin ? 'flex-row-reverse' : ''}`}>
                          {selectionMode && (
                            <button
                              type="button"
                              onClick={() => toggleMsgSelected(m.id)}
                              className={`mt-2 w-5 h-5 rounded border flex items-center justify-center shrink-0 cursor-pointer ${
                                isChecked
                                  ? 'bg-[#1D4ED8] border-[#1D4ED8] text-white'
                                  : 'bg-white border-[#C4B48B] text-transparent'
                              }`}
                              aria-label="Select message"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                          )}

                          <div
                            onClick={selectionMode ? () => toggleMsgSelected(m.id) : undefined}
                            className={`rounded-xl p-3.5 text-xs sm:text-sm leading-relaxed ${
                              selectionMode ? 'cursor-pointer' : ''
                            } ${isChecked ? 'ring-2 ring-[#1D4ED8]' : ''} ${
                              isAdmin
                                ? 'bg-[#EEF4FF] border border-[#BFDBFE] text-[#1E3A8A]'
                                : 'bg-[#FCFBF7] border border-[#DFD2B2] text-[#5F4509]'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-4 mb-1.5">
                              <span className="text-[11px] font-bold">
                                {isAdmin
                                  ? tr('Admin Reply', 'رد الإدارة', 'Ответ админа')
                                  : selectedConv.store_type === 'vip_request'
                                  ? selectedConv.requester_telegram_username ||
                                    selectedConv.contact_value ||
                                    'Guest'
                                  : `${selectedConv.username || 'User'} (${selectedConv.user_code})`}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setConfirmTarget({ kind: 'single', messageId: m.id });
                                }}
                                title={tr('Delete message', 'حذف الرسالة', 'Удалить сообщение')}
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
                                    <span>
                                      {tr(
                                        'Auto-translated to Arabic',
                                        'مترجم تلقائياً للعربية',
                                        'Переведено на арабский'
                                      )}
                                    </span>
                                  </span>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setShowOriginalIds((prev) => ({
                                        ...prev,
                                        [m.id]: !prev[m.id],
                                      }));
                                    }}
                                    className="text-[11px] font-semibold text-[#1D4ED8] hover:underline cursor-pointer"
                                  >
                                    {originalOpen
                                      ? tr('Hide original', 'إخفاء الأصل', 'Скрыть оригинал')
                                      : tr('View original message', 'عرض الرسالة الأصلية', 'Оригинал')}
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
                                    {tr(
                                      'Delivered translation',
                                      'الترجمة المرسلة للمستخدم',
                                      'Доставленный перевод'
                                    )}{' '}
                                    ({(m.translated_lang || selectedConv.preferred_lang).toUpperCase()}):
                                  </span>
                                </div>
                                <p className="whitespace-pre-wrap break-words bg-white/80 rounded p-2 border border-[#DBEAFE]">
                                  {m.translated_text}
                                </p>
                              </div>
                            )}
                          </div>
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
                      `اكتب ردك بالعربية (سيُترجم تلقائياً إلى لغة المستخدم: ${selectedConv.preferred_lang.toUpperCase()})`,
                      `Напишите ответ (автоперевод на ${selectedConv.preferred_lang.toUpperCase()})`
                    )}
                  </span>
                </div>
                <div className="flex flex-col sm:flex-row sm:items-end gap-2.5">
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
                    placeholder={tr('Type your reply...', 'اكتب ردك هنا...', 'Введите ответ...')}
                    className="flex-1 resize-none px-3.5 py-2.5 text-sm bg-white border border-[#DFD2B2] rounded-xl text-[#5F4509] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                  />
                  <button
                    type="submit"
                    disabled={sending || !replyDraft.trim()}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 text-white text-xs sm:text-sm font-semibold shrink-0 cursor-pointer"
                  >
                    <Send className="w-4 h-4" />
                    <span>
                      {sending
                        ? tr('Sending...', 'جارٍ الإرسال...', 'Отправка...')
                        : tr('Send Reply', 'إرسال الرد', 'Отправить')}
                    </span>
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
