import { ExtractedButton, ExtractedImage, ExtractedVideo } from '../types';
import { classifyCheckoutLink, sanitizeHref, sanitizeImageSrc } from './url';
import { inferVideoFromThumbUrl, isSafeHttpUrl, mapElementorAspectRatio, parseVideoUrl } from './video';

function parseDoc(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html');
}

function serializeDoc(doc: Document): string {
  return `<!doctype html>\n${doc.documentElement.outerHTML}`;
}

function getTriggerPanel(doc: Document, trigger: Element): Element | null {
  const controlsId =
    trigger.getAttribute('aria-controls') ||
    trigger.getAttribute('data-bs-target') ||
    trigger.getAttribute('data-target') ||
    trigger.getAttribute('data-accordion-target');
  if (controlsId) {
    const cleanId = controlsId.startsWith('#') ? controlsId.slice(1) : controlsId;
    const byId = doc.getElementById(cleanId);
    if (byId) return byId;
  }
  const parentSib = trigger.parentElement?.nextElementSibling || null;
  if (parentSib && parentSib.getAttribute('role') === 'region') return parentSib;
  return null;
}

export function hasEmptyAccordionPanels(html: string): boolean {
  const doc = parseDoc(html);
  const triggers = doc.querySelectorAll(
    'button[aria-controls], [data-radix-collection-item], button[data-state][aria-expanded]',
  );
  for (const trigger of Array.from(triggers)) {
    if (trigger.closest('header, nav')) continue;
    const panel = getTriggerPanel(doc, trigger);
    if (!panel) continue;
    if (!panel.textContent || panel.textContent.trim().length === 0) {
      return true;
    }
  }
  return false;
}

export function mergeAccordionAnswersIntoLiveHtml(
  currentHtml: string,
  freshHtml: string,
): { html: string; filledCount: number; filledById: Array<{ controlsId: string; html: string }> } {
  const curDoc = parseDoc(currentHtml);
  const freshDoc = parseDoc(freshHtml);

  const normalizeQ = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase();
  const freshByQuestion = new Map<string, string>();
  const freshByIndex: string[] = [];

  freshDoc
    .querySelectorAll(
      'button[aria-controls], [data-radix-collection-item], button[data-state][aria-expanded]',
    )
    .forEach((trigger) => {
      if (trigger.closest('header, nav')) return;
      const panel = getTriggerPanel(freshDoc, trigger);
      if (!panel) return;
      const text = (panel.textContent || '').trim();
      if (!text) return;
      // Strip scripts and inline handlers defensively before storing
      panel.querySelectorAll('script').forEach((s) => s.remove());
      panel.querySelectorAll('*').forEach((el) => {
        for (const attr of Array.from(el.attributes)) {
          if (attr.name.toLowerCase().startsWith('on')) el.removeAttribute(attr.name);
        }
      });
      const q = normalizeQ(trigger.textContent || '');
      if (q) freshByQuestion.set(q, panel.innerHTML);
      freshByIndex.push(panel.innerHTML);
    });

  let filledCount = 0;
  let faqCounter = Date.now() % 100000;
  const filledById: Array<{ controlsId: string; html: string }> = [];
  let idx = 0;

  curDoc
    .querySelectorAll(
      'button[aria-controls], [data-radix-collection-item], button[data-state][aria-expanded]',
    )
    .forEach((trigger) => {
      if (trigger.closest('header, nav')) return;
      const panel = getTriggerPanel(curDoc, trigger);
      if (!panel) return;
      const curIdx = idx++;
      if (panel.textContent && panel.textContent.trim().length > 0) return;

      const q = normalizeQ(trigger.textContent || '');
      const matchedHtml = freshByQuestion.get(q) || freshByIndex[curIdx];
      if (!matchedHtml) return;

      panel.innerHTML = matchedHtml;
      // Tag answer nodes so users can edit them in Visual mode too
      panel.querySelectorAll('p, li, div, span').forEach((node) => {
        if (node.hasAttribute('data-cx-id')) return;
        if (node.querySelector('div, p, h1, h2, h3, h4, ul, ol, button, a')) return;
        if (!node.textContent || !node.textContent.trim()) return;
        node.setAttribute('data-cx-id', `cx-faq-${faqCounter++}`);
      });

      if (panel.id) {
        filledById.push({ controlsId: panel.id, html: panel.innerHTML });
      }
      filledCount += 1;
    });

  return { html: serializeDoc(curDoc), filledCount, filledById };
}

export function extractLiveButtonsAndImages(html: string): {
  buttons: ExtractedButton[];
  images: ExtractedImage[];
} {
  const doc = parseDoc(html);
  const buttons: ExtractedButton[] = [];
  const images: ExtractedImage[] = [];

  doc.querySelectorAll('[data-cx-id]').forEach((el) => {
    const id = el.getAttribute('data-cx-id') || '';
    const tag = el.tagName.toLowerCase();

    if (tag === 'img') {
      const src = el.getAttribute('src') || '';
      if (src && !src.startsWith('data:image/svg+xml')) {
        images.push({
          id,
          src,
          alt: el.getAttribute('alt') || 'Imagem',
        });
      }
      return;
    }

    if (tag === 'a' || tag === 'button' || el.getAttribute('role') === 'button') {
      const href =
        el.getAttribute('href') ||
        el.getAttribute('data-href') ||
        el.getAttribute('data-url') ||
        el.getAttribute('data-checkout-url') ||
        '#';
      const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
      const { isCheckout, provider } = classifyCheckoutLink(href);

      if (tag === 'a' || href !== '#' || text) {
        buttons.push({
          id,
          tag,
          text: text || (el.querySelector('img') ? 'Botão com imagem' : 'Link'),
          href,
          isCheckout,
          provider,
        });
      }
    }
  });

  return { buttons, images };
}

export function extractLiveVideos(html: string): ExtractedVideo[] {
  const doc = parseDoc(html);
  const videos: ExtractedVideo[] = [];
  const seen = new Set<string>();
  const videoHostRe =
    /youtube(?:-nocookie)?\.com|youtu\.be|vimeo\.com|wistia\.(?:com|net)|dailymotion\.com|dai\.ly|loom\.com|pandavideo\.com\.br|converteai\.net|mediadelivery\.net|cloudflarestream\.com|videodelivery\.net/i;

  const selector = [
    '[data-cx-video-box="true"]',
    '[data-cx-video-embed]',
    '[data-widget_type="video.default"][data-settings]',
    '.elementor-widget-video[data-settings]',
    '[data-youtube-id]',
    '[data-yt-id]',
    '[data-videoid]',
    '[data-vimeo-id]',
    '[data-video-url]',
    '[data-video-src]',
    '[data-embed]',
    '[data-embed-url]',
    '[data-video]',
    'lite-youtube',
    'vturb-smartplayer',
    'iframe',
    'video',
    'a[href]',
  ].join(', ');

  doc.querySelectorAll(selector).forEach((el, idx) => {
    const tag = el.tagName.toLowerCase();
    // Skip iframes/videos nested inside an already-tagged video wrapper to avoid duplicates
    if (tag === 'iframe' || tag === 'video' || tag === 'a') {
      const parentBox = el.parentElement?.closest('[data-cx-video-box="true"], [data-cx-video-embed], .elementor-widget-video');
      if (parentBox) return;
    }

    if (tag === 'a') {
      const href = el.getAttribute('href') || '';
      if (!el.hasAttribute('data-cx-video-box') && !el.hasAttribute('data-cx-video-embed')) {
        if (!videoHostRe.test(href) || !el.querySelector('img')) return;
      }
    }

    let id = el.getAttribute('data-cx-id') || '';
    if (!id) {
      id = `cx-vid-auto-${idx + 1}`;
    }
    if (seen.has(id)) return;

    let rawUrl = el.getAttribute('data-cx-video-url') || '';
    let embedUrl = el.getAttribute('data-cx-video-embed') || '';
    let provider = el.getAttribute('data-cx-video-type') || '';
    let thumbUrl = el.getAttribute('data-cx-video-thumb') || '';

    if (el.hasAttribute('data-settings')) {
      try {
        const cfg = JSON.parse(el.getAttribute('data-settings') || '{}');
        const hostedUrl = cfg.hosted_url && typeof cfg.hosted_url === 'object' ? String(cfg.hosted_url.url || '') : '';
        const externalUrl = cfg.external_url && typeof cfg.external_url === 'object' ? String(cfg.external_url.url || '') : '';
        if (!rawUrl) {
          rawUrl = String(
            cfg.youtube_url || cfg.vimeo_url || cfg.videopress_url || hostedUrl || externalUrl || cfg.video_url || '',
          );
        }
        if (!thumbUrl && cfg.image_overlay && typeof cfg.image_overlay === 'object' && cfg.image_overlay.url) {
          thumbUrl = String(cfg.image_overlay.url);
        }
      } catch {
        // ignore malformed JSON
      }
    }

    if (!rawUrl) {
      const vidNode = tag === 'video' ? el : el.querySelector('video');
      if (vidNode) {
        const srcNode = vidNode.querySelector('source');
        const cand =
          vidNode.getAttribute('src') ||
          vidNode.getAttribute('data-src') ||
          vidNode.getAttribute('data-lazy-src') ||
          vidNode.getAttribute('data-video-src') ||
          vidNode.getAttribute('data-original') ||
          vidNode.getAttribute('data-mp4') ||
          vidNode.getAttribute('data-hls') ||
          srcNode?.getAttribute('src') ||
          srcNode?.getAttribute('data-src') ||
          srcNode?.getAttribute('data-lazy-src') ||
          '';
        if (cand && !/^blob:/i.test(cand.trim())) {
          rawUrl = cand;
        }
        if (!thumbUrl) thumbUrl = vidNode.getAttribute('poster') || vidNode.getAttribute('data-poster') || '';
      }
    }

    if (!rawUrl) {
      const ytId =
        el.getAttribute('data-youtube-id') ||
        el.getAttribute('data-yt-id') ||
        el.getAttribute('videoid') ||
        el.getAttribute('data-videoid') ||
        '';
      const vmId = el.getAttribute('data-vimeo-id') || '';
      rawUrl =
        el.getAttribute('data-video-url') ||
        el.getAttribute('data-video-src') ||
        el.getAttribute('data-embed-url') ||
        el.getAttribute('data-embed') ||
        el.getAttribute('data-video') ||
        (tag === 'a' ? el.getAttribute('href') || '' : '') ||
        (ytId && /^[A-Za-z0-9_-]{11}$/.test(ytId) ? `https://youtu.be/${ytId}` : vmId ? `https://vimeo.com/${vmId}` : '');
    }

    if (!rawUrl) {
      const iframe = tag === 'iframe' ? el : el.querySelector('iframe');
      if (iframe) {
        rawUrl =
          iframe.getAttribute('src') ||
          iframe.getAttribute('data-src') ||
          iframe.getAttribute('data-lazy-src') ||
          iframe.getAttribute('data-litespeed-src') ||
          iframe.getAttribute('data-rocket-src') ||
          iframe.getAttribute('data-embed-src') ||
          '';
      }
    }

    if (!thumbUrl && (el.hasAttribute('data-cx-video-box') || tag === 'video')) {
      const innerImg = el.querySelector('img');
      if (innerImg) {
        thumbUrl =
          innerImg.getAttribute('src') ||
          innerImg.getAttribute('data-src') ||
          innerImg.getAttribute('data-lazy-src') ||
          '';
      }
    }

    const inferredFromThumb = !rawUrl && !embedUrl && thumbUrl ? inferVideoFromThumbUrl(thumbUrl) : null;
    if (inferredFromThumb) {
      rawUrl = inferredFromThumb.originalUrl;
      embedUrl = inferredFromThumb.embedUrl;
      provider = inferredFromThumb.provider;
    }

    const parsed = rawUrl || embedUrl ? parseVideoUrl(rawUrl || embedUrl) : inferredFromThumb;
    const isExplicitVideoBox = el.hasAttribute('data-cx-video-box') || el.hasAttribute('data-cx-video-embed') || tag === 'video';
    // Ignore non-video iframes (maps, captchas, chat widgets) or generic data attributes unless explicitly tagged
    if (!isExplicitVideoBox) {
      if (tag === 'iframe' && (!parsed || parsed.provider === 'generic')) return;
      if (!parsed || (parsed.provider === 'generic' && !videoHostRe.test(rawUrl || embedUrl))) return;
    }
    seen.add(id);
    const widthAttr = parseFloat(el.getAttribute('data-cx-box-width') || '');
    const effectiveProvider =
      provider && provider !== 'facade' ? provider : parsed?.provider || (tag === 'video' ? 'direct' : 'facade');
    videos.push({
      id,
      provider: effectiveProvider,
      url: rawUrl || parsed?.originalUrl || embedUrl,
      embedUrl: embedUrl || parsed?.embedUrl || rawUrl,
      thumbUrl: thumbUrl || parsed?.thumbUrl || undefined,
      label: `Vídeo ${videos.length + 1}`,
      width: !Number.isNaN(widthAttr) && widthAttr >= 80 ? Math.round(widthAttr) : undefined,
    });
  });

  return videos;
}

export const EMOJI_MATCH_REGEX =
  /(?:[\p{Extended_Pictographic}](?:\uFE0F|\uFE0E|\u200D[\p{Extended_Pictographic}])+|[\p{Extended_Pictographic}][\uFE0F\uFE0E\u{1F3FB}-\u{1F3FF}]*|[\u2713\u2714\u2715\u2716\u2717\u2718\u274C\u274E\u2611\u2612\u2610\u26A0\u26D4\u2B50\u2605\u2606\u2764\u2665\u2666\u27A1\u2794\u279C\u2B05\u2B06\u2B07\u25B6\u25BA\u25B8\u25CF\u25C6\u25A0\u25B2\u25BC\u00D7\u2297\u2298]\uFE0F?)/gu;

export function extractEmojisFromText(text: string): string[] {
  if (!text) return [];
  const matches = text.match(EMOJI_MATCH_REGEX);
  if (!matches) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of matches) {
    if (!seen.has(m)) {
      seen.add(m);
      out.push(m);
    }
  }
  return out;
}

export interface LivePatch {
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
}

function collectEditableTextNodes(doc: Document, root: HTMLElement): Text[] {
  const nodes: Text[] = [];
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let cur = walker.nextNode();
  while (cur) {
    if (cur.nodeType === Node.TEXT_NODE) {
      const parentTag = cur.parentElement?.tagName.toLowerCase();
      if (
        parentTag !== 'style' &&
        parentTag !== 'script' &&
        parentTag !== 'svg' &&
        (cur.nodeValue || '').trim().length > 0
      ) {
        nodes.push(cur as Text);
      }
    }
    cur = walker.nextNode();
  }
  return nodes;
}

function replaceTextPreservingStructure(doc: Document, el: HTMLElement, newText: string) {
  const textNodes = collectEditableTextNodes(doc, el);
  if (textNodes.length === 0) {
    el.appendChild(doc.createTextNode(newText));
    return;
  }

  // Single text node (even inside nested animated <span> or <button><svg/><span>Text</span></button>):
  // update nodeValue directly so ALL classes, styles, gradients, and animations stay 100% intact!
  if (textNodes.length === 1) {
    textNodes[0].nodeValue = newText;
    return;
  }

  // Multiple styled child text nodes: compute exact prefix/suffix diff so we only edit
  // the characters inside the target text node without destroying sibling spans or animations!
  const joined = textNodes.map((n) => (n.nodeValue || '').replace(/\s+/g, ' ').trim()).join(' ');
  let prefix = 0;
  const maxPrefix = Math.min(joined.length, newText.length);
  while (prefix < maxPrefix && joined[prefix] === newText[prefix]) {
    prefix += 1;
  }

  let oldEnd = joined.length;
  let newEnd = newText.length;
  while (oldEnd > prefix && newEnd > prefix && joined[oldEnd - 1] === newText[newEnd - 1]) {
    oldEnd -= 1;
    newEnd -= 1;
  }

  // Map prefix/oldEnd back to segment spans
  let cursor = 0;
  const ranges: { node: Text; start: number; end: number; clean: string }[] = textNodes.map((node, idx) => {
    const clean = (node.nodeValue || '').replace(/\s+/g, ' ').trim();
    const start = cursor;
    const end = start + clean.length;
    cursor = end + (idx < textNodes.length - 1 ? 1 : 0);
    return { node, start, end, clean };
  });

  const inserted = newText.slice(prefix, newEnd);
  let targetIdx = ranges.findIndex((r) => prefix >= r.start && prefix <= r.end);
  if (targetIdx === -1) targetIdx = ranges.length - 1;

  for (let i = 0; i < ranges.length; i += 1) {
    const r = ranges[i];
    if (r.end <= prefix || r.start >= oldEnd) {
      // untouched segment! keep its text, color, glow, and animation 100% intact
      if (i === targetIdx && oldEnd === prefix && inserted.length > 0) {
        const localPos = Math.max(0, Math.min(r.clean.length, prefix - r.start));
        r.node.nodeValue = r.clean.slice(0, localPos) + inserted + r.clean.slice(localPos);
      }
      continue;
    }

    const localStart = Math.max(0, prefix - r.start);
    const localEnd = Math.min(r.clean.length, oldEnd - r.start);
    const before = r.clean.slice(0, localStart);
    const after = r.clean.slice(localEnd);

    if (i === targetIdx) {
      r.node.nodeValue = before + inserted + after;
    } else {
      r.node.nodeValue = before + after;
    }
  }
}

function backupOriginalStyle(node: HTMLElement) {
  if (!node.hasAttribute('data-cx-orig-style')) {
    node.setAttribute('data-cx-orig-style', node.getAttribute('style') || '');
  }
}

function restoreOriginalStyle(el: HTMLElement) {
  const restoreOne = (node: HTMLElement) => {
    if (node.hasAttribute('data-cx-orig-style')) {
      const orig = node.getAttribute('data-cx-orig-style') || '';
      if (orig) {
        node.setAttribute('style', orig);
      } else {
        node.removeAttribute('style');
      }
      node.removeAttribute('data-cx-orig-style');
    }
  };
  restoreOne(el);
  el.querySelectorAll('span, strong, b, em, i, mark, font, small, a').forEach((child) => {
    if (child instanceof HTMLElement) restoreOne(child);
  });
}

function applyTextColorForce(el: HTMLElement, color: string) {
  const applySingle = (node: HTMLElement) => {
    backupOriginalStyle(node);
    node.style.setProperty('color', color, 'important');
    node.style.setProperty('-webkit-text-fill-color', color, 'important');

    // Keep animations, transitions, font-weight, and glow intact while overriding gradient text clip
    const rawStyle = (node.getAttribute('style') || '').toLowerCase();
    const className = (typeof node.className === 'string' ? node.className : '').toLowerCase();
    const hasGradientText =
      rawStyle.includes('background-clip: text') ||
      rawStyle.includes('background-clip:text') ||
      rawStyle.includes('-webkit-text-fill-color') ||
      className.includes('bg-clip-text') ||
      className.includes('text-transparent');

    if (hasGradientText) {
      node.style.setProperty('background-image', 'none', 'important');
      node.style.setProperty('-webkit-background-clip', 'border-box', 'important');
      node.style.setProperty('background-clip', 'border-box', 'important');
    }
  };

  applySingle(el);
  el.querySelectorAll('span, strong, b, em, i, mark, font, small, a').forEach((child) => {
    if (child instanceof HTMLElement) {
      applySingle(child);
    }
  });
}

function isIconClassString(cls: string): boolean {
  const lower = (cls || '').toLowerCase();
  return /\b(fa|fas|far|fab|fal|fad|bi|ri|ti|mdi|lucide|icon|material-icons|eicon)\b|fa-|bi-|ri-|icon-/.test(lower);
}

function ensureIconAndEmojiIdsInDoc(doc: Document) {
  let iconIdx = 1;
  doc.querySelectorAll('i, em').forEach((node) => {
    if (node.hasAttribute('data-cx-id')) return;
    if (node.closest('a[href], button, [role="button"]')) return;
    const cls = typeof node.className === 'string' ? node.className : '';
    const text = (node.textContent || '').replace(/\s+/g, ' ').trim();
    if (!isIconClassString(cls) && (!text || text.length > 8)) return;
    if (node.children.length > 0 && !isIconClassString(cls)) return;
    node.setAttribute('data-cx-id', `cx-ico-auto-${iconIdx++}`);
  });

  doc.querySelectorAll('svg').forEach((node) => {
    if (node.hasAttribute('data-cx-id')) return;
    if (node.closest('a[href], button, [role="button"]')) return;
    const w = parseFloat(node.getAttribute('width') || '');
    const h = parseFloat(node.getAttribute('height') || '');
    if ((!Number.isNaN(w) && w > 140) || (!Number.isNaN(h) && h > 140)) return;
    node.setAttribute('data-cx-id', `cx-ico-auto-${iconIdx++}`);
  });

  let emoIdx = 1;
  doc.querySelectorAll('div').forEach((node) => {
    if (node.hasAttribute('data-cx-id')) return;
    if (node.closest('a[href], button, [role="button"]')) return;
    if (node.children.length > 0) return;
    const text = (node.textContent || '').replace(/\s+/g, ' ').trim();
    if (!text || text.length > 10) return;
    if (extractEmojisFromText(text).length > 0) {
      node.setAttribute('data-cx-id', `cx-emo-auto-${emoIdx++}`);
    }
  });
}

function replaceEmojiInElement(doc: Document, el: HTMLElement, from: string, to: string) {
  if (!from) return;
  const textNodes = collectEditableTextNodes(doc, el);
  for (const node of textNodes) {
    const val = node.nodeValue || '';
    if (!val.includes(from)) continue;
    let next = val.split(from).join(to);
    if (!to) {
      next = next.replace(/ {2,}/g, ' ');
      if (next.trim() === '') next = '';
    }
    node.nodeValue = next;
  }
}

function applyIconColorToElement(el: Element, color: string) {
  const tag = el.tagName.toLowerCase();
  if (el instanceof HTMLElement || el instanceof SVGElement) {
    if (!el.hasAttribute('data-cx-orig-style')) {
      el.setAttribute('data-cx-orig-style', el.getAttribute('style') || '');
    }
    el.style.setProperty('color', color, 'important');
  }
  if (tag === 'svg') {
    const svgFill = (el.getAttribute('fill') || '').toLowerCase();
    const svgStroke = (el.getAttribute('stroke') || '').toLowerCase();
    if (svgFill && svgFill !== 'none') {
      (el as SVGElement).style.setProperty('fill', color, 'important');
    }
    if (svgStroke && svgStroke !== 'none') {
      (el as SVGElement).style.setProperty('stroke', color, 'important');
    }
    el.querySelectorAll('path, circle, rect, line, polyline, polygon, ellipse').forEach((shape) => {
      const f = (shape.getAttribute('fill') || '').toLowerCase();
      const s = (shape.getAttribute('stroke') || '').toLowerCase();
      if (s && s !== 'none') {
        (shape as SVGElement).style.setProperty('stroke', color, 'important');
      } else if (f && f !== 'none') {
        (shape as SVGElement).style.setProperty('fill', color, 'important');
      } else if (!svgFill || svgFill !== 'none') {
        (shape as SVGElement).style.setProperty('fill', color, 'important');
      } else if (svgStroke && svgStroke !== 'none') {
        (shape as SVGElement).style.setProperty('stroke', color, 'important');
      }
    });
  }
}

function removeWordFromElement(doc: Document, el: HTMLElement, word: string) {
  const target = word.trim();
  if (!target) return;
  const textNodes = collectEditableTextNodes(doc, el);
  for (const node of textNodes) {
    const val = node.nodeValue || '';
    if (!val.includes(target)) continue;
    let next = val.split(target).join('');
    next = next.replace(/ {2,}/g, ' ');
    if (next.trim() === '') next = '';
    node.nodeValue = next;
  }
}

function isEmojiOrIconNode(node: Node): boolean {
  if (node.nodeType !== Node.ELEMENT_NODE) return false;
  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  if (tag === 'svg' || tag === 'br' || tag === 'hr') return true;
  if (el.hasAttribute('data-cx-replaced-icon')) return true;
  if ((tag === 'i' || tag === 'em') && isIconClassString(el.getAttribute('class') || '')) return true;
  const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
  if (txt && txt.length <= 4 && extractEmojisFromText(txt).length > 0) return true;
  return false;
}

function deleteIconAndPhraseInElement(el: Element) {
  const parent = el.parentElement;
  if (parent) {
    const parentTag = parent.tagName.toLowerCase();
    // If inside an <li> or tiny wrapper containing only this icon + one phrase, hide the whole item
    const iconCount = parent.querySelectorAll('svg, [data-cx-replaced-icon="true"]').length;
    const emojiCount = extractEmojisFromText(parent.textContent || '').length;
    const isSinglePhraseItem =
      (parentTag === 'li' || (parentTag === 'span' && !parent.parentElement?.closest('p, div')?.querySelector('svg'))) &&
      iconCount <= 1 &&
      emojiCount <= 1;

    if (isSinglePhraseItem && parent instanceof HTMLElement) {
      parent.setAttribute('data-cx-hidden', 'true');
      parent.style.setProperty('display', 'none', 'important');
      return;
    }
  }

  // Otherwise hide the icon itself AND remove the immediately following phrase up to the next icon / <br>
  el.setAttribute('data-cx-hidden', 'true');
  if (el instanceof HTMLElement || el instanceof SVGElement) {
    el.style.setProperty('display', 'none', 'important');
  }

  let cur: Node | null = el.nextSibling;
  let clearedAny = false;
  while (cur) {
    const next = cur.nextSibling;
    if (cur.nodeType === Node.TEXT_NODE) {
      const txt = cur.nodeValue || '';
      if (txt.trim().length > 0) {
        // Stop cleanly if the text node itself starts a new emoji item
        const emojisInText = extractEmojisFromText(txt);
        if (emojisInText.length > 0) {
          const firstIdx = txt.indexOf(emojisInText[0]);
          if (firstIdx > 0) {
            cur.nodeValue = txt.slice(firstIdx);
            clearedAny = true;
          }
          break;
        }
        cur.nodeValue = '';
        clearedAny = true;
      }
      cur = next;
      continue;
    }
    if (cur.nodeType === Node.ELEMENT_NODE) {
      const sibEl = cur as Element;
      const sibTag = sibEl.tagName.toLowerCase();
      if (isEmojiOrIconNode(sibEl)) break;
      if (['p', 'div', 'ul', 'ol', 'section', 'article', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'a', 'button'].includes(sibTag)) {
        break;
      }
      if (sibEl instanceof HTMLElement || sibEl instanceof SVGElement) {
        // Only stop if this inline span holds another emoji inside
        if (extractEmojisFromText(sibEl.textContent || '').length > 0) break;
        sibEl.setAttribute('data-cx-hidden', 'true');
        sibEl.style.setProperty('display', 'none', 'important');
        clearedAny = true;
      }
      cur = next;
      continue;
    }
    break;
  }

  // Fallback: if nothing followed the icon, hide a single non-icon sibling text right before it
  if (!clearedAny && parent) {
    const pTxt = (parent.textContent || '').trim();
    if (pTxt.length > 0 && pTxt.length <= 160 && extractEmojisFromText(pTxt).length <= 1 && parent instanceof HTMLElement) {
      parent.setAttribute('data-cx-hidden', 'true');
      parent.style.setProperty('display', 'none', 'important');
    }
  }
}

function replaceIconWithEmoji(doc: Document, el: Element, emoji: string): Element {
  // Already replaced: NEVER recreate or re-measure (prevents exponential size growth!)
  if (el.getAttribute('data-cx-replaced-icon') === 'true') {
    const lockedSize = el.getAttribute('data-cx-icon-size') || '1em';
    const lockedFont = el.getAttribute('data-cx-icon-font') || lockedSize;
    el.setAttribute('data-cx-icon-size', lockedSize);
    el.setAttribute('data-cx-icon-font', lockedFont);
    if (el instanceof HTMLElement) {
      el.style.setProperty('display', 'inline-flex', 'important');
      el.style.setProperty('align-items', 'center', 'important');
      el.style.setProperty('justify-content', 'center', 'important');
      el.style.setProperty('width', lockedSize, 'important');
      el.style.setProperty('height', lockedSize, 'important');
      el.style.setProperty('min-width', lockedSize, 'important');
      el.style.setProperty('font-size', lockedFont, 'important');
      el.style.setProperty('line-height', '1', 'important');
      el.style.setProperty('vertical-align', 'middle', 'important');
      el.style.setProperty('font-style', 'normal', 'important');
      el.style.setProperty('flex-shrink', '0', 'important');
      el.style.setProperty('overflow', 'hidden', 'important');
    }
    el.textContent = emoji;
    return el;
  }

  const id = el.getAttribute('data-cx-id') || '';
  const span = doc.createElement('span');
  if (id) span.setAttribute('data-cx-id', id);
  span.setAttribute('data-cx-replaced-icon', 'true');
  const existingClass = typeof (el as HTMLElement).className === 'string'
    ? (el as HTMLElement).className
    : (el.getAttribute('class') || '');
  if (existingClass) span.setAttribute('class', existingClass);
  const hAttr = parseFloat(el.getAttribute('height') || '');
  const wAttr = parseFloat(el.getAttribute('width') || '');
  const rawAttr = !Number.isNaN(hAttr) && hAttr >= 10 && hAttr <= 48
    ? hAttr
    : !Number.isNaN(wAttr) && wAttr >= 10 && wAttr <= 48
      ? wAttr
      : NaN;
  const lockedSize = !Number.isNaN(rawAttr) ? `${Math.round(rawAttr)}px` : '1em';
  const lockedFont = !Number.isNaN(rawAttr) ? `${Math.max(11, Math.round(rawAttr * 0.88))}px` : '0.92em';
  span.setAttribute('data-cx-icon-size', lockedSize);
  span.setAttribute('data-cx-icon-font', lockedFont);
  span.setAttribute(
    'style',
    `display:inline-flex!important;align-items:center!important;justify-content:center!important;width:${lockedSize}!important;height:${lockedSize}!important;min-width:${lockedSize}!important;font-size:${lockedFont}!important;line-height:1!important;vertical-align:middle!important;font-style:normal!important;flex-shrink:0!important;overflow:hidden!important;margin:0;padding:0;`,
  );
  span.textContent = emoji;
  el.replaceWith(span);
  return span;
}

export function applyPatchToLiveHtml(html: string, elementId: string, patch: LivePatch): string {
  const doc = parseDoc(html);
  let el = doc.querySelector(`[data-cx-id="${CSS.escape(elementId)}"]`) as HTMLElement | SVGElement | null;
  if (!el && (elementId.startsWith('cx-ico-auto-') || elementId.startsWith('cx-emo-auto-'))) {
    ensureIconAndEmojiIdsInDoc(doc);
    el = doc.querySelector(`[data-cx-id="${CSS.escape(elementId)}"]`) as HTMLElement | SVGElement | null;
  }
  if (!el) return html;

  if (patch.restoreStyle && el instanceof HTMLElement) {
    restoreOriginalStyle(el);
    return serializeDoc(doc);
  }

  if (patch.deleteIconAndPhrase) {
    deleteIconAndPhraseInElement(el);
    return serializeDoc(doc);
  }

  if (patch.replaceIconEmoji !== undefined) {
    replaceIconWithEmoji(doc, el, patch.replaceIconEmoji);
    return serializeDoc(doc);
  }

  if (patch.iconColor !== undefined) {
    applyIconColorToElement(el, patch.iconColor);
    return serializeDoc(doc);
  }

  const autoFitTextBoxInDoc = (node: HTMLElement) => {
    const tag = node.tagName.toLowerCase();
    if (tag === 'img' || tag === 'svg' || node.hasAttribute('data-cx-replaced-icon')) return;
    backupOriginalStyle(node);
    if (node.hasAttribute('data-cx-box-width')) {
      node.removeAttribute('data-cx-box-width');
      node.style.removeProperty('box-sizing');
    }
    node.setAttribute('data-cx-autofit', 'true');
    node.style.setProperty('width', 'fit-content', 'important');
    if (node.hasAttribute('data-cx-nowrap')) {
      node.style.setProperty('max-width', 'none', 'important');
    } else {
      node.style.setProperty('max-width', '100%', 'important');
      node.style.setProperty('min-width', '0', 'important');
    }
    const ta = (node.style.getPropertyValue('text-align') || '').toLowerCase();
    if (ta === 'center') {
      node.setAttribute('data-cx-autofit-align', 'true');
      node.style.setProperty('margin-left', 'auto', 'important');
      node.style.setProperty('margin-right', 'auto', 'important');
    } else if (ta === 'right' || ta === 'end') {
      node.setAttribute('data-cx-autofit-align', 'true');
      node.style.setProperty('margin-left', 'auto', 'important');
      node.style.setProperty('margin-right', '0', 'important');
    }
  };

  if (patch.removeWord && el instanceof HTMLElement) {
    removeWordFromElement(doc, el, patch.removeWord);
    autoFitTextBoxInDoc(el);
  } else if (patch.replaceEmoji && el instanceof HTMLElement) {
    replaceEmojiInElement(doc, el, patch.replaceEmoji.from, patch.replaceEmoji.to);
    autoFitTextBoxInDoc(el);
  } else if (patch.segmentIndex !== undefined && patch.segmentText !== undefined && el instanceof HTMLElement) {
    const textNodes = collectEditableTextNodes(doc, el);
    const targetNode = textNodes[patch.segmentIndex];
    if (targetNode) {
      targetNode.nodeValue = patch.segmentText;
    }
    autoFitTextBoxInDoc(el);
  } else if (patch.text !== undefined && el instanceof HTMLElement) {
    replaceTextPreservingStructure(doc, el, patch.text);
    autoFitTextBoxInDoc(el);
  }

  if (patch.href !== undefined) {
    const safeHref = sanitizeHref(patch.href);
    if (el.tagName.toLowerCase() === 'a') {
      el.setAttribute('href', safeHref);
      el.setAttribute('target', '_blank');
      el.setAttribute('rel', 'noopener noreferrer');
    } else {
      el.setAttribute('data-href', safeHref);
    }
  }

  if (patch.src !== undefined && el.tagName.toLowerCase() === 'img') {
    const safeSrc = sanitizeImageSrc(patch.src);
    if (safeSrc) {
      el.setAttribute('src', safeSrc);
      el.removeAttribute('srcset');
      el.removeAttribute('data-src');
      el.removeAttribute('data-lazy-src');
    }
  }

  if (patch.alt !== undefined && el.tagName.toLowerCase() === 'img') {
    el.setAttribute('alt', patch.alt);
  }

  if (patch.color !== undefined && el instanceof HTMLElement) {
    applyTextColorForce(el, patch.color);
  }

  if (patch.bgColor !== undefined && el instanceof HTMLElement) {
    backupOriginalStyle(el);
    if (patch.bgColor === '') {
      el.style.removeProperty('background-color');
      el.style.removeProperty('background');
    } else {
      el.style.setProperty('background-color', patch.bgColor, 'important');
    }
  }

  if (patch.clearTextShadow && el instanceof HTMLElement) {
    backupOriginalStyle(el);
    el.style.setProperty('text-shadow', 'none', 'important');
    el.querySelectorAll('span, strong, b, em, i, mark, font, small, a').forEach((child) => {
      if (child instanceof HTMLElement) {
        backupOriginalStyle(child);
        child.style.setProperty('text-shadow', 'none', 'important');
      }
    });
  }

  const unclipClassRe = /\b(overflow-hidden|overflow-clip|overflow-x-hidden|overflow-y-hidden|overflow-x-clip|overflow-y-clip|swiper|swiper-wrapper|swiper-slide|swiper-container|slick-list|slick-track|splide__track|glide__track|owl-stage-outer|carousel|elementor-widget-container|elementor-carousel|elementor-section|elementor-column)\b/i;
  const fixedStickyClassRe = /\b(fixed|sticky)\b/i;
  const saveUnclipPropInDoc = (node: HTMLElement, prop: string) => {
    let saved: Record<string, [string, string]> = {};
    try {
      const raw = node.getAttribute('data-cx-orig-unclip');
      if (raw) saved = JSON.parse(raw);
    } catch {
      saved = {};
    }
    if (!Object.prototype.hasOwnProperty.call(saved, prop)) {
      saved[prop] = [node.style.getPropertyValue(prop), node.style.getPropertyPriority(prop)];
      node.setAttribute('data-cx-orig-unclip', JSON.stringify(saved));
    }
  };
  const restoreUnclipPropsInDoc = (node: HTMLElement) => {
    const raw = node.getAttribute('data-cx-orig-unclip');
    if (!raw) return;
    try {
      const saved = JSON.parse(raw) as Record<string, [string, string]>;
      Object.keys(saved).forEach((prop) => {
        const entry = saved[prop];
        const val = entry && entry[0] ? entry[0] : '';
        const prio = entry && entry[1] ? entry[1] : '';
        if (val) {
          node.style.setProperty(prop, val, prio);
        } else {
          node.style.removeProperty(prop);
        }
      });
    } catch {
      // ignore malformed saved style snapshot
    }
    node.removeAttribute('data-cx-orig-unclip');
  };
  const maybeRestoreUnclippedAncestorsInDoc = (node: HTMLElement) => {
    let anc = node.parentElement;
    while (anc && anc !== doc.body && anc !== doc.documentElement) {
      if (anc.hasAttribute('data-cx-unclip') || anc.hasAttribute('data-cx-unclip-layer')) {
        if (!anc.querySelector('[data-cx-lifted="true"]')) {
          restoreUnclipPropsInDoc(anc);
          anc.removeAttribute('data-cx-unclip');
          anc.removeAttribute('data-cx-unclip-layer');
        }
      }
      anc = anc.parentElement;
    }
  };
  const unliftElementInDoc = (node: HTMLElement) => {
    if (node.hasAttribute('data-cx-lifted') || node.hasAttribute('data-cx-orig-unclip')) {
      restoreUnclipPropsInDoc(node);
      node.removeAttribute('data-cx-lifted');
      node.removeAttribute('data-cx-lifted-pos');
      maybeRestoreUnclippedAncestorsInDoc(node);
    }
  };
  const unclipAncestorsInDoc = (node: HTMLElement) => {
    if (!node.hasAttribute('data-cx-lifted')) {
      saveUnclipPropInDoc(node, 'z-index');
      node.setAttribute('data-cx-lifted', 'true');
      const cls = typeof node.className === 'string' ? node.className : '';
      const inlinePos = (node.style.getPropertyValue('position') || '').toLowerCase();
      if (!inlinePos && !/\b(absolute|fixed|sticky|relative)\b/i.test(cls)) {
        saveUnclipPropInDoc(node, 'position');
        node.setAttribute('data-cx-lifted-pos', 'true');
        node.style.setProperty('position', 'relative', 'important');
      }
    }
    node.style.setProperty('z-index', '20', 'important');

    let anc = node.parentElement;
    while (anc && anc !== doc.body && anc !== doc.documentElement) {
      const tag = anc.tagName.toLowerCase();
      if (tag === 'body' || tag === 'html') break;
      const cls = typeof anc.className === 'string' ? anc.className : '';
      const inlinePos = (anc.style.getPropertyValue('position') || '').toLowerCase();
      const isFixedOrSticky =
        tag === 'header' ||
        tag === 'nav' ||
        inlinePos === 'fixed' ||
        inlinePos === 'sticky' ||
        fixedStickyClassRe.test(cls);

      const ov = (anc.style.getPropertyValue('overflow') || '').toLowerCase();
      const ovX = (anc.style.getPropertyValue('overflow-x') || '').toLowerCase();
      const ovY = (anc.style.getPropertyValue('overflow-y') || '').toLowerCase();
      const clip = (anc.style.getPropertyValue('clip-path') || '').toLowerCase();
      const contain = (anc.style.getPropertyValue('contain') || '').toLowerCase();
      const hasInlineClip =
        ov.includes('hidden') || ov.includes('clip') ||
        ovX.includes('hidden') || ovX.includes('clip') ||
        ovY.includes('hidden') || ovY.includes('clip') ||
        (clip !== '' && clip !== 'none') ||
        contain.includes('paint') || contain.includes('strict') || contain.includes('content');

      if (hasInlineClip || unclipClassRe.test(cls)) {
        ['overflow', 'overflow-x', 'overflow-y', 'clip-path', 'contain'].forEach((p) => {
          saveUnclipPropInDoc(anc!, p);
        });
        anc.setAttribute('data-cx-unclip', 'true');
        anc.style.setProperty('overflow', 'visible', 'important');
        anc.style.setProperty('overflow-x', 'visible', 'important');
        anc.style.setProperty('overflow-y', 'visible', 'important');
        anc.style.setProperty('clip-path', 'none', 'important');
        anc.style.setProperty('contain', 'none', 'important');
      }

      if (!isFixedOrSticky) {
        const iso = (anc.style.getPropertyValue('isolation') || '').toLowerCase();
        const inlineZ = anc.style.getPropertyValue('z-index').trim();
        const zNum = inlineZ && inlineZ !== 'auto' ? parseInt(inlineZ, 10) : NaN;
        if (iso === 'isolate' || (!Number.isNaN(zNum) && zNum < 10)) {
          saveUnclipPropInDoc(anc, 'isolation');
          saveUnclipPropInDoc(anc, 'z-index');
          anc.setAttribute('data-cx-unclip-layer', 'true');
          anc.style.setProperty('isolation', 'auto', 'important');
          anc.style.setProperty('z-index', '10', 'important');
        }
      }
      anc = anc.parentElement;
    }
  };

  if (patch.resetTransform) {
    const hadBoxWidth = el.hasAttribute('data-cx-box-width');
    const hadBoxPad = el.hasAttribute('data-cx-box-pad');
    const hadNowrap = el.hasAttribute('data-cx-nowrap');
    const hadAutofit = el.hasAttribute('data-cx-autofit');
    const hadAutofitAlign = el.hasAttribute('data-cx-autofit-align');
    const isImg = el.tagName.toLowerCase() === 'img';
    const isVid = el.hasAttribute('data-cx-video-box') || el.tagName.toLowerCase() === 'video' || el.tagName.toLowerCase() === 'iframe';
    const hadVideoRatio = el.hasAttribute('data-cx-video-ratio');
    el.removeAttribute('data-cx-offset-x');
    el.removeAttribute('data-cx-offset-y');
    el.removeAttribute('data-cx-font-size');
    el.removeAttribute('data-cx-box-width');
    el.removeAttribute('data-cx-box-pad');
    el.removeAttribute('data-cx-nowrap');
    el.removeAttribute('data-cx-autofit');
    el.removeAttribute('data-cx-autofit-align');
    el.removeAttribute('data-cx-icon-size');
    el.removeAttribute('data-cx-icon-font');
    el.removeAttribute('data-cx-video-ratio');
    el.style.removeProperty('translate');
    el.style.removeProperty('font-size');
    if (hadBoxWidth || hadAutofit) {
      el.style.removeProperty('width');
      el.style.removeProperty('max-width');
      el.style.removeProperty('box-sizing');
      if (hadAutofit && !hadNowrap) {
        el.style.removeProperty('min-width');
      }
      if (hadAutofitAlign) {
        el.style.removeProperty('margin-left');
        el.style.removeProperty('margin-right');
      }
      if (isImg) {
        el.style.removeProperty('height');
        el.style.removeProperty('max-height');
        el.style.removeProperty('min-width');
      }
      if (isVid) {
        el.style.removeProperty('--container-widget-width');
        el.style.removeProperty('min-width');
      }
    }
    if (hadVideoRatio && isVid) {
      el.style.removeProperty('aspect-ratio');
      const wrap = el.querySelector('.elementor-wrapper') as HTMLElement | null;
      const ov = el.querySelector('.elementor-custom-embed-image-overlay') as HTMLElement | null;
      const frame = el.tagName.toLowerCase() === 'iframe' ? (el as HTMLElement) : (el.querySelector('iframe, video') as HTMLElement | null);
      if (wrap) {
        wrap.style.removeProperty('--video-aspect-ratio');
        wrap.style.removeProperty('aspect-ratio');
      }
      if (ov) {
        ov.style.removeProperty('aspect-ratio');
        ov.style.removeProperty('height');
      }
      if (frame) {
        frame.style.removeProperty('aspect-ratio');
        frame.style.removeProperty('height');
      }
    }
    if (hadBoxPad) {
      el.style.removeProperty('padding');
    }
    if (hadNowrap) {
      el.style.removeProperty('white-space');
      el.style.removeProperty('min-width');
      if (!hadBoxWidth && !hadAutofit) {
        el.style.removeProperty('max-width');
      }
    }
    if (el.tagName.toLowerCase() === 'svg' || el.hasAttribute('data-cx-replaced-icon')) {
      el.style.removeProperty('width');
      el.style.removeProperty('height');
      el.style.removeProperty('min-width');
    }
    if (el instanceof HTMLElement) {
      unliftElementInDoc(el);
    }
    return serializeDoc(doc);
  }

  if (patch.fontSize !== undefined) {
    const px = Math.max(8, Math.min(140, Math.round(patch.fontSize)));
    if (el instanceof HTMLElement) backupOriginalStyle(el);
    el.setAttribute('data-cx-font-size', String(px));
    el.style.setProperty('font-size', `${px}px`, 'important');
  }

  if (patch.videoUrl !== undefined) {
    const parsed = parseVideoUrl(patch.videoUrl);
    if (parsed) {
      el.setAttribute('data-cx-video-box', 'true');
      el.setAttribute('data-cx-video-url', parsed.originalUrl);
      el.setAttribute('data-cx-video-embed', parsed.embedUrl);
      el.setAttribute('data-cx-video-type', parsed.provider);
      if (parsed.id) el.setAttribute('data-cx-video-id', parsed.id);
      else el.removeAttribute('data-cx-video-id');

      if (el.hasAttribute('data-settings')) {
        try {
          const cfg = JSON.parse(el.getAttribute('data-settings') || '{}');
          if (parsed.provider === 'vimeo') {
            cfg.video_type = 'vimeo';
            cfg.vimeo_url = parsed.originalUrl;
            delete cfg.youtube_url;
          } else if (parsed.provider === 'direct') {
            cfg.video_type = 'hosted';
          } else {
            cfg.video_type = 'youtube';
            cfg.youtube_url = parsed.originalUrl;
          }
          el.setAttribute('data-settings', JSON.stringify(cfg));
        } catch {
          // ignore
        }
      }

      if (el.tagName.toLowerCase() === 'video') {
        el.setAttribute('src', parsed.originalUrl);
        el.removeAttribute('data-src');
        el.removeAttribute('data-lazy-src');
        el.querySelectorAll('source').forEach((source) => {
          source.setAttribute('src', parsed.originalUrl);
          source.removeAttribute('data-src');
        });
      } else {
        const innerVideo = el.querySelector('video');
        if (innerVideo) {
          innerVideo.setAttribute('src', parsed.originalUrl);
          innerVideo.removeAttribute('data-src');
          innerVideo.removeAttribute('data-lazy-src');
          innerVideo.querySelectorAll('source').forEach((srcEl) => {
            srcEl.setAttribute('src', parsed.originalUrl);
            srcEl.removeAttribute('data-src');
          });
        }
        const iframe = el.tagName.toLowerCase() === 'iframe' ? el : el.querySelector('iframe');
        if (iframe && !parsed.isDirect) {
          iframe.setAttribute('src', parsed.embedUrl);
          iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
        }
      }

      if (parsed.thumbUrl && patch.videoThumb === undefined) {
        const nextThumb = parsed.thumbUrl;
        const hadCustomThumb = Boolean(el.getAttribute('data-cx-video-custom-thumb') === 'true');
        if (!hadCustomThumb) {
          el.setAttribute('data-cx-video-thumb', nextThumb);
          const ov = el.querySelector('.elementor-custom-embed-image-overlay') as HTMLElement | null;
          if (ov) {
            ov.style.setProperty('background-image', `url("${nextThumb}")`);
            ov.style.setProperty('background-size', 'cover');
            ov.style.setProperty('background-position', 'center');
          }
        }
      }
    }
  }

  if (patch.videoThumb !== undefined) {
    const cleanThumb = patch.videoThumb.trim();
    const safeThumb = cleanThumb && isSafeHttpUrl(cleanThumb) ? cleanThumb : '';
    const ov = el.querySelector('.elementor-custom-embed-image-overlay') as HTMLElement | null;
    if (safeThumb) {
      el.setAttribute('data-cx-video-thumb', safeThumb);
      el.setAttribute('data-cx-video-custom-thumb', 'true');
      if (ov) {
        ov.style.setProperty('background-image', `url("${safeThumb}")`);
        ov.style.setProperty('background-size', 'cover');
        ov.style.setProperty('background-position', 'center');
      } else if (el.tagName.toLowerCase() === 'video') {
        el.setAttribute('poster', safeThumb);
      }
    } else {
      el.removeAttribute('data-cx-video-custom-thumb');
      const fallbackParsed = parseVideoUrl(el.getAttribute('data-cx-video-url') || el.getAttribute('data-cx-video-embed') || '');
      const autoThumb = fallbackParsed?.thumbUrl || '';
      if (autoThumb) {
        el.setAttribute('data-cx-video-thumb', autoThumb);
        if (ov) ov.style.setProperty('background-image', `url("${autoThumb}")`);
      } else {
        el.removeAttribute('data-cx-video-thumb');
      }
    }
  }

  if (patch.videoRatio !== undefined && patch.videoRatio.trim()) {
    const cleanRatio = patch.videoRatio.trim();
    if (/^\d+\s*\/\s*\d+$/.test(cleanRatio)) {
      if (el instanceof HTMLElement) backupOriginalStyle(el);
      el.setAttribute('data-cx-video-ratio', cleanRatio);
      const wrap = el.querySelector('.elementor-wrapper') as HTMLElement | null;
      const ov = el.querySelector('.elementor-custom-embed-image-overlay') as HTMLElement | null;
      const frame = el.tagName.toLowerCase() === 'iframe' ? (el as HTMLElement) : (el.querySelector('iframe, video') as HTMLElement | null);
      if (wrap) {
        const numeric = cleanRatio.split('/').map((n) => parseFloat(n.trim()));
        if (numeric[0] > 0 && numeric[1] > 0) {
          wrap.style.setProperty('--video-aspect-ratio', String(numeric[0] / numeric[1]));
        }
        wrap.style.setProperty('aspect-ratio', cleanRatio, 'important');
      }
      if (ov) {
        ov.style.setProperty('aspect-ratio', cleanRatio, 'important');
        ov.style.setProperty('height', 'auto', 'important');
      }
      if (frame) {
        frame.style.setProperty('aspect-ratio', cleanRatio, 'important');
        frame.style.setProperty('height', 'auto', 'important');
      }
      if (!wrap && !ov && !frame) {
        el.style.setProperty('aspect-ratio', cleanRatio, 'important');
      }
    }
  }

  if (patch.videoWidth !== undefined) {
    const wPx = Math.max(120, Math.min(2400, Math.round(patch.videoWidth)));
    if (el instanceof HTMLElement) backupOriginalStyle(el);
    el.setAttribute('data-cx-box-width', String(wPx));
    el.style.setProperty('width', `${wPx}px`, 'important');
    el.style.setProperty('max-width', 'none', 'important');
    el.style.setProperty('--container-widget-width', `${wPx}px`);
    el.style.setProperty('min-width', '0', 'important');
    if (el instanceof HTMLElement) unclipAncestorsInDoc(el);
  }

  if (patch.boxWidth !== undefined) {
    const wPx = Math.max(24, Math.min(2400, Math.round(patch.boxWidth)));
    if (el instanceof HTMLElement) backupOriginalStyle(el);
    el.removeAttribute('data-cx-autofit');
    el.removeAttribute('data-cx-autofit-align');
    el.setAttribute('data-cx-box-width', String(wPx));
    if (el.tagName.toLowerCase() === 'img' || el.hasAttribute('data-cx-video-box') || el.tagName.toLowerCase() === 'video') {
      el.style.setProperty('width', `${wPx}px`, 'important');
      el.style.setProperty('max-width', 'none', 'important');
      el.style.setProperty('min-width', '0', 'important');
      if (el.tagName.toLowerCase() === 'img') {
        el.style.setProperty('height', 'auto', 'important');
        el.style.setProperty('max-height', 'none', 'important');
      } else {
        el.style.setProperty('--container-widget-width', `${wPx}px`);
      }
      if (el instanceof HTMLElement) unclipAncestorsInDoc(el);
    } else {
      el.style.setProperty('box-sizing', 'border-box', 'important');
      el.style.setProperty('width', `${wPx}px`, 'important');
      el.style.setProperty('max-width', 'none', 'important');
    }
  }

  if (typeof patch.boxPadding === 'string' && patch.boxPadding.trim()) {
    if (el instanceof HTMLElement) backupOriginalStyle(el);
    el.setAttribute('data-cx-box-pad', patch.boxPadding.trim());
    el.style.setProperty('padding', patch.boxPadding.trim(), 'important');
  }

  if (patch.singleLine !== undefined) {
    if (el instanceof HTMLElement) backupOriginalStyle(el);
    if (patch.singleLine) {
      el.setAttribute('data-cx-nowrap', 'true');
      el.style.setProperty('white-space', 'nowrap', 'important');
      el.style.setProperty('min-width', 'max-content', 'important');
      el.style.setProperty('max-width', 'none', 'important');
    } else {
      el.removeAttribute('data-cx-nowrap');
      el.style.removeProperty('white-space');
      el.style.removeProperty('min-width');
      if (!el.hasAttribute('data-cx-box-width')) {
        el.style.removeProperty('max-width');
      }
    }
  }

  if (patch.iconSize !== undefined) {
    const px = Math.max(10, Math.min(160, Math.round(patch.iconSize)));
    const fontPx = Math.max(10, Math.round(px * 0.88));
    if (el instanceof HTMLElement) backupOriginalStyle(el);
    el.setAttribute('data-cx-icon-size', `${px}px`);
    el.setAttribute('data-cx-icon-font', `${fontPx}px`);
    el.style.setProperty('width', `${px}px`, 'important');
    el.style.setProperty('height', `${px}px`, 'important');
    el.style.setProperty('min-width', `${px}px`, 'important');
    el.style.setProperty('font-size', `${fontPx}px`, 'important');
    if (el.hasAttribute('data-cx-replaced-icon')) {
      el.style.setProperty('display', 'inline-flex', 'important');
      el.style.setProperty('align-items', 'center', 'important');
      el.style.setProperty('justify-content', 'center', 'important');
      el.style.setProperty('line-height', '1', 'important');
      el.style.setProperty('overflow', 'hidden', 'important');
    }
  }

  if (patch.offsetX !== undefined || patch.offsetY !== undefined) {
    const curX = patch.offsetX ?? (parseFloat(el.getAttribute('data-cx-offset-x') || '0') || 0);
    const curY = patch.offsetY ?? (parseFloat(el.getAttribute('data-cx-offset-y') || '0') || 0);
    const rx = Math.round(curX);
    const ry = Math.round(curY);
    if (el instanceof HTMLElement) backupOriginalStyle(el);
    el.setAttribute('data-cx-offset-x', String(rx));
    el.setAttribute('data-cx-offset-y', String(ry));
    if (rx === 0 && ry === 0) {
      el.style.removeProperty('translate');
      if (
        el instanceof HTMLElement &&
        !(el.tagName.toLowerCase() === 'img' && el.hasAttribute('data-cx-box-width'))
      ) {
        unliftElementInDoc(el);
      }
    } else {
      el.style.setProperty('translate', `${rx}px ${ry}px`, 'important');
      if (el instanceof HTMLElement) unclipAncestorsInDoc(el);
    }
  }

  if (patch.hidden !== undefined) {
    if (patch.hidden) {
      el.setAttribute('data-cx-hidden', 'true');
      el.style.setProperty('display', 'none', 'important');
    } else {
      el.removeAttribute('data-cx-hidden');
      el.style.removeProperty('display');
    }
  }

  return serializeDoc(doc);
}

export function replaceAllCheckoutsInLiveHtml(
  html: string,
  checkoutIds: string[],
  newCheckoutUrl: string,
): string {
  const safeHref = sanitizeHref(newCheckoutUrl);
  const doc = parseDoc(html);

  checkoutIds.forEach((id) => {
    const el = doc.querySelector(`[data-cx-id="${CSS.escape(id)}"]`) as HTMLElement | null;
    if (!el) return;
    // Keep FAQ/accordion toggle buttons interactive instead of turning them into redirects
    if (
      el.hasAttribute('aria-controls') ||
      el.hasAttribute('data-radix-collection-item') ||
      el.hasAttribute('aria-expanded')
    ) {
      return;
    }
    if (el.tagName.toLowerCase() === 'a') {
      el.setAttribute('href', safeHref);
      el.setAttribute('target', '_blank');
      el.setAttribute('rel', 'noopener noreferrer');
    } else {
      el.setAttribute('data-href', safeHref);
    }
  });

  return serializeDoc(doc);
}

export function findAndReplaceInLiveHtml(
  html: string,
  searchTerm: string,
  replacement: string,
): { html: string; count: number } {
  const from = searchTerm.trim();
  if (!from) return { html, count: 0 };

  const doc = parseDoc(html);
  let count = 0;

  const walker = doc.createTreeWalker(doc.body || doc.documentElement, NodeFilter.SHOW_TEXT);
  let current = walker.nextNode();
  while (current) {
    if (current.nodeValue && current.nodeValue.includes(from)) {
      const parentTag = current.parentElement?.tagName.toLowerCase();
      if (parentTag !== 'style' && parentTag !== 'script') {
        const occurrences = current.nodeValue.split(from).length - 1;
        count += occurrences;
        current.nodeValue = current.nodeValue.split(from).join(replacement);
      }
    }
    current = walker.nextNode();
  }

  doc.querySelectorAll('a[href], img[src], button[data-href]').forEach((el) => {
    for (const attr of ['href', 'src', 'data-href']) {
      const val = el.getAttribute(attr);
      if (val && val.includes(from)) {
        count += 1;
        const nextVal = val.split(from).join(replacement);
        el.setAttribute(attr, attr === 'src' ? sanitizeImageSrc(nextVal) : sanitizeHref(nextVal));
      }
    }
  });

  return { html: serializeDoc(doc), count };
}

export function cleanLiveHtmlForExport(html: string): string {
  const doc = parseDoc(html);
  doc.querySelectorAll('[data-cx-id]').forEach((el) => el.removeAttribute('data-cx-id'));
  doc.querySelectorAll('[data-cx-orig-style]').forEach((el) => el.removeAttribute('data-cx-orig-style'));
  doc.querySelectorAll('[data-cx-hidden]').forEach((el) => el.remove());
  doc.querySelectorAll('[data-cx-bridge]').forEach((el) => el.remove());
  doc.querySelectorAll('[data-cx-hover]').forEach((el) => el.removeAttribute('data-cx-hover'));
  doc.querySelectorAll('[data-cx-selected]').forEach((el) => el.removeAttribute('data-cx-selected'));
  doc.querySelectorAll('[data-cx-acc-open]').forEach((el) => el.removeAttribute('data-cx-acc-open'));
  doc.querySelectorAll('[data-cx-acc-grid-open]').forEach((el) => el.removeAttribute('data-cx-acc-grid-open'));
  doc.querySelectorAll('[data-cx-acc-trigger-open]').forEach((el) => el.removeAttribute('data-cx-acc-trigger-open'));
  doc.querySelectorAll('[data-cx-mode]').forEach((el) => el.removeAttribute('data-cx-mode'));
  doc.querySelectorAll('[data-cx-offset-x]').forEach((el) => el.removeAttribute('data-cx-offset-x'));
  doc.querySelectorAll('[data-cx-offset-y]').forEach((el) => el.removeAttribute('data-cx-offset-y'));
  doc.querySelectorAll('[data-cx-font-size]').forEach((el) => el.removeAttribute('data-cx-font-size'));
  doc.querySelectorAll('[data-cx-box-width]').forEach((el) => el.removeAttribute('data-cx-box-width'));
  doc.querySelectorAll('[data-cx-box-pad]').forEach((el) => el.removeAttribute('data-cx-box-pad'));
  doc.querySelectorAll('[data-cx-icon-size]').forEach((el) => el.removeAttribute('data-cx-icon-size'));
  doc.querySelectorAll('[data-cx-nowrap]').forEach((el) => el.removeAttribute('data-cx-nowrap'));
  doc.querySelectorAll('[data-cx-autofit]').forEach((el) => el.removeAttribute('data-cx-autofit'));
  doc.querySelectorAll('[data-cx-autofit-align]').forEach((el) => el.removeAttribute('data-cx-autofit-align'));
  doc.querySelectorAll('[data-cx-icon-font]').forEach((el) => el.removeAttribute('data-cx-icon-font'));
  doc.querySelectorAll('[data-cx-replaced-icon]').forEach((el) => el.removeAttribute('data-cx-replaced-icon'));
  doc.querySelectorAll('[data-cx-unclip]').forEach((el) => el.removeAttribute('data-cx-unclip'));
  doc.querySelectorAll('[data-cx-unclip-layer]').forEach((el) => el.removeAttribute('data-cx-unclip-layer'));
  doc.querySelectorAll('[data-cx-orig-unclip]').forEach((el) => el.removeAttribute('data-cx-orig-unclip'));
  doc.querySelectorAll('[data-cx-lifted]').forEach((el) => el.removeAttribute('data-cx-lifted'));
  doc.querySelectorAll('[data-cx-lifted-pos]').forEach((el) => el.removeAttribute('data-cx-lifted-pos'));
  doc.querySelectorAll('[data-cx-preview-href]').forEach((el) => {
    const raw = el.getAttribute('data-cx-preview-href') || '';
    if (raw) el.setAttribute('href', sanitizeHref(raw));
    el.removeAttribute('data-cx-preview-href');
  });
  doc.querySelectorAll('[data-cx-preview-action]').forEach((el) => {
    const raw = el.getAttribute('data-cx-preview-action') || '';
    if (raw) el.setAttribute('action', sanitizeHref(raw));
    el.removeAttribute('data-cx-preview-action');
  });

  doc.querySelectorAll('button[data-href]').forEach((btn) => {
    if (
      btn.hasAttribute('aria-controls') ||
      btn.hasAttribute('data-radix-collection-item') ||
      btn.hasAttribute('aria-expanded')
    ) {
      btn.removeAttribute('data-href');
      return;
    }
    const href = btn.getAttribute('data-href');
    if (href && href !== '#') {
      const anchor = doc.createElement('a');
      anchor.setAttribute('href', sanitizeHref(href));
      anchor.setAttribute('target', '_blank');
      anchor.setAttribute('rel', 'noopener noreferrer');
      anchor.setAttribute(
        'style',
        `${btn.getAttribute('style') || ''}; text-decoration: none; display: inline-flex; align-items: center; justify-content: center;`,
      );
      if (btn.className) anchor.className = btn.className;
      anchor.innerHTML = btn.innerHTML;
      btn.replaceWith(anchor);
    }
  });

  // Ensure Elementor lazy-loaded background sections stay visible in exported HTML
  doc.querySelectorAll('style').forEach((styleNode) => {
    const css = styleNode.textContent || '';
    if (css.includes('e-lazyloaded') && /background-image\s*:\s*none/i.test(css)) {
      const cleaned = css
        .replace(/@media\s+screen\s+and\s+\(max-height:\s*\d+px\)\s*\{[^}]*e-lazyloaded[^}]*\}/gi, '')
        .replace(/[^{}]*:not\(\.e-lazyloaded\)[^{]*\{[^}]*background-image\s*:\s*none[^}]*\}/gi, '')
        .trim();
      if (!cleaned) styleNode.remove();
      else styleNode.textContent = cleaned;
    }
  });
  doc.querySelectorAll('.e-con.e-parent, .e-con, [data-element_type="container"], [data-element_type="section"]').forEach((el) => {
    el.classList.add('e-lazyloaded');
  });

  // Strip temporary transparent video click shields & preview topbar markers so exported page plays natively
  doc.querySelectorAll('[data-cx-video-shield]').forEach((el) => el.remove());
  doc.querySelectorAll('[data-cx-preview-topbar]').forEach((el) => el.removeAttribute('data-cx-preview-topbar'));

  // Add lightweight dependency-free script for Elementor/lazy YouTube, Vimeo, Wistia, PandaVideo & direct MP4 embeds
  const hasVideoEmbeds = Boolean(
    doc.querySelector('[data-cx-video-embed], [data-widget_type="video.default"][data-settings], .elementor-widget-video[data-settings]'),
  );
  if (hasVideoEmbeds && doc.body) {
    // Hydrate any unhydrated Elementor video widgets from already-saved clones
    doc.querySelectorAll('[data-widget_type="video.default"][data-settings], .elementor-widget-video[data-settings]').forEach((el) => {
      if (el.getAttribute('data-cx-video-embed')) return;
      try {
        const settings = JSON.parse(el.getAttribute('data-settings') || '{}');
        const hostedUrl = settings.hosted_url && typeof settings.hosted_url === 'object' ? String(settings.hosted_url.url || '') : '';
        const externalUrl = settings.external_url && typeof settings.external_url === 'object' ? String(settings.external_url.url || '') : '';
        const rawUrl = String(
          settings.youtube_url || settings.vimeo_url || settings.videopress_url || hostedUrl || externalUrl || settings.video_url || '',
        );
        const parsed = parseVideoUrl(rawUrl);
        if (parsed) {
          el.setAttribute('data-cx-video-embed', parsed.embedUrl);
          el.setAttribute('data-cx-video-type', parsed.provider);
          const ratio = mapElementorAspectRatio(settings.aspect_ratio) || parsed.defaultRatio;
          if (ratio && !el.getAttribute('data-cx-video-ratio')) {
            el.setAttribute('data-cx-video-ratio', ratio);
          }
        }
      } catch {
        // Ignore malformed data-settings JSON
      }
    });

    const videoScriptEl = doc.createElement('script');
    videoScriptEl.textContent = `(function(){function mount(box,autoplay){var src=box.getAttribute('data-cx-video-embed');var vtype=(box.getAttribute('data-cx-video-type')||'').toLowerCase();if(!src||box.tagName==='IFRAME'||box.tagName==='VIDEO'||box.querySelector('iframe,video'))return;var w=box.querySelector('.elementor-wrapper')||box;var r=w.getBoundingClientRect();var ratio=box.getAttribute('data-cx-video-ratio')||(r.width>10&&r.height>10?Math.round(r.width)+' / '+Math.round(r.height):'16 / 9');if(vtype==='direct'||/\\.(mp4|webm|ogg|mov|m4v)(?:[?#].*)?$/i.test(src)){var v=document.createElement('video');v.src=src;v.controls=true;v.playsInline=true;if(autoplay)v.autoplay=true;v.style.cssText='width:100%;height:100%;aspect-ratio:'+ratio+';border:0;display:block;border-radius:inherit;background:#000;object-fit:contain;';w.innerHTML='';w.style.aspectRatio=ratio;w.appendChild(v);return;}var sep=src.indexOf('?')===-1?'?':'&';var finalSrc=autoplay?src+sep+'autoplay=1':src;var f=document.createElement('iframe');f.src=finalSrc;f.setAttribute('allow','accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share');f.setAttribute('allowfullscreen','');f.setAttribute('referrerpolicy','strict-origin-when-cross-origin');f.style.cssText='width:100%;height:100%;aspect-ratio:'+ratio+';border:0;display:block;border-radius:inherit;';w.innerHTML='';w.style.aspectRatio=ratio;w.appendChild(f);}document.querySelectorAll('[data-cx-video-autoframe="true"]').forEach(function(b){mount(b,false);});document.addEventListener('click',function(e){var trig=e.target&&e.target.closest?e.target.closest('[data-cx-video-trigger],[data-cx-video-embed]'):null;if(!trig)return;var box=trig.hasAttribute('data-cx-video-embed')?trig:trig.closest('[data-cx-video-embed]');if(!box||box.tagName==='IFRAME'||box.tagName==='VIDEO')return;if(box.querySelector('iframe,video'))return;e.preventDefault();mount(box,true);});})();`;
    doc.body.appendChild(videoScriptEl);
  }

  // Add lightweight dependency-free accordion script if page contains interactive FAQs
  const hasAccordions = Boolean(
    doc.querySelector(
      '[aria-expanded][aria-controls], [data-radix-collection-item], [role="region"][hidden], [data-state="closed"][role="region"]',
    ),
  );
  if (hasAccordions && doc.body) {
    const styleEl = doc.createElement('style');
    styleEl.textContent =
      '[data-cx-acc-open="true"]{display:block!important;height:auto!important;max-height:none!important;opacity:1!important;visibility:visible!important;overflow:visible!important;animation:none!important;}' +
      '[data-cx-acc-grid-open="true"]{grid-template-rows:1fr!important;}' +
      '[data-cx-acc-trigger-open="true"] svg:last-of-type{transform:rotate(180deg)!important;}';
    (doc.head || doc.body).appendChild(styleEl);

    const scriptEl = doc.createElement('script');
    scriptEl.textContent = `(function(){document.addEventListener('click',function(e){var t=e.target&&e.target.closest?e.target.closest('button,[role="button"],[aria-expanded],[data-radix-collection-item]'):null;if(!t)return;if(t.closest('header,nav'))return;var cid=t.getAttribute('aria-controls')||t.getAttribute('data-bs-target')||t.getAttribute('data-target');var p=cid?document.getElementById(cid.replace(/^#/,'')):null;if(!p&&t.parentElement&&t.parentElement.nextElementSibling&&t.parentElement.nextElementSibling.getAttribute('role')==='region'){p=t.parentElement.nextElementSibling;}if(!p)return;e.preventDefault();var open=t.getAttribute('aria-expanded')==='true'||t.getAttribute('data-state')==='open'||p.getAttribute('data-cx-acc-open')==='true';var next=!open;t.setAttribute('aria-expanded',String(next));if(t.hasAttribute('data-state'))t.setAttribute('data-state',next?'open':'closed');if(next)t.setAttribute('data-cx-acc-trigger-open','true');else t.removeAttribute('data-cx-acc-trigger-open');if(t.parentElement&&t.parentElement.hasAttribute('data-state'))t.parentElement.setAttribute('data-state',next?'open':'closed');var w=t.closest('[data-state]');if(w&&w!==t)w.setAttribute('data-state',next?'open':'closed');if(next){p.removeAttribute('hidden');p.setAttribute('data-state','open');p.setAttribute('data-cx-acc-open','true');}else{p.setAttribute('hidden','');p.setAttribute('data-state','closed');p.removeAttribute('data-cx-acc-open');}});})();`;
    doc.body.appendChild(scriptEl);
  }

  return serializeDoc(doc);
}

export function buildLivePreviewSrcDoc(html: string, initialMode: 'checkouts' | 'visual' | 'code'): string {
  // Neutralize external hrefs, target=_blank, and form actions in the preview DOM ONLY
  // so clicking/middle-clicking/submitting can NEVER navigate away or open redirect pages.
  // page.rawHtml and exported ZIP files always retain the real checkout URLs.
  const previewDoc = parseDoc(html);
  previewDoc.querySelectorAll('a').forEach((a) => {
    const rawHref = (a.getAttribute('href') || '').trim();
    if (rawHref && !rawHref.startsWith('#') && !/^javascript:/i.test(rawHref)) {
      if (!a.hasAttribute('data-cx-preview-href')) {
        a.setAttribute('data-cx-preview-href', rawHref);
      }
      a.setAttribute('href', 'javascript:void(0)');
    }
    a.removeAttribute('target');
    a.removeAttribute('ping');
  });
  previewDoc.querySelectorAll('form').forEach((form) => {
    const rawAction = form.getAttribute('action') || '';
    if (rawAction) form.setAttribute('data-cx-preview-action', rawAction);
    form.removeAttribute('action');
    form.removeAttribute('target');
  });
  html = serializeDoc(previewDoc);

  const bridgeStyle = `<style data-cx-bridge="true">
    html { scroll-behavior: smooth; }
    body[data-cx-mode="visual"] [data-cx-hover="true"] {
      outline: 2px dashed #3B82F6 !important;
      outline-offset: 3px !important;
      cursor: pointer !important;
    }
    [data-cx-selected="true"] {
      outline: 2px solid #3B82F6 !important;
      outline-offset: 3px !important;
      box-shadow: 0 0 0 4px rgba(59, 130, 246, 0.25) !important;
    }
    [data-cx-acc-open="true"] {
      display: block !important;
      height: auto !important;
      max-height: none !important;
      opacity: 1 !important;
      visibility: visible !important;
      overflow: visible !important;
      animation: none !important;
    }
    [data-cx-acc-open="true"] > * {
      animation: none !important;
    }
    [data-cx-acc-grid-open="true"] {
      grid-template-rows: 1fr !important;
    }
    [data-cx-acc-trigger-open="true"] svg:last-of-type {
      transform: rotate(180deg) !important;
    }
    body[data-cx-mode="visual"] [data-cx-selected="true"] {
      cursor: grab !important;
      user-select: none !important;
      -webkit-user-select: none !important;
      -webkit-user-drag: none !important;
    }
    body[data-cx-mode="visual"] img {
      -webkit-user-drag: none !important;
      user-select: none !important;
      -webkit-user-select: none !important;
    }
    [data-cx-video-shield="true"] {
      display: none;
    }
    body[data-cx-mode="visual"] [data-cx-video-box="true"] {
      position: relative;
    }
    body[data-cx-mode="visual"] [data-cx-video-shield="true"]:not([data-cx-shield-for]) {
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      position: absolute !important;
      inset: 0 !important;
      z-index: 25 !important;
      cursor: pointer !important;
      background: transparent !important;
    }
    body[data-cx-mode="visual"] [data-cx-video-shield="true"][data-cx-shield-hidden="true"] {
      display: none !important;
    }
    [data-cx-preview-topbar="true"] {
      z-index: 500 !important;
    }
    body[data-cx-mode="visual"] [data-cx-video-shield="true"][data-cx-shield-for] {
      position: fixed !important;
      z-index: 30 !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      cursor: pointer !important;
      background: transparent !important;
    }
    [data-cx-video-shield="true"] [data-cx-video-play="true"] {
      width: 56px;
      height: 56px;
      border-radius: 9999px;
      background: rgba(10, 10, 10, 0.78);
      border: 2px solid #FFFFFF;
      color: #FFFFFF;
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      opacity: 0;
      transition: opacity 0.14s ease, transform 0.14s ease;
      box-shadow: 0 8px 20px rgba(0, 0, 0, 0.35);
    }
    body[data-cx-mode="visual"] [data-cx-video-shield="true"]:hover [data-cx-video-play="true"],
    body[data-cx-mode="visual"] [data-cx-video-shield="true"][data-cx-shield-selected="true"] [data-cx-video-play="true"],
    body[data-cx-mode="visual"] [data-cx-selected="true"] > [data-cx-video-shield="true"] [data-cx-video-play="true"] {
      opacity: 1;
      transform: scale(1.04);
    }
    body[data-cx-mode="visual"] [data-cx-selected="true"].__cx_dragging {
      cursor: grabbing !important;
      transition: none !important;
      animation: none !important;
      will-change: translate !important;
    }
    body[data-cx-mode="visual"] .__cx_resizing {
      transition: none !important;
      animation: none !important;
      will-change: width, height, font-size !important;
    }
    body[data-cx-mode="visual"].__cx_interaction_lock,
    body[data-cx-mode="visual"].__cx_interaction_lock * {
      user-select: none !important;
      -webkit-user-select: none !important;
    }
    #__cx_tooltip {
      position: fixed;
      z-index: 2147483647;
      pointer-events: none;
      background: #0A0A0A;
      color: #FFFFFF;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-size: 11px;
      font-weight: 600;
      padding: 4px 8px;
      border-radius: 5px;
      white-space: nowrap;
      display: none;
      box-shadow: 0 6px 18px rgba(0,0,0,0.35);
    }
    #__cx_move_handle {
      position: fixed;
      z-index: 2147483646;
      display: none;
      align-items: center;
      gap: 4px;
      background: #2563EB;
      color: #FFFFFF;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-size: 10px;
      font-weight: 700;
      line-height: 1;
      padding: 4px 7px;
      border-radius: 5px;
      cursor: grab;
      user-select: none;
      -webkit-user-select: none;
      touch-action: none;
      box-shadow: 0 4px 12px rgba(37,99,235,0.4);
      white-space: nowrap;
    }
    #__cx_move_handle:active {
      cursor: grabbing;
    }
    #__cx_resize_handle {
      position: fixed;
      z-index: 2147483646;
      display: none;
      width: 14px;
      height: 14px;
      border-radius: 4px;
      background: #2563EB;
      border: 2px solid #FFFFFF;
      cursor: nwse-resize;
      user-select: none;
      -webkit-user-select: none;
      touch-action: none;
      box-shadow: 0 3px 10px rgba(37,99,235,0.45);
    }
    #__cx_guide_v {
      position: fixed;
      top: 0;
      bottom: 0;
      width: 1px;
      z-index: 2147483645;
      pointer-events: none;
      display: none;
      background: #2563EB;
      box-shadow: 0 0 0 0.5px rgba(255,255,255,0.8);
    }
    #__cx_guide_h {
      position: fixed;
      left: 0;
      right: 0;
      height: 1px;
      z-index: 2147483645;
      pointer-events: none;
      display: none;
      background: #2563EB;
      box-shadow: 0 0 0 0.5px rgba(255,255,255,0.8);
    }
    #__cx_drag_badge {
      position: fixed;
      z-index: 2147483647;
      pointer-events: none;
      display: none;
      background: #0A0A0A;
      color: #FFFFFF;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-size: 10px;
      font-weight: 600;
      line-height: 1;
      padding: 4px 7px;
      border-radius: 5px;
      white-space: nowrap;
      box-shadow: 0 4px 14px rgba(0,0,0,0.3);
    }
    #__cx_match_outline {
      position: fixed;
      z-index: 2147483644;
      pointer-events: none;
      display: none;
      border: 2px dashed #16A34A;
      border-radius: 4px;
      background: rgba(22, 163, 74, 0.06);
      box-sizing: border-box;
    }
  </style>`;

  const bridgeScript = `<script data-cx-bridge="true">
    (function () {
      var mode = ${JSON.stringify(initialMode)};
      var snapEnabled = true;
      var tooltip = document.createElement('div');
      tooltip.id = '__cx_tooltip';
      var moveHandle = document.createElement('div');
      moveHandle.id = '__cx_move_handle';
      moveHandle.setAttribute('data-cx-bridge', 'true');
      moveHandle.textContent = '✥ Mover';
      var resizeHandle = document.createElement('div');
      resizeHandle.id = '__cx_resize_handle';
      resizeHandle.setAttribute('data-cx-bridge', 'true');
      resizeHandle.title = 'Arraste para aumentar ou diminuir';
      var guideV = document.createElement('div');
      guideV.id = '__cx_guide_v';
      guideV.setAttribute('data-cx-bridge', 'true');
      var guideH = document.createElement('div');
      guideH.id = '__cx_guide_h';
      guideH.setAttribute('data-cx-bridge', 'true');
      var dragBadge = document.createElement('div');
      dragBadge.id = '__cx_drag_badge';
      dragBadge.setAttribute('data-cx-bridge', 'true');
      var matchOutline = document.createElement('div');
      matchOutline.id = '__cx_match_outline';
      matchOutline.setAttribute('data-cx-bridge', 'true');
      var activeDrag = null;
      var dragRafId = null;
      var suppressNextClick = false;
      var activeInlineVideoId = null;
      function neutralizeLinks(root) {
        var scope = root || document;
        var links = scope.querySelectorAll('a');
        for (var i = 0; i < links.length; i++) {
          var a = links[i];
          var raw = (a.getAttribute('href') || '').trim();
          if (raw && raw.charAt(0) !== '#' && !/^javascript:/i.test(raw)) {
            if (!a.hasAttribute('data-cx-preview-href')) {
              a.setAttribute('data-cx-preview-href', raw);
            }
            a.setAttribute('href', 'javascript:void(0)');
          }
          a.removeAttribute('target');
          a.removeAttribute('ping');
        }
        var forms = scope.querySelectorAll('form');
        for (var f = 0; f < forms.length; f++) {
          var act = forms[f].getAttribute('action') || '';
          if (act) forms[f].setAttribute('data-cx-preview-action', act);
          forms[f].removeAttribute('action');
          forms[f].removeAttribute('target');
        }
      }

      function readPreviewHref(el) {
        if (!el || !el.getAttribute) return undefined;
        var val = el.getAttribute('data-cx-preview-href') || el.getAttribute('data-href') || el.getAttribute('href') || '';
        if (!val || /^javascript:/i.test(val)) return undefined;
        return val;
      }

      function writePreviewHref(el, nextHref) {
        if (!el) return;
        if (el.tagName.toLowerCase() === 'a') {
          if (nextHref && nextHref.charAt(0) !== '#' && !/^javascript:/i.test(nextHref)) {
            el.setAttribute('data-cx-preview-href', nextHref);
            el.setAttribute('href', 'javascript:void(0)');
          } else {
            el.removeAttribute('data-cx-preview-href');
            el.setAttribute('href', nextHref || 'javascript:void(0)');
          }
          el.removeAttribute('target');
        } else {
          el.setAttribute('data-href', nextHref);
        }
      }

      var emojiRegexSource = ${JSON.stringify(EMOJI_MATCH_REGEX.source)};

      function extractEmojis(text) {
        if (!text) return [];
        try {
          var re = new RegExp(emojiRegexSource, 'gu');
          var matches = text.match(re);
          if (!matches) return [];
          var seen = {};
          var out = [];
          for (var i = 0; i < matches.length; i++) {
            var m = matches[i];
            if (!seen[m]) {
              seen[m] = true;
              out.push(m);
            }
          }
          return out;
        } catch (err) {
          return [];
        }
      }

      function isIconElement(el) {
        if (!el || !el.tagName) return false;
        var tag = el.tagName.toLowerCase();
        if (tag === 'svg') return true;
        if (el.getAttribute && el.getAttribute('data-cx-replaced-icon') === 'true') return true;
        if (tag === 'i' || tag === 'em') {
          var cls = typeof el.className === 'string' ? el.className.toLowerCase() : '';
          var hasIconCls = /\\b(fa|fas|far|fab|fal|fad|bi|ri|ti|mdi|lucide|icon|material-icons|eicon)\\b|fa-|bi-|ri-|icon-/.test(cls);
          var txt = (el.textContent || '').replace(/\\s+/g, ' ').trim();
          if (hasIconCls || (txt && txt.length <= 6 && extractEmojis(txt).length > 0)) return true;
        }
        return false;
      }

      function ensureIconAndEmojiIds() {
        var iconIdx = 1;
        var iNodes = document.querySelectorAll('i, em');
        for (var i = 0; i < iNodes.length; i++) {
          var n = iNodes[i];
          if (n.hasAttribute('data-cx-id')) continue;
          if (n.closest && n.closest('a[href], button, [role="button"]')) continue;
          var cls = typeof n.className === 'string' ? n.className.toLowerCase() : '';
          var hasIconCls = /\\b(fa|fas|far|fab|fal|fad|bi|ri|ti|mdi|lucide|icon|material-icons|eicon)\\b|fa-|bi-|ri-|icon-/.test(cls);
          var txt = (n.textContent || '').replace(/\\s+/g, ' ').trim();
          if (!hasIconCls && (!txt || txt.length > 8)) continue;
          if (n.children && n.children.length > 0 && !hasIconCls) continue;
          n.setAttribute('data-cx-id', 'cx-ico-auto-' + (iconIdx++));
        }

        var svgs = document.querySelectorAll('svg');
        for (var s = 0; s < svgs.length; s++) {
          var sv = svgs[s];
          if (sv.hasAttribute('data-cx-id')) continue;
          if (sv.closest && sv.closest('a[href], button, [role="button"]')) continue;
          var wa = parseFloat(sv.getAttribute('width') || '');
          var ha = parseFloat(sv.getAttribute('height') || '');
          if ((!isNaN(wa) && wa > 140) || (!isNaN(ha) && ha > 140)) continue;
          sv.setAttribute('data-cx-id', 'cx-ico-auto-' + (iconIdx++));
        }

        var emoIdx = 1;
        var divs = document.querySelectorAll('div');
        for (var d = 0; d < divs.length; d++) {
          var dv = divs[d];
          if (dv.hasAttribute('data-cx-id')) continue;
          if (dv.closest && dv.closest('a[href], button, [role="button"], [data-cx-video-box="true"]')) continue;
          if (dv.children && dv.children.length > 0) continue;
          var dTxt = (dv.textContent || '').replace(/\\s+/g, ' ').trim();
          if (!dTxt || dTxt.length > 300) continue;
          if (dTxt.length <= 10 && extractEmojis(dTxt).length > 0) {
            dv.setAttribute('data-cx-id', 'cx-emo-auto-' + (emoIdx++));
          } else {
            dv.setAttribute('data-cx-id', 'cx-txt-div-' + (emoIdx++));
          }
        }

        // Also ensure any untagged buttons or text spans inside cards/bars are selectable
        var btnIdx = 1;
        var rawBtns = document.querySelectorAll('button, [role="button"]');
        for (var b = 0; b < rawBtns.length; b++) {
          var rb = rawBtns[b];
          if (rb.hasAttribute('data-cx-id') || rb.hasAttribute('data-cx-bridge') || rb.hasAttribute('data-cx-video-play')) continue;
          if (rb.closest && rb.closest('[data-cx-video-box="true"]')) continue;
          if (rb.closest && rb.closest('a[href]')) continue;
          rb.setAttribute('data-cx-id', 'cx-btn-auto-' + (btnIdx++));
        }

        var spIdx = 1;
        var rawSpans = document.querySelectorAll('span, p, h1, h2, h3, h4, h5, h6, label, li, strong, b');
        for (var sp = 0; sp < rawSpans.length; sp++) {
          var rs = rawSpans[sp];
          if (rs.hasAttribute('data-cx-id')) continue;
          if (rs.closest && rs.closest('a[href], button, [role="button"], [data-cx-video-box="true"]')) continue;
          if (rs.querySelector && rs.querySelector('div, p, h1, h2, h3, h4, ul, ol, img, svg, button, a')) continue;
          var sTxt = (rs.textContent || '').replace(/\\s+/g, ' ').trim();
          if (!sTxt) continue;
          rs.setAttribute('data-cx-id', 'cx-txt-auto-' + (spIdx++));
        }
      }

      function mountBridgeUi() {
        if (document.body) {
          if (!tooltip.parentNode) document.body.appendChild(tooltip);
          if (!moveHandle.parentNode) document.body.appendChild(moveHandle);
          if (!resizeHandle.parentNode) document.body.appendChild(resizeHandle);
          if (!guideV.parentNode) document.body.appendChild(guideV);
          if (!guideH.parentNode) document.body.appendChild(guideH);
          if (!dragBadge.parentNode) document.body.appendChild(dragBadge);
          if (!matchOutline.parentNode) document.body.appendChild(matchOutline);
        }
      }

      function parseVideoUrlInBridge(raw) {
        var input = String(raw || '').trim();
        if (!input || !/^https?:\\/\\//i.test(input)) return null;
        var yt = input.match(/(?:youtube(?:-nocookie)?\\.com\\/(?:watch\\?(?:.*&)?v=|embed\\/|shorts\\/|live\\/|v\\/)|youtu\\.be\\/)([A-Za-z0-9_-]{11})/i);
        if (yt) {
          var isShort = /youtube(?:-nocookie)?\\.com\\/shorts\\//i.test(input);
          return { provider: 'youtube', id: yt[1], originalUrl: input, embedUrl: 'https://www.youtube.com/embed/' + yt[1] + '?rel=0&modestbranding=1&playsinline=1', thumbUrl: 'https://i.ytimg.com/vi/' + yt[1] + '/hqdefault.jpg', defaultRatio: isShort ? '9 / 16' : '' };
        }
        var vm = input.match(/(?:player\\.)?vimeo\\.com\\/(?:video\\/)?(\\d{6,12})/i);
        if (vm) {
          var vh = input.match(/[?&]h=([A-Za-z0-9]+)/i);
          var vhQ = vh ? '?h=' + vh[1] : '';
          return { provider: 'vimeo', id: vm[1], originalUrl: input, embedUrl: 'https://player.vimeo.com/video/' + vm[1] + vhQ, thumbUrl: '', defaultRatio: '' };
        }
        var ws = input.match(/wistia\\.(?:com|net)\\/(?:medias|embed\\/iframe)\\/([A-Za-z0-9]+)/i);
        if (ws) return { provider: 'wistia', id: ws[1], originalUrl: input, embedUrl: 'https://fast.wistia.net/embed/iframe/' + ws[1], thumbUrl: '', defaultRatio: '' };
        var dm = input.match(/(?:dailymotion\\.com\\/(?:embed\\/)?video\\/|dai\\.ly\\/)([A-Za-z0-9]+)/i);
        if (dm) return { provider: 'dailymotion', id: dm[1], originalUrl: input, embedUrl: 'https://www.dailymotion.com/embed/video/' + dm[1], thumbUrl: 'https://www.dailymotion.com/thumbnail/video/' + dm[1], defaultRatio: '' };
        var lm = input.match(/loom\\.com\\/(?:share|embed)\\/([A-Za-z0-9]+)/i);
        if (lm) return { provider: 'loom', id: lm[1], originalUrl: input, embedUrl: 'https://www.loom.com/embed/' + lm[1], thumbUrl: '', defaultRatio: '' };
        if (/pandavideo\\.com\\.br/i.test(input)) return { provider: 'pandavideo', id: '', originalUrl: input, embedUrl: input, thumbUrl: '', defaultRatio: '' };
        var vt = input.match(/scripts\\.converteai\\.net\\/([a-f0-9-]+)\\/players\\/([a-f0-9-]+)\\/(?:v\\d+\\/)?player\\.js/i);
        if (vt) return { provider: 'converteai', id: vt[2], originalUrl: input, embedUrl: 'https://scripts.converteai.net/' + vt[1] + '/players/' + vt[2] + '/embed.html', thumbUrl: 'https://images.converteai.net/' + vt[1] + '/players/' + vt[2] + '/thumbnail.jpg', defaultRatio: '' };
        if (/converteai\\.net/i.test(input)) return { provider: 'converteai', id: '', originalUrl: input, embedUrl: input, thumbUrl: '', defaultRatio: '' };
        if (/iframe\\.mediadelivery\\.net\\/(?:embed|play)\\//i.test(input)) return { provider: 'bunny', id: '', originalUrl: input, embedUrl: input.replace(/\\/play\\//i, '/embed/'), thumbUrl: '', defaultRatio: '' };
        if (/cloudflarestream\\.com|videodelivery\\.net/i.test(input)) return { provider: 'cloudflare', id: '', originalUrl: input, embedUrl: input, thumbUrl: '', defaultRatio: '' };
        if (/\\.(mp4|webm|ogg|mov|m4v)(?:[?#].*)?$/i.test(input)) return { provider: 'direct', id: '', originalUrl: input, embedUrl: input, thumbUrl: '', defaultRatio: '' };
        return { provider: 'generic', id: '', originalUrl: input, embedUrl: input, thumbUrl: '', defaultRatio: '' };
      }

      var knownVideoHostRe = /youtube(?:-nocookie)?\\.com|youtu\\.be|vimeo\\.com|wistia\\.(?:com|net)|dailymotion\\.com|dai\\.ly|loom\\.com|pandavideo\\.com\\.br|converteai\\.net|mediadelivery\\.net|cloudflarestream\\.com|videodelivery\\.net/i;

      function inferVideoFromThumbInBridge(thumbUrl) {
        var input = String(thumbUrl || '').trim();
        if (!input || !/^https?:\\/\\//i.test(input)) return null;
        var ytThumb = input.match(/(?:i\\d*\\.ytimg\\.com|img\\.youtube\\.com)\\/vi(?:_webp)?\\/([A-Za-z0-9_-]{11})(?:\\/|\\?|$)/i);
        if (ytThumb && ytThumb[1]) {
          return parseVideoUrlInBridge('https://www.youtube.com/watch?v=' + ytThumb[1]);
        }
        var vmThumb = input.match(/vumbnail\\.com\\/(\\d{6,12})/i);
        if (vmThumb && vmThumb[1]) {
          return parseVideoUrlInBridge('https://vimeo.com/' + vmThumb[1]);
        }
        var dmThumb = input.match(/dailymotion\\.com\\/thumbnail\\/video\\/([A-Za-z0-9]+)/i);
        if (dmThumb && dmThumb[1]) {
          return parseVideoUrlInBridge('https://www.dailymotion.com/video/' + dmThumb[1]);
        }
        var vtThumb = input.match(/images\\.converteai\\.net\\/([a-f0-9-]+)\\/players\\/([a-f0-9-]+)\\/thumbnail/i);
        if (vtThumb && vtThumb[1] && vtThumb[2]) {
          return parseVideoUrlInBridge('https://scripts.converteai.net/' + vtThumb[1] + '/players/' + vtThumb[2] + '/embed.html');
        }
        return null;
      }

      function getStickyTopBarBottom() {
        var maxBottom = 0;
        var vw = window.innerWidth || 1000;
        var candidates = document.querySelectorAll('header, nav, .sticky, .fixed, .offer-topbar, [style*="sticky"], [style*="fixed"], [data-cx-preview-topbar="true"]');
        for (var i = 0; i < candidates.length; i++) {
          var el = candidates[i];
          if (!el || el.hasAttribute('data-cx-bridge') || el.getAttribute('data-cx-video-shield') === 'true') continue;
          var cs = window.getComputedStyle(el);
          if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity || '1') === 0) continue;
          if (cs.position !== 'sticky' && cs.position !== 'fixed') continue;
          var r = el.getBoundingClientRect();
          if (r.top <= 16 && r.bottom > 0 && r.height >= 20 && r.height <= 200 && r.width >= vw * 0.6) {
            el.setAttribute('data-cx-preview-topbar', 'true');
            if (r.bottom > maxBottom) maxBottom = r.bottom;
          }
        }
        return Math.round(maxBottom);
      }

      function mapElementorRatioInBridge(raw) {
        if (typeof raw !== 'string') return '';
        var key = raw.trim().replace(/\\s+/g, '');
        if (/^\\d+\\/\\d+$/.test(key)) { var parts = key.split('/'); return parts[0] + ' / ' + parts[1]; }
        if (key === '169') return '16 / 9';
        if (key === '916') return '9 / 16';
        if (key === '219') return '21 / 9';
        if (key === '43') return '4 / 3';
        if (key === '32') return '3 / 2';
        if (key === '11') return '1 / 1';
        if (key === '45') return '4 / 5';
        return '';
      }

      function isVideoElement(el) {
        if (!el || !el.tagName) return false;
        var tag = el.tagName.toLowerCase();
        if (tag === 'video' || tag === 'vturb-smartplayer' || tag === 'lite-youtube') return true;
        if (el.getAttribute && (el.getAttribute('data-cx-video-box') === 'true' || el.hasAttribute('data-cx-video-embed'))) return true;
        if (el.classList && el.classList.contains('elementor-widget-video')) return true;
        if (tag === 'iframe' && knownVideoHostRe.test(el.getAttribute('src') || el.getAttribute('data-src') || '')) return true;
        return false;
      }

      function measureVideoRect(el) {
        if (!el || !el.getBoundingClientRect) return null;
        var target = el;
        var wrap = el.querySelector && el.querySelector('.elementor-custom-embed-image-overlay, .elementor-wrapper, iframe, video');
        if (wrap && el.tagName.toLowerCase() !== 'video' && el.tagName.toLowerCase() !== 'iframe') {
          var wr = wrap.getBoundingClientRect();
          if (wr.width >= 24 && wr.height >= 24) target = wrap;
        }
        var r = target.getBoundingClientRect();
        if (r.width < 16 || r.height < 16) {
          r = el.getBoundingClientRect();
        }
        var cs = window.getComputedStyle(target);
        var br = cs.borderRadius || window.getComputedStyle(el).borderRadius || '0px';
        var visible = r.width >= 16 && r.height >= 16 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth;
        var clipTop = getStickyTopBarBottom();
        return {
          top: Math.round(r.top),
          left: Math.round(r.left),
          width: Math.round(r.width),
          height: Math.round(r.height),
          borderRadius: br,
          clipTop: clipTop,
          visible: visible
        };
      }

      function emitInlineVideoPlay(box, allowEmpty) {
        if (!box) return;
        var vidId = box.getAttribute('data-cx-id') || '';
        var vp = readVideoPayload(box);
        if (!vp || (!allowEmpty && !vp.embedUrl && !vp.url)) return;
        var rect = measureVideoRect(box);
        if (!rect) return;
        activeInlineVideoId = vidId || null;
        hideHandles();
        syncVideoShieldPositions();
        window.parent.postMessage({
          type: 'cx:playInlineVideo',
          payload: {
            id: vidId,
            url: vp.url || '',
            embedUrl: vp.embedUrl || '',
            provider: vp.provider || 'facade',
            thumbUrl: vp.thumb || '',
            rect: rect
          }
        }, '*');
      }

      function syncInlineVideoRect() {
        if (!activeInlineVideoId) return;
        var target = document.querySelector('[data-cx-id="' + activeInlineVideoId + '"]');
        if (!target) {
          activeInlineVideoId = null;
          window.parent.postMessage({ type: 'cx:stopInlineVideo' }, '*');
          return;
        }
        var rect = measureVideoRect(target);
        if (!rect) return;
        window.parent.postMessage({
          type: 'cx:inlineVideoRect',
          payload: { id: activeInlineVideoId, rect: rect }
        }, '*');
      }

      function ensureVideoShield(box) {
        if (!box) return;
        var tag = box.tagName ? box.tagName.toLowerCase() : '';
        if (tag === 'iframe' || tag === 'video') {
          var vidId = box.getAttribute('data-cx-id');
          if (!vidId || !document.body) return;
          var existingFloat = document.querySelector('[data-cx-video-shield="true"][data-cx-shield-for="' + vidId + '"]');
          if (!existingFloat) {
            var fsh = document.createElement('div');
            fsh.setAttribute('data-cx-video-shield', 'true');
            fsh.setAttribute('data-cx-shield-for', vidId);
            fsh.setAttribute('data-cx-bridge', 'true');
            var pbtn = document.createElement('button');
            pbtn.type = 'button';
            pbtn.setAttribute('data-cx-video-play', 'true');
            pbtn.setAttribute('data-cx-shield-for', vidId);
            pbtn.setAttribute('aria-label', 'Reproduzir vídeo na página');
            pbtn.title = 'Assistir na página';
            pbtn.innerHTML = '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="currentColor" style="margin-left:2px"><path d="M8 5v14l11-7z"/></svg>';
            fsh.appendChild(pbtn);
            document.body.appendChild(fsh);
          }
          syncVideoShieldPositions();
          return;
        }
        if (!box.querySelector || !box.querySelector('iframe, video')) return;
        if (box.querySelector('[data-cx-video-shield="true"]')) return;
        var sh = document.createElement('div');
        sh.setAttribute('data-cx-video-shield', 'true');
        sh.setAttribute('data-cx-bridge', 'true');
        var cpbtn = document.createElement('button');
        cpbtn.type = 'button';
        cpbtn.setAttribute('data-cx-video-play', 'true');
        cpbtn.setAttribute('aria-label', 'Reproduzir vídeo na página');
        cpbtn.title = 'Assistir na página';
        cpbtn.innerHTML = '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="currentColor" style="margin-left:2px"><path d="M8 5v14l11-7z"/></svg>';
        sh.appendChild(cpbtn);
        box.appendChild(sh);
      }

      function syncVideoShieldPositions() {
        var inlineShields = document.querySelectorAll('[data-cx-video-shield="true"]:not([data-cx-shield-for])');
        for (var k = 0; k < inlineShields.length; k++) {
          var ish = inlineShields[k];
          var iparent = ish.parentElement;
          var ipId = iparent ? iparent.getAttribute('data-cx-id') : '';
          if (activeInlineVideoId && ipId === activeInlineVideoId) {
            ish.setAttribute('data-cx-shield-hidden', 'true');
          } else {
            ish.removeAttribute('data-cx-shield-hidden');
          }
        }
        var topBarBottom = getStickyTopBarBottom();
        var shields = document.querySelectorAll('[data-cx-video-shield="true"][data-cx-shield-for]');
        for (var i = 0; i < shields.length; i++) {
          var sh = shields[i];
          var targetId = sh.getAttribute('data-cx-shield-for');
          if (!targetId || mode !== 'visual' || targetId === activeInlineVideoId) {
            sh.style.setProperty('display', 'none', 'important');
            continue;
          }
          var targetEl = document.querySelector('[data-cx-id="' + targetId + '"]');
          if (!targetEl || !targetEl.getBoundingClientRect) {
            sh.remove();
            continue;
          }
          var r = targetEl.getBoundingClientRect();
          if (r.width < 10 || r.height < 10 || r.bottom <= topBarBottom || r.top > window.innerHeight || r.right < 0 || r.left > window.innerWidth) {
            sh.style.setProperty('display', 'none', 'important');
            continue;
          }
          if (selectedEl && selectedEl === targetEl) {
            sh.setAttribute('data-cx-shield-selected', 'true');
          } else {
            sh.removeAttribute('data-cx-shield-selected');
          }
          var clipInset = r.top < topBarBottom ? Math.round(topBarBottom - r.top) : 0;
          sh.style.removeProperty('display');
          sh.style.setProperty('top', Math.round(r.top) + 'px', 'important');
          sh.style.setProperty('left', Math.round(r.left) + 'px', 'important');
          sh.style.setProperty('width', Math.round(r.width) + 'px', 'important');
          sh.style.setProperty('height', Math.round(r.height) + 'px', 'important');
          if (clipInset > 0) {
            sh.style.setProperty('clip-path', 'inset(' + clipInset + 'px 0 0 0)', 'important');
          } else {
            sh.style.removeProperty('clip-path');
          }
        }
      }

      function readVideoPayload(el) {
        var rawUrl = el.getAttribute('data-cx-video-url') || '';
        var embedUrl = el.getAttribute('data-cx-video-embed') || '';
        var provider = el.getAttribute('data-cx-video-type') || '';
        var thumb = el.getAttribute('data-cx-video-thumb') || '';
        var elRatio = el.getAttribute('data-cx-video-ratio') || '';
        if (!rawUrl && el.hasAttribute('data-settings')) {
          try {
            var cfg = JSON.parse(el.getAttribute('data-settings') || '{}');
            var hostedUrl = cfg.hosted_url && typeof cfg.hosted_url === 'object' ? String(cfg.hosted_url.url || '') : '';
            var externalUrl = cfg.external_url && typeof cfg.external_url === 'object' ? String(cfg.external_url.url || '') : '';
            rawUrl = String(cfg.youtube_url || cfg.vimeo_url || cfg.videopress_url || hostedUrl || externalUrl || cfg.video_url || '');
            if (!thumb && cfg.image_overlay && typeof cfg.image_overlay === 'object' && cfg.image_overlay.url) {
              thumb = String(cfg.image_overlay.url);
            }
            if (!elRatio && cfg.aspect_ratio) {
              elRatio = mapElementorRatioInBridge(cfg.aspect_ratio);
            }
          } catch (err) {}
        }
        if (!rawUrl) {
          var vNode = el.tagName.toLowerCase() === 'video' ? el : (el.querySelector ? el.querySelector('video') : null);
          if (vNode) {
            var srcNode = vNode.querySelector('source');
            var vCand = vNode.getAttribute('src') || vNode.getAttribute('data-src') || vNode.getAttribute('data-lazy-src') || vNode.getAttribute('data-video-src') || vNode.getAttribute('data-original') || vNode.getAttribute('data-mp4') || vNode.getAttribute('data-hls') || (srcNode ? (srcNode.getAttribute('src') || srcNode.getAttribute('data-src') || srcNode.getAttribute('data-lazy-src') || '') : '') || '';
            if (vCand && !/^blob:/i.test(vCand.trim())) {
              rawUrl = vCand;
            }
            if (!thumb) thumb = vNode.getAttribute('poster') || vNode.getAttribute('data-poster') || '';
          }
        }
        if (!rawUrl) {
          var ytId = el.getAttribute('data-youtube-id') || el.getAttribute('data-yt-id') || el.getAttribute('videoid') || el.getAttribute('data-videoid') || '';
          var vmId = el.getAttribute('data-vimeo-id') || '';
          rawUrl = el.getAttribute('data-video-url') || el.getAttribute('data-video-src') || el.getAttribute('data-embed-url') || el.getAttribute('data-embed') || el.getAttribute('data-video') || (el.tagName.toLowerCase() === 'a' ? el.getAttribute('data-cx-preview-href') || el.getAttribute('href') || '' : '') || (ytId && /^[A-Za-z0-9_-]{11}$/.test(ytId) ? 'https://youtu.be/' + ytId : vmId ? 'https://vimeo.com/' + vmId : '');
        }
        if (!rawUrl) {
          var f = el.tagName.toLowerCase() === 'iframe' ? el : (el.querySelector ? el.querySelector('iframe') : null);
          if (f) rawUrl = f.getAttribute('src') || f.getAttribute('data-src') || f.getAttribute('data-lazy-src') || f.getAttribute('data-litespeed-src') || f.getAttribute('data-rocket-src') || f.getAttribute('data-embed-src') || '';
        }
        if (!thumb && el.querySelector) {
          var tImg = el.querySelector('img');
          if (tImg) thumb = tImg.getAttribute('src') || tImg.getAttribute('data-src') || tImg.getAttribute('data-lazy-src') || '';
        }
        if (/^blob:/i.test((rawUrl || '').trim())) rawUrl = '';
        if (/^blob:/i.test((embedUrl || '').trim())) embedUrl = '';
        var parsed = (rawUrl || embedUrl) ? parseVideoUrlInBridge(rawUrl || embedUrl) : null;
        if (!parsed && thumb) {
          var fromThumb = inferVideoFromThumbInBridge(thumb);
          if (fromThumb) {
            parsed = fromThumb;
            rawUrl = fromThumb.originalUrl;
            embedUrl = fromThumb.embedUrl;
            provider = fromThumb.provider;
          }
        }
        if (!elRatio && parsed && parsed.defaultRatio) elRatio = parsed.defaultRatio;
        if (!elRatio && el.getBoundingClientRect) {
          var br = el.getBoundingClientRect();
          if (br.width >= 24 && br.height >= 24) {
            elRatio = Math.round(br.width) + ' / ' + Math.round(br.height);
          }
        }
        var outProvider = (provider && provider !== 'facade') ? provider : (parsed ? parsed.provider : (el.tagName.toLowerCase() === 'video' ? 'direct' : 'facade'));
        return {
          url: rawUrl || (parsed ? parsed.originalUrl : embedUrl),
          embedUrl: embedUrl || (parsed ? parsed.embedUrl : rawUrl),
          provider: outProvider,
          thumb: thumb || (parsed ? parsed.thumbUrl : ''),
          ratio: elRatio || '16 / 9'
        };
      }

      function fixElementorLazyloadAndVideos() {
        var styles = document.querySelectorAll('style');
        for (var si = 0; si < styles.length; si++) {
          var stEl = styles[si];
          var css = stEl.textContent || '';
          if (css.indexOf('e-lazyloaded') !== -1 && /background-image\\s*:\\s*none/i.test(css)) {
            var cleaned = css
              .replace(/@media\\s+screen\\s+and\\s+\\(max-height:\\s*\\d+px\\)\\s*\\{[^}]*e-lazyloaded[^}]*\\}/gi, '')
              .replace(/[^{}]*:not\\(\\.e-lazyloaded\\)[^{]*\\{[^}]*background-image\\s*:\\s*none[^}]*\\}/gi, '')
              .trim();
            if (!cleaned) stEl.remove();
            else stEl.textContent = cleaned;
          }
        }
        var containers = document.querySelectorAll('.e-con.e-parent, .e-con, [data-element_type="container"], [data-element_type="section"]');
        for (var ci = 0; ci < containers.length; ci++) {
          containers[ci].classList.add('e-lazyloaded');
        }

        // Universal video auto-detection & hydration (works on both newly cloned and previously saved pages)
        var autoVidIdx = 1;
        var vidWidgets = document.querySelectorAll('[data-widget_type="video.default"][data-settings], .elementor-widget-video[data-settings]');
        for (var vi = 0; vi < vidWidgets.length; vi++) {
          var vw = vidWidgets[vi];
          try {
            var cfg = JSON.parse(vw.getAttribute('data-settings') || '{}');
            var hostedUrl = cfg.hosted_url && typeof cfg.hosted_url === 'object' ? String(cfg.hosted_url.url || '') : '';
            var externalUrl = cfg.external_url && typeof cfg.external_url === 'object' ? String(cfg.external_url.url || '') : '';
            var rawUrl = String(cfg.youtube_url || cfg.vimeo_url || cfg.videopress_url || hostedUrl || externalUrl || cfg.video_url || '');
            var parsedV = parseVideoUrlInBridge(rawUrl);
            if (!parsedV) continue;
            var cfgThumb = (cfg.image_overlay && typeof cfg.image_overlay === 'object' && cfg.image_overlay.url) ? String(cfg.image_overlay.url) : '';
            var thumb = vw.getAttribute('data-cx-video-thumb') || cfgThumb || parsedV.thumbUrl;
            var detectedRatio = vw.getAttribute('data-cx-video-ratio') || mapElementorRatioInBridge(cfg.aspect_ratio) || parsedV.defaultRatio || '';
            if (!vw.getAttribute('data-cx-id')) vw.setAttribute('data-cx-id', 'cx-vid-auto-' + (autoVidIdx++));
            vw.setAttribute('data-cx-video-box', 'true');
            if (!vw.getAttribute('data-cx-video-url')) vw.setAttribute('data-cx-video-url', rawUrl);
            if (!vw.getAttribute('data-cx-video-embed')) vw.setAttribute('data-cx-video-embed', parsedV.embedUrl);
            if (!vw.getAttribute('data-cx-video-type')) vw.setAttribute('data-cx-video-type', parsedV.provider);
            if (detectedRatio && !vw.getAttribute('data-cx-video-ratio')) vw.setAttribute('data-cx-video-ratio', detectedRatio);
            if (thumb && !vw.getAttribute('data-cx-video-thumb')) vw.setAttribute('data-cx-video-thumb', thumb);
            var wrap = vw.querySelector('.elementor-wrapper');
            if (!wrap) {
              wrap = document.createElement('div');
              wrap.className = 'elementor-wrapper elementor-open-inline';
              vw.appendChild(wrap);
            }
            var ov = wrap.querySelector('.elementor-custom-embed-image-overlay');
            if (ov) {
              var ovStyle = ov.getAttribute('style') || '';
              if (thumb && ovStyle.toLowerCase().indexOf('background-image') === -1) {
                ov.style.setProperty('background-image', 'url("' + thumb + '")');
              }
              if (!ov.style.aspectRatio && !ov.querySelector('img')) {
                ov.style.setProperty('aspect-ratio', detectedRatio || '16 / 9');
              }
              ov.style.setProperty('background-size', 'cover');
              ov.style.setProperty('background-position', 'center');
              ov.setAttribute('data-cx-video-trigger', 'true');
            } else if (thumb && !wrap.querySelector('iframe, video')) {
              var safeThumb = thumb.replace(/'/g, '%27').replace(/"/g, '%22');
              var useRatio = detectedRatio || '16 / 9';
              wrap.innerHTML =
                '<div class="elementor-custom-embed-image-overlay" data-cx-video-trigger="true" style="position:relative;width:100%;aspect-ratio:' + useRatio + ';border-radius:inherit;overflow:hidden;cursor:pointer;display:flex;align-items:center;justify-content:center;background-image:url(' + safeThumb + ');background-size:cover;background-position:center;">' +
                '<div class="elementor-custom-embed-play" data-cx-video-trigger="true" role="button" aria-label="Reproduzir vídeo" style="width:72px;height:72px;border-radius:9999px;background:rgba(0,0,0,0.65);border:2px solid #fff;display:flex;align-items:center;justify-content:center;">' +
                '<svg aria-hidden="true" width="28" height="28" viewBox="0 0 24 24" fill="#fff"><path d="M8 5v14l11-7z"/></svg>' +
                '</div></div>';
            }
            ensureVideoShield(vw);
          } catch (err) {}
        }

        // Tag standalone video iframes & HTML5 <video> tags on any page
        var frames = document.querySelectorAll('iframe');
        for (var fi = 0; fi < frames.length; fi++) {
          var fr = frames[fi];
          var fSrc = fr.getAttribute('src') || fr.getAttribute('data-src') || fr.getAttribute('data-lazy-src') || fr.getAttribute('data-litespeed-src') || fr.getAttribute('data-rocket-src') || fr.getAttribute('data-embed-src') || '';
          if (!knownVideoHostRe.test(fSrc)) continue;
          var parsedF = parseVideoUrlInBridge(fSrc);
          if (!parsedF) continue;
          var pBox = fr.closest('[data-cx-video-box="true"], .elementor-widget-video') || (fr.parentElement && fr.parentElement.children.length === 1 && (fr.parentElement.tagName.toLowerCase() === 'div' || fr.parentElement.tagName.toLowerCase() === 'figure') ? fr.parentElement : fr);
          if (!pBox.getAttribute('data-cx-id')) pBox.setAttribute('data-cx-id', 'cx-vid-auto-' + (autoVidIdx++));
          pBox.setAttribute('data-cx-video-box', 'true');
          if (!pBox.getAttribute('data-cx-video-url')) pBox.setAttribute('data-cx-video-url', fSrc);
          if (!pBox.getAttribute('data-cx-video-embed')) pBox.setAttribute('data-cx-video-embed', parsedF.embedUrl);
          if (!pBox.getAttribute('data-cx-video-type')) pBox.setAttribute('data-cx-video-type', parsedF.provider);
          if (parsedF.defaultRatio && !pBox.getAttribute('data-cx-video-ratio')) pBox.setAttribute('data-cx-video-ratio', parsedF.defaultRatio);
          if (parsedF.thumbUrl && !pBox.getAttribute('data-cx-video-thumb')) pBox.setAttribute('data-cx-video-thumb', parsedF.thumbUrl);
          ensureVideoShield(pBox);
        }
        var hVideos = document.querySelectorAll('video');
        for (var hv = 0; hv < hVideos.length; hv++) {
          var ve = hVideos[hv];
          var aw = parseFloat(ve.getAttribute('width') || '');
          var ah = parseFloat(ve.getAttribute('height') || '');
          if (aw === 0 || ah === 0) continue;
          var firstSrc = ve.querySelector('source');
          var vSrcRaw = ve.getAttribute('src') || ve.getAttribute('data-src') || ve.getAttribute('data-lazy-src') || ve.getAttribute('data-video-src') || ve.getAttribute('data-original') || ve.getAttribute('data-mp4') || ve.getAttribute('data-hls') || (firstSrc ? (firstSrc.getAttribute('src') || firstSrc.getAttribute('data-src') || firstSrc.getAttribute('data-lazy-src') || '') : '') || '';
          var vSrc = (vSrcRaw && !/^blob:/i.test(vSrcRaw.trim())) ? vSrcRaw : '';
          if (vSrc && !ve.getAttribute('src') && firstSrc && !firstSrc.getAttribute('src')) {
            ve.setAttribute('src', vSrc);
          }
          var vBox = ve.closest ? ve.closest('[data-cx-video-box="true"], .elementor-widget-video') : null;
          if (!vBox) {
            vBox = ve;
            var cand = ve.parentElement;
            var depth = 0;
            while (cand && depth < 2) {
              var cTag = cand.tagName ? cand.tagName.toLowerCase() : '';
              if (cTag !== 'div' && cTag !== 'figure' && cTag !== 'article' && cTag !== 'section') break;
              if (cand.querySelectorAll('video, iframe').length !== 1) break;
              if (cand.querySelector('h1, h2, h3, form, table, ul, ol')) break;
              var cTxtLen = (cand.textContent || '').replace(/\\s+/g, ' ').trim().length;
              if (cTxtLen > 140) break;
              if (cand.querySelector('button, [role="button"], svg, img, .play, [class*="play" i], [aria-label*="play" i], [aria-label*="reproduzir" i]') || cTxtLen > 0) {
                vBox = cand;
                if (cTag === 'section') break;
                cand = cand.parentElement;
                depth++;
                continue;
              }
              break;
            }
          }
          if (!vBox.getAttribute('data-cx-id')) vBox.setAttribute('data-cx-id', ve.getAttribute('data-cx-id') || ('cx-vid-auto-' + (autoVidIdx++)));
          vBox.setAttribute('data-cx-video-box', 'true');
          if (vSrc && !vBox.getAttribute('data-cx-video-url')) vBox.setAttribute('data-cx-video-url', vSrc);
          if (vSrc && !vBox.getAttribute('data-cx-video-embed')) vBox.setAttribute('data-cx-video-embed', vSrc);
          if (!vBox.getAttribute('data-cx-video-type')) vBox.setAttribute('data-cx-video-type', 'direct');
          var vPoster = ve.getAttribute('poster') || ve.getAttribute('data-poster') || '';
          if (vPoster && !vBox.getAttribute('data-cx-video-thumb')) vBox.setAttribute('data-cx-video-thumb', vPoster);
          ensureVideoShield(vBox);
        }

        // Detect custom JS video facade cards (vertical or horizontal <img> / bg-image + centered Play icon)
        function isPlayTriggerNode(node) {
          if (!node || !node.getAttribute) return false;
          var lbl = ((node.getAttribute('aria-label') || '') + ' ' + (node.getAttribute('title') || '') + ' ' + (typeof node.className === 'string' ? node.className : '')).toLowerCase();
          if (/(?:^|[\\s_-])(?:play|reproduzir|assistir|play-btn|btn-play|video-play|play-button|play-icon|fa-play|lucide-play)(?:$|[\\s_-])/i.test(lbl)) return true;
          var svgs = (node.tagName && node.tagName.toLowerCase() === 'svg') ? [node] : (node.querySelectorAll ? node.querySelectorAll('svg') : []);
          for (var si2 = 0; si2 < svgs.length; si2++) {
            var sv = svgs[si2];
            var sLbl = ((sv.getAttribute('aria-label') || '') + ' ' + (typeof sv.className === 'string' ? sv.className : (sv.className && sv.className.baseVal ? sv.className.baseVal : ''))).toLowerCase();
            if (/(?:^|[\\s_-])(?:play|lucide-play|fa-play)(?:$|[\\s_-])/i.test(sLbl)) return true;
            var polys = sv.querySelectorAll ? sv.querySelectorAll('polygon') : [];
            if (polys.length === 1 && sv.querySelectorAll('path, circle, rect, line').length <= 1) {
              var pts = (polys[0].getAttribute('points') || '').trim().split(/[\\s,]+/).filter(Boolean);
              if (pts.length === 6) return true;
            }
            var paths = sv.querySelectorAll ? sv.querySelectorAll('path') : [];
            for (var pi = 0; pi < paths.length; pi++) {
              var dAttr = (paths[pi].getAttribute('d') || '').replace(/\\s+/g, ' ').trim();
              if (/^(?:M\\s*5\\s*5\\s*a\\s*2\\s*2|M\\s*6\\s*3\\s*l\\s*14\\s*9|M\\s*5\\s*3\\s*l\\s*14\\s*9|M\\s*8\\s*5\\s*v\\s*14|M\\s*6\\s*4\\s*l\\s*14\\s*8|M\\s*7\\s*4\\s*v\\s*16)/i.test(dAttr)) {
                return true;
              }
            }
          }
          return false;
        }
        // Hydrate any already-tagged facade boxes whose thumbnail reveals a real YouTube/Vimeo/Dailymotion/VTurb URL
        var existingFacades = document.querySelectorAll('[data-cx-video-box="true"]');
        for (var ef = 0; ef < existingFacades.length; ef++) {
          var efEl = existingFacades[ef];
          if (efEl.getAttribute('data-cx-video-url') && efEl.getAttribute('data-cx-video-embed')) continue;
          var efImg = efEl.querySelector ? efEl.querySelector('img') : null;
          var efThumb = efEl.getAttribute('data-cx-video-thumb') || (efImg ? (efImg.getAttribute('src') || efImg.getAttribute('data-src') || '') : '');
          var efParsed = efThumb ? inferVideoFromThumbInBridge(efThumb) : null;
          if (efParsed) {
            efEl.setAttribute('data-cx-video-url', efParsed.originalUrl);
            efEl.setAttribute('data-cx-video-embed', efParsed.embedUrl);
            efEl.setAttribute('data-cx-video-type', efParsed.provider);
            if (efParsed.id) efEl.setAttribute('data-cx-video-id', efParsed.id);
            if (efThumb && !efEl.getAttribute('data-cx-video-thumb')) efEl.setAttribute('data-cx-video-thumb', efThumb);
          }
        }
        var facadeCards = document.querySelectorAll('div, figure');
        for (var fc = 0; fc < facadeCards.length; fc++) {
          var card = facadeCards[fc];
          if (card.getAttribute('data-cx-video-box') === 'true' || (card.closest && card.closest('[data-cx-video-box="true"]'))) continue;
          if (card.closest && card.closest('nav, .offer-topbar, [data-cx-preview-topbar="true"]')) continue;
          if (card.querySelector('iframe, video, [data-cx-video-box="true"], h1, h2, h3, form, table, ul, ol')) continue;
          var cardTxtLen = (card.textContent || '').replace(/\\s+/g, ' ').trim().length;
          if (cardTxtLen > 140) continue;
          var cardImgs = card.querySelectorAll('img');
          var cardStyle = (card.getAttribute('style') || '').toLowerCase();
          var cardHasBg = /background(?:-image)?\\s*:[^;]*url\\(/i.test(cardStyle);
          if (cardImgs.length === 0 && !cardHasBg) continue;
          if (cardImgs.length > 1) continue;
          var imgSrc = cardImgs.length === 1 ? (cardImgs[0].getAttribute('src') || cardImgs[0].getAttribute('data-src') || '') : '';
          var inferredCardVid = imgSrc ? inferVideoFromThumbInBridge(imgSrc) : null;
          var cTrigs = card.querySelectorAll('button, [role="button"], .play, [class*="play" i], [aria-label*="play" i], [aria-label*="reproduzir" i], [aria-label*="assistir" i], svg');
          var foundTrig = null;
          for (var ct = 0; ct < cTrigs.length; ct++) {
            if (isPlayTriggerNode(cTrigs[ct])) { foundTrig = cTrigs[ct]; break; }
          }
          if (!foundTrig && !inferredCardVid) continue;
          var hasTighterChild = false;
          for (var chIdx = 0; chIdx < card.children.length; chIdx++) {
            var ch = card.children[chIdx];
            var chTag = ch.tagName ? ch.tagName.toLowerCase() : '';
            if (chTag !== 'div' && chTag !== 'figure') continue;
            var chBg = /background(?:-image)?\\s*:[^;]*url\\(/i.test((ch.getAttribute('style') || '').toLowerCase());
            if ((ch.querySelectorAll('img').length === 1 || chBg) && ch.querySelector('button, [role="button"], [class*="play" i], svg')) {
              hasTighterChild = true;
              break;
            }
          }
          if (hasTighterChild) continue;
          var cr = card.getBoundingClientRect ? card.getBoundingClientRect() : null;
          if (cr && (cr.width < 60 || cr.height < 60)) continue;
          if (!card.getAttribute('data-cx-id')) card.setAttribute('data-cx-id', 'cx-vid-auto-' + (autoVidIdx++));
          card.setAttribute('data-cx-video-box', 'true');
          if (inferredCardVid) {
            card.setAttribute('data-cx-video-url', inferredCardVid.originalUrl);
            card.setAttribute('data-cx-video-embed', inferredCardVid.embedUrl);
            card.setAttribute('data-cx-video-type', inferredCardVid.provider);
            if (inferredCardVid.id) card.setAttribute('data-cx-video-id', inferredCardVid.id);
          } else if (!card.getAttribute('data-cx-video-type')) {
            card.setAttribute('data-cx-video-type', 'facade');
          }
          if (imgSrc && !card.getAttribute('data-cx-video-thumb')) card.setAttribute('data-cx-video-thumb', imgSrc);
          if (foundTrig) {
            var trigBtn = foundTrig.closest ? (foundTrig.closest('button, [role="button"], .play, [class*="play" i]') || foundTrig) : foundTrig;
            if (card.contains(trigBtn)) trigBtn.setAttribute('data-cx-video-trigger', 'true');
          }
        }

        // Tag custom video wrappers (lite-youtube, vturb-smartplayer, data-youtube-id, data-video-url, etc.)
        var customVids = document.querySelectorAll('[data-youtube-id], [data-yt-id], [data-videoid], [data-vimeo-id], [data-video-url], [data-video-src], [data-embed-url], [data-embed], [data-video], lite-youtube, vturb-smartplayer');
        for (var cv = 0; cv < customVids.length; cv++) {
          var cel = customVids[cv];
          if (cel.hasAttribute('data-cx-video-box') || (cel.closest && cel.closest('[data-cx-video-box="true"]'))) continue;
          var cyt = cel.getAttribute('data-youtube-id') || cel.getAttribute('data-yt-id') || cel.getAttribute('videoid') || cel.getAttribute('data-videoid') || '';
          var cvm = cel.getAttribute('data-vimeo-id') || '';
          var cUrl = cel.getAttribute('data-video-url') || cel.getAttribute('data-video-src') || cel.getAttribute('data-embed-url') || cel.getAttribute('data-embed') || cel.getAttribute('data-video') || (cyt && /^[A-Za-z0-9_-]{11}$/.test(cyt) ? 'https://youtu.be/' + cyt : cvm ? 'https://vimeo.com/' + cvm : '');
          var parsedC = parseVideoUrlInBridge(cUrl);
          if (!parsedC || (parsedC.provider === 'generic' && !knownVideoHostRe.test(cUrl))) continue;
          if (!cel.getAttribute('data-cx-id')) cel.setAttribute('data-cx-id', 'cx-vid-auto-' + (autoVidIdx++));
          cel.setAttribute('data-cx-video-box', 'true');
          cel.setAttribute('data-cx-video-url', cUrl);
          cel.setAttribute('data-cx-video-embed', parsedC.embedUrl);
          cel.setAttribute('data-cx-video-type', parsedC.provider);
          if (parsedC.defaultRatio && !cel.getAttribute('data-cx-video-ratio')) cel.setAttribute('data-cx-video-ratio', parsedC.defaultRatio);
          if (parsedC.thumbUrl && !cel.getAttribute('data-cx-video-thumb')) cel.setAttribute('data-cx-video-thumb', parsedC.thumbUrl);
          ensureVideoShield(cel);
        }

        // Tag existing video boxes that already have inner <video>/<iframe>
        var taggedBoxes = document.querySelectorAll('[data-cx-video-box="true"]');
        for (var tb = 0; tb < taggedBoxes.length; tb++) {
          ensureVideoShield(taggedBoxes[tb]);
        }

        syncVideoShieldPositions();

        // Universal FAQ question title tagging (so already-saved clones also allow editing FAQ questions!)
        var autoFaqIdx = 1;
        var faqTitles = document.querySelectorAll('.e-n-accordion-item-title-text, .elementor-accordion-title, .accordion-button, .faq-question, .faq-title, [data-accordion-trigger], [role="tab"]');
        for (var fq = 0; fq < faqTitles.length; fq++) {
          var fqEl = faqTitles[fq];
          if (fqEl.getAttribute('data-cx-id')) continue;
          if (fqEl.closest && fqEl.closest('[data-cx-video-box="true"]')) continue;
          var fqTxt = (fqEl.textContent || '').replace(/\\s+/g, ' ').trim();
          if (!fqTxt) continue;
          fqEl.setAttribute('data-cx-id', 'cx-txt-faq-' + (autoFaqIdx++));
        }
        var faqSummaries = document.querySelectorAll('summary, .elementor-tab-title, .e-n-accordion-item-title');
        for (var fs = 0; fs < faqSummaries.length; fs++) {
          var smEl = faqSummaries[fs];
          if (smEl.getAttribute('data-cx-id')) continue;
          if (smEl.querySelector('[data-cx-id^="cx-txt-"]')) continue;
          var smTxt = (smEl.textContent || '').replace(/\\s+/g, ' ').trim();
          if (!smTxt) continue;
          smEl.setAttribute('data-cx-id', 'cx-txt-faq-' + (autoFaqIdx++));
        }
      }

      document.addEventListener('DOMContentLoaded', function () {
        mountBridgeUi();
        document.body.setAttribute('data-cx-mode', mode);
        fixElementorLazyloadAndVideos();
        neutralizeLinks(document.body);
        ensureIconAndEmojiIds();
        unclipAllMovedElements();
      });

      var hoveredEl = null;
      var selectedEl = null;

      function isSafeId(id) {
        return typeof id === 'string' && /^cx-[a-z0-9-]+$/i.test(id);
      }

      function rgbToHex(rgb) {
        if (!rgb) return '#FFFFFF';
        if (rgb.indexOf('#') === 0) return rgb.toUpperCase();
        var m = rgb.match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)/i);
        if (!m) return '#FFFFFF';
        function toHex(n) { return ('0' + Number(n).toString(16)).slice(-2); }
        return ('#' + toHex(m[1]) + toHex(m[2]) + toHex(m[3])).toUpperCase();
      }

      function collectTextNodes(root) {
        var nodes = [];
        var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        var cur = walker.nextNode();
        while (cur) {
          if (cur.nodeType === 3) {
            var pTag = cur.parentElement ? cur.parentElement.tagName.toLowerCase() : '';
            if (pTag !== 'style' && pTag !== 'script' && pTag !== 'svg' && (cur.nodeValue || '').trim().length > 0) {
              nodes.push(cur);
            }
          }
          cur = walker.nextNode();
        }
        return nodes;
      }

      function replaceTextPreservingDom(el, newText) {
        var textNodes = collectTextNodes(el);
        if (textNodes.length === 0) {
          el.appendChild(document.createTextNode(newText));
          return;
        }
        // Always update textNode.nodeValue so nested <span>, gradients, glows, and CSS animations NEVER get wiped!
        if (textNodes.length === 1) {
          textNodes[0].nodeValue = newText;
          return;
        }
        var joined = textNodes.map(function (n) { return (n.nodeValue || '').replace(/\\s+/g, ' ').trim(); }).join(' ');
        var prefix = 0;
        var maxPrefix = Math.min(joined.length, newText.length);
        while (prefix < maxPrefix && joined[prefix] === newText[prefix]) {
          prefix++;
        }
        var oldEnd = joined.length;
        var newEnd = newText.length;
        while (oldEnd > prefix && newEnd > prefix && joined[oldEnd - 1] === newText[newEnd - 1]) {
          oldEnd--;
          newEnd--;
        }
        var cursor = 0;
        var ranges = [];
        for (var i = 0; i < textNodes.length; i++) {
          var clean = (textNodes[i].nodeValue || '').replace(/\\s+/g, ' ').trim();
          var start = cursor;
          var end = start + clean.length;
          cursor = end + (i < textNodes.length - 1 ? 1 : 0);
          ranges.push({ node: textNodes[i], start: start, end: end, clean: clean });
        }
        var inserted = newText.slice(prefix, newEnd);
        var targetIdx = -1;
        for (var j = 0; j < ranges.length; j++) {
          if (prefix >= ranges[j].start && prefix <= ranges[j].end) {
            targetIdx = j;
            break;
          }
        }
        if (targetIdx === -1) targetIdx = ranges.length - 1;

        for (var k = 0; k < ranges.length; k++) {
          var r = ranges[k];
          if (r.end <= prefix || r.start >= oldEnd) {
            if (k === targetIdx && oldEnd === prefix && inserted.length > 0) {
              var localPos = Math.max(0, Math.min(r.clean.length, prefix - r.start));
              r.node.nodeValue = r.clean.slice(0, localPos) + inserted + r.clean.slice(localPos);
            }
            continue;
          }
          var ls = Math.max(0, prefix - r.start);
          var le = Math.min(r.clean.length, oldEnd - r.start);
          var before = r.clean.slice(0, ls);
          var after = r.clean.slice(le);
          r.node.nodeValue = k === targetIdx ? before + inserted + after : before + after;
        }
      }

      function backupStyle(node) {
        if (!node.hasAttribute('data-cx-orig-style')) {
          node.setAttribute('data-cx-orig-style', node.getAttribute('style') || '');
        }
      }

      function restoreStyleTree(el) {
        function restoreOne(node) {
          if (node.hasAttribute('data-cx-orig-style')) {
            var orig = node.getAttribute('data-cx-orig-style') || '';
            if (orig) node.setAttribute('style', orig);
            else node.removeAttribute('style');
            node.removeAttribute('data-cx-orig-style');
          }
        }
        restoreOne(el);
        var kids = el.querySelectorAll('span, strong, b, em, i, mark, font, small, a');
        for (var i = 0; i < kids.length; i++) restoreOne(kids[i]);
      }

      function applyTextColorToNode(el, color) {
        function forceNode(node) {
          backupStyle(node);
          node.style.setProperty('color', color, 'important');
          node.style.setProperty('-webkit-text-fill-color', color, 'important');
          var cs = window.getComputedStyle(node);
          var bgClip = (cs.webkitBackgroundClip || cs.backgroundClip || '').toLowerCase();
          var rawStyle = (node.getAttribute('style') || '').toLowerCase();
          var cls = (typeof node.className === 'string' ? node.className : '').toLowerCase();
          if (
            bgClip === 'text' ||
            rawStyle.indexOf('background-clip: text') !== -1 ||
            rawStyle.indexOf('background-clip:text') !== -1 ||
            rawStyle.indexOf('-webkit-text-fill-color') !== -1 ||
            cls.indexOf('bg-clip-text') !== -1 ||
            cls.indexOf('text-transparent') !== -1
          ) {
            node.style.setProperty('background-image', 'none', 'important');
            node.style.setProperty('-webkit-background-clip', 'border-box', 'important');
            node.style.setProperty('background-clip', 'border-box', 'important');
          }
        }
        forceNode(el);
        var children = el.querySelectorAll('span, strong, b, em, i, mark, font, small, a');
        for (var i = 0; i < children.length; i++) {
          forceNode(children[i]);
        }
      }

      function detectVisibleColor(el) {
        var textNodes = collectTextNodes(el);
        var sampleEl = (textNodes.length > 0 && textNodes[0].parentElement) ? textNodes[0].parentElement : el;
        var cs = window.getComputedStyle(sampleEl);
        var fill = cs.getPropertyValue('-webkit-text-fill-color') || '';
        var rawColor = fill && fill !== 'rgba(0, 0, 0, 0)' && fill !== 'transparent' ? fill : cs.color;
        if (!rawColor || rawColor === 'rgba(0, 0, 0, 0)' || rawColor === 'transparent') {
          return '#FFFFFF';
        }
        return rgbToHex(rawColor);
      }

      function extractSegments(el) {
        var textNodes = collectTextNodes(el);
        if (textNodes.length <= 1) return [];
        var segments = [];
        for (var i = 0; i < textNodes.length; i++) {
          var node = textNodes[i];
          var parent = node.parentElement || el;
          var cs = window.getComputedStyle(parent);
          var hasAnim = (cs.animationName && cs.animationName !== 'none') || false;
          segments.push({
            index: i,
            text: (node.nodeValue || '').replace(/\\s+/g, ' ').trim(),
            tag: parent.tagName.toLowerCase(),
            color: detectVisibleColor(parent),
            animated: hasAnim
          });
        }
        return segments;
      }

      function findAccordionPanel(trigger) {
        if (!trigger || !trigger.getAttribute) return null;
        var controlsId =
          trigger.getAttribute('aria-controls') ||
          trigger.getAttribute('data-bs-target') ||
          trigger.getAttribute('data-target') ||
          trigger.getAttribute('data-accordion-target');
        if (controlsId) {
          var cleanId = controlsId.charAt(0) === '#' ? controlsId.slice(1) : controlsId;
          var byId = document.getElementById(cleanId);
          if (byId) return byId;
        }
        var tag = trigger.tagName.toLowerCase();
        var isTriggerLike =
          tag === 'button' ||
          trigger.getAttribute('role') === 'button' ||
          trigger.hasAttribute('aria-expanded') ||
          trigger.hasAttribute('data-radix-collection-item');
        if (!isTriggerLike) return null;

        // Radix / heading wrapper pattern: <h3><button/></h3><div role="region"/>
        var parentSib = trigger.parentElement ? trigger.parentElement.nextElementSibling : null;
        var nextSib = trigger.nextElementSibling;
        var candidates = [parentSib, nextSib];
        for (var i = 0; i < candidates.length; i++) {
          var cand = candidates[i];
          if (!cand || cand.nodeType !== 1) continue;
          var role = cand.getAttribute('role') || '';
          var cls = (typeof cand.className === 'string' ? cand.className : '').toLowerCase();
          var cs = window.getComputedStyle(cand);
          if (
            role === 'region' ||
            cand.hasAttribute('hidden') ||
            cand.hasAttribute('data-state') ||
            cand.getAttribute('data-cx-acc-open') === 'true' ||
            cls.indexOf('accordion') !== -1 ||
            cls.indexOf('collapse') !== -1 ||
            cls.indexOf('faq-answer') !== -1 ||
            cls.indexOf('faq-content') !== -1 ||
            cls.indexOf('grid-rows-[0fr]') !== -1 ||
            cand.hasAttribute('data-cx-acc-grid-open') ||
            cs.display === 'none' ||
            cs.maxHeight === '0px' ||
            cs.height === '0px'
          ) {
            return cand;
          }
        }
        return null;
      }

      function findAccordionTrigger(node) {
        var cur = node;
        while (cur && cur !== document.body && cur !== document.documentElement) {
          if (cur.nodeType === 1 && cur.getAttribute) {
            var tag = cur.tagName.toLowerCase();
            if (tag === 'summary') return cur;
            if (
              tag === 'button' ||
              cur.getAttribute('role') === 'button' ||
              cur.hasAttribute('aria-expanded') ||
              cur.hasAttribute('data-radix-collection-item')
            ) {
              if (!cur.closest('header, nav') && !cur.hasAttribute('aria-haspopup')) {
                var panel = findAccordionPanel(cur);
                if (panel) return cur;
              }
            }
          }
          cur = cur.parentElement;
        }
        return null;
      }

      function isAccordionOpen(trigger, panel) {
        if (!trigger) return false;
        if (trigger.tagName && trigger.tagName.toLowerCase() === 'summary' && trigger.parentElement && trigger.parentElement.tagName.toLowerCase() === 'details') {
          return trigger.parentElement.hasAttribute('open');
        }
        if (!panel) return false;
        if (trigger.getAttribute('aria-expanded') === 'true') return true;
        if (trigger.getAttribute('data-state') === 'open') return true;
        if (panel.getAttribute('data-cx-acc-open') === 'true') return true;
        if (panel.getAttribute('data-cx-acc-grid-open') === 'true') return true;
        if (panel.hasAttribute('hidden') || panel.getAttribute('data-state') === 'closed') return false;
        var cs = window.getComputedStyle(panel);
        if (cs.display === 'none' || cs.maxHeight === '0px' || cs.height === '0px') return false;
        return true;
      }

      function toggleAccordion(trigger) {
        if (trigger && trigger.tagName && trigger.tagName.toLowerCase() === 'summary' && trigger.parentElement && trigger.parentElement.tagName.toLowerCase() === 'details') {
          var det = trigger.parentElement;
          var nextDetOpen = !det.hasAttribute('open');
          if (nextDetOpen) det.setAttribute('open', '');
          else det.removeAttribute('open');
          return nextDetOpen;
        }
        var panel = findAccordionPanel(trigger);
        if (!panel) return null;
        var nextOpen = !isAccordionOpen(trigger, panel);

        trigger.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
        if (trigger.hasAttribute('data-state')) {
          trigger.setAttribute('data-state', nextOpen ? 'open' : 'closed');
        }
        if (nextOpen) {
          trigger.setAttribute('data-cx-acc-trigger-open', 'true');
        } else {
          trigger.removeAttribute('data-cx-acc-trigger-open');
        }

        if (trigger.parentElement && trigger.parentElement.hasAttribute('data-state')) {
          trigger.parentElement.setAttribute('data-state', nextOpen ? 'open' : 'closed');
        }
        var wrapper = trigger.parentElement && trigger.parentElement.parentElement;
        if (wrapper && wrapper.hasAttribute('data-state')) {
          wrapper.setAttribute('data-state', nextOpen ? 'open' : 'closed');
        }

        var panelCls = (typeof panel.className === 'string' ? panel.className : '').toLowerCase();
        var isGridCollapse =
          panelCls.indexOf('grid-rows-[0fr]') !== -1 ||
          panel.hasAttribute('data-cx-acc-grid-open');

        if (nextOpen) {
          panel.removeAttribute('hidden');
          if (panel.hasAttribute('data-state')) panel.setAttribute('data-state', 'open');
          if (panelCls.indexOf('collapse') !== -1) panel.classList.add('show');
          if (isGridCollapse) {
            panel.setAttribute('data-cx-acc-grid-open', 'true');
          } else {
            panel.setAttribute('data-cx-acc-open', 'true');
          }
        } else {
          if (panel.hasAttribute('data-state')) panel.setAttribute('data-state', 'closed');
          if (panelCls.indexOf('collapse') !== -1) panel.classList.remove('show');
          panel.removeAttribute('data-cx-acc-open');
          panel.removeAttribute('data-cx-acc-grid-open');
          panel.setAttribute('hidden', '');
        }

        if (nextOpen && (!panel.textContent || panel.textContent.trim().length === 0)) {
          window.parent.postMessage({
            type: 'cx:emptyAccordion',
            payload: {
              triggerId: trigger.getAttribute('data-cx-id') || '',
              controlsId: panel.id || '',
              question: (trigger.textContent || '').replace(/\\s+/g, ' ').trim()
            }
          }, '*');
        }

        return nextOpen;
      }

      function readOffset(el) {
        var ox = parseFloat(el.getAttribute('data-cx-offset-x') || '0');
        var oy = parseFloat(el.getAttribute('data-cx-offset-y') || '0');
        if (isNaN(ox)) ox = 0;
        if (isNaN(oy)) oy = 0;
        if (ox === 0 && oy === 0 && el.style && el.style.translate) {
          var parts = el.style.translate.trim().split(/\\s+/);
          if (parts[0]) ox = parseFloat(parts[0]) || 0;
          if (parts[1]) oy = parseFloat(parts[1]) || 0;
        }
        return { x: Math.round(ox), y: Math.round(oy) };
      }

      function readIconSize(el) {
        var attr = parseFloat(el.getAttribute('data-cx-icon-size') || '');
        if (!isNaN(attr) && attr >= 10 && attr <= 160) return Math.round(attr);
        var rect = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
        if (rect && rect.height >= 10 && rect.height <= 160) return Math.round(rect.height);
        var cs = window.getComputedStyle(el);
        return Math.round(parseFloat(cs.fontSize) || 20);
      }

      function readFontSize(el) {
        var attr = parseFloat(el.getAttribute('data-cx-font-size') || '');
        if (!isNaN(attr) && attr >= 8 && attr <= 140) return Math.round(attr);
        var cs = window.getComputedStyle(el);
        return Math.round(parseFloat(cs.fontSize) || 16);
      }

      function positionHandlesFromRect(rect) {
        if (!rect || (rect.width === 0 && rect.height === 0)) {
          moveHandle.style.display = 'none';
          resizeHandle.style.display = 'none';
          return;
        }
        var topBarBottom = getStickyTopBarBottom();
        if (topBarBottom > 0 && rect.bottom <= topBarBottom + 4) {
          moveHandle.style.display = 'none';
          resizeHandle.style.display = 'none';
          return;
        }
        var placeInsideTop = rect.top < Math.max(48, topBarBottom + 32);
        var mTop = placeInsideTop ? Math.max(topBarBottom + 6, rect.top + 8) : rect.top - 26;
        var mLeft = Math.max(6, Math.min(window.innerWidth - 78, rect.left + (placeInsideTop ? 8 : -3)));
        moveHandle.style.display = 'inline-flex';
        moveHandle.style.top = mTop + 'px';
        moveHandle.style.left = mLeft + 'px';

        var rTop = Math.max(topBarBottom + 4, Math.min(window.innerHeight - 18, rect.bottom - 5));
        var rLeft = Math.max(4, Math.min(window.innerWidth - 18, rect.right - 5));
        resizeHandle.style.display = 'block';
        resizeHandle.style.top = rTop + 'px';
        resizeHandle.style.left = rLeft + 'px';
      }

      function positionHandles(el) {
        if (mode !== 'visual' || !el || !document.body.contains(el) || (activeInlineVideoId && el.getAttribute('data-cx-id') === activeInlineVideoId)) {
          moveHandle.style.display = 'none';
          resizeHandle.style.display = 'none';
          return;
        }
        mountBridgeUi();
        if (isVideoElement(el)) syncVideoShieldPositions();
        positionHandlesFromRect(el.getBoundingClientRect());
      }

      function hideGuides() {
        guideV.style.display = 'none';
        guideH.style.display = 'none';
        dragBadge.style.display = 'none';
        matchOutline.style.display = 'none';
      }

      function hideHandles() {
        moveHandle.style.display = 'none';
        resizeHandle.style.display = 'none';
        hideGuides();
      }

      function readBoxMetrics(el) {
        var cs = window.getComputedStyle(el);
        var rect = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
        var wAttr = parseFloat(el.getAttribute('data-cx-box-width') || '');
        var boxWidth = (!isNaN(wAttr) && wAttr >= 24)
          ? Math.round(wAttr)
          : (rect && rect.width >= 24 ? Math.round(rect.width) : undefined);
        var padAttr = el.getAttribute('data-cx-box-pad');
        var boxPadding;
        if (padAttr && padAttr.trim()) {
          boxPadding = padAttr.trim();
        } else {
          var pt = Math.round(parseFloat(cs.paddingTop) || 0);
          var pr = Math.round(parseFloat(cs.paddingRight) || 0);
          var pb = Math.round(parseFloat(cs.paddingBottom) || 0);
          var pl = Math.round(parseFloat(cs.paddingLeft) || 0);
          if (pt > 0 || pr > 0 || pb > 0 || pl > 0) {
            boxPadding = pt + 'px ' + pr + 'px ' + pb + 'px ' + pl + 'px';
          }
        }
        return { boxWidth: boxWidth, boxPadding: boxPadding };
      }

      function buildSelectPayload(target) {
        var cs = window.getComputedStyle(target);
        var tag = target.tagName.toLowerCase();
        var accTrigger = findAccordionTrigger(target);
        var isDetailsSummary = Boolean(accTrigger && accTrigger.tagName.toLowerCase() === 'summary' && accTrigger.parentElement && accTrigger.parentElement.tagName.toLowerCase() === 'details');
        var accPanel = accTrigger && !isDetailsSummary ? findAccordionPanel(accTrigger) : null;
        var isVid = isVideoElement(target);
        var isIcon = !isVid && isIconElement(target);
        var rawText = (target.textContent || '').replace(/\\s+/g, ' ').trim();
        var iconColor = isIcon ? detectIconColor(target) : undefined;
        var off = readOffset(target);
        var box = !isIcon ? readBoxMetrics(target) : {};
        var elRect = target.getBoundingClientRect ? target.getBoundingClientRect() : null;
        var vidData = isVid ? readVideoPayload(target) : null;
        var isSingleLine = !isIcon && !isVid && tag !== 'img' && (
          target.getAttribute('data-cx-nowrap') === 'true' ||
          cs.whiteSpace === 'nowrap'
        );
        return {
          id: target.getAttribute('data-cx-id'),
          tag: tag,
          text: (isIcon && tag === 'svg') || isVid ? '' : rawText,
          href: readPreviewHref(target),
          src: tag === 'img' ? (target.getAttribute('src') || '') : undefined,
          alt: tag === 'img' ? (target.getAttribute('alt') || '') : undefined,
          imgWidth: tag === 'img' && elRect && elRect.width > 0 ? Math.round(elRect.width) : undefined,
          imgHeight: tag === 'img' && elRect && elRect.height > 0 ? Math.round(elRect.height) : undefined,
          imgNaturalWidth: tag === 'img' && target.naturalWidth > 0 ? target.naturalWidth : undefined,
          imgNaturalHeight: tag === 'img' && target.naturalHeight > 0 ? target.naturalHeight : undefined,
          isVideo: isVid || undefined,
          videoUrl: vidData ? vidData.url : undefined,
          videoEmbedUrl: vidData ? vidData.embedUrl : undefined,
          videoProvider: vidData ? vidData.provider : undefined,
          videoThumb: vidData ? vidData.thumb : undefined,
          videoWidth: isVid && elRect && elRect.width > 0 ? Math.round(elRect.width) : undefined,
          videoHeight: isVid && elRect && elRect.height > 0 ? Math.round(elRect.height) : undefined,
          videoRatio: vidData ? vidData.ratio : undefined,
          color: isIcon ? iconColor : detectVisibleColor(target),
          bgColor: cs.backgroundColor === 'rgba(0, 0, 0, 0)' ? '' : rgbToHex(cs.backgroundColor),
          hidden: target.getAttribute('data-cx-hidden') === 'true',
          isImage: tag === 'img',
          isLinkOrButton: !isVid && (tag === 'a' || tag === 'button' || target.getAttribute('role') === 'button'),
          isIcon: isIcon,
          iconTag: isIcon ? tag : undefined,
          emojis: (isIcon && tag === 'svg') || isVid ? [] : extractEmojis(rawText),
          fontSize: !isIcon && !isVid && tag !== 'img' ? readFontSize(target) : undefined,
          boxWidth: box.boxWidth,
          boxPadding: tag !== 'img' && !isVid ? box.boxPadding : undefined,
          singleLine: !isIcon && !isVid && tag !== 'img' ? isSingleLine : undefined,
          iconSize: isIcon ? readIconSize(target) : undefined,
          offsetX: off.x,
          offsetY: off.y,
          isAccordion: Boolean(accTrigger && (isDetailsSummary || accPanel)),
          accordionOpen: accTrigger && (isDetailsSummary || accPanel) ? isAccordionOpen(accTrigger, accPanel) : undefined,
          segments: isIcon || isVid ? [] : extractSegments(target)
        };
      }

      function detectIconColor(el) {
        var cs = window.getComputedStyle(el);
        if (el.tagName && el.tagName.toLowerCase() === 'svg') {
          var firstShape = el.querySelector('path, circle, rect, line, polyline, polygon, ellipse');
          if (firstShape) {
            var scs = window.getComputedStyle(firstShape);
            if (scs.stroke && scs.stroke !== 'none' && scs.stroke !== 'rgba(0, 0, 0, 0)') {
              return rgbToHex(scs.stroke);
            }
            if (scs.fill && scs.fill !== 'none' && scs.fill !== 'rgba(0, 0, 0, 0)') {
              return rgbToHex(scs.fill);
            }
          }
          if (cs.stroke && cs.stroke !== 'none' && cs.stroke !== 'rgba(0, 0, 0, 0)') {
            return rgbToHex(cs.stroke);
          }
          if (cs.fill && cs.fill !== 'none' && cs.fill !== 'rgba(0, 0, 0, 0)') {
            return rgbToHex(cs.fill);
          }
        }
        return cs.color && cs.color !== 'rgba(0, 0, 0, 0)' ? rgbToHex(cs.color) : '#FFFFFF';
      }

      function findEditableTarget(node) {
        if (mode !== 'visual') return null;
        var cur = node;
        while (cur && cur !== document.body && cur !== document.documentElement) {
          if (cur.getAttribute) {
            var shieldFor = cur.getAttribute('data-cx-shield-for');
            if (shieldFor && isSafeId(shieldFor)) {
              var shieldedTarget = document.querySelector('[data-cx-id="' + shieldFor + '"]');
              if (shieldedTarget) return shieldedTarget;
            }
            if (cur.getAttribute('data-cx-id')) {
              var insideHeaderBar = cur.closest && cur.closest('nav, .offer-topbar, [data-cx-preview-topbar="true"]');
              if (!insideHeaderBar) {
                var enclosingVideo = cur.closest ? cur.closest('[data-cx-video-box="true"]') : null;
                if (enclosingVideo && enclosingVideo !== cur && enclosingVideo.getAttribute('data-cx-id')) {
                  return enclosingVideo;
                }
              }
              return cur;
            }
          }
          cur = cur.parentElement;
        }
        return null;
      }

      function positionTooltip(el, label) {
        var rect = el.getBoundingClientRect();
        tooltip.textContent = label;
        tooltip.style.display = 'block';
        var top = Math.max(6, rect.top - 28);
        var left = Math.max(6, Math.min(window.innerWidth - 180, rect.left));
        tooltip.style.top = top + 'px';
        tooltip.style.left = left + 'px';
      }

      function clearHover() {
        if (hoveredEl) {
          hoveredEl.removeAttribute('data-cx-hover');
          hoveredEl = null;
        }
        tooltip.style.display = 'none';
      }

      function clearSelection() {
        if (selectedEl) {
          selectedEl.removeAttribute('data-cx-selected');
          selectedEl.classList.remove('__cx_dragging');
          selectedEl = null;
        }
        hideHandles();
      }

      function saveUnclipProp(node, prop) {
        if (!node || !node.style) return;
        var saved = {};
        try {
          var raw = node.getAttribute('data-cx-orig-unclip');
          if (raw) saved = JSON.parse(raw);
        } catch (err) {
          saved = {};
        }
        if (!Object.prototype.hasOwnProperty.call(saved, prop)) {
          saved[prop] = [node.style.getPropertyValue(prop), node.style.getPropertyPriority(prop)];
          node.setAttribute('data-cx-orig-unclip', JSON.stringify(saved));
        }
      }

      function restoreUnclipProps(node) {
        if (!node || !node.style) return;
        var raw = node.getAttribute('data-cx-orig-unclip');
        if (!raw) return;
        try {
          var saved = JSON.parse(raw);
          var keys = Object.keys(saved);
          for (var i = 0; i < keys.length; i++) {
            var prop = keys[i];
            var entry = saved[prop];
            var val = entry && entry[0] ? entry[0] : '';
            var prio = entry && entry[1] ? entry[1] : '';
            if (val) {
              node.style.setProperty(prop, val, prio);
            } else {
              node.style.removeProperty(prop);
            }
          }
        } catch (err) {}
        node.removeAttribute('data-cx-orig-unclip');
      }

      function maybeRestoreUnclippedAncestors(node) {
        var anc = node ? node.parentElement : null;
        while (anc && anc !== document.body && anc !== document.documentElement) {
          if (anc.hasAttribute('data-cx-unclip') || anc.hasAttribute('data-cx-unclip-layer')) {
            if (!anc.querySelector('[data-cx-lifted="true"]')) {
              restoreUnclipProps(anc);
              anc.removeAttribute('data-cx-unclip');
              anc.removeAttribute('data-cx-unclip-layer');
            }
          }
          anc = anc.parentElement;
        }
      }

      function unliftElement(node) {
        if (!node || !node.style) return;
        if (node.hasAttribute('data-cx-lifted') || node.hasAttribute('data-cx-orig-unclip')) {
          restoreUnclipProps(node);
          node.removeAttribute('data-cx-lifted');
          node.removeAttribute('data-cx-lifted-pos');
          maybeRestoreUnclippedAncestors(node);
        }
      }

      function unclipAncestorsForElement(el, shouldLift) {
        if (!el || !el.style || el === document.body || el === document.documentElement) return;
        if (shouldLift) {
          if (!el.hasAttribute('data-cx-lifted')) {
            saveUnclipProp(el, 'z-index');
            el.setAttribute('data-cx-lifted', 'true');
            var elCs = window.getComputedStyle(el);
            if (elCs.position === 'static') {
              saveUnclipProp(el, 'position');
              el.setAttribute('data-cx-lifted-pos', 'true');
              el.style.setProperty('position', 'relative', 'important');
            }
          }
          el.style.setProperty('z-index', '20', 'important');
        }
        var anc = el.parentElement;
        while (anc && anc !== document.body && anc !== document.documentElement) {
          var tag = anc.tagName ? anc.tagName.toLowerCase() : '';
          if (tag === 'body' || tag === 'html') break;
          var acs = window.getComputedStyle(anc);
          var ov = acs.overflow || '';
          var ovX = acs.overflowX || '';
          var ovY = acs.overflowY || '';
          var clipP = acs.clipPath || 'none';
          var containP = acs.contain || 'none';
          var isClipped =
            ov === 'hidden' || ov === 'clip' ||
            ovX === 'hidden' || ovX === 'clip' ||
            ovY === 'hidden' || ovY === 'clip' ||
            (clipP !== '' && clipP !== 'none') ||
            /paint|strict|content/.test(containP);
          if (isClipped) {
            saveUnclipProp(anc, 'overflow');
            saveUnclipProp(anc, 'overflow-x');
            saveUnclipProp(anc, 'overflow-y');
            saveUnclipProp(anc, 'clip-path');
            saveUnclipProp(anc, 'contain');
            anc.setAttribute('data-cx-unclip', 'true');
            anc.style.setProperty('overflow', 'visible', 'important');
            anc.style.setProperty('overflow-x', 'visible', 'important');
            anc.style.setProperty('overflow-y', 'visible', 'important');
            anc.style.setProperty('clip-path', 'none', 'important');
            anc.style.setProperty('contain', 'none', 'important');
          }
          var skipStack = tag === 'header' || tag === 'nav' || acs.position === 'fixed' || acs.position === 'sticky' || anc.hasAttribute('data-cx-preview-topbar');
          if (!skipStack) {
            var zNum = (acs.zIndex && acs.zIndex !== 'auto') ? parseInt(acs.zIndex, 10) : NaN;
            var isIsolated = acs.isolation === 'isolate';
            var hasLowZ = acs.position !== 'static' && !isNaN(zNum) && zNum < 10;
            var hasTransformOrFilter =
              (acs.transform && acs.transform !== 'none') ||
              (acs.translate && acs.translate !== 'none') ||
              (acs.filter && acs.filter !== 'none') ||
              parseFloat(acs.opacity || '1') < 1;
            if (isIsolated || hasLowZ || hasTransformOrFilter) {
              saveUnclipProp(anc, 'isolation');
              saveUnclipProp(anc, 'z-index');
              if (acs.position === 'static') {
                saveUnclipProp(anc, 'position');
                anc.style.setProperty('position', 'relative', 'important');
              }
              anc.setAttribute('data-cx-unclip-layer', 'true');
              anc.style.setProperty('isolation', 'auto', 'important');
              anc.style.setProperty('z-index', '10', 'important');
            }
          }
          anc = anc.parentElement;
        }
      }

      function unclipAllMovedElements() {
        getStickyTopBarBottom();
        // Normalize any previously saved high z-index lifted elements so sticky promotion bars always stay on top
        var oldLifted = document.querySelectorAll('[data-cx-lifted="true"]');
        for (var oi = 0; oi < oldLifted.length; oi++) {
          var ol = oldLifted[oi];
          if (ol.style && parseInt(ol.style.getPropertyValue('z-index') || '0', 10) > 20) {
            ol.style.setProperty('z-index', '20', 'important');
          }
        }
        var oldLayers = document.querySelectorAll('[data-cx-unclip-layer="true"]');
        for (var ly = 0; ly < oldLayers.length; ly++) {
          var la = oldLayers[ly];
          if (la.style && parseInt(la.style.getPropertyValue('z-index') || '0', 10) > 10) {
            la.style.setProperty('z-index', '10', 'important');
          }
        }
        var moved = document.querySelectorAll('[data-cx-offset-x], [data-cx-offset-y], img[data-cx-box-width]');
        for (var i = 0; i < moved.length; i++) {
          var node = moved[i];
          var off = readOffset(node);
          var isResizedImg = node.tagName && node.tagName.toLowerCase() === 'img' && node.hasAttribute('data-cx-box-width');
          if (off.x !== 0 || off.y !== 0 || isResizedImg) {
            unclipAncestorsForElement(node, true);
          }
        }
      }

      function applyDragVisual(el, ox, oy) {
        var rx = Math.round(ox);
        var ry = Math.round(oy);
        el.setAttribute('data-cx-offset-x', String(rx));
        el.setAttribute('data-cx-offset-y', String(ry));
        if (rx === 0 && ry === 0) {
          el.style.removeProperty('translate');
          var keepLift = el.tagName && el.tagName.toLowerCase() === 'img' && el.hasAttribute('data-cx-box-width');
          if (!keepLift) unliftElement(el);
        } else {
          el.style.setProperty('translate', rx + 'px ' + ry + 'px', 'important');
          if (!el.hasAttribute('data-cx-lifted')) {
            unclipAncestorsForElement(el, true);
          }
        }
        positionHandles(el);
      }

      function collectSnapTargets(targetEl, baseLeft, baseCenterX, baseTop, baseCenterY) {
        var targetsX = [
          { pos: Math.round(window.innerWidth / 2), label: 'Centro' },
          { pos: Math.round(baseCenterX), label: 'Original' }
        ];
        var targetsY = [
          { pos: Math.round(baseCenterY), label: 'Original' }
        ];
        var nodes = document.querySelectorAll('[data-cx-id]');
        var added = 0;
        for (var i = 0; i < nodes.length && added < 80; i++) {
          var node = nodes[i];
          if (node === targetEl || targetEl.contains(node) || node.contains(targetEl)) continue;
          if (node.getAttribute('data-cx-hidden') === 'true') continue;
          var r = node.getBoundingClientRect();
          if (r.width < 8 || r.height < 8) continue;
          if (r.bottom < -120 || r.top > window.innerHeight + 120) continue;
          targetsX.push({ pos: Math.round(r.left), label: 'Alinhado à esquerda' });
          targetsX.push({ pos: Math.round(r.left + r.width / 2), label: 'Alinhado ao centro' });
          targetsX.push({ pos: Math.round(r.right), label: 'Alinhado à direita' });
          targetsY.push({ pos: Math.round(r.top), label: 'Alinhado no topo' });
          targetsY.push({ pos: Math.round(r.top + r.height / 2), label: 'Alinhado no meio' });
          targetsY.push({ pos: Math.round(r.bottom), label: 'Alinhado na base' });
          added++;
        }
        return { x: targetsX, y: targetsY, baseLeft: baseLeft, baseTop: baseTop };
      }

      function collectImageSizeTargets(targetEl) {
        var list = [];
        var media = document.querySelectorAll('img[data-cx-id], [data-cx-video-box="true"][data-cx-id]');
        for (var i = 0; i < media.length && list.length < 60; i++) {
          var node = media[i];
          if (node === targetEl) continue;
          if (node.getAttribute('data-cx-hidden') === 'true') continue;
          var r = node.getBoundingClientRect();
          if (r.width < 16 || r.height < 16) continue;
          if (r.bottom < -300 || r.top > window.innerHeight + 300) continue;
          list.push({
            width: Math.round(r.width),
            height: Math.round(r.height),
            left: r.left,
            top: r.top
          });
        }
        return list;
      }

      function collectTextSizeTargets(targetEl) {
        var list = [];
        var nodes = document.querySelectorAll('[data-cx-id]');
        for (var i = 0; i < nodes.length && list.length < 80; i++) {
          var node = nodes[i];
          if (node === targetEl || targetEl.contains(node) || node.contains(targetEl)) continue;
          if (node.getAttribute('data-cx-hidden') === 'true') continue;
          var tag = node.tagName ? node.tagName.toLowerCase() : '';
          if (tag === 'img' || tag === 'svg' || tag === 'i' || tag === 'em' || tag === 'iframe' || tag === 'video') continue;
          if (isIconElement(node)) continue;
          var text = (node.textContent || '').replace(/\\s+/g, ' ').trim();
          if (!text) continue;
          var r = node.getBoundingClientRect();
          if (r.width < 8 || r.height < 8) continue;
          if (r.bottom < -400 || r.top > window.innerHeight + 400) continue;
          var fs = Math.round(readFontSize(node));
          if (fs < 8 || fs > 140) continue;
          list.push({
            fontSize: fs,
            width: Math.round(r.width),
            height: Math.round(r.height),
            left: r.left,
            top: r.top
          });
        }
        return list;
      }

      function showMatchOutline(target) {
        if (!target) {
          matchOutline.style.display = 'none';
          return;
        }
        matchOutline.style.display = 'block';
        matchOutline.style.left = Math.round(target.left) + 'px';
        matchOutline.style.top = Math.round(target.top) + 'px';
        matchOutline.style.width = Math.round(target.width) + 'px';
        matchOutline.style.height = Math.round(target.height) + 'px';
      }

      function positionDragBadgeFromRect(rect, text) {
        dragBadge.textContent = text;
        dragBadge.style.display = 'block';
        var bTop = Math.min(window.innerHeight - 28, rect.bottom + 8);
        if (bTop < 6) bTop = 6;
        var bLeft = Math.max(6, Math.min(window.innerWidth - 190, rect.left));
        dragBadge.style.top = bTop + 'px';
        dragBadge.style.left = bLeft + 'px';
      }

      function captureDragPointer(target, pointerId) {
        if (target && typeof target.setPointerCapture === 'function' && typeof pointerId === 'number') {
          try { target.setPointerCapture(pointerId); } catch (err) {}
        }
      }

      function releaseDragPointer(drag) {
        if (drag && drag.captureTarget && typeof drag.captureTarget.releasePointerCapture === 'function' && typeof drag.pointerId === 'number') {
          try { drag.captureTarget.releasePointerCapture(drag.pointerId); } catch (err) {}
        }
      }

      function startMoveDrag(e, targetEl, captureTarget) {
        if (mode !== 'visual' || !targetEl || !targetEl.getAttribute('data-cx-id')) return;
        mountBridgeUi();
        var off = readOffset(targetEl);
        var rect = targetEl.getBoundingClientRect();
        var baseLeft = rect.left - off.x;
        var baseTop = rect.top - off.y;
        var baseWidth = rect.width;
        var baseHeight = rect.height;
        var snapTargets = collectSnapTargets(
          targetEl,
          baseLeft,
          baseLeft + baseWidth / 2,
          baseTop,
          baseTop + baseHeight / 2
        );
        activeDrag = {
          kind: 'move',
          el: targetEl,
          pointerId: e.pointerId,
          captureTarget: captureTarget || null,
          startX: e.clientX,
          startY: e.clientY,
          lastX: e.clientX,
          lastY: e.clientY,
          lastShift: Boolean(e.shiftKey),
          lastAlt: Boolean(e.altKey),
          originX: off.x,
          originY: off.y,
          baseLeft: baseLeft,
          baseTop: baseTop,
          baseWidth: baseWidth,
          baseHeight: baseHeight,
          snapTargets: snapTargets,
          moved: false,
          unclipped: false
        };
        tooltip.style.display = 'none';
        if (document.body) document.body.classList.add('__cx_interaction_lock');
        if (captureTarget) captureDragPointer(captureTarget, e.pointerId);
      }

      moveHandle.addEventListener('pointerdown', function (e) {
        if (mode !== 'visual' || !selectedEl || (e.pointerType === 'mouse' && e.button !== 0)) return;
        e.preventDefault();
        e.stopPropagation();
        startMoveDrag(e, selectedEl, moveHandle);
        if (activeDrag) {
          activeDrag.moved = true;
          activeDrag.unclipped = true;
          var preRect = selectedEl.getBoundingClientRect();
          unclipAncestorsForElement(selectedEl, true);
          var postRect = selectedEl.getBoundingClientRect();
          activeDrag.baseLeft += (postRect.left - preRect.left);
          activeDrag.baseTop += (postRect.top - preRect.top);
          selectedEl.classList.add('__cx_dragging');
        }
      }, true);

      resizeHandle.addEventListener('pointerdown', function (e) {
        if (mode !== 'visual' || !selectedEl || (e.pointerType === 'mouse' && e.button !== 0)) return;
        e.preventDefault();
        e.stopPropagation();
        mountBridgeUi();
        var elTag = selectedEl.tagName ? selectedEl.tagName.toLowerCase() : '';
        var isImage = elTag === 'img';
        var isVideo = !isImage && isVideoElement(selectedEl);
        var isIcon = !isImage && !isVideo && isIconElement(selectedEl);
        var isButton = !isImage && !isVideo && !isIcon && (
          elTag === 'a' ||
          elTag === 'button' ||
          selectedEl.getAttribute('role') === 'button'
        );
        var cs = window.getComputedStyle(selectedEl);
        var rect = selectedEl.getBoundingClientRect();
        var startFont = (isImage || isVideo)
          ? Math.max(isVideo ? 120 : 24, Math.round(rect.width || (isVideo ? 560 : 200)))
          : (isIcon ? readIconSize(selectedEl) : readFontSize(selectedEl));
        var bgCol = cs.backgroundColor || '';
        var hasBg = Boolean(bgCol && bgCol !== 'rgba(0, 0, 0, 0)' && bgCol !== 'transparent');
        var hasBorder =
          (parseFloat(cs.borderTopWidth) || 0) > 0 ||
          (parseFloat(cs.borderRightWidth) || 0) > 0 ||
          (parseFloat(cs.borderBottomWidth) || 0) > 0 ||
          (parseFloat(cs.borderLeftWidth) || 0) > 0;
        var padT = parseFloat(cs.paddingTop) || 0;
        var padR = parseFloat(cs.paddingRight) || 0;
        var padB = parseFloat(cs.paddingBottom) || 0;
        var padL = parseFloat(cs.paddingLeft) || 0;
        var hasPad = padT > 0 || padR > 0 || padB > 0 || padL > 0;
        var isPlainInline = cs.display === 'inline' && !hasBg && !hasBorder && !hasPad;
        var parsedLH = parseFloat(cs.lineHeight);
        var lhPx = (!isNaN(parsedLH) && parsedLH > 0) ? parsedLH : (startFont * 1.35);
        var contentH = Math.max(0, rect.height - padT - padB);
        var wasSingleLine = !isImage && !isVideo && !isIcon && (
          selectedEl.getAttribute('data-cx-nowrap') === 'true' ||
          cs.whiteSpace === 'nowrap' ||
          (contentH > 0 && contentH <= lhPx * 1.65)
        );
        var aspectRatio = isVideo ? (9 / 16) : 1;
        var imageSizeTargets = null;
        var textSizeTargets = null;
        var snapTargets = null;
        if (isImage || isVideo) {
          if (isImage && selectedEl.naturalWidth > 0 && selectedEl.naturalHeight > 0) {
            aspectRatio = selectedEl.naturalHeight / selectedEl.naturalWidth;
          } else if (rect.width > 0 && rect.height > 0) {
            aspectRatio = rect.height / rect.width;
          }
          // Pre-apply media constraint overrides ONCE so per-frame resize only writes width
          selectedEl.style.setProperty('max-width', 'none', 'important');
          selectedEl.style.setProperty('min-width', '0', 'important');
          if (isImage) {
            selectedEl.style.setProperty('height', 'auto', 'important');
            selectedEl.style.setProperty('max-height', 'none', 'important');
          }
          unclipAncestorsForElement(selectedEl, true);
          rect = selectedEl.getBoundingClientRect();
          imageSizeTargets = collectImageSizeTargets(selectedEl);
          snapTargets = collectSnapTargets(
            selectedEl,
            rect.left,
            rect.left + rect.width / 2,
            rect.top,
            rect.top + rect.height / 2
          );
        } else if (!isIcon) {
          textSizeTargets = collectTextSizeTargets(selectedEl);
        }
        selectedEl.classList.add('__cx_resizing');
        if (document.body) document.body.classList.add('__cx_interaction_lock');
        activeDrag = {
          kind: 'resize',
          el: selectedEl,
          pointerId: e.pointerId,
          captureTarget: resizeHandle,
          isImage: isImage,
          isVideo: isVideo,
          isIcon: isIcon,
          isButton: isButton,
          startX: e.clientX,
          startY: e.clientY,
          lastX: e.clientX,
          lastY: e.clientY,
          lastShift: Boolean(e.shiftKey),
          lastAlt: Boolean(e.altKey),
          startSize: startFont,
          currentSize: startFont,
          startWidth: rect.width,
          startLeft: rect.left,
          startTop: rect.top,
          aspectRatio: aspectRatio,
          imageSizeTargets: imageSizeTargets,
          textSizeTargets: textSizeTargets,
          snapTargets: snapTargets,
          padT: padT,
          padR: padR,
          padB: padB,
          padL: padL,
          hasPad: hasPad,
          keepSingleLine: wasSingleLine,
          scaleWidth: !isImage && !isIcon && !isPlainInline && rect.width >= 24,
          currentBoxWidth: isImage ? Math.max(24, Math.round(rect.width || 200)) : undefined,
          currentBoxPadding: undefined,
          currentSingleLine: undefined,
          moved: true
        };
        tooltip.style.display = 'none';
        captureDragPointer(resizeHandle, e.pointerId);
      }, true);

      document.addEventListener('pointerdown', function (e) {
        if (mode !== 'visual' || e.button !== 0) return;
        if (e.target === moveHandle || e.target === resizeHandle) return;
        var evEl = getEventElement(e.target);
        if (selectedEl && evEl && (selectedEl === evEl || selectedEl.contains(evEl))) {
          startMoveDrag(e, selectedEl, null);
        }
      }, true);

      // Block native browser drag-and-drop on images inside visual mode so it never hijacks pointerup
      document.addEventListener('dragstart', function (e) {
        if (mode === 'visual') {
          e.preventDefault();
        }
      }, true);

      function applyDragFrame() {
        dragRafId = null;
        if (!activeDrag) return;
        var drag = activeDrag;
        var dx = drag.lastX - drag.startX;
        var dy = drag.lastY - drag.startY;
        if (drag.kind === 'move') {
          if (!drag.moved && Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
          drag.moved = true;
          if (!drag.unclipped) {
            drag.unclipped = true;
            var preDragRect = drag.el.getBoundingClientRect();
            unclipAncestorsForElement(drag.el, true);
            var postDragRect = drag.el.getBoundingClientRect();
            drag.baseLeft += (postDragRect.left - preDragRect.left);
            drag.baseTop += (postDragRect.top - preDragRect.top);
          }
          drag.el.classList.add('__cx_dragging');
          var nextOx = drag.originX + dx;
          var nextOy = drag.originY + dy;
          var showV = null;
          var showH = null;
          var snapNote = '';

          if (drag.lastShift) {
            if (Math.abs(dx) >= Math.abs(dy)) {
              nextOy = drag.originY;
              showH = Math.round(drag.baseTop + nextOy + drag.baseHeight / 2);
              snapNote = 'Linha reta (Shift)';
            } else {
              nextOx = drag.originX;
              showV = Math.round(drag.baseLeft + nextOx + drag.baseWidth / 2);
              snapNote = 'Linha reta (Shift)';
            }
          } else if (snapEnabled && !drag.lastAlt && drag.snapTargets) {
            var threshold = 6;
            var curLeft = drag.baseLeft + nextOx;
            var curCenterX = curLeft + drag.baseWidth / 2;
            var curRight = curLeft + drag.baseWidth;
            var bestDx = threshold + 1;
            var bestXInfo = null;
            var tx = drag.snapTargets.x;
            for (var xi = 0; xi < tx.length; xi++) {
              var candX = tx[xi].pos;
              var dL = Math.abs(candX - curLeft);
              if (dL < bestDx) { bestDx = dL; bestXInfo = { delta: candX - curLeft, line: candX, label: tx[xi].label }; }
              var dC = Math.abs(candX - curCenterX);
              if (dC < bestDx) { bestDx = dC; bestXInfo = { delta: candX - curCenterX, line: candX, label: tx[xi].label }; }
              var dR = Math.abs(candX - curRight);
              if (dR < bestDx) { bestDx = dR; bestXInfo = { delta: candX - curRight, line: candX, label: tx[xi].label }; }
            }
            if (bestXInfo) {
              nextOx += bestXInfo.delta;
              showV = bestXInfo.line;
              snapNote = bestXInfo.label;
            }

            var curTop = drag.baseTop + nextOy;
            var curCenterY = curTop + drag.baseHeight / 2;
            var curBottom = curTop + drag.baseHeight;
            var bestDy = threshold + 1;
            var bestYInfo = null;
            var ty = drag.snapTargets.y;
            for (var yi = 0; yi < ty.length; yi++) {
              var candY = ty[yi].pos;
              var dT = Math.abs(candY - curTop);
              if (dT < bestDy) { bestDy = dT; bestYInfo = { delta: candY - curTop, line: candY, label: ty[yi].label }; }
              var dM = Math.abs(candY - curCenterY);
              if (dM < bestDy) { bestDy = dM; bestYInfo = { delta: candY - curCenterY, line: candY, label: ty[yi].label }; }
              var dB = Math.abs(candY - curBottom);
              if (dB < bestDy) { bestDy = dB; bestYInfo = { delta: candY - curBottom, line: candY, label: ty[yi].label }; }
            }
            if (bestYInfo) {
              nextOy += bestYInfo.delta;
              showH = bestYInfo.line;
              if (!snapNote) snapNote = bestYInfo.label;
            }
          }

          var rx = Math.round(nextOx);
          var ry = Math.round(nextOy);
          drag.el.setAttribute('data-cx-offset-x', String(rx));
          drag.el.setAttribute('data-cx-offset-y', String(ry));
          if (rx === 0 && ry === 0) {
            drag.el.style.removeProperty('translate');
          } else {
            drag.el.style.setProperty('translate', rx + 'px ' + ry + 'px', 'important');
          }
          var mRect = drag.el.getBoundingClientRect();
          positionHandlesFromRect(mRect);
          if (showV !== null) {
            guideV.style.display = 'block';
            guideV.style.left = showV + 'px';
          } else {
            guideV.style.display = 'none';
          }
          if (showH !== null) {
            guideH.style.display = 'block';
            guideH.style.top = showH + 'px';
          } else {
            guideH.style.display = 'none';
          }
          matchOutline.style.display = 'none';
          var badgeMsg = snapNote
            ? snapNote + ' · X: ' + rx + ' · Y: ' + ry
            : 'X: ' + rx + ' · Y: ' + ry;
          positionDragBadgeFromRect(mRect, badgeMsg);
        } else if (drag.kind === 'resize') {
          if (drag.isImage || drag.isVideo) {
            var minW = drag.isVideo ? 120 : 24;
            var imgDelta = dx * 0.75 + dy * 0.4;
            var nextImgW = Math.max(minW, Math.min(2400, Math.round(drag.startWidth + imgDelta)));
            var showImgV = null;
            var showImgH = null;
            var matchedImg = null;
            var imgNote = '';

            if (snapEnabled && !drag.lastAlt) {
              var ar = drag.aspectRatio > 0 ? drag.aspectRatio : 1;
              var sizeThresh = 8;
              var bestDiff = sizeThresh + 1;
              var imgTargets = drag.imageSizeTargets || [];
              // 1) Snap to matching sibling image/video width or height
              for (var ti = 0; ti < imgTargets.length; ti++) {
                var t = imgTargets[ti];
                var dw = Math.abs(t.width - nextImgW);
                if (dw < bestDiff) {
                  bestDiff = dw;
                  nextImgW = Math.max(minW, t.width);
                  matchedImg = t;
                  imgNote = 'Mesma largura · ' + nextImgW + 'px';
                  showImgV = Math.round(drag.startLeft + nextImgW);
                  showImgH = null;
                }
                var candH = nextImgW * ar;
                var dh = Math.abs(t.height - candH);
                if (dh < bestDiff) {
                  bestDiff = dh;
                  nextImgW = Math.max(minW, Math.min(2400, Math.round(t.height / ar)));
                  matchedImg = t;
                  imgNote = 'Mesma altura · ' + t.height + 'px';
                  showImgH = Math.round(drag.startTop + t.height);
                  showImgV = null;
                }
              }
              // 2) If not matched by size, snap right/bottom edge to nearby elements
              if (!matchedImg && drag.snapTargets) {
                var edgeThresh = 6;
                var curR = drag.startLeft + nextImgW;
                var bestR = edgeThresh + 1;
                var bestRLine = null;
                var sxList = drag.snapTargets.x;
                for (var sxi = 0; sxi < sxList.length; sxi++) {
                  var distR = Math.abs(sxList[sxi].pos - curR);
                  if (distR < bestR) {
                    bestR = distR;
                    bestRLine = sxList[sxi];
                  }
                }
                if (bestRLine) {
                  nextImgW = Math.max(minW, Math.min(2400, Math.round(bestRLine.pos - drag.startLeft)));
                  showImgV = bestRLine.pos;
                  imgNote = bestRLine.label;
                }
                var curB = drag.startTop + nextImgW * ar;
                var bestB = edgeThresh + 1;
                var bestBLine = null;
                var syList = drag.snapTargets.y;
                for (var syi = 0; syi < syList.length; syi++) {
                  var distB = Math.abs(syList[syi].pos - curB);
                  if (distB < bestB) {
                    bestB = distB;
                    bestBLine = syList[syi];
                  }
                }
                if (bestBLine && bestBLine.pos > drag.startTop + 20) {
                  nextImgW = Math.max(minW, Math.min(2400, Math.round((bestBLine.pos - drag.startTop) / ar)));
                  showImgH = bestBLine.pos;
                  if (!imgNote) imgNote = bestBLine.label;
                }
              }
            }

            drag.currentBoxWidth = nextImgW;
            drag.el.style.setProperty('width', nextImgW + 'px', 'important');
            if (drag.isVideo) {
              drag.el.style.setProperty('--container-widget-width', nextImgW + 'px');
            }
            var imgRect = drag.el.getBoundingClientRect();
            positionHandlesFromRect(imgRect);
            showMatchOutline(matchedImg);
            if (showImgV !== null) {
              guideV.style.display = 'block';
              guideV.style.left = showImgV + 'px';
            } else {
              guideV.style.display = 'none';
            }
            if (showImgH !== null) {
              guideH.style.display = 'block';
              guideH.style.top = showImgH + 'px';
            } else {
              guideH.style.display = 'none';
            }
            var dimLabel = Math.round(imgRect.width) + ' × ' + Math.round(imgRect.height) + 'px';
            var mediaPrefix = drag.isVideo ? 'Vídeo ' : 'Imagem ';
            positionDragBadgeFromRect(imgRect, imgNote ? imgNote + ' (' + dimLabel + ')' : mediaPrefix + dimLabel);
          } else {
            var delta = (dx + dy) * (drag.isIcon ? 0.55 : 0.35);
            if (drag.isIcon) {
              var nextIconPx = Math.max(10, Math.min(160, Math.round(drag.startSize + delta)));
              var nextFontPx = Math.max(10, Math.round(nextIconPx * 0.88));
              drag.currentSize = nextIconPx;
              drag.el.setAttribute('data-cx-icon-size', nextIconPx + 'px');
              drag.el.setAttribute('data-cx-icon-font', nextFontPx + 'px');
              drag.el.style.setProperty('width', nextIconPx + 'px', 'important');
              drag.el.style.setProperty('height', nextIconPx + 'px', 'important');
              drag.el.style.setProperty('min-width', nextIconPx + 'px', 'important');
              drag.el.style.setProperty('font-size', nextFontPx + 'px', 'important');
              if (drag.el.hasAttribute('data-cx-replaced-icon')) {
                drag.el.style.setProperty('display', 'inline-flex', 'important');
                drag.el.style.setProperty('align-items', 'center', 'important');
                drag.el.style.setProperty('justify-content', 'center', 'important');
                drag.el.style.setProperty('line-height', '1', 'important');
                drag.el.style.setProperty('overflow', 'hidden', 'important');
              }
              var icRect = drag.el.getBoundingClientRect();
              positionHandlesFromRect(icRect);
              positionDragBadgeFromRect(icRect, nextIconPx + 'px');
            } else {
              var nextTextPx;
              var scale;
              if (drag.isButton) {
                // Smooth, lower-sensitivity proportional resize for buttons so width/padding
                // never jump aggressively in discrete 1px font-size increments.
                var btnRawDelta = (dx + dy) * 0.5;
                var btnRefWidth = Math.max(drag.startWidth || 200, 180);
                scale = Math.max(0.45, Math.min(2.4, 1 + (btnRawDelta / btnRefWidth) * 0.55));
                nextTextPx = Math.max(8, Math.min(140, Math.round(drag.startSize * scale)));
              } else {
                nextTextPx = Math.max(8, Math.min(140, Math.round(drag.startSize + delta)));
                scale = drag.startSize > 0 ? nextTextPx / drag.startSize : 1;
              }
              var matchedTxt = null;
              var txtNote = '';
              if (snapEnabled && !drag.lastAlt && drag.textSizeTargets && drag.textSizeTargets.length > 0) {
                var txtSizeThresh = 2;
                var bestTxtDiff = txtSizeThresh + 1;
                var tList = drag.textSizeTargets;
                for (var tti = 0; tti < tList.length; tti++) {
                  var candTxt = tList[tti];
                  var diffFs = Math.abs(candTxt.fontSize - nextTextPx);
                  if (diffFs < bestTxtDiff) {
                    bestTxtDiff = diffFs;
                    matchedTxt = candTxt;
                  }
                }
                if (matchedTxt) {
                  nextTextPx = matchedTxt.fontSize;
                  txtNote = 'Mesmo tamanho · ' + nextTextPx + 'px';
                  if (!drag.isButton && drag.startSize > 0) {
                    scale = nextTextPx / drag.startSize;
                  }
                }
              }
              drag.currentSize = nextTextPx;
              drag.el.setAttribute('data-cx-font-size', String(nextTextPx));
              drag.el.style.setProperty('font-size', nextTextPx + 'px', 'important');
              if (drag.keepSingleLine) {
                drag.currentSingleLine = true;
                drag.el.setAttribute('data-cx-nowrap', 'true');
                drag.el.style.setProperty('white-space', 'nowrap', 'important');
                drag.el.style.setProperty('min-width', 'max-content', 'important');
                drag.el.style.setProperty('max-width', 'none', 'important');
              }
              if (drag.scaleWidth && drag.startWidth > 0) {
                var nextW = Math.max(24, Math.min(2400, Math.round(drag.startWidth * scale)));
                drag.currentBoxWidth = nextW;
                drag.el.removeAttribute('data-cx-autofit');
                drag.el.removeAttribute('data-cx-autofit-align');
                drag.el.setAttribute('data-cx-box-width', String(nextW));
                drag.el.style.setProperty('box-sizing', 'border-box', 'important');
                drag.el.style.setProperty('width', nextW + 'px', 'important');
                drag.el.style.setProperty('max-width', 'none', 'important');
              }
              if (drag.hasPad) {
                var nPT = Math.max(0, Math.round(drag.padT * scale));
                var nPR = Math.max(0, Math.round(drag.padR * scale));
                var nPB = Math.max(0, Math.round(drag.padB * scale));
                var nPL = Math.max(0, Math.round(drag.padL * scale));
                var nextPad = nPT + 'px ' + nPR + 'px ' + nPB + 'px ' + nPL + 'px';
                drag.currentBoxPadding = nextPad;
                drag.el.setAttribute('data-cx-box-pad', nextPad);
                drag.el.style.setProperty('padding', nextPad, 'important');
              }
              var txtRect = drag.el.getBoundingClientRect();
              positionHandlesFromRect(txtRect);
              showMatchOutline(matchedTxt);
              if (matchedTxt) {
                guideH.style.display = 'block';
                guideH.style.top = Math.round(matchedTxt.top + matchedTxt.height / 2) + 'px';
                guideV.style.display = 'none';
              } else {
                guideH.style.display = 'none';
                guideV.style.display = 'none';
              }
              var txtBadge = txtNote
                ? (drag.currentBoxWidth ? txtNote + ' · Caixa ' + drag.currentBoxWidth + 'px' : txtNote)
                : (drag.currentBoxWidth ? nextTextPx + 'px · Caixa ' + drag.currentBoxWidth + 'px' : nextTextPx + 'px');
              positionDragBadgeFromRect(txtRect, txtBadge);
            }
          }
        }
      }

      function scheduleDragFrame() {
        if (dragRafId !== null) return;
        dragRafId = window.requestAnimationFrame(applyDragFrame);
      }

      window.addEventListener('pointermove', function (e) {
        if (!activeDrag) return;
        // CRITICAL FAILSAFE: if mouse button was released outside iframe/tab, stop immediately!
        if (e.pointerType === 'mouse' && typeof e.buttons === 'number' && e.buttons === 0) {
          finishDrag();
          return;
        }
        if (typeof activeDrag.pointerId === 'number' && typeof e.pointerId === 'number' && e.pointerId !== activeDrag.pointerId) {
          return;
        }
        activeDrag.lastX = e.clientX;
        activeDrag.lastY = e.clientY;
        activeDrag.lastShift = Boolean(e.shiftKey);
        activeDrag.lastAlt = Boolean(e.altKey);
        e.preventDefault();
        scheduleDragFrame();
      }, true);

      function finishDrag() {
        if (!activeDrag) return;
        if (dragRafId !== null) {
          window.cancelAnimationFrame(dragRafId);
          dragRafId = null;
          // Flush final pointer position so drop matches cursor accurately
          applyDragFrame();
        }
        var drag = activeDrag;
        activeDrag = null;
        releaseDragPointer(drag);
        drag.el.classList.remove('__cx_dragging');
        drag.el.classList.remove('__cx_resizing');
        if (document.body) document.body.classList.remove('__cx_interaction_lock');
        hideGuides();
        if (!drag.moved) return;
        suppressNextClick = true;
        window.setTimeout(function () { suppressNextClick = false; }, 120);
        var id = drag.el.getAttribute('data-cx-id');
        if (!id) return;
        if (drag.kind === 'move') {
          var finalOff = readOffset(drag.el);
          window.parent.postMessage({
            type: 'cx:transformChanged',
            payload: { id: id, offsetX: finalOff.x, offsetY: finalOff.y }
          }, '*');
        } else if (drag.kind === 'resize') {
          var resizePayload;
          if (drag.isImage || drag.isVideo) {
            if (typeof drag.currentBoxWidth === 'number') {
              drag.el.setAttribute('data-cx-box-width', String(drag.currentBoxWidth));
            }
            resizePayload = drag.isVideo
              ? { id: id, videoWidth: drag.currentBoxWidth }
              : { id: id, boxWidth: drag.currentBoxWidth };
          } else if (drag.isIcon) {
            resizePayload = { id: id, iconSize: drag.currentSize };
          } else {
            resizePayload = { id: id, fontSize: drag.currentSize };
            if (typeof drag.currentBoxWidth === 'number') {
              resizePayload.boxWidth = drag.currentBoxWidth;
            }
            if (typeof drag.currentBoxPadding === 'string') {
              resizePayload.boxPadding = drag.currentBoxPadding;
            }
            if (typeof drag.currentSingleLine === 'boolean') {
              resizePayload.singleLine = drag.currentSingleLine;
            }
          }
          window.parent.postMessage({
            type: 'cx:transformChanged',
            payload: resizePayload
          }, '*');
        }
      }

      window.addEventListener('pointerup', finishDrag, true);
      window.addEventListener('pointercancel', finishDrag, true);
      window.addEventListener('mouseup', finishDrag, true);
      window.addEventListener('blur', finishDrag);
      document.addEventListener('visibilitychange', function () {
        if (document.hidden) finishDrag();
      });
      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && activeDrag) {
          finishDrag();
        }
      }, true);

      var rafPending = false;
      function scheduleHandleReposition() {
        if (rafPending) return;
        if (mode !== 'visual' && !activeInlineVideoId) return;
        rafPending = true;
        window.requestAnimationFrame(function () {
          rafPending = false;
          if (activeInlineVideoId) syncInlineVideoRect();
          if (mode === 'visual') {
            syncVideoShieldPositions();
            if (selectedEl) positionHandles(selectedEl);
          }
        });
      }
      window.addEventListener('scroll', scheduleHandleReposition, true);
      window.addEventListener('resize', scheduleHandleReposition);

      document.addEventListener('mouseover', function (e) {
        if (mode !== 'visual' || activeDrag) {
          clearHover();
          return;
        }
        if (e.target === moveHandle || e.target === resizeHandle) {
          clearHover();
          return;
        }
        var target = findEditableTarget(e.target);
        if (target === hoveredEl) return;
        clearHover();
        if (target) {
          hoveredEl = target;
          target.setAttribute('data-cx-hover', 'true');
          var tag = target.tagName.toLowerCase();
          var label = tag === 'img'
            ? 'Editar imagem'
            : isVideoElement(target)
              ? 'Editar vídeo (clique no play para assistir)'
              : isIconElement(target)
                ? 'Editar ícone / emoji'
                : findAccordionTrigger(target)
                  ? 'Editar pergunta (FAQ)'
                  : (tag === 'a' || tag === 'button')
                    ? 'Editar botão / link'
                    : 'Editar texto';
          positionTooltip(target, label);
        }
      }, true);

      document.addEventListener('mouseout', function () {
        clearHover();
      }, true);

      function getEventElement(target) {
        if (!target) return null;
        return target.nodeType === 3 ? target.parentElement : target;
      }

      function findButtonOrLink(node) {
        var cur = getEventElement(node);
        while (cur && cur !== document.body && cur !== document.documentElement) {
          if (cur.nodeType === 1 && cur.getAttribute) {
            var tag = cur.tagName.toLowerCase();
            if (tag === 'a' || tag === 'button' || cur.getAttribute('role') === 'button') {
              return cur;
            }
          }
          cur = cur.parentElement;
        }
        return null;
      }

      // Block middle-click / auxclick / form submit navigation unconditionally in preview
      document.addEventListener('auxclick', function (e) {
        var el = getEventElement(e.target);
        if (el && el.closest && el.closest('a, button, [role="button"]')) {
          e.preventDefault();
          e.stopPropagation();
        }
      }, true);

      document.addEventListener('submit', function (e) {
        e.preventDefault();
        e.stopPropagation();
      }, true);

      document.addEventListener('click', function (e) {
        if (suppressNextClick) {
          e.preventDefault();
          e.stopPropagation();
          suppressNextClick = false;
          return;
        }
        if (e.target === moveHandle || e.target === resizeHandle) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        var evEl = getEventElement(e.target);

        // Outside Visual mode, keep mouse free on texts/sections/FAQs,
        // NEVER navigate to redirect pages, let videos open in the preview modal,
        // and in Checkouts mode let clicking a link/button select ONLY that button.
        if (mode !== 'visual') {
          // 0. Play clicked video inline inside the page in its original format (no popup!)
          var vidTrig = evEl && evEl.closest ? evEl.closest('[data-cx-video-trigger], [data-cx-video-box="true"], [data-cx-video-embed]') : null;
          if (vidTrig) {
            var vidBox = isVideoElement(vidTrig) ? vidTrig : (vidTrig.closest ? vidTrig.closest('[data-cx-video-box="true"], [data-cx-video-embed], .elementor-widget-video') : null);
            if (vidBox) {
              var vp = readVideoPayload(vidBox);
              if (vp && (vp.embedUrl || vp.url)) {
                e.preventDefault();
                e.stopPropagation();
                emitInlineVideoPlay(vidBox);
                return;
              }
            }
          }
          // 1. Allow native <details>/<summary> accordions to open/close freely
          if (evEl && evEl.closest && evEl.closest('summary')) {
            return;
          }
          // 2. Allow custom FAQ / Radix / ARIA accordions to open/close smoothly
          var accTrigger = findAccordionTrigger(evEl);
          if (accTrigger && accTrigger.tagName.toLowerCase() !== 'summary') {
            e.preventDefault();
            e.stopPropagation();
            toggleAccordion(accTrigger);
            return;
          }
          // 3. Intercept links & buttons: NEVER redirect or open external pages!
          var clickable = findButtonOrLink(evEl);
          if (clickable) {
            var rawHref = clickable.tagName.toLowerCase() === 'a'
              ? (clickable.getAttribute('href') || '')
              : '';
            var isPureAnchor = rawHref.charAt(0) === '#' && rawHref.length > 1;
            var hasExternalPreview = clickable.hasAttribute('data-cx-preview-href');

            e.preventDefault();
            e.stopPropagation();

            // Allow scrolling to same-page #section ONLY if not in checkouts mode
            if (isPureAnchor && !hasExternalPreview && mode === 'code') {
              var sectionTarget = document.getElementById(rawHref.slice(1));
              if (sectionTarget) sectionTarget.scrollIntoView({ behavior: 'smooth' });
              return;
            }

            // In Checkouts mode, select ONLY the clicked button/link to edit its checkout URL
            if (mode === 'checkouts' && clickable.getAttribute('data-cx-id')) {
              clearSelection();
              selectedEl = clickable;
              selectedEl.setAttribute('data-cx-selected', 'true');
              window.parent.postMessage({
                type: 'cx:select',
                payload: buildSelectPayload(clickable)
              }, '*');
            }
          }
          return;
        }

        // Visual mode: clicking the play button inside a video selects AND plays it inline right inside the page!
        var playBtnHit = evEl && evEl.closest ? evEl.closest('.elementor-custom-embed-play, [data-cx-video-play="true"], [data-cx-video-trigger="true"]') : null;
        if (playBtnHit) {
          var playShieldId = playBtnHit.getAttribute('data-cx-shield-for') || '';
          var playVidBox = (playShieldId && isSafeId(playShieldId))
            ? document.querySelector('[data-cx-id="' + playShieldId + '"]')
            : playBtnHit.closest('[data-cx-video-box="true"], [data-cx-video-embed], .elementor-widget-video');
          if (playVidBox) {
            e.preventDefault();
            e.stopPropagation();
            clearSelection();
            selectedEl = playVidBox;
            selectedEl.setAttribute('data-cx-selected', 'true');
            window.parent.postMessage({ type: 'cx:select', payload: buildSelectPayload(playVidBox) }, '*');
            emitInlineVideoPlay(playVidBox, true);
            return;
          }
        }

        // Visual mode: clicking directly on an FAQ chevron arrow toggles the box!
        var clickedInSvg = Boolean(evEl && evEl.closest && evEl.closest('svg'));
        if (clickedInSvg) {
          var visualAccTrigger = findAccordionTrigger(evEl);
          if (visualAccTrigger) {
            e.preventDefault();
            e.stopPropagation();
            var nextAccState = toggleAccordion(visualAccTrigger);
            var selectTarget = visualAccTrigger.getAttribute('data-cx-id')
              ? visualAccTrigger
              : (visualAccTrigger.querySelector('[data-cx-id^="cx-txt-"]') || visualAccTrigger);
            if (selectTarget.getAttribute('data-cx-id')) {
              clearSelection();
              selectedEl = selectTarget;
              selectedEl.setAttribute('data-cx-selected', 'true');
              positionHandles(selectedEl);
              window.parent.postMessage({
                type: 'cx:select',
                payload: buildSelectPayload(selectTarget)
              }, '*');
            }
            if (typeof nextAccState === 'boolean' && selectTarget.getAttribute('data-cx-id')) {
              window.parent.postMessage({
                type: 'cx:accordionState',
                payload: { id: selectTarget.getAttribute('data-cx-id'), open: nextAccState }
              }, '*');
            }
            return;
          }
        }

        // Visual mode: prevent <details>/<summary> collapse when clicking question text so user can edit it!
        if (evEl && evEl.closest && evEl.closest('summary')) {
          e.preventDefault();
        }

        // Visual mode: intercept clicks to select element for editing
        var visualAnchor = evEl && evEl.closest ? evEl.closest('a') : null;
        if (visualAnchor) {
          e.preventDefault();
        }
        var target = findEditableTarget(evEl);
        if (!target) return;
        e.preventDefault();
        e.stopPropagation();

        clearSelection();
        selectedEl = target;
        selectedEl.setAttribute('data-cx-selected', 'true');
        var selOff = readOffset(target);
        var isResizedSelImg = (target.tagName && (target.tagName.toLowerCase() === 'img' || isVideoElement(target))) && target.hasAttribute('data-cx-box-width');
        if (selOff.x !== 0 || selOff.y !== 0 || isResizedSelImg) {
          unclipAncestorsForElement(target, true);
        }
        positionHandles(selectedEl);

        window.parent.postMessage({
          type: 'cx:select',
          payload: buildSelectPayload(target)
        }, '*');
      }, true);

      window.addEventListener('message', function (event) {
        var msg = event.data;
        if (!msg || typeof msg !== 'object') return;

        if (msg.type === 'cx:highlight' && isSafeId(msg.id)) {
          var target = document.querySelector('[data-cx-id="' + msg.id + '"]');
          if (target) {
            clearSelection();
            selectedEl = target;
            selectedEl.setAttribute('data-cx-selected', 'true');
            target.scrollIntoView({ behavior: 'smooth', block: 'center' });
            if (mode === 'visual') {
              window.setTimeout(function () {
                if (selectedEl === target) positionHandles(target);
              }, 260);
              window.parent.postMessage({ type: 'cx:select', payload: buildSelectPayload(target) }, '*');
            }
          }
        }

        if (msg.type === 'cx:setMode' && (msg.mode === 'checkouts' || msg.mode === 'visual' || msg.mode === 'code')) {
          mode = msg.mode;
          if (document.body) {
            document.body.setAttribute('data-cx-mode', mode);
          }
          clearHover();
          if (mode !== 'visual') {
            clearSelection();
          }
          syncVideoShieldPositions();
        }

        if (msg.type === 'cx:setSnap' && typeof msg.enabled === 'boolean') {
          snapEnabled = msg.enabled;
          if (!snapEnabled) hideGuides();
        }

        if (msg.type === 'cx:clearSelection') {
          clearSelection();
          clearHover();
        }

        if (msg.type === 'cx:playInlineVideo' && isSafeId(msg.id)) {
          var playTarget = document.querySelector('[data-cx-id="' + msg.id + '"]');
          if (playTarget) {
            playTarget.scrollIntoView({ behavior: 'auto', block: 'center' });
            clearSelection();
            selectedEl = playTarget;
            selectedEl.setAttribute('data-cx-selected', 'true');
            window.parent.postMessage({ type: 'cx:select', payload: buildSelectPayload(playTarget) }, '*');
            window.requestAnimationFrame(function () {
              emitInlineVideoPlay(playTarget, true);
            });
          }
        }

        if (msg.type === 'cx:stopInlineVideo') {
          var prevPlayId = activeInlineVideoId;
          activeInlineVideoId = null;
          syncVideoShieldPositions();
          if (prevPlayId && mode === 'visual') {
            var restoreEl = document.querySelector('[data-cx-id="' + prevPlayId + '"]');
            if (restoreEl) {
              clearSelection();
              selectedEl = restoreEl;
              selectedEl.setAttribute('data-cx-selected', 'true');
              positionHandles(restoreEl);
            }
          }
        }

        if (msg.type === 'cx:toggleAccordion' && isSafeId(msg.id)) {
          var accEl = document.querySelector('[data-cx-id="' + msg.id + '"]');
          var trig = accEl ? findAccordionTrigger(accEl) : null;
          if (trig) {
            var nextState = toggleAccordion(trig);
            if (typeof nextState === 'boolean') {
              window.parent.postMessage({
                type: 'cx:accordionState',
                payload: { id: msg.id, open: nextState }
              }, '*');
            }
          }
        }

        if (msg.type === 'cx:fillAccordions' && Array.isArray(msg.items)) {
          for (var fi = 0; fi < msg.items.length; fi++) {
            var item = msg.items[fi];
            if (!item || typeof item.controlsId !== 'string' || typeof item.html !== 'string') continue;
            var targetPanel = document.getElementById(item.controlsId);
            if (!targetPanel) continue;
            var tmpParser = new DOMParser();
            var tmpDoc = tmpParser.parseFromString('<div>' + item.html + '</div>', 'text/html');
            var holder = tmpDoc.body.firstElementChild;
            if (holder) {
              var scripts = holder.querySelectorAll('script');
              for (var sc = 0; sc < scripts.length; sc++) scripts[sc].remove();
              targetPanel.innerHTML = holder.innerHTML;
            }
            if (msg.openControlsId && msg.openControlsId === item.controlsId) {
              targetPanel.removeAttribute('hidden');
              if (targetPanel.hasAttribute('data-state')) targetPanel.setAttribute('data-state', 'open');
              targetPanel.setAttribute('data-cx-acc-open', 'true');
            }
          }
        }

        if (msg.type === 'cx:patch' && isSafeId(msg.id) && msg.patch && typeof msg.patch === 'object') {
          var el = document.querySelector('[data-cx-id="' + msg.id + '"]');
          if (!el) return;
          var p = msg.patch;

          if (p.restoreStyle) {
            restoreStyleTree(el);
            var restoredColor = detectVisibleColor(el);
            var restoredCs = window.getComputedStyle(el);
            window.parent.postMessage({
              type: 'cx:styleRestored',
              payload: {
                id: msg.id,
                color: restoredColor,
                bgColor: restoredCs.backgroundColor === 'rgba(0, 0, 0, 0)' ? '' : rgbToHex(restoredCs.backgroundColor)
              }
            }, '*');
            return;
          }

          if (p.deleteIconAndPhrase) {
            var dpParent = el.parentElement;
            var dpHandled = false;
            if (dpParent) {
              var dpParentTag = dpParent.tagName.toLowerCase();
              var dpIconCount = dpParent.querySelectorAll('svg, [data-cx-replaced-icon="true"]').length;
              var dpEmojiCount = extractEmojis(dpParent.textContent || '').length;
              var isSingleItem =
                (dpParentTag === 'li' || (dpParentTag === 'span' && !(dpParent.parentElement && dpParent.parentElement.closest('p, div') && dpParent.parentElement.closest('p, div').querySelector('svg')))) &&
                dpIconCount <= 1 &&
                dpEmojiCount <= 1;
              if (isSingleItem) {
                dpParent.setAttribute('data-cx-hidden', 'true');
                dpParent.style.setProperty('display', 'none', 'important');
                dpHandled = true;
              }
            }
            if (!dpHandled) {
              el.setAttribute('data-cx-hidden', 'true');
              el.style.setProperty('display', 'none', 'important');
              var curSib = el.nextSibling;
              var clearedAny = false;
              while (curSib) {
                var nxtSib = curSib.nextSibling;
                if (curSib.nodeType === 3) {
                  var sTxt = curSib.nodeValue || '';
                  if (sTxt.trim().length > 0) {
                    var sEmo = extractEmojis(sTxt);
                    if (sEmo.length > 0) {
                      var fIdx = sTxt.indexOf(sEmo[0]);
                      if (fIdx > 0) {
                        curSib.nodeValue = sTxt.slice(fIdx);
                        clearedAny = true;
                      }
                      break;
                    }
                    curSib.nodeValue = '';
                    clearedAny = true;
                  }
                  curSib = nxtSib;
                  continue;
                }
                if (curSib.nodeType === 1) {
                  var stg = curSib.tagName.toLowerCase();
                  if (stg === 'svg' || stg === 'br' || stg === 'hr' || curSib.hasAttribute('data-cx-replaced-icon')) break;
                  if (isIconElement(curSib)) break;
                  if (/^(p|div|ul|ol|section|article|h1|h2|h3|h4|h5|h6|a|button)$/.test(stg)) break;
                  if (extractEmojis(curSib.textContent || '').length > 0) break;
                  curSib.setAttribute('data-cx-hidden', 'true');
                  curSib.style.setProperty('display', 'none', 'important');
                  clearedAny = true;
                  curSib = nxtSib;
                  continue;
                }
                break;
              }
              if (!clearedAny && dpParent) {
                var dpTxt = (dpParent.textContent || '').trim();
                if (dpTxt.length > 0 && dpTxt.length <= 160 && extractEmojis(dpTxt).length <= 1) {
                  dpParent.setAttribute('data-cx-hidden', 'true');
                  dpParent.style.setProperty('display', 'none', 'important');
                }
              }
            }
            if (selectedEl) {
              selectedEl.removeAttribute('data-cx-selected');
              selectedEl = null;
            }
            return;
          }

          if (typeof p.replaceIconEmoji === 'string') {
            // If already replaced once, NEVER re-measure getBoundingClientRect or recreate the span!
            // This keeps the emoji locked in the exact same position and exact same size forever.
            if (el.getAttribute('data-cx-replaced-icon') === 'true') {
              var savedSize = el.getAttribute('data-cx-icon-size');
              var savedFont = el.getAttribute('data-cx-icon-font');
              if (!savedSize) {
                // Auto-fix emojis that grew larger during an earlier session
                var parentPx = el.parentElement ? (parseFloat(window.getComputedStyle(el.parentElement).fontSize) || 18) : 18;
                var fixedPx = Math.max(12, Math.min(Math.round(parentPx), 40));
                savedSize = fixedPx + 'px';
                savedFont = Math.max(11, Math.round(fixedPx * 0.88)) + 'px';
                el.setAttribute('data-cx-icon-size', savedSize);
                el.setAttribute('data-cx-icon-font', savedFont);
              }
              el.style.setProperty('display', 'inline-flex', 'important');
              el.style.setProperty('align-items', 'center', 'important');
              el.style.setProperty('justify-content', 'center', 'important');
              el.style.setProperty('width', savedSize, 'important');
              el.style.setProperty('height', savedSize, 'important');
              el.style.setProperty('min-width', savedSize, 'important');
              el.style.setProperty('font-size', savedFont || savedSize, 'important');
              el.style.setProperty('line-height', '1', 'important');
              el.style.setProperty('vertical-align', 'middle', 'important');
              el.style.setProperty('font-style', 'normal', 'important');
              el.style.setProperty('flex-shrink', '0', 'important');
              el.style.setProperty('overflow', 'hidden', 'important');
              el.textContent = p.replaceIconEmoji;
              return;
            }

            var oldId = el.getAttribute('data-cx-id') || '';
            var pFontPx = el.parentElement ? (parseFloat(window.getComputedStyle(el.parentElement).fontSize) || 16) : 16;
            var hAttr = parseFloat(el.getAttribute('height') || '');
            var wAttr = parseFloat(el.getAttribute('width') || '');
            var rect = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
            var basePx = (!isNaN(hAttr) && hAttr >= 10 && hAttr <= 48)
              ? hAttr
              : (!isNaN(wAttr) && wAttr >= 10 && wAttr <= 48)
                ? wAttr
                : (rect && rect.height >= 10 && rect.height <= 40)
                  ? rect.height
                  : pFontPx;
            var clampedPx = Math.max(12, Math.min(Math.round(basePx), 40));
            var szStr = clampedPx + 'px';
            var fontStr = Math.max(11, Math.round(clampedPx * 0.88)) + 'px';

            var repSpan = document.createElement('span');
            if (oldId) repSpan.setAttribute('data-cx-id', oldId);
            repSpan.setAttribute('data-cx-replaced-icon', 'true');
            repSpan.setAttribute('data-cx-icon-size', szStr);
            repSpan.setAttribute('data-cx-icon-font', fontStr);
            var oldCls = typeof el.className === 'string' ? el.className : (el.getAttribute('class') || '');
            if (oldCls) repSpan.setAttribute('class', oldCls);
            repSpan.setAttribute(
              'style',
              'display:inline-flex!important;align-items:center!important;justify-content:center!important;' +
              'width:' + szStr + '!important;height:' + szStr + '!important;min-width:' + szStr + '!important;' +
              'font-size:' + fontStr + '!important;line-height:1!important;vertical-align:middle!important;' +
              'font-style:normal!important;flex-shrink:0!important;overflow:hidden!important;margin:0;padding:0;'
            );
            repSpan.textContent = p.replaceIconEmoji;
            el.replaceWith(repSpan);
            repSpan.setAttribute('data-cx-selected', 'true');
            selectedEl = repSpan;
            return;
          }

          if (typeof p.iconColor === 'string') {
            backupStyle(el);
            el.style.setProperty('color', p.iconColor, 'important');
            if (el.tagName && el.tagName.toLowerCase() === 'svg') {
              var sFill = (el.getAttribute('fill') || '').toLowerCase();
              var sStroke = (el.getAttribute('stroke') || '').toLowerCase();
              if (sFill && sFill !== 'none') el.style.setProperty('fill', p.iconColor, 'important');
              if (sStroke && sStroke !== 'none') el.style.setProperty('stroke', p.iconColor, 'important');
              var shapes = el.querySelectorAll('path, circle, rect, line, polyline, polygon, ellipse');
              for (var sh = 0; sh < shapes.length; sh++) {
                var shape = shapes[sh];
                var sf = (shape.getAttribute('fill') || '').toLowerCase();
                var ss = (shape.getAttribute('stroke') || '').toLowerCase();
                if (ss && ss !== 'none') {
                  shape.style.setProperty('stroke', p.iconColor, 'important');
                } else if (sf && sf !== 'none') {
                  shape.style.setProperty('fill', p.iconColor, 'important');
                } else if (!sFill || sFill !== 'none') {
                  shape.style.setProperty('fill', p.iconColor, 'important');
                } else if (sStroke && sStroke !== 'none') {
                  shape.style.setProperty('stroke', p.iconColor, 'important');
                }
              }
            }
            return;
          }

          function autoFitTextBox(target) {
            if (!target || !target.style) return;
            var tTag = target.tagName ? target.tagName.toLowerCase() : '';
            if (tTag === 'img' || tTag === 'svg' || target.hasAttribute('data-cx-replaced-icon') || isIconElement(target)) return;
            var csBefore = window.getComputedStyle(target);
            backupStyle(target);
            if (target.hasAttribute('data-cx-box-width')) {
              target.removeAttribute('data-cx-box-width');
              target.style.removeProperty('box-sizing');
            }
            target.setAttribute('data-cx-autofit', 'true');
            if (csBefore.display !== 'inline') {
              target.style.setProperty('width', 'fit-content', 'important');
              if (target.hasAttribute('data-cx-nowrap')) {
                target.style.setProperty('max-width', 'none', 'important');
              } else {
                target.style.setProperty('max-width', '100%', 'important');
                target.style.setProperty('min-width', '0', 'important');
              }
              var isBlockish = csBefore.display !== 'inline-block' && csBefore.display !== 'inline-flex' && csBefore.display !== 'inline-grid';
              if (isBlockish) {
                var isCentered = csBefore.textAlign === 'center' || (csBefore.display.indexOf('flex') !== -1 && csBefore.justifyContent === 'center');
                if (isCentered) {
                  target.setAttribute('data-cx-autofit-align', 'true');
                  target.style.setProperty('margin-left', 'auto', 'important');
                  target.style.setProperty('margin-right', 'auto', 'important');
                } else if (csBefore.textAlign === 'right' || csBefore.textAlign === 'end') {
                  target.setAttribute('data-cx-autofit-align', 'true');
                  target.style.setProperty('margin-left', 'auto', 'important');
                  target.style.setProperty('margin-right', '0', 'important');
                }
              }
            }
            if (selectedEl === target) positionHandles(target);
          }

          if (typeof p.removeWord === 'string' && p.removeWord.trim().length > 0) {
            var rwTarget = p.removeWord.trim();
            var rwNodes = collectTextNodes(el);
            for (var rwi = 0; rwi < rwNodes.length; rwi++) {
              var rwv = rwNodes[rwi].nodeValue || '';
              if (rwv.indexOf(rwTarget) !== -1) {
                var nextRwv = rwv.split(rwTarget).join('').replace(/ {2,}/g, ' ');
                if (nextRwv.trim() === '') nextRwv = '';
                rwNodes[rwi].nodeValue = nextRwv;
              }
            }
            autoFitTextBox(el);
          } else if (p.replaceEmoji && typeof p.replaceEmoji.from === 'string' && typeof p.replaceEmoji.to === 'string') {
            var eNodes = collectTextNodes(el);
            for (var ei = 0; ei < eNodes.length; ei++) {
              var ev = eNodes[ei].nodeValue || '';
              if (ev.indexOf(p.replaceEmoji.from) !== -1) {
                var nextEv = ev.split(p.replaceEmoji.from).join(p.replaceEmoji.to);
                if (!p.replaceEmoji.to) {
                  nextEv = nextEv.replace(/ {2,}/g, ' ');
                  if (nextEv.trim() === '') nextEv = '';
                }
                eNodes[ei].nodeValue = nextEv;
              }
            }
            autoFitTextBox(el);
          } else if (typeof p.segmentIndex === 'number' && typeof p.segmentText === 'string') {
            var segNodes = collectTextNodes(el);
            if (segNodes[p.segmentIndex]) {
              segNodes[p.segmentIndex].nodeValue = p.segmentText;
            }
            autoFitTextBox(el);
          } else if (typeof p.text === 'string') {
            replaceTextPreservingDom(el, p.text);
            autoFitTextBox(el);
          }

          if (typeof p.href === 'string') {
            writePreviewHref(el, p.href);
          }

          if (typeof p.src === 'string' && el.tagName.toLowerCase() === 'img') {
            el.setAttribute('src', p.src);
            el.removeAttribute('srcset');
            el.removeAttribute('data-src');
            el.removeAttribute('data-lazy-src');
          }

          if (typeof p.alt === 'string' && el.tagName.toLowerCase() === 'img') {
            el.setAttribute('alt', p.alt);
          }

          if (typeof p.videoUrl === 'string') {
            var parsedPU = parseVideoUrlInBridge(p.videoUrl);
            if (parsedPU) {
              el.setAttribute('data-cx-video-box', 'true');
              el.setAttribute('data-cx-video-url', parsedPU.originalUrl);
              el.setAttribute('data-cx-video-embed', parsedPU.embedUrl);
              el.setAttribute('data-cx-video-type', parsedPU.provider);
              if (parsedPU.id) el.setAttribute('data-cx-video-id', parsedPU.id);
              else el.removeAttribute('data-cx-video-id');
              if (el.hasAttribute('data-settings')) {
                try {
                  var vcfg = JSON.parse(el.getAttribute('data-settings') || '{}');
                  if (parsedPU.provider === 'vimeo') { vcfg.video_type = 'vimeo'; vcfg.vimeo_url = parsedPU.originalUrl; delete vcfg.youtube_url; }
                  else if (parsedPU.provider === 'direct') { vcfg.video_type = 'hosted'; }
                  else { vcfg.video_type = 'youtube'; vcfg.youtube_url = parsedPU.originalUrl; }
                  el.setAttribute('data-settings', JSON.stringify(vcfg));
                } catch (err) {}
              }
              if (el.tagName.toLowerCase() === 'video') {
                el.setAttribute('src', parsedPU.originalUrl);
                el.removeAttribute('data-src');
                el.removeAttribute('data-lazy-src');
                var vSources = el.querySelectorAll('source');
                for (var vsi = 0; vsi < vSources.length; vsi++) {
                  vSources[vsi].setAttribute('src', parsedPU.originalUrl);
                  vSources[vsi].removeAttribute('data-src');
                }
                if (typeof el.load === 'function') { try { el.load(); } catch (err) {} }
              } else {
                var iv = el.querySelector('video');
                if (iv) {
                  iv.setAttribute('src', parsedPU.originalUrl);
                  iv.removeAttribute('data-src');
                  iv.removeAttribute('data-lazy-src');
                  var ivSources = iv.querySelectorAll('source');
                  for (var ivsi = 0; ivsi < ivSources.length; ivsi++) {
                    ivSources[ivsi].setAttribute('src', parsedPU.originalUrl);
                    ivSources[ivsi].removeAttribute('data-src');
                  }
                  if (typeof iv.load === 'function') { try { iv.load(); } catch (err) {} }
                }
                var ifr = el.tagName.toLowerCase() === 'iframe' ? el : el.querySelector('iframe');
                if (ifr && parsedPU.provider !== 'direct') {
                  ifr.setAttribute('src', parsedPU.embedUrl);
                  ifr.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
                }
              }
              ensureVideoShield(el);
              if (parsedPU.thumbUrl && typeof p.videoThumb !== 'string' && el.getAttribute('data-cx-video-custom-thumb') !== 'true') {
                el.setAttribute('data-cx-video-thumb', parsedPU.thumbUrl);
                var ovEl = el.querySelector('.elementor-custom-embed-image-overlay');
                if (ovEl) {
                  ovEl.style.setProperty('background-image', 'url("' + parsedPU.thumbUrl + '")');
                  ovEl.style.setProperty('background-size', 'cover');
                  ovEl.style.setProperty('background-position', 'center');
                }
              }
            }
          }

          if (typeof p.videoThumb === 'string') {
            var vtClean = p.videoThumb.trim();
            var ovT = el.querySelector('.elementor-custom-embed-image-overlay');
            if (vtClean && /^https?:\\/\\//i.test(vtClean)) {
              el.setAttribute('data-cx-video-thumb', vtClean);
              el.setAttribute('data-cx-video-custom-thumb', 'true');
              if (ovT) {
                ovT.style.setProperty('background-image', 'url("' + vtClean + '")');
                ovT.style.setProperty('background-size', 'cover');
                ovT.style.setProperty('background-position', 'center');
              } else if (el.tagName.toLowerCase() === 'video') {
                el.setAttribute('poster', vtClean);
              }
            } else {
              el.removeAttribute('data-cx-video-custom-thumb');
              var fbP = parseVideoUrlInBridge(el.getAttribute('data-cx-video-url') || el.getAttribute('data-cx-video-embed') || '');
              if (fbP && fbP.thumbUrl) {
                el.setAttribute('data-cx-video-thumb', fbP.thumbUrl);
                if (ovT) ovT.style.setProperty('background-image', 'url("' + fbP.thumbUrl + '")');
              }
            }
          }

          if (typeof p.videoRatio === 'string' && /^\\d+\\s*\\/\\s*\\d+$/.test(p.videoRatio.trim())) {
            var rStr = p.videoRatio.trim();
            backupStyle(el);
            el.setAttribute('data-cx-video-ratio', rStr);
            var rw = el.querySelector('.elementor-wrapper');
            var ro = el.querySelector('.elementor-custom-embed-image-overlay');
            var rf = el.tagName.toLowerCase() === 'iframe' ? el : el.querySelector('iframe, video');
            if (rw) {
              var rParts = rStr.split('/');
              var rA = parseFloat(rParts[0]); var rB = parseFloat(rParts[1]);
              if (rA > 0 && rB > 0) rw.style.setProperty('--video-aspect-ratio', String(rA / rB));
              rw.style.setProperty('aspect-ratio', rStr, 'important');
            }
            if (ro) { ro.style.setProperty('aspect-ratio', rStr, 'important'); ro.style.setProperty('height', 'auto', 'important'); }
            if (rf) { rf.style.setProperty('aspect-ratio', rStr, 'important'); rf.style.setProperty('height', 'auto', 'important'); }
            if (!rw && !ro && !rf) el.style.setProperty('aspect-ratio', rStr, 'important');
            if (selectedEl === el) positionHandles(el);
          }

          if (typeof p.videoWidth === 'number') {
            var vwPx = Math.max(120, Math.min(2400, Math.round(p.videoWidth)));
            backupStyle(el);
            el.setAttribute('data-cx-box-width', String(vwPx));
            el.style.setProperty('width', vwPx + 'px', 'important');
            el.style.setProperty('max-width', 'none', 'important');
            el.style.setProperty('--container-widget-width', vwPx + 'px');
            el.style.setProperty('min-width', '0', 'important');
            unclipAncestorsForElement(el, true);
            if (selectedEl === el) positionHandles(el);
          }

          if (typeof p.color === 'string') {
            applyTextColorToNode(el, p.color);
          }

          if (typeof p.bgColor === 'string') {
            backupStyle(el);
            if (!p.bgColor) {
              el.style.removeProperty('background-color');
              el.style.removeProperty('background');
            } else {
              el.style.setProperty('background-color', p.bgColor, 'important');
            }
          }

          if (p.clearTextShadow) {
            backupStyle(el);
            el.style.setProperty('text-shadow', 'none', 'important');
            var shadowKids = el.querySelectorAll('span, strong, b, em, i, mark, font, small, a');
            for (var s = 0; s < shadowKids.length; s++) {
              backupStyle(shadowKids[s]);
              shadowKids[s].style.setProperty('text-shadow', 'none', 'important');
            }
          }

          if (p.resetTransform) {
            var hadBW = el.hasAttribute('data-cx-box-width');
            var hadBP = el.hasAttribute('data-cx-box-pad');
            var hadNW = el.hasAttribute('data-cx-nowrap');
            var hadAF = el.hasAttribute('data-cx-autofit');
            var hadAFA = el.hasAttribute('data-cx-autofit-align');
            var isImgEl = el.tagName && el.tagName.toLowerCase() === 'img';
            var isVidEl = isVideoElement(el);
            var hadVR = el.hasAttribute('data-cx-video-ratio');
            el.removeAttribute('data-cx-offset-x');
            el.removeAttribute('data-cx-offset-y');
            el.removeAttribute('data-cx-font-size');
            el.removeAttribute('data-cx-box-width');
            el.removeAttribute('data-cx-box-pad');
            el.removeAttribute('data-cx-nowrap');
            el.removeAttribute('data-cx-autofit');
            el.removeAttribute('data-cx-autofit-align');
            el.removeAttribute('data-cx-icon-size');
            el.removeAttribute('data-cx-icon-font');
            el.removeAttribute('data-cx-video-ratio');
            el.style.removeProperty('translate');
            el.style.removeProperty('font-size');
            if (hadBW || hadAF) {
              el.style.removeProperty('width');
              el.style.removeProperty('max-width');
              el.style.removeProperty('box-sizing');
              if (hadAF && !hadNW) {
                el.style.removeProperty('min-width');
              }
              if (hadAFA) {
                el.style.removeProperty('margin-left');
                el.style.removeProperty('margin-right');
              }
              if (isImgEl) {
                el.style.removeProperty('height');
                el.style.removeProperty('max-height');
                el.style.removeProperty('min-width');
              }
              if (isVidEl) {
                el.style.removeProperty('--container-widget-width');
                el.style.removeProperty('min-width');
              }
            }
            if (hadVR && isVidEl) {
              el.style.removeProperty('aspect-ratio');
              var rWrap = el.querySelector('.elementor-wrapper');
              var rOv = el.querySelector('.elementor-custom-embed-image-overlay');
              var rFrame = el.tagName && el.tagName.toLowerCase() === 'iframe' ? el : el.querySelector('iframe, video');
              if (rWrap) {
                rWrap.style.removeProperty('--video-aspect-ratio');
                rWrap.style.removeProperty('aspect-ratio');
              }
              if (rOv) {
                rOv.style.removeProperty('aspect-ratio');
                rOv.style.removeProperty('height');
              }
              if (rFrame) {
                rFrame.style.removeProperty('aspect-ratio');
                rFrame.style.removeProperty('height');
              }
            }
            if (hadBP) {
              el.style.removeProperty('padding');
            }
            if (hadNW) {
              el.style.removeProperty('white-space');
              el.style.removeProperty('min-width');
              if (!hadBW && !hadAF) {
                el.style.removeProperty('max-width');
              }
            }
            if (el.tagName.toLowerCase() === 'svg' || el.hasAttribute('data-cx-replaced-icon')) {
              el.style.removeProperty('width');
              el.style.removeProperty('height');
              el.style.removeProperty('min-width');
            }
            unliftElement(el);
            if (selectedEl === el) positionHandles(el);
            return;
          }

          if (typeof p.fontSize === 'number') {
            var fsPx = Math.max(8, Math.min(140, Math.round(p.fontSize)));
            backupStyle(el);
            el.setAttribute('data-cx-font-size', String(fsPx));
            el.style.setProperty('font-size', fsPx + 'px', 'important');
            if (selectedEl === el) positionHandles(el);
          }

          if (typeof p.boxWidth === 'number') {
            var bwPx = Math.max(24, Math.min(2400, Math.round(p.boxWidth)));
            backupStyle(el);
            el.removeAttribute('data-cx-autofit');
            el.removeAttribute('data-cx-autofit-align');
            el.setAttribute('data-cx-box-width', String(bwPx));
            if (el.tagName && el.tagName.toLowerCase() === 'img') {
              el.style.setProperty('width', bwPx + 'px', 'important');
              el.style.setProperty('height', 'auto', 'important');
              el.style.setProperty('max-width', 'none', 'important');
              el.style.setProperty('max-height', 'none', 'important');
              el.style.setProperty('min-width', '0', 'important');
              unclipAncestorsForElement(el, true);
            } else {
              el.style.setProperty('box-sizing', 'border-box', 'important');
              el.style.setProperty('width', bwPx + 'px', 'important');
              el.style.setProperty('max-width', 'none', 'important');
            }
            if (selectedEl === el) positionHandles(el);
          }

          if (typeof p.boxPadding === 'string' && p.boxPadding.trim()) {
            backupStyle(el);
            el.setAttribute('data-cx-box-pad', p.boxPadding.trim());
            el.style.setProperty('padding', p.boxPadding.trim(), 'important');
            if (selectedEl === el) positionHandles(el);
          }

          if (typeof p.singleLine === 'boolean') {
            backupStyle(el);
            if (p.singleLine) {
              el.setAttribute('data-cx-nowrap', 'true');
              el.style.setProperty('white-space', 'nowrap', 'important');
              el.style.setProperty('min-width', 'max-content', 'important');
              el.style.setProperty('max-width', 'none', 'important');
            } else {
              el.removeAttribute('data-cx-nowrap');
              el.style.removeProperty('white-space');
              el.style.removeProperty('min-width');
              if (!el.hasAttribute('data-cx-box-width')) {
                el.style.removeProperty('max-width');
              }
            }
            if (selectedEl === el) positionHandles(el);
          }

          if (typeof p.iconSize === 'number') {
            var icPx = Math.max(10, Math.min(160, Math.round(p.iconSize)));
            var icFontPx = Math.max(10, Math.round(icPx * 0.88));
            backupStyle(el);
            el.setAttribute('data-cx-icon-size', icPx + 'px');
            el.setAttribute('data-cx-icon-font', icFontPx + 'px');
            el.style.setProperty('width', icPx + 'px', 'important');
            el.style.setProperty('height', icPx + 'px', 'important');
            el.style.setProperty('min-width', icPx + 'px', 'important');
            el.style.setProperty('font-size', icFontPx + 'px', 'important');
            if (el.hasAttribute('data-cx-replaced-icon')) {
              el.style.setProperty('display', 'inline-flex', 'important');
              el.style.setProperty('align-items', 'center', 'important');
              el.style.setProperty('justify-content', 'center', 'important');
              el.style.setProperty('line-height', '1', 'important');
              el.style.setProperty('overflow', 'hidden', 'important');
            }
            if (selectedEl === el) positionHandles(el);
          }

          if (typeof p.offsetX === 'number' || typeof p.offsetY === 'number') {
            var prevOff = readOffset(el);
            var nOx = typeof p.offsetX === 'number' ? p.offsetX : prevOff.x;
            var nOy = typeof p.offsetY === 'number' ? p.offsetY : prevOff.y;
            backupStyle(el);
            applyDragVisual(el, nOx, nOy);
          }

          if (typeof p.hidden === 'boolean') {
            if (p.hidden) {
              el.setAttribute('data-cx-hidden', 'true');
              el.style.setProperty('display', 'none', 'important');
              if (selectedEl === el) {
                el.removeAttribute('data-cx-selected');
                selectedEl = null;
                hideHandles();
              }
            } else {
              el.removeAttribute('data-cx-hidden');
              el.style.removeProperty('display');
            }
          }
        }

        if (msg.type === 'cx:bulkHref' && Array.isArray(msg.ids) && typeof msg.href === 'string') {
          for (var j = 0; j < msg.ids.length; j++) {
            var id = msg.ids[j];
            if (!isSafeId(id)) continue;
            var btn = document.querySelector('[data-cx-id="' + id + '"]');
            if (!btn) continue;
            if (btn.hasAttribute('aria-controls') || btn.hasAttribute('data-radix-collection-item') || btn.hasAttribute('aria-expanded')) continue;
            writePreviewHref(btn, msg.href);
          }
        }

        if (msg.type === 'cx:findReplace' && typeof msg.from === 'string' && typeof msg.to === 'string' && msg.from.length > 0) {
          var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          var n = walker.nextNode();
          while (n) {
            var parentTag = n.parentElement ? n.parentElement.tagName.toLowerCase() : '';
            if (parentTag !== 'style' && parentTag !== 'script' && n.nodeValue && n.nodeValue.indexOf(msg.from) !== -1) {
              n.nodeValue = n.nodeValue.split(msg.from).join(msg.to);
            }
            n = walker.nextNode();
          }
          var linkNodes = document.querySelectorAll('a[data-cx-preview-href], a[href], img[src], button[data-href]');
          for (var m = 0; m < linkNodes.length; m++) {
            var node = linkNodes[m];
            ['data-cx-preview-href', 'href', 'src', 'data-href'].forEach(function (attr) {
              var val = node.getAttribute(attr);
              if (val && val.indexOf(msg.from) !== -1) {
                if (attr === 'href' && node.tagName.toLowerCase() === 'a') {
                  writePreviewHref(node, val.split(msg.from).join(msg.to));
                } else {
                  node.setAttribute(attr, val.split(msg.from).join(msg.to));
                }
              }
            });
          }
        }

        if (msg.type === 'cx:restoreHtml' && typeof msg.html === 'string') {
          var savedScrollY = window.scrollY || document.documentElement.scrollTop || 0;
          var keepId = isSafeId(msg.selectedId) ? msg.selectedId : (selectedEl ? selectedEl.getAttribute('data-cx-id') : null);
          var parser = new DOMParser();
          var parsedDoc = parser.parseFromString(msg.html, 'text/html');
          if (parsedDoc && parsedDoc.body) {
            var badScripts = parsedDoc.body.querySelectorAll('script');
            for (var bs = 0; bs < badScripts.length; bs++) {
              badScripts[bs].remove();
            }
            document.body.innerHTML = parsedDoc.body.innerHTML;
            if (parsedDoc.body.className !== undefined) {
              document.body.className = parsedDoc.body.className;
            }
            document.body.setAttribute('data-cx-mode', mode);
            fixElementorLazyloadAndVideos();
            neutralizeLinks(document.body);
            ensureIconAndEmojiIds();
            unclipAllMovedElements();
            mountBridgeUi();
            tooltip.style.display = 'none';
            hideHandles();
            hoveredEl = null;
            selectedEl = null;

            if (mode === 'visual' && keepId && isSafeId(keepId)) {
              var restoredTarget = document.querySelector('[data-cx-id="' + keepId + '"]');
              if (restoredTarget) {
                selectedEl = restoredTarget;
                selectedEl.setAttribute('data-cx-selected', 'true');
                positionHandles(selectedEl);
                window.parent.postMessage({
                  type: 'cx:select',
                  payload: buildSelectPayload(restoredTarget)
                }, '*');
              }
            }

            window.scrollTo({ top: savedScrollY, behavior: 'auto' });
          }
        }
      });
    })();
  </script>`;

  if (/<\/head>/i.test(html)) {
    html = html.replace(/<\/head>/i, `${bridgeStyle}\n</head>`);
  } else {
    html = `${bridgeStyle}\n${html}`;
  }

  if (/<\/body>/i.test(html)) {
    html = html.replace(/<\/body>/i, `${bridgeScript}\n</body>`);
  } else {
    html = `${html}\n${bridgeScript}`;
  }

  return html;
}
