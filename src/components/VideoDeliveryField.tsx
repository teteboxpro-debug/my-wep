import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CloudDownload,
  Eye,
  Film,
  FolderOpen,
  Link2,
  Loader2,
  RotateCcw,
  Unlink,
  Upload,
  X,
} from 'lucide-react';
import { ApiError, apiRequest } from '../api';
import type {
  DeliveryMode,
  Language,
  MegaImportJob,
  PreferredDelivery,
  VideoAdminMeta,
  VideoLibraryItem,
  VideoStoreCategory,
} from '../types';
import { SharedVideoLibraryModal } from './SharedVideoLibraryModal';

interface VideoDeliveryFieldProps {
  uploadEndpoint: string;
  storeCategory?: VideoStoreCategory;
  maxSizeMb: number;
  deliveryMode: DeliveryMode;
  onDeliveryModeChange: (value: DeliveryMode) => void;
  preferredDelivery: PreferredDelivery;
  onPreferredDeliveryChange: (value: PreferredDelivery) => void;
  externalUrl: string;
  onExternalUrlChange: (value: string) => void;
  externalUrlLabel: string;
  externalUrlPlaceholder: string;
  externalUrlType?: 'text' | 'url';
  externalUrlHint?: string;
  video: VideoAdminMeta | null;
  onVideoChange: (video: VideoAdminMeta | null) => void;
  playbackEnabled: boolean;
  onPlaybackEnabledChange: (value: boolean) => void;
  downloadEnabled: boolean;
  onDownloadEnabledChange: (value: boolean) => void;
  onUploadBusyChange?: (busy: boolean) => void;
  lang: Language;
}

const ACTIVE_MEGA_STATUSES = new Set([
  'QUEUED',
  'RESOLVING',
  'DOWNLOADING',
  'VALIDATING',
]);

function inferStoreCategory(uploadEndpoint: string, explicit?: VideoStoreCategory): VideoStoreCategory {
  if (explicit) return explicit;
  const ep = uploadEndpoint.toLowerCase();
  if (ep.includes('rewards/products') || ep.includes('points-store')) return 'points-store';
  if (ep.includes('video-codes') || ep.includes('free-store')) return 'free-store';
  return 'vip-store';
}

function formatMb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0.00 MB';
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '0 KB/s';
  if (bytesPerSec >= 1024 * 1024) {
    return `${(bytesPerSec / (1024 * 1024)).toFixed(2)} MB/s`;
  }
  return `${Math.round(bytesPerSec / 1024)} KB/s`;
}

export function VideoDeliveryField({
  uploadEndpoint,
  storeCategory,
  maxSizeMb,
  deliveryMode,
  onDeliveryModeChange,
  preferredDelivery,
  onPreferredDeliveryChange,
  externalUrl,
  onExternalUrlChange,
  externalUrlLabel,
  externalUrlPlaceholder,
  externalUrlType = 'text',
  externalUrlHint,
  video,
  onVideoChange,
  playbackEnabled,
  onPlaybackEnabledChange,
  downloadEnabled,
  onDownloadEnabledChange,
  onUploadBusyChange,
  lang,
}: VideoDeliveryFieldProps) {
  const tr = useCallback(
    (en: string, ar: string, ru: string) =>
      lang === 'ar' ? ar : lang === 'ru' ? ru : en,
    [lang]
  );

  const resolvedStoreCategory = inferStoreCategory(uploadEndpoint, storeCategory);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadError, setUploadError] = useState('');
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [showPreview, setShowPreview] = useState(false);

  // MEGA direct server-side importer state
  const [showMegaPanel, setShowMegaPanel] = useState(false);
  const [megaUrl, setMegaUrl] = useState('');
  const [megaStarting, setMegaStarting] = useState(false);
  const [megaCancelling, setMegaCancelling] = useState(false);
  const [megaJob, setMegaJob] = useState<MegaImportJob | null>(null);
  const [megaError, setMegaError] = useState('');
  const [megaDuplicateVideo, setMegaDuplicateVideo] = useState<VideoAdminMeta | null>(null);
  const [megaSuccessMsg, setMegaSuccessMsg] = useState('');

  const isMegaActive = Boolean(megaJob && ACTIVE_MEGA_STATUSES.has(megaJob.status));
  const isBusy = uploading || isMegaActive || megaStarting;

  useEffect(() => {
    onUploadBusyChange?.(isBusy);
  }, [isBusy, onUploadBusyChange]);

  // Poll active MEGA import job status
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

        if (res.job.status === 'COMPLETED' && res.job.video) {
          setMegaError('');
          setMegaDuplicateVideo(null);
          setMegaUrl('');
          setMegaSuccessMsg(
            tr(
              `SUCCESS — "${res.job.video.original_display_name}" downloaded and verified on server.`,
              `تم بنجاح — تم تنزيل "${res.job.video.original_display_name}" والتحقق منه على الخادم.`,
              `УСПЕШНО — «${res.job.video.original_display_name}» скачан и проверен на сервере.`
            )
          );
          setShowPreview(false);
          onVideoChange(res.job.video);
        } else if (res.job.status === 'FAILED') {
          setMegaError(
            res.job.errorMessage ||
              tr('MEGA import failed.', 'فشل استيراد الفيديو من MEGA.', 'Ошибка импорта из MEGA.')
          );
        }
      } catch {
        // transient network hiccup — next poll will retry
      }
    };

    const timer = window.setInterval(() => {
      void poll();
    }, 700);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [megaJob?.id, megaJob?.jobUid, megaJob?.status, onVideoChange, tr]);

  const showLink = deliveryMode === 'link' || deliveryMode === 'both';
  const showVideo = deliveryMode === 'video' || deliveryMode === 'both';

  const handleUploadFile = (file: File | undefined) => {
    if (!file) return;
    setUploadError('');

    const isMp4 =
      file.type === 'video/mp4' || file.name.toLowerCase().endsWith('.mp4');
    if (!isMp4) {
      setUploadError(
        tr(
          'Only MP4 video files are supported.',
          'يُدعم رفع ملفات MP4 فقط.',
          'Поддерживаются только видеофайлы MP4.'
        )
      );
      return;
    }

    const maxBytes = maxSizeMb * 1024 * 1024;
    if (file.size > maxBytes) {
      setUploadError(
        tr(
          `Video exceeds maximum allowed size (${maxSizeMb} MB).`,
          `حجم الفيديو يتجاوز الحد المسموح (${maxSizeMb} ميجابايت).`,
          `Размер видео превышает лимит (${maxSizeMb} МБ).`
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
    xhr.open('POST', uploadEndpoint, true);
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

      if (xhr.status >= 200 && xhr.status < 300 && payload.video) {
        onVideoChange(payload.video as VideoAdminMeta);
        setShowPreview(false);
        setUploadProgress(100);
      } else {
        const message =
          (typeof payload.error === 'string' && payload.error) ||
          tr('Video upload failed.', 'فشل رفع الفيديو.', 'Не удалось загрузить видео.');
        setUploadError(message);
      }
    };

    xhr.onerror = () => {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
      setUploadError(
        tr(
          'Network error while uploading video.',
          'حدث خطأ في الشبكة أثناء رفع الفيديو.',
          'Сетевая ошибка при загрузке видео.'
        )
      );
    };

    xhr.send(formData);
  };

  const handleStartMegaImport = async (isRetry = false) => {
    const trimmed = megaUrl.trim();
    if (!trimmed) {
      setMegaError(
        tr(
          'Paste a public MEGA MP4 file link first.',
          'الصق رابط ملف MP4 عام من MEGA أولاً.',
          'Сначала вставьте публичную ссылку MEGA на MP4.'
        )
      );
      return;
    }

    setMegaError('');
    setMegaSuccessMsg('');
    setMegaDuplicateVideo(null);
    setMegaStarting(true);

    try {
      const endpoint =
        isRetry && megaJob
          ? `/api/admin/videos/mega-import/${encodeURIComponent(megaJob.jobUid)}/retry`
          : '/api/admin/videos/mega-import';
      const body = isRetry
        ? { url: trimmed }
        : { url: trimmed, storeCategory: resolvedStoreCategory };

      const res = await apiRequest<{ ok: boolean; job: MegaImportJob }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setMegaJob(res.job);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const code = String(err.data?.code || '');
        if (code === 'VIDEO_ALREADY_IMPORTED' && err.data?.video) {
          setMegaDuplicateVideo(err.data.video as VideoAdminMeta);
          setMegaError(err.message);
          return;
        }
        if (code === 'IMPORT_IN_PROGRESS' && err.data?.job) {
          setMegaJob(err.data.job as MegaImportJob);
          setMegaError('');
          return;
        }
      }
      setMegaError(
        err instanceof Error
          ? err.message
          : tr('Failed to start MEGA import.', 'تعذر بدء استيراد MEGA.', 'Не удалось начать импорт MEGA.')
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
        err instanceof Error
          ? err.message
          : tr('Failed to cancel import.', 'تعذر إلغاء التنزيل.', 'Не удалось отменить импорт.')
      );
    } finally {
      setMegaCancelling(false);
    }
  };

  const handleReuseDuplicateVideo = () => {
    if (!megaDuplicateVideo) return;
    const maxBytes = maxSizeMb * 1024 * 1024;
    if (megaDuplicateVideo.file_size_bytes > maxBytes) {
      setMegaError(
        tr(
          `Existing video (${formatMb(megaDuplicateVideo.file_size_bytes)}) exceeds this store's ${maxSizeMb} MB limit.`,
          `حجم الفيديو الموجود (${formatMb(megaDuplicateVideo.file_size_bytes)}) يتجاوز حد ${maxSizeMb} ميجابايت لهذا المتجر.`,
          `Существующее видео (${formatMb(megaDuplicateVideo.file_size_bytes)}) превышает лимит ${maxSizeMb} МБ для этого магазина.`
        )
      );
      return;
    }
    setShowPreview(false);
    setMegaDuplicateVideo(null);
    setMegaError('');
    setMegaUrl('');
    onVideoChange({
      ...megaDuplicateVideo,
      playback_enabled: playbackEnabled ? 1 : 0,
      download_enabled: downloadEnabled ? 1 : 0,
      preferred_delivery: preferredDelivery,
      delivery_mode: deliveryMode,
    });
    setMegaSuccessMsg(
      tr(
        'Linked existing video from Shared Video Library without duplicating storage.',
        'تم ربط الفيديو الموجود من المكتبة المشتركة دون تكرار المساحة.',
        'Существующее видео привязано из общей видеотеки без дублирования.'
      )
    );
  };

  const handleSelectExisting = (selected: VideoLibraryItem) => {
    setUploadError('');
    setShowPreview(false);
    onVideoChange({
      id: selected.id,
      store_category: selected.store_category,
      original_display_name: selected.original_display_name,
      file_size_bytes: selected.file_size_bytes,
      mime_type: selected.mime_type,
      playback_enabled: playbackEnabled ? 1 : 0,
      download_enabled: downloadEnabled ? 1 : 0,
      preferred_delivery: preferredDelivery,
      delivery_mode: deliveryMode,
      upload_source: selected.upload_source || 'PHONE',
      uploaded_at: selected.uploaded_at,
    });
  };

  const megaStatusLabel = (status: MegaImportJob['status']) => {
    switch (status) {
      case 'QUEUED':
        return tr('Queued on server...', 'في قائمة الانتظار...', 'В очереди...');
      case 'RESOLVING':
        return tr('Resolving MEGA file...', 'جاري التحقق من ملف MEGA...', 'Проверка файла MEGA...');
      case 'DOWNLOADING':
        return tr('Downloading to server...', 'جاري التنزيل إلى الخادم...', 'Скачивание на сервер...');
      case 'VALIDATING':
        return tr('Validating MP4 integrity...', 'جاري فحص سلامة MP4...', 'Проверка MP4...');
      case 'COMPLETED':
        return tr('SUCCESS', 'تم بنجاح', 'УСПЕШНО');
      case 'CANCELLED':
        return tr('Cancelled', 'تم الإلغاء', 'Отменено');
      case 'FAILED':
      default:
        return tr('Failed', 'فشل', 'Ошибка');
    }
  };

  return (
    <div
      className="space-y-3 rounded-xl border border-[#EFE7D4] bg-[#FCFBF7] p-3.5"
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
    >
      {/* Delivery Mode Selector */}
      <div className="space-y-1.5">
        <label className="block text-xs font-bold text-[#7A5B11]">
          {tr('Delivery Method', 'طريقة التسليم', 'Способ доставки')}
        </label>
        <div className="grid grid-cols-3 gap-1.5">
          {(
            [
              { id: 'link', label: tr('Link Only', 'رابط فقط', 'Только ссылка') },
              { id: 'video', label: tr('Video Only', 'فيديو فقط', 'Только видео') },
              { id: 'both', label: tr('Video + Link', 'فيديو + رابط', 'Видео + ссылка') },
            ] as { id: DeliveryMode; label: string }[]
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => onDeliveryModeChange(opt.id)}
              className={`px-2.5 py-2 rounded-lg text-[11px] font-bold border transition-colors ${
                deliveryMode === opt.id
                  ? 'bg-[#9E7618] text-white border-[#9E7618]'
                  : 'bg-white text-[#7A5B11] border-[#DFD2B2] hover:bg-[#FAF7F0]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* External URL / Delivery Ref */}
      {showLink && (
        <div className="space-y-1">
          <label className="block text-xs font-semibold text-[#7A5B11]">
            {externalUrlLabel}
          </label>
          <input
            type={externalUrlType}
            value={externalUrl}
            onChange={(e) => onExternalUrlChange(e.target.value)}
            placeholder={externalUrlPlaceholder}
            className="w-full px-3 py-2 rounded-lg border border-[#DFD2B2] bg-white text-xs text-[#3D2E0A] focus:outline-none focus:ring-2 focus:ring-[#9E7618]/40"
          />
          {externalUrlHint && (
            <p className="text-[11px] text-[#7A5B11]/80">{externalUrlHint}</p>
          )}
        </div>
      )}

      {/* Video Options */}
      {showVideo && (
        <div className="space-y-2.5 pt-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-[#7A5B11] inline-flex items-center gap-1.5">
              <Film className="w-3.5 h-3.5" />
              {tr('Video Source', 'مصدر الفيديو', 'Источник видео')}
            </span>
            <span className="text-[10px] font-semibold text-[#7A5B11]/80">
              {tr(
                `MP4 • Max ${maxSizeMb} MB`,
                `MP4 • الحد الأقصى ${maxSizeMb} ميجابايت`,
                `MP4 • Макс. ${maxSizeMb} МБ`
              )}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {/* Option A — Direct MP4 Upload */}
            <label
              className={`flex flex-col items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg border text-center transition-colors ${
                uploading
                  ? 'bg-amber-50 border-[#DFD2B2] text-[#7A5B11] cursor-wait'
                  : 'bg-white border-[#DFD2B2] hover:border-[#9E7618] hover:bg-[#FAF7F0] text-[#3D2E0A] cursor-pointer'
              }`}
            >
              {uploading ? (
                <Loader2 className="w-4 h-4 text-[#9E7618] animate-spin" />
              ) : (
                <Upload className="w-4 h-4 text-[#9E7618]" />
              )}
              <span className="text-[11px] font-bold">
                {tr('Upload New Video', 'رفع فيديو جديد', 'Загрузить видео')}
              </span>
              <span className="text-[10px] text-[#7A5B11]">
                {tr('Option A • Phone / PC', 'الخيار أ • هاتف / حاسوب', 'Вариант A • Телефон / ПК')}
              </span>
              <input
                ref={fileInputRef}
                type="file"
                accept="video/mp4,.mp4"
                className="hidden"
                disabled={isBusy}
                onChange={(e) => handleUploadFile(e.target.files?.[0])}
              />
            </label>

            {/* Option B — MEGA Direct Server-Side Import */}
            <button
              type="button"
              onClick={() => setShowMegaPanel((prev) => !prev)}
              className={`flex flex-col items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg border text-center transition-colors ${
                showMegaPanel || isMegaActive
                  ? 'bg-rose-50 border-rose-300 text-rose-800'
                  : 'bg-white border-[#DFD2B2] hover:border-rose-300 hover:bg-rose-50/40 text-[#3D2E0A]'
              }`}
            >
              {isMegaActive ? (
                <Loader2 className="w-4 h-4 text-rose-600 animate-spin" />
              ) : (
                <CloudDownload className="w-4 h-4 text-rose-600" />
              )}
              <span className="text-[11px] font-bold">
                {tr('MEGA Direct Import', 'استيراد مباشر من MEGA', 'Прямой импорт MEGA')}
              </span>
              <span className="text-[10px] text-[#7A5B11]">
                {isMegaActive && megaJob
                  ? `${megaJob.progressPercent}%`
                  : tr('Option B • Server Download', 'الخيار ب • تنزيل على الخادم', 'Вариант B • На сервер')}
              </span>
            </button>

            {/* Option C — Select Existing Video */}
            <button
              type="button"
              disabled={isBusy}
              onClick={() => setLibraryOpen(true)}
              className="flex flex-col items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg border border-[#9E7618]/50 bg-amber-50/60 hover:bg-amber-50 text-[#3D2E0A] text-center transition-colors disabled:opacity-50"
            >
              <FolderOpen className="w-4 h-4 text-[#9E7618]" />
              <span className="text-[11px] font-bold text-[#7A5B11]">
                {tr('SELECT EXISTING VIDEO', 'اختيار فيديو موجود', 'ВЫБРАТЬ СУЩЕСТВУЮЩЕЕ ВИДЕО')}
              </span>
              <span className="text-[10px] text-[#7A5B11]/90">
                {tr('Option C • Video Library', 'الخيار ج • مكتبة الفيديو', 'Вариант C • Видеотека')}
              </span>
            </button>
          </div>

          {/* Option B Real MEGA Importer Panel */}
          {showMegaPanel && (
            <div className="p-3 rounded-lg border border-rose-200 bg-rose-50/50 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-xs font-bold text-rose-900">
                    {tr(
                      'MEGA Direct Server-Side Import',
                      'استيراد الفيديو مباشرة من MEGA إلى الخادم',
                      'Прямой серверный импорт из MEGA'
                    )}
                  </p>
                  <p className="text-[10px] text-rose-800/80">
                    {tr(
                      `Downloads the real MP4 directly to VPS storage (max ${maxSizeMb} MB). The MEGA link is never saved.`,
                      `ينزّل ملف MP4 الفعلي مباشرة على الخادم (بحد أقصى ${maxSizeMb} ميجابايت). لا يتم حفظ رابط MEGA.`,
                      `Скачивает MP4 напрямую на сервер (макс. ${maxSizeMb} МБ). Ссылка MEGA не сохраняется.`
                    )}
                  </p>
                </div>
                {!isMegaActive && (
                  <button
                    type="button"
                    onClick={() => setShowMegaPanel(false)}
                    className="p-1 rounded text-rose-700 hover:bg-rose-100"
                    aria-label={tr('Close', 'إغلاق', 'Закрыть')}
                  >
                    <X className="w-3.5 h-3.5" />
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
                    setMegaDuplicateVideo(null);
                  }}
                  placeholder="https://mega.nz/file/...#..."
                  className="flex-1 px-3 py-2 rounded-lg border border-rose-200 bg-white text-xs text-[#3D2E0A] focus:outline-none focus:ring-2 focus:ring-rose-300 disabled:opacity-60"
                />
                {isMegaActive ? (
                  <button
                    type="button"
                    disabled={megaCancelling}
                    onClick={() => void handleCancelMegaImport()}
                    className="px-3.5 py-2 rounded-lg bg-slate-700 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                    {tr('Cancel', 'إلغاء', 'Отмена')}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={megaStarting || uploading || !megaUrl.trim()}
                    onClick={() => void handleStartMegaImport(false)}
                    className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 shrink-0"
                  >
                    {megaStarting ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CloudDownload className="w-3.5 h-3.5" />
                    )}
                    {tr('IMPORT VIDEO', 'استيراد الفيديو', 'ИМПОРТ ВИДЕО')}
                  </button>
                )}
              </div>

              {/* Real-time MEGA Progress */}
              {megaJob && (
                <div className="rounded-lg border border-[#DFD2B2] bg-white p-2.5 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="font-bold text-[#3D2E0A] inline-flex items-center gap-1.5">
                      {ACTIVE_MEGA_STATUSES.has(megaJob.status) && (
                        <Loader2 className="w-3.5 h-3.5 text-rose-600 animate-spin" />
                      )}
                      {megaJob.status === 'COMPLETED' && (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                      )}
                      {(megaJob.status === 'FAILED' || megaJob.status === 'CANCELLED') && (
                        <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
                      )}
                      <span>{megaStatusLabel(megaJob.status)}</span>
                    </span>
                    <span className="font-bold text-[#7A5B11]">{megaJob.progressPercent}%</span>
                  </div>

                  {megaJob.fileName && (
                    <p className="text-[10px] text-[#7A5B11] truncate" title={megaJob.fileName}>
                      {megaJob.fileName}
                    </p>
                  )}

                  <div className="w-full h-2 rounded-full bg-[#EFE7D4] overflow-hidden">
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

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-[#7A5B11]">
                    <span>
                      {formatMb(megaJob.downloadedBytes)} /{' '}
                      {megaJob.totalBytes > 0 ? formatMb(megaJob.totalBytes) : '—'}
                    </span>
                    <span>
                      {megaJob.status === 'DOWNLOADING' ? formatSpeed(megaJob.speedBytesPerSec) : ''}
                    </span>
                  </div>

                  {(megaJob.status === 'FAILED' || megaJob.status === 'CANCELLED') && megaUrl.trim() && (
                    <div className="pt-1 flex justify-end">
                      <button
                        type="button"
                        disabled={megaStarting}
                        onClick={() => void handleStartMegaImport(true)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#DFD2B2] bg-[#FCFBF7] hover:bg-[#FAF7F0] text-[11px] font-semibold text-[#7A5B11]"
                      >
                        <RotateCcw className="w-3 h-3" />
                        {tr('Retry Import', 'إعادة المحاولة', 'Повторить')}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {megaSuccessMsg && (
                <div className="p-2 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-800 font-semibold flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>{megaSuccessMsg}</span>
                </div>
              )}

              {megaError && (
                <div className="p-2.5 rounded-lg bg-rose-100/70 border border-rose-200 text-[11px] text-rose-800 space-y-2">
                  <p className="font-medium">{megaError}</p>
                  {megaDuplicateVideo && (
                    <button
                      type="button"
                      onClick={handleReuseDuplicateVideo}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#9E7618] hover:bg-[#7A5B11] text-white text-[11px] font-bold"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      {tr('Use Existing Video', 'استخدام الفيديو الموجود', 'Использовать существующее')}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Upload Progress */}
          {uploading && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-[#7A5B11] font-semibold">
                <span>
                  {tr(
                    'Uploading MP4 to server...',
                    'جاري رفع ملف MP4 إلى الخادم...',
                    'Загрузка MP4 на сервер...'
                  )}
                </span>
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

          {uploadError && (
            <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-[11px] text-rose-700 font-medium">
              {uploadError}
            </div>
          )}

          {/* Currently Linked Video */}
          {video && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-2.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Link2 className="w-4 h-4 text-emerald-700 shrink-0" />
                  <div className="min-w-0">
                    <p
                      className="text-xs font-bold text-[#3D2E0A] truncate max-w-[260px]"
                      title={video.original_display_name}
                    >
                      {video.original_display_name}
                    </p>
                    <p className="text-[10px] text-[#7A5B11]">
                      #{video.id} • {formatMb(video.file_size_bytes)} •{' '}
                      {video.upload_source || 'PHONE'}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowPreview((p) => !p)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#DFD2B2] bg-white text-[11px] font-semibold text-[#7A5B11] hover:bg-[#FAF7F0]"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    {showPreview
                      ? tr('Hide', 'إخفاء', 'Скрыть')
                      : tr('Preview', 'معاينة', 'Предпросмотр')}
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      setShowPreview(false);
                      onVideoChange(null);
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-rose-200 bg-white text-[11px] font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                    title={tr(
                      'Unlink from this item (video stays safely in the Video Library)',
                      'إلغاء الربط (يبقى الفيديو محفوظاً في المكتبة)',
                      'Отвязать от товара (файл останется в видеотеке)'
                    )}
                  >
                    <Unlink className="w-3.5 h-3.5" />
                    {tr('Unlink', 'إلغاء الربط', 'Отвязать')}
                  </button>
                </div>
              </div>

              {showPreview && (
                <div className="rounded-lg overflow-hidden bg-black border border-[#DFD2B2]">
                  <video
                    src={`/api/admin/videos/${video.id}/stream`}
                    controls
                    playsInline
                    preload="metadata"
                    className="w-full max-h-56 block"
                  />
                </div>
              )}

              <p className="text-[10px] text-emerald-800/90">
                {tr(
                  'Unlinking or deleting this product never deletes the video file from the Shared Video Library.',
                  'إلغاء الربط أو حذف هذا المنتج لا يحذف ملف الفيديو من المكتبة المشتركة.',
                  'Отвязка или удаление товара не удаляет видеофайл из общей видеотеки.'
                )}
              </p>
            </div>
          )}

          {/* Playback & Download Toggles */}
          <div className="flex flex-wrap items-center gap-4 pt-1">
            <label className="inline-flex items-center gap-2 text-xs text-[#3D2E0A] cursor-pointer">
              <input
                type="checkbox"
                checked={playbackEnabled}
                onChange={(e) => onPlaybackEnabledChange(e.target.checked)}
                className="rounded border-[#DFD2B2] accent-[#9E7618]"
              />
              <span>
                {tr('Allow Video Playback', 'السماح بتشغيل الفيديو', 'Разрешить воспроизведение')}
              </span>
            </label>
            <label className="inline-flex items-center gap-2 text-xs text-[#3D2E0A] cursor-pointer">
              <input
                type="checkbox"
                checked={downloadEnabled}
                onChange={(e) => onDownloadEnabledChange(e.target.checked)}
                className="rounded border-[#DFD2B2] accent-[#9E7618]"
              />
              <span>
                {tr('Allow Video Download', 'السماح بتحميل الفيديو', 'Разрешить скачивание')}
              </span>
            </label>
          </div>

          {deliveryMode === 'both' && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="text-[11px] font-semibold text-[#7A5B11]">
                {tr('Preferred Delivery:', 'العرض المفضل:', 'Предпочтительный способ:')}
              </span>
              <button
                type="button"
                onClick={() => onPreferredDeliveryChange('video')}
                className={`px-2.5 py-1 rounded text-[11px] font-semibold border ${
                  preferredDelivery === 'video'
                    ? 'bg-[#9E7618] text-white border-[#9E7618]'
                    : 'bg-white text-[#7A5B11] border-[#DFD2B2]'
                }`}
              >
                {tr('Video First', 'الفيديو أولاً', 'Сначала видео')}
              </button>
              <button
                type="button"
                onClick={() => onPreferredDeliveryChange('link')}
                className={`px-2.5 py-1 rounded text-[11px] font-semibold border ${
                  preferredDelivery === 'link'
                    ? 'bg-[#9E7618] text-white border-[#9E7618]'
                    : 'bg-white text-[#7A5B11] border-[#DFD2B2]'
                }`}
              >
                {tr('Link First', 'الرابط أولاً', 'Сначала ссылка')}
              </button>
            </div>
          )}
        </div>
      )}

      <SharedVideoLibraryModal
        open={libraryOpen}
        selectedVideoId={video?.id ?? null}
        maxSizeMb={maxSizeMb}
        onSelect={handleSelectExisting}
        onClose={() => setLibraryOpen(false)}
        lang={lang}
      />
    </div>
  );
}
