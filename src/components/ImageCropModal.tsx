import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Crop,
  Loader2,
  Lock,
  Maximize2,
  Move,
  RotateCw,
  Unlock,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';

export interface ImageCropResult {
  dataUrl: string;
  width: number;
  height: number;
}

export interface OriginalImageDimensions {
  width: number;
  height: number;
  naturalWidth?: number;
  naturalHeight?: number;
}

interface ImageCropModalProps {
  sourceUrl: string;
  sourceMime?: string;
  originalDims?: OriginalImageDimensions | null;
  label?: string;
  onCancel: () => void;
  onApply: (result: ImageCropResult) => void;
}

interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

type HandleDir = 'move' | 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se';

const KNOWN_RATIOS: Array<{ w: number; h: number; label: string; hint: string }> = [
  { w: 1, h: 1, label: '1:1', hint: 'Quadrada' },
  { w: 4, h: 3, label: '4:3', hint: 'Horizontal padrão' },
  { w: 3, h: 2, label: '3:2', hint: 'Foto horizontal' },
  { w: 16, h: 9, label: '16:9', hint: 'Widescreen' },
  { w: 21, h: 9, label: '21:9', hint: 'Banner largo' },
  { w: 4, h: 5, label: '4:5', hint: 'Feed vertical' },
  { w: 3, h: 4, label: '3:4', hint: 'Vertical padrão' },
  { w: 2, h: 3, label: '2:3', hint: 'Foto vertical' },
  { w: 9, h: 16, label: '9:16', hint: 'Stories / Reels' },
];

const PRESET_RATIOS: Array<{ id: string; label: string; ratio: number | null }> = [
  { id: 'free', label: 'Livre', ratio: null },
  { id: '1:1', label: '1:1', ratio: 1 },
  { id: '4:3', label: '4:3', ratio: 4 / 3 },
  { id: '16:9', label: '16:9', ratio: 16 / 9 },
  { id: '4:5', label: '4:5', ratio: 4 / 5 },
  { id: '3:4', label: '3:4', ratio: 3 / 4 },
  { id: '3:2', label: '3:2', ratio: 3 / 2 },
  { id: '9:16', label: '9:16', ratio: 9 / 16 },
];

function gcd(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

export function formatAspectRatioInfo(w: number, h: number): { label: string; hint: string } {
  if (!w || !h || w <= 0 || h <= 0) return { label: '—', hint: '' };
  const r = w / h;
  for (const known of KNOWN_RATIOS) {
    const kr = known.w / known.h;
    if (Math.abs(r - kr) / kr <= 0.045) {
      return { label: known.label, hint: known.hint };
    }
  }
  const d = gcd(w, h);
  const rw = Math.round(w / d);
  const rh = Math.round(h / d);
  if (rw <= 30 && rh <= 30) {
    return {
      label: `${rw}:${rh}`,
      hint: r > 1.05 ? 'Horizontal' : r < 0.95 ? 'Vertical' : 'Quadrada',
    };
  }
  return {
    label: `${r.toFixed(2)}:1`,
    hint: r > 1.05 ? 'Horizontal' : r < 0.95 ? 'Vertical' : 'Quadrada',
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function computeMaxCenteredCrop(rotW: number, rotH: number, ratio: number | null): CropRect {
  if (!ratio || ratio <= 0) {
    return { x: 0, y: 0, w: rotW, h: rotH };
  }
  let w = rotW;
  let h = rotW / ratio;
  if (h > rotH) {
    h = rotH;
    w = rotH * ratio;
  }
  return {
    x: (rotW - w) / 2,
    y: (rotH - h) / 2,
    w,
    h,
  };
}

function hasTransparentPixels(canvas: HTMLCanvasElement): boolean {
  const sample = document.createElement('canvas');
  const maxDim = 96;
  const s = Math.min(1, maxDim / Math.max(canvas.width, canvas.height));
  sample.width = Math.max(1, Math.round(canvas.width * s));
  sample.height = Math.max(1, Math.round(canvas.height * s));
  const ctx = sample.getContext('2d');
  if (!ctx) return false;
  ctx.drawImage(canvas, 0, 0, sample.width, sample.height);
  try {
    const data = ctx.getImageData(0, 0, sample.width, sample.height).data;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 248) return true;
    }
  } catch {
    return false;
  }
  return false;
}

function buildRotatedCanvas(img: HTMLImageElement, rotation: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  const swapped = rotation === 90 || rotation === 270;
  canvas.width = swapped ? img.naturalHeight : img.naturalWidth;
  canvas.height = swapped ? img.naturalWidth : img.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
  }
  return canvas;
}

export function ImageCropModal({
  sourceUrl,
  sourceMime,
  originalDims,
  label,
  onCancel,
  onApply,
}: ImageCropModalProps) {
  const origW = originalDims?.width && originalDims.width > 0 ? Math.round(originalDims.width) : 0;
  const origH = originalDims?.height && originalDims.height > 0 ? Math.round(originalDims.height) : 0;
  const hasOriginalDims = origW > 0 && origH > 0;
  const originalRatio = hasOriginalDims ? origW / origH : null;

  const originalRatioInfo = useMemo(
    () => (hasOriginalDims ? formatAspectRatioInfo(origW, origH) : null),
    [hasOriginalDims, origW, origH],
  );

  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [rotation, setRotation] = useState<number>(0);
  const [rotDims, setRotDims] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [previewSrc, setPreviewSrc] = useState<string>('');
  const [activePreset, setActivePreset] = useState<string>(hasOriginalDims ? 'original' : 'free');
  const [lockedRatio, setLockedRatio] = useState<number | null>(originalRatio);
  const [crop, setCrop] = useState<CropRect>({ x: 0, y: 0, w: 0, h: 0 });
  const [outW, setOutW] = useState<number>(0);
  const [outH, setOutH] = useState<number>(0);
  const [lockOutputRatio, setLockOutputRatio] = useState(true);
  const [stageBounds, setStageBounds] = useState<{ w: number; h: number }>({ w: 640, h: 420 });
  const [isApplying, setIsApplying] = useState(false);

  const rawImgRef = useRef<HTMLImageElement | null>(null);
  const rotatedCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    dir: HandleDir;
    pointerId: number;
    captureEl: HTMLElement | null;
    startX: number;
    startY: number;
    startCrop: CropRect;
    scale: number;
    rotW: number;
    rotH: number;
    ratio: number | null;
  } | null>(null);

  // Measure available stage size smoothly
  useEffect(() => {
    const updateBounds = () => {
      if (!stageRef.current) return;
      const r = stageRef.current.getBoundingClientRect();
      if (r.width > 80 && r.height > 80) {
        setStageBounds({ w: r.width - 32, h: r.height - 32 });
      }
    };
    updateBounds();
    window.addEventListener('resize', updateBounds);
    return () => window.removeEventListener('resize', updateBounds);
  }, []);

  // Load source image safely (proxy external http(s) URLs so canvas export is never tainted)
  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setLoadError(null);

    const loadOne = (url: string, withCors: boolean) =>
      new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        if (withCors) img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('Falha ao carregar imagem'));
        img.src = url;
      });

    const run = async () => {
      try {
        let img: HTMLImageElement;
        if (/^https?:\/\//i.test(sourceUrl)) {
          const proxied = `/api/proxy-asset?url=${encodeURIComponent(sourceUrl)}`;
          try {
            img = await loadOne(proxied, false);
          } catch {
            img = await loadOne(sourceUrl, true);
          }
        } else {
          img = await loadOne(sourceUrl, false);
        }
        if (cancelled) return;
        rawImgRef.current = img;
        const rotCanvas = buildRotatedCanvas(img, 0);
        rotatedCanvasRef.current = rotCanvas;
        setRotation(0);
        setRotDims({ w: rotCanvas.width, h: rotCanvas.height });
        setPreviewSrc(sourceUrl.startsWith('data:') ? sourceUrl : rotCanvas.toDataURL('image/png'));

        const initialCrop = computeMaxCenteredCrop(rotCanvas.width, rotCanvas.height, originalRatio);
        setCrop(initialCrop);
        if (hasOriginalDims) {
          setOutW(origW);
          setOutH(origH);
        } else {
          const maxOut = 1400;
          const s = Math.min(1, maxOut / Math.max(initialCrop.w, initialCrop.h));
          setOutW(Math.max(16, Math.round(initialCrop.w * s)));
          setOutH(Math.max(16, Math.round(initialCrop.h * s)));
        }
        setIsLoading(false);
      } catch {
        if (cancelled) return;
        setLoadError('Não foi possível abrir esta imagem para recorte. Você pode aplicá-la sem recortar.');
        setIsLoading(false);
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [sourceUrl, originalRatio, hasOriginalDims, origW, origH]);

  // Close on Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !dragRef.current) {
        onCancel();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  // Keep output dims proportional to crop rect when lockOutputRatio is on
  const syncOutputFromCrop = useCallback(
    (nextCrop: CropRect) => {
      if (!nextCrop.w || !nextCrop.h) return;
      const cropRatio = nextCrop.w / nextCrop.h;
      if (hasOriginalDims && Math.abs(cropRatio - origW / origH) / (origW / origH) <= 0.04) {
        setOutW(origW);
        setOutH(origH);
        return;
      }
      const maxOut = 1600;
      const s = Math.min(1, maxOut / Math.max(nextCrop.w, nextCrop.h));
      setOutW(Math.max(16, Math.round(nextCrop.w * s)));
      setOutH(Math.max(16, Math.round(nextCrop.h * s)));
    },
    [hasOriginalDims, origW, origH],
  );

  // Display geometry (image always fits cleanly inside stage)
  const displayScale = useMemo(() => {
    if (!rotDims.w || !rotDims.h) return 1;
    return Math.min(stageBounds.w / rotDims.w, stageBounds.h / rotDims.h, 1.5);
  }, [rotDims, stageBounds]);

  const dispW = Math.max(1, Math.round(rotDims.w * displayScale));
  const dispH = Math.max(1, Math.round(rotDims.h * displayScale));

  const maxCropForRatio = useMemo(
    () => (rotDims.w && rotDims.h ? computeMaxCenteredCrop(rotDims.w, rotDims.h, lockedRatio) : null),
    [rotDims, lockedRatio],
  );

  const zoomPercent = useMemo(() => {
    if (!maxCropForRatio || !crop.w || !crop.h) return 100;
    const z = Math.min(maxCropForRatio.w / crop.w, maxCropForRatio.h / crop.h);
    return clamp(Math.round(z * 100), 100, 400);
  }, [maxCropForRatio, crop.w, crop.h]);

  const uploadedRatioInfo = useMemo(
    () => (rotDims.w && rotDims.h ? formatAspectRatioInfo(rotDims.w, rotDims.h) : null),
    [rotDims],
  );

  const cropRatioInfo = useMemo(
    () => (crop.w && crop.h ? formatAspectRatioInfo(Math.round(crop.w), Math.round(crop.h)) : null),
    [crop.w, crop.h],
  );

  const ratioMatchStatus = useMemo<'ideal' | 'close' | 'mismatch' | 'unknown'>(() => {
    if (!hasOriginalDims || !crop.w || !crop.h) return 'unknown';
    const targetR = origW / origH;
    const currentR = outW > 0 && outH > 0 ? outW / outH : crop.w / crop.h;
    const diff = Math.abs(currentR - targetR) / targetR;
    if (diff <= 0.05) return 'ideal';
    if (diff <= 0.16) return 'close';
    return 'mismatch';
  }, [hasOriginalDims, origW, origH, crop.w, crop.h, outW, outH]);

  const applyPreset = (id: string, ratio: number | null) => {
    setActivePreset(id);
    setLockedRatio(ratio);
    if (!rotDims.w || !rotDims.h) return;
    const next = computeMaxCenteredCrop(rotDims.w, rotDims.h, ratio);
    setCrop(next);
    syncOutputFromCrop(next);
  };

  const handleRotate = () => {
    const img = rawImgRef.current;
    if (!img) return;
    const nextRot = (rotation + 90) % 360;
    const rotCanvas = buildRotatedCanvas(img, nextRot);
    rotatedCanvasRef.current = rotCanvas;
    setRotation(nextRot);
    setRotDims({ w: rotCanvas.width, h: rotCanvas.height });
    setPreviewSrc(rotCanvas.toDataURL('image/png'));
    const nextCrop = computeMaxCenteredCrop(rotCanvas.width, rotCanvas.height, lockedRatio);
    setCrop(nextCrop);
    syncOutputFromCrop(nextCrop);
  };

  const handleZoomChange = (nextPct: number) => {
    if (!maxCropForRatio || !rotDims.w || !rotDims.h) return;
    const z = clamp(nextPct / 100, 1, 4);
    const targetW = clamp(maxCropForRatio.w / z, Math.min(24, rotDims.w), rotDims.w);
    const targetH = clamp(maxCropForRatio.h / z, Math.min(24, rotDims.h), rotDims.h);
    const centerX = crop.x + crop.w / 2;
    const centerY = crop.y + crop.h / 2;
    const nextCrop: CropRect = {
      x: clamp(centerX - targetW / 2, 0, rotDims.w - targetW),
      y: clamp(centerY - targetH / 2, 0, rotDims.h - targetH),
      w: targetW,
      h: targetH,
    };
    setCrop(nextCrop);
  };

  const handleCenterCrop = () => {
    if (!rotDims.w || !rotDims.h) return;
    setCrop((prev) => ({
      ...prev,
      x: (rotDims.w - prev.w) / 2,
      y: (rotDims.h - prev.h) / 2,
    }));
  };

  const handleFullImageNoCrop = () => {
    if (!rotDims.w || !rotDims.h) return;
    setActivePreset('free');
    setLockedRatio(null);
    const next: CropRect = { x: 0, y: 0, w: rotDims.w, h: rotDims.h };
    setCrop(next);
    syncOutputFromCrop(next);
  };

  // Drag / 8-handle resize with failsafe pointer release
  const startCropDrag = (e: React.PointerEvent<HTMLElement>, dir: HandleDir) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const target = e.currentTarget;
    try {
      target.setPointerCapture(e.pointerId);
    } catch {
      // ignore pointer capture issues
    }
    dragRef.current = {
      dir,
      pointerId: e.pointerId,
      captureEl: target,
      startX: e.clientX,
      startY: e.clientY,
      startCrop: { ...crop },
      scale: displayScale,
      rotW: rotDims.w,
      rotH: rotDims.h,
      ratio: lockedRatio,
    };
  };

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      if (e.pointerType === 'mouse' && e.buttons === 0) {
        onUp();
        return;
      }
      if (e.pointerId !== d.pointerId) return;
      e.preventDefault();

      const dx = (e.clientX - d.startX) / d.scale;
      const dy = (e.clientY - d.startY) / d.scale;
      const minSize = Math.max(16, Math.min(d.rotW, d.rotH) * 0.06);
      const s = d.startCrop;

      if (d.dir === 'move') {
        const nextX = clamp(s.x + dx, 0, d.rotW - s.w);
        const nextY = clamp(s.y + dy, 0, d.rotH - s.h);
        setCrop({ x: nextX, y: nextY, w: s.w, h: s.h });
        return;
      }

      if (!d.ratio) {
        // Freeform resize
        let left = s.x;
        let top = s.y;
        let right = s.x + s.w;
        let bottom = s.y + s.h;
        if (d.dir.includes('w')) left = clamp(s.x + dx, 0, right - minSize);
        if (d.dir.includes('e')) right = clamp(s.x + s.w + dx, left + minSize, d.rotW);
        if (d.dir.includes('n')) top = clamp(s.y + dy, 0, bottom - minSize);
        if (d.dir.includes('s')) bottom = clamp(s.y + s.h + dy, top + minSize, d.rotH);
        const next = { x: left, y: top, w: right - left, h: bottom - top };
        setCrop(next);
        return;
      }

      // Locked aspect-ratio resize
      const r = d.ratio;
      const anchorRight = s.x + s.w;
      const anchorBottom = s.y + s.h;
      const centerX = s.x + s.w / 2;
      const centerY = s.y + s.h / 2;

      let w = s.w;
      let h = s.h;
      let x = s.x;
      let y = s.y;

      if (d.dir === 'se') {
        w = Math.max(minSize, s.w + dx, (s.h + dy) * r);
        w = Math.min(w, d.rotW - s.x, (d.rotH - s.y) * r);
        h = w / r;
        x = s.x;
        y = s.y;
      } else if (d.dir === 'sw') {
        w = Math.max(minSize, s.w - dx, (s.h + dy) * r);
        w = Math.min(w, anchorRight, (d.rotH - s.y) * r);
        h = w / r;
        x = anchorRight - w;
        y = s.y;
      } else if (d.dir === 'ne') {
        w = Math.max(minSize, s.w + dx, (s.h - dy) * r);
        w = Math.min(w, d.rotW - s.x, anchorBottom * r);
        h = w / r;
        x = s.x;
        y = anchorBottom - h;
      } else if (d.dir === 'nw') {
        w = Math.max(minSize, s.w - dx, (s.h - dy) * r);
        w = Math.min(w, anchorRight, anchorBottom * r);
        h = w / r;
        x = anchorRight - w;
        y = anchorBottom - h;
      } else if (d.dir === 'e' || d.dir === 'w') {
        const deltaW = d.dir === 'e' ? dx : -dx;
        const maxWFromRight = d.dir === 'e' ? d.rotW - s.x : anchorRight;
        const maxWFromHeight = Math.min(centerY, d.rotH - centerY) * 2 * r;
        w = clamp(s.w + deltaW, minSize, Math.min(maxWFromRight, maxWFromHeight));
        h = w / r;
        x = d.dir === 'e' ? s.x : anchorRight - w;
        y = clamp(centerY - h / 2, 0, d.rotH - h);
      } else if (d.dir === 's' || d.dir === 'n') {
        const deltaH = d.dir === 's' ? dy : -dy;
        const maxHFromY = d.dir === 's' ? d.rotH - s.y : anchorBottom;
        const maxHFromWidth = (Math.min(centerX, d.rotW - centerX) * 2) / r;
        h = clamp(s.h + deltaH, minSize, Math.min(maxHFromY, maxHFromWidth));
        w = h * r;
        x = clamp(centerX - w / 2, 0, d.rotW - w);
        y = d.dir === 's' ? s.y : anchorBottom - h;
      }

      setCrop({ x, y, w, h });
    };

    const onUp = () => {
      const d = dragRef.current;
      if (!d) return;
      if (d.captureEl) {
        try {
          d.captureEl.releasePointerCapture(d.pointerId);
        } catch {
          // ignore
        }
      }
      dragRef.current = null;
      setCrop((latest) => {
        if (!d.ratio) syncOutputFromCrop(latest);
        return latest;
      });
    };

    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onUp, true);
    window.addEventListener('blur', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onUp, true);
      window.removeEventListener('blur', onUp);
    };
  }, [syncOutputFromCrop]);

  const handleOutWidthChange = (rawVal: string) => {
    const val = parseInt(rawVal, 10);
    if (Number.isNaN(val)) return;
    const clampedW = clamp(val, 16, 2400);
    setOutW(clampedW);
    if (lockOutputRatio && crop.w > 0 && crop.h > 0) {
      setOutH(clamp(Math.round((clampedW * crop.h) / crop.w), 16, 2400));
    }
  };

  const handleOutHeightChange = (rawVal: string) => {
    const val = parseInt(rawVal, 10);
    if (Number.isNaN(val)) return;
    const clampedH = clamp(val, 16, 2400);
    setOutH(clampedH);
    if (lockOutputRatio && crop.w > 0 && crop.h > 0) {
      setOutW(clamp(Math.round((clampedH * crop.w) / crop.h), 16, 2400));
    }
  };

  const handleApplyCrop = () => {
    const rotCanvas = rotatedCanvasRef.current;
    if (!rotCanvas || !crop.w || !crop.h) return;
    setIsApplying(true);
    try {
      const targetW = clamp(Math.round(outW || crop.w), 16, 2400);
      const targetH = clamp(Math.round(outH || crop.h), 16, 2400);
      const outCanvas = document.createElement('canvas');
      outCanvas.width = targetW;
      outCanvas.height = targetH;
      const ctx = outCanvas.getContext('2d');
      if (!ctx) {
        onApply({ dataUrl: sourceUrl, width: Math.round(crop.w), height: Math.round(crop.h) });
        return;
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(
        rotCanvas,
        Math.round(crop.x),
        Math.round(crop.y),
        Math.max(1, Math.round(crop.w)),
        Math.max(1, Math.round(crop.h)),
        0,
        0,
        targetW,
        targetH,
      );

      const maybeTransparent =
        sourceMime === 'image/png' ||
        sourceMime === 'image/webp' ||
        sourceUrl.startsWith('data:image/png') ||
        sourceUrl.startsWith('data:image/webp');
      const keepPng = maybeTransparent && hasTransparentPixels(outCanvas);
      const dataUrl = keepPng
        ? outCanvas.toDataURL('image/png')
        : outCanvas.toDataURL('image/jpeg', 0.9);
      onApply({ dataUrl, width: targetW, height: targetH });
    } catch {
      onApply({ dataUrl: sourceUrl, width: rotDims.w, height: rotDims.h });
    } finally {
      setIsApplying(false);
    }
  };

  const cropBoxLeft = Math.round(crop.x * displayScale);
  const cropBoxTop = Math.round(crop.y * displayScale);
  const cropBoxW = Math.max(8, Math.round(crop.w * displayScale));
  const cropBoxH = Math.max(8, Math.round(crop.h * displayScale));

  const handles: Array<{ dir: HandleDir; className: string; label: string }> = [
    { dir: 'nw', className: '-top-1.5 -left-1.5 cursor-nwse-resize', label: 'Redimensionar canto superior esquerdo' },
    { dir: 'n', className: '-top-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize', label: 'Redimensionar topo' },
    { dir: 'ne', className: '-top-1.5 -right-1.5 cursor-nesw-resize', label: 'Redimensionar canto superior direito' },
    { dir: 'e', className: 'top-1/2 -right-1.5 -translate-y-1/2 cursor-ew-resize', label: 'Redimensionar direita' },
    { dir: 'se', className: '-bottom-1.5 -right-1.5 cursor-nwse-resize', label: 'Redimensionar canto inferior direito' },
    { dir: 's', className: '-bottom-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize', label: 'Redimensionar base' },
    { dir: 'sw', className: '-bottom-1.5 -left-1.5 cursor-nesw-resize', label: 'Redimensionar canto inferior esquerdo' },
    { dir: 'w', className: 'top-1/2 -left-1.5 -translate-y-1/2 cursor-ew-resize', label: 'Redimensionar esquerda' },
  ];

  return (
    <div
      className="fixed inset-0 z-[100] bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="crop-modal-title"
    >
      <div className="w-full max-w-5xl max-h-[92vh] bg-white border border-[#E5E5E5] rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#E5E5E5] flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Crop className="w-4 h-4 text-[#0A0A0A] shrink-0" />
              <h2 id="crop-modal-title" className="font-display font-bold text-sm text-[#0A0A0A] truncate">
                Recortar e dimensionar imagem
              </h2>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#525252] tabular-nums">
              {hasOriginalDims && originalRatioInfo ? (
                <>
                  <span>
                    Espaço original: <strong className="text-[#0A0A0A]">{origW} × {origH} px</strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Proporção ideal: <strong className="text-[#0A0A0A]">{originalRatioInfo.label}</strong>
                    {originalRatioInfo.hint ? ` (${originalRatioInfo.hint})` : ''}
                  </span>
                </>
              ) : (
                <span>Ajuste o recorte e o tamanho desejado antes de aplicar.</span>
              )}
              {label && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="truncate max-w-[200px]">{label}</span>
                </>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#525252] hover:bg-[#F5F5F5] hover:text-[#0A0A0A] transition-colors shrink-0"
            aria-label="Fechar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
          {/* Interactive Crop Stage */}
          <div
            ref={stageRef}
            className="relative flex-1 min-h-[300px] lg:min-h-[460px] bg-[#141414] flex items-center justify-center p-4 overflow-hidden select-none"
          >
            {isLoading ? (
              <div className="flex flex-col items-center gap-2 text-white/80 text-xs">
                <Loader2 className="w-5 h-5 animate-spin" />
                <span>Carregando imagem...</span>
              </div>
            ) : loadError ? (
              <div className="max-w-sm text-center space-y-2 p-4 rounded-xl bg-white/10 text-white text-xs">
                <AlertTriangle className="w-5 h-5 mx-auto text-amber-400" />
                <p>{loadError}</p>
              </div>
            ) : (
              <div
                className="relative overflow-hidden shadow-2xl"
                style={{ width: dispW, height: dispH }}
              >
                <img
                  src={previewSrc}
                  alt="Prévia para recorte"
                  draggable={false}
                  className="block w-full h-full pointer-events-none select-none"
                  style={{
                    backgroundImage:
                      'linear-gradient(45deg, #2a2a2a 25%, transparent 25%), linear-gradient(-45deg, #2a2a2a 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #2a2a2a 75%), linear-gradient(-45deg, transparent 75%, #2a2a2a 75%)',
                    backgroundSize: '16px 16px',
                    backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0px',
                    backgroundColor: '#1f1f1f',
                  }}
                />

                {/* Crop selection box with dimmed outer scrim */}
                <div
                  role="application"
                  aria-label="Área de recorte — arraste para mover"
                  onPointerDown={(e) => startCropDrag(e, 'move')}
                  className="absolute border-2 border-white cursor-move"
                  style={{
                    left: cropBoxLeft,
                    top: cropBoxTop,
                    width: cropBoxW,
                    height: cropBoxH,
                    boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.58)',
                    touchAction: 'none',
                  }}
                >
                  {/* Rule of thirds grid */}
                  <div className="absolute inset-0 pointer-events-none">
                    <div className="absolute top-0 bottom-0 left-1/3 w-px bg-white/35" />
                    <div className="absolute top-0 bottom-0 left-2/3 w-px bg-white/35" />
                    <div className="absolute left-0 right-0 top-1/3 h-px bg-white/35" />
                    <div className="absolute left-0 right-0 top-2/3 h-px bg-white/35" />
                  </div>

                  {/* Floating ratio/dimension label inside top-left corner */}
                  <div className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/75 text-white text-[10px] font-medium tabular-nums pointer-events-none whitespace-nowrap">
                    {Math.round(crop.w)} × {Math.round(crop.h)} · {cropRatioInfo?.label}
                  </div>

                  {/* 8 Resize handles */}
                  {handles.map((h) => (
                    <button
                      key={h.dir}
                      type="button"
                      aria-label={h.label}
                      onPointerDown={(e) => startCropDrag(e, h.dir)}
                      className={`absolute w-3.5 h-3.5 rounded-[3px] bg-white border border-[#0A0A0A] shadow-sm ${h.className}`}
                      style={{ touchAction: 'none' }}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Controls Sidebar */}
          <div className="w-full lg:w-[296px] shrink-0 border-t lg:border-t-0 lg:border-l border-[#E5E5E5] bg-[#FAFAFA] p-4 overflow-y-auto space-y-4">
            {/* Dimensions & Ratio Match Summary */}
            <div className="space-y-2 pb-3.5 border-b border-[#E5E5E5]">
              <p className="text-[11px] font-semibold text-[#0A0A0A]">Dimensões e proporção</p>
              <div className="space-y-1.5 text-[11px] tabular-nums">
                {hasOriginalDims && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#525252]">Original na página</span>
                    <span className="font-semibold text-[#0A0A0A]">
                      {origW} × {origH} px · {originalRatioInfo?.label}
                    </span>
                  </div>
                )}
                {originalDims?.naturalWidth &&
                  originalDims?.naturalHeight &&
                  (Math.abs(originalDims.naturalWidth - origW) > 10 ||
                    Math.abs(originalDims.naturalHeight - origH) > 10) && (
                    <div className="flex items-center justify-between gap-2 text-[10px]">
                      <span className="text-[#737373]">Arquivo original</span>
                      <span className="text-[#525252]">
                        {originalDims.naturalWidth} × {originalDims.naturalHeight} px
                      </span>
                    </div>
                  )}
                {rotDims.w > 0 && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#525252]">Sua imagem</span>
                    <span className="font-medium text-[#0A0A0A]">
                      {rotDims.w} × {rotDims.h} px · {uploadedRatioInfo?.label}
                    </span>
                  </div>
                )}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#525252]">Recorte final</span>
                  <span className="font-semibold text-[#0A0A0A]">
                    {outW} × {outH} px · {cropRatioInfo?.label}
                  </span>
                </div>
              </div>

              {hasOriginalDims && ratioMatchStatus !== 'unknown' && (
                <div
                  className={`mt-2 px-2.5 py-2 rounded-lg text-[11px] leading-snug flex items-start gap-2 border ${
                    ratioMatchStatus === 'ideal'
                      ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#166534]'
                      : ratioMatchStatus === 'close'
                        ? 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]'
                        : 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
                  }`}
                >
                  {ratioMatchStatus === 'ideal' ? (
                    <Check className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  )}
                  <div className="space-y-1">
                    <p className="font-medium">
                      {ratioMatchStatus === 'ideal'
                        ? 'Proporção ideal para este espaço.'
                        : ratioMatchStatus === 'close'
                          ? `Proporção próxima (ideal: ${originalRatioInfo?.label}).`
                          : `Proporção diferente da original (${originalRatioInfo?.label}) — pode cortar ou distorcer.`}
                    </p>
                    {ratioMatchStatus !== 'ideal' && originalRatio && (
                      <button
                        type="button"
                        onClick={() => applyPreset('original', originalRatio)}
                        className="underline underline-offset-2 font-semibold hover:opacity-80"
                      >
                        Ajustar à proporção original
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Aspect Ratio Presets */}
            <div className="space-y-2 pb-3.5 border-b border-[#E5E5E5]">
              <p className="text-[11px] font-semibold text-[#0A0A0A]">Proporção do recorte</p>
              {hasOriginalDims && originalRatioInfo && (
                <button
                  type="button"
                  onClick={() => applyPreset('original', originalRatio)}
                  className={`w-full h-8 px-2.5 rounded-lg text-[11px] font-semibold border transition-colors whitespace-nowrap ${
                    activePreset === 'original'
                      ? 'bg-[#0A0A0A] text-white border-[#0A0A0A]'
                      : 'bg-white text-[#0A0A0A] border-[#D4D4D4] hover:border-[#0A0A0A]'
                  }`}
                >
                  Original ({originalRatioInfo.label} · {origW}×{origH})
                </button>
              )}
              <div className="grid grid-cols-4 gap-1.5">
                {PRESET_RATIOS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => applyPreset(preset.id, preset.ratio)}
                    className={`h-7 rounded-md text-[11px] font-medium border transition-colors whitespace-nowrap ${
                      activePreset === preset.id
                        ? 'bg-[#0A0A0A] text-white border-[#0A0A0A]'
                        : 'bg-white text-[#525252] border-[#E5E5E5] hover:border-[#0A0A0A] hover:text-[#0A0A0A]'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Zoom & Quick Actions */}
            <div className="space-y-2.5 pb-3.5 border-b border-[#E5E5E5]">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-[#0A0A0A]">Zoom do recorte</span>
                <span className="font-mono text-[#525252] tabular-nums">{zoomPercent}%</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleZoomChange(zoomPercent - 15)}
                  className="w-7 h-7 rounded-md border border-[#D4D4D4] bg-white inline-flex items-center justify-center text-[#0A0A0A] hover:bg-[#F5F5F5] shrink-0"
                  aria-label="Diminuir zoom"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <input
                  type="range"
                  min={100}
                  max={400}
                  step={5}
                  value={zoomPercent}
                  onChange={(e) => handleZoomChange(Number(e.target.value))}
                  aria-label="Zoom do recorte"
                  className="flex-1 accent-[#0A0A0A]"
                />
                <button
                  type="button"
                  onClick={() => handleZoomChange(zoomPercent + 15)}
                  className="w-7 h-7 rounded-md border border-[#D4D4D4] bg-white inline-flex items-center justify-center text-[#0A0A0A] hover:bg-[#F5F5F5] shrink-0"
                  aria-label="Aumentar zoom"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={handleCenterCrop}
                  className="h-8 px-2 rounded-lg border border-[#E5E5E5] bg-white text-[10px] font-medium text-[#0A0A0A] hover:border-[#0A0A0A] inline-flex items-center justify-center gap-1 whitespace-nowrap"
                >
                  <Move className="w-3 h-3 shrink-0" />
                  <span>Centralizar</span>
                </button>
                <button
                  type="button"
                  onClick={handleRotate}
                  className="h-8 px-2 rounded-lg border border-[#E5E5E5] bg-white text-[10px] font-medium text-[#0A0A0A] hover:border-[#0A0A0A] inline-flex items-center justify-center gap-1 whitespace-nowrap"
                >
                  <RotateCw className="w-3 h-3 shrink-0" />
                  <span>Girar 90°</span>
                </button>
                <button
                  type="button"
                  onClick={handleFullImageNoCrop}
                  className="h-8 px-2 rounded-lg border border-[#E5E5E5] bg-white text-[10px] font-medium text-[#0A0A0A] hover:border-[#0A0A0A] inline-flex items-center justify-center gap-1 whitespace-nowrap"
                >
                  <Maximize2 className="w-3 h-3 shrink-0" />
                  <span>Inteira</span>
                </button>
              </div>
            </div>

            {/* Output Dimensions */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-semibold text-[#0A0A0A]">Tamanho final (px)</p>
                <button
                  type="button"
                  onClick={() => setLockOutputRatio((prev) => !prev)}
                  className="inline-flex items-center gap-1 text-[10px] font-medium text-[#525252] hover:text-[#0A0A0A]"
                  title={lockOutputRatio ? 'Proporção travada' : 'Proporção livre'}
                >
                  {lockOutputRatio ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                  <span>{lockOutputRatio ? 'Travada' : 'Livre'}</span>
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="block text-[10px] text-[#525252]">Largura (px)</span>
                  <input
                    type="number"
                    min={16}
                    max={2400}
                    value={outW || ''}
                    onChange={(e) => handleOutWidthChange(e.target.value)}
                    className="w-full h-8 px-2 rounded-lg border border-[#D4D4D4] bg-white text-xs font-mono tabular-nums text-[#0A0A0A] focus:border-[#0A0A0A]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="block text-[10px] text-[#525252]">Altura (px)</span>
                  <input
                    type="number"
                    min={16}
                    max={2400}
                    value={outH || ''}
                    onChange={(e) => handleOutHeightChange(e.target.value)}
                    className="w-full h-8 px-2 rounded-lg border border-[#D4D4D4] bg-white text-xs font-mono tabular-nums text-[#0A0A0A] focus:border-[#0A0A0A]"
                  />
                </label>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px]">
                {hasOriginalDims && (
                  <button
                    type="button"
                    onClick={() => {
                      setOutW(origW);
                      setOutH(origH);
                    }}
                    className="text-[#525252] hover:text-[#0A0A0A] underline underline-offset-2 tabular-nums"
                  >
                    Original ({origW}×{origH})
                  </button>
                )}
                {crop.w > 0 && crop.h > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setOutW(Math.max(16, Math.round(crop.w)));
                      setOutH(Math.max(16, Math.round(crop.h)));
                    }}
                    className="text-[#525252] hover:text-[#0A0A0A] underline underline-offset-2 tabular-nums"
                  >
                    Resolução do recorte ({Math.round(crop.w)}×{Math.round(crop.h)})
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[#E5E5E5] bg-white flex flex-wrap items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={() =>
              onApply({
                dataUrl: sourceUrl,
                width: rotDims.w || origW || 0,
                height: rotDims.h || origH || 0,
              })
            }
            className="h-9 px-3 rounded-lg border border-[#E5E5E5] text-xs font-medium text-[#525252] hover:border-[#0A0A0A] hover:text-[#0A0A0A] transition-colors whitespace-nowrap"
          >
            Usar sem recortar
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onCancel}
              className="h-9 px-3.5 rounded-lg border border-[#D4D4D4] text-xs font-medium text-[#0A0A0A] hover:bg-[#F5F5F5] transition-colors whitespace-nowrap"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={isLoading || Boolean(loadError) || isApplying}
              onClick={handleApplyCrop}
              className="h-9 px-4 rounded-lg bg-[#0A0A0A] text-white text-xs font-semibold hover:bg-[#171717] disabled:opacity-40 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              {isApplying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
              <span>Aplicar imagem</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
