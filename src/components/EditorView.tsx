import { ChangeEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  ChevronDown,
  Code2,
  Copy,
  Crop,
  Download,
  Eye,
  EyeOff,
  FileArchive,
  FileCode2,
  Film,
  Image as ImageIcon,
  Link2,
  Loader2,
  Magnet,
  Minus,
  Monitor,
  Move,
  Paintbrush,
  Play,
  Plus,
  Redo2,
  Replace,
  RotateCcw,
  Smartphone,
  Smile,
  Square,
  Trash2,
  Undo2,
  Upload,
} from 'lucide-react';
import {
  ClonedPage,
  DeviceMode,
  EditorTab,
  ExtractedButton,
  ExtractedImage,
  ExtractedVideo,
  PageElement,
  SelectedLiveElement,
} from '../types';
import { classifyCheckoutLink, detectCheckoutProvider, sanitizeHref } from '../utils/url';
import {
  applyPatchToLiveHtml,
  extractEmojisFromText,
  extractLiveButtonsAndImages,
  extractLiveVideos,
  findAndReplaceInLiveHtml,
  hasEmptyAccordionPanels,
  mergeAccordionAnswersIntoLiveHtml,
  replaceAllCheckoutsInLiveHtml,
} from '../utils/liveHtml';
import {
  getIframeHtmlExtract,
  getVideoProviderLabel,
  isSafeHttpUrl,
  parseVideoUrl,
} from '../utils/video';
import {
  downloadHtmlFile,
  downloadZipPackage,
  generateStandaloneHtml,
} from '../utils/htmlExporter';
import { EditableCanvas, EditableCanvasHandle } from './EditableCanvas';
import {
  formatAspectRatioInfo,
  ImageCropModal,
  ImageCropResult,
  OriginalImageDimensions,
} from './ImageCropModal';
import { VideoPreviewModal, VideoPreviewTarget } from './VideoPreviewModal';

interface EditorViewProps {
  page: ClonedPage;
  onUpdatePage: (updated: ClonedPage) => void;
  onBackToWorkspace: () => void;
}

const COLOR_SWATCHES = [
  { hex: '#FFFFFF', label: 'Branco' },
  { hex: '#0A0A0A', label: 'Preto' },
  { hex: '#FACC15', label: 'Amarelo' },
  { hex: '#22C55E', label: 'Verde' },
  { hex: '#EF4444', label: 'Vermelho' },
  { hex: '#3B82F6', label: 'Azul' },
  { hex: '#06B6D4', label: 'Ciano' },
  { hex: '#F97316', label: 'Laranja' },
  { hex: '#A855F7', label: 'Roxo' },
  { hex: '#EC4899', label: 'Rosa' },
];

const EMOJI_SWATCHES = ['✅', '✔️', '❌', '✖️', '🔥', '⭐', '👉', '⚠️', '⚡', '💎', '🚀', '❤️'];

function normalizeHexColor(value: string, fallback = '#FFFFFF'): string {
  const clean = value.trim();
  if (/^#[0-9a-f]{6}$/i.test(clean)) return clean.toUpperCase();
  if (/^#[0-9a-f]{3}$/i.test(clean)) {
    return `#${clean[1]}${clean[1]}${clean[2]}${clean[2]}${clean[3]}${clean[3]}`.toUpperCase();
  }
  return fallback;
}

interface PendingImageCrop {
  target: 'live-selected' | 'gallery' | 'template';
  targetId?: string;
  sourceUrl: string;
  sourceMime?: string;
  originalDims: OriginalImageDimensions | null;
  label?: string;
}

function probeImageDimensions(src?: string): Promise<OriginalImageDimensions | null> {
  if (!src) return Promise.resolve(null);
  const loadOne = (url: string) =>
    new Promise<OriginalImageDimensions | null>((resolve) => {
      const img = new Image();
      img.onload = () => {
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          resolve({
            width: img.naturalWidth,
            height: img.naturalHeight,
            naturalWidth: img.naturalWidth,
            naturalHeight: img.naturalHeight,
          });
        } else {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = url;
    });
  if (/^https?:\/\//i.test(src)) {
    return loadOne(`/api/proxy-asset?url=${encodeURIComponent(src)}`).then(
      (res) => res || loadOne(src),
    );
  }
  return loadOne(src);
}

export function EditorView({ page, onUpdatePage, onBackToWorkspace }: EditorViewProps) {
  const isLive = page.mode === 'live' && Boolean(page.rawHtml);

  const [editorTab, setEditorTab] = useState<EditorTab>('checkouts');
  const [deviceMode, setDeviceMode] = useState<DeviceMode>('desktop');
  const deviceModeRef = useRef<DeviceMode>(deviceMode);
  deviceModeRef.current = deviceMode;
  const [linkFilter, setLinkFilter] = useState<'checkouts' | 'all'>('checkouts');

  const activeRawHtml =
    deviceMode === 'mobile' ? (page.mobileRawHtml ?? page.rawHtml) : page.rawHtml;
  const activeCustomOverride =
    deviceMode === 'mobile' ? page.mobileCustomHtmlOverride : page.customHtmlOverride;
  const activeElements =
    deviceMode === 'mobile' && page.mobileElements ? page.mobileElements : page.elements;
  const activeSections =
    deviceMode === 'mobile' && page.mobileSections ? page.mobileSections : page.sections;

  // Selection state (template & live)
  const [selectedElementId, setSelectedElementId] = useState<string | null>(null);
  const [selectedLiveEl, setSelectedLiveEl] = useState<SelectedLiveElement | null>(null);
  const [highlightedCheckoutId, setHighlightedCheckoutId] = useState<string | null>(null);

  // Checkouts state
  const [bulkCheckoutUrl, setBulkCheckoutUrl] = useState('');
  const [editingCheckoutId, setEditingCheckoutId] = useState<string | null>(null);
  const [individualCheckoutUrl, setIndividualCheckoutUrl] = useState('');
  const [individualCheckoutText, setIndividualCheckoutText] = useState('');

  // Find & Replace state
  const [findValue, setFindValue] = useState('');
  const [replaceValue, setReplaceValue] = useState('');

  // Export & toast
  const [isExportingZip, setIsExportingZip] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  // Live image & video quick-edit & imperative canvas ref
  const [uploadingImageId, setUploadingImageId] = useState<string | null>(null);
  const [pendingCrop, setPendingCrop] = useState<PendingImageCrop | null>(null);
  const [previewVideo, setPreviewVideo] = useState<VideoPreviewTarget | null>(null);
  const [playingInlineVideoId, setPlayingInlineVideoId] = useState<string | null>(null);
  const [videoUrlInput, setVideoUrlInput] = useState('');
  const [videoThumbInput, setVideoThumbInput] = useState('');
  const [customEmojiValue, setCustomEmojiValue] = useState('');
  const [removeWordValue, setRemoveWordValue] = useState('');
  const [snapEnabled, setSnapEnabled] = useState(true);
  const canvasRef = useRef<EditableCanvasHandle>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const galleryFileInputRef = useRef<HTMLInputElement>(null);

  // Separate Undo / Redo history stacks per device mode (max 40 steps each)
  const [pastByDevice, setPastByDevice] = useState<{ desktop: ClonedPage[]; mobile: ClonedPage[] }>({
    desktop: [],
    mobile: [],
  });
  const [futureByDevice, setFutureByDevice] = useState<{ desktop: ClonedPage[]; mobile: ClonedPage[] }>({
    desktop: [],
    mobile: [],
  });
  const past = pastByDevice[deviceMode];
  const future = futureByDevice[deviceMode];
  const lastHistoryPushRef = useRef<{ time: number; key: string; mode: DeviceMode }>({
    time: 0,
    key: '',
    mode: 'desktop',
  });
  const syncingFaqsRef = useRef(false);
  const autoCheckedFaqsPageIdRef = useRef<string | null>(null);
  const pageRef = useRef(page);
  pageRef.current = page;

  useEffect(() => {
    setPastByDevice({ desktop: [], mobile: [] });
    setFutureByDevice({ desktop: [], mobile: [] });
    lastHistoryPushRef.current = { time: 0, key: '', mode: 'desktop' };
  }, [page.id]);

  useEffect(() => {
    canvasRef.current?.setSnapEnabled(snapEnabled);
  }, [snapEnabled, page.id, deviceMode]);

  useEffect(() => {
    if (selectedLiveEl?.isVideo) {
      setVideoUrlInput(selectedLiveEl.videoUrl || selectedLiveEl.videoEmbedUrl || '');
      setVideoThumbInput(selectedLiveEl.videoThumb || '');
    } else {
      setVideoUrlInput('');
      setVideoThumbInput('');
    }
  }, [selectedLiveEl?.id, selectedLiveEl?.isVideo, selectedLiveEl?.videoUrl, selectedLiveEl?.videoEmbedUrl, selectedLiveEl?.videoThumb]);

  const recordHistory = useCallback((coalesceKey?: string, explicitMode?: DeviceMode) => {
    const mode = explicitMode || deviceModeRef.current;
    const now = Date.now();
    const shouldCoalesce =
      Boolean(coalesceKey) &&
      lastHistoryPushRef.current.mode === mode &&
      lastHistoryPushRef.current.key === coalesceKey &&
      now - lastHistoryPushRef.current.time < 650;

    lastHistoryPushRef.current = { time: now, key: coalesceKey || '', mode };
    setFutureByDevice((prev) => ({ ...prev, [mode]: [] }));
    if (shouldCoalesce) return;

    const snapshot = pageRef.current;
    setPastByDevice((prev) => {
      const nextList = [...prev[mode], snapshot];
      return {
        ...prev,
        [mode]: nextList.length > 40 ? nextList.slice(nextList.length - 40) : nextList,
      };
    });
  }, []);

  // Generated clean HTML for Code tab (scoped to current device mode!)
  const generatedHtml = useMemo(
    () => generateStandaloneHtml(page, true, deviceMode),
    [page, deviceMode],
  );
  const [codeBuffer, setCodeBuffer] = useState(generatedHtml);

  useEffect(() => {
    setCodeBuffer(generatedHtml);
  }, [generatedHtml]);

  const showFeedback = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => {
      setToast((prev) => (prev === message ? null : prev));
    }, 3000);
  }, []);

  // Derive buttons/checkouts/images for both modes (re-classify live links strictly by URL
  // so previously saved pages also exclude WhatsApp, support, social, and #anchor links!)
  const liveButtons = useMemo<ExtractedButton[]>(() => {
    if (!isLive) return [];
    const sourceBtns =
      deviceMode === 'mobile' && page.mobileButtons ? page.mobileButtons : page.buttons || [];
    return sourceBtns.map((btn) => {
      const info = classifyCheckoutLink(btn.href);
      return {
        ...btn,
        isCheckout: info.isCheckout,
        provider: info.provider,
      };
    });
  }, [isLive, deviceMode, page.buttons, page.mobileButtons]);
  const liveImages = useMemo<ExtractedImage[]>(
    () =>
      isLive
        ? deviceMode === 'mobile' && page.mobileImages
          ? page.mobileImages
          : page.images || []
        : [],
    [isLive, deviceMode, page.images, page.mobileImages],
  );
  const liveVideos = useMemo<ExtractedVideo[]>(() => {
    if (!isLive || !activeRawHtml) return [];
    if (deviceMode === 'mobile' && page.mobileVideos && page.mobileVideos.length > 0) {
      return page.mobileVideos;
    }
    if (deviceMode === 'desktop' && page.videos && page.videos.length > 0) {
      return page.videos;
    }
    return extractLiveVideos(activeRawHtml);
  }, [isLive, deviceMode, activeRawHtml, page.videos, page.mobileVideos]);

  const detectedCheckoutButtons = useMemo(() => {
    if (isLive) return liveButtons.filter((b) => b.isCheckout);
    return activeElements
      .filter((el) => el.isCheckout && !el.hidden && classifyCheckoutLink(el.href || '').isCheckout)
      .map((el) => ({
        id: el.id,
        tag: 'a',
        text: el.content,
        href: el.href || '#',
        isCheckout: true,
        provider: classifyCheckoutLink(el.href || '').provider,
      }));
  }, [isLive, liveButtons, activeElements]);

  const displayedLinks = useMemo(() => {
    if (!isLive) return detectedCheckoutButtons;
    if (linkFilter === 'all') return liveButtons;
    return detectedCheckoutButtons.length > 0 ? detectedCheckoutButtons : liveButtons;
  }, [isLive, linkFilter, liveButtons, detectedCheckoutButtons]);

  const hiddenElements = useMemo(
    () => activeElements.filter((el) => el.hidden),
    [activeElements],
  );
  const hiddenSections = useMemo(
    () => activeSections.filter((s) => s.hidden),
    [activeSections],
  );

  const selectedTemplateElement: PageElement | undefined = useMemo(
    () => activeElements.find((el) => el.id === selectedElementId),
    [activeElements, selectedElementId],
  );
  const selectedTemplateSection = useMemo(
    () => activeSections.find((s) => s.id === selectedTemplateElement?.sectionId),
    [activeSections, selectedTemplateElement],
  );

  const commitLiveHtml = (nextHtml: string, coalesceKey?: string) => {
    const mode = deviceModeRef.current;
    recordHistory(coalesceKey, mode);
    const { buttons, images } = extractLiveButtonsAndImages(nextHtml);
    const videos = extractLiveVideos(nextHtml);
    if (mode === 'mobile') {
      onUpdatePage({
        ...page,
        mobileRawHtml: nextHtml,
        mobileButtons: buttons,
        mobileImages: images,
        mobileVideos: videos,
        mobileCustomHtmlOverride: undefined,
        mobileEdited: true,
        updatedAt: new Date().toISOString(),
      });
    } else {
      onUpdatePage({
        ...page,
        rawHtml: nextHtml,
        buttons,
        images,
        videos,
        customHtmlOverride: undefined,
        updatedAt: new Date().toISOString(),
      });
    }
  };

  const commitTemplateUpdate = (updater: (prev: ClonedPage) => ClonedPage, coalesceKey?: string) => {
    const mode = deviceModeRef.current;
    recordHistory(coalesceKey, mode);
    const next = updater(page);
    onUpdatePage({
      ...next,
      updatedAt: new Date().toISOString(),
    });
  };

  const updateTemplateElement = (id: string, patch: Partial<PageElement>) => {
    const mode = deviceModeRef.current;
    const coalesceKey =
      patch.content !== undefined ? `tpl-text:${id}` : undefined;
    commitTemplateUpdate((prev) => {
      if (mode === 'mobile') {
        const baseEls = prev.mobileElements ?? prev.elements;
        return {
          ...prev,
          mobileCustomHtmlOverride: undefined,
          mobileEdited: true,
          mobileElements: baseEls.map((el) => (el.id === id ? { ...el, ...patch } : el)),
        };
      }
      return {
        ...prev,
        customHtmlOverride: undefined,
        elements: prev.elements.map((el) => (el.id === id ? { ...el, ...patch } : el)),
      };
    }, coalesceKey);
  };

  const patchLiveSelected = (patch: {
    text?: string;
    segmentIndex?: number;
    segmentText?: string;
    replaceEmoji?: { from: string; to: string };
    replaceIconEmoji?: string;
    iconColor?: string;
    deleteIconAndPhrase?: boolean;
    removeWord?: string;
    fontSize?: number;
    boxWidth?: number;
    boxPadding?: string;
    singleLine?: boolean;
    iconSize?: number;
    offsetX?: number;
    offsetY?: number;
    resetTransform?: boolean;
    href?: string;
    src?: string;
    alt?: string;
    videoUrl?: string;
    videoThumb?: string;
    videoWidth?: number;
    videoRatio?: string;
    color?: string;
    bgColor?: string;
    clearTextShadow?: boolean;
    restoreStyle?: boolean;
    hidden?: boolean;
  }) => {
    if (!isLive || !activeRawHtml || !selectedLiveEl) return;
    const isTypingPatch =
      patch.text !== undefined ||
      patch.segmentText !== undefined ||
      patch.href !== undefined ||
      patch.alt !== undefined;
    const isTransformCoalesce =
      patch.fontSize !== undefined ||
      patch.boxWidth !== undefined ||
      patch.videoWidth !== undefined ||
      patch.boxPadding !== undefined ||
      patch.iconSize !== undefined ||
      patch.offsetX !== undefined ||
      patch.offsetY !== undefined;
    const coalesceKey = isTypingPatch
      ? `live:${selectedLiveEl.id}:${patch.segmentIndex ?? 'main'}:${patch.href !== undefined ? 'href' : patch.alt !== undefined ? 'alt' : 'txt'}`
      : isTransformCoalesce
        ? `live:${selectedLiveEl.id}:${patch.fontSize !== undefined || patch.boxWidth !== undefined || patch.videoWidth !== undefined ? 'fs' : patch.iconSize !== undefined ? 'is' : 'pos'}`
        : undefined;

    canvasRef.current?.patchElement(selectedLiveEl.id, patch);
    const nextHtml = applyPatchToLiveHtml(activeRawHtml, selectedLiveEl.id, patch);
    commitLiveHtml(nextHtml, coalesceKey);
    if (patch.deleteIconAndPhrase) {
      setSelectedLiveEl(null);
      return;
    }
    setSelectedLiveEl((prev) => {
      if (!prev) return null;
      if (patch.resetTransform) {
        return {
          ...prev,
          offsetX: 0,
          offsetY: 0,
          fontSize: undefined,
          boxWidth: undefined,
          videoWidth: undefined,
          videoRatio: undefined,
          boxPadding: undefined,
          singleLine: false,
          iconSize: undefined,
        };
      }
      if (patch.videoUrl !== undefined) {
        const parsed = parseVideoUrl(patch.videoUrl);
        if (parsed) {
          return {
            ...prev,
            videoUrl: parsed.originalUrl,
            videoEmbedUrl: parsed.embedUrl,
            videoProvider: parsed.provider,
            videoThumb: parsed.thumbUrl || '',
          };
        }
        return { ...prev, videoUrl: patch.videoUrl };
      }
      if (patch.replaceIconEmoji !== undefined) {
        return {
          ...prev,
          tag: 'span',
          iconTag: 'span',
          isIcon: true,
          text: patch.replaceIconEmoji,
          emojis: extractEmojisFromText(patch.replaceIconEmoji),
        };
      }
      if (patch.iconColor !== undefined) {
        return { ...prev, color: patch.iconColor };
      }
      if (patch.removeWord) {
        const target = patch.removeWord.trim();
        const applyRem = (val: string) =>
          val.split(target).join('').replace(/ {2,}/g, ' ').trim();
        const nextText = applyRem(prev.text);
        const nextSegments = prev.segments?.map((seg) => ({
          ...seg,
          text: applyRem(seg.text),
        }));
        return {
          ...prev,
          text: nextText,
          segments: nextSegments,
          emojis: extractEmojisFromText(nextText),
          boxWidth: undefined,
        };
      }
      if (patch.replaceEmoji) {
        const { from, to } = patch.replaceEmoji;
        const applyRep = (val: string) => {
          let next = val.split(from).join(to);
          if (!to) next = next.replace(/ {2,}/g, ' ').trim();
          return next;
        };
        const nextText = applyRep(prev.text);
        const nextSegments = prev.segments?.map((seg) => ({
          ...seg,
          text: applyRep(seg.text),
        }));
        return {
          ...prev,
          text: nextText,
          segments: nextSegments,
          emojis: extractEmojisFromText(nextText),
          boxWidth: undefined,
        };
      }
      if (patch.segmentIndex !== undefined && patch.segmentText !== undefined && prev.segments) {
        const nextSegments = prev.segments.map((seg) =>
          seg.index === patch.segmentIndex ? { ...seg, text: patch.segmentText! } : seg,
        );
        const joinedText = nextSegments.map((s) => s.text).join(' ');
        return {
          ...prev,
          segments: nextSegments,
          text: joinedText,
          emojis: extractEmojisFromText(joinedText),
          boxWidth: undefined,
        };
      }
      if (patch.text !== undefined) {
        return {
          ...prev,
          ...patch,
          emojis: extractEmojisFromText(patch.text),
          boxWidth: undefined,
        };
      }
      return { ...prev, ...patch };
    });
  };

  const handleApplyVideoUrl = () => {
    if (!selectedLiveEl?.isVideo) return;
    const raw = getIframeHtmlExtract(videoUrlInput);
    const parsed = raw ? parseVideoUrl(raw) : null;
    if (!parsed) {
      showFeedback('Cole um link válido de vídeo (YouTube, Vimeo, Wistia, Loom, Dailymotion, PandaVideo, VTurb ou MP4).');
      return;
    }
    if (playingInlineVideoId === selectedLiveEl.id) {
      canvasRef.current?.stopInlineVideo();
    }
    patchLiveSelected({ videoUrl: parsed.originalUrl });
    setSelectedLiveEl((prev) =>
      prev
        ? {
            ...prev,
            isVideo: true,
            videoUrl: parsed.originalUrl,
            videoEmbedUrl: parsed.embedUrl,
            videoProvider: parsed.provider,
            videoThumb: prev.videoThumb || parsed.thumbUrl || undefined,
          }
        : null,
    );
    setVideoUrlInput(parsed.originalUrl);
    if (!videoThumbInput.trim() && parsed.thumbUrl) {
      setVideoThumbInput(parsed.thumbUrl);
    }
    showFeedback(`Vídeo atualizado (${getVideoProviderLabel(parsed.provider)}).`);
  };

  const handleApplyVideoThumb = () => {
    if (!selectedLiveEl?.isVideo) return;
    const cleaned = videoThumbInput.trim();
    if (cleaned && !isSafeHttpUrl(cleaned)) {
      showFeedback('Use uma URL de capa válida começando com https://');
      return;
    }
    patchLiveSelected({ videoThumb: cleaned });
    showFeedback(cleaned ? 'Capa do vídeo atualizada.' : 'Capa automática restaurada.');
  };

  const handleToggleInlineVideo = (vidId: string, hasUrl = true) => {
    if (!vidId) return;
    if (playingInlineVideoId === vidId) {
      canvasRef.current?.stopInlineVideo();
      return;
    }
    if (!hasUrl) {
      showFeedback('Adicione um link de vídeo antes de assistir.');
      return;
    }
    canvasRef.current?.playVideoInline(vidId);
  };

  const handleOpenSelectedVideoPreview = () => {
    if (!selectedLiveEl?.isVideo) return;
    const url = selectedLiveEl.videoUrl || selectedLiveEl.videoEmbedUrl || '';
    handleToggleInlineVideo(selectedLiveEl.id, Boolean(url));
  };

  const handleBulkReplaceCheckouts = () => {
    const cleaned = bulkCheckoutUrl.trim();
    if (!cleaned) {
      showFeedback('Cole o novo link de checkout antes de aplicar.');
      return;
    }
    const finalUrl = sanitizeHref(cleaned);
    const provider = detectCheckoutProvider(finalUrl);

    if (isLive && activeRawHtml) {
      const targetIds = liveButtons.map((b) => b.id);
      if (targetIds.length === 0) {
        showFeedback('Nenhum botão ou link encontrado nesta página.');
        return;
      }
      canvasRef.current?.bulkUpdateHref(targetIds, finalUrl);
      const nextHtml = replaceAllCheckoutsInLiveHtml(activeRawHtml, targetIds, finalUrl);
      commitLiveHtml(nextHtml);
      setBulkCheckoutUrl('');
      showFeedback(
        `${targetIds.length} botão(ões) e link(s) atualizados (${deviceMode === 'mobile' ? 'celular' : 'computador'}) para ${provider}.`,
      );
      return;
    }

    commitTemplateUpdate((prev) => {
      if (deviceModeRef.current === 'mobile') {
        const baseEls = prev.mobileElements ?? prev.elements;
        return {
          ...prev,
          mobileCustomHtmlOverride: undefined,
          mobileEdited: true,
          mobileElements: baseEls.map((el) =>
            el.isCheckout || el.kind === 'button' ? { ...el, href: finalUrl, provider } : el,
          ),
        };
      }
      return {
        ...prev,
        customHtmlOverride: undefined,
        elements: prev.elements.map((el) =>
          el.isCheckout || el.kind === 'button' ? { ...el, href: finalUrl, provider } : el,
        ),
      };
    });
    setBulkCheckoutUrl('');
    showFeedback(`Todos os botões atualizados para ${provider}.`);
  };

  const handleOpenIndividualCheckout = (btn: ExtractedButton) => {
    setEditingCheckoutId(btn.id);
    setIndividualCheckoutUrl(btn.href === '#' ? '' : btn.href);
    setIndividualCheckoutText(btn.text);
    setHighlightedCheckoutId(btn.id);
    if (isLive) {
      canvasRef.current?.highlightElement(btn.id);
    }
  };

  const handleSaveIndividualCheckout = (id: string) => {
    const cleanedUrl = individualCheckoutUrl.trim();
    const finalUrl = cleanedUrl ? sanitizeHref(cleanedUrl) : '#';
    const provider = detectCheckoutProvider(finalUrl);

    if (isLive && activeRawHtml) {
      const patch = {
        href: finalUrl,
        text: individualCheckoutText.trim() || undefined,
      };
      canvasRef.current?.patchElement(id, patch);
      const nextHtml = applyPatchToLiveHtml(activeRawHtml, id, patch);
      commitLiveHtml(nextHtml);
      setEditingCheckoutId(null);
      showFeedback(
        `Botão atualizado (${deviceMode === 'mobile' ? 'celular' : 'computador'}) para ${provider}.`,
      );
      return;
    }

    updateTemplateElement(id, {
      href: finalUrl,
      provider,
      ...(individualCheckoutText.trim() ? { content: individualCheckoutText.trim() } : {}),
    });
    setEditingCheckoutId(null);
    showFeedback(`Link atualizado para ${provider}.`);
  };

  const handleFindAndReplace = () => {
    const from = findValue.trim();
    if (!from) {
      showFeedback('Digite o texto ou link atual que deseja localizar.');
      return;
    }

    if (isLive && activeRawHtml) {
      const { html: nextHtml, count } = findAndReplaceInLiveHtml(activeRawHtml, from, replaceValue);
      if (count > 0) {
        canvasRef.current?.findReplace(from, replaceValue);
        commitLiveHtml(nextHtml);
        showFeedback(`${count} ocorrência(s) substituída(s) no layout de ${deviceMode === 'mobile' ? 'celular' : 'computador'}.`);
        setFindValue('');
        setReplaceValue('');
      } else {
        showFeedback('Nenhuma ocorrência encontrada para esse termo.');
      }
      return;
    }

    let replacements = 0;
    commitTemplateUpdate((prev) => {
      const isMobileMode = deviceModeRef.current === 'mobile';
      const sourceEls = isMobileMode ? (prev.mobileElements ?? prev.elements) : prev.elements;
      const mapped = sourceEls.map((el) => {
        let nextContent = el.content;
        let nextHref = el.href;
        let nextProvider = el.provider;

        if (nextContent.includes(from)) {
          nextContent = nextContent.split(from).join(replaceValue);
          replacements += 1;
        }
        if (nextHref && nextHref.includes(from)) {
          nextHref = nextHref.split(from).join(replaceValue);
          nextProvider = detectCheckoutProvider(nextHref);
          replacements += 1;
        }
        return { ...el, content: nextContent, href: nextHref, provider: nextProvider };
      });
      if (isMobileMode) {
        return {
          ...prev,
          mobileCustomHtmlOverride: undefined,
          mobileEdited: true,
          mobileElements: mapped,
        };
      }
      return {
        ...prev,
        customHtmlOverride: undefined,
        elements: mapped,
      };
    });

    if (replacements > 0) {
      showFeedback(`${replacements} ocorrência(s) substituída(s).`);
      setFindValue('');
      setReplaceValue('');
    } else {
      showFeedback('Nenhuma ocorrência encontrada para esse termo.');
    }
  };

  const handleSelectedImageUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result !== 'string') return;
      const dataUrl = reader.result;
      if (isLive && selectedLiveEl) {
        let dims: OriginalImageDimensions | null = null;
        if (selectedLiveEl.imgWidth && selectedLiveEl.imgHeight) {
          dims = {
            width: selectedLiveEl.imgWidth,
            height: selectedLiveEl.imgHeight,
            naturalWidth: selectedLiveEl.imgNaturalWidth,
            naturalHeight: selectedLiveEl.imgNaturalHeight,
          };
        } else if (selectedLiveEl.imgNaturalWidth && selectedLiveEl.imgNaturalHeight) {
          dims = {
            width: selectedLiveEl.imgNaturalWidth,
            height: selectedLiveEl.imgNaturalHeight,
            naturalWidth: selectedLiveEl.imgNaturalWidth,
            naturalHeight: selectedLiveEl.imgNaturalHeight,
          };
        } else {
          dims = await probeImageDimensions(selectedLiveEl.src);
        }
        setPendingCrop({
          target: 'live-selected',
          targetId: selectedLiveEl.id,
          sourceUrl: dataUrl,
          sourceMime: file.type,
          originalDims: dims,
          label: selectedLiveEl.alt || file.name,
        });
      } else if (selectedTemplateElement) {
        const dims = await probeImageDimensions(selectedTemplateElement.imageUrl);
        setPendingCrop({
          target: 'template',
          targetId: selectedTemplateElement.id,
          sourceUrl: dataUrl,
          sourceMime: file.type,
          originalDims: dims,
          label: selectedTemplateElement.label || file.name,
        });
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleOpenCropForCurrentLiveImage = async () => {
    if (!selectedLiveEl || !selectedLiveEl.src) return;
    let dims: OriginalImageDimensions | null = null;
    if (selectedLiveEl.imgWidth && selectedLiveEl.imgHeight) {
      dims = {
        width: selectedLiveEl.imgWidth,
        height: selectedLiveEl.imgHeight,
        naturalWidth: selectedLiveEl.imgNaturalWidth,
        naturalHeight: selectedLiveEl.imgNaturalHeight,
      };
    } else {
      dims = await probeImageDimensions(selectedLiveEl.src);
    }
    setPendingCrop({
      target: 'live-selected',
      targetId: selectedLiveEl.id,
      sourceUrl: selectedLiveEl.src,
      originalDims: dims,
      label: selectedLiveEl.alt || 'Imagem selecionada',
    });
  };

  const handleGalleryImageUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !uploadingImageId || !activeRawHtml) return;
    const targetId = uploadingImageId;
    const targetMeta = liveImages.find((img) => img.id === targetId);
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result !== 'string') return;
      const dataUrl = reader.result;
      let dims: OriginalImageDimensions | null = null;
      if (
        selectedLiveEl &&
        selectedLiveEl.id === targetId &&
        selectedLiveEl.imgWidth &&
        selectedLiveEl.imgHeight
      ) {
        dims = {
          width: selectedLiveEl.imgWidth,
          height: selectedLiveEl.imgHeight,
          naturalWidth: selectedLiveEl.imgNaturalWidth,
          naturalHeight: selectedLiveEl.imgNaturalHeight,
        };
      } else {
        dims = await probeImageDimensions(targetMeta?.src);
      }
      setUploadingImageId(null);
      setPendingCrop({
        target: 'gallery',
        targetId,
        sourceUrl: dataUrl,
        sourceMime: file.type,
        originalDims: dims,
        label: targetMeta?.alt || file.name,
      });
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleApplyCroppedImage = (result: ImageCropResult) => {
    if (!pendingCrop) return;
    const { target, targetId } = pendingCrop;
    setPendingCrop(null);

    if (target === 'live-selected' && isLive && selectedLiveEl) {
      patchLiveSelected({ src: result.dataUrl });
      setSelectedLiveEl((prev) =>
        prev
          ? {
              ...prev,
              src: result.dataUrl,
              imgNaturalWidth: result.width || prev.imgNaturalWidth,
              imgNaturalHeight: result.height || prev.imgNaturalHeight,
            }
          : prev,
      );
      showFeedback('Imagem ajustada e aplicada na página.');
    } else if (target === 'gallery' && targetId && activeRawHtml) {
      canvasRef.current?.patchElement(targetId, { src: result.dataUrl });
      const nextHtml = applyPatchToLiveHtml(activeRawHtml, targetId, {
        src: result.dataUrl,
      });
      commitLiveHtml(nextHtml);
      setSelectedLiveEl((prev) =>
        prev && prev.id === targetId
          ? {
              ...prev,
              src: result.dataUrl,
              imgNaturalWidth: result.width || prev.imgNaturalWidth,
              imgNaturalHeight: result.height || prev.imgNaturalHeight,
            }
          : prev,
      );
      showFeedback('Imagem ajustada e pronta para exportar no ZIP.');
    } else if (target === 'template' && targetId) {
      updateTemplateElement(targetId, { imageUrl: result.dataUrl });
      showFeedback('Imagem ajustada e atualizada na prévia.');
    }
  };

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(codeBuffer);
      setCopiedCode(true);
      showFeedback('Código HTML copiado para a área de transferência.');
      window.setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      showFeedback('Não foi possível copiar automaticamente.');
    }
  };

  const handleApplyCodeOverride = () => {
    const mode = deviceModeRef.current;
    commitTemplateUpdate((prev) =>
      mode === 'mobile'
        ? { ...prev, mobileCustomHtmlOverride: codeBuffer, mobileEdited: true }
        : { ...prev, customHtmlOverride: codeBuffer },
    );
    showFeedback(
      `HTML personalizado aplicado na versão de ${mode === 'mobile' ? 'celular' : 'computador'}.`,
    );
  };

  const handleResetCodeOverride = () => {
    const mode = deviceModeRef.current;
    commitTemplateUpdate((prev) =>
      mode === 'mobile'
        ? { ...prev, mobileCustomHtmlOverride: undefined }
        : { ...prev, customHtmlOverride: undefined },
    );
    showFeedback('Código restaurado.');
  };

  const handleExportZip = async () => {
    setIsExportingZip(true);
    try {
      await downloadZipPackage(page);
      showFeedback('ZIP baixado! Extraia e suba no seu domínio próprio.');
    } finally {
      setIsExportingZip(false);
    }
  };

  const handleExportHtml = () => {
    downloadHtmlFile(page, deviceMode);
    showFeedback(
      deviceMode === 'mobile'
        ? 'Arquivo HTML da versão celular baixado.'
        : 'Arquivo index.html baixado.',
    );
  };

  const handleSelectLiveFromIframe = useCallback(
    (payload: SelectedLiveElement) => {
      if (editorTab === 'checkouts') {
        if (!payload.isLinkOrButton) return;
        setHighlightedCheckoutId(payload.id);
        setEditingCheckoutId(payload.id);
        setIndividualCheckoutUrl(payload.href && payload.href !== '#' ? payload.href : '');
        setIndividualCheckoutText(payload.text);
        if (
          detectedCheckoutButtons.length > 0 &&
          !detectedCheckoutButtons.some((b) => b.id === payload.id)
        ) {
          setLinkFilter('all');
        }
        return;
      }

      setSelectedLiveEl(payload);
      setHighlightedCheckoutId(payload.id);
    },
    [editorTab, detectedCheckoutButtons],
  );

  const handleSyncEmptyAccordions = useCallback(
    async (openControlsId?: string, silent = false) => {
      const current = pageRef.current;
      const targetUrl = current.finalUrl || current.sourceUrl;
      if (
        syncingFaqsRef.current ||
        current.mode !== 'live' ||
        !current.rawHtml ||
        !/^https?:\/\//i.test(targetUrl)
      ) {
        return;
      }

      syncingFaqsRef.current = true;
      if (!silent) {
        showFeedback('Carregando respostas das perguntas frequentes...');
      }

      try {
        const res = await fetch('/api/clone', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: targetUrl }),
        });
        const data = (await res.json()) as { html?: string };
        if (!res.ok || !data.html) {
          if (!silent) showFeedback('Não foi possível carregar as respostas do site original.');
          return;
        }

        const latest = pageRef.current;
        if (latest.id !== current.id || !latest.rawHtml) return;

        const merged = mergeAccordionAnswersIntoLiveHtml(latest.rawHtml, data.html);
        if (merged.filledCount > 0) {
          const { buttons, images } = extractLiveButtonsAndImages(merged.html);
          const videos = extractLiveVideos(merged.html);
          canvasRef.current?.fillAccordions(merged.filledById, openControlsId);
          onUpdatePage({
            ...latest,
            rawHtml: merged.html,
            buttons,
            images,
            videos,
            updatedAt: new Date().toISOString(),
          });
          if (!silent) {
            showFeedback('Respostas carregadas! Clique na seta novamente para fechar.');
          }
        } else if (!silent) {
          showFeedback('Este site não possui texto adicional nesta caixa.');
        }
      } catch {
        if (!silent) showFeedback('Erro ao buscar respostas do site original.');
      } finally {
        syncingFaqsRef.current = false;
      }
    },
    [onUpdatePage, showFeedback],
  );

  // Silently hydrate empty FAQ panels on previously saved pages (preserving all user edits)
  useEffect(() => {
    if (!isLive || !page.rawHtml) return;
    if (autoCheckedFaqsPageIdRef.current === page.id) return;
    if (!/^https?:\/\//i.test(page.finalUrl || page.sourceUrl)) return;
    autoCheckedFaqsPageIdRef.current = page.id;
    if (hasEmptyAccordionPanels(page.rawHtml)) {
      void handleSyncEmptyAccordions(undefined, true);
    }
  }, [isLive, page.id, page.rawHtml, page.finalUrl, page.sourceUrl, handleSyncEmptyAccordions]);

  const switchEditorTab = useCallback((nextTab: EditorTab) => {
    setEditorTab(nextTab);
    if (nextTab !== 'visual') {
      setSelectedLiveEl(null);
      setSelectedElementId(null);
      setHighlightedCheckoutId(null);
      setEditingCheckoutId(null);
      canvasRef.current?.clearSelection();
    }
  }, []);

  const switchDeviceMode = useCallback((nextMode: DeviceMode) => {
    if (nextMode === deviceModeRef.current) return;
    setSelectedLiveEl(null);
    setSelectedElementId(null);
    setHighlightedCheckoutId(null);
    setEditingCheckoutId(null);
    setDeviceMode(nextMode);
  }, []);

  const applyDeviceSnapshot = (current: ClonedPage, snapshot: ClonedPage, mode: DeviceMode): ClonedPage => {
    if (mode === 'mobile') {
      return {
        ...current,
        mobileRawHtml: snapshot.mobileRawHtml,
        mobileCustomHtmlOverride: snapshot.mobileCustomHtmlOverride,
        mobileEdited: snapshot.mobileEdited,
        mobileButtons: snapshot.mobileButtons,
        mobileImages: snapshot.mobileImages,
        mobileVideos: snapshot.mobileVideos,
        mobileSections: snapshot.mobileSections,
        mobileElements: snapshot.mobileElements,
        updatedAt: new Date().toISOString(),
      };
    }
    return {
      ...current,
      rawHtml: snapshot.rawHtml,
      customHtmlOverride: snapshot.customHtmlOverride,
      buttons: snapshot.buttons,
      images: snapshot.images,
      videos: snapshot.videos,
      sections: snapshot.sections,
      elements: snapshot.elements,
      updatedAt: new Date().toISOString(),
    };
  };

  const handleUndo = useCallback(() => {
    const mode = deviceModeRef.current;
    const modePast = pastByDevice[mode];
    if (modePast.length === 0) return;
    const previous = modePast[modePast.length - 1];
    const current = pageRef.current;
    setPastByDevice((prev) => ({ ...prev, [mode]: prev[mode].slice(0, -1) }));
    setFutureByDevice((prev) => ({
      ...prev,
      [mode]: [current, ...prev[mode]].slice(0, 40),
    }));
    lastHistoryPushRef.current = { time: 0, key: '', mode };
    const restored = applyDeviceSnapshot(current, previous, mode);
    onUpdatePage(restored);

    const restoredHtml =
      mode === 'mobile' ? (restored.mobileRawHtml ?? restored.rawHtml) : restored.rawHtml;
    if (restored.mode === 'live' && restoredHtml) {
      canvasRef.current?.restoreHtml(restoredHtml, selectedLiveEl?.id || highlightedCheckoutId);
    }
    showFeedback('Alteração desfeita.');
  }, [pastByDevice, onUpdatePage, selectedLiveEl?.id, highlightedCheckoutId, showFeedback]);

  const handleRedo = useCallback(() => {
    const mode = deviceModeRef.current;
    const modeFuture = futureByDevice[mode];
    if (modeFuture.length === 0) return;
    const next = modeFuture[0];
    const current = pageRef.current;
    setFutureByDevice((prev) => ({ ...prev, [mode]: prev[mode].slice(1) }));
    setPastByDevice((prev) => ({
      ...prev,
      [mode]: [...prev[mode], current].slice(-40),
    }));
    lastHistoryPushRef.current = { time: 0, key: '', mode };
    const restored = applyDeviceSnapshot(current, next, mode);
    onUpdatePage(restored);

    const restoredHtml =
      mode === 'mobile' ? (restored.mobileRawHtml ?? restored.rawHtml) : restored.rawHtml;
    if (restored.mode === 'live' && restoredHtml) {
      canvasRef.current?.restoreHtml(restoredHtml, selectedLiveEl?.id || highlightedCheckoutId);
    }
    showFeedback('Alteração refeita.');
  }, [futureByDevice, onUpdatePage, selectedLiveEl?.id, highlightedCheckoutId, showFeedback]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInputFocused =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable;
      if (isInputFocused) return;

      const isMod = e.ctrlKey || e.metaKey;
      if (!isMod) return;

      if (e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if ((e.key.toLowerCase() === 'z' && e.shiftKey) || e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, handleRedo]);

  return (
    <div className="h-screen flex flex-col bg-white text-[#0A0A0A] overflow-hidden">
      {/* Topbar fixa do Editor */}
      <header className="h-14 shrink-0 px-3 sm:px-5 border-b border-[#E5E5E5] bg-white flex items-center justify-between gap-3 z-30">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <button
            type="button"
            onClick={onBackToWorkspace}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#E5E5E5] bg-white text-xs font-medium text-[#0A0A0A] hover:bg-[#F5F5F5] transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Workspace</span>
          </button>

          {/* Desfazer / Refazer */}
          <div
            className="inline-flex items-center rounded-lg border border-[#E5E5E5] bg-white overflow-hidden shrink-0"
            role="group"
            aria-label="Histórico de edições"
          >
            <button
              type="button"
              onClick={handleUndo}
              disabled={past.length === 0}
              title="Desfazer (Ctrl+Z)"
              aria-label="Desfazer"
              className="w-8 h-8 inline-flex items-center justify-center text-[#0A0A0A] hover:bg-[#F5F5F5] disabled:text-[#C4C4C4] disabled:hover:bg-transparent disabled:cursor-not-allowed transition-colors"
            >
              <Undo2 className="w-3.5 h-3.5" strokeWidth={2} />
            </button>
            <span className="w-px h-4 bg-[#E5E5E5]" aria-hidden="true" />
            <button
              type="button"
              onClick={handleRedo}
              disabled={future.length === 0}
              title="Refazer (Ctrl+Y)"
              aria-label="Refazer"
              className="w-8 h-8 inline-flex items-center justify-center text-[#0A0A0A] hover:bg-[#F5F5F5] disabled:text-[#C4C4C4] disabled:hover:bg-transparent disabled:cursor-not-allowed transition-colors"
            >
              <Redo2 className="w-3.5 h-3.5" strokeWidth={2} />
            </button>
          </div>

          <div className="min-w-0 hidden md:block">
            <h1 className="font-display font-bold text-sm text-[#0A0A0A] truncate max-w-[240px]">
              {page.title}
            </h1>
            <p className="text-[11px] font-mono text-[#737373] truncate max-w-[240px]">
              {page.domain} · {isLive ? 'Site original' : 'Modelo demo'}
            </p>
          </div>
        </div>

        {/* Alternador Desktop / Mobile */}
        <div
          className="inline-flex items-end gap-1 p-1 rounded-lg bg-[#F5F5F5] border border-[#E5E5E5] shrink-0"
          role="group"
          aria-label="Modo de visualização"
        >
          <button
            type="button"
            onClick={() => switchDeviceMode('desktop')}
            className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
              deviceMode === 'desktop'
                ? 'bg-[#0A0A0A] text-white'
                : 'text-[#525252] hover:text-[#0A0A0A]'
            }`}
          >
            <Monitor className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Desktop</span>
          </button>

          <div className="flex flex-col items-center">
            {!page.mobileEdited && (
              <span
                className="mb-0.5 px-1.5 py-[1px] rounded text-[9px] font-bold uppercase tracking-wide bg-amber-100 text-amber-900 border border-amber-300/80 whitespace-nowrap leading-none"
                title="Edite também a versão mobile para evitar botões e textos desconfigurados no celular"
              >
                Edição necessária
              </span>
            )}
            <button
              type="button"
              onClick={() => switchDeviceMode('mobile')}
              className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                deviceMode === 'mobile'
                  ? 'bg-[#0A0A0A] text-white'
                  : 'text-[#525252] hover:text-[#0A0A0A]'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Mobile</span>
            </button>
          </div>
        </div>

        {/* Ações diretas de Exportação: HTML e Baixar ZIP */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleExportHtml}
            className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#E5E5E5] bg-white text-[#0A0A0A] text-xs font-medium hover:bg-[#F5F5F5] transition-colors whitespace-nowrap"
            title="Baixar arquivo HTML único"
          >
            <FileCode2 className="w-3.5 h-3.5" />
            <span>HTML</span>
          </button>

          <button
            type="button"
            onClick={() => void handleExportZip()}
            disabled={isExportingZip}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#0A0A0A] text-white text-xs font-semibold hover:bg-[#171717] disabled:opacity-70 transition-colors whitespace-nowrap"
          >
            {isExportingZip ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <FileArchive className="w-3.5 h-3.5" />
            )}
            <span>{isExportingZip ? 'Gerando ZIP...' : 'Baixar ZIP'}</span>
          </button>
        </div>
      </header>

      {/* Split Workspace */}
      <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
        {/* Painel Lateral Esquerdo (3 Abas) */}
        <aside className="w-full lg:w-[390px] xl:w-[410px] shrink-0 border-b lg:border-b-0 lg:border-r border-[#E5E5E5] bg-white flex flex-col max-h-[46vh] lg:max-h-none min-h-0">
          {/* Abas */}
          <div className="p-3 border-b border-[#E5E5E5] bg-[#FAFAFA] shrink-0">
            <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[#EFEFEF]">
              <button
                type="button"
                onClick={() => switchEditorTab('checkouts')}
                className={`inline-flex items-center justify-center gap-1.5 py-2 px-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                  editorTab === 'checkouts'
                    ? 'bg-[#0A0A0A] text-white'
                    : 'text-[#525252] hover:text-[#0A0A0A]'
                }`}
              >
                <Link2 className="w-3.5 h-3.5" />
                <span>Checkouts</span>
              </button>
              <button
                type="button"
                onClick={() => switchEditorTab('visual')}
                className={`inline-flex items-center justify-center gap-1.5 py-2 px-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                  editorTab === 'visual'
                    ? 'bg-[#0A0A0A] text-white'
                    : 'text-[#525252] hover:text-[#0A0A0A]'
                }`}
              >
                <Paintbrush className="w-3.5 h-3.5" />
                <span>Visual</span>
              </button>
              <button
                type="button"
                onClick={() => switchEditorTab('code')}
                className={`inline-flex items-center justify-center gap-1.5 py-2 px-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                  editorTab === 'code'
                    ? 'bg-[#0A0A0A] text-white'
                    : 'text-[#525252] hover:text-[#0A0A0A]'
                }`}
              >
                <Code2 className="w-3.5 h-3.5" />
                <span>Código</span>
              </button>
            </div>
          </div>

          {/* Avisos se houver */}
          {page.warnings && page.warnings.length > 0 && (
            <div className="px-4 py-2.5 bg-[#FAFAFA] border-b border-[#E5E5E5] flex items-start gap-2 text-[11px] text-[#525252] shrink-0">
              <AlertTriangle className="w-3.5 h-3.5 text-[#0A0A0A] shrink-0 mt-0.5" />
              <span>{page.warnings[0]}</span>
            </div>
          )}

          {/* Conteúdo rolável */}
          <div className="flex-1 overflow-y-auto p-4 space-y-5">
            {editorTab === 'checkouts' && (
              <>
                <div className="p-4 rounded-xl border border-[#0A0A0A] bg-[#FAFAFA] space-y-3">
                  <div className="space-y-1">
                    <h2 className="font-display font-bold text-sm text-[#0A0A0A] tabular-nums">
                      Trocar todos os botões ({isLive ? liveButtons.length : detectedCheckoutButtons.length}{' '}
                      encontrados)
                    </h2>
                    <p className="text-xs text-[#525252] leading-relaxed">
                      Cole o seu novo link de checkout para atualizar todos os botões e links da
                      página de uma vez. Depois, você pode ajustar qualquer botão individualmente
                      abaixo.
                    </p>
                  </div>

                  <input
                    type="text"
                    value={bulkCheckoutUrl}
                    onChange={(e) => setBulkCheckoutUrl(e.target.value)}
                    placeholder="https://pay.seucheckout.com.br/seu-produto"
                    className="w-full h-10 px-3 rounded-lg border border-[#D4D4D4] bg-white text-xs font-mono text-[#0A0A0A] placeholder:text-[#A3A3A3] focus:border-[#0A0A0A]"
                  />

                  <button
                    type="button"
                    onClick={handleBulkReplaceCheckouts}
                    className="w-full h-10 inline-flex items-center justify-center gap-2 rounded-lg bg-[#0A0A0A] text-white text-xs font-semibold hover:bg-[#171717] transition-colors"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Trocar todos os botões</span>
                  </button>
                </div>

                {/* Filtro Checkouts vs Todos os botões */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-[#0A0A0A]">
                      Botões e links na página
                    </h3>

                    {isLive && (
                      <div className="inline-flex items-center p-0.5 rounded-md bg-[#F5F5F5] border border-[#E5E5E5] text-[10px] font-medium">
                        <button
                          type="button"
                          onClick={() => setLinkFilter('checkouts')}
                          className={`px-2 py-1 rounded transition-colors ${
                            linkFilter === 'checkouts'
                              ? 'bg-[#0A0A0A] text-white'
                              : 'text-[#525252] hover:text-[#0A0A0A]'
                          }`}
                        >
                          Checkouts ({detectedCheckoutButtons.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setLinkFilter('all')}
                          className={`px-2 py-1 rounded transition-colors ${
                            linkFilter === 'all'
                              ? 'bg-[#0A0A0A] text-white'
                              : 'text-[#525252] hover:text-[#0A0A0A]'
                          }`}
                        >
                          Todos ({liveButtons.length})
                        </button>
                      </div>
                    )}
                  </div>

                  {displayedLinks.length === 0 ? (
                    <p className="text-xs text-[#525252] p-4 rounded-lg border border-[#E5E5E5] bg-[#FAFAFA]">
                      Nenhum link encontrado nesta página.
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {displayedLinks.slice(0, 80).map((btn) => {
                        const isHighlighted = highlightedCheckoutId === btn.id;
                        const isEditing = editingCheckoutId === btn.id;

                        return (
                          <div
                            key={btn.id}
                            className={`p-3.5 rounded-xl border transition-colors space-y-2.5 ${
                              isHighlighted
                                ? 'border-[#0A0A0A] bg-[#FAFAFA]'
                                : 'border-[#E5E5E5] bg-white hover:border-[#A3A3A3]'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0 space-y-0.5">
                                <p className="text-[11px] font-semibold text-[#525252]">
                                  {btn.provider} · {btn.tag.toUpperCase()}
                                </p>
                                <p className="text-xs font-bold text-[#0A0A0A] truncate">
                                  &ldquo;{btn.text}&rdquo;
                                </p>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => handleOpenIndividualCheckout(btn)}
                                  className="px-2 py-1 rounded-md border border-[#E5E5E5] bg-white text-[11px] font-medium text-[#525252] hover:text-[#0A0A0A] hover:border-[#0A0A0A] transition-colors whitespace-nowrap"
                                >
                                  Selecionar
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleOpenIndividualCheckout(btn)}
                                  className="px-2 py-1 rounded-md bg-[#0A0A0A] text-white text-[11px] font-medium hover:bg-[#171717] transition-colors whitespace-nowrap"
                                >
                                  Trocar este
                                </button>
                              </div>
                            </div>

                            {!isEditing && (
                              <p className="text-[11px] font-mono text-[#525252] truncate bg-[#FAFAFA] border border-[#EFEFEF] rounded-md px-2.5 py-1.5">
                                {btn.href}
                              </p>
                            )}

                            {isEditing && (
                              <div className="pt-1 space-y-2">
                                <input
                                  type="text"
                                  value={individualCheckoutText}
                                  onChange={(e) => setIndividualCheckoutText(e.target.value)}
                                  placeholder="Texto do botão"
                                  className="w-full h-9 px-2.5 rounded-lg border border-[#D4D4D4] bg-white text-xs text-[#0A0A0A]"
                                />
                                <input
                                  type="text"
                                  value={individualCheckoutUrl}
                                  onChange={(e) => setIndividualCheckoutUrl(e.target.value)}
                                  placeholder="https://novo-checkout.com/link"
                                  className="w-full h-9 px-2.5 rounded-lg border border-[#0A0A0A] bg-white text-xs font-mono text-[#0A0A0A]"
                                  autoFocus
                                />
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => handleSaveIndividualCheckout(btn.id)}
                                    className="flex-1 h-8 rounded-lg bg-[#0A0A0A] text-white text-[11px] font-semibold hover:bg-[#171717]"
                                  >
                                    Salvar botão
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingCheckoutId(null)}
                                    className="h-8 px-3 rounded-lg border border-[#E5E5E5] text-[11px] font-medium text-[#525252] hover:text-[#0A0A0A]"
                                  >
                                    Cancelar
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Localizar e substituir */}
                <div className="pt-3 border-t border-[#E5E5E5] space-y-3">
                  <div className="flex items-center gap-2">
                    <Replace className="w-3.5 h-3.5 text-[#0A0A0A]" />
                    <h3 className="text-xs font-semibold text-[#0A0A0A]">
                      Localizar e substituir qualquer link ou texto
                    </h3>
                  </div>

                  <div className="space-y-2">
                    <input
                      type="text"
                      value={findValue}
                      onChange={(e) => setFindValue(e.target.value)}
                      placeholder="Texto ou link atual"
                      className="w-full h-9 px-3 rounded-lg border border-[#D4D4D4] bg-white text-xs text-[#0A0A0A] placeholder:text-[#A3A3A3] focus:border-[#0A0A0A]"
                    />
                    <input
                      type="text"
                      value={replaceValue}
                      onChange={(e) => setReplaceValue(e.target.value)}
                      placeholder="Substituir por"
                      className="w-full h-9 px-3 rounded-lg border border-[#D4D4D4] bg-white text-xs text-[#0A0A0A] placeholder:text-[#A3A3A3] focus:border-[#0A0A0A]"
                    />
                    <button
                      type="button"
                      onClick={handleFindAndReplace}
                      className="w-full h-9 rounded-lg border border-[#0A0A0A] bg-white text-[#0A0A0A] text-xs font-semibold hover:bg-[#0A0A0A] hover:text-white transition-colors"
                    >
                      Aplicar em toda a página
                    </button>
                  </div>
                </div>
              </>
            )}

            {editorTab === 'visual' && isLive && (
              <>
                {!selectedLiveEl ? (
                  <div className="p-5 rounded-xl border border-dashed border-[#D4D4D4] bg-[#FAFAFA] text-center space-y-2">
                    <Paintbrush className="w-5 h-5 mx-auto text-[#0A0A0A]" strokeWidth={1.75} />
                    <p className="text-xs font-semibold text-[#0A0A0A]">
                      Clique em qualquer elemento na prévia
                    </p>
                    <p className="text-xs text-[#525252] leading-relaxed">
                      Clique diretamente em títulos, perguntas do FAQ, botões, imagens ou vídeos do
                      site original à direita para editar em tempo real.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#E5E5E5]">
                      <div className="min-w-0">
                        <p className="text-[10px] font-semibold tracking-[0.12em] uppercase text-[#737373]">
                          {selectedLiveEl.isVideo
                            ? `Vídeo (${getVideoProviderLabel(selectedLiveEl.videoProvider)})`
                            : selectedLiveEl.isAccordion
                              ? 'Pergunta (FAQ)'
                              : `Elemento selecionado (${selectedLiveEl.tag})`}
                        </p>
                        <h2 className="font-display font-bold text-sm text-[#0A0A0A] truncate">
                          {selectedLiveEl.isVideo
                            ? selectedLiveEl.videoUrl || 'Vídeo da página'
                            : selectedLiveEl.isImage
                              ? selectedLiveEl.alt || 'Imagem'
                              : selectedLiveEl.text.slice(0, 42) || 'Elemento'}
                        </h2>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedLiveEl(null);
                          canvasRef.current?.clearSelection();
                        }}
                        className="text-xs text-[#525252] hover:text-[#0A0A0A] whitespace-nowrap"
                      >
                        Fechar
                      </button>
                    </div>

                    {selectedLiveEl.isAccordion && (
                      <button
                        type="button"
                        onClick={() => canvasRef.current?.toggleAccordion(selectedLiveEl.id)}
                        className="w-full h-9 inline-flex items-center justify-center gap-2 rounded-lg border border-[#0A0A0A] bg-[#FAFAFA] text-[#0A0A0A] text-xs font-semibold hover:bg-[#0A0A0A] hover:text-white transition-colors"
                      >
                        <ChevronDown
                          className={`w-3.5 h-3.5 transition-transform duration-200 ${
                            selectedLiveEl.accordionOpen ? 'rotate-180' : ''
                          }`}
                        />
                        <span>
                          {selectedLiveEl.accordionOpen
                            ? 'Fechar resposta (FAQ)'
                            : 'Abrir resposta (FAQ)'}
                        </span>
                      </button>
                    )}

                    {selectedLiveEl.isVideo && (
                      <div className="p-3.5 rounded-xl border border-[#0A0A0A] bg-[#FAFAFA] space-y-3">
                        <div className="relative w-full aspect-video rounded-lg overflow-hidden bg-[#0A0A0A] border border-[#E5E5E5]">
                          {selectedLiveEl.videoThumb && isSafeHttpUrl(selectedLiveEl.videoThumb) ? (
                            <img
                              src={selectedLiveEl.videoThumb}
                              alt="Capa do vídeo"
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-contain bg-[#0A0A0A] opacity-90"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-white/60">
                              <Film className="w-8 h-8" strokeWidth={1.5} />
                            </div>
                          )}
                          <button
                            type="button"
                            onClick={handleOpenSelectedVideoPreview}
                            className="absolute inset-0 flex items-center justify-center bg-black/25 hover:bg-black/35 transition-colors"
                            aria-label={playingInlineVideoId === selectedLiveEl.id ? 'Parar vídeo e editar' : 'Assistir vídeo na página'}
                          >
                            <span className="w-12 h-12 rounded-full bg-white text-[#0A0A0A] inline-flex items-center justify-center shadow-lg">
                              {playingInlineVideoId === selectedLiveEl.id ? (
                                <Square className="w-4 h-4 fill-current" />
                              ) : (
                                <Play className="w-5 h-5 fill-current ml-0.5" />
                              )}
                            </span>
                          </button>
                          <span className="absolute top-2 left-2 px-2 py-0.5 rounded bg-black/75 text-white text-[10px] font-semibold">
                            {getVideoProviderLabel(selectedLiveEl.videoProvider)}
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={handleOpenSelectedVideoPreview}
                          className="w-full h-9 inline-flex items-center justify-center gap-2 rounded-lg bg-[#0A0A0A] text-white text-xs font-semibold hover:bg-[#171717] transition-colors"
                        >
                          {playingInlineVideoId === selectedLiveEl.id ? (
                            <>
                              <Square className="w-3 h-3 fill-current" />
                              <span>Parar e editar vídeo</span>
                            </>
                          ) : (
                            <>
                              <Play className="w-3.5 h-3.5 fill-current" />
                              <span>Assistir na página</span>
                            </>
                          )}
                        </button>

                        <div className="space-y-1.5 pt-1">
                          <label
                            htmlFor="live-video-url"
                            className="block text-[11px] font-semibold text-[#0A0A0A]"
                          >
                            Link do vídeo
                          </label>
                          <input
                            id="live-video-url"
                            type="text"
                            value={videoUrlInput}
                            onChange={(e) => setVideoUrlInput(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleApplyVideoUrl();
                            }}
                            placeholder="YouTube, Shorts, Vimeo, PandaVideo, VTurb ou .mp4"
                            className="w-full h-9 px-2.5 rounded-lg border border-[#D4D4D4] bg-white text-xs font-mono text-[#0A0A0A] focus:border-[#0A0A0A]"
                          />
                          <button
                            type="button"
                            onClick={handleApplyVideoUrl}
                            className="w-full h-8 rounded-lg border border-[#0A0A0A] bg-white text-[#0A0A0A] text-[11px] font-semibold hover:bg-[#0A0A0A] hover:text-white transition-colors"
                          >
                            Aplicar link
                          </button>
                        </div>

                        <div className="space-y-1.5 pt-2 border-t border-[#E5E5E5]">
                          <label
                            htmlFor="live-video-thumb"
                            className="block text-[11px] font-semibold text-[#0A0A0A]"
                          >
                            Capa personalizada (URL opcional)
                          </label>
                          <input
                            id="live-video-thumb"
                            type="text"
                            value={videoThumbInput}
                            onChange={(e) => setVideoThumbInput(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleApplyVideoThumb();
                            }}
                            placeholder="https://... (deixe vazio para automática)"
                            className="w-full h-8 px-2.5 rounded-lg border border-[#D4D4D4] bg-white text-[11px] font-mono text-[#0A0A0A] focus:border-[#0A0A0A]"
                          />
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={handleApplyVideoThumb}
                              className="flex-1 h-8 rounded-lg border border-[#D4D4D4] bg-white text-[#0A0A0A] text-[11px] font-medium hover:border-[#0A0A0A] transition-colors"
                            >
                              Aplicar capa
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setVideoThumbInput('');
                                patchLiveSelected({ videoThumb: '' });
                                showFeedback('Capa automática restaurada.');
                              }}
                              className="h-8 px-2.5 rounded-lg border border-[#E5E5E5] bg-white text-[#525252] text-[11px] font-medium hover:text-[#0A0A0A] hover:border-[#0A0A0A] transition-colors whitespace-nowrap"
                            >
                              Automática
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Tamanho e posição (arrastar e redimensionar textos, botões, ícones e imagens) */}
                    <div className="p-3.5 rounded-xl border border-[#E5E5E5] bg-[#FAFAFA] space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0A0A0A]">
                          <Move className="w-3.5 h-3.5" />
                          Tamanho e posição
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            patchLiveSelected({ resetTransform: true });
                            showFeedback('Tamanho e posição restaurados.');
                          }}
                          className="text-[10px] font-medium text-[#525252] hover:text-[#0A0A0A] underline underline-offset-2"
                        >
                          Resetar
                        </button>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-[#525252]">
                            {selectedLiveEl.isVideo
                              ? 'Largura do vídeo'
                              : selectedLiveEl.isImage
                                ? 'Largura da imagem'
                                : selectedLiveEl.isIcon
                                  ? 'Tamanho do ícone / emoji'
                                  : 'Tamanho do texto'}
                          </span>
                          <span className="font-mono font-semibold text-[#0A0A0A] tabular-nums">
                            {selectedLiveEl.isVideo
                              ? `${selectedLiveEl.videoWidth ?? 560}px`
                              : selectedLiveEl.isImage
                                ? `${selectedLiveEl.boxWidth ?? 300}px`
                                : selectedLiveEl.isIcon
                                  ? `${selectedLiveEl.iconSize ?? 20}px`
                                  : `${selectedLiveEl.fontSize ?? 16}px`}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              if (selectedLiveEl.isVideo) {
                                const next = Math.max(120, (selectedLiveEl.videoWidth ?? 560) - 20);
                                patchLiveSelected({ videoWidth: next });
                              } else if (selectedLiveEl.isImage) {
                                const next = Math.max(40, (selectedLiveEl.boxWidth ?? 300) - 20);
                                patchLiveSelected({ boxWidth: next });
                              } else if (selectedLiveEl.isIcon) {
                                const next = Math.max(10, (selectedLiveEl.iconSize ?? 20) - 2);
                                patchLiveSelected({ iconSize: next });
                              } else {
                                const prevPx = selectedLiveEl.fontSize ?? 16;
                                const nextPx = Math.max(8, prevPx - 2);
                                const scale = prevPx > 0 ? nextPx / prevPx : 1;
                                const nextWidth = selectedLiveEl.boxWidth
                                  ? Math.max(24, Math.min(2400, Math.round(selectedLiveEl.boxWidth * scale)))
                                  : undefined;
                                const nextPad = selectedLiveEl.boxPadding
                                  ? selectedLiveEl.boxPadding
                                      .split(/\s+/)
                                      .map((v) => `${Math.max(0, Math.round((parseFloat(v) || 0) * scale))}px`)
                                      .join(' ')
                                  : undefined;
                                patchLiveSelected({
                                  fontSize: nextPx,
                                  ...(nextWidth !== undefined ? { boxWidth: nextWidth } : {}),
                                  ...(nextPad !== undefined ? { boxPadding: nextPad } : {}),
                                  ...(selectedLiveEl.singleLine ? { singleLine: true } : {}),
                                });
                              }
                            }}
                            className="w-7 h-7 rounded-md border border-[#D4D4D4] bg-white text-[#0A0A0A] hover:bg-[#F5F5F5] inline-flex items-center justify-center shrink-0"
                            title="Diminuir"
                            aria-label="Diminuir tamanho"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <input
                            type="range"
                            min={
                              selectedLiveEl.isVideo
                                ? 120
                                : selectedLiveEl.isImage
                                  ? 40
                                  : selectedLiveEl.isIcon
                                    ? 10
                                    : 8
                            }
                            max={
                              selectedLiveEl.isVideo || selectedLiveEl.isImage
                                ? 1200
                                : selectedLiveEl.isIcon
                                  ? 120
                                  : 96
                            }
                            step={selectedLiveEl.isVideo || selectedLiveEl.isImage ? 5 : 1}
                            value={
                              selectedLiveEl.isVideo
                                ? Math.min(1200, Math.max(120, selectedLiveEl.videoWidth ?? 560))
                                : selectedLiveEl.isImage
                                  ? Math.min(1200, Math.max(40, selectedLiveEl.boxWidth ?? 300))
                                  : selectedLiveEl.isIcon
                                    ? (selectedLiveEl.iconSize ?? 20)
                                    : (selectedLiveEl.fontSize ?? 16)
                            }
                            onChange={(e) => {
                              const val = Number(e.target.value);
                              if (selectedLiveEl.isVideo) {
                                patchLiveSelected({ videoWidth: val });
                              } else if (selectedLiveEl.isImage) {
                                patchLiveSelected({ boxWidth: val });
                              } else if (selectedLiveEl.isIcon) {
                                patchLiveSelected({ iconSize: val });
                              } else {
                                const prevPx = selectedLiveEl.fontSize ?? 16;
                                const scale = prevPx > 0 ? val / prevPx : 1;
                                const nextWidth = selectedLiveEl.boxWidth
                                  ? Math.max(24, Math.min(2400, Math.round(selectedLiveEl.boxWidth * scale)))
                                  : undefined;
                                const nextPad = selectedLiveEl.boxPadding
                                  ? selectedLiveEl.boxPadding
                                      .split(/\s+/)
                                      .map((v) => `${Math.max(0, Math.round((parseFloat(v) || 0) * scale))}px`)
                                      .join(' ')
                                  : undefined;
                                patchLiveSelected({
                                  fontSize: val,
                                  ...(nextWidth !== undefined ? { boxWidth: nextWidth } : {}),
                                  ...(nextPad !== undefined ? { boxPadding: nextPad } : {}),
                                  ...(selectedLiveEl.singleLine ? { singleLine: true } : {}),
                                });
                              }
                            }}
                            className="flex-1 accent-[#0A0A0A] cursor-pointer"
                            aria-label="Ajustar tamanho"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              if (selectedLiveEl.isVideo) {
                                const next = Math.min(2400, (selectedLiveEl.videoWidth ?? 560) + 20);
                                patchLiveSelected({ videoWidth: next });
                              } else if (selectedLiveEl.isImage) {
                                const next = Math.min(2400, (selectedLiveEl.boxWidth ?? 300) + 20);
                                patchLiveSelected({ boxWidth: next });
                              } else if (selectedLiveEl.isIcon) {
                                const next = Math.min(160, (selectedLiveEl.iconSize ?? 20) + 2);
                                patchLiveSelected({ iconSize: next });
                              } else {
                                const prevPx = selectedLiveEl.fontSize ?? 16;
                                const nextPx = Math.min(140, prevPx + 2);
                                const scale = prevPx > 0 ? nextPx / prevPx : 1;
                                const nextWidth = selectedLiveEl.boxWidth
                                  ? Math.max(24, Math.min(2400, Math.round(selectedLiveEl.boxWidth * scale)))
                                  : undefined;
                                const nextPad = selectedLiveEl.boxPadding
                                  ? selectedLiveEl.boxPadding
                                      .split(/\s+/)
                                      .map((v) => `${Math.max(0, Math.round((parseFloat(v) || 0) * scale))}px`)
                                      .join(' ')
                                  : undefined;
                                patchLiveSelected({
                                  fontSize: nextPx,
                                  ...(nextWidth !== undefined ? { boxWidth: nextWidth } : {}),
                                  ...(nextPad !== undefined ? { boxPadding: nextPad } : {}),
                                  ...(selectedLiveEl.singleLine ? { singleLine: true } : {}),
                                });
                              }
                            }}
                            className="w-7 h-7 rounded-md border border-[#D4D4D4] bg-white text-[#0A0A0A] hover:bg-[#F5F5F5] inline-flex items-center justify-center shrink-0"
                            title="Aumentar"
                            aria-label="Aumentar tamanho"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                        {selectedLiveEl.isVideo && (
                          <p className="text-[10px] text-[#737373]">
                            O vídeo mantém o formato original. Arraste o canto <strong>↘</strong> para ajustar o tamanho direto na página.
                          </p>
                        )}
                        {selectedLiveEl.isImage && (
                          <p className="text-[10px] text-[#737373]">
                            A altura se ajusta automaticamente para não distorcer a imagem.
                          </p>
                        )}
                        {!selectedLiveEl.isVideo && !selectedLiveEl.isImage && !selectedLiveEl.isIcon && (
                          <div className="space-y-1.5 pt-1">
                            <p className="text-[10px] text-[#737373]">
                              A caixa e o preenchimento acompanham o tamanho do texto automaticamente.
                            </p>
                            <button
                              type="button"
                              onClick={() => {
                                const next = !selectedLiveEl.singleLine;
                                patchLiveSelected({ singleLine: next });
                                showFeedback(
                                  next
                                    ? 'Texto travado em uma única linha.'
                                    : 'Quebra de linha automática restaurada.',
                                );
                              }}
                              aria-pressed={Boolean(selectedLiveEl.singleLine)}
                              className={`w-full h-8 inline-flex items-center justify-center gap-1.5 rounded-lg border text-[11px] font-semibold transition-colors ${
                                selectedLiveEl.singleLine
                                  ? 'border-[#0A0A0A] bg-[#0A0A0A] text-white'
                                  : 'border-[#D4D4D4] bg-white text-[#525252] hover:text-[#0A0A0A]'
                              }`}
                            >
                              <span>
                                Manter em uma linha: {selectedLiveEl.singleLine ? 'Ativo' : 'Desligado'}
                              </span>
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="space-y-1.5 pt-1 border-t border-[#E5E5E5]">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-[#525252]">Mover posição</span>
                          <span className="font-mono text-[#0A0A0A] tabular-nums">
                            X: {selectedLiveEl.offsetX ?? 0}px · Y: {selectedLiveEl.offsetY ?? 0}px
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[10px] text-[#737373] leading-snug">
                            Arraste direto na página (botão <strong>✥ Mover</strong> ou canto <strong>↘</strong>) ou use as setas:
                          </p>
                          <div className="inline-flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                patchLiveSelected({ offsetX: (selectedLiveEl.offsetX ?? 0) - 8 })
                              }
                              className="w-7 h-7 rounded-md border border-[#D4D4D4] bg-white text-[#0A0A0A] hover:bg-[#F5F5F5] inline-flex items-center justify-center"
                              title="Mover para esquerda"
                              aria-label="Mover para esquerda"
                            >
                              <ArrowLeft className="w-3 h-3" />
                            </button>
                            <div className="flex flex-col gap-1">
                              <button
                                type="button"
                                onClick={() =>
                                  patchLiveSelected({ offsetY: (selectedLiveEl.offsetY ?? 0) - 8 })
                                }
                                className="w-7 h-7 rounded-md border border-[#D4D4D4] bg-white text-[#0A0A0A] hover:bg-[#F5F5F5] inline-flex items-center justify-center"
                                title="Mover para cima"
                                aria-label="Mover para cima"
                              >
                                <ArrowUp className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  patchLiveSelected({ offsetY: (selectedLiveEl.offsetY ?? 0) + 8 })
                                }
                                className="w-7 h-7 rounded-md border border-[#D4D4D4] bg-white text-[#0A0A0A] hover:bg-[#F5F5F5] inline-flex items-center justify-center"
                                title="Mover para baixo"
                                aria-label="Mover para baixo"
                              >
                                <ArrowDown className="w-3 h-3" />
                              </button>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                patchLiveSelected({ offsetX: (selectedLiveEl.offsetX ?? 0) + 8 })
                              }
                              className="w-7 h-7 rounded-md border border-[#D4D4D4] bg-white text-[#0A0A0A] hover:bg-[#F5F5F5] inline-flex items-center justify-center"
                              title="Mover para direita"
                              aria-label="Mover para direita"
                            >
                              <ArrowRight className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                        <div className="pt-1.5 flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              const next = !snapEnabled;
                              setSnapEnabled(next);
                              showFeedback(
                                next
                                  ? 'Guias de alinhamento ativadas ao arrastar.'
                                  : 'Guias de alinhamento desativadas (movimento livre).',
                              );
                            }}
                            aria-pressed={snapEnabled}
                            className={`flex-1 h-8 inline-flex items-center justify-center gap-1.5 rounded-lg border text-[11px] font-semibold transition-colors ${
                              snapEnabled
                                ? 'border-[#0A0A0A] bg-[#0A0A0A] text-white'
                                : 'border-[#D4D4D4] bg-white text-[#525252] hover:text-[#0A0A0A]'
                            }`}
                          >
                            <Magnet className="w-3 h-3" />
                            <span>
                              Guias de alinhamento: {snapEnabled ? 'Ativo' : 'Desligado'}
                            </span>
                          </button>
                        </div>
                        <p className="text-[10px] text-[#737373] leading-snug">
                          Segure <strong>Shift</strong> ao arrastar para travar em linha reta.
                        </p>
                      </div>
                    </div>

                    {selectedLiveEl.isIcon && (
                      <div className="p-3.5 rounded-xl border border-[#E5E5E5] bg-[#FAFAFA] space-y-3">
                        <div className="flex items-center gap-2">
                          <Smile className="w-4 h-4 text-[#0A0A0A] shrink-0" />
                          <div>
                            <p className="text-xs font-semibold text-[#0A0A0A]">
                              Ícone / Emoji selecionado
                            </p>
                            <p className="text-[11px] text-[#525252]">
                              Troque por outro emoji, mude a cor ou apague.
                            </p>
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <p className="text-[11px] font-medium text-[#0A0A0A]">
                            Trocar por emoji
                          </p>
                          <div className="grid grid-cols-6 gap-1.5">
                            {EMOJI_SWATCHES.map((em) => (
                              <button
                                key={`ico-${em}`}
                                type="button"
                                onClick={() => {
                                  patchLiveSelected({ replaceIconEmoji: em });
                                  showFeedback(`Ícone trocado para ${em}.`);
                                }}
                                className="h-9 rounded-lg border border-[#E5E5E5] bg-white hover:border-[#0A0A0A] text-base flex items-center justify-center transition-colors"
                                title={`Trocar por ${em}`}
                              >
                                {em}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={customEmojiValue}
                            onChange={(e) => setCustomEmojiValue(e.target.value)}
                            placeholder="Ou digite um emoji (ex: ✨)"
                            className="flex-1 h-9 px-2.5 rounded-lg border border-[#D4D4D4] bg-white text-xs text-[#0A0A0A] focus:border-[#0A0A0A]"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const nextEmoji = customEmojiValue.trim();
                              if (!nextEmoji) {
                                showFeedback('Digite ou cole um emoji antes de aplicar.');
                                return;
                              }
                              patchLiveSelected({ replaceIconEmoji: nextEmoji });
                              setCustomEmojiValue('');
                              showFeedback(`Ícone trocado para ${nextEmoji}.`);
                            }}
                            className="h-9 px-3 rounded-lg bg-[#0A0A0A] text-white text-xs font-semibold hover:bg-[#171717] whitespace-nowrap"
                          >
                            Aplicar
                          </button>
                        </div>

                        <div className="space-y-2 pt-1">
                          <p className="text-[11px] font-medium text-[#0A0A0A]">
                            Cor do ícone
                          </p>
                          <div className="flex items-center gap-2">
                            <input
                              type="color"
                              value={normalizeHexColor(selectedLiveEl.color || '#22C55E', '#22C55E')}
                              onChange={(e) =>
                                patchLiveSelected({ iconColor: e.target.value.toUpperCase() })
                              }
                              className="w-9 h-9 rounded-md border border-[#D4D4D4] p-0.5 bg-white cursor-pointer shrink-0"
                              aria-label="Selecionar cor do ícone"
                            />
                            <input
                              type="text"
                              value={selectedLiveEl.color || '#22C55E'}
                              onChange={(e) => {
                                const raw = e.target.value;
                                setSelectedLiveEl((prev) =>
                                  prev ? { ...prev, color: raw } : null,
                                );
                                if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(raw.trim())) {
                                  patchLiveSelected({ iconColor: normalizeHexColor(raw) });
                                }
                              }}
                              className="flex-1 h-9 px-2.5 rounded-lg border border-[#D4D4D4] bg-white text-xs font-mono text-[#0A0A0A]"
                            />
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {COLOR_SWATCHES.map((swatch) => {
                              const active =
                                normalizeHexColor(selectedLiveEl.color || '', '') === swatch.hex;
                              return (
                                <button
                                  key={`ic-${swatch.hex}`}
                                  type="button"
                                  onClick={() => patchLiveSelected({ iconColor: swatch.hex })}
                                  style={{ backgroundColor: swatch.hex }}
                                  className={`w-6 h-6 rounded-md border transition-transform hover:scale-110 ${
                                    active
                                      ? 'border-[#0A0A0A] ring-2 ring-[#0A0A0A]/30 scale-105'
                                      : 'border-[#D4D4D4]'
                                  }`}
                                  title={`${swatch.label} (${swatch.hex})`}
                                  aria-label={`Cor do ícone ${swatch.label}`}
                                />
                              );
                            })}
                          </div>
                        </div>

                        <div className="space-y-2 pt-1">
                          <button
                            type="button"
                            onClick={() => {
                              patchLiveSelected({ hidden: true });
                              setSelectedLiveEl(null);
                              showFeedback('Ícone/emoji apagado. Use Desfazer (↩) se precisar voltar.');
                            }}
                            className="w-full h-9 inline-flex items-center justify-center gap-2 rounded-lg border border-[#E5E5E5] bg-white text-[#0A0A0A] text-xs font-medium hover:border-[#0A0A0A] transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Apagar só este ícone / emoji</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              patchLiveSelected({ deleteIconAndPhrase: true });
                              showFeedback('Ícone e frase apagados! Use Desfazer (↩) se precisar voltar.');
                            }}
                            className="w-full h-9 inline-flex items-center justify-center gap-2 rounded-lg bg-[#0A0A0A] text-white text-xs font-semibold hover:bg-[#171717] transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Apagar ícone + frase</span>
                          </button>
                        </div>
                      </div>
                    )}

                    {!selectedLiveEl.isVideo &&
                      !selectedLiveEl.isImage &&
                      !selectedLiveEl.isIcon &&
                      selectedLiveEl.emojis &&
                      selectedLiveEl.emojis.length > 0 && (
                        <div className="p-3.5 rounded-xl border border-[#E5E5E5] bg-[#FAFAFA] space-y-2.5">
                          <div className="flex items-center gap-2">
                            <Smile className="w-4 h-4 text-[#0A0A0A] shrink-0" />
                            <p className="text-xs font-semibold text-[#0A0A0A]">
                              Emojis neste texto ({selectedLiveEl.emojis.length})
                            </p>
                          </div>

                          <div className="space-y-2.5">
                            {selectedLiveEl.emojis.map((em) => (
                              <div
                                key={`em-item-${em}`}
                                className="p-2.5 rounded-lg border border-[#E5E5E5] bg-white space-y-2"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="inline-flex items-center gap-2 text-xs font-medium text-[#0A0A0A]">
                                    <span className="text-lg leading-none">{em}</span>
                                    <span className="text-[11px] text-[#525252]">
                                      Trocar ou apagar
                                    </span>
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      patchLiveSelected({ replaceEmoji: { from: em, to: '' } });
                                      showFeedback(`Emoji ${em} apagado do texto.`);
                                    }}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-[#E5E5E5] text-[11px] font-medium text-[#0A0A0A] hover:bg-[#0A0A0A] hover:text-white transition-colors"
                                    title={`Apagar ${em}`}
                                  >
                                    <Trash2 className="w-3 h-3" />
                                    <span>Apagar</span>
                                  </button>
                                </div>
                                <div className="flex flex-wrap gap-1">
                                  {EMOJI_SWATCHES.filter((s) => s !== em)
                                    .slice(0, 8)
                                    .map((alt) => (
                                      <button
                                        key={`swap-${em}-${alt}`}
                                        type="button"
                                        onClick={() => {
                                          patchLiveSelected({
                                            replaceEmoji: { from: em, to: alt },
                                          });
                                          showFeedback(`Emoji ${em} trocado por ${alt}.`);
                                        }}
                                        className="w-7 h-7 rounded-md border border-[#E5E5E5] bg-[#FAFAFA] hover:border-[#0A0A0A] text-sm flex items-center justify-center transition-colors"
                                        title={`Trocar ${em} por ${alt}`}
                                      >
                                        {alt}
                                      </button>
                                    ))}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                    {!selectedLiveEl.isVideo && !selectedLiveEl.isImage && !selectedLiveEl.isIcon && (
                      selectedLiveEl.segments && selectedLiveEl.segments.length > 1 ? (
                        <div className="space-y-3">
                          <div className="space-y-0.5">
                            <p className="text-xs font-semibold text-[#0A0A0A]">
                              {selectedLiveEl.isAccordion
                                ? 'Trechos da pergunta (FAQ)'
                                : 'Trechos do texto (preserva cores e animações)'}
                            </p>
                            <p className="text-[11px] text-[#525252]">
                              Edite cada parte separadamente para manter os efeitos originais.
                            </p>
                          </div>
                          {selectedLiveEl.segments.map((seg) => (
                            <div key={seg.index} className="space-y-1">
                              <div className="flex items-center justify-between gap-2 text-[11px] text-[#525252]">
                                <span className="inline-flex items-center gap-1.5 font-medium text-[#0A0A0A]">
                                  {seg.color && (
                                    <span
                                      className="w-2.5 h-2.5 rounded-full border border-[#D4D4D4] shrink-0"
                                      style={{ backgroundColor: seg.color }}
                                      aria-hidden="true"
                                    />
                                  )}
                                  Trecho {seg.index + 1}
                                  {seg.animated ? ' · Animado' : ''}
                                </span>
                              </div>
                              <textarea
                                rows={2}
                                value={seg.text}
                                onChange={(e) =>
                                  patchLiveSelected({
                                    segmentIndex: seg.index,
                                    segmentText: e.target.value,
                                  })
                                }
                                className="w-full px-3 py-2 rounded-lg border border-[#D4D4D4] bg-white text-xs text-[#0A0A0A] focus:border-[#0A0A0A] resize-y"
                              />
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          <label
                            htmlFor="live-text"
                            className="block text-xs font-semibold text-[#0A0A0A]"
                          >
                            {selectedLiveEl.isAccordion ? 'Título da pergunta (FAQ)' : 'Texto'}
                          </label>
                          <textarea
                            id="live-text"
                            rows={3}
                            value={selectedLiveEl.text}
                            onChange={(e) => patchLiveSelected({ text: e.target.value })}
                            className="w-full px-3 py-2 rounded-lg border border-[#D4D4D4] bg-white text-xs text-[#0A0A0A] focus:border-[#0A0A0A] resize-y"
                          />
                        </div>
                      )
                    )}

                    {!selectedLiveEl.isVideo && !selectedLiveEl.isImage && !selectedLiveEl.isIcon && (
                      <div className="p-3 rounded-xl border border-[#E5E5E5] bg-[#FAFAFA] space-y-2">
                        <label
                          htmlFor="live-remove-word"
                          className="block text-[11px] font-semibold text-[#0A0A0A]"
                        >
                          Excluir palavra ou trecho deste texto
                        </label>
                        <div className="flex items-center gap-2">
                          <input
                            id="live-remove-word"
                            type="text"
                            value={removeWordValue}
                            onChange={(e) => setRemoveWordValue(e.target.value)}
                            placeholder="Ex: Não é retenção."
                            className="flex-1 h-8 px-2.5 rounded-lg border border-[#D4D4D4] bg-white text-xs text-[#0A0A0A] focus:border-[#0A0A0A]"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const target = removeWordValue.trim();
                              if (!target) {
                                showFeedback('Digite a palavra ou frase que deseja remover.');
                                return;
                              }
                              if (!selectedLiveEl.text.includes(target)) {
                                showFeedback('Esse trecho não foi encontrado neste texto.');
                                return;
                              }
                              patchLiveSelected({ removeWord: target });
                              setRemoveWordValue('');
                              showFeedback('Trecho removido! Use Desfazer (↩) se precisar voltar.');
                            }}
                            className="h-8 px-3 rounded-lg bg-[#0A0A0A] text-white text-xs font-semibold hover:bg-[#171717] inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Remover</span>
                          </button>
                        </div>
                      </div>
                    )}

                    {selectedLiveEl.isLinkOrButton && (
                      <div className="space-y-1.5">
                        <label
                          htmlFor="live-href"
                          className="block text-xs font-semibold text-[#0A0A0A]"
                        >
                          Link de destino (href)
                        </label>
                        <input
                          id="live-href"
                          type="text"
                          value={selectedLiveEl.href || ''}
                          onChange={(e) => patchLiveSelected({ href: e.target.value })}
                          placeholder="https://pay.seucheckout.com/..."
                          className="w-full h-9 px-3 rounded-lg border border-[#D4D4D4] bg-white text-xs font-mono text-[#0A0A0A] focus:border-[#0A0A0A]"
                        />
                      </div>
                    )}

                    {selectedLiveEl.isImage && (
                      <div className="space-y-3">
                        <div className="space-y-1.5">
                          <label
                            htmlFor="live-img-src"
                            className="block text-xs font-semibold text-[#0A0A0A]"
                          >
                            URL da imagem
                          </label>
                          <input
                            id="live-img-src"
                            type="text"
                            value={selectedLiveEl.src || ''}
                            onChange={(e) => patchLiveSelected({ src: e.target.value })}
                            placeholder="https://..."
                            className="w-full h-9 px-3 rounded-lg border border-[#D4D4D4] bg-white text-xs font-mono text-[#0A0A0A] focus:border-[#0A0A0A]"
                          />
                        </div>

                        <div className="space-y-1.5">
                          <label
                            htmlFor="live-img-alt"
                            className="block text-xs font-semibold text-[#0A0A0A]"
                          >
                            Texto alternativo (alt)
                          </label>
                          <input
                            id="live-img-alt"
                            type="text"
                            value={selectedLiveEl.alt || ''}
                            onChange={(e) => patchLiveSelected({ alt: e.target.value })}
                            className="w-full h-9 px-3 rounded-lg border border-[#D4D4D4] bg-white text-xs text-[#0A0A0A]"
                          />
                        </div>

                        {(() => {
                          const ow = selectedLiveEl.imgWidth || selectedLiveEl.imgNaturalWidth || 0;
                          const oh = selectedLiveEl.imgHeight || selectedLiveEl.imgNaturalHeight || 0;
                          if (!ow || !oh) return null;
                          const info = formatAspectRatioInfo(ow, oh);
                          return (
                            <p className="text-[11px] text-[#525252] tabular-nums">
                              Espaço original: <strong className="text-[#0A0A0A]">{ow} × {oh} px</strong> ·{' '}
                              Proporção ideal: <strong className="text-[#0A0A0A]">{info.label}</strong>
                              {info.hint ? ` (${info.hint})` : ''}
                            </p>
                          );
                        })()}

                        <div className="space-y-2">
                          <input
                            ref={fileInputRef}
                            type="file"
                            accept="image/*"
                            onChange={handleSelectedImageUpload}
                            className="hidden"
                          />
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="w-full h-9 inline-flex items-center justify-center gap-2 rounded-lg border border-[#0A0A0A] bg-white text-[#0A0A0A] text-xs font-semibold hover:bg-[#0A0A0A] hover:text-white transition-colors"
                          >
                            <Upload className="w-3.5 h-3.5" />
                            <span>Enviar imagem do computador</span>
                          </button>
                          {selectedLiveEl.src && (
                            <button
                              type="button"
                              onClick={() => void handleOpenCropForCurrentLiveImage()}
                              className="w-full h-8 inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#E5E5E5] bg-[#FAFAFA] text-[#0A0A0A] text-[11px] font-medium hover:border-[#0A0A0A] transition-colors"
                            >
                              <Crop className="w-3.5 h-3.5" />
                              <span>Recortar / ajustar proporção</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedLiveEl((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      isVideo: true,
                                      videoProvider: 'facade',
                                      videoThumb: prev.videoThumb || prev.src || undefined,
                                    }
                                  : null,
                              );
                              setVideoUrlInput('');
                              setVideoThumbInput(selectedLiveEl.src || '');
                              showFeedback('Cole o link do vídeo para reproduzir neste mesmo espaço.');
                            }}
                            className="w-full h-8 inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#E5E5E5] bg-white text-[#0A0A0A] text-[11px] font-medium hover:border-[#0A0A0A] transition-colors"
                          >
                            <Film className="w-3.5 h-3.5" />
                            <span>Usar como vídeo</span>
                          </button>
                        </div>
                      </div>
                    )}

                    {!selectedLiveEl.isVideo && !selectedLiveEl.isImage && !selectedLiveEl.isIcon && (selectedLiveEl.tag === 'div' || selectedLiveEl.tag === 'figure' || selectedLiveEl.tag === 'article' || selectedLiveEl.tag === 'button') && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedLiveEl((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  isVideo: true,
                                  videoProvider: 'facade',
                                }
                              : null,
                          );
                          setVideoUrlInput('');
                          setVideoThumbInput('');
                          showFeedback('Cole o link do vídeo para reproduzir neste mesmo espaço.');
                        }}
                        className="w-full h-9 inline-flex items-center justify-center gap-2 rounded-lg border border-[#E5E5E5] bg-[#FAFAFA] text-[#0A0A0A] text-xs font-medium hover:border-[#0A0A0A] transition-colors"
                      >
                        <Film className="w-3.5 h-3.5" />
                        <span>Usar como vídeo</span>
                      </button>
                    )}

                    {!selectedLiveEl.isVideo && !selectedLiveEl.isImage && !selectedLiveEl.isIcon && (
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <label className="block text-xs font-semibold text-[#0A0A0A]">
                            Cor do texto
                          </label>
                          <div className="flex items-center gap-2.5">
                            <button
                              type="button"
                              onClick={() => {
                                patchLiveSelected({ restoreStyle: true });
                                showFeedback('Cor e efeitos originais restaurados.');
                              }}
                              className="text-[10px] font-medium text-[#525252] hover:text-[#0A0A0A] underline underline-offset-2"
                            >
                              Restaurar original
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                patchLiveSelected({ clearTextShadow: true });
                                showFeedback('Brilho/sombra do texto removido.');
                              }}
                              className="text-[10px] font-medium text-[#525252] hover:text-[#0A0A0A] underline underline-offset-2"
                            >
                              Remover brilho
                            </button>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <input
                            type="color"
                            value={normalizeHexColor(selectedLiveEl.color || '#FFFFFF')}
                            onChange={(e) => patchLiveSelected({ color: e.target.value.toUpperCase() })}
                            className="w-9 h-9 rounded-md border border-[#D4D4D4] p-0.5 bg-white cursor-pointer shrink-0"
                            aria-label="Selecionar cor do texto"
                          />
                          <input
                            type="text"
                            value={selectedLiveEl.color || '#FFFFFF'}
                            onChange={(e) => {
                              const raw = e.target.value;
                              setSelectedLiveEl((prev) => (prev ? { ...prev, color: raw } : null));
                              if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(raw.trim())) {
                                patchLiveSelected({ color: normalizeHexColor(raw) });
                              }
                            }}
                            placeholder="#FFFFFF"
                            className="flex-1 h-9 px-2.5 rounded-lg border border-[#D4D4D4] text-xs font-mono text-[#0A0A0A]"
                          />
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {COLOR_SWATCHES.map((swatch) => {
                            const active =
                              normalizeHexColor(selectedLiveEl.color || '', '') === swatch.hex;
                            return (
                              <button
                                key={`lt-${swatch.hex}`}
                                type="button"
                                onClick={() => patchLiveSelected({ color: swatch.hex })}
                                style={{ backgroundColor: swatch.hex }}
                                className={`w-6 h-6 rounded-md border transition-transform hover:scale-110 ${
                                  active
                                    ? 'border-[#0A0A0A] ring-2 ring-[#0A0A0A]/30 scale-105'
                                    : 'border-[#D4D4D4]'
                                }`}
                                title={`${swatch.label} (${swatch.hex})`}
                                aria-label={`Cor do texto ${swatch.label}`}
                              />
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {!selectedLiveEl.isVideo && !selectedLiveEl.isIcon && (
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <label className="block text-xs font-semibold text-[#0A0A0A]">
                            Cor de fundo
                          </label>
                          {selectedLiveEl.bgColor && (
                            <button
                              type="button"
                              onClick={() => patchLiveSelected({ bgColor: '' })}
                              className="text-[10px] font-medium text-[#525252] hover:text-[#0A0A0A] underline underline-offset-2"
                            >
                              Transparente
                            </button>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <input
                            type="color"
                            value={normalizeHexColor(selectedLiveEl.bgColor || '#0A0A0A', '#0A0A0A')}
                            onChange={(e) => patchLiveSelected({ bgColor: e.target.value.toUpperCase() })}
                            className="w-9 h-9 rounded-md border border-[#D4D4D4] p-0.5 bg-white cursor-pointer shrink-0"
                            aria-label="Selecionar cor de fundo"
                          />
                          <input
                            type="text"
                            value={selectedLiveEl.bgColor || ''}
                            onChange={(e) => {
                              const raw = e.target.value;
                              setSelectedLiveEl((prev) => (prev ? { ...prev, bgColor: raw } : null));
                              if (!raw.trim()) {
                                patchLiveSelected({ bgColor: '' });
                              } else if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(raw.trim())) {
                                patchLiveSelected({ bgColor: normalizeHexColor(raw) });
                              }
                            }}
                            placeholder="transparente"
                            className="flex-1 h-9 px-2.5 rounded-lg border border-[#D4D4D4] text-xs font-mono text-[#0A0A0A]"
                          />
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {COLOR_SWATCHES.map((swatch) => {
                            const active =
                              Boolean(selectedLiveEl.bgColor) &&
                              normalizeHexColor(selectedLiveEl.bgColor || '', '') === swatch.hex;
                            return (
                              <button
                                key={`bg-${swatch.hex}`}
                                type="button"
                                onClick={() => patchLiveSelected({ bgColor: swatch.hex })}
                                style={{ backgroundColor: swatch.hex }}
                                className={`w-6 h-6 rounded-md border transition-transform hover:scale-110 ${
                                  active
                                    ? 'border-[#0A0A0A] ring-2 ring-[#0A0A0A]/30 scale-105'
                                    : 'border-[#D4D4D4]'
                                }`}
                                title={`${swatch.label} (${swatch.hex})`}
                                aria-label={`Cor de fundo ${swatch.label}`}
                              />
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {!selectedLiveEl.isIcon && (
                      <button
                        type="button"
                        onClick={() => {
                          patchLiveSelected({ hidden: true });
                          setSelectedLiveEl(null);
                          showFeedback(
                            selectedLiveEl.isVideo
                              ? 'Vídeo apagado/ocultado. Use Desfazer (↩) se precisar voltar.'
                              : 'Elemento apagado/ocultado. Use Desfazer (↩) se precisar voltar.',
                          );
                        }}
                        className="w-full h-9 inline-flex items-center justify-center gap-2 rounded-lg border border-[#E5E5E5] bg-white text-xs font-medium text-[#525252] hover:border-[#0A0A0A] hover:text-[#0A0A0A] transition-colors"
                      >
                        <EyeOff className="w-3.5 h-3.5" />
                        <span>
                          {selectedLiveEl.isVideo ? 'Apagar vídeo' : 'Apagar / ocultar elemento'}
                        </span>
                      </button>
                    )}
                  </div>
                )}

                {/* Galeria rápida de vídeos encontrados no site original */}
                {liveVideos.length > 0 && (
                  <div className="pt-4 border-t border-[#E5E5E5] space-y-3">
                    <div className="flex items-center gap-2">
                      <Film className="w-3.5 h-3.5 text-[#0A0A0A]" />
                      <h3 className="text-xs font-semibold text-[#0A0A0A] tabular-nums">
                        Vídeos desta página ({liveVideos.length})
                      </h3>
                    </div>

                    <div className="space-y-2">
                      {liveVideos.map((vid) => (
                        <div
                          key={vid.id}
                          className={`p-2.5 rounded-xl border bg-white flex items-center gap-3 transition-colors ${
                            selectedLiveEl?.id === vid.id
                              ? 'border-[#0A0A0A] bg-[#FAFAFA]'
                              : 'border-[#E5E5E5]'
                          }`}
                        >
                          <div className="relative w-16 h-11 rounded-lg overflow-hidden border border-[#E5E5E5] bg-[#0A0A0A] shrink-0 flex items-center justify-center">
                            {vid.thumbUrl && isSafeHttpUrl(vid.thumbUrl) ? (
                              <img
                                src={vid.thumbUrl}
                                alt={vid.label || 'Capa do vídeo'}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover opacity-85"
                              />
                            ) : (
                              <Film className="w-4 h-4 text-white/60" />
                            )}
                            <button
                              type="button"
                              onClick={() => handleToggleInlineVideo(vid.id, Boolean(vid.url || vid.embedUrl))}
                              className="absolute inset-0 flex items-center justify-center bg-black/25 hover:bg-black/40 transition-colors"
                              aria-label={playingInlineVideoId === vid.id ? 'Parar vídeo' : 'Assistir na página'}
                            >
                              <span className="w-6 h-6 rounded-full bg-white text-[#0A0A0A] inline-flex items-center justify-center">
                                {playingInlineVideoId === vid.id ? (
                                  <Square className="w-2.5 h-2.5 fill-current" />
                                ) : (
                                  <Play className="w-2.5 h-2.5 fill-current ml-0.5" />
                                )}
                              </span>
                            </button>
                          </div>
                          <div className="min-w-0 flex-1 space-y-1">
                            <p className="text-[11px] font-semibold text-[#0A0A0A] truncate">
                              {getVideoProviderLabel(vid.provider)}
                              {vid.label ? ` · ${vid.label}` : ''}
                            </p>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleToggleInlineVideo(vid.id, Boolean(vid.url || vid.embedUrl))}
                                className="px-2 py-1 rounded border border-[#E5E5E5] text-[10px] font-medium text-[#0A0A0A] hover:border-[#0A0A0A] inline-flex items-center gap-1"
                              >
                                {playingInlineVideoId === vid.id ? (
                                  <>
                                    <Square className="w-2 h-2 fill-current" />
                                    <span>Parar</span>
                                  </>
                                ) : (
                                  <>
                                    <Play className="w-2.5 h-2.5 fill-current" />
                                    <span>Assistir</span>
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  if (playingInlineVideoId === vid.id) {
                                    canvasRef.current?.stopInlineVideo();
                                  }
                                  setHighlightedCheckoutId(vid.id);
                                  canvasRef.current?.highlightElement(vid.id);
                                }}
                                className="px-2 py-1 rounded bg-[#0A0A0A] text-white text-[10px] font-medium hover:bg-[#171717]"
                              >
                                Editar
                              </button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Galeria rápida de imagens encontradas no site original */}
                <div className="pt-4 border-t border-[#E5E5E5] space-y-3">
                  <div className="flex items-center gap-2">
                    <ImageIcon className="w-3.5 h-3.5 text-[#0A0A0A]" />
                    <h3 className="text-xs font-semibold text-[#0A0A0A] tabular-nums">
                      Imagens na página ({liveImages.length})
                    </h3>
                  </div>

                  <input
                    ref={galleryFileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleGalleryImageUpload}
                    className="hidden"
                  />

                  {liveImages.length === 0 ? (
                    <p className="text-xs text-[#525252]">Nenhuma tag &lt;img&gt; detectada.</p>
                  ) : (
                    <div className="space-y-2">
                      {liveImages.slice(0, 30).map((img) => (
                        <div
                          key={img.id}
                          className="p-2.5 rounded-xl border border-[#E5E5E5] bg-white flex items-center gap-3"
                        >
                          <img
                            src={img.src}
                            alt={img.alt}
                            referrerPolicy="no-referrer"
                            className="w-12 h-12 rounded-lg object-cover border border-[#E5E5E5] bg-[#F5F5F5] shrink-0"
                          />
                          <div className="min-w-0 flex-1 space-y-1">
                            <p className="text-xs font-semibold text-[#0A0A0A] truncate">
                              {img.alt}
                            </p>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setHighlightedCheckoutId(img.id);
                                  canvasRef.current?.highlightElement(img.id);
                                }}
                                className="px-2 py-1 rounded border border-[#E5E5E5] text-[10px] font-medium text-[#525252] hover:text-[#0A0A0A]"
                              >
                                Localizar
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setUploadingImageId(img.id);
                                  galleryFileInputRef.current?.click();
                                }}
                                className="px-2 py-1 rounded bg-[#0A0A0A] text-white text-[10px] font-medium hover:bg-[#171717]"
                              >
                                Trocar arquivo
                              </button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}

            {editorTab === 'visual' && !isLive && (
              <>
                {!selectedTemplateElement ? (
                  <div className="p-5 rounded-xl border border-dashed border-[#D4D4D4] bg-[#FAFAFA] text-center space-y-2">
                    <Paintbrush className="w-5 h-5 mx-auto text-[#0A0A0A]" strokeWidth={1.75} />
                    <p className="text-xs font-semibold text-[#0A0A0A]">
                      Clique em qualquer elemento na prévia
                    </p>
                    <p className="text-xs text-[#525252] leading-relaxed">
                      Selecione títulos, parágrafos, botões, preços ou imagens à direita para editar
                      textos, cores, links e visibilidade.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#E5E5E5]">
                      <div className="min-w-0">
                        <p className="text-[10px] font-semibold tracking-[0.12em] uppercase text-[#737373]">
                          Elemento selecionado
                        </p>
                        <h2 className="font-display font-bold text-sm text-[#0A0A0A] truncate">
                          {selectedTemplateElement.label}
                        </h2>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedElementId(null)}
                        className="text-xs text-[#525252] hover:text-[#0A0A0A]"
                      >
                        Fechar
                      </button>
                    </div>

                    {selectedTemplateElement.kind !== 'image' && (
                      <div className="space-y-1.5">
                        <label
                          htmlFor="visual-content"
                          className="block text-xs font-semibold text-[#0A0A0A]"
                        >
                          Conteúdo de texto
                        </label>
                        <textarea
                          id="visual-content"
                          rows={3}
                          value={selectedTemplateElement.content}
                          onChange={(e) =>
                            updateTemplateElement(selectedTemplateElement.id, {
                              content: e.target.value,
                            })
                          }
                          className="w-full px-3 py-2 rounded-lg border border-[#D4D4D4] bg-white text-xs text-[#0A0A0A] focus:border-[#0A0A0A] resize-y"
                        />
                      </div>
                    )}

                    {selectedTemplateElement.kind === 'button' && (
                      <div className="space-y-1.5">
                        <label
                          htmlFor="visual-href"
                          className="block text-xs font-semibold text-[#0A0A0A]"
                        >
                          Link de destino (href)
                        </label>
                        <input
                          id="visual-href"
                          type="text"
                          value={selectedTemplateElement.href || ''}
                          onChange={(e) =>
                            updateTemplateElement(selectedTemplateElement.id, {
                              href: e.target.value,
                              provider: detectCheckoutProvider(e.target.value),
                            })
                          }
                          className="w-full h-9 px-3 rounded-lg border border-[#D4D4D4] bg-white text-xs font-mono text-[#0A0A0A]"
                        />
                      </div>
                    )}

                    {selectedTemplateElement.kind === 'image' && (
                      <div className="space-y-3">
                        <input
                          type="text"
                          value={selectedTemplateElement.imageUrl || ''}
                          onChange={(e) =>
                            updateTemplateElement(selectedTemplateElement.id, {
                              imageUrl: e.target.value,
                            })
                          }
                          placeholder="URL da imagem"
                          className="w-full h-9 px-3 rounded-lg border border-[#D4D4D4] bg-white text-xs font-mono text-[#0A0A0A]"
                        />
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept="image/*"
                          onChange={handleSelectedImageUpload}
                          className="hidden"
                        />
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="w-full h-9 inline-flex items-center justify-center gap-2 rounded-lg border border-[#0A0A0A] bg-white text-[#0A0A0A] text-xs font-semibold hover:bg-[#0A0A0A] hover:text-white transition-colors"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          <span>Enviar imagem do computador</span>
                        </button>
                      </div>
                    )}

                    {selectedTemplateElement.kind !== 'image' && (
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={selectedTemplateElement.textColor || '#0A0A0A'}
                          onChange={(e) =>
                            updateTemplateElement(selectedTemplateElement.id, {
                              textColor: e.target.value,
                            })
                          }
                          className="w-9 h-9 rounded-md border border-[#D4D4D4] p-0.5 bg-white cursor-pointer"
                        />
                        <input
                          type="text"
                          value={selectedTemplateElement.textColor || '#0A0A0A'}
                          onChange={(e) =>
                            updateTemplateElement(selectedTemplateElement.id, {
                              textColor: e.target.value,
                            })
                          }
                          className="flex-1 h-9 px-2.5 rounded-lg border border-[#D4D4D4] text-xs font-mono text-[#0A0A0A]"
                        />
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        updateTemplateElement(selectedTemplateElement.id, { hidden: true });
                        setSelectedElementId(null);
                      }}
                      className="w-full h-9 inline-flex items-center justify-center gap-2 rounded-lg border border-[#E5E5E5] bg-white text-xs font-medium text-[#525252] hover:border-[#0A0A0A] hover:text-[#0A0A0A]"
                    >
                      <EyeOff className="w-3.5 h-3.5" />
                      <span>Ocultar este elemento</span>
                    </button>

                    {selectedTemplateSection && (
                      <button
                        type="button"
                        onClick={() => {
                          commitTemplateUpdate((prev) => {
                            if (deviceModeRef.current === 'mobile') {
                              const baseSecs = prev.mobileSections ?? prev.sections;
                              return {
                                ...prev,
                                mobileCustomHtmlOverride: undefined,
                                mobileEdited: true,
                                mobileSections: baseSecs.map((s) =>
                                  s.id === selectedTemplateSection.id ? { ...s, hidden: true } : s,
                                ),
                              };
                            }
                            return {
                              ...prev,
                              customHtmlOverride: undefined,
                              sections: prev.sections.map((s) =>
                                s.id === selectedTemplateSection.id ? { ...s, hidden: true } : s,
                              ),
                            };
                          });
                          setSelectedElementId(null);
                        }}
                        className="w-full h-9 inline-flex items-center justify-center gap-2 rounded-lg border border-[#E5E5E5] bg-white text-xs font-medium text-[#525252] hover:border-[#0A0A0A] hover:text-[#0A0A0A]"
                      >
                        <EyeOff className="w-3.5 h-3.5" />
                        <span>Ocultar bloco inteiro</span>
                      </button>
                    )}
                  </div>
                )}

                {(hiddenElements.length > 0 || hiddenSections.length > 0) && (
                  <div className="pt-3 border-t border-[#E5E5E5] space-y-2">
                    <h3 className="text-xs font-semibold text-[#0A0A0A]">Itens ocultos</h3>
                    {hiddenElements.map((el) => (
                      <button
                        key={el.id}
                        type="button"
                        onClick={() => updateTemplateElement(el.id, { hidden: false })}
                        className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-dashed border-[#D4D4D4] text-xs text-[#525252] hover:text-[#0A0A0A]"
                      >
                        <span className="truncate">{el.label}</span>
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}

            {editorTab === 'code' && (
              <div className="flex flex-col h-full space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display font-bold text-sm text-[#0A0A0A]">
                      Código index.html
                    </h2>
                    <p className="text-[11px] text-[#525252]">
                      {isLive ? 'HTML real pronto para o seu domínio' : 'Sincronizado com o editor'}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleCopyCode()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E5E5E5] bg-white text-xs font-medium text-[#0A0A0A] hover:bg-[#F5F5F5] whitespace-nowrap"
                  >
                    {copiedCode ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedCode ? 'Copiado' : 'Copiar'}</span>
                  </button>
                </div>

                <textarea
                  value={codeBuffer}
                  onChange={(e) => setCodeBuffer(e.target.value)}
                  spellCheck={false}
                  className="flex-1 min-h-[340px] w-full p-3 rounded-xl border border-[#E5E5E5] bg-[#0A0A0A] text-[#F5F5F5] font-mono text-[11px] leading-relaxed resize-none"
                  aria-label="Código HTML da página clonada"
                />

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleApplyCodeOverride}
                    className="flex-1 h-9 rounded-lg bg-[#0A0A0A] text-white text-xs font-semibold hover:bg-[#171717]"
                  >
                    Aplicar HTML na prévia
                  </button>
                  {activeCustomOverride && (
                    <button
                      type="button"
                      onClick={handleResetCodeOverride}
                      className="h-9 px-3 rounded-lg border border-[#E5E5E5] text-xs font-medium text-[#525252] hover:text-[#0A0A0A] inline-flex items-center gap-1.5"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Restaurar
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Rodapé fixo do painel: botão final para baixar em ZIP pronto para domínio próprio */}
          <div className="p-3 border-t border-[#E5E5E5] bg-[#FAFAFA] shrink-0">
            <button
              type="button"
              onClick={() => void handleExportZip()}
              disabled={isExportingZip}
              className="w-full h-10 inline-flex items-center justify-center gap-2 rounded-lg bg-[#0A0A0A] text-white text-xs font-semibold hover:bg-[#171717] disabled:opacity-70 transition-colors"
            >
              {isExportingZip ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>
                {isExportingZip
                  ? 'Empacotando arquivos...'
                  : 'Baixar ZIP pronto para meu domínio'}
              </span>
            </button>
          </div>
        </aside>

        {/* Área Direita (Canvas / Prévia Editável) */}
        <EditableCanvas
          ref={canvasRef}
          page={page}
          editorTab={editorTab}
          deviceMode={deviceMode}
          selectedElementId={selectedElementId}
          highlightedCheckoutId={highlightedCheckoutId}
          onSelectElement={(id) => {
            setSelectedElementId(id);
            setEditorTab('visual');
          }}
          onSelectCheckout={(id) => {
            const target = page.elements.find((el) => el.id === id);
            if (target) {
              handleOpenIndividualCheckout({
                id: target.id,
                tag: 'a',
                text: target.content,
                href: target.href || '#',
                isCheckout: true,
                provider: target.provider || 'Checkout',
              });
              setEditorTab('checkouts');
            }
          }}
          onSelectLiveElement={handleSelectLiveFromIframe}
          onStyleRestored={(id, color, bgColor) => {
            setSelectedLiveEl((prev) =>
              prev && prev.id === id
                ? { ...prev, color: color || prev.color, bgColor: bgColor ?? prev.bgColor }
                : prev,
            );
          }}
          onElementTransformChange={(payload) => {
            const current = pageRef.current;
            const mode = deviceModeRef.current;
            const baseHtml = mode === 'mobile' ? (current.mobileRawHtml ?? current.rawHtml) : current.rawHtml;
            if (current.mode !== 'live' || !baseHtml) return;
            const patch = {
              offsetX: payload.offsetX,
              offsetY: payload.offsetY,
              fontSize: payload.fontSize,
              boxWidth: payload.boxWidth,
              videoWidth: payload.videoWidth,
              boxPadding: payload.boxPadding,
              singleLine: payload.singleLine,
              iconSize: payload.iconSize,
            };
            const nextHtml = applyPatchToLiveHtml(baseHtml, payload.id, patch);
            recordHistory(undefined, mode);
            const { buttons, images } = extractLiveButtonsAndImages(nextHtml);
            const videos = extractLiveVideos(nextHtml);
            if (mode === 'mobile') {
              onUpdatePage({
                ...current,
                mobileRawHtml: nextHtml,
                mobileButtons: buttons,
                mobileImages: images,
                mobileVideos: videos,
                mobileCustomHtmlOverride: undefined,
                mobileEdited: true,
                updatedAt: new Date().toISOString(),
              });
            } else {
              onUpdatePage({
                ...current,
                rawHtml: nextHtml,
                buttons,
                images,
                videos,
                customHtmlOverride: undefined,
                updatedAt: new Date().toISOString(),
              });
            }
            setSelectedLiveEl((prev) =>
              prev && prev.id === payload.id
                ? {
                    ...prev,
                    ...(payload.offsetX !== undefined ? { offsetX: payload.offsetX } : {}),
                    ...(payload.offsetY !== undefined ? { offsetY: payload.offsetY } : {}),
                    ...(payload.fontSize !== undefined ? { fontSize: payload.fontSize } : {}),
                    ...(payload.boxWidth !== undefined ? { boxWidth: payload.boxWidth } : {}),
                    ...(payload.videoWidth !== undefined ? { videoWidth: payload.videoWidth } : {}),
                    ...(payload.boxPadding !== undefined ? { boxPadding: payload.boxPadding } : {}),
                    ...(payload.singleLine !== undefined ? { singleLine: payload.singleLine } : {}),
                    ...(payload.iconSize !== undefined ? { iconSize: payload.iconSize } : {}),
                  }
                : prev,
            );
          }}
          onAccordionStateChange={(id, open) => {
            setSelectedLiveEl((prev) =>
              prev && prev.id === id ? { ...prev, accordionOpen: open } : prev,
            );
          }}
          onEmptyAccordion={({ controlsId }) => {
            void handleSyncEmptyAccordions(controlsId, false);
          }}
          onPreviewVideo={(vid) =>
            setPreviewVideo({
              ...vid,
              title: vid.title || page.title,
            })
          }
          onInlineVideoChange={setPlayingInlineVideoId}
        />
      </div>

      {/* Image Crop & Resize Modal */}
      {pendingCrop && (
        <ImageCropModal
          sourceUrl={pendingCrop.sourceUrl}
          sourceMime={pendingCrop.sourceMime}
          originalDims={pendingCrop.originalDims}
          label={pendingCrop.label}
          onCancel={() => setPendingCrop(null)}
          onApply={handleApplyCroppedImage}
        />
      )}

      {/* Video Preview Modal (plays natively outside the sandboxed iframe) */}
      <VideoPreviewModal video={previewVideo} onClose={() => setPreviewVideo(null)} />

      {/* Feedback Toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-lg bg-[#0A0A0A] text-white text-xs font-medium shadow-lg flex items-center gap-2"
        >
          <Check className="w-3.5 h-3.5 shrink-0" />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
}
