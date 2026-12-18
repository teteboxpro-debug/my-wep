import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, ExternalLink, KeyRound, X } from 'lucide-react';
import { ApiError, apiRequest } from '../api';
import { getDownloadStageMessage, TRANSLATIONS } from '../i18n';
import type {
  DeliveryMode,
  Language,
  PreferredDelivery,
  PublicSettings,
  StoreFile,
  VideoPublicMeta,
} from '../types';
import { ProtectedVideoPlayer } from './ProtectedVideoPlayer';

interface DownloadModalProps {
  file: StoreFile;
  lang: Language;
  settings: PublicSettings;
  onClose: () => void;
  onAccountBlocked: (message: string) => void;
}

type VerifiedVideoMeta = VideoPublicMeta & {
  streamUrl: string;
  downloadEndpointUrl: string;
};

interface VerifiedDownloadResult {
  deliveryMode: DeliveryMode;
  preferredDelivery: PreferredDelivery;
  downloadUrl: string;
  video: VerifiedVideoMeta | null;
}

export function DownloadModal({
  file,
  lang,
  settings,
  onClose,
  onAccountBlocked,
}: DownloadModalProps) {
  const t = TRANSLATIONS[lang];
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [stage, setStage] = useState<number>(0);
  const [showSupport, setShowSupport] = useState(false);
  const [supportLink, setSupportLink] = useState('');
  const [verifiedResult, setVerifiedResult] = useState<VerifiedDownloadResult | null>(null);

  const effectiveSupportLink =
    supportLink || settings.support_link || settings.telegram_link || '';

  async function handleVerify(e: React.FormEvent) {
    e.preventDefault();
    setErrorMessage(null);
    setLoading(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        deliveryMode?: DeliveryMode;
        preferredDelivery?: PreferredDelivery;
        downloadUrl?: string;
        video?: VerifiedVideoMeta | null;
      }>(`/api/files/${file.id}/verify-download`, {
        method: 'POST',
        body: { code },
      });
      const safeUrl = (res.downloadUrl || '').trim();
      const validVideo =
        res.video && res.video.streamUrl && res.video.downloadEndpointUrl
          ? res.video
          : null;
      if (!safeUrl && !validVideo) {
        setErrorMessage('Download destination is currently unavailable.');
        return;
      }
      setVerifiedResult({
        deliveryMode: res.deliveryMode || (validVideo && safeUrl ? 'both' : validVideo ? 'video' : 'link'),
        preferredDelivery: res.preferredDelivery || 'video',
        downloadUrl: safeUrl,
        video: validVideo,
      });
      setStage(0);
      setShowSupport(false);
    } catch (err) {
      if (err instanceof ApiError) {
        const errStage = typeof err.data.stage === 'number' ? err.data.stage : 0;
        const localizedMsg =
          errStage >= 1 && errStage <= 5
            ? getDownloadStageMessage(lang, errStage)
            : err.message;
        setStage(errStage);
        setErrorMessage(localizedMsg);
        setShowSupport(Boolean(err.data.showSupport));
        if (typeof err.data.supportLink === 'string' && err.data.supportLink) {
          setSupportLink(err.data.supportLink);
        }
        if (err.data.blocked || errStage >= 5) {
          onAccountBlocked(localizedMsg);
        }
      } else {
        setErrorMessage('Failed to verify download code.');
      }
    } finally {
      setLoading(false);
    }
  }

  const showLinkFirst = verifiedResult?.preferredDelivery === 'link';

  const externalLinkBlock = verifiedResult?.downloadUrl ? (
    <a
      href={verifiedResult.downloadUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-sm font-semibold transition-colors"
    >
      <Download className="w-4 h-4" />
      <span>{t.openDownloadLink}</span>
      <ExternalLink className="w-4 h-4" />
    </a>
  ) : null;

  const videoPlayerBlock = verifiedResult?.video ? (
    <ProtectedVideoPlayer
      video={verifiedResult.video}
      title={file.name}
      lang={lang}
    />
  ) : null;

  return (
    <div className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4">
      <div
        className={`bg-white border border-[#E8DFC8] rounded-xl w-full ${
          verifiedResult?.video ? 'max-w-xl' : 'max-w-md'
        } max-h-[90vh] overflow-y-auto p-6 shadow-xl`}
      >
        <div className="flex items-start justify-between gap-4 mb-4">
          <div>
            <h3 className="text-lg font-bold text-[#7A5B11]">{t.downloadCodeTitle}</h3>
            <p className="mt-1 text-xs text-[#9A7B2C]">{file.name}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.close}
            className="p-1.5 rounded-lg text-[#8C6D1F] hover:bg-[#FAF7F0] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {verifiedResult ? (
          <div className="space-y-4">
            <div className="p-4 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-900">
              <div className="flex items-center gap-2 font-bold text-sm">
                <CheckCircle2 className="w-5 h-5 shrink-0" />
                <span>{t.downloadReadyTitle}</span>
              </div>
              <p className="mt-1.5 text-xs">{file.name}</p>
            </div>
            {showLinkFirst ? (
              <>
                {externalLinkBlock}
                {videoPlayerBlock}
              </>
            ) : (
              <>
                {videoPlayerBlock}
                {externalLinkBlock}
              </>
            )}
          </div>
        ) : (
          <form onSubmit={handleVerify} className="space-y-4">
            <p className="text-xs text-[#9A7B2C] leading-relaxed">{t.downloadCodeDesc}</p>

            <div className="relative">
              <KeyRound className="w-4 h-4 text-[#A68942] absolute top-1/2 -translate-y-1/2 start-3.5 pointer-events-none" />
              <input
                type="text"
                required
                autoFocus
                disabled={stage >= 5}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder={t.enterDownloadCode}
                className="w-full ps-10 pe-3.5 py-2.5 text-sm font-mono-tabular bg-white border border-[#DFD2B2] rounded-lg text-[#5F4509] placeholder:text-[#B59B5C] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] disabled:opacity-50"
              />
            </div>

            {errorMessage && (
              <div
                className={`p-3.5 rounded-lg border text-xs font-semibold space-y-2.5 ${
                  stage >= 3
                    ? 'border-red-300 bg-red-50 text-red-800'
                    : 'border-amber-300 bg-amber-50 text-amber-900'
                }`}
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{errorMessage}</span>
                </div>
                {showSupport && effectiveSupportLink && (
                  <a
                    href={effectiveSupportLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold transition-colors"
                  >
                    <span>{t.contactSupport}</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>
            )}

            <div className="flex items-center gap-3">
              {stage < 5 && (
                <button
                  type="submit"
                  disabled={loading}
                  className="flex-1 py-2.5 px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer"
                >
                  {loading ? t.verifying : t.verifyDownload}
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="py-2.5 px-4 rounded-lg border border-[#E8DFC8] text-[#8C6D1F] hover:bg-[#FAF7F0] text-sm font-semibold cursor-pointer"
              >
                {t.close}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
