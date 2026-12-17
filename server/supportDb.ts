import type Database from 'better-sqlite3';
import { getDb } from './db.ts';

export type SupportLang = 'ar' | 'en' | 'ru';
export type SupportSenderRole = 'user' | 'admin';
export type TranslationStatus = 'translated' | 'identical' | 'skipped' | 'failed' | 'none';

export interface SupportConversationRow {
  id: number;
  user_id: number;
  preferred_lang: SupportLang;
  last_message_preview: string;
  last_message_at: string | null;
  unread_for_admin: number;
  unread_for_user: number;
  created_at: string;
  updated_at: string;
}

export interface AdminSupportConversationSummary extends SupportConversationRow {
  user_code: string;
  username: string;
  contact_type: 'telegram' | 'whatsapp' | 'email';
  contact_value: string;
  user_status: 'active' | 'blocked' | 'pending';
  account_stage: 'new' | 'paid' | 'active' | 'rejected';
}

export interface SupportMessageRow {
  id: number;
  conversation_id: number;
  user_id: number;
  sender_role: SupportSenderRole;
  original_text: string;
  original_lang: string | null;
  translated_text: string | null;
  translated_lang: string | null;
  translation_status: TranslationStatus;
  is_read_by_admin: number;
  is_read_by_user: number;
  created_at: string;
}

export function normalizeSupportLang(raw: unknown): SupportLang {
  if (raw === 'ar' || raw === 'en' || raw === 'ru') return raw;
  return 'en';
}

export function ensureSupportTables(dbParam?: Database.Database): void {
  const db = dbParam || getDb();
  db.exec(`
    CREATE TABLE IF NOT EXISTS support_conversations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      preferred_lang TEXT NOT NULL DEFAULT 'en' CHECK(preferred_lang IN ('ar', 'en', 'ru')),
      last_message_preview TEXT NOT NULL DEFAULT '',
      last_message_at TEXT,
      unread_for_admin INTEGER NOT NULL DEFAULT 0,
      unread_for_user INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_support_conv_admin_unread
      ON support_conversations(unread_for_admin, last_message_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_support_conv_user
      ON support_conversations(user_id);

    CREATE TABLE IF NOT EXISTS support_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id INTEGER NOT NULL REFERENCES support_conversations(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      sender_role TEXT NOT NULL CHECK(sender_role IN ('user', 'admin')),
      original_text TEXT NOT NULL,
      original_lang TEXT,
      translated_text TEXT,
      translated_lang TEXT,
      translation_status TEXT NOT NULL DEFAULT 'none'
        CHECK(translation_status IN ('translated', 'identical', 'skipped', 'failed', 'none')),
      is_read_by_admin INTEGER NOT NULL DEFAULT 0,
      is_read_by_user INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_support_msg_conv
      ON support_messages(conversation_id, id ASC);
    CREATE INDEX IF NOT EXISTS idx_support_msg_user
      ON support_messages(user_id, id ASC);
  `);
}

export function getOrCreateConversationForUser(
  userId: number,
  preferredLang?: SupportLang,
  dbParam?: Database.Database
): SupportConversationRow {
  const db = dbParam || getDb();
  ensureSupportTables(db);
  const existing = db
    .prepare(
      `SELECT id, user_id, preferred_lang, last_message_preview, last_message_at,
              unread_for_admin, unread_for_user, created_at, updated_at
       FROM support_conversations WHERE user_id = ?`
    )
    .get(userId) as SupportConversationRow | undefined;

  if (existing) {
    if (preferredLang && preferredLang !== existing.preferred_lang) {
      const now = new Date().toISOString();
      db.prepare(
        'UPDATE support_conversations SET preferred_lang = ?, updated_at = ? WHERE id = ?'
      ).run(preferredLang, now, existing.id);
      return { ...existing, preferred_lang: preferredLang, updated_at: now };
    }
    return existing;
  }

  const lang = preferredLang || 'en';
  const now = new Date().toISOString();
  const inserted = db
    .prepare(
      `INSERT INTO support_conversations
       (user_id, preferred_lang, last_message_preview, last_message_at, unread_for_admin, unread_for_user, created_at, updated_at)
       VALUES (?, ?, '', NULL, 0, 0, ?, ?)`
    )
    .run(userId, lang, now, now);

  return db
    .prepare(
      `SELECT id, user_id, preferred_lang, last_message_preview, last_message_at,
              unread_for_admin, unread_for_user, created_at, updated_at
       FROM support_conversations WHERE id = ?`
    )
    .get(Number(inserted.lastInsertRowid)) as SupportConversationRow;
}

export function getUserSupportThread(
  userId: number,
  preferredLang?: SupportLang,
  dbParam?: Database.Database
): {
  conversation: SupportConversationRow | null;
  messages: SupportMessageRow[];
} {
  const db = dbParam || getDb();
  ensureSupportTables(db);

  const conv = db
    .prepare(
      `SELECT id, user_id, preferred_lang, last_message_preview, last_message_at,
              unread_for_admin, unread_for_user, created_at, updated_at
       FROM support_conversations WHERE user_id = ?`
    )
    .get(userId) as SupportConversationRow | undefined;

  if (!conv) {
    return { conversation: null, messages: [] };
  }

  if (preferredLang && preferredLang !== conv.preferred_lang) {
    const now = new Date().toISOString();
    db.prepare(
      'UPDATE support_conversations SET preferred_lang = ?, updated_at = ? WHERE id = ?'
    ).run(preferredLang, now, conv.id);
    conv.preferred_lang = preferredLang;
    conv.updated_at = now;
  }

  const messages = db
    .prepare(
      `SELECT id, conversation_id, user_id, sender_role, original_text, original_lang,
              translated_text, translated_lang, translation_status,
              is_read_by_admin, is_read_by_user, created_at
       FROM support_messages
       WHERE conversation_id = ? AND user_id = ?
       ORDER BY id ASC
       LIMIT 300`
    )
    .all(conv.id, userId) as SupportMessageRow[];

  return { conversation: conv, messages };
}

export function createSupportMessage(
  params: {
    userId: number;
    senderRole: SupportSenderRole;
    originalText: string;
    originalLang?: string | null;
    translatedText?: string | null;
    translatedLang?: string | null;
    translationStatus?: TranslationStatus;
    preferredLang?: SupportLang;
  },
  dbParam?: Database.Database
): { conversation: SupportConversationRow; message: SupportMessageRow } {
  const db = dbParam || getDb();
  ensureSupportTables(db);

  const now = new Date().toISOString();
  const previewBase = (params.translatedText || params.originalText).replace(/\s+/g, ' ').trim();
  const preview = previewBase.slice(0, 120);

  const tx = db.transaction(() => {
    const conv = getOrCreateConversationForUser(params.userId, params.preferredLang, db);
    const isFromUser = params.senderRole === 'user';

    const inserted = db
      .prepare(
        `INSERT INTO support_messages
         (conversation_id, user_id, sender_role, original_text, original_lang,
          translated_text, translated_lang, translation_status,
          is_read_by_admin, is_read_by_user, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        conv.id,
        params.userId,
        params.senderRole,
        params.originalText,
        params.originalLang || null,
        params.translatedText || null,
        params.translatedLang || null,
        params.translationStatus || 'none',
        isFromUser ? 0 : 1,
        isFromUser ? 1 : 0,
        now
      );

    db.prepare(
      `UPDATE support_conversations
       SET last_message_preview = ?,
           last_message_at = ?,
           updated_at = ?,
           unread_for_admin = CASE WHEN ? = 'user' THEN unread_for_admin + 1 ELSE unread_for_admin END,
           unread_for_user = CASE WHEN ? = 'admin' THEN unread_for_user + 1 ELSE unread_for_user END
       WHERE id = ?`
    ).run(preview, now, now, params.senderRole, params.senderRole, conv.id);

    const updatedConv = db
      .prepare(
        `SELECT id, user_id, preferred_lang, last_message_preview, last_message_at,
                unread_for_admin, unread_for_user, created_at, updated_at
         FROM support_conversations WHERE id = ?`
      )
      .get(conv.id) as SupportConversationRow;

    const message = db
      .prepare(
        `SELECT id, conversation_id, user_id, sender_role, original_text, original_lang,
                translated_text, translated_lang, translation_status,
                is_read_by_admin, is_read_by_user, created_at
         FROM support_messages WHERE id = ?`
      )
      .get(Number(inserted.lastInsertRowid)) as SupportMessageRow;

    return { conversation: updatedConv, message };
  });

  return tx();
}

export function markConversationReadByUser(userId: number, dbParam?: Database.Database): void {
  const db = dbParam || getDb();
  ensureSupportTables(db);
  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE support_messages
       SET is_read_by_user = 1
       WHERE user_id = ? AND sender_role = 'admin' AND is_read_by_user = 0`
    ).run(userId);
    db.prepare(
      'UPDATE support_conversations SET unread_for_user = 0 WHERE user_id = ? AND unread_for_user > 0'
    ).run(userId);
  });
  tx();
}

export function markConversationReadByAdmin(
  conversationId: number,
  dbParam?: Database.Database
): boolean {
  const db = dbParam || getDb();
  ensureSupportTables(db);
  const exists = db
    .prepare('SELECT id FROM support_conversations WHERE id = ?')
    .get(conversationId);
  if (!exists) return false;

  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE support_messages
       SET is_read_by_admin = 1
       WHERE conversation_id = ? AND sender_role = 'user' AND is_read_by_admin = 0`
    ).run(conversationId);
    db.prepare(
      'UPDATE support_conversations SET unread_for_admin = 0 WHERE id = ? AND unread_for_admin > 0'
    ).run(conversationId);
  });
  tx();
  return true;
}

export function listAdminSupportConversations(
  search?: string,
  dbParam?: Database.Database
): AdminSupportConversationSummary[] {
  const db = dbParam || getDb();
  ensureSupportTables(db);

  const q = (search || '').trim();
  const baseSql = `
    SELECT c.id, c.user_id, c.preferred_lang, c.last_message_preview, c.last_message_at,
           c.unread_for_admin, c.unread_for_user, c.created_at, c.updated_at,
           u.user_code, u.username, u.contact_type, u.contact_value,
           u.status AS user_status, u.account_stage
    FROM support_conversations c
    JOIN users u ON u.id = c.user_id
    WHERE EXISTS (SELECT 1 FROM support_messages m WHERE m.conversation_id = c.id)
  `;

  if (q) {
    const like = `%${q}%`;
    return db
      .prepare(
        `${baseSql}
         AND (u.user_code LIKE ? OR LOWER(u.username) LIKE LOWER(?) OR LOWER(u.contact_value) LIKE LOWER(?))
         ORDER BY (c.unread_for_admin > 0) DESC, COALESCE(c.last_message_at, c.updated_at) DESC, c.id DESC
         LIMIT 200`
      )
      .all(like, like, like) as AdminSupportConversationSummary[];
  }

  return db
    .prepare(
      `${baseSql}
       ORDER BY (c.unread_for_admin > 0) DESC, COALESCE(c.last_message_at, c.updated_at) DESC, c.id DESC
       LIMIT 200`
    )
    .all() as AdminSupportConversationSummary[];
}

export function getAdminSupportConversationById(
  conversationId: number,
  dbParam?: Database.Database
): {
  conversation: AdminSupportConversationSummary | null;
  messages: SupportMessageRow[];
} {
  const db = dbParam || getDb();
  ensureSupportTables(db);

  const conv = db
    .prepare(
      `SELECT c.id, c.user_id, c.preferred_lang, c.last_message_preview, c.last_message_at,
              c.unread_for_admin, c.unread_for_user, c.created_at, c.updated_at,
              u.user_code, u.username, u.contact_type, u.contact_value,
              u.status AS user_status, u.account_stage
       FROM support_conversations c
       JOIN users u ON u.id = c.user_id
       WHERE c.id = ?`
    )
    .get(conversationId) as AdminSupportConversationSummary | undefined;

  if (!conv) {
    return { conversation: null, messages: [] };
  }

  const messages = db
    .prepare(
      `SELECT id, conversation_id, user_id, sender_role, original_text, original_lang,
              translated_text, translated_lang, translation_status,
              is_read_by_admin, is_read_by_user, created_at
       FROM support_messages
       WHERE conversation_id = ?
       ORDER BY id ASC
       LIMIT 500`
    )
    .all(conversationId) as SupportMessageRow[];

  return { conversation: conv, messages };
}

export function getTotalAdminUnreadSupportCount(dbParam?: Database.Database): number {
  const db = dbParam || getDb();
  ensureSupportTables(db);
  const row = db
    .prepare('SELECT COALESCE(SUM(unread_for_admin), 0) AS cnt FROM support_conversations')
    .get() as { cnt: number } | undefined;
  return Number(row?.cnt || 0);
}

export function deleteSupportMessageById(
  messageId: number,
  dbParam?: Database.Database
): boolean {
  const db = dbParam || getDb();
  ensureSupportTables(db);

  const msg = db
    .prepare('SELECT id, conversation_id FROM support_messages WHERE id = ?')
    .get(messageId) as { id: number; conversation_id: number } | undefined;
  if (!msg) return false;

  const tx = db.transaction(() => {
    db.prepare('DELETE FROM support_messages WHERE id = ?').run(messageId);
    const latest = db
      .prepare(
        `SELECT original_text, translated_text, created_at
         FROM support_messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 1`
      )
      .get(msg.conversation_id) as
      | { original_text: string; translated_text: string | null; created_at: string }
      | undefined;

    const unreadAdmin = (
      db
        .prepare(
          "SELECT COUNT(*) AS c FROM support_messages WHERE conversation_id = ? AND sender_role = 'user' AND is_read_by_admin = 0"
        )
        .get(msg.conversation_id) as { c: number }
    ).c;

    const unreadUser = (
      db
        .prepare(
          "SELECT COUNT(*) AS c FROM support_messages WHERE conversation_id = ? AND sender_role = 'admin' AND is_read_by_user = 0"
        )
        .get(msg.conversation_id) as { c: number }
    ).c;

    const preview = latest
      ? (latest.translated_text || latest.original_text).replace(/\s+/g, ' ').trim().slice(0, 120)
      : '';

    db.prepare(
      `UPDATE support_conversations
       SET last_message_preview = ?,
           last_message_at = ?,
           unread_for_admin = ?,
           unread_for_user = ?,
           updated_at = ?
       WHERE id = ?`
    ).run(
      preview,
      latest ? latest.created_at : null,
      unreadAdmin,
      unreadUser,
      new Date().toISOString(),
      msg.conversation_id
    );
  });

  tx();
  return true;
}

export function deleteSupportConversationById(
  conversationId: number,
  dbParam?: Database.Database
): boolean {
  const db = dbParam || getDb();
  ensureSupportTables(db);
  const result = db
    .prepare('DELETE FROM support_conversations WHERE id = ?')
    .run(conversationId);
  return result.changes > 0;
}
