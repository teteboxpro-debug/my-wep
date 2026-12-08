import type Database from 'better-sqlite3';
import { getDb } from './db.ts';
import { validateSafeUrl } from './security.ts';

export interface GetFreeSettingsRow {
  id: number;
  access_code: string;
  telegram_channel_url: string;
  free_storage_url: string;
  support_contact_url: string;
  request_access_enabled: number;
  entry_get_code_enabled: number;
  entry_get_code_url: string;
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

export interface CloudStorageButtonRow {
  slot: number;
  label: string;
  url: string;
  is_enabled: number;
  updated_at: string;
}

const initializedDbs = new WeakSet<Database.Database>();

function ensureColumn(
  db: Database.Database,
  table: string,
  column: string,
  definition: string
): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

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
      support_contact_url TEXT NOT NULL DEFAULT '',
      request_access_enabled INTEGER NOT NULL DEFAULT 1,
      entry_get_code_enabled INTEGER NOT NULL DEFAULT 0,
      entry_get_code_url TEXT NOT NULL DEFAULT '',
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

    CREATE TABLE IF NOT EXISTS get_free_cloud_buttons (
      slot INTEGER PRIMARY KEY CHECK (slot BETWEEN 1 AND 5),
      label TEXT NOT NULL DEFAULT '',
      url TEXT NOT NULL DEFAULT '',
      is_enabled INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Non-destructive upgrades for existing databases
  ensureColumn(db, 'get_free_settings', 'support_contact_url', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'get_free_settings', 'request_access_enabled', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn(db, 'get_free_settings', 'entry_get_code_enabled', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'get_free_settings', 'entry_get_code_url', "TEXT NOT NULL DEFAULT ''");

  // Seed default row id = 1 once without overwriting any saved admin configuration.
  // Reads existing telegram_link / support_link purely as initial default fallbacks if available.
  let initialTelegramUrl = 'https://t.me/eteboxvip';
  let initialSupportUrl = '';
  try {
    const existingTg = db
      .prepare(`SELECT value FROM settings WHERE key = 'telegram_link'`)
      .get() as { value?: string } | undefined;
    const safeExisting = existingTg?.value ? validateSafeUrl(existingTg.value, true) : null;
    if (safeExisting) {
      initialTelegramUrl = safeExisting;
    }

    const existingSup = db
      .prepare(`SELECT value FROM settings WHERE key = 'support_link'`)
      .get() as { value?: string } | undefined;
    const safeSup = existingSup?.value ? validateSafeUrl(existingSup.value, true) : null;
    if (safeSup) {
      initialSupportUrl = safeSup;
    }
  } catch {
    // Keep fallback if settings table is unavailable in an isolated unit test
  }

  db.prepare(
    `INSERT OR IGNORE INTO get_free_settings (id, access_code, telegram_channel_url, free_storage_url, support_contact_url, request_access_enabled, entry_get_code_enabled, entry_get_code_url)
     VALUES (1, '00000', ?, '', ?, 1, 0, '')`
  ).run(initialTelegramUrl, initialSupportUrl);

  // Seed 5 Cloud Storage slots non-destructively (reuse existing free_storage_url for Slot 1 if set)
  let initialCloudUrl = '';
  try {
    const gf = db
      .prepare('SELECT free_storage_url FROM get_free_settings WHERE id = 1')
      .get() as { free_storage_url?: string } | undefined;
    const safeCloud = gf?.free_storage_url ? validateSafeUrl(gf.free_storage_url, false) : null;
    if (safeCloud) {
      initialCloudUrl = safeCloud;
    }
  } catch {
    // ignore
  }

  const insertSlot = db.prepare(
    `INSERT OR IGNORE INTO get_free_cloud_buttons (slot, label, url, is_enabled)
     VALUES (?, ?, ?, ?)`
  );
  insertSlot.run(1, 'Cloud Storage 1', initialCloudUrl, initialCloudUrl ? 1 : 0);
  for (let slot = 2; slot <= 5; slot += 1) {
    insertSlot.run(slot, `Cloud Storage ${slot}`, '', 0);
  }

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
      `SELECT id, access_code, telegram_channel_url, free_storage_url,
              support_contact_url, request_access_enabled,
              entry_get_code_enabled, entry_get_code_url, updated_at
       FROM get_free_settings
       WHERE id = 1`
    )
    .get() as GetFreeSettingsRow | undefined;

  if (!row) {
    db.prepare(
      `INSERT OR IGNORE INTO get_free_settings (id, access_code, telegram_channel_url, free_storage_url, support_contact_url, request_access_enabled, entry_get_code_enabled, entry_get_code_url)
       VALUES (1, '00000', 'https://t.me/eteboxvip', '', '', 1, 0, '')`
    ).run();
    return db
      .prepare(
        `SELECT id, access_code, telegram_channel_url, free_storage_url,
                support_contact_url, request_access_enabled,
                entry_get_code_enabled, entry_get_code_url, updated_at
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
  support_contact_url?: string;
  request_access_enabled?: number;
  entry_get_code_enabled?: number;
  entry_get_code_url?: string;
}): GetFreeSettingsRow {
  const db = getGetFreeDb();
  const current = getGetFreeSettings();
  const nextSupportUrl =
    input.support_contact_url !== undefined
      ? input.support_contact_url
      : current.support_contact_url;
  const nextEnabled =
    input.request_access_enabled !== undefined
      ? input.request_access_enabled
        ? 1
        : 0
      : current.request_access_enabled;
  const nextEntryGetCodeEnabled =
    input.entry_get_code_enabled !== undefined
      ? input.entry_get_code_enabled
        ? 1
        : 0
      : current.entry_get_code_enabled;
  const nextEntryGetCodeUrl =
    input.entry_get_code_url !== undefined
      ? input.entry_get_code_url
      : current.entry_get_code_url;

  db.prepare(
    `UPDATE get_free_settings
     SET access_code = ?,
         telegram_channel_url = ?,
         free_storage_url = ?,
         support_contact_url = ?,
         request_access_enabled = ?,
         entry_get_code_enabled = ?,
         entry_get_code_url = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = 1`
  ).run(
    input.access_code,
    input.telegram_channel_url,
    input.free_storage_url,
    nextSupportUrl,
    nextEnabled,
    nextEntryGetCodeEnabled,
    nextEntryGetCodeUrl
  );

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

export function listCloudStorageButtons(includeDisabled = false): CloudStorageButtonRow[] {
  const db = getGetFreeDb();
  const rows = db
    .prepare(
      `SELECT slot, label, url, is_enabled, updated_at
       FROM get_free_cloud_buttons
       ${includeDisabled ? '' : 'WHERE is_enabled = 1'}
       ORDER BY slot ASC`
    )
    .all() as CloudStorageButtonRow[];

  if (includeDisabled) {
    return rows;
  }

  return rows.filter((row) => {
    const safe = validateSafeUrl(row.url, false);
    return Boolean(safe);
  });
}

export function updateCloudStorageButtons(
  buttons: Array<{ slot: number; label: string; url: string; is_enabled: number }>
): CloudStorageButtonRow[] {
  const db = getGetFreeDb();
  const upsert = db.prepare(
    `INSERT INTO get_free_cloud_buttons (slot, label, url, is_enabled, updated_at)
     VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(slot) DO UPDATE SET
       label = excluded.label,
       url = excluded.url,
       is_enabled = excluded.is_enabled,
       updated_at = CURRENT_TIMESTAMP`
  );
  const tx = db.transaction(() => {
    for (const btn of buttons) {
      upsert.run(btn.slot, btn.label, btn.url, btn.is_enabled ? 1 : 0);
    }
  });
  tx();
  return listCloudStorageButtons(true);
}

