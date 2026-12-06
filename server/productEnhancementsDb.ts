import type Database from 'better-sqlite3';
import { getDb } from './db.ts';
import { decryptSecret, encryptSecret } from './security.ts';

export interface ProductSampleImageRow {
  id: number;
  file_id: number;
  slot_index: number;
  filename: string;
  created_at: string;
}

const initializedDbs = new WeakSet<Database.Database>();

/**
 * Safe, additive database setup for:
 * - Feature 2: Up to 3 sample images per product (product_sample_images)
 * - Feature 3: Protected storage of exact admin-entered product access codes (product_access_codes)
 *
 * Preserves 100% of existing files, sample images, and download_code_hash records.
 */
export function ensureProductEnhancementTables(db: Database.Database): void {
  if (initializedDbs.has(db)) {
    return;
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS product_sample_images (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
      slot_index INTEGER NOT NULL CHECK(slot_index IN (1, 2, 3)),
      filename TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(file_id, slot_index)
    );
    CREATE INDEX IF NOT EXISTS idx_product_sample_images_file
      ON product_sample_images(file_id, slot_index);

    CREATE TABLE IF NOT EXISTS product_access_codes (
      file_id INTEGER PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,
      code_enc TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  initializedDbs.add(db);
}

export function getEnhancedProductDb(): Database.Database {
  const db = getDb();
  ensureProductEnhancementTables(db);
  return db;
}

// ============================================================
// FEATURE 2 — UP TO 3 SAMPLE IMAGES PER PRODUCT
// ============================================================

/**
 * Returns all sample images (slots 1..3) for a product.
 * Backward compatible: if no rows exist in product_sample_images yet,
 * falls back cleanly to legacy files.image_url as slot 1.
 */
export function getProductSampleImages(
  db: Database.Database,
  fileId: number
): { slot: number; filename: string }[] {
  ensureProductEnhancementTables(db);

  const rows = db
    .prepare(
      `SELECT slot_index, filename
       FROM product_sample_images
       WHERE file_id = ?
       ORDER BY slot_index ASC`
    )
    .all(fileId) as { slot_index: number; filename: string }[];

  if (rows.length > 0) {
    return rows.map((r) => ({ slot: r.slot_index, filename: r.filename }));
  }

  const legacy = db
    .prepare('SELECT image_url FROM files WHERE id = ?')
    .get(fileId) as { image_url: string | null } | undefined;

  if (legacy?.image_url && legacy.image_url.trim()) {
    return [{ slot: 1, filename: legacy.image_url.trim() }];
  }

  return [];
}

/**
 * Lazily seeds slot 1 from files.image_url into product_sample_images if needed
 * before performing per-slot updates/deletes so existing images are always preserved.
 */
export function ensureLegacySampleMigrated(db: Database.Database, fileId: number): void {
  ensureProductEnhancementTables(db);

  const countRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM product_sample_images WHERE file_id = ?')
    .get(fileId) as { cnt: number };

  if (countRow.cnt > 0) return;

  const legacy = db
    .prepare('SELECT image_url FROM files WHERE id = ?')
    .get(fileId) as { image_url: string | null } | undefined;

  if (legacy?.image_url && legacy.image_url.trim()) {
    db.prepare(
      `INSERT OR IGNORE INTO product_sample_images (file_id, slot_index, filename)
       VALUES (?, 1, ?)`
    ).run(fileId, legacy.image_url.trim());
  }
}

/**
 * Keeps files.image_url synchronized with the first remaining sample image slot
 * (or NULL if no sample images remain) so all existing store/admin queries work seamlessly.
 */
export function syncPrimarySampleImage(db: Database.Database, fileId: number): void {
  ensureProductEnhancementTables(db);
  const first = db
    .prepare(
      `SELECT filename FROM product_sample_images
       WHERE file_id = ?
       ORDER BY slot_index ASC
       LIMIT 1`
    )
    .get(fileId) as { filename: string } | undefined;

  db.prepare('UPDATE files SET image_url = ? WHERE id = ?').run(
    first ? first.filename : null,
    fileId
  );
}

/**
 * Sets/replaces one specific sample image slot (1, 2, or 3) without affecting other slots.
 * Returns the previous filename in that slot (if any) so the caller can clean it up if unreferenced.
 */
export function setProductSampleImageSlot(
  db: Database.Database,
  fileId: number,
  slot: 1 | 2 | 3,
  filename: string
): { previousFilename: string | null } {
  ensureLegacySampleMigrated(db, fileId);

  const existing = db
    .prepare(
      'SELECT filename FROM product_sample_images WHERE file_id = ? AND slot_index = ?'
    )
    .get(fileId, slot) as { filename: string } | undefined;

  db.prepare(
    `INSERT INTO product_sample_images (file_id, slot_index, filename)
     VALUES (?, ?, ?)
     ON CONFLICT(file_id, slot_index) DO UPDATE SET
       filename = excluded.filename,
       created_at = CURRENT_TIMESTAMP`
  ).run(fileId, slot, filename);

  syncPrimarySampleImage(db, fileId);

  return { previousFilename: existing?.filename ?? null };
}

/**
 * Deletes one specific sample image slot without touching other slots or the product itself.
 */
export function deleteProductSampleImageSlot(
  db: Database.Database,
  fileId: number,
  slot: 1 | 2 | 3
): { deletedFilename: string | null; remainingSlots: number[] } {
  ensureLegacySampleMigrated(db, fileId);

  const existing = db
    .prepare(
      'SELECT filename FROM product_sample_images WHERE file_id = ? AND slot_index = ?'
    )
    .get(fileId, slot) as { filename: string } | undefined;

  db.prepare(
    'DELETE FROM product_sample_images WHERE file_id = ? AND slot_index = ?'
  ).run(fileId, slot);

  syncPrimarySampleImage(db, fileId);

  const remaining = getProductSampleImages(db, fileId).map((img) => img.slot);
  return { deletedFilename: existing?.filename ?? null, remainingSlots: remaining };
}

/**
 * Checks if a filename is still referenced by ANY product (either in files.image_url or product_sample_images).
 */
export function isSampleFilenameReferenced(db: Database.Database, filename: string): boolean {
  ensureProductEnhancementTables(db);
  const inFiles = (
    db.prepare('SELECT COUNT(*) AS c FROM files WHERE image_url = ?').get(filename) as {
      c: number;
    }
  ).c;
  if (inFiles > 0) return true;

  const inSamples = (
    db
      .prepare('SELECT COUNT(*) AS c FROM product_sample_images WHERE filename = ?')
      .get(filename) as { c: number }
  ).c;
  return inSamples > 0;
}

/**
 * Returns a map of fileId -> sorted slot array (e.g. { 1: [1, 2] }) for efficient bulk listing.
 */
export function getSampleSlotsMap(db: Database.Database): Map<number, number[]> {
  ensureProductEnhancementTables(db);
  const map = new Map<number, number[]>();

  const rows = db
    .prepare(
      `SELECT file_id, slot_index
       FROM product_sample_images
       ORDER BY file_id ASC, slot_index ASC`
    )
    .all() as { file_id: number; slot_index: number }[];

  for (const r of rows) {
    const arr = map.get(r.file_id) || [];
    arr.push(r.slot_index);
    map.set(r.file_id, arr);
  }

  // Backward compatibility: include legacy files.image_url when no rows exist in product_sample_images
  const legacyFiles = db
    .prepare("SELECT id FROM files WHERE image_url IS NOT NULL AND image_url != ''")
    .all() as { id: number }[];

  for (const f of legacyFiles) {
    if (!map.has(f.id)) {
      map.set(f.id, [1]);
    }
  }

  return map;
}

// ============================================================
// FEATURE 3 — EXACT ADMIN-ENTERED PRODUCT ACCESS CODE STORAGE
// ============================================================

/**
 * Saves the exact administrator-entered product access code encrypted at rest.
 * Never exposed in public/unpurchased APIs — retrieved ONLY after verified balance purchase.
 */
export function saveProductAdminAccessCode(
  db: Database.Database,
  fileId: number,
  rawAdminCode: string
): void {
  ensureProductEnhancementTables(db);
  const cleanCode = rawAdminCode.trim();
  if (!cleanCode) return;
  const encrypted = encryptSecret(cleanCode);
  db.prepare(
    `INSERT INTO product_access_codes (file_id, code_enc, updated_at)
     VALUES (?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(file_id) DO UPDATE SET
       code_enc = excluded.code_enc,
       updated_at = CURRENT_TIMESTAMP`
  ).run(fileId, encrypted);
}

/**
 * Retrieves the exact administrator-entered product access code for a product.
 * Must ONLY be called on the backend for verified purchase delivery or admin management.
 */
export function getProductAdminAccessCode(
  db: Database.Database,
  fileId: number
): string | null {
  ensureProductEnhancementTables(db);
  const row = db
    .prepare('SELECT code_enc FROM product_access_codes WHERE file_id = ?')
    .get(fileId) as { code_enc: string } | undefined;

  if (!row?.code_enc) return null;
  return decryptSecret(row.code_enc);
}

export function hasStoredAdminAccessCode(db: Database.Database, fileId: number): boolean {
  ensureProductEnhancementTables(db);
  const row = db
    .prepare('SELECT file_id FROM product_access_codes WHERE file_id = ?')
    .get(fileId);
  return Boolean(row);
}
