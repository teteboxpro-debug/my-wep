import type Database from 'better-sqlite3';
import { getDb } from './db.ts';
import { validateSafeUrl } from './security.ts';

export interface GetFreeSettingsRow {
  id: number;
  access_code: string;
  telegram_channel_url: string;
  free_storage_url: string;
  updated_at: string;
}

export interface GetFreeVideoCodeRow {
  id: number;
  code: string;
  video_url: string;
  is_active: number;
  created_at: string;
  updated_at: string;
}

const initializedDbs = new WeakSet<Database.Database>();

/**
 * Ensures the independent GET FREE tables exist without touching, modifying,
 * or resetting any existing tables or records in the database.
 */
export function ensureGetFreeTables(db: Database.Database): void {
  if (initializedDbs.has(db)) {
    return;
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS get_free_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      access_code TEXT NOT NULL DEFAULT '00000',
      telegram_channel_url TEXT NOT NULL DEFAULT '',
      free_storage_url TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS get_free_video_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      video_url TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_get_free_video_codes_lower
      ON get_free_video_codes(LOWER(code));
  `);

  // Seed default row id = 1 once without overwriting any saved admin configuration.
  // Reads existing telegram_link purely as an initial default fallback if available.
  let initialTelegramUrl = 'https://t.me/eteboxvip';
  try {
    const existingTg = db
      .prepare(`SELECT value FROM settings WHERE key = 'telegram_link'`)
      .get() as { value?: string } | undefined;
    const safeExisting = existingTg?.value ? validateSafeUrl(existingTg.value, true) : null;
    if (safeExisting) {
      initialTelegramUrl = safeExisting;
    }
  } catch {
    // Keep fallback if settings table is unavailable in an isolated unit test
  }

  db.prepare(
    `INSERT OR IGNORE INTO get_free_settings (id, access_code, telegram_channel_url, free_storage_url)
     VALUES (1, '00000', ?, '')`
  ).run(initialTelegramUrl);

  initializedDbs.add(db);
}

function getGetFreeDb(): Database.Database {
  const db = getDb();
  ensureGetFreeTables(db);
  return db;
}

export function getGetFreeSettings(): GetFreeSettingsRow {
  const db = getGetFreeDb();
  const row = db
    .prepare(
      `SELECT id, access_code, telegram_channel_url, free_storage_url, updated_at
       FROM get_free_settings
       WHERE id = 1`
    )
    .get() as GetFreeSettingsRow | undefined;

  if (!row) {
    db.prepare(
      `INSERT OR IGNORE INTO get_free_settings (id, access_code, telegram_channel_url, free_storage_url)
       VALUES (1, '00000', 'https://t.me/eteboxvip', '')`
    ).run();
    return db
      .prepare(
        `SELECT id, access_code, telegram_channel_url, free_storage_url, updated_at
         FROM get_free_settings
         WHERE id = 1`
      )
      .get() as GetFreeSettingsRow;
  }

  return row;
}

export function updateGetFreeSettings(input: {
  access_code: string;
  telegram_channel_url: string;
  free_storage_url: string;
}): GetFreeSettingsRow {
  const db = getGetFreeDb();
  db.prepare(
    `UPDATE get_free_settings
     SET access_code = ?,
         telegram_channel_url = ?,
         free_storage_url = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = 1`
  ).run(input.access_code, input.telegram_channel_url, input.free_storage_url);

  return getGetFreeSettings();
}

export function listGetFreeVideoCodes(): GetFreeVideoCodeRow[] {
  const db = getGetFreeDb();
  return db
    .prepare(
      `SELECT id, code, video_url, is_active, created_at, updated_at
       FROM get_free_video_codes
       ORDER BY id DESC`
    )
    .all() as GetFreeVideoCodeRow[];
}

export function findGetFreeVideoCodeByCode(code: string): GetFreeVideoCodeRow | undefined {
  const db = getGetFreeDb();
  return db
    .prepare(
      `SELECT id, code, video_url, is_active, created_at, updated_at
       FROM get_free_video_codes
       WHERE LOWER(code) = LOWER(?)`
    )
    .get(code) as GetFreeVideoCodeRow | undefined;
}

export function findGetFreeVideoCodeById(id: number): GetFreeVideoCodeRow | undefined {
  const db = getGetFreeDb();
  return db
    .prepare(
      `SELECT id, code, video_url, is_active, created_at, updated_at
       FROM get_free_video_codes
       WHERE id = ?`
    )
    .get(id) as GetFreeVideoCodeRow | undefined;
}

export function createGetFreeVideoCode(input: {
  code: string;
  video_url: string;
  is_active: number;
}): GetFreeVideoCodeRow {
  const db = getGetFreeDb();
  const info = db
    .prepare(
      `INSERT INTO get_free_video_codes (code, video_url, is_active)
       VALUES (?, ?, ?)`
    )
    .run(input.code, input.video_url, input.is_active ? 1 : 0);

  return findGetFreeVideoCodeById(Number(info.lastInsertRowid))!;
}

export function updateGetFreeVideoCode(
  id: number,
  input: {
    code: string;
    video_url: string;
    is_active: number;
  }
): GetFreeVideoCodeRow | undefined {
  const db = getGetFreeDb();
  db.prepare(
    `UPDATE get_free_video_codes
     SET code = ?,
         video_url = ?,
         is_active = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`
  ).run(input.code, input.video_url, input.is_active ? 1 : 0, id);

  return findGetFreeVideoCodeById(id);
}

export function toggleGetFreeVideoCode(id: number): GetFreeVideoCodeRow | undefined {
  const db = getGetFreeDb();
  const existing = findGetFreeVideoCodeById(id);
  if (!existing) return undefined;

  const nextActive = existing.is_active === 1 ? 0 : 1;
  db.prepare(
    `UPDATE get_free_video_codes
     SET is_active = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`
  ).run(nextActive, id);

  return findGetFreeVideoCodeById(id);
}

export function deleteGetFreeVideoCode(id: number): boolean {
  const db = getGetFreeDb();
  const info = db.prepare(`DELETE FROM get_free_video_codes WHERE id = ?`).run(id);
  return info.changes > 0;
}
