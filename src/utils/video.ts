export type VideoProvider =
  | 'youtube'
  | 'vimeo'
  | 'wistia'
  | 'dailymotion'
  | 'loom'
  | 'pandavideo'
  | 'converteai'
  | 'bunny'
  | 'cloudflare'
  | 'direct'
  | 'generic';

export interface ParsedVideoUrl {
  provider: VideoProvider;
  id: string;
  originalUrl: string;
  embedUrl: string;
  autoplayEmbedUrl: string;
  thumbUrl: string;
  isDirect: boolean;
  defaultRatio?: string;
}

export function isSafeHttpUrl(raw: string): boolean {
  const value = (raw || '').trim();
  if (!value) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function normalizeVideoInputUrl(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^\/\//.test(trimmed)) return `https:${trimmed}`;
  if (
    /^(www\.)?(youtube\.com|youtube-nocookie\.com|youtu\.be|vimeo\.com|player\.vimeo\.com|loom\.com|dailymotion\.com|dai\.ly|fast\.wistia\.net|player-[a-z0-9-]+\.pandavideo\.com\.br|iframe\.mediadelivery\.net|scripts\.converteai\.net)/i.test(
      trimmed,
    )
  ) {
    return `https://${trimmed}`;
  }
  return trimmed;
}

export function mapElementorAspectRatio(raw?: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const key = raw.trim().replace(/\s+/g, '');
  if (/^\d+\/\d+$/.test(key)) {
    const [w, h] = key.split('/');
    return `${w} / ${h}`;
  }
  switch (key) {
    case '169':
      return '16 / 9';
    case '916':
      return '9 / 16';
    case '219':
      return '21 / 9';
    case '43':
      return '4 / 3';
    case '32':
      return '3 / 2';
    case '11':
      return '1 / 1';
    case '45':
      return '4 / 5';
    default:
      return undefined;
  }
}

export function parseVideoUrl(rawInput: string): ParsedVideoUrl | null {
  const normalized = normalizeVideoInputUrl(rawInput);
  if (!normalized || !isSafeHttpUrl(normalized)) return null;

  // YouTube (watch, youtu.be, shorts, embed, live, nocookie)
  const ytMatch = normalized.match(
    /(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/|v\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/i,
  );
  if (ytMatch) {
    const id = ytMatch[1];
    const isShort = /youtube(?:-nocookie)?\.com\/shorts\//i.test(normalized);
    return {
      provider: 'youtube',
      id,
      originalUrl: normalized,
      embedUrl: `https://www.youtube.com/embed/${id}?rel=0&modestbranding=1&playsinline=1`,
      autoplayEmbedUrl: `https://www.youtube.com/embed/${id}?rel=0&modestbranding=1&playsinline=1&autoplay=1`,
      thumbUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      isDirect: false,
      defaultRatio: isShort ? '9 / 16' : undefined,
    };
  }

  // Vimeo
  const vmMatch = normalized.match(/(?:player\.)?vimeo\.com\/(?:video\/)?(\d{6,12})/i);
  if (vmMatch) {
    const id = vmMatch[1];
    const hashMatch = normalized.match(/[?&]h=([A-Za-z0-9]+)/i);
    const hashQuery = hashMatch ? `?h=${hashMatch[1]}` : '';
    const amp = hashQuery ? '&' : '?';
    return {
      provider: 'vimeo',
      id,
      originalUrl: normalized,
      embedUrl: `https://player.vimeo.com/video/${id}${hashQuery}`,
      autoplayEmbedUrl: `https://player.vimeo.com/video/${id}${hashQuery}${amp}autoplay=1`,
      thumbUrl: '',
      isDirect: false,
    };
  }

  // Wistia
  const wistiaMatch = normalized.match(/wistia\.(?:com|net)\/(?:medias|embed\/iframe)\/([A-Za-z0-9]+)/i);
  if (wistiaMatch) {
    const id = wistiaMatch[1];
    return {
      provider: 'wistia',
      id,
      originalUrl: normalized,
      embedUrl: `https://fast.wistia.net/embed/iframe/${id}`,
      autoplayEmbedUrl: `https://fast.wistia.net/embed/iframe/${id}?autoPlay=true`,
      thumbUrl: '',
      isDirect: false,
    };
  }

  // Dailymotion
  const dmMatch = normalized.match(/(?:dailymotion\.com\/(?:embed\/)?video\/|dai\.ly\/)([A-Za-z0-9]+)/i);
  if (dmMatch) {
    const id = dmMatch[1];
    return {
      provider: 'dailymotion',
      id,
      originalUrl: normalized,
      embedUrl: `https://www.dailymotion.com/embed/video/${id}`,
      autoplayEmbedUrl: `https://www.dailymotion.com/embed/video/${id}?autoplay=1`,
      thumbUrl: `https://www.dailymotion.com/thumbnail/video/${id}`,
      isDirect: false,
    };
  }

  // Loom
  const loomMatch = normalized.match(/loom\.com\/(?:share|embed)\/([A-Za-z0-9]+)/i);
  if (loomMatch) {
    const id = loomMatch[1];
    return {
      provider: 'loom',
      id,
      originalUrl: normalized,
      embedUrl: `https://www.loom.com/embed/${id}`,
      autoplayEmbedUrl: `https://www.loom.com/embed/${id}?autoplay=1`,
      thumbUrl: '',
      isDirect: false,
    };
  }

  // PandaVideo
  if (/pandavideo\.com\.br/i.test(normalized)) {
    const sep = normalized.includes('?') ? '&' : '?';
    return {
      provider: 'pandavideo',
      id: '',
      originalUrl: normalized,
      embedUrl: normalized,
      autoplayEmbedUrl: /autoplay=/i.test(normalized) ? normalized : `${normalized}${sep}autoplay=true`,
      thumbUrl: '',
      isDirect: false,
    };
  }

  // ConverteAI / VTurb
  const vturbScriptMatch = normalized.match(
    /scripts\.converteai\.net\/([a-f0-9-]+)\/players\/([a-f0-9-]+)\/(?:v\d+\/)?player\.js/i,
  );
  if (vturbScriptMatch) {
    const orgId = vturbScriptMatch[1];
    const playerId = vturbScriptMatch[2];
    const embedUrl = `https://scripts.converteai.net/${orgId}/players/${playerId}/embed.html`;
    return {
      provider: 'converteai',
      id: playerId,
      originalUrl: normalized,
      embedUrl,
      autoplayEmbedUrl: `${embedUrl}?autoplay=1`,
      thumbUrl: `https://images.converteai.net/${orgId}/players/${playerId}/thumbnail.jpg`,
      isDirect: false,
    };
  }
  if (/converteai\.net/i.test(normalized)) {
    const isDirectFile = /\.(mp4|webm|ogg|mov|m4v)(?:[?#].*)?$/i.test(normalized);
    return {
      provider: 'converteai',
      id: '',
      originalUrl: normalized,
      embedUrl: normalized,
      autoplayEmbedUrl: normalized,
      thumbUrl: '',
      isDirect: isDirectFile,
    };
  }

  // Bunny Stream
  if (/iframe\.mediadelivery\.net\/(?:embed|play)\//i.test(normalized)) {
    const embedUrl = normalized.replace(/\/play\//i, '/embed/');
    const sep = embedUrl.includes('?') ? '&' : '?';
    return {
      provider: 'bunny',
      id: '',
      originalUrl: normalized,
      embedUrl,
      autoplayEmbedUrl: /autoplay=/i.test(embedUrl) ? embedUrl : `${embedUrl}${sep}autoplay=true`,
      thumbUrl: '',
      isDirect: false,
    };
  }

  // Cloudflare Stream
  if (/cloudflarestream\.com|videodelivery\.net/i.test(normalized)) {
    const sep = normalized.includes('?') ? '&' : '?';
    return {
      provider: 'cloudflare',
      id: '',
      originalUrl: normalized,
      embedUrl: normalized,
      autoplayEmbedUrl: /autoplay=/i.test(normalized) ? normalized : `${normalized}${sep}autoplay=true`,
      thumbUrl: '',
      isDirect: false,
    };
  }

  // Direct video file (.mp4, .webm, .ogg, .mov, .m4v)
  if (/\.(mp4|webm|ogg|mov|m4v)(?:[?#].*)?$/i.test(normalized)) {
    return {
      provider: 'direct',
      id: '',
      originalUrl: normalized,
      embedUrl: normalized,
      autoplayEmbedUrl: normalized,
      thumbUrl: '',
      isDirect: true,
    };
  }

  // Generic safe https/http embed URL
  return {
    provider: 'generic',
    id: '',
    originalUrl: normalized,
    embedUrl: normalized,
    autoplayEmbedUrl: normalized,
    thumbUrl: '',
    isDirect: false,
  };
}

export function getVideoProviderLabel(provider?: string): string {
  switch ((provider || '').toLowerCase()) {
    case 'youtube':
      return 'YouTube';
    case 'vimeo':
      return 'Vimeo';
    case 'wistia':
      return 'Wistia';
    case 'dailymotion':
      return 'Dailymotion';
    case 'loom':
      return 'Loom';
    case 'pandavideo':
      return 'PandaVideo';
    case 'converteai':
      return 'VTurb / ConverteAI';
    case 'bunny':
      return 'Bunny Stream';
    case 'cloudflare':
      return 'Cloudflare Stream';
    case 'direct':
      return 'Vídeo MP4/WebM';
    case 'facade':
      return 'Vídeo (sem link)';
    default:
      return 'Vídeo';
  }
}

export function inferVideoFromThumbUrl(thumbUrl?: string): ParsedVideoUrl | null {
  const input = (thumbUrl || '').trim();
  if (!input || !/^https?:\/\//i.test(input)) return null;
  const ytThumb = input.match(
    /(?:i\d*\.ytimg\.com|img\.youtube\.com)\/vi(?:_webp)?\/([A-Za-z0-9_-]{11})(?:\/|\?|$)/i,
  );
  if (ytThumb && ytThumb[1]) {
    return parseVideoUrl(`https://www.youtube.com/watch?v=${ytThumb[1]}`);
  }
  const vmThumb = input.match(/vumbnail\.com\/(\d{6,12})/i);
  if (vmThumb && vmThumb[1]) {
    return parseVideoUrl(`https://vimeo.com/${vmThumb[1]}`);
  }
  const dmThumb = input.match(/dailymotion\.com\/thumbnail\/video\/([A-Za-z0-9]+)/i);
  if (dmThumb && dmThumb[1]) {
    return parseVideoUrl(`https://www.dailymotion.com/video/${dmThumb[1]}`);
  }
  const vtThumb = input.match(/images\.converteai\.net\/([a-f0-9-]+)\/players\/([a-f0-9-]+)\/thumbnail/i);
  if (vtThumb && vtThumb[1] && vtThumb[2]) {
    return parseVideoUrl(`https://scripts.converteai.net/${vtThumb[1]}/players/${vtThumb[2]}/embed.html`);
  }
  return null;
}

export function getIframeHtmlExtract(rawInput: string): string | null {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) return null;
  if (/<iframe\b/i.test(trimmed)) {
    const m = trimmed.match(/src\s*=\s*["']([^"']+)["']/i);
    if (m && m[1]) return m[1];
  }
  return trimmed;
}
