import { useEffect, useRef, useState } from 'react';

const VIDEO_SRC = '/media/family-beach.mp4';
const POSTER_SRC = '/src/assets/images/family_beach_poster_1797516358366.jpg';

export function HomepageVideoBackground() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [videoReady, setVideoReady] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);

  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl || videoFailed) return;

    videoEl.muted = true;
    videoEl.defaultMuted = true;
    videoEl.playsInline = true;

    let cancelled = false;
    const tryPlay = () => {
      const playPromise = videoEl.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch((err: unknown) => {
          if (cancelled) return;
          // Respect strict mobile autoplay restrictions (e.g. Low Power Mode)
          // by falling back cleanly to the high-resolution poster image.
          if (
            err &&
            typeof err === 'object' &&
            'name' in err &&
            ((err as { name?: string }).name === 'NotAllowedError' ||
              (err as { name?: string }).name === 'NotSupportedError')
          ) {
            setVideoFailed(true);
          }
        });
      }
    };

    tryPlay();

    return () => {
      cancelled = true;
    };
  }, [videoFailed]);

  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 z-0 pointer-events-none select-none overflow-hidden bg-[#F7F1E3]"
    >
      {/* Non-blocking poster & fallback image */}
      <img
        src={POSTER_SRC}
        alt=""
        referrerPolicy="no-referrer"
        decoding="async"
        className="absolute inset-0 w-full h-full object-cover object-center brightness-[0.95] contrast-[1.02]"
      />

      {/* Real MP4 background video (when /media/family-beach.mp4 is available & playable) */}
      {!videoFailed && (
        <video
          ref={videoRef}
          autoPlay
          muted
          loop
          playsInline
          preload="metadata"
          poster={POSTER_SRC}
          disablePictureInPicture
          controlsList="nodownload nofullscreen noremoteplayback"
          onCanPlay={() => {
            const el = videoRef.current;
            if (el && el.videoWidth > 0) {
              setVideoReady(true);
            }
          }}
          onPlaying={() => setVideoReady(true)}
          onError={() => setVideoFailed(true)}
          className={`absolute inset-0 w-full h-full object-cover object-center brightness-[0.95] contrast-[1.02] transition-opacity duration-500 ${
            videoReady ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <source
            src={VIDEO_SRC}
            type="video/mp4"
            onError={() => setVideoFailed(true)}
          />
        </video>
      )}

      {/* Subtle warm translucent overlay to keep text, cards, and buttons clearly legible */}
      <div className="absolute inset-0 bg-gradient-to-b from-[#FFFDF8]/65 via-[#FFFDF8]/38 to-[#1A1206]/28" />
    </div>
  );
}
