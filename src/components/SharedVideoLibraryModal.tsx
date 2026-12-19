import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Eye,
  Film,
  HardDrive,
  Link2,
  RefreshCw,
  Search,
  Smartphone,
  X,
} from 'lucide-react';
import { apiRequest } from '../api';
import type { Language, VideoLibraryItem, VideoUploadSource } from '../types';

interface SharedVideoLibraryModalProps {
  open: boolean;
  selectedVideoId?: number | null;
  maxSizeMb?: number;
  onSelect: (video: VideoLibraryItem) => void;
  onClose: () => void;
  lang: Language;
}

type SourceFilter = 'ALL' | VideoUploadSource;

function formatMb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0.0 MB';
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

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

function storeBadgeClass(storeLabel: 'VIP STORE' | 'FREE STORE' | 'FREE VIDEOS'): string {
  if (storeLabel === 'VIP STORE') return 'bg-amber-50 text-amber-800 border-amber-200';
  if (storeLabel === 'FREE STORE') return 'bg-emerald-50 text-emerald-800 border-emerald-200';
  return 'bg-indigo-50 text-indigo-800 border-indigo-200';
}

export function SharedVideoLibraryModal({
  open,
  selectedVideoId,
  maxSizeMb,
  onSelect,
  onClose,
  lang,
}: SharedVideoLibraryModalProps) {
  const tr = useCallback(
    (en: string, ar: string) => (lang === 'ar' ? ar : en),
    [lang]
  );

  const [videos, setVideos] = useState<VideoLibraryItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('ALL');
  const [previewId, setPreviewId] = useState<number | null>(null);
  const [pickedId, setPickedId] = useState<number | null>(selectedVideoId ?? null);

  useEffect(() => {
    if (open) {
      setPickedId(selectedVideoId ?? null);
      setPreviewId(null);
    }
  }, [open, selectedVideoId]);

  const loadLibrary = useCallback(async () => {
    if (!open) return;
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (sourceFilter !== 'ALL') qs.set('source', sourceFilter);
      const data = await apiRequest<{ ok: boolean; videos: VideoLibraryItem[] }>(
        `/api/admin/videos/library?${qs.toString()}`
      );
      setVideos(Array.isArray(data.videos) ? data.videos : []);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : tr('Failed to load video library.', 'تعذر تحميل مكتبة الفيديو.')
      );
    } finally {
      setLoading(false);
    }
  }, [open, search, sourceFilter, tr]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      void loadLibrary();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [open, loadLibrary]);

  if (!open) return null;

  const maxBytes = maxSizeMb && maxSizeMb > 0 ? maxSizeMb * 1024 * 1024 : null;
  const pickedVideo = videos.find((v) => v.id === pickedId) || null;
  const pickedExceedsLimit = Boolean(
    pickedVideo && maxBytes !== null && pickedVideo.file_size_bytes > maxBytes
  );

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/65 flex items-center justify-center p-3 sm:p-4"
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-3xl max-h-[90vh] bg-white rounded-2xl border border-[#DFD2B2] shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 bg-[#FAF7F0] border-b border-[#EFE7D4] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-[#9E7618]/15 border border-[#DFD2B2] flex items-center justify-center shrink-0">
              <Film className="w-5 h-5 text-[#7A5B11]" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold text-[#3D2E0A] truncate">
                {tr('Select Existing Video', 'اختيار فيديو موجود')}
              </h3>
              <p className="text-[11px] text-[#7A5B11] truncate">
                {tr(
                  'Reuse an uploaded VPS video without re-uploading or duplicating storage.',
                  'أعد استخدام فيديو مرفوع على الخادم دون إعادة رفعه أو تكرار مساحته.'
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#7A5B11] hover:bg-[#EFE7D4] transition-colors shrink-0"
            aria-label={tr('Close', 'إغلاق')}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Search & Filters */}
        <div className="px-4 sm:px-5 py-3 border-b border-[#EFE7D4] bg-[#FCFBF7] flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#9E7618] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={tr('Search by filename or ID...', 'ابحث باسم الملف أو الرقم...')}
              className="w-full ps-9 pe-3 py-2 rounded-lg border border-[#DFD2B2] bg-white text-xs text-[#3D2E0A] focus:outline-none focus:ring-2 focus:ring-[#9E7618]/40"
            />
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            {(['ALL', 'PHONE', 'MEGA', 'VPS'] as SourceFilter[]).map((src) => (
              <button
                key={src}
                type="button"
                onClick={() => setSourceFilter(src)}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-colors ${
                  sourceFilter === src
                    ? 'bg-[#9E7618] text-white border-[#9E7618]'
                    : 'bg-white text-[#7A5B11] border-[#DFD2B2] hover:bg-[#FAF7F0]'
                }`}
              >
                {src}
              </button>
            ))}
            <button
              type="button"
              onClick={() => void loadLibrary()}
              disabled={loading}
              className="p-1.5 rounded-lg border border-[#DFD2B2] bg-white text-[#7A5B11] hover:bg-[#FAF7F0] disabled:opacity-50"
              title={tr('Refresh', 'تحديث')}
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* List */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-2.5 bg-[#FCFBF7]/50">
          {error && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
              {error}
            </div>
          )}

          {loading && videos.length === 0 ? (
            <div className="py-12 text-center text-xs text-[#7A5B11]">
              {tr('Loading shared video library...', 'جاري تحميل مكتبة الفيديو...')}
            </div>
          ) : videos.length === 0 ? (
            <div className="py-12 text-center space-y-1.5">
              <HardDrive className="w-8 h-8 text-[#DFD2B2] mx-auto" />
              <p className="text-xs font-semibold text-[#7A5B11]">
                {tr('No videos found in the library.', 'لا توجد فيديوهات في المكتبة.')}
              </p>
              <p className="text-[11px] text-[#9E7618]/80">
                {tr(
                  'Upload a video first or clear your search filter.',
                  'ارفع فيديو أولاً أو امسح فلتر البحث.'
                )}
              </p>
            </div>
          ) : (
            videos.map((v) => {
              const isSelected = pickedId === v.id;
              const isPreviewing = previewId === v.id;
              const source = v.upload_source || 'PHONE';
              const exceedsLimit = maxBytes !== null && v.file_size_bytes > maxBytes;
              const selectable = v.available && !exceedsLimit;
              return (
                <div
                  key={v.id}
                  onClick={() => {
                    if (selectable) setPickedId(v.id);
                  }}
                  className={`rounded-xl border p-3 transition-all ${
                    !selectable
                      ? 'bg-slate-50 border-slate-200 opacity-75 cursor-not-allowed'
                      : isSelected
                      ? 'bg-amber-50/70 border-[#9E7618] ring-2 ring-[#9E7618]/25 cursor-pointer'
                      : 'bg-white border-[#DFD2B2] hover:border-[#9E7618]/60 cursor-pointer'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
                            isSelected
                              ? 'bg-[#9E7618] border-[#9E7618] text-white'
                              : 'border-[#DFD2B2] bg-white'
                          }`}
                        >
                          {isSelected && <Check className="w-3 h-3" />}
                        </span>
                        <span
                          className="text-xs font-bold text-[#3D2E0A] truncate max-w-[280px] sm:max-w-[360px]"
                          title={v.original_display_name}
                        >
                          {v.original_display_name}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-bold ${sourceBadgeClass(
                            source
                          )}`}
                        >
                          <Smartphone className="w-2.5 h-2.5" />
                          {source}
                        </span>
                        {v.available ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-emerald-200 bg-emerald-50 text-emerald-700 text-[10px] font-semibold">
                            <CheckCircle2 className="w-2.5 h-2.5" />
                            {tr('Available', 'متاح')}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-rose-200 bg-rose-50 text-rose-700 text-[10px] font-semibold">
                            <AlertTriangle className="w-2.5 h-2.5" />
                            {tr('Missing on Disk', 'غير موجود على الخادم')}
                          </span>
                        )}
                        {exceedsLimit && maxSizeMb && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-amber-300 bg-amber-50 text-amber-800 text-[10px] font-semibold">
                            <AlertTriangle className="w-2.5 h-2.5" />
                            {tr(`Exceeds ${maxSizeMb} MB limit`, `يتجاوز حد ${maxSizeMb} ميجابايت`)}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-3 text-[11px] text-[#7A5B11] flex-wrap ps-7">
                        <span>#{v.id}</span>
                        <span>{formatMb(v.file_size_bytes)}</span>
                        <span>{formatDate(v.uploaded_at)}</span>
                        <span className="inline-flex items-center gap-1 font-semibold">
                          <Link2 className="w-3 h-3" />
                          {tr(
                            `${v.usage_count} linked product${v.usage_count === 1 ? '' : 's'}`,
                            `${v.usage_count} منتج مرتبط`
                          )}
                        </span>
                      </div>

                      {v.linked_products.length > 0 && (
                        <div className="flex items-center gap-1.5 flex-wrap ps-7 pt-0.5">
                          {v.linked_products.map((ref) => (
                            <span
                              key={`${ref.entityType}-${ref.id}`}
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-semibold ${storeBadgeClass(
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

                    {v.available && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setPreviewId(isPreviewing ? null : v.id);
                        }}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#DFD2B2] bg-[#FCFBF7] hover:bg-[#FAF7F0] text-[11px] font-semibold text-[#7A5B11] shrink-0 self-start sm:self-center"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        {isPreviewing
                          ? tr('Hide', 'إخفاء')
                          : tr('Preview', 'معاينة')}
                      </button>
                    )}
                  </div>

                  {isPreviewing && v.available && (
                    <div
                      className="mt-3 rounded-lg overflow-hidden bg-black border border-[#DFD2B2]"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <video
                        src={`/api/admin/videos/${v.id}/stream`}
                        controls
                        playsInline
                        preload="metadata"
                        className="w-full max-h-60 block"
                      />
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3 bg-[#FAF7F0] border-t border-[#EFE7D4] flex flex-wrap items-center justify-between gap-2.5">
          <div className="text-[11px] text-[#7A5B11] truncate max-w-[60%]">
            {pickedVideo
              ? `${tr('Selected:', 'المختار:')} ${pickedVideo.original_display_name}`
              : tr('Select an available video to link it.', 'اختر فيديو متاحاً لربطه.')}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg border border-[#DFD2B2] bg-white text-xs font-semibold text-[#7A5B11] hover:bg-[#FAF7F0]"
            >
              {tr('Cancel', 'إلغاء')}
            </button>
            <button
              type="button"
              disabled={!pickedVideo || !pickedVideo.available || pickedExceedsLimit}
              onClick={() => {
                if (!pickedVideo || !pickedVideo.available || pickedExceedsLimit) return;
                onSelect(pickedVideo);
                onClose();
              }}
              className="px-4 py-2 rounded-lg bg-[#9E7618] hover:bg-[#7A5B11] text-white text-xs font-bold disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
            >
              {tr('Confirm Selection', 'تأكيد الاختيار')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
