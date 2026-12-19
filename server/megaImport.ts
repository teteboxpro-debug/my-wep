import { execFile } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type Database from 'better-sqlite3';
import { File as MegaFile } from 'megajs';
import { logAdminAudit } from './securityDb.ts';
import {
  ensureVideoDirectories,
  ensureVideoTables,
  getVideoRecordById,
  safeUnlink,
  sanitizeDisplayVideoName,
  STORE_VIDEO_DIRS,
  STORE_VIDEO_MAX_BYTES,
  STORE_VIDEO_MAX_MB,
  toVideoAdminMeta,
  validateMp4FileMagicBytes,
  VIDEO_STORAGE_ROOT,
  VIDEO_TMP_DIR,
  type VideoAdminMeta,
  type VideoRecord,
  type VideoStoreCategory,
} from './videosDb.ts';

export type MegaImportJobStatus =
  | 'QUEUED'
  | 'RESOLVING'
  | 'DOWNLOADING'
  | 'VALIDATING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED';

const ACTIVE_STATUSES: MegaImportJobStatus[] = [
  'QUEUED',
  'RESOLVING',
  'DOWNLOADING',
  'VALIDATING',
];

export interface MegaImportJobRow {
  id: number;
  job_uid: string;
  store_category: VideoStoreCategory;
  file_handle_hash: string;
  file_name: string;
  status: MegaImportJobStatus;
  downloaded_bytes: number;
  total_bytes: number;
  progress_percent: number;
  speed_bytes_per_sec: number;
  max_bytes: number;
  video_id: number | null;
  error_code: string | null;
  error_message: string | null;
  created_by_admin_id: number | null;
  created_by_username: string;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface MegaImportJobPublic {
  id: number;
  jobUid: string;
  storeCategory: VideoStoreCategory;
  fileName: string;
  status: MegaImportJobStatus;
  downloadedBytes: number;
  totalBytes: number;
  progressPercent: number;
  speedBytesPerSec: number;
  maxBytes: number;
  maxMb: number;
  videoId: number | null;
  video: VideoAdminMeta | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdByUsername: string;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export class MegaImportError extends Error {
  status: number;
  code: string;
  existingVideo?: VideoAdminMeta;
  activeJob?: MegaImportJobPublic;

  constructor(
    message: string,
    status: number,
    code: string,
    extra?: { existingVideo?: VideoAdminMeta; activeJob?: MegaImportJobPublic }
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.existingVideo = extra?.existingVideo;
    this.activeJob = extra?.activeJob;
  }
}

interface ActiveJobHandle {
  cancelled: boolean;
  destroy: () => void;
}

const activeJobs = new Map<number, ActiveJobHandle>();
const initializedDbs = new WeakSet<Database.Database>();

const MEGA_ALLOWED_HOSTS = new Set(['mega.nz', 'mega.co.nz']);
const FILE_ID_RE = /^[A-Za-z0-9_-]{6,16}$/;
const FILE_KEY_RE = /^[A-Za-z0-9_-]{20,64}$/;
const DISALLOWED_NON_VIDEO_EXTS = new Set([
  '.zip',
  '.rar',
  '.7z',
  '.tar',
  '.gz',
  '.exe',
  '.msi',
  '.apk',
  '.dmg',
  '.iso',
  '.pdf',
  '.doc',
  '.docx',
  '.txt',
  '.html',
  '.htm',
  '.js',
  '.sh',
  '.bat',
  '.mkv',
  '.avi',
  '.wmv',
  '.flv',
  '.webm',
  '.mov',
]);

const MAX_CONCURRENT_IMPORTS = 3;
const RESOLVE_TIMEOUT_MS = 25_000;
const PROGRESS_DB_THROTTLE_MS = 400;
const FFPROBE_BIN = '/usr/bin/ffprobe';

function moveFileSafe(srcPath: string, destPath: string): void {
  try {
    fs.renameSync(srcPath, destPath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code !== 'EXDEV') throw err;
    fs.copyFileSync(srcPath, destPath);
    fs.unlinkSync(srcPath);
  }
}

function resolveVideoAbsolutePath(record: VideoRecord): string | null {
  if (!record.storage_rel_path) return null;
  const resolved = path.resolve(process.cwd(), record.storage_rel_path);
  const rootWithSep = VIDEO_STORAGE_ROOT.endsWith(path.sep)
    ? VIDEO_STORAGE_ROOT
    : `${VIDEO_STORAGE_ROOT}${path.sep}`;
  if (!resolved.startsWith(rootWithSep)) return null;
  return resolved;
}

function videoFileExistsOnDisk(record: VideoRecord | undefined): boolean {
  if (!record) return false;
  const abs = resolveVideoAbsolutePath(record);
  if (!abs) return false;
  try {
    const st = fs.statSync(abs);
    return st.isFile() && st.size > 0;
  } catch {
    return false;
  }
}

/**
 * Strips URLs, hash fragments, and long base64-like tokens so MEGA decryption keys
 * never leak into SQLite, logs, or API error responses.
 */
function sanitizeErrorText(raw: unknown, fallback: string): string {
  const text = raw instanceof Error ? raw.message : String(raw || '');
  if (!text.trim()) return fallback;
  return text
    .replace(/https?:\/\/\S+/gi, '[url]')
    .replace(/mega\.(?:co\.)?nz\S*/gi, '[mega-link]')
    .replace(/#[A-Za-z0-9_!-]{8,}/g, '#[redacted]')
    .replace(/[A-Za-z0-9_-]{32,}/g, '[redacted]')
    .replace(/[\r\n\t\x00-\x1f]/g, ' ')
    .trim()
    .slice(0, 260) || fallback;
}

function mapMegaError(err: unknown): { code: string; message: string } {
  const raw = err instanceof Error ? err.message : String(err || '');
  const lower = raw.toLowerCase();

  if (lower.includes('enoent') || lower.includes('-9') || lower.includes('not found') || lower.includes('object does not exist')) {
    return {
      code: 'MEGA_FILE_NOT_FOUND',
      message: 'This MEGA file does not exist or has been deleted.',
    };
  }
  if (lower.includes('eaccess') || lower.includes('-11') || lower.includes('access denied') || lower.includes('private')) {
    return {
      code: 'MEGA_ACCESS_DENIED',
      message: 'This MEGA file is private or requires permission to access.',
    };
  }
  if (lower.includes('eblocked') || lower.includes('-16') || lower.includes('blocked') || lower.includes('takedown')) {
    return {
      code: 'MEGA_FILE_BLOCKED',
      message: 'This MEGA file is blocked or unavailable for download.',
    };
  }
  if (lower.includes('equota') || lower.includes('overquota') || lower.includes('-17') || lower.includes('bandwidth') || lower.includes('509')) {
    return {
      code: 'MEGA_BANDWIDTH_LIMIT',
      message: 'MEGA transfer quota exceeded. Please try again later.',
    };
  }
  if (lower.includes('eagain') || lower.includes('-3') || lower.includes('rate limit') || lower.includes('too many')) {
    return {
      code: 'MEGA_RATE_LIMITED',
      message: 'MEGA temporarily rate-limited this request. Please retry shortly.',
    };
  }
  if (lower.includes('key') || lower.includes('decrypt') || lower.includes('mac') || lower.includes('attributes')) {
    return {
      code: 'MEGA_INVALID_KEY',
      message: 'The MEGA decryption key is invalid or the link is incomplete.',
    };
  }
  if (lower.includes('timeout') || lower.includes('timed out') || lower.includes('etimedout')) {
    return {
      code: 'MEGA_TIMEOUT',
      message: 'Timed out while contacting MEGA servers. Please retry.',
    };
  }
  if (lower.includes('econn') || lower.includes('enotfound') || lower.includes('fetch failed') || lower.includes('network')) {
    return {
      code: 'MEGA_NETWORK_ERROR',
      message: 'Network error while connecting to MEGA. Please retry.',
    };
  }
  return {
    code: 'MEGA_IMPORT_FAILED',
    message: sanitizeErrorText(raw, 'Unable to download this file from MEGA.'),
  };
}

export function normalizeMegaStoreCategory(raw: unknown): VideoStoreCategory {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'free-store' || val === 'points-store' || val === 'vip-store') {
    return val;
  }
  return 'vip-store';
}

export function ensureMegaImportTables(db: Database.Database): void {
  if (initializedDbs.has(db)) return;
  ensureVideoTables(db);
  ensureVideoDirectories();

  db.exec(`
    CREATE TABLE IF NOT EXISTS mega_import_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_uid TEXT NOT NULL UNIQUE,
      store_category TEXT NOT NULL CHECK(store_category IN ('vip-store', 'free-store', 'points-store')),
      file_handle_hash TEXT NOT NULL,
      file_name TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL CHECK(status IN ('QUEUED', 'RESOLVING', 'DOWNLOADING', 'VALIDATING', 'COMPLETED', 'FAILED', 'CANCELLED')),
      downloaded_bytes INTEGER NOT NULL DEFAULT 0,
      total_bytes INTEGER NOT NULL DEFAULT 0,
      progress_percent INTEGER NOT NULL DEFAULT 0,
      speed_bytes_per_sec INTEGER NOT NULL DEFAULT 0,
      max_bytes INTEGER NOT NULL,
      video_id INTEGER REFERENCES videos(id) ON DELETE SET NULL,
      error_code TEXT,
      error_message TEXT,
      created_by_admin_id INTEGER,
      created_by_username TEXT NOT NULL DEFAULT 'admin',
      started_at TEXT,
      completed_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_mega_import_handle_status
      ON mega_import_jobs(file_handle_hash, status);
    CREATE INDEX IF NOT EXISTS idx_mega_import_created
      ON mega_import_jobs(id DESC);
  `);

  // Recover leftover in-progress jobs interrupted by a previous server restart.
  db.prepare(
    `UPDATE mega_import_jobs
     SET status = 'FAILED',
         error_code = 'SERVER_RESTART',
         error_message = 'Download interrupted by server restart. Please retry.',
         speed_bytes_per_sec = 0,
         completed_at = CURRENT_TIMESTAMP,
         updated_at = CURRENT_TIMESTAMP
     WHERE status IN ('QUEUED', 'RESOLVING', 'DOWNLOADING', 'VALIDATING')`
  ).run();

  // Remove orphaned MEGA partial downloads from previous process crashes.
  try {
    for (const entry of fs.readdirSync(VIDEO_TMP_DIR)) {
      if (entry.startsWith('mega_') && entry.endsWith('.part')) {
        safeUnlink(path.join(VIDEO_TMP_DIR, entry));
      }
    }
  } catch {
    // ignore cleanup failures
  }

  initializedDbs.add(db);
}

/**
 * Strictly validates a public MEGA single-file URL.
 * Rejects folders, non-MEGA domains, ports, credentials, HTTP, private links, and malformed keys.
 * Returns canonical URL (kept in memory only) and SHA-256 hash of fileId for dedup/locking.
 */
export function parseAndValidateMegaFileUrl(rawUrl: unknown): {
  canonicalUrl: string;
  fileHandleHash: string;
} {
  const input = String(rawUrl || '').trim();
  if (!input || input.length > 512) {
    throw new MegaImportError(
      'Please paste a valid public MEGA file link (https://mega.nz/file/...#...).',
      400,
      'INVALID_MEGA_URL'
    );
  }
  if (/[\r\n\t\x00-\x1f\s]/.test(input)) {
    throw new MegaImportError(
      'MEGA link contains invalid whitespace or control characters.',
      400,
      'INVALID_MEGA_URL'
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(input);
  } catch {
    throw new MegaImportError(
      'Invalid URL format. Please paste a public MEGA file link.',
      400,
      'INVALID_MEGA_URL'
    );
  }

  if (parsed.protocol !== 'https:') {
    throw new MegaImportError(
      'Only HTTPS MEGA file links are allowed.',
      400,
      'INVALID_MEGA_URL'
    );
  }
  if (parsed.username || parsed.password || parsed.port) {
    throw new MegaImportError(
      'MEGA link must not contain credentials or custom ports.',
      400,
      'INVALID_MEGA_URL'
    );
  }

  const host = parsed.hostname.toLowerCase();
  if (!MEGA_ALLOWED_HOSTS.has(host)) {
    throw new MegaImportError(
      'Only official mega.nz / mega.co.nz public file links are supported.',
      400,
      'INVALID_MEGA_DOMAIN'
    );
  }

  const pathname = parsed.pathname;
  const hash = parsed.hash || '';

  if (pathname.toLowerCase().startsWith('/folder/') || hash.startsWith('#F!') || hash.startsWith('#f!')) {
    throw new MegaImportError(
      'MEGA folder links are not supported. Please paste a single public MP4 file link.',
      400,
      'MEGA_FOLDER_NOT_SUPPORTED'
    );
  }

  let fileId = '';
  let fileKey = '';

  const modernMatch = /^\/file\/([A-Za-z0-9_-]{6,16})\/?$/.exec(pathname);
  if (modernMatch) {
    fileId = modernMatch[1];
    fileKey = hash.startsWith('#') ? hash.slice(1) : '';
  } else if (pathname === '/' && hash.startsWith('#!')) {
    const legacyMatch = /^#!([A-Za-z0-9_-]{6,16})!([A-Za-z0-9_-]{20,64})$/.exec(hash);
    if (legacyMatch) {
      fileId = legacyMatch[1];
      fileKey = legacyMatch[2];
    }
  } else {
    throw new MegaImportError(
      'Unsupported MEGA link format. Use https://mega.nz/file/<id>#<key>.',
      400,
      'INVALID_MEGA_FORMAT'
    );
  }

  if (!FILE_ID_RE.test(fileId) || !FILE_KEY_RE.test(fileKey)) {
    throw new MegaImportError(
      'This MEGA link is missing a valid file ID or decryption key.',
      400,
      'MISSING_MEGA_KEY'
    );
  }

  const canonicalUrl = `https://mega.nz/file/${fileId}#${fileKey}`;
  const fileHandleHash = crypto.createHash('sha256').update(fileId).digest('hex');
  return { canonicalUrl, fileHandleHash };
}

function toPublicJob(db: Database.Database, row: MegaImportJobRow): MegaImportJobPublic {
  let video: VideoAdminMeta | null = null;
  if (row.video_id) {
    const rec = getVideoRecordById(db, row.video_id);
    if (rec) video = toVideoAdminMeta(rec);
  }
  return {
    id: row.id,
    jobUid: row.job_uid,
    storeCategory: row.store_category,
    fileName: row.file_name,
    status: row.status,
    downloadedBytes: row.downloaded_bytes,
    totalBytes: row.total_bytes,
    progressPercent: row.progress_percent,
    speedBytesPerSec: row.speed_bytes_per_sec,
    maxBytes: row.max_bytes,
    maxMb: STORE_VIDEO_MAX_MB[row.store_category] || 500,
    videoId: row.video_id,
    video,
    errorCode: row.error_code,
    errorMessage: row.error_message,
    createdByUsername: row.created_by_username,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function getJobRowByIdOrUid(
  db: Database.Database,
  idOrUid: string | number
): MegaImportJobRow | undefined {
  ensureMegaImportTables(db);
  const str = String(idOrUid).trim();
  if (/^\d+$/.test(str)) {
    return db
      .prepare('SELECT * FROM mega_import_jobs WHERE id = ?')
      .get(Number(str)) as MegaImportJobRow | undefined;
  }
  if (/^mega_[a-f0-9]{16,32}$/i.test(str)) {
    return db
      .prepare('SELECT * FROM mega_import_jobs WHERE job_uid = ?')
      .get(str) as MegaImportJobRow | undefined;
  }
  return undefined;
}

export function getMegaImportJobById(
  db: Database.Database,
  idOrUid: string | number
): MegaImportJobPublic | null {
  const row = getJobRowByIdOrUid(db, idOrUid);
  return row ? toPublicJob(db, row) : null;
}

export function listMegaImportJobs(
  db: Database.Database,
  limit = 20
): MegaImportJobPublic[] {
  ensureMegaImportTables(db);
  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit) || 20));
  const rows = db
    .prepare('SELECT * FROM mega_import_jobs ORDER BY id DESC LIMIT ?')
    .all(safeLimit) as MegaImportJobRow[];
  return rows.map((r) => toPublicJob(db, r));
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function verifyVideoStreamWithFfprobe(filePath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!fs.existsSync(FFPROBE_BIN)) {
      resolve();
      return;
    }
    execFile(
      FFPROBE_BIN,
      [
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_entries',
        'stream=codec_type',
        '-of',
        'csv=p=0',
        filePath,
      ],
      { timeout: 10_000, maxBuffer: 64 * 1024 },
      (err, stdout) => {
        if (err) {
          reject(new Error('Downloaded file failed MP4 stream integrity verification.'));
          return;
        }
        const out = String(stdout || '').trim().toLowerCase();
        if (!out.includes('video')) {
          reject(new Error('Downloaded file does not contain a valid video stream.'));
          return;
        }
        resolve();
      }
    );
  });
}

function setJobFailedOrCancelled(
  db: Database.Database,
  jobId: number,
  status: 'FAILED' | 'CANCELLED',
  code: string,
  message: string
): void {
  db.prepare(
    `UPDATE mega_import_jobs
     SET status = ?,
         error_code = ?,
         error_message = ?,
         speed_bytes_per_sec = 0,
         completed_at = CURRENT_TIMESTAMP,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`
  ).run(status, code, message, jobId);
}

async function runMegaImportWorker(params: {
  db: Database.Database;
  jobId: number;
  canonicalUrl: string;
  storeCategory: VideoStoreCategory;
  maxBytes: number;
  adminId: number | null;
  adminUsername: string;
}): Promise<void> {
  const { db, jobId, canonicalUrl, storeCategory, maxBytes, adminId, adminUsername } = params;
  const maxMb = STORE_VIDEO_MAX_MB[storeCategory];
  const tmpPath = path.resolve(
    VIDEO_TMP_DIR,
    `mega_${jobId}_${crypto.randomBytes(8).toString('hex')}.part`
  );

  let downloadStream: NodeJS.ReadableStream & { destroy?: (err?: Error) => void } | null = null;
  let writeStream: fs.WriteStream | null = null;
  let destPath = '';
  let moved = false;

  const handle: ActiveJobHandle = {
    cancelled: false,
    destroy: () => {
      handle.cancelled = true;
      try {
        downloadStream?.destroy?.(new Error('CANCELLED'));
      } catch {
        // ignore
      }
      try {
        writeStream?.destroy();
      } catch {
        // ignore
      }
    },
  };
  activeJobs.set(jobId, handle);

  try {
    db.prepare(
      `UPDATE mega_import_jobs
       SET status = 'RESOLVING',
           started_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(jobId);

    const megaFile = MegaFile.fromURL(canonicalUrl);
    await withTimeout(
      megaFile.loadAttributes(),
      RESOLVE_TIMEOUT_MS,
      'Timed out while resolving MEGA file metadata.'
    );

    if (handle.cancelled) {
      setJobFailedOrCancelled(db, jobId, 'CANCELLED', 'CANCELLED', 'Download cancelled by administrator.');
      return;
    }

    if (megaFile.directory) {
      setJobFailedOrCancelled(
        db,
        jobId,
        'FAILED',
        'MEGA_FOLDER_NOT_SUPPORTED',
        'MEGA folders are not supported. Paste a single public MP4 file link.'
      );
      return;
    }

    const remoteSize = Number(megaFile.size || 0);
    if (!Number.isFinite(remoteSize) || remoteSize <= 0) {
      setJobFailedOrCancelled(
        db,
        jobId,
        'FAILED',
        'MEGA_EMPTY_FILE',
        'The MEGA file appears to be empty or its size could not be verified.'
      );
      return;
    }
    if (remoteSize > maxBytes) {
      setJobFailedOrCancelled(
        db,
        jobId,
        'FAILED',
        'VIDEO_TOO_LARGE',
        `File size (${(remoteSize / (1024 * 1024)).toFixed(1)} MB) exceeds the ${maxMb} MB limit for this store.`
      );
      return;
    }

    const rawRemoteName = String(megaFile.name || 'mega_video.mp4');
    const ext = path.extname(rawRemoteName).toLowerCase();
    if (ext && DISALLOWED_NON_VIDEO_EXTS.has(ext)) {
      setJobFailedOrCancelled(
        db,
        jobId,
        'FAILED',
        'INVALID_VIDEO_FORMAT',
        `Unsupported file format (${ext}). Only MP4 video files are supported.`
      );
      return;
    }

    const displayName = sanitizeDisplayVideoName(rawRemoteName);

    db.prepare(
      `UPDATE mega_import_jobs
       SET status = 'DOWNLOADING',
           file_name = ?,
           total_bytes = ?,
           downloaded_bytes = 0,
           progress_percent = 0,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(displayName, remoteSize, jobId);

    ensureVideoDirectories();
    writeStream = fs.createWriteStream(tmpPath, { mode: 0o600 });

    let downloadedBytes = 0;
    let lastFlushAt = Date.now();
    let lastSampleAt = Date.now();
    let lastSampleBytes = 0;
    let smoothedSpeed = 0;
    let sizeExceeded = false;

    const flushProgress = (force = false) => {
      const now = Date.now();
      if (!force && now - lastFlushAt < PROGRESS_DB_THROTTLE_MS) return;
      const dt = Math.max(0.05, (now - lastSampleAt) / 1000);
      const instantSpeed = Math.max(0, (downloadedBytes - lastSampleBytes) / dt);
      smoothedSpeed = smoothedSpeed === 0 ? instantSpeed : smoothedSpeed * 0.65 + instantSpeed * 0.35;
      lastSampleAt = now;
      lastSampleBytes = downloadedBytes;
      lastFlushAt = now;

      const pct = Math.min(99, Math.max(0, Math.floor((downloadedBytes / remoteSize) * 100)));
      try {
        db.prepare(
          `UPDATE mega_import_jobs
           SET downloaded_bytes = ?,
               progress_percent = ?,
               speed_bytes_per_sec = ?,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND status = 'DOWNLOADING'`
        ).run(downloadedBytes, pct, Math.round(smoothedSpeed), jobId);
      } catch {
        // ignore transient progress write error
      }
    };

    const rs = megaFile.download({
      returnCiphertext: false,
      forceHttps: true,
      maxConnections: 4,
      handleRetries: (tries, err, cb) => {
        if (handle.cancelled || sizeExceeded) {
          cb(new Error('CANCELLED'));
          return;
        }
        MegaFile.defaultHandleRetries(tries, err, cb);
      },
    });
    downloadStream = rs;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        try {
          rs.destroy();
        } catch {
          // ignore
        }
        try {
          writeStream?.destroy();
        } catch {
          // ignore
        }
        reject(err);
      };
      const succeed = () => {
        if (settled) return;
        settled = true;
        resolve();
      };

      rs.on('data', (chunk: Buffer) => {
        if (handle.cancelled) {
          fail(new Error('CANCELLED'));
          return;
        }
        downloadedBytes += chunk.length;
        if (downloadedBytes > maxBytes) {
          sizeExceeded = true;
          fail(new Error(`File exceeded the ${maxMb} MB limit during download.`));
          return;
        }
        flushProgress(false);
        const ok = writeStream!.write(chunk);
        if (!ok) {
          rs.pause();
          writeStream!.once('drain', () => {
            if (!handle.cancelled && !sizeExceeded) rs.resume();
          });
        }
      });

      rs.on('end', () => {
        if (handle.cancelled || sizeExceeded) return;
        flushProgress(true);
        writeStream!.end(() => succeed());
      });

      rs.on('error', (err: Error) => fail(err));
      writeStream!.on('error', (err: Error) => fail(err));
    });

    if (handle.cancelled) {
      safeUnlink(tmpPath);
      setJobFailedOrCancelled(db, jobId, 'CANCELLED', 'CANCELLED', 'Download cancelled by administrator.');
      return;
    }

    db.prepare(
      `UPDATE mega_import_jobs
       SET status = 'VALIDATING',
           downloaded_bytes = ?,
           progress_percent = 99,
           speed_bytes_per_sec = 0,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(downloadedBytes, jobId);

    const stat = fs.statSync(tmpPath);
    if (!stat.isFile() || stat.size <= 0) {
      throw new Error('Downloaded file is empty.');
    }
    if (stat.size > maxBytes) {
      throw new Error(`Downloaded file exceeds the ${maxMb} MB limit.`);
    }
    if (stat.size !== remoteSize) {
      throw new Error('Downloaded file size did not match MEGA file size (incomplete download).');
    }
    if (!validateMp4FileMagicBytes(tmpPath)) {
      throw new Error('Downloaded file is not a valid MP4 video.');
    }
    await verifyVideoStreamWithFfprobe(tmpPath);

    if (handle.cancelled) {
      safeUnlink(tmpPath);
      setJobFailedOrCancelled(db, jobId, 'CANCELLED', 'CANCELLED', 'Download cancelled by administrator.');
      return;
    }

    const storeDir = STORE_VIDEO_DIRS[storeCategory];
    fs.mkdirSync(storeDir, { recursive: true, mode: 0o700 });
    const prefix =
      storeCategory === 'vip-store'
        ? 'vip'
        : storeCategory === 'free-store'
        ? 'free'
        : 'pts';
    const storageFilename = `vid_${prefix}_${Date.now()}_${crypto.randomBytes(10).toString('hex')}.mp4`;
    destPath = path.resolve(storeDir, storageFilename);
    if (!destPath.startsWith(storeDir + path.sep)) {
      throw new Error('Invalid video storage destination.');
    }

    moveFileSafe(tmpPath, destPath);
    moved = true;

    const relPath = path.posix.join('storage', 'videos', storeCategory, storageFilename);

    const tx = db.transaction(() => {
      const info = db
        .prepare(
          `INSERT INTO videos (
             store_category, associated_entity_type, associated_entity_id,
             original_display_name, storage_filename, storage_rel_path,
             file_size_bytes, mime_type, playback_enabled, download_enabled,
             preferred_delivery, delivery_mode, upload_source
           ) VALUES (?, NULL, NULL, ?, ?, ?, ?, 'video/mp4', 1, 1, 'video', 'video', 'MEGA')`
        )
        .run(storeCategory, displayName, storageFilename, relPath, stat.size);

      const newVideoId = Number(info.lastInsertRowid);
      db.prepare(
        `UPDATE mega_import_jobs
         SET status = 'COMPLETED',
             file_name = ?,
             downloaded_bytes = ?,
             total_bytes = ?,
             progress_percent = 100,
             speed_bytes_per_sec = 0,
             video_id = ?,
             error_code = NULL,
             error_message = NULL,
             completed_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`
      ).run(displayName, stat.size, stat.size, newVideoId, jobId);

      return newVideoId;
    });

    const newVideoId = tx();

    logAdminAudit(db, {
      adminId: adminId ?? undefined,
      adminUsername,
      action: 'VIDEO_MEGA_IMPORT',
      targetType: 'video',
      targetId: newVideoId,
      details: `Imported MP4 video "${displayName}" (${(stat.size / (1024 * 1024)).toFixed(2)} MB) via MEGA Direct Import into ${storeCategory}.`,
    });
  } catch (err) {
    if (!moved) {
      safeUnlink(tmpPath);
    } else if (destPath) {
      safeUnlink(destPath);
    }

    if (handle.cancelled) {
      setJobFailedOrCancelled(db, jobId, 'CANCELLED', 'CANCELLED', 'Download cancelled by administrator.');
    } else {
      const mapped = mapMegaError(err);
      setJobFailedOrCancelled(db, jobId, 'FAILED', mapped.code, mapped.message);
    }
  } finally {
    try {
      writeStream?.destroy();
    } catch {
      // ignore
    }
    activeJobs.delete(jobId);
  }
}

export function startMegaImportJob(
  db: Database.Database,
  params: {
    rawUrl: unknown;
    storeCategory?: unknown;
    adminId?: number | null;
    adminUsername?: string;
  }
): MegaImportJobPublic {
  ensureMegaImportTables(db);
  const { canonicalUrl, fileHandleHash } = parseAndValidateMegaFileUrl(params.rawUrl);
  const storeCategory = normalizeMegaStoreCategory(params.storeCategory);
  const maxBytes = STORE_VIDEO_MAX_BYTES[storeCategory];

  if (activeJobs.size >= MAX_CONCURRENT_IMPORTS) {
    throw new MegaImportError(
      'Too many MEGA downloads are already running. Wait for one to finish or cancel it.',
      429,
      'TOO_MANY_IMPORTS'
    );
  }

  // Prevent duplicate simultaneous imports of the same MEGA file handle.
  const activeExisting = db
    .prepare(
      `SELECT * FROM mega_import_jobs
       WHERE file_handle_hash = ? AND status IN ('QUEUED', 'RESOLVING', 'DOWNLOADING', 'VALIDATING')
       ORDER BY id DESC LIMIT 1`
    )
    .get(fileHandleHash) as MegaImportJobRow | undefined;
  if (activeExisting) {
    throw new MegaImportError(
      'This MEGA video is already being imported.',
      409,
      'IMPORT_IN_PROGRESS',
      { activeJob: toPublicJob(db, activeExisting) }
    );
  }

  // Reuse already-imported video if still present on disk.
  const completedRows = db
    .prepare(
      `SELECT * FROM mega_import_jobs
       WHERE file_handle_hash = ? AND status = 'COMPLETED' AND video_id IS NOT NULL
       ORDER BY id DESC LIMIT 5`
    )
    .all(fileHandleHash) as MegaImportJobRow[];

  for (const prev of completedRows) {
    if (!prev.video_id) continue;
    const existingRec = getVideoRecordById(db, prev.video_id);
    if (existingRec && videoFileExistsOnDisk(existingRec)) {
      throw new MegaImportError(
        `This MEGA video is already in the Video Library (#${existingRec.id} — ${existingRec.original_display_name}).`,
        409,
        'VIDEO_ALREADY_IMPORTED',
        { existingVideo: toVideoAdminMeta(existingRec) ?? undefined }
      );
    }
  }

  const jobUid = `mega_${crypto.randomBytes(10).toString('hex')}`;
  const adminUsername = String(params.adminUsername || 'admin').slice(0, 64);

  const info = db
    .prepare(
      `INSERT INTO mega_import_jobs (
         job_uid, store_category, file_handle_hash, file_name, status,
         downloaded_bytes, total_bytes, progress_percent, speed_bytes_per_sec,
         max_bytes, created_by_admin_id, created_by_username
       ) VALUES (?, ?, ?, '', 'QUEUED', 0, 0, 0, 0, ?, ?, ?)`
    )
    .run(jobUid, storeCategory, fileHandleHash, maxBytes, params.adminId ?? null, adminUsername);

  const jobId = Number(info.lastInsertRowid);
  const createdRow = db
    .prepare('SELECT * FROM mega_import_jobs WHERE id = ?')
    .get(jobId) as MegaImportJobRow;

  // Run download asynchronously on the server without blocking the HTTP response.
  setImmediate(() => {
    void runMegaImportWorker({
      db,
      jobId,
      canonicalUrl,
      storeCategory,
      maxBytes,
      adminId: params.adminId ?? null,
      adminUsername,
    });
  });

  return toPublicJob(db, createdRow);
}

export function cancelMegaImportJob(
  db: Database.Database,
  idOrUid: string | number
): MegaImportJobPublic | null {
  const row = getJobRowByIdOrUid(db, idOrUid);
  if (!row) return null;

  if (!ACTIVE_STATUSES.includes(row.status)) {
    return toPublicJob(db, row);
  }

  const active = activeJobs.get(row.id);
  if (active) {
    active.destroy();
  }

  setJobFailedOrCancelled(
    db,
    row.id,
    'CANCELLED',
    'CANCELLED',
    'Download cancelled by administrator.'
  );

  const updated = db
    .prepare('SELECT * FROM mega_import_jobs WHERE id = ?')
    .get(row.id) as MegaImportJobRow;
  return toPublicJob(db, updated);
}

export function retryMegaImportJob(
  db: Database.Database,
  idOrUid: string | number,
  params: {
    rawUrl: unknown;
    adminId?: number | null;
    adminUsername?: string;
  }
): MegaImportJobPublic {
  const prev = getJobRowByIdOrUid(db, idOrUid);
  if (!prev) {
    throw new MegaImportError('Import job not found.', 404, 'JOB_NOT_FOUND');
  }
  if (ACTIVE_STATUSES.includes(prev.status)) {
    throw new MegaImportError(
      'This import job is still running and cannot be retried yet.',
      409,
      'IMPORT_IN_PROGRESS',
      { activeJob: toPublicJob(db, prev) }
    );
  }
  return startMegaImportJob(db, {
    rawUrl: params.rawUrl,
    storeCategory: prev.store_category,
    adminId: params.adminId,
    adminUsername: params.adminUsername,
  });
}
