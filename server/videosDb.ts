import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type Database from 'better-sqlite3';
import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { getDb } from './db.ts';

export type VideoStoreCategory = 'vip-store' | 'free-store' | 'points-store';
export type VideoEntityType = 'vip_file' | 'free_video_code' | 'points_product';
export type DeliveryMode = 'link' | 'video' | 'both';
export type PreferredDelivery = 'video' | 'link';

export const VIP_STORE_VIDEO_MAX_BYTES = 500 * 1024 * 1024; // 500 MB
export const FREE_STORE_VIDEO_MAX_BYTES = 100 * 1024 * 1024; // 100 MB
export const POINTS_STORE_VIDEO_MAX_BYTES = 100 * 1024 * 1024; // 100 MB

export const STORE_VIDEO_MAX_BYTES: Record<VideoStoreCategory, number> = {
  'vip-store': VIP_STORE_VIDEO_MAX_BYTES,
  'free-store': FREE_STORE_VIDEO_MAX_BYTES,
  'points-store': POINTS_STORE_VIDEO_MAX_BYTES,
};

export const STORE_VIDEO_MAX_MB: Record<VideoStoreCategory, number> = {
  'vip-store': 500,
  'free-store': 100,
  'points-store': 100,
};

export const VIDEO_STORAGE_ROOT = path.resolve(
  process.cwd(),
  process.env.VIDEO_STORAGE_PATH || './storage/videos'
);

export const VIDEO_TMP_DIR = path.resolve(VIDEO_STORAGE_ROOT, '_tmp');

export const STORE_VIDEO_DIRS: Record<VideoStoreCategory, string> = {
  'vip-store': path.resolve(VIDEO_STORAGE_ROOT, 'vip-store'),
  'free-store': path.resolve(VIDEO_STORAGE_ROOT, 'free-store'),
  'points-store': path.resolve(VIDEO_STORAGE_ROOT, 'points-store'),
};

export type VideoUploadSource = 'PHONE' | 'MEGA' | 'VPS';

export interface VideoUsageRef {
  entityType: VideoEntityType;
  storeLabel: 'VIP STORE' | 'FREE STORE' | 'FREE VIDEOS';
  id: number;
  name: string;
}

export interface VideoRecord {
  id: number;
  store_category: VideoStoreCategory;
  associated_entity_type: VideoEntityType | null;
  associated_entity_id: number | null;
  original_display_name: string;
  storage_filename: string;
  storage_rel_path: string;
  file_size_bytes: number;
  mime_type: string;
  playback_enabled: number;
  download_enabled: number;
  preferred_delivery: PreferredDelivery;
  delivery_mode: DeliveryMode;
  upload_source?: VideoUploadSource;
  uploaded_at: string;
  updated_at: string;
}

export interface VideoPublicMeta {
  id: number;
  displayName: string;
  fileSizeBytes: number;
  mimeType: string;
  playbackEnabled: boolean;
  downloadEnabled: boolean;
}

export interface VideoAdminMeta {
  id: number;
  store_category: VideoStoreCategory;
  original_display_name: string;
  file_size_bytes: number;
  mime_type: string;
  playback_enabled: number;
  download_enabled: number;
  preferred_delivery: PreferredDelivery;
  delivery_mode: DeliveryMode;
  upload_source: VideoUploadSource;
  uploaded_at: string;
}

export interface VideoLibraryItem extends VideoAdminMeta {
  storage_rel_path: string;
  available: boolean;
  usage_count: number;
  linked_products: VideoUsageRef[];
  can_delete: boolean;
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

function tableExists(db: Database.Database, table: string): boolean {
  const row = db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`)
    .get(table) as { name?: string } | undefined;
  return Boolean(row?.name);
}

export function ensureVideoDirectories(): void {
  fs.mkdirSync(VIDEO_STORAGE_ROOT, { recursive: true, mode: 0o700 });
  fs.mkdirSync(VIDEO_TMP_DIR, { recursive: true, mode: 0o700 });
  for (const dir of Object.values(STORE_VIDEO_DIRS)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }

  // Opportunistic cleanup of stale orphaned temp uploads older than 2 hours
  try {
    const cutoff = Date.now() - 2 * 60 * 60 * 1000;
    for (const entry of fs.readdirSync(VIDEO_TMP_DIR)) {
      const full = path.join(VIDEO_TMP_DIR, entry);
      try {
        const st = fs.statSync(full);
        if (st.isFile() && st.mtimeMs < cutoff) {
          fs.unlinkSync(full);
        }
      } catch {
        // ignore single-file cleanup errors
      }
    }
  } catch {
    // ignore temp scan failure
  }
}

export function ensureVideoTables(db: Database.Database): void {
  if (initializedDbs.has(db)) return;
  ensureVideoDirectories();

  db.exec(`
    CREATE TABLE IF NOT EXISTS videos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      store_category TEXT NOT NULL CHECK(store_category IN ('vip-store', 'free-store', 'points-store')),
      associated_entity_type TEXT CHECK(associated_entity_type IN ('vip_file', 'free_video_code', 'points_product')),
      associated_entity_id INTEGER,
      original_display_name TEXT NOT NULL DEFAULT '',
      storage_filename TEXT NOT NULL,
      storage_rel_path TEXT NOT NULL,
      file_size_bytes INTEGER NOT NULL CHECK(file_size_bytes > 0),
      mime_type TEXT NOT NULL DEFAULT 'video/mp4',
      playback_enabled INTEGER NOT NULL DEFAULT 1,
      download_enabled INTEGER NOT NULL DEFAULT 1,
      preferred_delivery TEXT NOT NULL DEFAULT 'video' CHECK(preferred_delivery IN ('video', 'link')),
      delivery_mode TEXT NOT NULL DEFAULT 'video' CHECK(delivery_mode IN ('link', 'video', 'both')),
      uploaded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_videos_store_cat
      ON videos(store_category, id DESC);
    CREATE INDEX IF NOT EXISTS idx_videos_entity
      ON videos(associated_entity_type, associated_entity_id);
  `);

  if (tableExists(db, 'files')) {
    ensureColumn(db, 'files', 'video_id', 'INTEGER REFERENCES videos(id) ON DELETE SET NULL');
    ensureColumn(db, 'files', 'delivery_mode', "TEXT NOT NULL DEFAULT 'link'");
    ensureColumn(db, 'files', 'preferred_delivery', "TEXT NOT NULL DEFAULT 'video'");
  }
  if (tableExists(db, 'get_free_video_codes')) {
    ensureColumn(
      db,
      'get_free_video_codes',
      'video_id',
      'INTEGER REFERENCES videos(id) ON DELETE SET NULL'
    );
    ensureColumn(db, 'get_free_video_codes', 'delivery_mode', "TEXT NOT NULL DEFAULT 'link'");
    ensureColumn(
      db,
      'get_free_video_codes',
      'preferred_delivery',
      "TEXT NOT NULL DEFAULT 'video'"
    );
  }
  if (tableExists(db, 'get_free_points_products')) {
    ensureColumn(
      db,
      'get_free_points_products',
      'video_id',
      'INTEGER REFERENCES videos(id) ON DELETE SET NULL'
    );
    ensureColumn(
      db,
      'get_free_points_products',
      'delivery_mode',
      "TEXT NOT NULL DEFAULT 'link'"
    );
    ensureColumn(
      db,
      'get_free_points_products',
      'preferred_delivery',
      "TEXT NOT NULL DEFAULT 'video'"
    );
  }

  ensureColumn(db, 'videos', 'upload_source', "TEXT NOT NULL DEFAULT 'PHONE'");

  initializedDbs.add(db);
}

export function normalizeDeliveryMode(raw: unknown, fallback: DeliveryMode = 'link'): DeliveryMode {
  if (raw === 'link' || raw === 'video' || raw === 'both') return raw;
  return fallback;
}

export function normalizePreferredDelivery(
  raw: unknown,
  fallback: PreferredDelivery = 'video'
): PreferredDelivery {
  if (raw === 'video' || raw === 'link') return raw;
  return fallback;
}

export function normalizeBoolInt(raw: unknown, fallback = 1): number {
  if (raw === undefined || raw === null) return fallback;
  if (raw === false || raw === 0 || raw === '0' || raw === 'false') return 0;
  return 1;
}

export function normalizeUploadSource(
  raw: unknown,
  fallback: VideoUploadSource = 'PHONE'
): VideoUploadSource {
  const val = String(raw || '').trim().toUpperCase();
  if (val === 'PHONE' || val === 'MEGA' || val === 'VPS') return val;
  return fallback;
}

export function sanitizeDisplayVideoName(rawName: string | undefined | null): string {
  const base = path.basename(String(rawName || 'video.mp4'))
    .replace(/[\r\n\t\x00-\x1f"\\]/g, '')
    .trim()
    .slice(0, 150);
  if (!base) return 'video.mp4';
  return base.toLowerCase().endsWith('.mp4') ? base : `${base}.mp4`;
}

export function validateMp4FileMagicBytes(filePath: string): boolean {
  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(64);
    const bytesRead = fs.readSync(fd, buf, 0, 64, 0);
    if (bytesRead < 12) return false;

    let offset = 0;
    for (let boxIdx = 0; boxIdx < 4 && offset + 8 <= bytesRead; boxIdx += 1) {
      const boxSize = buf.readUInt32BE(offset);
      const boxType = buf.subarray(offset + 4, offset + 8).toString('ascii');
      if (boxType === 'ftyp' && (boxSize >= 8 || boxSize === 1)) {
        return true;
      }
      if (
        (boxType === 'free' || boxType === 'skip' || boxType === 'wide') &&
        boxSize >= 8 &&
        offset + boxSize < bytesRead
      ) {
        offset += boxSize;
        continue;
      }
      break;
    }
    return false;
  } catch {
    return false;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
}

export function safeUnlink(filePath: string | null | undefined): void {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // ignore cleanup failures
  }
}

function moveFileSafe(srcPath: string, destPath: string): void {
  try {
    fs.renameSync(srcPath, destPath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code !== 'EXDEV') {
      throw err;
    }
    fs.copyFileSync(srcPath, destPath);
    fs.unlinkSync(srcPath);
  }
}

export function createVideoUploadMiddleware(storeCategory: VideoStoreCategory) {
  const maxBytes = STORE_VIDEO_MAX_BYTES[storeCategory];
  const maxMb = STORE_VIDEO_MAX_MB[storeCategory];

  const uploader = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => {
        try {
          ensureVideoDirectories();
          cb(null, VIDEO_TMP_DIR);
        } catch (err) {
          cb(err as Error, VIDEO_TMP_DIR);
        }
      },
      filename: (_req, _file, cb) => {
        cb(null, `tmp_${storeCategory}_${Date.now()}_${crypto.randomBytes(10).toString('hex')}.mp4`);
      },
    }),
    limits: {
      fileSize: maxBytes,
      files: 1,
    },
    fileFilter: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase();
      const mime = String(file.mimetype || '').toLowerCase();
      const allowedMimes = new Set([
        'video/mp4',
        'application/mp4',
        'application/octet-stream',
        'video/x-m4v',
      ]);
      if (ext && ext !== '.mp4') {
        cb(new Error('Only .mp4 video files are supported.'));
        return;
      }
      if (mime && !allowedMimes.has(mime)) {
        cb(new Error('Invalid video content type. Only MP4 video files are supported.'));
        return;
      }
      cb(null, true);
    },
  }).single('video');

  return (req: Request, res: Response, next: NextFunction): void => {
    uploader(req, res, (err: unknown) => {
      if (err) {
        if (req.file?.path) {
          safeUnlink(req.file.path);
        }
        const multerErr = err as { code?: string; message?: string };
        if (multerErr?.code === 'LIMIT_FILE_SIZE') {
          res.status(400).json({
            ok: false,
            code: 'VIDEO_TOO_LARGE',
            error: `Video file exceeds the ${maxMb} MB maximum limit.`,
          });
          return;
        }
        res.status(400).json({
          ok: false,
          code: 'VIDEO_UPLOAD_ERROR',
          error: multerErr?.message || 'Unable to upload MP4 video file.',
        });
        return;
      }
      next();
    });
  };
}

export function saveUploadedVideoFromMulter(
  db: Database.Database,
  params: {
    storeCategory: VideoStoreCategory;
    file: Express.Multer.File | undefined;
    associatedEntityType?: VideoEntityType | null;
    associatedEntityId?: number | null;
    playbackEnabled?: number;
    downloadEnabled?: number;
    preferredDelivery?: PreferredDelivery;
    deliveryMode?: DeliveryMode;
    uploadSource?: VideoUploadSource;
  }
): VideoRecord {
  ensureVideoTables(db);
  const file = params.file;
  if (!file || !file.path) {
    throw new Error('Please choose an MP4 video file to upload.');
  }

  let moved = false;
  let destPath = '';
  try {
    const maxBytes = STORE_VIDEO_MAX_BYTES[params.storeCategory];
    const maxMb = STORE_VIDEO_MAX_MB[params.storeCategory];
    if (!Number.isFinite(file.size) || file.size <= 0) {
      throw new Error('Uploaded video file is empty.');
    }
    if (file.size > maxBytes) {
      throw new Error(`Video file exceeds the ${maxMb} MB maximum limit.`);
    }
    if (!validateMp4FileMagicBytes(file.path)) {
      throw new Error('Invalid file format. Please upload a valid MP4 video file.');
    }

    const storeDir = STORE_VIDEO_DIRS[params.storeCategory];
    fs.mkdirSync(storeDir, { recursive: true, mode: 0o700 });

    const prefix =
      params.storeCategory === 'vip-store'
        ? 'vip'
        : params.storeCategory === 'free-store'
        ? 'free'
        : 'pts';
    const storageFilename = `vid_${prefix}_${Date.now()}_${crypto.randomBytes(10).toString('hex')}.mp4`;
    destPath = path.resolve(storeDir, storageFilename);
    if (!destPath.startsWith(storeDir + path.sep)) {
      throw new Error('Invalid video storage destination.');
    }

    moveFileSafe(file.path, destPath);
    moved = true;

    const displayName = sanitizeDisplayVideoName(file.originalname);
    const relPath = path.posix.join('storage', 'videos', params.storeCategory, storageFilename);

    const info = db
      .prepare(
        `INSERT INTO videos (
           store_category, associated_entity_type, associated_entity_id,
           original_display_name, storage_filename, storage_rel_path,
           file_size_bytes, mime_type, playback_enabled, download_enabled,
           preferred_delivery, delivery_mode, upload_source
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 'video/mp4', ?, ?, ?, ?, ?)`
      )
      .run(
        params.storeCategory,
        params.associatedEntityType || null,
        params.associatedEntityId ?? null,
        displayName,
        storageFilename,
        relPath,
        file.size,
        params.playbackEnabled ?? 1,
        params.downloadEnabled ?? 1,
        params.preferredDelivery || 'video',
        params.deliveryMode || 'video',
        normalizeUploadSource(params.uploadSource, 'PHONE')
      );

    return getVideoRecordById(db, Number(info.lastInsertRowid))!;
  } catch (err) {
    if (!moved) {
      safeUnlink(file.path);
    } else if (destPath) {
      safeUnlink(destPath);
    }
    throw err;
  }
}

export function getVideoRecordById(db: Database.Database, videoId: number): VideoRecord | undefined {
  ensureVideoTables(db);
  if (!Number.isInteger(videoId) || videoId <= 0) return undefined;
  return db
    .prepare('SELECT * FROM videos WHERE id = ?')
    .get(videoId) as VideoRecord | undefined;
}

export function toVideoAdminMeta(record: VideoRecord | undefined): VideoAdminMeta | null {
  if (!record) return null;
  return {
    id: record.id,
    store_category: record.store_category,
    original_display_name: record.original_display_name,
    file_size_bytes: record.file_size_bytes,
    mime_type: record.mime_type,
    playback_enabled: record.playback_enabled === 1 ? 1 : 0,
    download_enabled: record.download_enabled === 1 ? 1 : 0,
    preferred_delivery: record.preferred_delivery,
    delivery_mode: record.delivery_mode,
    upload_source: normalizeUploadSource(record.upload_source, 'PHONE'),
    uploaded_at: record.uploaded_at,
  };
}

export function toVideoPublicMeta(record: VideoRecord | undefined): VideoPublicMeta | null {
  if (!record) return null;
  return {
    id: record.id,
    displayName: record.original_display_name || 'video.mp4',
    fileSizeBytes: record.file_size_bytes,
    mimeType: record.mime_type || 'video/mp4',
    playbackEnabled: record.playback_enabled === 1,
    downloadEnabled: record.download_enabled === 1,
  };
}

export function resolveSafeVideoPath(record: VideoRecord): string | null {
  const dir = STORE_VIDEO_DIRS[record.store_category];
  if (!dir) return null;
  const fname = (record.storage_filename || '').trim();
  if (!/^[a-zA-Z0-9._-]+\.mp4$/.test(fname) || fname.includes('..')) {
    return null;
  }
  const resolved = path.resolve(dir, fname);
  if (!resolved.startsWith(dir + path.sep)) {
    return null;
  }
  return resolved;
}

export function bindVideoRecordToEntity(
  db: Database.Database,
  params: {
    videoId: number;
    expectedStoreCategory?: VideoStoreCategory;
    entityType: VideoEntityType;
    entityId: number;
    playbackEnabled?: number;
    downloadEnabled?: number;
    preferredDelivery?: PreferredDelivery;
    deliveryMode?: DeliveryMode;
  }
): VideoRecord {
  ensureVideoTables(db);
  const record = getVideoRecordById(db, params.videoId);
  if (!record) {
    throw new Error('Selected video could not be found in the Video Library.');
  }
  const absPath = resolveSafeVideoPath(record);
  if (!absPath || !fs.existsSync(absPath)) {
    throw new Error('Uploaded video file could not be found on disk.');
  }

  // Shared Video Library: never overwrite store_category so the physical file path stays stable.
  // Populate legacy associated_entity fields only if not already assigned.
  const nextEntityType = record.associated_entity_type || params.entityType;
  const nextEntityId = record.associated_entity_id ?? params.entityId;
  const nextPlayback =
    params.playbackEnabled !== undefined ? (params.playbackEnabled ? 1 : 0) : record.playback_enabled;
  const nextDownload =
    params.downloadEnabled !== undefined ? (params.downloadEnabled ? 1 : 0) : record.download_enabled;
  const nextPreferred = params.preferredDelivery || record.preferred_delivery;
  const nextMode = params.deliveryMode || record.delivery_mode;

  db.prepare(
    `UPDATE videos
     SET associated_entity_type = ?,
         associated_entity_id = ?,
         playback_enabled = ?,
         download_enabled = ?,
         preferred_delivery = ?,
         delivery_mode = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`
  ).run(
    nextEntityType,
    nextEntityId,
    nextPlayback,
    nextDownload,
    nextPreferred,
    nextMode,
    record.id
  );

  return getVideoRecordById(db, record.id)!;
}

export function getVideoUsageReferences(db: Database.Database, videoId: number): VideoUsageRef[] {
  ensureVideoTables(db);
  if (!Number.isInteger(videoId) || videoId <= 0) return [];
  const refs: VideoUsageRef[] = [];

  if (tableExists(db, 'files')) {
    const vipRows = db
      .prepare('SELECT id, name FROM files WHERE video_id = ? ORDER BY id ASC')
      .all(videoId) as { id: number; name: string }[];
    for (const row of vipRows) {
      refs.push({
        entityType: 'vip_file',
        storeLabel: 'VIP STORE',
        id: row.id,
        name: row.name,
      });
    }
  }

  if (tableExists(db, 'get_free_points_products')) {
    const ptsRows = db
      .prepare('SELECT id, name FROM get_free_points_products WHERE video_id = ? ORDER BY id ASC')
      .all(videoId) as { id: number; name: string }[];
    for (const row of ptsRows) {
      refs.push({
        entityType: 'points_product',
        storeLabel: 'FREE STORE',
        id: row.id,
        name: row.name,
      });
    }
  }

  if (tableExists(db, 'get_free_video_codes')) {
    const codeRows = db
      .prepare('SELECT id, code FROM get_free_video_codes WHERE video_id = ? ORDER BY id ASC')
      .all(videoId) as { id: number; code: string }[];
    for (const row of codeRows) {
      refs.push({
        entityType: 'free_video_code',
        storeLabel: 'FREE VIDEOS',
        id: row.id,
        name: `Code ${row.code}`,
      });
    }
  }

  return refs;
}

export function isVideoReferencedAnywhere(db: Database.Database, videoId: number): boolean {
  return getVideoUsageReferences(db, videoId).length > 0;
}

export function listVideoLibrary(
  db: Database.Database,
  options?: { search?: string; source?: string }
): VideoLibraryItem[] {
  ensureVideoTables(db);
  const search = String(options?.search || '').trim().toLowerCase();
  const sourceFilter = String(options?.source || '').trim().toUpperCase();

  const rows = db
    .prepare('SELECT * FROM videos ORDER BY id DESC')
    .all() as VideoRecord[];

  const items: VideoLibraryItem[] = [];
  for (const row of rows) {
    const source = normalizeUploadSource(row.upload_source, 'PHONE');
    if (sourceFilter && sourceFilter !== 'ALL' && source !== sourceFilter) {
      continue;
    }
    const refs = getVideoUsageReferences(db, row.id);
    if (search) {
      const matchFilename = (row.original_display_name || '').toLowerCase().includes(search);
      const matchId = String(row.id) === search;
      const matchProduct = refs.some(
        (r) =>
          r.name.toLowerCase().includes(search) ||
          r.storeLabel.toLowerCase().includes(search)
      );
      if (!matchFilename && !matchId && !matchProduct) {
        continue;
      }
    }
    const absPath = resolveSafeVideoPath(row);
    let available = false;
    if (absPath) {
      try {
        available = fs.existsSync(absPath) && fs.statSync(absPath).isFile();
      } catch {
        available = false;
      }
    }
    items.push({
      ...toVideoAdminMeta(row)!,
      storage_rel_path: row.storage_rel_path,
      available,
      usage_count: refs.length,
      linked_products: refs,
      can_delete: refs.length === 0,
      updated_at: row.updated_at,
    });
  }

  return items;
}

export function cleanupUnreferencedVideo(db: Database.Database, videoId: number | null | undefined): void {
  if (!videoId || !Number.isInteger(videoId) || videoId <= 0) return;
  ensureVideoTables(db);
  if (isVideoReferencedAnywhere(db, videoId)) return;

  const record = getVideoRecordById(db, videoId);
  if (!record) return;

  const absPath = resolveSafeVideoPath(record);
  db.prepare('DELETE FROM videos WHERE id = ?').run(videoId);
  if (absPath) {
    safeUnlink(absPath);
  }
}

export function deleteVideoFromLibrary(
  db: Database.Database,
  videoId: number
):
  | { deleted: true; record: VideoRecord }
  | { deleted: false; reason: 'NOT_FOUND' }
  | { deleted: false; reason: 'IN_USE'; linkedProducts: VideoUsageRef[] } {
  ensureVideoTables(db);
  const record = getVideoRecordById(db, videoId);
  if (!record) {
    return { deleted: false, reason: 'NOT_FOUND' };
  }
  const refs = getVideoUsageReferences(db, videoId);
  if (refs.length > 0) {
    return { deleted: false, reason: 'IN_USE', linkedProducts: refs };
  }
  const absPath = resolveSafeVideoPath(record);
  db.prepare('DELETE FROM videos WHERE id = ?').run(videoId);
  if (absPath) {
    safeUnlink(absPath);
  }
  return { deleted: true, record };
}

function buildContentDisposition(displayName: string, asAttachment: boolean): string {
  const safeName = sanitizeDisplayVideoName(displayName);
  const asciiFallback = safeName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\;]/g, '_') || 'video.mp4';
  const encodedUtf8 = encodeURIComponent(safeName);
  const kind = asAttachment ? 'attachment' : 'inline';
  return `${kind}; filename="${asciiFallback}"; filename*=UTF-8''${encodedUtf8}`;
}

export function streamVideoWithRange(
  req: Request,
  res: Response,
  options: {
    record: VideoRecord;
    asAttachment: boolean;
    downloadDisplayName?: string;
  }
): void {
  const absPath = resolveSafeVideoPath(options.record);
  if (!absPath || !fs.existsSync(absPath)) {
    res.status(404).json({ error: 'Video file not found.' });
    return;
  }

  let stat: fs.Stats;
  try {
    stat = fs.statSync(absPath);
  } catch {
    res.status(404).json({ error: 'Video file not found.' });
    return;
  }

  if (!stat.isFile() || stat.size <= 0) {
    res.status(404).json({ error: 'Video file not found.' });
    return;
  }

  const totalSize = stat.size;
  const displayName = options.downloadDisplayName || options.record.original_display_name || 'video.mp4';
  const mimeType = options.record.mime_type || 'video/mp4';

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', mimeType);
  res.setHeader('Content-Disposition', buildContentDisposition(displayName, options.asAttachment));

  const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range.trim() : '';
  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader);
    if (!match) {
      res.status(416);
      res.setHeader('Content-Range', `bytes */${totalSize}`);
      res.end();
      return;
    }

    const startRaw = match[1];
    const endRaw = match[2];
    let start: number;
    let end: number;

    if (!startRaw && endRaw) {
      const suffixLength = Number(endRaw);
      if (!Number.isInteger(suffixLength) || suffixLength <= 0) {
        res.status(416);
        res.setHeader('Content-Range', `bytes */${totalSize}`);
        res.end();
        return;
      }
      start = Math.max(0, totalSize - suffixLength);
      end = totalSize - 1;
    } else if (startRaw) {
      start = Number(startRaw);
      end = endRaw ? Number(endRaw) : totalSize - 1;
      if (
        !Number.isInteger(start) ||
        !Number.isInteger(end) ||
        start < 0 ||
        start >= totalSize ||
        end < start
      ) {
        res.status(416);
        res.setHeader('Content-Range', `bytes */${totalSize}`);
        res.end();
        return;
      }
      if (end >= totalSize) {
        end = totalSize - 1;
      }
    } else {
      res.status(416);
      res.setHeader('Content-Range', `bytes */${totalSize}`);
      res.end();
      return;
    }

    const chunkSize = end - start + 1;
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
    res.setHeader('Content-Length', String(chunkSize));

    if (req.method.toUpperCase() === 'HEAD') {
      res.end();
      return;
    }

    const stream = fs.createReadStream(absPath, { start, end });
    res.on('close', () => {
      if (!stream.destroyed) stream.destroy();
    });
    stream.on('error', () => {
      if (!res.headersSent) {
        res.status(500).end();
      } else if (!res.writableEnded) {
        res.end();
      }
    });
    stream.pipe(res);
    return;
  }

  res.status(200);
  res.setHeader('Content-Length', String(totalSize));

  if (req.method.toUpperCase() === 'HEAD') {
    res.end();
    return;
  }

  const stream = fs.createReadStream(absPath);
  res.on('close', () => {
    if (!stream.destroyed) stream.destroy();
  });
  stream.on('error', () => {
    if (!res.headersSent) {
      res.status(500).end();
    } else if (!res.writableEnded) {
      res.end();
    }
  });
  stream.pipe(res);
}
