import { useEffect } from 'react';
import { ExternalLink, Play, X } from 'lucide-react';
import { getVideoProviderLabel, isSafeHttpUrl, parseVideoUrl } from '../utils/video';

export interface VideoPreviewTarget {
  id?: string;
  url: string;
  embedUrl: string;
  provider: string;
  thumbUrl?: string;
  title?: string;
}

interface VideoPreviewModalProps {
  video: VideoPreviewTarget | null;
  onClose: () => void;
}

export function VideoPreviewModal({ video, onClose }: VideoPreviewModalProps) {
  useEffect(() => {
    if (!video) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [video, onClose]);

  if (!video) return null;

  const parsed = parseVideoUrl(video.embedUrl || video.url);
  const safeExternalUrl = isSafeHttpUrl(video.url)
    ? video.url
    : isSafeHttpUrl(video.embedUrl)
      ? video.embedUrl
      : '';
  const isDirect = video.provider === 'direct' || Boolean(parsed?.isDirect);
  const playbackSrc = parsed?.autoplayEmbedUrl || video.embedUrl || video.url;
  const safePlaybackSrc = isSafeHttpUrl(playbackSrc) ? playbackSrc : '';
  const providerLabel = getVideoProviderLabel(video.provider || parsed?.provider);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Prévia do vídeo"
    >
      <div
        className="w-full max-w-4xl rounded-2xl bg-white border border-[#E5E5E5] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="h-14 px-5 flex items-center justify-between gap-3 border-b border-[#E5E5E5] bg-white">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-lg bg-[#0A0A0A] text-white inline-flex items-center justify-center shrink-0">
              <Play className="w-3.5 h-3.5 fill-current" />
            </span>
            <div className="min-w-0">
              <p className="text-[10px] font-semibold tracking-[0.12em] uppercase text-[#737373]">
                Prévia de vídeo · {providerLabel}
              </p>
              <h3 className="text-sm font-bold text-[#0A0A0A] truncate">
                {video.title || 'Vídeo da página'}
              </h3>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg border border-[#E5E5E5] bg-white text-[#525252] hover:text-[#0A0A0A] hover:border-[#0A0A0A] inline-flex items-center justify-center shrink-0 transition-colors"
            aria-label="Fechar prévia do vídeo"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="relative w-full aspect-video bg-black">
          {!safePlaybackSrc ? (
            <div className="w-full h-full flex items-center justify-center text-white/80 text-sm px-6 text-center">
              Não foi possível reproduzir este link de vídeo. Verifique se a URL começa com https://.
            </div>
          ) : isDirect ? (
            <video
              src={safePlaybackSrc}
              poster={video.thumbUrl && isSafeHttpUrl(video.thumbUrl) ? video.thumbUrl : undefined}
              controls
              autoPlay
              playsInline
              className="w-full h-full object-contain bg-black"
            />
          ) : (
            <iframe
              src={safePlaybackSrc}
              title={video.title || 'Prévia do vídeo'}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
              className="w-full h-full border-0 bg-black"
            />
          )}
        </div>

        <div className="px-5 py-3.5 bg-[#FAFAFA] border-t border-[#E5E5E5] flex flex-wrap items-center justify-between gap-3">
          <p className="text-[11px] font-mono text-[#525252] truncate max-w-[540px]">
            {safeExternalUrl || safePlaybackSrc}
          </p>
          <div className="flex items-center gap-2 shrink-0">
            {safeExternalUrl && (
              <a
                href={safeExternalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="h-8 px-3 rounded-lg border border-[#D4D4D4] bg-white text-[#0A0A0A] text-xs font-medium hover:border-[#0A0A0A] inline-flex items-center gap-1.5 transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Abrir original</span>
              </a>
            )}
            <button
              type="button"
              onClick={onClose}
              className="h-8 px-3.5 rounded-lg bg-[#0A0A0A] text-white text-xs font-semibold hover:bg-[#171717] transition-colors"
            >
              Fechar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
