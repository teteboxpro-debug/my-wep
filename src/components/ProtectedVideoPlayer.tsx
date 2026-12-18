import type { VideoPublicMeta, Language } from '../types';
import { Download, Film } from 'lucide-react';

interface ProtectedVideoPlayerProps {
  video: VideoPublicMeta & {
    streamUrl: string;
    downloadEndpointUrl: string;
  };
  title: string;
  lang: Language;
}

export function ProtectedVideoPlayer({
  video,
  title,
  lang,
}: ProtectedVideoPlayerProps) {
  const labels = {
    en: {
      unavailable: 'Video playback is unavailable.',
      download: 'Download video',
      playback: 'Video preview',
    },
    ar: {
      unavailable: 'تشغيل الفيديو غير متاح.',
      download: 'تحميل الفيديو',
      playback: 'معاينة الفيديو',
    },
    ru: {
      unavailable: 'Воспроизведение видео недоступно.',
      download: 'Скачать видео',
      playback: 'Предпросмотр видео',
    },
  };

  const t = labels[lang] || labels.en;
  const canPlay = video.playbackEnabled && Boolean(video.streamUrl);
  const canDownload =
    video.downloadEnabled && Boolean(video.downloadEndpointUrl);

  return (
    <section
      className="w-full overflow-hidden rounded-xl border border-gray-200 bg-white"
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
    >
      <div className="flex items-center gap-2 border-b border-gray-100 px-4 py-3">
        <Film className="h-4 w-4 text-blue-600" />
        <span className="min-w-0 truncate text-sm font-semibold text-gray-800">
          {title || t.playback}
        </span>
      </div>

      {canPlay ? (
        <video
          className="block max-h-[65vh] w-full bg-black"
          src={video.streamUrl}
          controls
          playsInline
          preload="metadata"
          controlsList={canDownload ? 'nodownload' : 'nodownload'}
          disablePictureInPicture
          onContextMenu={(event) => event.preventDefault()}
        >
          Your browser does not support HTML5 video.
        </video>
      ) : (
        <div className="flex min-h-32 items-center justify-center bg-gray-50 px-4 text-sm text-gray-500">
          {t.unavailable}
        </div>
      )}

      {canDownload && (
        <div className="p-3">
          <a
            href={video.downloadEndpointUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-700"
          >
            <Download className="h-4 w-4" />
            {t.download}
          </a>
        </div>
      )}
    </section>
  );
}
