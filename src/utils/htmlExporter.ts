import JSZip from 'jszip';
import { ClonedPage, DeviceMode, PageElement } from '../types';
import { sanitizeHref, slugifyFilename } from './url';
import { cleanLiveHtmlForExport } from './liveHtml';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function renderElementHtml(el: PageElement): string {
  if (el.hidden) return '';
  const colorStyle = el.textColor ? `color: ${el.textColor};` : '';

  switch (el.kind) {
    case 'kicker':
      return `<p class="cx-kicker" style="${colorStyle}">${escapeHtml(el.content)}</p>`;
    case 'heading':
      return `<h2 class="cx-heading" style="${colorStyle}">${escapeHtml(el.content)}</h2>`;
    case 'subheading':
      return `<p class="cx-subheading" style="${colorStyle}">${escapeHtml(el.content)}</p>`;
    case 'price':
      return `<p class="cx-price" style="${colorStyle}">${escapeHtml(el.content)}</p>`;
    case 'bullet':
      return `<li class="cx-bullet" style="${colorStyle}"><span class="cx-check">&#10003;</span><span>${escapeHtml(el.content)}</span></li>`;
    case 'button': {
      const href = escapeHtml(sanitizeHref(el.href || '#'));
      const bgStyle = el.bgColor ? `background-color: ${el.bgColor};` : 'background-color: #0A0A0A;';
      const btnTextStyle = el.textColor ? `color: ${el.textColor};` : 'color: #FFFFFF;';
      return `<a class="cx-btn" href="${href}" target="_blank" rel="noopener noreferrer" style="${bgStyle} ${btnTextStyle}">${escapeHtml(el.content)}</a>`;
    }
    case 'image':
      if (!el.imageUrl) return '';
      return `<div class="cx-media"><img src="${escapeHtml(el.imageUrl)}" alt="${escapeHtml(el.imageAlt || el.label)}" /></div>`;
    default:
      return `<p class="cx-text" style="${colorStyle}">${escapeHtml(el.content)}</p>`;
  }
}

export function generateStylesCss(): string {
  return `*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
body {
  font-family: "DM Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  line-height: 1.6;
  color: #0A0A0A;
  background: #FFFFFF;
}
.cx-section { padding: 56px 24px; }
.cx-section-topbar { padding: 12px 24px; text-align: center; font-size: 13px; font-weight: 500; }
.cx-section-footer { padding: 32px 24px; text-align: center; font-size: 13px; }
.cx-container { max-width: 820px; margin: 0 auto; text-align: center; }
.cx-kicker { font-size: 12px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; margin-bottom: 12px; }
.cx-heading { font-family: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif; font-size: clamp(28px, 4vw, 42px); font-weight: 800; line-height: 1.15; letter-spacing: -0.025em; margin-bottom: 16px; }
.cx-subheading { font-size: 17px; line-height: 1.6; max-width: 640px; margin: 0 auto 28px; }
.cx-text { font-size: 15px; max-width: 620px; margin: 0 auto 14px; }
.cx-price { font-family: "Plus Jakarta Sans", sans-serif; font-size: clamp(32px, 5vw, 48px); font-weight: 800; letter-spacing: -0.03em; margin: 16px 0 8px; }
.cx-bullets { list-style: none; max-width: 560px; margin: 24px auto; text-align: left; display: grid; gap: 12px; }
.cx-bullet { display: flex; gap: 12px; align-items: flex-start; padding: 14px 16px; border: 1px solid #E5E5E5; border-radius: 10px; background: #FFFFFF; font-size: 15px; }
.cx-check { font-weight: 700; flex-shrink: 0; }
.cx-btn { display: inline-flex; align-items: center; justify-content: center; padding: 16px 32px; border-radius: 10px; font-weight: 700; font-size: 15px; text-decoration: none; margin-top: 20px; transition: opacity 0.2s ease, transform 0.2s ease; }
.cx-btn:hover { opacity: 0.9; transform: translateY(-1px); }
.cx-media { margin: 28px auto 8px; max-width: 680px; border-radius: 12px; overflow: hidden; border: 1px solid #E5E5E5; }
.cx-media img { width: 100%; height: auto; display: block; object-fit: cover; }
@media (max-width: 640px) { .cx-section { padding: 40px 18px; } .cx-btn { width: 100%; padding: 15px 20px; } }`;
}

export function generateStandaloneHtml(
  page: ClonedPage,
  inlineCss = true,
  deviceMode: DeviceMode = 'desktop',
): string {
  if (deviceMode === 'mobile') {
    if (page.mobileCustomHtmlOverride) {
      return cleanLiveHtmlForExport(page.mobileCustomHtmlOverride);
    }
    if (page.mode === 'live' && page.mobileRawHtml) {
      return cleanLiveHtmlForExport(page.mobileRawHtml);
    }
  } else {
    if (page.customHtmlOverride) {
      return cleanLiveHtmlForExport(page.customHtmlOverride);
    }
    if (page.mode === 'live' && page.rawHtml) {
      return cleanLiveHtmlForExport(page.rawHtml);
    }
  }

  const activeSections =
    deviceMode === 'mobile' && page.mobileSections ? page.mobileSections : page.sections;
  const activeElements =
    deviceMode === 'mobile' && page.mobileElements ? page.mobileElements : page.elements;

  const sectionsHtml = activeSections
    .filter((s) => !s.hidden)
    .map((section) => {
      const els = activeElements.filter((el) => el.sectionId === section.id && !el.hidden);
      const nonBullets = els.filter((el) => el.kind !== 'bullet');
      const bullets = els.filter((el) => el.kind === 'bullet');

      const sectionClass =
        section.kind === 'topbar'
          ? 'cx-section-topbar'
          : section.kind === 'footer'
            ? 'cx-section-footer'
            : 'cx-section';

      const bodyParts: string[] = [];
      let bulletsInserted = false;

      for (const el of nonBullets) {
        if ((el.kind === 'button' || el.kind === 'price') && bullets.length > 0 && !bulletsInserted) {
          bodyParts.push(`<ul class="cx-bullets">${bullets.map(renderElementHtml).join('')}</ul>`);
          bulletsInserted = true;
        }
        bodyParts.push(renderElementHtml(el));
      }

      if (bullets.length > 0 && !bulletsInserted) {
        bodyParts.push(`<ul class="cx-bullets">${bullets.map(renderElementHtml).join('')}</ul>`);
      }

      return `  <section class="${sectionClass}" style="background-color: ${section.bgColor}; color: ${section.textColor};">
    <div class="cx-container">
      ${bodyParts.join('\n      ')}
    </div>
  </section>`;
    })
    .join('\n');

  const styleBlock = inlineCss
    ? `<style>\n${generateStylesCss()}\n  </style>`
    : `<link rel="stylesheet" href="styles.css" />`;

  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(page.title)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;700&family=Plus+Jakarta+Sans:wght@600;700;800&display=swap" rel="stylesheet" />
  ${styleBlock}
</head>
<body>
${sectionsHtml}
</body>
</html>`;
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function extensionFromMime(mime: string, fallbackUrl = ''): string {
  const lower = mime.toLowerCase();
  if (lower.includes('png')) return 'png';
  if (lower.includes('webp')) return 'webp';
  if (lower.includes('gif')) return 'gif';
  if (lower.includes('avif')) return 'avif';
  if (lower.includes('svg')) return 'svg';
  if (lower.includes('jpeg') || lower.includes('jpg')) return 'jpg';
  const match = fallbackUrl.match(/\.(png|jpg|jpeg|webp|gif|avif|svg)(?:$|\?)/i);
  return match ? match[1].toLowerCase() : 'jpg';
}

function dataUrlToBlob(dataUrl: string): { blob: Blob; ext: string } | null {
  const match = dataUrl.match(/^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i);
  if (!match) return null;
  const mime = match[1];
  const binary = atob(match[2]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return { blob: new Blob([bytes], { type: mime }), ext: extensionFromMime(mime) };
}

async function bundleLiveAssetsIntoZip(html: string, zip: JSZip): Promise<{ html: string; assetCount: number }> {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const imgs = Array.from(doc.querySelectorAll('img[src]'));
  const assetsFolder = zip.folder('assets');
  let assetCount = 0;
  const cache = new Map<string, string>();

  // Cap downloads to keep export snappy
  const uniqueSources = Array.from(new Set(imgs.map((img) => img.getAttribute('src') || '').filter(Boolean))).slice(0, 20);

  await Promise.all(
    uniqueSources.map(async (src, idx) => {
      if (src.startsWith('data:image/')) {
        const parsed = dataUrlToBlob(src);
        if (parsed && assetsFolder) {
          const filename = `imagem-upload-${idx + 1}.${parsed.ext}`;
          assetsFolder.file(filename, parsed.blob);
          cache.set(src, `assets/${filename}`);
          assetCount += 1;
        }
        return;
      }

      if (!/^https?:\/\//i.test(src)) return;

      try {
        const res = await fetch(`/api/proxy-asset?url=${encodeURIComponent(src)}`);
        if (!res.ok) return;
        const mime = res.headers.get('content-type') || '';
        if (!mime.startsWith('image/')) return;
        const blob = await res.blob();
        if (blob.size > 0 && blob.size <= 5 * 1024 * 1024 && assetsFolder) {
          const ext = extensionFromMime(mime, src);
          const filename = `imagem-${idx + 1}.${ext}`;
          assetsFolder.file(filename, blob);
          cache.set(src, `assets/${filename}`);
          assetCount += 1;
        }
      } catch {
        // Keep original absolute URL if asset cannot be bundled
      }
    }),
  );

  imgs.forEach((img) => {
    const src = img.getAttribute('src') || '';
    const localPath = cache.get(src);
    if (localPath) {
      img.setAttribute('src', localPath);
      img.removeAttribute('srcset');
    }
  });

  return {
    html: `<!doctype html>\n${doc.documentElement.outerHTML}`,
    assetCount,
  };
}

function injectDeviceRedirectScript(html: string, target: 'mobile' | 'desktop'): string {
  const script =
    target === 'mobile'
      ? `<script>(function(){try{var p=new URLSearchParams(location.search);if(p.get('view')==='desktop')return;if(p.get('view')==='mobile'||window.matchMedia('(max-width:767px)').matches){location.replace('mobile.html'+location.search+location.hash);}}catch(e){}})();</script>`
      : `<script>(function(){try{var p=new URLSearchParams(location.search);if(p.get('view')==='mobile')return;if(p.get('view')==='desktop'||!window.matchMedia('(max-width:767px)').matches){location.replace('index.html'+location.search+location.hash);}}catch(e){}})();</script>`;
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head([^>]*)>/i, `<head$1>\n  ${script}`);
  }
  return `${script}\n${html}`;
}

export function downloadHtmlFile(page: ClonedPage, deviceMode: DeviceMode = 'desktop') {
  const html = generateStandaloneHtml(page, true, deviceMode);
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const suffix = deviceMode === 'mobile' ? '-mobile' : '';
  triggerDownload(blob, `${slugifyFilename(page.domain)}${suffix}.html`);
}

export async function downloadZipPackage(page: ClonedPage) {
  const zip = new JSZip();
  const folderName = slugifyFilename(page.domain);
  const hasSeparateMobile = Boolean(
    page.mobileEdited &&
      (page.mobileRawHtml ||
        page.mobileCustomHtmlOverride ||
        page.mobileElements ||
        page.mobileSections),
  );

  let htmlContent: string;
  let bundledAssets = 0;

  if (page.mode === 'live' || page.customHtmlOverride || page.mobileCustomHtmlOverride) {
    const desktopCleaned = generateStandaloneHtml(page, true, 'desktop');
    const desktopBundled = await bundleLiveAssetsIntoZip(desktopCleaned, zip);
    htmlContent = hasSeparateMobile
      ? injectDeviceRedirectScript(desktopBundled.html, 'mobile')
      : desktopBundled.html;
    bundledAssets = desktopBundled.assetCount;
    zip.file('index.html', htmlContent);

    if (hasSeparateMobile) {
      const mobileCleaned = generateStandaloneHtml(page, true, 'mobile');
      const mobileBundled = await bundleLiveAssetsIntoZip(mobileCleaned, zip);
      bundledAssets = Math.max(bundledAssets, mobileBundled.assetCount);
      zip.file('mobile.html', injectDeviceRedirectScript(mobileBundled.html, 'desktop'));
    }
  } else {
    const desktopHtml = generateStandaloneHtml(page, false, 'desktop');
    zip.file('index.html', hasSeparateMobile ? injectDeviceRedirectScript(desktopHtml, 'mobile') : desktopHtml);
    if (hasSeparateMobile) {
      const mobileHtml = generateStandaloneHtml(page, false, 'mobile');
      zip.file('mobile.html', injectDeviceRedirectScript(mobileHtml, 'desktop'));
    }
    zip.file('styles.css', generateStylesCss());
  }

  const checkoutSummary =
    page.mode === 'live'
      ? (page.buttons || [])
          .filter((b) => b.isCheckout)
          .map((b) => `- [${b.provider}] "${b.text}": ${b.href}`)
          .join('\n')
      : page.elements
          .filter((el) => el.isCheckout && !el.hidden)
          .map((el) => `- ${el.label} ("${el.content}"): ${el.href || '#'}`)
          .join('\n');

  const readme = `ClonerX — Pacote Pronto para Seu Domínio
========================================
Página: ${page.title}
Origem: ${page.finalUrl || page.sourceUrl}
Exportado em: ${new Date().toLocaleString('pt-BR')}
Imagens empacotadas em /assets: ${bundledAssets}
Versão mobile separada: ${hasSeparateMobile ? 'Sim (mobile.html com troca automática no celular)' : 'Não'}

Como publicar no seu domínio próprio:
1. Extraia este arquivo ZIP.
2. Envie o index.html ${hasSeparateMobile ? ', mobile.html ' : ''}${bundledAssets > 0 ? 'e a pasta assets/ ' : ''}${page.mode !== 'live' && !page.customHtmlOverride ? 'e styles.css ' : ''}para a pasta pública da sua hospedagem (public_html no cPanel/Hostinger, ou faça deploy direto na Vercel / Netlify / Cloudflare Pages).
3. Aponte seu domínio e teste todos os botões de checkout no computador e no celular antes de ativar campanhas.

Links de checkout configurados:
${checkoutSummary || '- Confira os links diretamente no index.html.'}
`;

  zip.file('README.txt', readme);

  const blob = await zip.generateAsync({ type: 'blob' });
  triggerDownload(blob, `${folderName}-clonerx.zip`);
}
