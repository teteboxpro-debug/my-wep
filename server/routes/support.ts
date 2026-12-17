import { Router } from 'express';
import { getDb } from '../db.ts';
import { requireAdmin, requireAuthenticatedUser } from '../middleware.ts';
import { createRateLimiter } from '../security.ts';
import { logAdminAudit } from '../securityDb.ts';
import {
  createSupportMessage,
  deleteSupportConversationById,
  deleteSupportMessageById,
  getAdminSupportConversationById,
  getTotalAdminUnreadSupportCount,
  getUserSupportThread,
  listAdminSupportConversations,
  markConversationReadByAdmin,
  markConversationReadByUser,
  normalizeSupportLang,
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

const userSupportSendLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 15,
  keyPrefix: 'support_user_send',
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
    const thread = getUserSupportThread(req.user!.id, preferredLang, db);
    res.json({
      ok: true,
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
    // Incoming user message -> automatically translate into Arabic for the admin (fail-safe)
    const translation = await translateSupportText(cleanText, 'ar');

    const db = getDb();
    const result = createSupportMessage(
      {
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
    markConversationReadByUser(req.user!.id, db);
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to update read status.' });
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
    res.json({ ok: true, unreadCount: getTotalAdminUnreadSupportCount(db) });
  } catch {
    res.status(500).json({ error: 'Failed to load unread support count.' });
  }
});

supportAdminRouter.get('/conversations', (req, res) => {
  try {
    const db = getDb();
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const conversations = listAdminSupportConversations(q, db);
    const totalUnread = getTotalAdminUnreadSupportCount(db);
    res.json({ ok: true, conversations, totalUnread });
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

    res.json({
      ok: true,
      conversation: detail.conversation,
      messages: detail.messages,
      totalUnread: getTotalAdminUnreadSupportCount(db),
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
    res.json({ ok: true, totalUnread: getTotalAdminUnreadSupportCount(db) });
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
    // Admin reply -> automatically translate into user's preferred website language (fail-safe)
    const translation = await translateSupportText(cleanText, targetLang);

    const created = createSupportMessage(
      {
        userId: detail.conversation.user_id,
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

    res.status(201).json({
      ok: true,
      conversation: refreshed.conversation || created.conversation,
      message: created.message,
      totalUnread: getTotalAdminUnreadSupportCount(db),
    });
  } catch {
    res.status(500).json({ error: 'Failed to send reply.' });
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
    res.json({ ok: true, totalUnread: getTotalAdminUnreadSupportCount(db) });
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
    res.json({ ok: true, totalUnread: getTotalAdminUnreadSupportCount(db) });
  } catch {
    res.status(500).json({ error: 'Failed to delete conversation.' });
  }
});
