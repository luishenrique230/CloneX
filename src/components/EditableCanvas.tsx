import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Check, ExternalLink, Film, Globe, Link2, Lock, Pencil, Play, ShieldCheck, X } from 'lucide-react';
import { ClonedPage, DeviceMode, EditorTab, PageElement, SelectedLiveElement } from '../types';
import { buildLivePreviewSrcDoc, LivePatch } from '../utils/liveHtml';
import { getVideoProviderLabel, isSafeHttpUrl, parseVideoUrl } from '../utils/video';
import { VideoPreviewTarget } from './VideoPreviewModal';

export interface InlineVideoRect {
  top: number;
  left: number;
  width: number;
  height: number;
  borderRadius?: string;
  clipTop?: number;
  visible: boolean;
}

interface InlineVideoState {
  id: string;
  url: string;
  embedUrl: string;
  provider: string;
  thumbUrl?: string;
  rect: InlineVideoRect;
}

export interface EditableCanvasHandle {
  patchElement: (id: string, patch: LivePatch) => void;
  bulkUpdateHref: (ids: string[], href: string) => void;
  findReplace: (from: string, to: string) => void;
  clearSelection: () => void;
  highlightElement: (id: string) => void;
  restoreHtml: (html: string, selectedId?: string | null) => void;
  toggleAccordion: (id: string) => void;
  fillAccordions: (
    items: Array<{ controlsId: string; html: string }>,
    openControlsId?: string,
  ) => void;
  setSnapEnabled: (enabled: boolean) => void;
  playVideoInline: (id: string) => void;
  stopInlineVideo: () => void;
}

interface EditableCanvasProps {
  page: ClonedPage;
  editorTab: EditorTab;
  deviceMode: DeviceMode;
  selectedElementId: string | null;
  highlightedCheckoutId: string | null;
  onSelectElement: (id: string) => void;
  onSelectCheckout: (id: string) => void;
  onSelectLiveElement?: (el: SelectedLiveElement) => void;
  onStyleRestored?: (id: string, color?: string, bgColor?: string) => void;
  onElementTransformChange?: (payload: {
    id: string;
    offsetX?: number;
    offsetY?: number;
    fontSize?: number;
    boxWidth?: number;
    videoWidth?: number;
    boxPadding?: string;
    singleLine?: boolean;
    iconSize?: number;
  }) => void;
  onAccordionStateChange?: (id: string, open: boolean) => void;
  onEmptyAccordion?: (payload: { triggerId: string; controlsId: string; question: string }) => void;
  onPreviewVideo?: (payload: VideoPreviewTarget) => void;
  onInlineVideoChange?: (videoId: string | null) => void;
}

export const EditableCanvas = forwardRef<EditableCanvasHandle, EditableCanvasProps>(
  function EditableCanvas(
    {
      page,
      editorTab,
      deviceMode,
      selectedElementId,
      highlightedCheckoutId,
      onSelectElement,
      onSelectCheckout,
      onSelectLiveElement,
      onStyleRestored,
      onElementTransformChange,
      onAccordionStateChange,
      onEmptyAccordion,
      onPreviewVideo,
      onInlineVideoChange,
    },
    ref,
  ) {
    const scrollContainerRef = useRef<HTMLDivElement>(null);
    const iframeRef = useRef<HTMLIFrameElement>(null);
    const [inlineVideo, setInlineVideo] = useState<InlineVideoState | null>(null);
    const [inlineVideoError, setInlineVideoError] = useState(false);

    const stopInlineVideoInternal = useCallback(
      (notifyIframe = true) => {
        setInlineVideo(null);
        setInlineVideoError(false);
        onInlineVideoChange?.(null);
        if (notifyIframe) {
          iframeRef.current?.contentWindow?.postMessage({ type: 'cx:stopInlineVideo' }, '*');
        }
      },
      [onInlineVideoChange],
    );
    const activeRawHtml =
      deviceMode === 'mobile' ? (page.mobileRawHtml ?? page.rawHtml) : page.rawHtml;
    const activeCustomOverride =
      deviceMode === 'mobile' ? page.mobileCustomHtmlOverride : page.customHtmlOverride;
    const activeSections =
      deviceMode === 'mobile' && page.mobileSections ? page.mobileSections : page.sections;
    const activeElements =
      deviceMode === 'mobile' && page.mobileElements ? page.mobileElements : page.elements;
    const isLive = page.mode === 'live' && Boolean(activeRawHtml);

    // Freeze initial HTML snapshot per page, device mode, and code override so edits patch
    // in-place via postMessage WITHOUT reloading the iframe or mixing desktop/mobile layouts!
    const snapshotKey = `${page.id}::${deviceMode}::${activeCustomOverride ? activeCustomOverride.length : 'raw'}`;
    const initialHtmlRef = useRef<{ key: string; html: string }>({ key: '', html: '' });

    const liveSrcDoc = useMemo(() => {
      if (!isLive) return '';
      if (initialHtmlRef.current.key !== snapshotKey) {
        initialHtmlRef.current = {
          key: snapshotKey,
          html: activeCustomOverride || activeRawHtml || '',
        };
      }
      return buildLivePreviewSrcDoc(initialHtmlRef.current.html, editorTab);
      // Intentionally only rebuild srcDoc when the page, device mode, or code override changes
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isLive, snapshotKey]);

    useImperativeHandle(ref, () => ({
      patchElement: (id, patch) => {
        iframeRef.current?.contentWindow?.postMessage({ type: 'cx:patch', id, patch }, '*');
      },
      bulkUpdateHref: (ids, href) => {
        iframeRef.current?.contentWindow?.postMessage({ type: 'cx:bulkHref', ids, href }, '*');
      },
      findReplace: (from, to) => {
        iframeRef.current?.contentWindow?.postMessage({ type: 'cx:findReplace', from, to }, '*');
      },
      clearSelection: () => {
        iframeRef.current?.contentWindow?.postMessage({ type: 'cx:clearSelection' }, '*');
      },
      highlightElement: (id) => {
        iframeRef.current?.contentWindow?.postMessage({ type: 'cx:highlight', id }, '*');
      },
      restoreHtml: (html, selectedId) => {
        iframeRef.current?.contentWindow?.postMessage(
          { type: 'cx:restoreHtml', html, selectedId: selectedId || null },
          '*',
        );
      },
      toggleAccordion: (id) => {
        iframeRef.current?.contentWindow?.postMessage({ type: 'cx:toggleAccordion', id }, '*');
      },
      fillAccordions: (items, openControlsId) => {
        iframeRef.current?.contentWindow?.postMessage(
          { type: 'cx:fillAccordions', items, openControlsId: openControlsId || '' },
          '*',
        );
      },
      setSnapEnabled: (enabled) => {
        iframeRef.current?.contentWindow?.postMessage({ type: 'cx:setSnap', enabled }, '*');
      },
      playVideoInline: (id) => {
        iframeRef.current?.contentWindow?.postMessage({ type: 'cx:playInlineVideo', id }, '*');
      },
      stopInlineVideo: () => {
        stopInlineVideoInternal(true);
      },
    }));

    // Stop inline video when switching pages, device layout, or entering code tab
    useEffect(() => {
      setInlineVideo(null);
      onInlineVideoChange?.(null);
    }, [snapshotKey, onInlineVideoChange]);

    useEffect(() => {
      if (editorTab === 'code' && inlineVideo) {
        stopInlineVideoInternal(true);
      }
    }, [editorTab, inlineVideo, stopInlineVideoInternal]);

    // Allow Escape key to exit inline video playback back into editing
    useEffect(() => {
      if (!inlineVideo) return;
      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          stopInlineVideoInternal(true);
        }
      };
      window.addEventListener('keydown', handleKeyDown);
      return () => window.removeEventListener('keydown', handleKeyDown);
    }, [inlineVideo, stopInlineVideoInternal]);

    // Update interactive mode inside live iframe without reloading
    useEffect(() => {
      if (!isLive) return;
      iframeRef.current?.contentWindow?.postMessage({ type: 'cx:setMode', mode: editorTab }, '*');
    }, [isLive, editorTab]);

    // Listen for element clicks & style restores from the isolated live preview iframe
    useEffect(() => {
      if (!isLive) return;
      const handleMessage = (event: MessageEvent) => {
        if (event.source !== iframeRef.current?.contentWindow) return;
        const data = event.data;
        if (!data || typeof data !== 'object') return;
        if (data.type === 'cx:select') {
          const payload = data.payload as SelectedLiveElement | undefined;
          if (!payload || typeof payload.id !== 'string') return;
          onSelectLiveElement?.(payload);
        } else if (data.type === 'cx:styleRestored') {
          const payload = data.payload as { id?: string; color?: string; bgColor?: string } | undefined;
          if (!payload || typeof payload.id !== 'string') return;
          onStyleRestored?.(payload.id, payload.color, payload.bgColor);
        } else if (data.type === 'cx:accordionState') {
          const payload = data.payload as { id?: string; open?: boolean } | undefined;
          if (!payload || typeof payload.id !== 'string' || typeof payload.open !== 'boolean') return;
          onAccordionStateChange?.(payload.id, payload.open);
        } else if (data.type === 'cx:transformChanged') {
          const payload = data.payload as
            | {
                id?: string;
                offsetX?: number;
                offsetY?: number;
                fontSize?: number;
                boxWidth?: number;
                videoWidth?: number;
                boxPadding?: string;
                singleLine?: boolean;
                iconSize?: number;
              }
            | undefined;
          if (!payload || typeof payload.id !== 'string') return;
          onElementTransformChange?.({
            id: payload.id,
            offsetX: typeof payload.offsetX === 'number' ? payload.offsetX : undefined,
            offsetY: typeof payload.offsetY === 'number' ? payload.offsetY : undefined,
            fontSize: typeof payload.fontSize === 'number' ? payload.fontSize : undefined,
            boxWidth: typeof payload.boxWidth === 'number' ? payload.boxWidth : undefined,
            videoWidth: typeof payload.videoWidth === 'number' ? payload.videoWidth : undefined,
            boxPadding: typeof payload.boxPadding === 'string' ? payload.boxPadding : undefined,
            singleLine: typeof payload.singleLine === 'boolean' ? payload.singleLine : undefined,
            iconSize: typeof payload.iconSize === 'number' ? payload.iconSize : undefined,
          });
        } else if (data.type === 'cx:emptyAccordion') {
          const payload = data.payload as
            | { triggerId?: string; controlsId?: string; question?: string }
            | undefined;
          if (!payload) return;
          onEmptyAccordion?.({
            triggerId: payload.triggerId || '',
            controlsId: payload.controlsId || '',
            question: payload.question || '',
          });
        } else if (data.type === 'cx:playInlineVideo') {
          const payload = data.payload as
            | {
                id?: string;
                url?: string;
                embedUrl?: string;
                provider?: string;
                thumbUrl?: string;
                rect?: InlineVideoRect;
              }
            | undefined;
          if (!payload || !payload.rect) return;
          const url = typeof payload.url === 'string' ? payload.url : '';
          const embedUrl = typeof payload.embedUrl === 'string' ? payload.embedUrl : url;
          const id = typeof payload.id === 'string' ? payload.id : '';
          setInlineVideoError(false);
          setInlineVideo({
            id,
            url,
            embedUrl,
            provider: typeof payload.provider === 'string' ? payload.provider : 'facade',
            thumbUrl: typeof payload.thumbUrl === 'string' ? payload.thumbUrl : undefined,
            rect: payload.rect,
          });
          onInlineVideoChange?.(id || null);
        } else if (data.type === 'cx:inlineVideoRect') {
          const payload = data.payload as { id?: string; rect?: InlineVideoRect } | undefined;
          if (!payload || !payload.rect) return;
          setInlineVideo((prev) =>
            prev && (!payload.id || prev.id === payload.id)
              ? { ...prev, rect: payload.rect! }
              : prev,
          );
        } else if (data.type === 'cx:stopInlineVideo') {
          setInlineVideo(null);
          setInlineVideoError(false);
          onInlineVideoChange?.(null);
        } else if (data.type === 'cx:previewVideo') {
          const payload = data.payload as
            | {
                id?: string;
                url?: string;
                embedUrl?: string;
                provider?: string;
                thumbUrl?: string;
                title?: string;
              }
            | undefined;
          if (!payload) return;
          const url = typeof payload.url === 'string' ? payload.url : '';
          const embedUrl = typeof payload.embedUrl === 'string' ? payload.embedUrl : url;
          if (!url && !embedUrl) return;
          onPreviewVideo?.({
            id: typeof payload.id === 'string' ? payload.id : undefined,
            url,
            embedUrl,
            provider: typeof payload.provider === 'string' ? payload.provider : 'generic',
            thumbUrl: typeof payload.thumbUrl === 'string' ? payload.thumbUrl : undefined,
            title: typeof payload.title === 'string' ? payload.title : undefined,
          });
        }
      };
      window.addEventListener('message', handleMessage);
      return () => window.removeEventListener('message', handleMessage);
    }, [
      isLive,
      onSelectLiveElement,
      onStyleRestored,
      onElementTransformChange,
      onAccordionStateChange,
      onEmptyAccordion,
      onPreviewVideo,
      onInlineVideoChange,
    ]);

    // Scroll & highlight target button/image inside the template preview
    useEffect(() => {
      if (isLive || !highlightedCheckoutId) return;
      const node = scrollContainerRef.current?.querySelector(
        `[data-element-id="${highlightedCheckoutId}"]`,
      );
      if (node instanceof HTMLElement) {
        node.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, [isLive, highlightedCheckoutId]);

    const isVisualMode = editorTab === 'visual';
    const isCheckoutMode = editorTab === 'checkouts';

    const getInteractiveProps = (el: PageElement) => {
      const isSelected =
        (isVisualMode && selectedElementId === el.id) || highlightedCheckoutId === el.id;

      // Outside Visual mode, keep the mouse completely free on the canvas
      if (!isVisualMode) {
        return {
          className: isSelected ? 'relative ring-2 ring-[#3B82F6] ring-offset-2 rounded-md' : 'relative',
          onClick: undefined,
        };
      }

      const borderStyle = isSelected
        ? 'ring-2 ring-[#3B82F6] ring-offset-2 rounded-md'
        : 'outline-1 outline-dashed outline-transparent hover:outline-[#737373] outline-offset-3 rounded-sm cursor-pointer group';

      return {
        className: `relative transition-all duration-150 ${borderStyle}`,
        onClick: (e: React.MouseEvent) => {
          e.preventDefault();
          e.stopPropagation();
          onSelectElement(el.id);
        },
      };
    };

    const renderElement = (el: PageElement) => {
      if (el.hidden) return null;
      const interactive = getInteractiveProps(el);
      const isSelected = selectedElementId === el.id || highlightedCheckoutId === el.id;

      const showCheckoutTooltip = isCheckoutMode && el.isCheckout;
      const showVisualTag = isVisualMode;

      const tagOverlay = showCheckoutTooltip ? (
        <span
          className={`pointer-events-none absolute -top-7 left-1/2 -translate-x-1/2 z-20 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#0A0A0A] text-white text-[10px] font-medium whitespace-nowrap transition-opacity ${
            isSelected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
          }`}
        >
          <Link2 className="w-2.5 h-2.5" />
          Clique para trocar link
        </span>
      ) : showVisualTag ? (
        <span
          className={`pointer-events-none absolute -top-5 left-0 z-20 px-1.5 py-0.5 rounded bg-[#0A0A0A] text-white text-[10px] font-medium whitespace-nowrap transition-opacity ${
            isSelected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
          }`}
        >
          {el.label}
        </span>
      ) : null;

      switch (el.kind) {
        case 'kicker':
          return (
            <div key={el.id} data-element-id={el.id} {...interactive}>
              {tagOverlay}
              <p
                className="text-[11px] font-bold tracking-[0.12em] uppercase"
                style={{ color: el.textColor || '#525252' }}
              >
                {el.content}
              </p>
            </div>
          );

        case 'heading':
          return (
            <div key={el.id} data-element-id={el.id} {...interactive}>
              {tagOverlay}
              <h2
                className={`font-display font-extrabold leading-[1.12] tracking-[-0.03em] ${
                  deviceMode === 'mobile' ? 'text-2xl' : 'text-3xl md:text-4xl'
                }`}
                style={{ color: el.textColor || '#0A0A0A' }}
              >
                {el.content}
              </h2>
            </div>
          );

        case 'subheading':
          return (
            <div key={el.id} data-element-id={el.id} {...interactive}>
              {tagOverlay}
              <p
                className={`leading-relaxed max-w-xl mx-auto ${
                  deviceMode === 'mobile' ? 'text-sm' : 'text-base md:text-lg'
                }`}
                style={{ color: el.textColor || '#525252' }}
              >
                {el.content}
              </p>
            </div>
          );

        case 'price':
          return (
            <div key={el.id} data-element-id={el.id} {...interactive}>
              {tagOverlay}
              <p
                className={`font-display font-extrabold tracking-[-0.035em] tabular-nums ${
                  deviceMode === 'mobile' ? 'text-3xl' : 'text-4xl md:text-5xl'
                }`}
                style={{ color: el.textColor || '#0A0A0A' }}
              >
                {el.content}
              </p>
            </div>
          );

        case 'bullet':
          return (
            <div key={el.id} data-element-id={el.id} {...interactive}>
              {tagOverlay}
              <div className="flex items-start gap-3 p-3.5 rounded-lg border border-[#E5E5E5] bg-white text-left">
                <span className="mt-0.5 w-5 h-5 rounded-full bg-[#0A0A0A] text-white flex items-center justify-center shrink-0">
                  <Check className="w-3 h-3" strokeWidth={2.5} />
                </span>
                <span className="text-sm leading-snug" style={{ color: el.textColor || '#0A0A0A' }}>
                  {el.content}
                </span>
              </div>
            </div>
          );

        case 'button':
          return (
            <div
              key={el.id}
              data-element-id={el.id}
              className="inline-block max-w-full w-full sm:w-auto"
            >
              <div
                {...interactive}
                className={`inline-block w-full sm:w-auto ${interactive.className}`}
              >
                {tagOverlay}
                <button
                  type="button"
                  className={`inline-flex items-center justify-center gap-2 font-display font-bold tracking-tight rounded-lg transition-opacity hover:opacity-90 ${
                    deviceMode === 'mobile'
                      ? 'w-full px-5 py-3.5 text-sm'
                      : 'px-8 py-4 text-sm md:text-base'
                  }`}
                  style={{
                    backgroundColor: el.bgColor || '#0A0A0A',
                    color: el.textColor || '#FFFFFF',
                  }}
                >
                  <span>{el.content}</span>
                </button>
              </div>
              {isCheckoutMode && el.isCheckout && (
                <p className="mt-1.5 text-[11px] font-mono text-[#737373] truncate max-w-[320px] mx-auto">
                  {el.provider ? `${el.provider} · ` : ''}
                  {el.href}
                </p>
              )}
            </div>
          );

        case 'image': {
          const isVsl = page.pageType === 'vsl' && el.id === 'el-video-img';
          return (
            <div
              key={el.id}
              data-element-id={el.id}
              {...interactive}
              className={`max-w-2xl mx-auto ${interactive.className}`}
            >
              {tagOverlay}
              <div className="relative rounded-xl overflow-hidden border border-[#E5E5E5] bg-[#F5F5F5] aspect-[16/10]">
                {el.imageUrl ? (
                  <img
                    src={el.imageUrl}
                    alt={el.imageAlt || el.label}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-xs text-[#737373]">
                    Imagem sem URL configurada
                  </div>
                )}
                {isVsl && (
                  <div className="absolute inset-0 bg-black/25 flex items-center justify-center">
                    <span className="w-14 h-14 rounded-full bg-white text-[#0A0A0A] flex items-center justify-center shadow-lg">
                      <Play className="w-5 h-5 fill-current ml-0.5" />
                    </span>
                  </div>
                )}
              </div>
            </div>
          );
        }

        default:
          return (
            <div key={el.id} data-element-id={el.id} {...interactive}>
              {tagOverlay}
              <p
                className="text-sm leading-relaxed max-w-xl mx-auto"
                style={{ color: el.textColor || '#525252' }}
              >
                {el.content}
              </p>
            </div>
          );
      }
    };

    return (
      <div className="flex-1 bg-[#F5F5F5] bg-canvas-dots flex flex-col items-center p-3 sm:p-5 md:p-6 overflow-hidden min-h-0">

        <div
          className={`flex-1 min-h-0 flex flex-col bg-white border border-[#E5E5E5] rounded-xl shadow-[0_20px_50px_-24px_rgba(10,10,10,0.16)] overflow-hidden transition-all duration-200 ${
            deviceMode === 'mobile' ? 'w-full max-w-[390px]' : 'w-full max-w-[1160px]'
          }`}
        >
          <div className="h-10 shrink-0 px-3.5 bg-[#FAFAFA] border-b border-[#E5E5E5] flex items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 shrink-0" aria-hidden="true">
              <span className="w-2.5 h-2.5 rounded-full bg-[#D4D4D4]" />
              <span className="w-2.5 h-2.5 rounded-full bg-[#D4D4D4]" />
              <span className="w-2.5 h-2.5 rounded-full bg-[#D4D4D4]" />
            </div>

            <div className="flex-1 max-w-lg h-6 px-2.5 rounded-md bg-white border border-[#E5E5E5] flex items-center gap-1.5 text-[11px] font-mono text-[#525252] min-w-0">
              <Lock className="w-3 h-3 text-[#0A0A0A] shrink-0" />
              <span className="truncate">{page.finalUrl || page.sourceUrl}</span>
            </div>

            <div className="hidden sm:flex items-center gap-1.5 text-[11px] text-[#525252] shrink-0 whitespace-nowrap font-medium">
              <Globe className="w-3 h-3" />
              <span>{deviceMode === 'mobile' ? 'Celular · 390px' : 'Computador'}</span>
            </div>
          </div>

          {isLive ? (
            <div className="relative flex-1 w-full min-h-0 overflow-hidden bg-white">
              <iframe
                key={snapshotKey}
                ref={iframeRef}
                title={`Prévia clonada de ${page.domain} (${deviceMode === 'mobile' ? 'celular' : 'computador'})`}
                srcDoc={liveSrcDoc}
                sandbox="allow-scripts"
                className="w-full h-full border-0 bg-white block"
              />

              {inlineVideo && (() => {
                const parsed = (inlineVideo.embedUrl || inlineVideo.url)
                  ? parseVideoUrl(inlineVideo.embedUrl || inlineVideo.url)
                  : null;
                const isDirect = inlineVideo.provider === 'direct' || Boolean(parsed?.isDirect);
                const playbackSrc = parsed?.autoplayEmbedUrl || inlineVideo.embedUrl || inlineVideo.url;
                const safeSrc = playbackSrc && isSafeHttpUrl(playbackSrc) ? playbackSrc : '';
                const safeExternalUrl =
                  inlineVideo.url && isSafeHttpUrl(inlineVideo.url)
                    ? inlineVideo.url
                    : safeSrc;
                const { top, left, width, height, borderRadius, visible } = inlineVideo.rect;
                if (width < 16 || height < 16) return null;
                const clipTop = Math.max(0, inlineVideo.rect.clipTop || 0);
                const overlapTop = Math.max(0, clipTop - top);
                const isHiddenBehindBar = overlapTop >= height - 16;
                const safePoster =
                  inlineVideo.thumbUrl && isSafeHttpUrl(inlineVideo.thumbUrl)
                    ? inlineVideo.thumbUrl
                    : undefined;
                const pillTop = top - clipTop < 44 ? overlapTop + 8 : -34;
                return (
                  <div
                    className={`absolute z-20 shadow-xl ring-2 ring-[#2563EB] bg-black transition-opacity duration-75 ${
                      visible && !isHiddenBehindBar
                        ? 'opacity-100 pointer-events-auto'
                        : 'opacity-0 pointer-events-none'
                    }`}
                    style={{
                      top: `${top}px`,
                      left: `${left}px`,
                      width: `${width}px`,
                      height: `${height}px`,
                      borderRadius: borderRadius && borderRadius !== '0px' ? borderRadius : '6px',
                      clipPath: overlapTop > 0 ? `inset(${overlapTop}px 0 0 0)` : undefined,
                    }}
                  >
                    <div className="w-full h-full overflow-hidden" style={{ borderRadius: 'inherit' }}>
                      {!safeSrc || inlineVideoError ? (
                        <div className="relative w-full h-full flex flex-col items-center justify-center p-4 text-center bg-[#0A0A0A] text-white">
                          {safePoster && (
                            <img
                              src={safePoster}
                              alt=""
                              referrerPolicy="no-referrer"
                              className="absolute inset-0 w-full h-full object-contain opacity-25 pointer-events-none"
                            />
                          )}
                          <div className="relative z-10 flex flex-col items-center gap-2.5 max-w-[240px]">
                            <Film className="w-7 h-7 text-white/80" strokeWidth={1.6} />
                            <p className="text-xs font-semibold leading-snug">
                              {!safeSrc
                                ? 'Cole o link do vídeo no painel ao lado para assistir aqui.'
                                : 'Não foi possível reproduzir este vídeo aqui.'}
                            </p>
                            <div className="flex flex-wrap items-center justify-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => stopInlineVideoInternal(true)}
                                className="h-7 px-3 rounded-full bg-white text-[#0A0A0A] text-[11px] font-semibold hover:bg-neutral-200 transition-colors"
                              >
                                Editar link
                              </button>
                              {inlineVideoError && safeExternalUrl && (
                                <a
                                  href={safeExternalUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="h-7 px-2.5 rounded-full border border-white/30 text-white text-[11px] font-medium inline-flex items-center gap-1 hover:bg-white/10 transition-colors"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                  <span>Abrir</span>
                                </a>
                              )}
                            </div>
                          </div>
                        </div>
                      ) : isDirect ? (
                        <video
                          src={safeSrc}
                          poster={safePoster}
                          controls
                          autoPlay
                          playsInline
                          onError={() => setInlineVideoError(true)}
                          className="w-full h-full object-contain bg-black block"
                        />
                      ) : (
                        <iframe
                          src={safeSrc}
                          title={`Reproduzindo ${getVideoProviderLabel(inlineVideo.provider)}`}
                          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                          allowFullScreen
                          referrerPolicy="strict-origin-when-cross-origin"
                          className="w-full h-full border-0 bg-black block"
                        />
                      )}
                    </div>

                    <div
                      className="absolute right-2 flex items-center gap-1 z-40"
                      style={{ top: `${pillTop}px` }}
                    >
                      <button
                        type="button"
                        onClick={() => stopInlineVideoInternal(true)}
                        className="h-7 px-2.5 rounded-full bg-[#0A0A0A]/90 text-white text-[11px] font-semibold inline-flex items-center gap-1.5 shadow-lg border border-white/20 hover:bg-[#0A0A0A] whitespace-nowrap"
                      >
                        <Pencil className="w-3 h-3" />
                        <span>Editar vídeo</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => stopInlineVideoInternal(true)}
                        className="w-7 h-7 rounded-full bg-[#0A0A0A]/90 text-white inline-flex items-center justify-center shadow-lg border border-white/20 hover:bg-[#0A0A0A]"
                        title="Parar vídeo e voltar a editar"
                        aria-label="Parar vídeo"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })()}
            </div>
          ) : (
            <div ref={scrollContainerRef} className="flex-1 overflow-y-auto bg-white">
              {editorTab === 'code' && activeCustomOverride ? (
                <iframe
                  title="Prévia do HTML personalizado"
                  srcDoc={activeCustomOverride}
                  sandbox="allow-scripts"
                  className="w-full h-full min-h-[600px] border-0 bg-white"
                />
              ) : (
                activeSections
                  .filter((section) => !section.hidden)
                  .map((section) => {
                    const sectionElements = activeElements.filter(
                      (el) => el.sectionId === section.id && !el.hidden,
                    );
                    const bullets = sectionElements.filter((el) => el.kind === 'bullet');
                    const nonBullets = sectionElements.filter((el) => el.kind !== 'bullet');

                    if (section.kind === 'topbar') {
                      return (
                        <div
                          key={section.id}
                          style={{ backgroundColor: section.bgColor, color: section.textColor }}
                          className="px-4 py-2.5 text-center"
                        >
                          {sectionElements.map((el) => (
                            <div key={el.id} className="inline-block text-xs font-medium">
                              {renderElement(el)}
                            </div>
                          ))}
                        </div>
                      );
                    }

                    if (section.kind === 'footer') {
                      return (
                        <footer
                          key={section.id}
                          style={{ backgroundColor: section.bgColor, color: section.textColor }}
                          className="px-5 py-8 text-center"
                        >
                          <div className="max-w-2xl mx-auto space-y-2">
                            {sectionElements.map(renderElement)}
                          </div>
                        </footer>
                      );
                    }

                    return (
                      <section
                        key={section.id}
                        style={{ backgroundColor: section.bgColor, color: section.textColor }}
                        className={`border-b border-[#E5E5E5]/70 last:border-b-0 ${
                          deviceMode === 'mobile' ? 'px-5 py-10' : 'px-8 py-14 md:py-16'
                        }`}
                      >
                        <div className="max-w-3xl mx-auto text-center space-y-5">
                          {section.kind === 'guarantee' && (
                            <div className="inline-flex items-center justify-center w-11 h-11 rounded-full border border-[#E5E5E5] bg-white text-[#0A0A0A] mb-1">
                              <ShieldCheck className="w-5 h-5" strokeWidth={1.75} />
                            </div>
                          )}

                          {nonBullets.map((el) => {
                            const shouldInsertBulletsBefore =
                              bullets.length > 0 &&
                              (el.kind === 'button' || el.kind === 'price') &&
                              nonBullets.findIndex(
                                (n) => n.kind === 'button' || n.kind === 'price',
                              ) === nonBullets.indexOf(el);

                            return (
                              <div key={el.id} className="space-y-5">
                                {shouldInsertBulletsBefore && (
                                  <div className="max-w-xl mx-auto grid gap-2.5 pt-2">
                                    {bullets.map(renderElement)}
                                  </div>
                                )}
                                {renderElement(el)}
                              </div>
                            );
                          })}

                          {bullets.length > 0 &&
                            !nonBullets.some((n) => n.kind === 'button' || n.kind === 'price') && (
                              <div className="max-w-xl mx-auto grid gap-2.5 pt-2">
                                {bullets.map(renderElement)}
                              </div>
                            )}
                        </div>
                      </section>
                    );
                  })
              )}
            </div>
          )}
        </div>
      </div>
    );
  },
);
