import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CloudDownload,
  Eye,
  Film,
  HardDrive,
  Link2,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Smartphone,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { ApiError, apiRequest } from '../api';
import type {
  Language,
  MegaImportJob,
  VideoLibraryItem,
  VideoLibrarySummary,
  VideoUploadSource,
  VideoUsageRef,
} from '../types';

interface AdminVideoLibraryPanelProps {
  lang: Language;
}

type SourceFilter = 'ALL' | VideoUploadSource;

function formatMb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0.0 MB';
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '0 KB/s';
  if (bytesPerSec >= 1024 * 1024) {
    return `${(bytesPerSec / (1024 * 1024)).toFixed(2)} MB/s`;
  }
  return `${Math.round(bytesPerSec / 1024)} KB/s`;
}

const ACTIVE_MEGA_STATUSES = new Set([
  'QUEUED',
  'RESOLVING',
  'DOWNLOADING',
  'VALIDATING',
]);

function formatDate(raw: string): string {
  if (!raw) return '—';
  const normalized = raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function sourceBadgeClass(source?: VideoUploadSource): string {
  if (source === 'MEGA') return 'bg-rose-50 text-rose-700 border-rose-200';
  if (source === 'VPS') return 'bg-slate-100 text-slate-700 border-slate-200';
  return 'bg-sky-50 text-sky-700 border-sky-200';
}

function storeBadgeClass(storeLabel: VideoUsageRef['storeLabel']): string {
  if (storeLabel === 'VIP STORE') return 'bg-amber-50 text-amber-800 border-amber-200';
  if (storeLabel === 'FREE STORE') return 'bg-emerald-50 text-emerald-800 border-emerald-200';
  return 'bg-indigo-50 text-indigo-800 border-indigo-200';
}

export function AdminVideoLibraryPanel({ lang }: AdminVideoLibraryPanelProps) {
  const tr = useCallback(
    (en: string, ar: string) => (lang === 'ar' ? ar : en),
    [lang]
  );

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [videos, setVideos] = useState<VideoLibraryItem[]>([]);
  const [summary, setSummary] = useState<VideoLibrarySummary>({
    totalCount: 0,
    linkedCount: 0,
    unlinkedCount: 0,
    totalStorageBytes: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [search, setSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('ALL');

  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);

  // MEGA direct server-side import state
  const [showMegaPanel, setShowMegaPanel] = useState(false);
  const [megaUrl, setMegaUrl] = useState('');
  const [megaStarting, setMegaStarting] = useState(false);
  const [megaCancelling, setMegaCancelling] = useState(false);
  const [megaJob, setMegaJob] = useState<MegaImportJob | null>(null);
  const [megaError, setMegaError] = useState('');

  const isMegaActive = Boolean(megaJob && ACTIVE_MEGA_STATUSES.has(megaJob.status));

  const [previewVideo, setPreviewVideo] = useState<VideoLibraryItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<VideoLibraryItem | null>(null);
  const [blockedRefs, setBlockedRefs] = useState<VideoUsageRef[] | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadLibrary = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (sourceFilter !== 'ALL') qs.set('source', sourceFilter);
      const data = await apiRequest<{
        ok: boolean;
        videos: VideoLibraryItem[];
        summary: VideoLibrarySummary;
      }>(`/api/admin/videos/library?${qs.toString()}`);
      setVideos(Array.isArray(data.videos) ? data.videos : []);
      if (data.summary) setSummary(data.summary);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : tr('Failed to load video library.', 'تعذر تحميل مكتبة الفيديو.')
      );
    } finally {
      setLoading(false);
    }
  }, [search, sourceFilter, tr]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadLibrary();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [loadLibrary]);

  useEffect(() => {
    if (!megaJob || !ACTIVE_MEGA_STATUSES.has(megaJob.status)) return;
    let cancelled = false;
    const jobRef = megaJob.jobUid || String(megaJob.id);
    const poll = async () => {
      try {
        const res = await apiRequest<{ ok: boolean; job: MegaImportJob }>(
          `/api/admin/videos/mega-import/${encodeURIComponent(jobRef)}`
        );
        if (cancelled || !res.job) return;
        setMegaJob(res.job);
        if (res.job.status === 'COMPLETED') {
          setMegaError('');
          setMegaUrl('');
          setToast(
            tr(
              `MEGA import complete: "${res.job.fileName}" added to Video Library.`,
              `اكتمل الاستيراد من MEGA: تمت إضافة "${res.job.fileName}" إلى المكتبة.`
            )
          );
          void loadLibrary();
        } else if (res.job.status === 'FAILED') {
          setMegaError(
            res.job.errorMessage || tr('MEGA import failed.', 'فشل استيراد MEGA.')
          );
        }
      } catch {
        // retry on next tick
      }
    };
    const timer = window.setInterval(() => {
      void poll();
    }, 700);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [megaJob?.id, megaJob?.jobUid, megaJob?.status, loadLibrary, tr]);

  const handleStartMegaImport = async (isRetry = false) => {
    const trimmed = megaUrl.trim();
    if (!trimmed) {
      setMegaError(
        tr('Paste a public MEGA MP4 file link first.', 'الصق رابط ملف MP4 عام من MEGA أولاً.')
      );
      return;
    }
    setMegaError('');
    setToast('');
    setMegaStarting(true);
    try {
      const endpoint =
        isRetry && megaJob
          ? `/api/admin/videos/mega-import/${encodeURIComponent(megaJob.jobUid)}/retry`
          : '/api/admin/videos/mega-import';
      const body = isRetry
        ? { url: trimmed }
        : { url: trimmed, storeCategory: 'vip-store' };
      const res = await apiRequest<{ ok: boolean; job: MegaImportJob }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setMegaJob(res.job);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const code = String(err.data?.code || '');
        if (code === 'IMPORT_IN_PROGRESS' && err.data?.job) {
          setMegaJob(err.data.job as MegaImportJob);
          setMegaError('');
          return;
        }
      }
      setMegaError(
        err instanceof Error ? err.message : tr('Failed to start MEGA import.', 'تعذر بدء استيراد MEGA.')
      );
    } finally {
      setMegaStarting(false);
    }
  };

  const handleCancelMegaImport = async () => {
    if (!megaJob) return;
    setMegaCancelling(true);
    try {
      const res = await apiRequest<{ ok: boolean; job: MegaImportJob }>(
        `/api/admin/videos/mega-import/${encodeURIComponent(megaJob.jobUid)}/cancel`,
        { method: 'POST' }
      );
      setMegaJob(res.job);
    } catch (err) {
      setMegaError(
        err instanceof Error ? err.message : tr('Failed to cancel import.', 'تعذر إلغاء التنزيل.')
      );
    } finally {
      setMegaCancelling(false);
    }
  };

  const megaStatusLabel = (status: MegaImportJob['status']) => {
    switch (status) {
      case 'QUEUED':
        return tr('Queued on server...', 'في قائمة الانتظار...');
      case 'RESOLVING':
        return tr('Resolving MEGA file...', 'جاري التحقق من ملف MEGA...');
      case 'DOWNLOADING':
        return tr('Downloading to server...', 'جاري التنزيل إلى الخادم...');
      case 'VALIDATING':
        return tr('Validating MP4 integrity...', 'جاري فحص سلامة MP4...');
      case 'COMPLETED':
        return tr('SUCCESS', 'تم بنجاح');
      case 'CANCELLED':
        return tr('Cancelled', 'تم الإلغاء');
      case 'FAILED':
      default:
        return tr('Failed', 'فشل');
    }
  };

  const handleUploadNew = (file: File | undefined) => {
    if (!file) return;
    setError('');
    setToast('');

    const isMp4 =
      file.type === 'video/mp4' || file.name.toLowerCase().endsWith('.mp4');
    if (!isMp4) {
      setError(tr('Only MP4 video files are supported.', 'يُدعم رفع ملفات MP4 فقط.'));
      return;
    }
    if (file.size > 500 * 1024 * 1024) {
      setError(
        tr(
          'Video exceeds maximum allowed size (500 MB).',
          'حجم الفيديو يتجاوز الحد المسموح (500 ميجابايت).'
        )
      );
      return;
    }

    const formData = new FormData();
    formData.append('video', file);
    formData.append('uploadSource', 'PHONE');

    setUploading(true);
    setUploadProgress(0);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/admin/videos/upload', true);
    xhr.withCredentials = true;
    xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && evt.total > 0) {
        setUploadProgress(Math.round((evt.loaded / evt.total) * 100));
      }
    };

    xhr.onload = () => {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
      let payload: Record<string, unknown> = {};
      try {
        payload = JSON.parse(xhr.responseText || '{}') as Record<string, unknown>;
      } catch {
        payload = {};
      }

      if (xhr.status >= 200 && xhr.status < 300) {
        setToast(
          tr(
            'Video uploaded to Shared Video Library.',
            'تم رفع الفيديو إلى المكتبة المشتركة.'
          )
        );
        void loadLibrary();
      } else {
        setError(
          (typeof payload.error === 'string' && payload.error) ||
            tr('Video upload failed.', 'فشل رفع الفيديو.')
        );
      }
    };

    xhr.onerror = () => {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
      setError(
        tr('Network error while uploading video.', 'حدث خطأ في الشبكة أثناء الرفع.')
      );
    };

    xhr.send(formData);
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setError('');
    setToast('');
    try {
      await apiRequest(`/api/admin/videos/${deleteTarget.id}`, {
        method: 'DELETE',
      });
      setToast(
        tr(
          `Deleted "${deleteTarget.original_display_name}" permanently.`,
          `تم حذف "${deleteTarget.original_display_name}" نهائياً.`
        )
      );
      setDeleteTarget(null);
      setBlockedRefs(null);
      void loadLibrary();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const linked = Array.isArray(err.data?.linkedProducts)
          ? (err.data.linkedProducts as VideoUsageRef[])
          : deleteTarget.linked_products;
        setBlockedRefs(linked);
      } else {
        setError(
          err instanceof Error
            ? err.message
            : tr('Failed to delete video.', 'فشل حذف الفيديو.')
        );
        setDeleteTarget(null);
        setBlockedRefs(null);
      }
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-4" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white border border-[#DFD2B2] rounded-2xl p-4 sm:p-5">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#9E7618]/15 border border-[#DFD2B2] flex items-center justify-center shrink-0">
            <Film className="w-5 h-5 text-[#7A5B11]" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-bold text-[#3D2E0A]">
              {tr('VIDEO LIBRARY', 'مكتبة الفيديو')}
            </h2>
            <p className="text-xs text-[#7A5B11]">
              {tr(
                'Shared VPS videos reusable across VIP STORE, FREE STORE, and FREE VIDEOS without duplication.',
                'فيديوهات مشتركة على الخادم قابلة لإعادة الاستخدام بين VIP وFREE دون تكرار الملفات.'
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadLibrary()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#DFD2B2] bg-[#FCFBF7] hover:bg-[#FAF7F0] text-xs font-semibold text-[#7A5B11] disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            {tr('Refresh', 'تحديث')}
          </button>

          <button
            type="button"
            onClick={() => setShowMegaPanel((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-xs font-bold transition-colors ${
              showMegaPanel || isMegaActive
                ? 'bg-rose-600 border-rose-600 text-white hover:bg-rose-700'
                : 'bg-rose-50 border-rose-200 text-rose-700 hover:bg-rose-100'
            }`}
          >
            {isMegaActive ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <CloudDownload className="w-4 h-4" />
            )}
            <span>
              {isMegaActive && megaJob
                ? `${megaJob.progressPercent}%`
                : tr('Import from MEGA', 'استيراد من MEGA')}
            </span>
          </button>

          <label
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#9E7618] hover:bg-[#7A5B11] text-white text-xs font-bold transition-colors ${
              uploading ? 'opacity-70 cursor-wait' : 'cursor-pointer'
            }`}
          >
            {uploading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Upload className="w-4 h-4" />
            )}
            <span>
              {uploading
                ? `${uploadProgress}%`
                : tr('Upload New Video', 'رفع فيديو جديد')}
            </span>
            <input
              ref={fileInputRef}
              type="file"
              accept="video/mp4,.mp4"
              className="hidden"
              disabled={uploading}
              onChange={(e) => handleUploadNew(e.target.files?.[0])}
            />
          </label>
        </div>
      </div>

      {/* Inline MEGA Direct Import Panel */}
      {showMegaPanel && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50/50 p-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-rose-900">
                {tr('MEGA Direct Server-Side Import', 'استيراد الفيديو مباشرة من MEGA إلى الخادم')}
              </h3>
              <p className="text-xs text-rose-800/80">
                {tr(
                  'Downloads the real MP4 video directly to VPS storage (max 500 MB for Library / VIP Store). The MEGA link is never saved.',
                  'يقوم بتنزيل ملف MP4 الفعلي مباشرة على الخادم (حد أقصى 500 ميجابايت للمكتبة ومتجر VIP). لا يتم حفظ رابط MEGA.'
                )}
              </p>
            </div>
            {!isMegaActive && (
              <button
                type="button"
                onClick={() => setShowMegaPanel(false)}
                className="p-1 rounded-lg text-rose-700 hover:bg-rose-100"
                aria-label={tr('Close', 'إغلاق')}
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="url"
              value={megaUrl}
              disabled={isMegaActive || megaStarting}
              onChange={(e) => {
                setMegaUrl(e.target.value);
                setMegaError('');
              }}
              placeholder="https://mega.nz/file/...#..."
              className="flex-1 px-3 py-2.5 rounded-lg border border-rose-200 bg-white text-xs text-[#3D2E0A] focus:outline-none focus:ring-2 focus:ring-rose-300 disabled:opacity-60"
            />
            {isMegaActive ? (
              <button
                type="button"
                disabled={megaCancelling}
                onClick={() => void handleCancelMegaImport()}
                className="px-4 py-2.5 rounded-lg bg-slate-700 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 shrink-0"
              >
                <X className="w-4 h-4" />
                {tr('Cancel', 'إلغاء')}
              </button>
            ) : (
              <button
                type="button"
                disabled={megaStarting || !megaUrl.trim()}
                onClick={() => void handleStartMegaImport(false)}
                className="px-4 py-2.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 shrink-0"
              >
                {megaStarting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CloudDownload className="w-4 h-4" />
                )}
                {tr('IMPORT VIDEO', 'استيراد الفيديو')}
              </button>
            )}
          </div>

          {megaJob && (
            <div className="rounded-xl border border-[#DFD2B2] bg-white p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-bold text-[#3D2E0A] inline-flex items-center gap-1.5">
                  {ACTIVE_MEGA_STATUSES.has(megaJob.status) && (
                    <Loader2 className="w-4 h-4 text-rose-600 animate-spin" />
                  )}
                  {megaJob.status === 'COMPLETED' && (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  )}
                  {(megaJob.status === 'FAILED' || megaJob.status === 'CANCELLED') && (
                    <AlertTriangle className="w-4 h-4 text-rose-600" />
                  )}
                  <span>{megaStatusLabel(megaJob.status)}</span>
                </span>
                <span className="font-bold text-[#7A5B11]">{megaJob.progressPercent}%</span>
              </div>

              {megaJob.fileName && (
                <p className="text-[11px] text-[#7A5B11] truncate" title={megaJob.fileName}>
                  {megaJob.fileName}
                </p>
              )}

              <div className="w-full h-2.5 rounded-full bg-[#EFE7D4] overflow-hidden">
                <div
                  className={`h-full transition-all duration-200 ${
                    megaJob.status === 'COMPLETED'
                      ? 'bg-emerald-600'
                      : megaJob.status === 'FAILED' || megaJob.status === 'CANCELLED'
                      ? 'bg-rose-500'
                      : 'bg-rose-600'
                  }`}
                  style={{ width: `${Math.min(100, Math.max(0, megaJob.progressPercent))}%` }}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#7A5B11]">
                <span>
                  {formatMb(megaJob.downloadedBytes)} /{' '}
                  {megaJob.totalBytes > 0 ? formatMb(megaJob.totalBytes) : '—'}
                </span>
                <span>
                  {megaJob.status === 'DOWNLOADING' ? formatSpeed(megaJob.speedBytesPerSec) : ''}
                </span>
              </div>

              {(megaJob.status === 'FAILED' || megaJob.status === 'CANCELLED') && megaUrl.trim() && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={megaStarting}
                    onClick={() => void handleStartMegaImport(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#DFD2B2] bg-[#FCFBF7] hover:bg-[#FAF7F0] text-xs font-semibold text-[#7A5B11]"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    {tr('Retry Import', 'إعادة المحاولة')}
                  </button>
                </div>
              )}
            </div>
          )}

          {megaError && (
            <div className="rounded-lg border border-rose-200 bg-rose-100/70 px-3 py-2 text-xs text-rose-800 font-medium">
              {megaError}
            </div>
          )}
        </div>
      )}

      {/* Upload Progress */}
      {uploading && (
        <div className="rounded-xl border border-[#DFD2B2] bg-white p-3.5 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold text-[#7A5B11]">
            <span>{tr('Uploading MP4 to Shared Video Library...', 'جاري رفع الفيديو إلى المكتبة المشتركة...')}</span>
            <span>{uploadProgress}%</span>
          </div>
          <div className="w-full h-2 rounded-full bg-[#EFE7D4] overflow-hidden">
            <div
              className="h-full bg-[#9E7618] transition-all duration-150"
              style={{ width: `${uploadProgress}%` }}
            />
          </div>
        </div>
      )}

      {/* Alerts */}
      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700 font-medium flex items-center justify-between gap-2">
          <span>{error}</span>
          <button type="button" onClick={() => setError('')}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      {toast && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800 font-medium flex items-center justify-between gap-2">
          <span>{toast}</span>
          <button type="button" onClick={() => setToast('')}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-[#DFD2B2] bg-white p-3.5">
          <p className="text-[11px] font-semibold text-[#7A5B11]">
            {tr('Total Videos', 'إجمالي الفيديوهات')}
          </p>
          <p className="text-xl font-bold text-[#3D2E0A] mt-0.5">{summary.totalCount}</p>
        </div>
        <div className="rounded-xl border border-[#DFD2B2] bg-white p-3.5">
          <p className="text-[11px] font-semibold text-[#7A5B11]">
            {tr('Total Storage', 'المساحة المستخدمة')}
          </p>
          <p className="text-xl font-bold text-[#3D2E0A] mt-0.5">
            {formatMb(summary.totalStorageBytes)}
          </p>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5">
          <p className="text-[11px] font-semibold text-emerald-800">
            {tr('In Use (Protected)', 'مستخدم (محمي)')}
          </p>
          <p className="text-xl font-bold text-emerald-900 mt-0.5">{summary.linkedCount}</p>
        </div>
        <div className="rounded-xl border border-[#DFD2B2] bg-[#FCFBF7] p-3.5">
          <p className="text-[11px] font-semibold text-[#7A5B11]">
            {tr('Unused', 'غير مرتبط')}
          </p>
          <p className="text-xl font-bold text-[#3D2E0A] mt-0.5">{summary.unlinkedCount}</p>
        </div>
      </div>

      {/* Search & Filter Bar */}
      <div className="rounded-xl border border-[#DFD2B2] bg-white p-3 flex flex-col sm:flex-row gap-2.5">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[#9E7618] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={tr('Search videos by filename or ID...', 'ابحث باسم الفيديو أو الرقم...')}
            className="w-full ps-9 pe-3 py-2 rounded-lg border border-[#DFD2B2] bg-[#FCFBF7] text-xs text-[#3D2E0A] focus:outline-none focus:ring-2 focus:ring-[#9E7618]/40"
          />
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          {(['ALL', 'PHONE', 'MEGA', 'VPS'] as SourceFilter[]).map((src) => (
            <button
              key={src}
              type="button"
              onClick={() => setSourceFilter(src)}
              className={`px-3 py-1.5 rounded-lg text-[11px] font-bold border transition-colors ${
                sourceFilter === src
                  ? 'bg-[#9E7618] text-white border-[#9E7618]'
                  : 'bg-[#FCFBF7] text-[#7A5B11] border-[#DFD2B2] hover:bg-[#FAF7F0]'
              }`}
            >
              {src}
            </button>
          ))}
        </div>
      </div>

      {/* Table / Cards */}
      <div className="rounded-2xl border border-[#DFD2B2] bg-white overflow-hidden">
        {loading && videos.length === 0 ? (
          <div className="p-10 text-center text-xs text-[#7A5B11]">
            {tr('Loading video library...', 'جاري تحميل مكتبة الفيديو...')}
          </div>
        ) : videos.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <HardDrive className="w-9 h-9 text-[#DFD2B2] mx-auto" />
            <p className="text-sm font-bold text-[#7A5B11]">
              {tr('No videos in the library yet.', 'لا توجد فيديوهات في المكتبة حالياً.')}
            </p>
            <p className="text-xs text-[#7A5B11]/80">
              {tr(
                'Upload an MP4 video here or from any product editor to share it across stores.',
                'ارفع فيديو MP4 هنا أو من محرر أي منتج لإعادة استخدامه عبر المتاجر.'
              )}
            </p>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-start border-collapse">
                <thead>
                  <tr className="bg-[#FAF7F0] border-b border-[#EFE7D4] text-[11px] font-bold text-[#7A5B11]">
                    <th className="py-3 px-4 text-start">{tr('Filename', 'اسم الملف')}</th>
                    <th className="py-3 px-3 text-start">{tr('Size', 'الحجم')}</th>
                    <th className="py-3 px-3 text-start">{tr('Uploaded', 'تاريخ الرفع')}</th>
                    <th className="py-3 px-3 text-start">{tr('Source', 'المصدر')}</th>
                    <th className="py-3 px-3 text-start">{tr('Status', 'الحالة')}</th>
                    <th className="py-3 px-3 text-start">{tr('Linked Products', 'المنتجات المرتبطة')}</th>
                    <th className="py-3 px-4 text-end">{tr('Actions', 'الإجراءات')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFE7D4]">
                  {videos.map((v) => {
                    const source = v.upload_source || 'PHONE';
                    return (
                      <tr key={v.id} className="hover:bg-[#FCFBF7] align-top">
                        <td className="py-3 px-4">
                          <div className="font-bold text-xs text-[#3D2E0A] max-w-[260px] break-all">
                            {v.original_display_name}
                          </div>
                          <div className="text-[10px] text-[#7A5B11] mt-0.5">ID #{v.id}</div>
                        </td>
                        <td className="py-3 px-3 text-xs text-[#3D2E0A] whitespace-nowrap">
                          {formatMb(v.file_size_bytes)}
                        </td>
                        <td className="py-3 px-3 text-xs text-[#7A5B11] whitespace-nowrap">
                          {formatDate(v.uploaded_at)}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-bold ${sourceBadgeClass(
                              source
                            )}`}
                          >
                            <Smartphone className="w-2.5 h-2.5" />
                            {source}
                          </span>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          {v.available ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-emerald-200 bg-emerald-50 text-emerald-700 text-[10px] font-semibold">
                              <CheckCircle2 className="w-3 h-3" />
                              {tr('Available', 'متاح')}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-rose-200 bg-rose-50 text-rose-700 text-[10px] font-semibold">
                              <AlertTriangle className="w-3 h-3" />
                              {tr('Missing', 'مفقود')}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-3">
                          <div className="space-y-1.5">
                            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#3D2E0A]">
                              <Link2 className="w-3 h-3 text-[#9E7618]" />
                              {v.usage_count}
                            </span>
                            {v.linked_products.length > 0 && (
                              <div className="flex flex-wrap gap-1">
                                {v.linked_products.map((ref) => (
                                  <span
                                    key={`${ref.entityType}-${ref.id}`}
                                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-semibold ${storeBadgeClass(
                                      ref.storeLabel
                                    )}`}
                                  >
                                    <span>{ref.storeLabel}:</span>
                                    <span className="max-w-[140px] truncate">{ref.name}</span>
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-end whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {v.available && (
                              <button
                                type="button"
                                onClick={() => setPreviewVideo(v)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#DFD2B2] bg-[#FCFBF7] hover:bg-[#FAF7F0] text-[11px] font-semibold text-[#7A5B11]"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                {tr('Preview', 'معاينة')}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setDeleteTarget(v);
                                setBlockedRefs(v.usage_count > 0 ? v.linked_products : null);
                              }}
                              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold ${
                                v.usage_count > 0
                                  ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                                  : 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
                              }`}
                            >
                              {v.usage_count > 0 ? (
                                <ShieldAlert className="w-3.5 h-3.5" />
                              ) : (
                                <Trash2 className="w-3.5 h-3.5" />
                              )}
                              {tr('Delete', 'حذف')}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="lg:hidden divide-y divide-[#EFE7D4]">
              {videos.map((v) => {
                const source = v.upload_source || 'PHONE';
                return (
                  <div key={v.id} className="p-3.5 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[#3D2E0A] break-all">
                          {v.original_display_name}
                        </p>
                        <p className="text-[11px] text-[#7A5B11] mt-0.5">
                          #{v.id} • {formatMb(v.file_size_bytes)} • {formatDate(v.uploaded_at)}
                        </p>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-bold shrink-0 ${sourceBadgeClass(
                          source
                        )}`}
                      >
                        {source}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      {v.available ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-emerald-200 bg-emerald-50 text-emerald-700 text-[10px] font-semibold">
                          <CheckCircle2 className="w-3 h-3" />
                          {tr('Available', 'متاح')}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-rose-200 bg-rose-50 text-rose-700 text-[10px] font-semibold">
                          <AlertTriangle className="w-3 h-3" />
                          {tr('Missing on Disk', 'مفقود على الخادم')}
                        </span>
                      )}
                      <span className="text-[11px] font-semibold text-[#7A5B11] inline-flex items-center gap-1">
                        <Link2 className="w-3 h-3" />
                        {tr(`${v.usage_count} linked`, `${v.usage_count} مرتبط`)}
                      </span>
                    </div>

                    {v.linked_products.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {v.linked_products.map((ref) => (
                          <span
                            key={`${ref.entityType}-${ref.id}`}
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-semibold ${storeBadgeClass(
                              ref.storeLabel
                            )}`}
                          >
                            <span>{ref.storeLabel}:</span>
                            <span className="max-w-[160px] truncate">{ref.name}</span>
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="flex items-center gap-2 pt-1">
                      {v.available && (
                        <button
                          type="button"
                          onClick={() => setPreviewVideo(v)}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#DFD2B2] bg-[#FCFBF7] text-xs font-semibold text-[#7A5B11]"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          {tr('Preview', 'معاينة')}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteTarget(v);
                          setBlockedRefs(v.usage_count > 0 ? v.linked_products : null);
                        }}
                        className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold ${
                          v.usage_count > 0
                            ? 'border-amber-200 bg-amber-50 text-amber-800'
                            : 'border-rose-200 bg-rose-50 text-rose-700'
                        }`}
                      >
                        {v.usage_count > 0 ? (
                          <ShieldAlert className="w-3.5 h-3.5" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                        {tr('Delete', 'حذف')}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* Preview Modal */}
      {previewVideo && (
        <div
          className="fixed inset-0 z-[70] bg-black/75 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPreviewVideo(null);
          }}
        >
          <div className="w-full max-w-2xl bg-white rounded-2xl border border-[#DFD2B2] overflow-hidden shadow-2xl">
            <div className="px-4 py-3 bg-[#FAF7F0] border-b border-[#EFE7D4] flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-[#3D2E0A] truncate">
                  {previewVideo.original_display_name}
                </h3>
                <p className="text-[11px] text-[#7A5B11]">
                  #{previewVideo.id} • {formatMb(previewVideo.file_size_bytes)} •{' '}
                  {previewVideo.upload_source || 'PHONE'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewVideo(null)}
                className="p-1.5 rounded-lg hover:bg-[#EFE7D4] text-[#7A5B11]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="bg-black">
              <video
                src={`/api/admin/videos/${previewVideo.id}/stream`}
                controls
                playsInline
                preload="metadata"
                className="w-full max-h-[65vh] block"
              />
            </div>
          </div>
        </div>
      )}

      {/* Protected Delete Confirmation Modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-[70] bg-black/65 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !deleting) {
              setDeleteTarget(null);
              setBlockedRefs(null);
            }
          }}
        >
          <div className="w-full max-w-md bg-white rounded-2xl border border-[#DFD2B2] p-5 space-y-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                  blockedRefs && blockedRefs.length > 0
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-rose-100 text-rose-700'
                }`}
              >
                {blockedRefs && blockedRefs.length > 0 ? (
                  <ShieldAlert className="w-5 h-5" />
                ) : (
                  <Trash2 className="w-5 h-5" />
                )}
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-[#3D2E0A]">
                  {blockedRefs && blockedRefs.length > 0
                    ? tr('Video Is Protected (In Use)', 'الفيديو محمي (قيد الاستخدام)')
                    : tr('Delete Video Permanently?', 'حذف الفيديو نهائياً؟')}
                </h3>
                <p className="text-xs text-[#7A5B11] mt-1 break-all">
                  {deleteTarget.original_display_name} (#{deleteTarget.id})
                </p>
              </div>
            </div>

            {blockedRefs && blockedRefs.length > 0 ? (
              <div className="space-y-2.5">
                <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg p-3">
                  {tr(
                    'This video cannot be deleted because it is still linked to the following products. Unlink or remove those products first:',
                    'لا يمكن حذف هذا الفيديو لأنه لا يزال مرتبطاً بالمنتجات التالية. قم بإلغاء ربطه منها أولاً:'
                  )}
                </p>
                <div className="max-h-40 overflow-y-auto space-y-1.5">
                  {blockedRefs.map((ref) => (
                    <div
                      key={`${ref.entityType}-${ref.id}`}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-[#EFE7D4] bg-[#FCFBF7] text-xs"
                    >
                      <span className="font-semibold text-[#3D2E0A] truncate">{ref.name}</span>
                      <span
                        className={`px-2 py-0.5 rounded border text-[10px] font-bold shrink-0 ${storeBadgeClass(
                          ref.storeLabel
                        )}`}
                      >
                        {ref.storeLabel}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="flex justify-end pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setDeleteTarget(null);
                      setBlockedRefs(null);
                    }}
                    className="px-4 py-2 rounded-lg bg-[#9E7618] text-white text-xs font-bold hover:bg-[#7A5B11]"
                  >
                    {tr('Understood', 'حسناً')}
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-xs text-[#7A5B11]">
                  {tr(
                    'This video has 0 linked products. Deleting it will permanently remove the MP4 file from VPS storage. This cannot be undone.',
                    'هذا الفيديو غير مرتبط بأي منتج. سيؤدي حذفه إلى إزالة ملف MP4 نهائياً من الخادم ولا يمكن التراجع.'
                  )}
                </p>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => {
                      setDeleteTarget(null);
                      setBlockedRefs(null);
                    }}
                    className="px-3.5 py-2 rounded-lg border border-[#DFD2B2] bg-white text-xs font-semibold text-[#7A5B11]"
                  >
                    {tr('Cancel', 'إلغاء')}
                  </button>
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => void handleConfirmDelete()}
                    className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold disabled:opacity-50 inline-flex items-center gap-1.5"
                  >
                    {deleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    {tr('Delete Permanently', 'حذف نهائي')}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
