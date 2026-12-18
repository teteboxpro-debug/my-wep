import type Database from 'better-sqlite3';
import { getDb } from './db.ts';

export type SupportLang = 'ar' | 'en' | 'ru';
export type SupportSenderRole = 'user' | 'admin';
export type SupportStoreType = 'vip' | 'free' | 'vip_request';
export type TranslationStatus = 'translated' | 'identical' | 'skipped' | 'failed' | 'none';

export interface SupportConversationRow {
  id: number;
  store_type: SupportStoreType;
  user_id: number | null;
  free_user_id: number | null;
  vip_request_token_hash: string | null;
  requester_telegram_username: string;
  preferred_lang: SupportLang;
  last_message_preview: string;
  last_message_at: string | null;
  unread_for_admin: number;
  unread_for_user: number;
  hidden_for_user: number;
  hidden_for_admin: number;
  created_at: string;
  updated_at: string;
}

export interface AdminSupportConversationSummary extends SupportConversationRow {
  user_code: string;
  username: string;
  contact_type: 'telegram' | 'whatsapp' | 'email';
  contact_value: string;
  user_status: 'active' | 'blocked' | 'pending';
  account_stage: 'new' | 'paid' | 'active' | 'rejected' | 'free' | 'vip_request';
}

export interface SupportMessageRow {
  id: number;
  conversation_id: number;
  store_type: SupportStoreType;
  user_id: number | null;
  free_user_id: number | null;
  sender_role: SupportSenderRole;
  original_text: string;
  original_lang: string | null;
  translated_text: string | null;
  translated_lang: string | null;
  translation_status: TranslationStatus;
  is_read_by_admin: number;
  is_read_by_user: number;
  deleted_by_user: number;
  deleted_by_admin: number;
  created_at: string;
}

export interface AdminSupportUnreadCounts {
  vipRequestUnread: number;
  vipUnread: number;
  freeUnread: number;
  totalUnread: number;
}

export function normalizeSupportLang(raw: unknown): SupportLang {
  if (raw === 'ar' || raw === 'en' || raw === 'ru') return raw;
  return 'en';
}

export function normalizeSupportStoreType(raw: unknown): SupportStoreType {
  if (raw === 'free') return 'free';
  if (raw === 'vip_request') return 'vip_request';
  return 'vip';
}

const CREATE_SUPPORT_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS support_conversations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    store_type TEXT NOT NULL DEFAULT 'vip' CHECK(store_type IN ('vip', 'free', 'vip_request')),
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    free_user_id INTEGER REFERENCES free_store_users(id) ON DELETE CASCADE,
    vip_request_token_hash TEXT,
    requester_telegram_username TEXT NOT NULL DEFAULT '',
    preferred_lang TEXT NOT NULL DEFAULT 'en' CHECK(preferred_lang IN ('ar', 'en', 'ru')),
    last_message_preview TEXT NOT NULL DEFAULT '',
    last_message_at TEXT,
    unread_for_admin INTEGER NOT NULL DEFAULT 0,
    unread_for_user INTEGER NOT NULL DEFAULT 0,
    hidden_for_user INTEGER NOT NULL DEFAULT 0,
    hidden_for_admin INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_support_conv_vip_uid
    ON support_conversations(user_id) WHERE store_type = 'vip' AND user_id IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS idx_support_conv_free_uid
    ON support_conversations(free_user_id) WHERE store_type = 'free' AND free_user_id IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS idx_support_conv_vip_req_token
    ON support_conversations(vip_request_token_hash) WHERE store_type = 'vip_request' AND vip_request_token_hash IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_support_conv_store_unread
    ON support_conversations(store_type, unread_for_admin, last_message_at DESC, id DESC);
  CREATE INDEX IF NOT EXISTS idx_support_conv_user
    ON support_conversations(user_id);
  CREATE INDEX IF NOT EXISTS idx_support_conv_free_user
    ON support_conversations(free_user_id);

  CREATE TABLE IF NOT EXISTS support_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id INTEGER NOT NULL REFERENCES support_conversations(id) ON DELETE CASCADE,
    store_type TEXT NOT NULL DEFAULT 'vip' CHECK(store_type IN ('vip', 'free', 'vip_request')),
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    free_user_id INTEGER REFERENCES free_store_users(id) ON DELETE CASCADE,
    sender_role TEXT NOT NULL CHECK(sender_role IN ('user', 'admin')),
    original_text TEXT NOT NULL,
    original_lang TEXT,
    translated_text TEXT,
    translated_lang TEXT,
    translation_status TEXT NOT NULL DEFAULT 'none'
      CHECK(translation_status IN ('translated', 'identical', 'skipped', 'failed', 'none')),
    is_read_by_admin INTEGER NOT NULL DEFAULT 0,
    is_read_by_user INTEGER NOT NULL DEFAULT 0,
    deleted_by_user INTEGER NOT NULL DEFAULT 0,
    deleted_by_admin INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_support_msg_conv
    ON support_messages(conversation_id, id ASC);
  CREATE INDEX IF NOT EXISTS idx_support_msg_user
    ON support_messages(user_id, id ASC);
  CREATE INDEX IF NOT EXISTS idx_support_msg_free_user
    ON support_messages(free_user_id, id ASC);
`;

export function ensureSupportTables(dbParam?: Database.Database): void {
  const db = dbParam || getDb();

  const existingTable = db
    .prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name = 'support_conversations'")
    .get() as { name: string; sql?: string } | undefined;

  if (!existingTable) {
    db.exec(CREATE_SUPPORT_SCHEMA_SQL);
    return;
  }

  const convCols = db.prepare('PRAGMA table_info(support_conversations)').all() as {
    name: string;
    notnull: number;
  }[];
  const hasStoreType = convCols.some((c) => c.name === 'store_type');
  const hasFreeUserId = convCols.some((c) => c.name === 'free_user_id');
  const hasVipReqToken = convCols.some((c) => c.name === 'vip_request_token_hash');
  const supportsVipRequestCheck = Boolean(existingTable.sql && existingTable.sql.includes("'vip_request'"));
  const userIdCol = convCols.find((c) => c.name === 'user_id');
  const needsRebuild =
    !hasStoreType ||
    !hasFreeUserId ||
    !hasVipReqToken ||
    !supportsVipRequestCheck ||
    Boolean(userIdCol && userIdCol.notnull === 1);

  if (needsRebuild) {
    const prevFk = Number(db.pragma('foreign_keys', { simple: true }) || 0);
    db.pragma('foreign_keys = OFF');
    try {
      const msgColsOld = db.prepare('PRAGMA table_info(support_messages)').all() as { name: string }[];
      const hasHiddenUser = convCols.some((c) => c.name === 'hidden_for_user');
      const hasHiddenAdmin = convCols.some((c) => c.name === 'hidden_for_admin');
      const hasReqTg = convCols.some((c) => c.name === 'requester_telegram_username');
      const hasMsgDeletedUser = msgColsOld.some((c) => c.name === 'deleted_by_user');
      const hasMsgDeletedAdmin = msgColsOld.some((c) => c.name === 'deleted_by_admin');

      const migrateTx = db.transaction(() => {
        db.exec(`
          DROP INDEX IF EXISTS idx_support_conv_admin_unread;
          DROP INDEX IF EXISTS idx_support_conv_vip_uid;
          DROP INDEX IF EXISTS idx_support_conv_free_uid;
          DROP INDEX IF EXISTS idx_support_conv_vip_req_token;
          DROP INDEX IF EXISTS idx_support_conv_store_unread;
          DROP INDEX IF EXISTS idx_support_conv_user;
          DROP INDEX IF EXISTS idx_support_conv_free_user;
          DROP INDEX IF EXISTS idx_support_msg_conv;
          DROP INDEX IF EXISTS idx_support_msg_user;
          DROP INDEX IF EXISTS idx_support_msg_free_user;

          ALTER TABLE support_conversations RENAME TO support_conversations_legacy;
          ALTER TABLE support_messages RENAME TO support_messages_legacy;
        `);

        db.exec(CREATE_SUPPORT_SCHEMA_SQL);

        db.exec(`
          INSERT INTO support_conversations (
            id, store_type, user_id, free_user_id, vip_request_token_hash, requester_telegram_username,
            preferred_lang, last_message_preview, last_message_at, unread_for_admin, unread_for_user,
            hidden_for_user, hidden_for_admin, created_at, updated_at
          )
          SELECT
            id,
            ${hasStoreType ? "CASE WHEN store_type IN ('vip', 'free', 'vip_request') THEN store_type ELSE 'vip' END" : "'vip'"},
            user_id,
            ${hasFreeUserId ? 'free_user_id' : 'NULL'},
            ${hasVipReqToken ? 'vip_request_token_hash' : 'NULL'},
            ${hasReqTg ? "COALESCE(requester_telegram_username, '')" : "''"},
            CASE WHEN preferred_lang IN ('ar', 'en', 'ru') THEN preferred_lang ELSE 'en' END,
            COALESCE(last_message_preview, ''),
            last_message_at,
            COALESCE(unread_for_admin, 0),
            COALESCE(unread_for_user, 0),
            ${hasHiddenUser ? 'COALESCE(hidden_for_user, 0)' : '0'},
            ${hasHiddenAdmin ? 'COALESCE(hidden_for_admin, 0)' : '0'},
            COALESCE(created_at, CURRENT_TIMESTAMP),
            COALESCE(updated_at, CURRENT_TIMESTAMP)
          FROM support_conversations_legacy;

          INSERT INTO support_messages (
            id, conversation_id, store_type, user_id, free_user_id, sender_role,
            original_text, original_lang, translated_text, translated_lang, translation_status,
            is_read_by_admin, is_read_by_user, deleted_by_user, deleted_by_admin, created_at
          )
          SELECT
            id, conversation_id,
            ${hasStoreType ? "CASE WHEN store_type IN ('vip', 'free', 'vip_request') THEN store_type ELSE 'vip' END" : "'vip'"},
            user_id,
            ${hasFreeUserId ? 'free_user_id' : 'NULL'},
            sender_role,
            original_text, original_lang, translated_text, translated_lang,
            COALESCE(translation_status, 'none'),
            COALESCE(is_read_by_admin, 0),
            COALESCE(is_read_by_user, 0),
            ${hasMsgDeletedUser ? 'COALESCE(deleted_by_user, 0)' : '0'},
            ${hasMsgDeletedAdmin ? 'COALESCE(deleted_by_admin, 0)' : '0'},
            COALESCE(created_at, CURRENT_TIMESTAMP)
          FROM support_messages_legacy;

          DROP TABLE support_messages_legacy;
          DROP TABLE support_conversations_legacy;
        `);
      });
      migrateTx();
    } finally {
      db.pragma(`foreign_keys = ${prevFk ? 'ON' : 'OFF'}`);
    }
    return;
  }

  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_support_conv_vip_uid
      ON support_conversations(user_id) WHERE store_type = 'vip' AND user_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_support_conv_free_uid
      ON support_conversations(free_user_id) WHERE store_type = 'free' AND free_user_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_support_conv_vip_req_token
      ON support_conversations(vip_request_token_hash) WHERE store_type = 'vip_request' AND vip_request_token_hash IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_support_conv_store_unread
      ON support_conversations(store_type, unread_for_admin, last_message_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_support_conv_free_user
      ON support_conversations(free_user_id);
    CREATE INDEX IF NOT EXISTS idx_support_msg_free_user
      ON support_messages(free_user_id, id ASC);
  `);
}

const CONV_SELECT_COLS = `
  id, store_type, user_id, free_user_id, vip_request_token_hash, requester_telegram_username, preferred_lang,
  last_message_preview, last_message_at, unread_for_admin, unread_for_user,
  hidden_for_user, hidden_for_admin, created_at, updated_at
`;

const MSG_SELECT_COLS = `
  id, conversation_id, store_type, user_id, free_user_id, sender_role,
  original_text, original_lang, translated_text, translated_lang, translation_status,
  is_read_by_admin, is_read_by_user, deleted_by_user, deleted_by_admin, created_at
`;

function findConversationByAccount(
  storeType: SupportStoreType,
  accountId: number,
  db: Database.Database
): SupportConversationRow | undefined {
  if (storeType === 'free') {
    return db
      .prepare(
        `SELECT ${CONV_SELECT_COLS}
         FROM support_conversations
         WHERE store_type = 'free' AND free_user_id = ?`
      )
      .get(accountId) as SupportConversationRow | undefined;
  }
  return db
    .prepare(
      `SELECT ${CONV_SELECT_COLS}
       FROM support_conversations
       WHERE store_type = 'vip' AND user_id = ?`
    )
    .get(accountId) as SupportConversationRow | undefined;
}

function findVipRequestConversationByTokenHash(
  tokenHash: string,
  db: Database.Database
): SupportConversationRow | undefined {
  if (!tokenHash) return undefined;
  return db
    .prepare(
      `SELECT ${CONV_SELECT_COLS}
       FROM support_conversations
       WHERE store_type = 'vip_request' AND vip_request_token_hash = ?`
    )
    .get(tokenHash) as SupportConversationRow | undefined;
}

function recomputeConversationState(conversationId: number, db: Database.Database): void {
  const latestAdminVisible = db
    .prepare(
      `SELECT original_text, translated_text, created_at
       FROM support_messages
       WHERE conversation_id = ? AND deleted_by_admin = 0
       ORDER BY id DESC
       LIMIT 1`
    )
    .get(conversationId) as
    | { original_text: string; translated_text: string | null; created_at: string }
    | undefined;

  const unreadAdmin = (
    db
      .prepare(
        `SELECT COUNT(*) AS c
         FROM support_messages
         WHERE conversation_id = ? AND sender_role = 'user' AND is_read_by_admin = 0 AND deleted_by_admin = 0`
      )
      .get(conversationId) as { c: number }
  ).c;

  const unreadUser = (
    db
      .prepare(
        `SELECT COUNT(*) AS c
         FROM support_messages
         WHERE conversation_id = ? AND sender_role = 'admin' AND is_read_by_user = 0 AND deleted_by_user = 0`
      )
      .get(conversationId) as { c: number }
  ).c;

  const userVisibleCount = (
    db
      .prepare(
        `SELECT COUNT(*) AS c
         FROM support_messages
         WHERE conversation_id = ? AND deleted_by_user = 0`
      )
      .get(conversationId) as { c: number }
  ).c;

  const adminVisibleCount = (
    db
      .prepare(
        `SELECT COUNT(*) AS c
         FROM support_messages
         WHERE conversation_id = ? AND deleted_by_admin = 0`
      )
      .get(conversationId) as { c: number }
  ).c;

  const preview = latestAdminVisible
    ? (latestAdminVisible.translated_text || latestAdminVisible.original_text)
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 120)
    : '';

  db.prepare(
    `UPDATE support_conversations
     SET last_message_preview = ?,
         last_message_at = ?,
         unread_for_admin = ?,
         unread_for_user = ?,
         hidden_for_admin = CASE WHEN ? = 0 THEN 1 ELSE hidden_for_admin END,
         hidden_for_user = CASE WHEN ? = 0 THEN 1 ELSE hidden_for_user END,
         updated_at = ?
     WHERE id = ?`
  ).run(
    preview,
    latestAdminVisible ? latestAdminVisible.created_at : null,
    unreadAdmin,
    unreadUser,
    adminVisibleCount,
    userVisibleCount,
    new Date().toISOString(),
    conversationId
  );
}

export function getOrCreateConversationForAccount(
  storeType: SupportStoreType,
  accountId: number,
  preferredLang?: SupportLang,
  dbParam?: Database.Database
): SupportConversationRow {
  const db = dbParam || getDb();
  ensureSupportTables(db);
  const existing = findConversationByAccount(storeType, accountId, db);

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
       (store_type, user_id, free_user_id, preferred_lang, last_message_preview, last_message_at,
        unread_for_admin, unread_for_user, hidden_for_user, hidden_for_admin, created_at, updated_at)
       VALUES (?, ?, ?, ?, '', NULL, 0, 0, 0, 0, ?, ?)`
    )
    .run(
      storeType,
      storeType === 'vip' ? accountId : null,
      storeType === 'free' ? accountId : null,
      lang,
      now,
      now
    );

  return db
    .prepare(`SELECT ${CONV_SELECT_COLS} FROM support_conversations WHERE id = ?`)
    .get(Number(inserted.lastInsertRowid)) as SupportConversationRow;
}

export function getOrCreateConversationForUser(
  userId: number,
  preferredLang?: SupportLang,
  dbParam?: Database.Database
): SupportConversationRow {
  return getOrCreateConversationForAccount('vip', userId, preferredLang, dbParam);
}

export function getUserSupportThread(
  accountId: number,
  preferredLang?: SupportLang,
  dbParam?: Database.Database,
  storeType: SupportStoreType = 'vip'
): {
  conversation: SupportConversationRow | null;
  messages: SupportMessageRow[];
} {
  const db = dbParam || getDb();
  ensureSupportTables(db);

  const conv = findConversationByAccount(storeType, accountId, db);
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

  const messages =
    storeType === 'free'
      ? (db
          .prepare(
            `SELECT ${MSG_SELECT_COLS}
             FROM support_messages
             WHERE conversation_id = ? AND store_type = 'free' AND free_user_id = ? AND deleted_by_user = 0
             ORDER BY id ASC
             LIMIT 300`
          )
          .all(conv.id, accountId) as SupportMessageRow[])
      : (db
          .prepare(
            `SELECT ${MSG_SELECT_COLS}
             FROM support_messages
             WHERE conversation_id = ? AND store_type = 'vip' AND user_id = ? AND deleted_by_user = 0
             ORDER BY id ASC
             LIMIT 300`
          )
          .all(conv.id, accountId) as SupportMessageRow[]);

  return {
    conversation: {
      ...conv,
      unread_for_user: messages.filter((m) => m.sender_role === 'admin' && m.is_read_by_user === 0)
        .length,
    },
    messages,
  };
}

export function createSupportMessage(
  params: {
    storeType?: SupportStoreType;
    conversationId?: number | null;
    userId?: number | null;
    freeUserId?: number | null;
    vipRequestTokenHash?: string | null;
    requesterTelegramUsername?: string;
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

  const storeType: SupportStoreType =
    params.storeType === 'vip_request'
      ? 'vip_request'
      : params.storeType === 'free' || (params.freeUserId && !params.userId)
      ? 'free'
      : 'vip';

  const now = new Date().toISOString();
  const previewBase = (params.translatedText || params.originalText).replace(/\s+/g, ' ').trim();
  const preview = previewBase.slice(0, 120);

  if (storeType === 'vip_request') {
    const tx = db.transaction(() => {
      let conv: SupportConversationRow | undefined;
      if (params.conversationId && Number.isInteger(params.conversationId) && params.conversationId > 0) {
        conv = db
          .prepare(`SELECT ${CONV_SELECT_COLS} FROM support_conversations WHERE id = ? AND store_type = 'vip_request'`)
          .get(params.conversationId) as SupportConversationRow | undefined;
      } else if (params.vipRequestTokenHash) {
        conv = findVipRequestConversationByTokenHash(params.vipRequestTokenHash, db);
      }

      const cleanTg = (params.requesterTelegramUsername || '').trim();
      if (!conv) {
        if (!params.vipRequestTokenHash) {
          throw new Error('VIP code request session token hash is required.');
        }
        const insertedConv = db
          .prepare(
            `INSERT INTO support_conversations
             (store_type, user_id, free_user_id, vip_request_token_hash, requester_telegram_username,
              preferred_lang, last_message_preview, last_message_at, unread_for_admin, unread_for_user,
              hidden_for_user, hidden_for_admin, created_at, updated_at)
             VALUES ('vip_request', NULL, NULL, ?, ?, ?, '', NULL, 0, 0, 0, 0, ?, ?)`
          )
          .run(params.vipRequestTokenHash, cleanTg, params.preferredLang || 'en', now, now);
        conv = db
          .prepare(`SELECT ${CONV_SELECT_COLS} FROM support_conversations WHERE id = ?`)
          .get(Number(insertedConv.lastInsertRowid)) as SupportConversationRow;
      } else {
        const nextTg = cleanTg || conv.requester_telegram_username;
        const nextLang = params.preferredLang || conv.preferred_lang;
        if (nextTg !== conv.requester_telegram_username || nextLang !== conv.preferred_lang) {
          db.prepare(
            `UPDATE support_conversations
             SET requester_telegram_username = ?, preferred_lang = ?, updated_at = ?
             WHERE id = ?`
          ).run(nextTg, nextLang, now, conv.id);
        }
      }

      const isFromUser = params.senderRole === 'user';
      const insertedMsg = db
        .prepare(
          `INSERT INTO support_messages
           (conversation_id, store_type, user_id, free_user_id, sender_role, original_text, original_lang,
            translated_text, translated_lang, translation_status,
            is_read_by_admin, is_read_by_user, deleted_by_user, deleted_by_admin, created_at)
           VALUES (?, 'vip_request', NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)`
        )
        .run(
          conv.id,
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
             hidden_for_user = 0,
             hidden_for_admin = 0,
             unread_for_admin = CASE WHEN ? = 'user' THEN unread_for_admin + 1 ELSE unread_for_admin END,
             unread_for_user = CASE WHEN ? = 'admin' THEN unread_for_user + 1 ELSE unread_for_user END
         WHERE id = ?`
      ).run(preview, now, now, params.senderRole, params.senderRole, conv.id);

      const updatedConv = db
        .prepare(`SELECT ${CONV_SELECT_COLS} FROM support_conversations WHERE id = ?`)
        .get(conv.id) as SupportConversationRow;
      const message = db
        .prepare(`SELECT ${MSG_SELECT_COLS} FROM support_messages WHERE id = ?`)
        .get(Number(insertedMsg.lastInsertRowid)) as SupportMessageRow;

      return { conversation: updatedConv, message };
    });
    return tx();
  }

  const accountId = storeType === 'free' ? Number(params.freeUserId || 0) : Number(params.userId || 0);
  if (!Number.isInteger(accountId) || accountId <= 0) {
    throw new Error(`Valid ${storeType} account ID is required to create a support message.`);
  }

  const tx = db.transaction(() => {
    const conv = getOrCreateConversationForAccount(storeType, accountId, params.preferredLang, db);
    const isFromUser = params.senderRole === 'user';

    const inserted = db
      .prepare(
        `INSERT INTO support_messages
         (conversation_id, store_type, user_id, free_user_id, sender_role, original_text, original_lang,
          translated_text, translated_lang, translation_status,
          is_read_by_admin, is_read_by_user, deleted_by_user, deleted_by_admin, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)`
      )
      .run(
        conv.id,
        storeType,
        storeType === 'vip' ? accountId : null,
        storeType === 'free' ? accountId : null,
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
           hidden_for_user = 0,
           hidden_for_admin = 0,
           unread_for_admin = CASE WHEN ? = 'user' THEN unread_for_admin + 1 ELSE unread_for_admin END,
           unread_for_user = CASE WHEN ? = 'admin' THEN unread_for_user + 1 ELSE unread_for_user END
       WHERE id = ?`
    ).run(preview, now, now, params.senderRole, params.senderRole, conv.id);

    const updatedConv = db
      .prepare(`SELECT ${CONV_SELECT_COLS} FROM support_conversations WHERE id = ?`)
      .get(conv.id) as SupportConversationRow;

    const message = db
      .prepare(`SELECT ${MSG_SELECT_COLS} FROM support_messages WHERE id = ?`)
      .get(Number(inserted.lastInsertRowid)) as SupportMessageRow;

    return { conversation: updatedConv, message };
  });

  return tx();
}

export function getVipRequestSupportThread(
  tokenHash: string,
  preferredLang?: SupportLang,
  dbParam?: Database.Database
): {
  conversation: SupportConversationRow | null;
  messages: SupportMessageRow[];
} {
  const db = dbParam || getDb();
  ensureSupportTables(db);
  const conv = findVipRequestConversationByTokenHash(tokenHash, db);
  if (!conv) {
    return { conversation: null, messages: [] };
  }

  if (preferredLang && preferredLang !== conv.preferred_lang) {
    const now = new Date().toISOString();
    db.prepare('UPDATE support_conversations SET preferred_lang = ?, updated_at = ? WHERE id = ?').run(
      preferredLang,
      now,
      conv.id
    );
    conv.preferred_lang = preferredLang;
    conv.updated_at = now;
  }

  const messages = db
    .prepare(
      `SELECT ${MSG_SELECT_COLS}
       FROM support_messages
       WHERE conversation_id = ? AND store_type = 'vip_request' AND deleted_by_user = 0
       ORDER BY id ASC
       LIMIT 300`
    )
    .all(conv.id) as SupportMessageRow[];

  return {
    conversation: {
      ...conv,
      unread_for_user: messages.filter((m) => m.sender_role === 'admin' && m.is_read_by_user === 0).length,
    },
    messages,
  };
}

export function markVipRequestConversationReadByUser(
  tokenHash: string,
  dbParam?: Database.Database
): void {
  const db = dbParam || getDb();
  ensureSupportTables(db);
  const conv = findVipRequestConversationByTokenHash(tokenHash, db);
  if (!conv) return;
  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE support_messages
       SET is_read_by_user = 1
       WHERE conversation_id = ? AND store_type = 'vip_request' AND sender_role = 'admin' AND is_read_by_user = 0`
    ).run(conv.id);
    db.prepare(
      'UPDATE support_conversations SET unread_for_user = 0 WHERE id = ? AND unread_for_user > 0'
    ).run(conv.id);
  });
  tx();
}

export function softDeleteVipRequestSupportMessages(
  tokenHash: string,
  messageIds: number[],
  dbParam?: Database.Database
): number {
  const db = dbParam || getDb();
  ensureSupportTables(db);
  const uniqueIds = Array.from(new Set(messageIds.filter((id) => Number.isInteger(id) && id > 0))).slice(0, 300);
  if (uniqueIds.length === 0) return 0;
  const conv = findVipRequestConversationByTokenHash(tokenHash, db);
  if (!conv) return 0;

  const placeholders = uniqueIds.map(() => '?').join(',');
  let deletedCount = 0;
  const tx = db.transaction(() => {
    const res = db
      .prepare(
        `UPDATE support_messages
         SET deleted_by_user = 1, is_read_by_user = 1
         WHERE id IN (${placeholders}) AND conversation_id = ? AND store_type = 'vip_request' AND deleted_by_user = 0`
      )
      .run(...uniqueIds, conv.id);
    deletedCount = res.changes;
    if (deletedCount > 0) {
      recomputeConversationState(conv.id, db);
    }
  });
  tx();
  return deletedCount;
}

export function hideVipRequestConversationForUser(
  tokenHash: string,
  dbParam?: Database.Database
): boolean {
  const db = dbParam || getDb();
  ensureSupportTables(db);
  const conv = findVipRequestConversationByTokenHash(tokenHash, db);
  if (!conv) return false;
  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE support_messages
       SET deleted_by_user = 1, is_read_by_user = 1
       WHERE conversation_id = ? AND store_type = 'vip_request'`
    ).run(conv.id);
    db.prepare(
      `UPDATE support_conversations
       SET hidden_for_user = 1, unread_for_user = 0, updated_at = ?
       WHERE id = ?`
    ).run(new Date().toISOString(), conv.id);
  });
  tx();
  return true;
}

export function markConversationReadByUser(
  accountId: number,
  dbParam?: Database.Database,
  storeType: SupportStoreType = 'vip'
): void {
  const db = dbParam || getDb();
  ensureSupportTables(db);
  const tx = db.transaction(() => {
    if (storeType === 'free') {
      db.prepare(
        `UPDATE support_messages
         SET is_read_by_user = 1
         WHERE store_type = 'free' AND free_user_id = ? AND sender_role = 'admin' AND is_read_by_user = 0`
      ).run(accountId);
      db.prepare(
        `UPDATE support_conversations
         SET unread_for_user = 0
         WHERE store_type = 'free' AND free_user_id = ? AND unread_for_user > 0`
      ).run(accountId);
    } else {
      db.prepare(
        `UPDATE support_messages
         SET is_read_by_user = 1
         WHERE store_type = 'vip' AND user_id = ? AND sender_role = 'admin' AND is_read_by_user = 0`
      ).run(accountId);
      db.prepare(
        `UPDATE support_conversations
         SET unread_for_user = 0
         WHERE store_type = 'vip' AND user_id = ? AND unread_for_user > 0`
      ).run(accountId);
    }
  });
  tx();
}

export function softDeleteUserSupportMessages(
  storeType: SupportStoreType,
  accountId: number,
  messageIds: number[],
  dbParam?: Database.Database
): number {
  const db = dbParam || getDb();
  ensureSupportTables(db);

  const uniqueIds = Array.from(
    new Set(messageIds.filter((id) => Number.isInteger(id) && id > 0))
  ).slice(0, 300);
  if (uniqueIds.length === 0) return 0;

  const conv = findConversationByAccount(storeType, accountId, db);
  if (!conv) return 0;

  const placeholders = uniqueIds.map(() => '?').join(',');
  let deletedCount = 0;

  const tx = db.transaction(() => {
    const ownerCol = storeType === 'free' ? 'free_user_id' : 'user_id';
    const result = db
      .prepare(
        `UPDATE support_messages
         SET deleted_by_user = 1, is_read_by_user = 1
         WHERE id IN (${placeholders})
           AND conversation_id = ?
           AND store_type = ?
           AND ${ownerCol} = ?
           AND deleted_by_user = 0`
      )
      .run(...uniqueIds, conv.id, storeType, accountId);

    deletedCount = result.changes;
    if (deletedCount > 0) {
      recomputeConversationState(conv.id, db);
    }
  });

  tx();
  return deletedCount;
}

export function hideSupportConversationForUser(
  storeType: SupportStoreType,
  accountId: number,
  dbParam?: Database.Database
): boolean {
  const db = dbParam || getDb();
  ensureSupportTables(db);
  const conv = findConversationByAccount(storeType, accountId, db);
  if (!conv) return false;

  const ownerCol = storeType === 'free' ? 'free_user_id' : 'user_id';
  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE support_messages
       SET deleted_by_user = 1, is_read_by_user = 1
       WHERE conversation_id = ? AND store_type = ? AND ${ownerCol} = ?`
    ).run(conv.id, storeType, accountId);

    db.prepare(
      `UPDATE support_conversations
       SET hidden_for_user = 1, unread_for_user = 0, updated_at = ?
       WHERE id = ?`
    ).run(new Date().toISOString(), conv.id);
  });

  tx();
  return true;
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
  dbParam?: Database.Database,
  storeType?: SupportStoreType
): AdminSupportConversationSummary[] {
  const db = dbParam || getDb();
  ensureSupportTables(db);

  const q = (search || '').trim();
  const like = q ? `%${q}%` : '';

  const results: AdminSupportConversationSummary[] = [];

  if (!storeType || storeType === 'vip') {
    const vipSql = `
      SELECT c.id, c.store_type, c.user_id, c.free_user_id, c.vip_request_token_hash, c.requester_telegram_username,
             c.preferred_lang, c.last_message_preview, c.last_message_at,
             c.unread_for_admin, c.unread_for_user,
             c.hidden_for_user, c.hidden_for_admin, c.created_at, c.updated_at,
             u.user_code, u.username, u.contact_type, u.contact_value,
             u.status AS user_status, u.account_stage
      FROM support_conversations c
      JOIN users u ON u.id = c.user_id
      WHERE c.store_type = 'vip'
        AND c.hidden_for_admin = 0
        AND EXISTS (
          SELECT 1 FROM support_messages m
          WHERE m.conversation_id = c.id AND m.deleted_by_admin = 0
        )
        ${
          q
            ? 'AND (u.user_code LIKE ? OR LOWER(u.username) LIKE LOWER(?) OR LOWER(u.contact_value) LIKE LOWER(?))'
            : ''
        }
    `;
    const rows = (
      q ? db.prepare(vipSql).all(like, like, like) : db.prepare(vipSql).all()
    ) as AdminSupportConversationSummary[];
    results.push(...rows);
  }

  if (!storeType || storeType === 'free') {
    const hasFreeUsersTable = Boolean(
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'free_store_users'")
        .get()
    );
    if (hasFreeUsersTable) {
      const freeSql = `
        SELECT c.id, c.store_type, c.user_id, c.free_user_id, c.vip_request_token_hash, c.requester_telegram_username,
               c.preferred_lang, c.last_message_preview, c.last_message_at,
               c.unread_for_admin, c.unread_for_user,
               c.hidden_for_user, c.hidden_for_admin, c.created_at, c.updated_at,
               f.user_code, f.username, f.contact_type, f.contact_value,
               f.status AS user_status, 'free' AS account_stage
        FROM support_conversations c
        JOIN free_store_users f ON f.id = c.free_user_id
        WHERE c.store_type = 'free'
          AND c.hidden_for_admin = 0
          AND EXISTS (
            SELECT 1 FROM support_messages m
            WHERE m.conversation_id = c.id AND m.deleted_by_admin = 0
          )
          ${
            q
              ? 'AND (f.user_code LIKE ? OR LOWER(f.username) LIKE LOWER(?) OR LOWER(f.contact_value) LIKE LOWER(?))'
              : ''
          }
      `;
      const rows = (
        q ? db.prepare(freeSql).all(like, like, like) : db.prepare(freeSql).all()
      ) as AdminSupportConversationSummary[];
      results.push(...rows);
    }
  }

  if (!storeType || storeType === 'vip_request') {
    const reqSql = `
      SELECT c.id, c.store_type, c.user_id, c.free_user_id, c.vip_request_token_hash, c.requester_telegram_username,
             c.preferred_lang, c.last_message_preview, c.last_message_at,
             c.unread_for_admin, c.unread_for_user,
             c.hidden_for_user, c.hidden_for_admin, c.created_at, c.updated_at,
             ('REQ-' || c.id) AS user_code,
             COALESCE(NULLIF(c.requester_telegram_username, ''), 'Telegram Visitor') AS username,
             'telegram' AS contact_type,
             COALESCE(NULLIF(c.requester_telegram_username, ''), 'Telegram') AS contact_value,
             'active' AS user_status,
             'vip_request' AS account_stage
      FROM support_conversations c
      WHERE c.store_type = 'vip_request'
        AND c.hidden_for_admin = 0
        AND EXISTS (
          SELECT 1 FROM support_messages m
          WHERE m.conversation_id = c.id AND m.deleted_by_admin = 0
        )
        ${
          q
            ? "AND (LOWER(c.requester_telegram_username) LIKE LOWER(?) OR ('REQ-' || c.id) LIKE ? OR LOWER(c.last_message_preview) LIKE LOWER(?))"
            : ''
        }
    `;
    const rows = (
      q ? db.prepare(reqSql).all(like, like, like) : db.prepare(reqSql).all()
    ) as AdminSupportConversationSummary[];
    results.push(...rows);
  }

  results.sort((a, b) => {
    const unreadDiff = (b.unread_for_admin > 0 ? 1 : 0) - (a.unread_for_admin > 0 ? 1 : 0);
    if (unreadDiff !== 0) return unreadDiff;
    const aTime = a.last_message_at || a.updated_at || '';
    const bTime = b.last_message_at || b.updated_at || '';
    if (bTime !== aTime) return bTime.localeCompare(aTime);
    return b.id - a.id;
  });

  return results.slice(0, 200);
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

  const baseConv = db
    .prepare(`SELECT ${CONV_SELECT_COLS} FROM support_conversations WHERE id = ?`)
    .get(conversationId) as SupportConversationRow | undefined;

  if (!baseConv || baseConv.hidden_for_admin === 1) {
    return { conversation: null, messages: [] };
  }

  let conv: AdminSupportConversationSummary | undefined;
  if (baseConv.store_type === 'free') {
    conv = db
      .prepare(
        `SELECT c.id, c.store_type, c.user_id, c.free_user_id, c.vip_request_token_hash, c.requester_telegram_username,
                c.preferred_lang, c.last_message_preview, c.last_message_at,
                c.unread_for_admin, c.unread_for_user,
                c.hidden_for_user, c.hidden_for_admin, c.created_at, c.updated_at,
                f.user_code, f.username, f.contact_type, f.contact_value,
                f.status AS user_status, 'free' AS account_stage
         FROM support_conversations c
         JOIN free_store_users f ON f.id = c.free_user_id
         WHERE c.id = ? AND c.store_type = 'free'`
      )
      .get(conversationId) as AdminSupportConversationSummary | undefined;
  } else if (baseConv.store_type === 'vip_request') {
    conv = db
      .prepare(
        `SELECT c.id, c.store_type, c.user_id, c.free_user_id, c.vip_request_token_hash, c.requester_telegram_username,
                c.preferred_lang, c.last_message_preview, c.last_message_at,
                c.unread_for_admin, c.unread_for_user,
                c.hidden_for_user, c.hidden_for_admin, c.created_at, c.updated_at,
                ('REQ-' || c.id) AS user_code,
                COALESCE(NULLIF(c.requester_telegram_username, ''), 'Telegram Visitor') AS username,
                'telegram' AS contact_type,
                COALESCE(NULLIF(c.requester_telegram_username, ''), 'Telegram') AS contact_value,
                'active' AS user_status,
                'vip_request' AS account_stage
         FROM support_conversations c
         WHERE c.id = ? AND c.store_type = 'vip_request'`
      )
      .get(conversationId) as AdminSupportConversationSummary | undefined;
  } else {
    conv = db
      .prepare(
        `SELECT c.id, c.store_type, c.user_id, c.free_user_id, c.vip_request_token_hash, c.requester_telegram_username,
                c.preferred_lang, c.last_message_preview, c.last_message_at,
                c.unread_for_admin, c.unread_for_user,
                c.hidden_for_user, c.hidden_for_admin, c.created_at, c.updated_at,
                u.user_code, u.username, u.contact_type, u.contact_value,
                u.status AS user_status, u.account_stage
         FROM support_conversations c
         JOIN users u ON u.id = c.user_id
         WHERE c.id = ? AND c.store_type = 'vip'`
      )
      .get(conversationId) as AdminSupportConversationSummary | undefined;
  }

  if (!conv) {
    return { conversation: null, messages: [] };
  }

  const messages = db
    .prepare(
      `SELECT ${MSG_SELECT_COLS}
       FROM support_messages
       WHERE conversation_id = ? AND deleted_by_admin = 0
       ORDER BY id ASC
       LIMIT 500`
    )
    .all(conversationId) as SupportMessageRow[];

  return { conversation: conv, messages };
}

export function getAdminSupportUnreadCounts(dbParam?: Database.Database): AdminSupportUnreadCounts {
  const db = dbParam || getDb();
  ensureSupportTables(db);
  const rows = db
    .prepare(
      `SELECT store_type, COALESCE(SUM(unread_for_admin), 0) AS cnt
       FROM support_conversations
       WHERE hidden_for_admin = 0
       GROUP BY store_type`
    )
    .all() as { store_type: SupportStoreType; cnt: number }[];

  let vipRequestUnread = 0;
  let vipUnread = 0;
  let freeUnread = 0;
  for (const r of rows) {
    if (r.store_type === 'vip_request') vipRequestUnread = Number(r.cnt || 0);
    else if (r.store_type === 'free') freeUnread = Number(r.cnt || 0);
    else vipUnread = Number(r.cnt || 0);
  }
  return {
    vipRequestUnread,
    vipUnread,
    freeUnread,
    totalUnread: vipRequestUnread + vipUnread + freeUnread,
  };
}

export function getTotalAdminUnreadSupportCount(dbParam?: Database.Database): number {
  return getAdminSupportUnreadCounts(dbParam).totalUnread;
}

export function deleteSupportMessageById(
  messageId: number,
  dbParam?: Database.Database
): boolean {
  const changed = deleteSupportMessagesByAdmin([messageId], dbParam);
  return changed > 0;
}

export function deleteSupportMessagesByAdmin(
  messageIds: number[],
  dbParam?: Database.Database
): number {
  const db = dbParam || getDb();
  ensureSupportTables(db);

  const uniqueIds = Array.from(
    new Set(messageIds.filter((id) => Number.isInteger(id) && id > 0))
  ).slice(0, 500);
  if (uniqueIds.length === 0) return 0;

  const placeholders = uniqueIds.map(() => '?').join(',');
  let deletedCount = 0;

  const tx = db.transaction(() => {
    const affectedConvs = db
      .prepare(
        `SELECT DISTINCT conversation_id
         FROM support_messages
         WHERE id IN (${placeholders}) AND deleted_by_admin = 0`
      )
      .all(...uniqueIds) as { conversation_id: number }[];

    if (affectedConvs.length === 0) return;

    const result = db
      .prepare(
        `UPDATE support_messages
         SET deleted_by_admin = 1, is_read_by_admin = 1
         WHERE id IN (${placeholders}) AND deleted_by_admin = 0`
      )
      .run(...uniqueIds);

    deletedCount = result.changes;
    for (const row of affectedConvs) {
      recomputeConversationState(row.conversation_id, db);
    }
  });

  tx();
  return deletedCount;
}

export function deleteSupportConversationById(
  conversationId: number,
  dbParam?: Database.Database
): boolean {
  const db = dbParam || getDb();
  ensureSupportTables(db);

  const conv = db
    .prepare('SELECT id, hidden_for_admin FROM support_conversations WHERE id = ?')
    .get(conversationId) as { id: number; hidden_for_admin: number } | undefined;
  if (!conv || conv.hidden_for_admin === 1) return false;

  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE support_messages
       SET deleted_by_admin = 1, is_read_by_admin = 1
       WHERE conversation_id = ?`
    ).run(conversationId);

    db.prepare(
      `UPDATE support_conversations
       SET hidden_for_admin = 1,
           unread_for_admin = 0,
           last_message_preview = '',
           last_message_at = NULL,
           updated_at = ?
       WHERE id = ?`
    ).run(new Date().toISOString(), conversationId);
  });

  tx();
  return true;
}
