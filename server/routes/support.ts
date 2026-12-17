import { Router } from 'express';
import { getDb } from '../db.ts';
import {
  requireAdmin,
  requireAuthenticatedFreeUser,
  requireAuthenticatedUser,
} from '../middleware.ts';
import { createRateLimiter } from '../security.ts';
import { logAdminAudit } from '../securityDb.ts';
import {
  createSupportMessage,
  deleteSupportConversationById,
  deleteSupportMessageById,
  deleteSupportMessagesByAdmin,
  getAdminSupportConversationById,
  getAdminSupportUnreadCounts,
  getUserSupportThread,
  hideSupportConversationForUser,
  listAdminSupportConversations,
  markConversationReadByAdmin,
  markConversationReadByUser,
  normalizeSupportLang,
  softDeleteUserSupportMessages,
  type SupportStoreType,
} from '../supportDb.ts';
import { translateSupportText } from '../supportTranslation.ts';

const MAX_MESSAGE_LENGTH = 2000;

function sanitizeSupportMessageInput(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  // Strip C0 control chars except \n and \t, normalize CRLF, collapse excessive whitespace edges
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim();
}

function parsePositiveId(raw: string): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function parseMessageIdArray(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(
    new Set(
      raw
        .map((v) => Number(v))
        .filter((n) => Number.isInteger(n) && n > 0)
    )
  ).slice(0, 300);
}

const userSupportSendLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 15,
  keyPrefix: 'support_user_send',
});

const freeUserSupportSendLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 15,
  keyPrefix: 'support_free_user_send',
});

const adminSupportSendLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 60,
  keyPrefix: 'support_admin_send',
});

// ============================================================
// USER SUPPORT ROUTES (/api/support) — Authenticated VIP Users
// ============================================================
export const supportUserRouter = Router();
supportUserRouter.use(requireAuthenticatedUser);

supportUserRouter.get('/messages', (req, res) => {
  try {
    const db = getDb();
    const preferredLang =
      typeof req.query.lang === 'string' ? normalizeSupportLang(req.query.lang) : undefined;
    const thread = getUserSupportThread(req.user!.id, preferredLang, db, 'vip');
    res.json({
      ok: true,
      storeType: 'vip',
      conversation: thread.conversation,
      messages: thread.messages,
      unreadCount: thread.conversation?.unread_for_user || 0,
    });
  } catch {
    res.status(500).json({ error: 'Unable to load support messages.' });
  }
});

supportUserRouter.post('/messages', userSupportSendLimiter, async (req, res) => {
  try {
    const cleanText = sanitizeSupportMessageInput(
      req.body?.supportMessageText ?? req.body?.message
    );
    if (!cleanText) {
      res.status(400).json({ error: 'Message cannot be empty.' });
      return;
    }
    if (cleanText.length > MAX_MESSAGE_LENGTH) {
      res.status(400).json({
        error: `Message must be ${MAX_MESSAGE_LENGTH} characters or fewer.`,
      });
      return;
    }

    const preferredLang = normalizeSupportLang(req.body?.lang);
    const translation = await translateSupportText(cleanText, 'ar');

    const db = getDb();
    const result = createSupportMessage(
      {
        storeType: 'vip',
        userId: req.user!.id,
        senderRole: 'user',
        originalText: cleanText,
        originalLang: translation.detectedSourceLang,
        translatedText: translation.translatedText,
        translatedLang: translation.translatedText ? 'ar' : null,
        translationStatus: translation.status,
        preferredLang,
      },
      db
    );

    res.status(201).json({
      ok: true,
      storeType: 'vip',
      conversation: result.conversation,
      message: result.message,
    });
  } catch {
    res.status(500).json({ error: 'Failed to send support message.' });
  }
});

supportUserRouter.post('/messages/read', (req, res) => {
  try {
    const db = getDb();
    markConversationReadByUser(req.user!.id, db, 'vip');
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to update read status.' });
  }
});

supportUserRouter.post('/messages/delete', (req, res) => {
  try {
    const ids = parseMessageIdArray(req.body?.messageIds);
    if (ids.length === 0) {
      res.status(400).json({ error: 'Please select at least one message to delete.' });
      return;
    }
    const db = getDb();
    const deletedCount = softDeleteUserSupportMessages('vip', req.user!.id, ids, db);
    const thread = getUserSupportThread(req.user!.id, undefined, db, 'vip');
    res.json({
      ok: true,
      deletedCount,
      conversation: thread.conversation,
      messages: thread.messages,
      unreadCount: thread.conversation?.unread_for_user || 0,
    });
  } catch {
    res.status(500).json({ error: 'Failed to delete selected messages.' });
  }
});

supportUserRouter.delete('/conversation', (req, res) => {
  try {
    const db = getDb();
    hideSupportConversationForUser('vip', req.user!.id, db);
    res.json({ ok: true, unreadCount: 0 });
  } catch {
    res.status(500).json({ error: 'Failed to delete conversation.' });
  }
});

// ============================================================
// FREE STORE SUPPORT ROUTES (/api/support/free) — Authenticated FREE STORE Users
// ============================================================
export const supportFreeUserRouter = Router();
supportFreeUserRouter.use(requireAuthenticatedFreeUser);

supportFreeUserRouter.get('/messages', (req, res) => {
  try {
    const db = getDb();
    const preferredLang =
      typeof req.query.lang === 'string' ? normalizeSupportLang(req.query.lang) : undefined;
    const thread = getUserSupportThread(req.freeUser!.id, preferredLang, db, 'free');
    res.json({
      ok: true,
      storeType: 'free',
      conversation: thread.conversation,
      messages: thread.messages,
      unreadCount: thread.conversation?.unread_for_user || 0,
    });
  } catch {
    res.status(500).json({ error: 'Unable to load FREE STORE messages.' });
  }
});

supportFreeUserRouter.post('/messages', freeUserSupportSendLimiter, async (req, res) => {
  try {
    const cleanText = sanitizeSupportMessageInput(
      req.body?.supportMessageText ?? req.body?.message
    );
    if (!cleanText) {
      res.status(400).json({ error: 'Message cannot be empty.' });
      return;
    }
    if (cleanText.length > MAX_MESSAGE_LENGTH) {
      res.status(400).json({
        error: `Message must be ${MAX_MESSAGE_LENGTH} characters or fewer.`,
      });
      return;
    }

    const preferredLang = normalizeSupportLang(req.body?.lang);
    const translation = await translateSupportText(cleanText, 'ar');

    const db = getDb();
    const result = createSupportMessage(
      {
        storeType: 'free',
        freeUserId: req.freeUser!.id,
        senderRole: 'user',
        originalText: cleanText,
        originalLang: translation.detectedSourceLang,
        translatedText: translation.translatedText,
        translatedLang: translation.translatedText ? 'ar' : null,
        translationStatus: translation.status,
        preferredLang,
      },
      db
    );

    res.status(201).json({
      ok: true,
      storeType: 'free',
      conversation: result.conversation,
      message: result.message,
    });
  } catch {
    res.status(500).json({ error: 'Failed to send FREE STORE support message.' });
  }
});

supportFreeUserRouter.post('/messages/read', (req, res) => {
  try {
    const db = getDb();
    markConversationReadByUser(req.freeUser!.id, db, 'free');
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to update read status.' });
  }
});

supportFreeUserRouter.post('/messages/delete', (req, res) => {
  try {
    const ids = parseMessageIdArray(req.body?.messageIds);
    if (ids.length === 0) {
      res.status(400).json({ error: 'Please select at least one message to delete.' });
      return;
    }
    const db = getDb();
    const deletedCount = softDeleteUserSupportMessages('free', req.freeUser!.id, ids, db);
    const thread = getUserSupportThread(req.freeUser!.id, undefined, db, 'free');
    res.json({
      ok: true,
      deletedCount,
      conversation: thread.conversation,
      messages: thread.messages,
      unreadCount: thread.conversation?.unread_for_user || 0,
    });
  } catch {
    res.status(500).json({ error: 'Failed to delete selected messages.' });
  }
});

supportFreeUserRouter.delete('/conversation', (req, res) => {
  try {
    const db = getDb();
    hideSupportConversationForUser('free', req.freeUser!.id, db);
    res.json({ ok: true, unreadCount: 0 });
  } catch {
    res.status(500).json({ error: 'Failed to delete conversation.' });
  }
});

// ============================================================
// ADMIN SUPPORT ROUTES (/api/admin/support) — Admin Only
// ============================================================
export const supportAdminRouter = Router();
supportAdminRouter.use(requireAdmin);

supportAdminRouter.get('/unread-count', (_req, res) => {
  try {
    const db = getDb();
    const counts = getAdminSupportUnreadCounts(db);
    res.json({
      ok: true,
      unreadCount: counts.totalUnread,
      vipUnread: counts.vipUnread,
      freeUnread: counts.freeUnread,
    });
  } catch {
    res.status(500).json({ error: 'Failed to load unread support count.' });
  }
});

supportAdminRouter.get('/conversations', (req, res) => {
  try {
    const db = getDb();
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const storeFilter: SupportStoreType | undefined =
      req.query.storeType === 'vip' || req.query.storeType === 'free'
        ? req.query.storeType
        : undefined;
    const conversations = listAdminSupportConversations(q, db, storeFilter);
    const counts = getAdminSupportUnreadCounts(db);
    res.json({
      ok: true,
      conversations,
      totalUnread: counts.totalUnread,
      vipUnread: counts.vipUnread,
      freeUnread: counts.freeUnread,
    });
  } catch {
    res.status(500).json({ error: 'Failed to load support conversations.' });
  }
});

supportAdminRouter.get('/conversations/:id', (req, res) => {
  try {
    const conversationId = parsePositiveId(req.params.id);
    if (!conversationId) {
      res.status(400).json({ error: 'Invalid conversation ID.' });
      return;
    }

    const db = getDb();
    if (req.query.markRead === '1') {
      markConversationReadByAdmin(conversationId, db);
    }

    const detail = getAdminSupportConversationById(conversationId, db);
    if (!detail.conversation) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }

    const counts = getAdminSupportUnreadCounts(db);
    res.json({
      ok: true,
      conversation: detail.conversation,
      messages: detail.messages,
      totalUnread: counts.totalUnread,
      vipUnread: counts.vipUnread,
      freeUnread: counts.freeUnread,
    });
  } catch {
    res.status(500).json({ error: 'Failed to load conversation messages.' });
  }
});

supportAdminRouter.post('/conversations/:id/read', (req, res) => {
  try {
    const conversationId = parsePositiveId(req.params.id);
    if (!conversationId) {
      res.status(400).json({ error: 'Invalid conversation ID.' });
      return;
    }
    const db = getDb();
    const ok = markConversationReadByAdmin(conversationId, db);
    if (!ok) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    const counts = getAdminSupportUnreadCounts(db);
    res.json({
      ok: true,
      totalUnread: counts.totalUnread,
      vipUnread: counts.vipUnread,
      freeUnread: counts.freeUnread,
    });
  } catch {
    res.status(500).json({ error: 'Failed to mark conversation as read.' });
  }
});

supportAdminRouter.post('/conversations/:id/reply', adminSupportSendLimiter, async (req, res) => {
  try {
    const conversationId = parsePositiveId(req.params.id);
    if (!conversationId) {
      res.status(400).json({ error: 'Invalid conversation ID.' });
      return;
    }

    const cleanText = sanitizeSupportMessageInput(
      req.body?.supportMessageText ?? req.body?.message
    );
    if (!cleanText) {
      res.status(400).json({ error: 'Reply message cannot be empty.' });
      return;
    }
    if (cleanText.length > MAX_MESSAGE_LENGTH) {
      res.status(400).json({
        error: `Reply must be ${MAX_MESSAGE_LENGTH} characters or fewer.`,
      });
      return;
    }

    const db = getDb();
    const detail = getAdminSupportConversationById(conversationId, db);
    if (!detail.conversation) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }

    const targetLang = normalizeSupportLang(detail.conversation.preferred_lang);
    const translation = await translateSupportText(cleanText, targetLang);

    const created = createSupportMessage(
      {
        storeType: detail.conversation.store_type,
        userId: detail.conversation.store_type === 'vip' ? detail.conversation.user_id : null,
        freeUserId:
          detail.conversation.store_type === 'free' ? detail.conversation.free_user_id : null,
        senderRole: 'admin',
        originalText: cleanText,
        originalLang: translation.detectedSourceLang,
        translatedText: translation.translatedText,
        translatedLang: translation.translatedText ? targetLang : null,
        translationStatus: translation.status,
        preferredLang: targetLang,
      },
      db
    );

    markConversationReadByAdmin(conversationId, db);

    const refreshed = getAdminSupportConversationById(conversationId, db);
    const counts = getAdminSupportUnreadCounts(db);

    res.status(201).json({
      ok: true,
      conversation: refreshed.conversation || created.conversation,
      message: created.message,
      totalUnread: counts.totalUnread,
      vipUnread: counts.vipUnread,
      freeUnread: counts.freeUnread,
    });
  } catch {
    res.status(500).json({ error: 'Failed to send reply.' });
  }
});

supportAdminRouter.post('/messages/delete', (req, res) => {
  try {
    const ids = parseMessageIdArray(req.body?.messageIds);
    if (ids.length === 0) {
      res.status(400).json({ error: 'Please select at least one message to delete.' });
      return;
    }
    const db = getDb();
    const deletedCount = deleteSupportMessagesByAdmin(ids, db);
    if (deletedCount === 0) {
      res.status(404).json({ error: 'No matching messages found to delete.' });
      return;
    }
    logAdminAudit(db, {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: 'SUPPORT_MESSAGES_BULK_DELETED',
      targetType: 'support_message',
      details: `Deleted ${deletedCount} support message(s): ${ids.slice(0, 20).join(', ')}`,
      req,
    });
    const counts = getAdminSupportUnreadCounts(db);
    res.json({
      ok: true,
      deletedCount,
      totalUnread: counts.totalUnread,
      vipUnread: counts.vipUnread,
      freeUnread: counts.freeUnread,
    });
  } catch {
    res.status(500).json({ error: 'Failed to delete selected messages.' });
  }
});

supportAdminRouter.delete('/messages/:id', (req, res) => {
  try {
    const messageId = parsePositiveId(req.params.id);
    if (!messageId) {
      res.status(400).json({ error: 'Invalid message ID.' });
      return;
    }
    const db = getDb();
    const deleted = deleteSupportMessageById(messageId, db);
    if (!deleted) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    logAdminAudit(db, {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: 'SUPPORT_MESSAGE_DELETED',
      targetType: 'support_message',
      targetId: messageId,
      details: `Deleted customer support message #${messageId}.`,
      req,
    });
    const counts = getAdminSupportUnreadCounts(db);
    res.json({
      ok: true,
      totalUnread: counts.totalUnread,
      vipUnread: counts.vipUnread,
      freeUnread: counts.freeUnread,
    });
  } catch {
    res.status(500).json({ error: 'Failed to delete message.' });
  }
});

supportAdminRouter.delete('/conversations/:id', (req, res) => {
  try {
    const conversationId = parsePositiveId(req.params.id);
    if (!conversationId) {
      res.status(400).json({ error: 'Invalid conversation ID.' });
      return;
    }
    const db = getDb();
    const deleted = deleteSupportConversationById(conversationId, db);
    if (!deleted) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    logAdminAudit(db, {
      adminId: req.admin?.id,
      adminUsername: req.admin?.username || 'admin',
      action: 'SUPPORT_CONVERSATION_DELETED',
      targetType: 'support_conversation',
      targetId: conversationId,
      details: `Deleted customer support conversation #${conversationId}.`,
      req,
    });
    const counts = getAdminSupportUnreadCounts(db);
    res.json({
      ok: true,
      totalUnread: counts.totalUnread,
      vipUnread: counts.vipUnread,
      freeUnread: counts.freeUnread,
    });
  } catch {
    res.status(500).json({ error: 'Failed to delete conversation.' });
  }
});
