import { useRef, useState } from 'react';
import { Film, Link as LinkIcon, Loader2, Upload, X } from 'lucide-react';
import { apiRequest } from '../api';
import type {
  DeliveryMode,
  Language,
  PreferredDelivery,
  VideoAdminMeta,
} from '../types';

interface VideoDeliveryFieldProps {
  uploadEndpoint: string;
  maxSizeMb: number;
  deliveryMode: DeliveryMode;
  onDeliveryModeChange: (value: DeliveryMode) => void;
  preferredDelivery: PreferredDelivery;
  onPreferredDeliveryChange: (value: PreferredDelivery) => void;
  externalUrl: string;
  onExternalUrlChange: (value: string) => void;
  externalUrlLabel: string;
  externalUrlPlaceholder: string;
  externalUrlType: 'text' | 'url';
  externalUrlHint?: string;
  video: VideoAdminMeta | null;
  onVideoChange: (video: VideoAdminMeta | null) => void;
  playbackEnabled: boolean;
  onPlaybackEnabledChange: (value: boolean) => void;
  downloadEnabled: boolean;
  onDownloadEnabledChange: (value: boolean) => void;
  onUploadBusyChange: (busy: boolean) => void;
  lang: Language;
}

export function VideoDeliveryField({
  uploadEndpoint,
  maxSizeMb,
  deliveryMode,
  onDeliveryModeChange,
  preferredDelivery,
  onPreferredDeliveryChange,
  externalUrl,
  onExternalUrlChange,
  externalUrlLabel,
  externalUrlPlaceholder,
  externalUrlType,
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
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');

  const isAr = lang === 'ar';
  const isRu = lang === 'ru';

  const labels = {
    video: isAr ? 'ملف الفيديو MP4' : isRu ? 'Видеофайл MP4' : 'MP4 Video File',
    upload: isAr ? 'رفع فيديو' : isRu ? 'Загрузить видео' : 'Upload Video',
    uploading: isAr ? 'جارٍ رفع الفيديو...' : isRu ? 'Загрузка видео...' : 'Uploading video...',
    remove: isAr ? 'إزالة الفيديو' : isRu ? 'Удалить видео' : 'Remove video',
    mode: isAr ? 'طريقة التسليم' : isRu ? 'Способ доставки' : 'Delivery Mode',
    link: isAr ? 'رابط فقط' : isRu ? 'Только ссылка' : 'Link only',
    videoOnly: isAr ? 'فيديو فقط' : isRu ? 'Только видео' : 'Video only',
    both: isAr ? 'فيديو ورابط' : isRu ? 'Видео и ссылка' : 'Video and link',
    preferred: isAr ? 'طريقة التسليم المفضلة' : isRu ? 'Предпочтительный способ' : 'Preferred Delivery',
    playback: isAr ? 'السماح بتشغيل الفيديو' : isRu ? 'Разрешить воспроизведение' : 'Allow video playback',
    download: isAr ? 'السماح بتحميل الفيديو' : isRu ? 'Разрешить скачивание' : 'Allow video download',
    noVideo: isAr ? 'لم يتم رفع فيديو بعد' : isRu ? 'Видео еще не загружено' : 'No video uploaded yet',
    max: isAr ? `الحد الأقصى ${maxSizeMb} MB` : isRu ? `Максимум ${maxSizeMb} МБ` : `Maximum ${maxSizeMb} MB`,
  };

  const handleUpload = async (file?: File) => {
    if (!file) return;

    setError('');

    if (!file.name.toLowerCase().endsWith('.mp4')) {
      setError(
        isAr ? 'يُسمح بملفات MP4 فقط.' : isRu ? 'Разрешены только файлы MP4.' : 'Only MP4 files are allowed.'
      );
      return;
    }

    if (file.size > maxSizeMb * 1024 * 1024) {
      setError(
        isAr
          ? `حجم الفيديو يتجاوز الحد المسموح (${maxSizeMb} MB).`
          : isRu
            ? `Размер видео превышает лимит (${maxSizeMb} МБ).`
            : `Video exceeds the maximum size (${maxSizeMb} MB).`
      );
      return;
    }

    const formData = new FormData();
    formData.append('video', file);

    setUploading(true);
    onUploadBusyChange(true);

    try {
      const result = await apiRequest<{
        ok: boolean;
        video: VideoAdminMeta;
        error?: string;
      }>(uploadEndpoint, {
        method: 'POST',
        formData,
      });

      if (!result?.ok || !result.video) {
        throw new Error(result?.error || 'Video upload failed.');
      }

      onVideoChange(result.video);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Video upload failed.';
      setError(message);
    } finally {
      setUploading(false);
      onUploadBusyChange(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const inputClass =
    'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-800 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500';

  const labelClass = 'mb-1.5 block text-xs font-semibold text-gray-700';

  return (
    <section
      className="space-y-4 rounded-xl border border-gray-200 bg-gray-50 p-4"
      dir={isAr ? 'rtl' : 'ltr'}
    >
      <div className="flex items-center gap-2">
        <Film className="h-4 w-4 text-blue-600" />
        <h3 className="text-sm font-bold text-gray-800">{labels.video}</h3>
      </div>

      <div className="space-y-2">
        <label className={labelClass}>{labels.mode}</label>
        <select
          className={inputClass}
          value={deliveryMode}
          onChange={(event) =>
            onDeliveryModeChange(event.target.value as DeliveryMode)
          }
        >
          <option value="link">{labels.link}</option>
          <option value="video">{labels.videoOnly}</option>
          <option value="both">{labels.both}</option>
        </select>
      </div>

      <div className="space-y-2">
        <label className={labelClass}>
          <LinkIcon className="mr-1 inline h-3.5 w-3.5" />
          {externalUrlLabel}
        </label>
        <input
          type={externalUrlType}
          className={inputClass}
          value={externalUrl}
          onChange={(event) => onExternalUrlChange(event.target.value)}
          placeholder={externalUrlPlaceholder}
        />
        {externalUrlHint && (
          <p className="text-xs leading-5 text-gray-500">{externalUrlHint}</p>
        )}
      </div>

      {(deliveryMode === 'video' || deliveryMode === 'both') && (
        <div className="space-y-3 rounded-lg border border-gray-200 bg-white p-3">
          {video ? (
            <div className="flex items-center justify-between gap-3 rounded-lg bg-green-50 p-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-green-800">
                  {video.original_display_name}
                </p>
                <p className="text-xs text-green-700">
                  {(video.file_size_bytes / (1024 * 1024)).toFixed(2)} MB
                </p>
              </div>
              <button
                type="button"
                onClick={() => onVideoChange(null)}
                disabled={uploading}
                className="inline-flex shrink-0 items-center gap-1 rounded-md border border-red-200 px-2 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50"
              >
                <X className="h-3.5 w-3.5" />
                {labels.remove}
              </button>
            </div>
          ) : (
            <p className="text-xs text-gray-500">{labels.noVideo}</p>
          )}

          <input
            ref={inputRef}
            type="file"
            accept=".mp4,video/mp4"
            className="hidden"
            onChange={(event) => handleUpload(event.target.files?.[0])}
          />

          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={uploading}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-4 py-2.5 text-sm font-semibold text-blue-700 transition hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {uploading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Upload className="h-4 w-4" />
            )}
            {uploading ? labels.uploading : labels.upload}
          </button>

          <p className="text-center text-xs text-gray-500">{labels.max}</p>

          <div className="space-y-2 border-t border-gray-100 pt-3">
            <label className="flex cursor-pointer items-center gap-2 text-sm text-gray-700">
              <input
                type="checkbox"
                checked={playbackEnabled}
                onChange={(event) => onPlaybackEnabledChange(event.target.checked)}
                className="h-4 w-4 rounded border-gray-300"
              />
              {labels.playback}
            </label>

            <label className="flex cursor-pointer items-center gap-2 text-sm text-gray-700">
              <input
                type="checkbox"
                checked={downloadEnabled}
                onChange={(event) => onDownloadEnabledChange(event.target.checked)}
                className="h-4 w-4 rounded border-gray-300"
              />
              {labels.download}
            </label>
          </div>
        </div>
      )}

      {(deliveryMode === 'video' || deliveryMode === 'both') && video && (
        <div className="space-y-2">
          <label className={labelClass}>{labels.preferred}</label>
          <select
            className={inputClass}
            value={preferredDelivery}
            onChange={(event) =>
              onPreferredDeliveryChange(event.target.value as PreferredDelivery)
            }
          >
            <option value="video">{labels.videoOnly}</option>
            <option value="link">{labels.link}</option>
          </select>
        </div>
      )}

      {error && (
        <p className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs leading-5 text-red-700">
          {error}
        </p>
      )}
    </section>
  );
}
