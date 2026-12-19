import { Download, Film, ShieldCheck } from 'lucide-react';
import type { Language, VideoPublicMeta } from '../types';

interface ProtectedVideoPlayerProps {
  video: VideoPublicMeta & {
    streamUrl?: string;
    downloadEndpointUrl?: string;
  };
  title: string;
  lang: Language;
}

function formatMb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function ProtectedVideoPlayer({
  video,
  title,
  lang,
}: ProtectedVideoPlayerProps) {
  const tr = (en: string, ar: string, ru: string) =>
    lang === 'ar' ? ar : lang === 'ru' ? ru : en;

  const canPlay = Boolean(video.playbackEnabled && video.streamUrl);
  const canDownload = Boolean(video.downloadEnabled && video.downloadEndpointUrl);
  const displayName = video.displayName || title || 'video.mp4';
  const sizeLabel = formatMb(video.fileSizeBytes);

  return (
    <section
      className="w-full overflow-hidden rounded-xl border border-[#DFD2B2] bg-[#FCFBF7] shadow-xs"
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EFE7D4] bg-[#FAF7F0] px-3.5 py-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <Film className="h-4 w-4 text-[#9E7618] shrink-0" />
          <span
            className="text-xs font-bold text-[#3D2E0A] truncate"
            title={displayName}
          >
            {displayName}
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {sizeLabel && (
            <span className="text-[11px] font-medium text-[#7A5B11] px-2 py-0.5 rounded bg-white border border-[#DFD2B2]">
              {sizeLabel}
            </span>
          )}
          {!canDownload && (
            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-800 px-2 py-0.5 rounded bg-amber-50 border border-amber-200">
              <ShieldCheck className="w-3 h-3" />
              {tr('Stream Only', 'مشاهدة فقط', 'Только просмотр')}
            </span>
          )}
        </div>
      </div>

      {canPlay ? (
        <div
          className="bg-black"
          onContextMenu={!canDownload ? (event) => event.preventDefault() : undefined}
        >
          <video
            key={video.streamUrl}
            src={video.streamUrl}
            controls
            playsInline
            preload="metadata"
            controlsList={canDownload ? undefined : 'nodownload'}
            disablePictureInPicture={!canDownload}
            onContextMenu={!canDownload ? (event) => event.preventDefault() : undefined}
            className="block max-h-[65vh] sm:max-h-[420px] w-full bg-black"
          >
            {tr(
              'Your browser does not support HTML5 video.',
              'متصفحك لا يدعم تشغيل فيديو HTML5.',
              'Ваш браузер не поддерживает видео HTML5.'
            )}
          </video>
        </div>
      ) : (
        <div className="flex min-h-28 items-center justify-center bg-[#FAF7F0]/60 px-4 py-6 text-center text-xs text-[#7A5B11]">
          {tr(
            'Inline video playback is disabled for this item.',
            'التشغيل المباشر للفيديو غير مفعل لهذا العنصر.',
            'Встроенное воспроизведение отключено для этого файла.'
          )}
        </div>
      )}

      {canDownload && (
        <div className="border-t border-[#EFE7D4] bg-white px-3.5 py-2.5 flex items-center justify-between gap-3 flex-wrap">
          <span className="text-[11px] text-[#7A5B11] truncate max-w-[60%]">
            {sizeLabel
              ? `${tr('MP4 Video', 'فيديو MP4', 'Видео MP4')} • ${sizeLabel}`
              : tr('Authorized MP4 download', 'تحميل MP4 مصرح به', 'Авторизованная загрузка MP4')}
          </span>
          <a
            href={video.downloadEndpointUrl}
            download={displayName}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#9E7618] hover:bg-[#7A5B11] px-4 py-2 text-xs font-bold text-white transition-colors"
          >
            <Download className="h-4 w-4" />
            {tr('Download Video (MP4)', 'تحميل الفيديو (MP4)', 'Скачать видео (MP4)')}
          </a>
        </div>
      )}
    </section>
  );
}
