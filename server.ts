import express from 'express';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cheerio from 'cheerio';
import { chromium } from 'playwright-core';
import type { DecodedIdToken } from 'firebase-admin/auth';
import {
  canCreateMoreProjects,
  getPlanDefinition,
  getPlanDisplayName,
  getRequiredPlanForFeature,
  hasPlanFeature,
  normalizePlanId,
  PLAN_ORDER,
  PlanFeatureKey,
  PlanId,
  PlanStatus,
  PLANS,
  resolveEffectivePlan,
} from './src/shared/plans.ts';
import { getAdminFirebase, FIRESTORE_DOCS_BASE } from './server/adminStore.ts';
import { registerAdminRoutes } from './server/adminRoutes.ts';
import { PRIMARY_ADMIN_EMAIL, PRIMARY_ADMIN_UID } from './src/shared/admin.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const { auth: firebaseAdminAuth } = getAdminFirebase();

// In-memory daily clone quota tracker per authenticated uid
const dailyCloneCounts = new Map<string, { day: string; count: number }>();

function getTodayUtcKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function getDailyClonesUsed(uid: string): number {
  const day = getTodayUtcKey();
  const entry = dailyCloneCounts.get(uid);
  if (!entry || entry.day !== day) return 0;
  return entry.count;
}

function incrementDailyClones(uid: string): number {
  const day = getTodayUtcKey();
  const current = getDailyClonesUsed(uid);
  const next = current + 1;
  dailyCloneCounts.set(uid, { day, count: next });
  return next;
}

function extractBearerToken(req: express.Request): string | null {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}

interface VerifiedAuthContext {
  token: string;
  decoded: DecodedIdToken;
}

async function verifyFirebaseRequest(req: express.Request): Promise<VerifiedAuthContext | null> {
  const token = extractBearerToken(req);
  if (!token) return null;
  try {
    const decoded = await firebaseAdminAuth.verifyIdToken(token);
    return { token, decoded };
  } catch {
    return null;
  }
}

interface FirestoreRestValue {
  stringValue?: string;
  timestampValue?: string;
  integerValue?: string;
}

interface FirestoreRestDoc {
  fields?: Record<string, FirestoreRestValue>;
}

function parseFirestoreTimestampMs(value?: FirestoreRestValue): number | null {
  const raw = value?.timestampValue || value?.stringValue;
  if (!raw) return null;
  const ms = Date.parse(raw);
  return Number.isNaN(ms) ? null : ms;
}

interface AuthoritativeEntitlement {
  plan: PlanId;
  status: PlanStatus;
  expired: boolean;
  projectCount: number;
  subscriptionsEnabled: boolean;
  customMaxProjects: number | null;
}

async function fetchSubscriptionsEnabledFlag(idToken?: string): Promise<boolean> {
  try {
    const { hasServiceAccount, db } = getAdminFirebase();
    if (hasServiceAccount && db) {
      const snap = await db.doc('platform_settings/general').get();
      return Boolean(snap.exists && snap.data()?.subscriptionsEnabled === true);
    }
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (idToken) headers.Authorization = `Bearer ${idToken}`;
    const res = await fetch(`${FIRESTORE_DOCS_BASE}/platform_settings/general`, {
      method: 'GET',
      headers,
    });
    if (!res.ok) return false;
    const body = (await res.json()) as {
      fields?: { subscriptionsEnabled?: { booleanValue?: boolean } };
    };
    return body.fields?.subscriptionsEnabled?.booleanValue === true;
  } catch {
    return false;
  }
}

async function fetchAuthoritativeUserPlan(
  uid: string,
  idToken: string,
): Promise<AuthoritativeEntitlement> {
  const authHeaders = {
    Authorization: `Bearer ${idToken}`,
    Accept: 'application/json',
  };

  let rawPlan: unknown = 'trial';
  let rawStatus: unknown = 'trial_access';
  let expiresAtMs: number | null = null;
  let customMaxProjects: number | null = null;
  let projectCount = 0;

  const [subDoc, userDoc, count, subscriptionsEnabled] = await Promise.all([
    fetch(`${FIRESTORE_DOCS_BASE}/subscriptions/${encodeURIComponent(uid)}`, {
      method: 'GET',
      headers: authHeaders,
    })
      .then(async (r) => (r.ok ? ((await r.json()) as FirestoreRestDoc) : null))
      .catch(() => null),
    fetch(`${FIRESTORE_DOCS_BASE}/users/${encodeURIComponent(uid)}`, {
      method: 'GET',
      headers: authHeaders,
    })
      .then(async (r) => (r.ok ? ((await r.json()) as FirestoreRestDoc) : null))
      .catch(() => null),
    fetch(
      `${FIRESTORE_DOCS_BASE}/users/${encodeURIComponent(uid)}/projects?pageSize=200&mask.fieldPaths=id`,
      {
        method: 'GET',
        headers: authHeaders,
      },
    )
      .then(async (r) => {
        if (!r.ok) return 0;
        const body = (await r.json()) as { documents?: unknown[] };
        return Array.isArray(body.documents) ? body.documents.length : 0;
      })
      .catch(() => 0),
    fetchSubscriptionsEnabledFlag(idToken),
  ]);

  projectCount = count;

  if (userDoc?.fields) {
    if (userDoc.fields.plan?.stringValue) rawPlan = userDoc.fields.plan.stringValue;
    if (userDoc.fields.planStatus?.stringValue) rawStatus = userDoc.fields.planStatus.stringValue;
    expiresAtMs = parseFirestoreTimestampMs(userDoc.fields.planExpiresAt);
  }

  if (subDoc?.fields) {
    if (subDoc.fields.plan?.stringValue) rawPlan = subDoc.fields.plan.stringValue;
    if (subDoc.fields.status?.stringValue) rawStatus = subDoc.fields.status.stringValue;
    if (subDoc.fields.currentPeriodEnd) {
      expiresAtMs = parseFirestoreTimestampMs(subDoc.fields.currentPeriodEnd);
    }
    const rawCustom = (subDoc.fields as Record<string, { mapValue?: { fields?: Record<string, { integerValue?: string }> } }>).customLimits?.mapValue?.fields?.maxProjects?.integerValue;
    if (rawCustom !== undefined && !Number.isNaN(Number(rawCustom))) {
      customMaxProjects = Number(rawCustom);
    }
  }

  const resolved = resolveEffectivePlan(normalizePlanId(rawPlan), rawStatus, expiresAtMs);
  return {
    plan: resolved.plan,
    status: resolved.status,
    expired: resolved.expired,
    projectCount,
    subscriptionsEnabled,
    customMaxProjects,
  };
}

const VALID_PLAN_FEATURES = new Set<PlanFeatureKey>([
  'cloning',
  'visualEditor',
  'checkoutLinks',
  'htmlExport',
  'cloudSync',
  'zipExport',
  'customCode',
  'aiPageCreation',
  'sitePublishing',
  'subdomains',
  'priorityRender',
  'whiteLabelExport',
  'prioritySupport',
  'exclusiveSupport',
  'teamAccess',
]);

const PORT = Number(process.env.PORT) || 3000;
const MAX_HTML_BYTES = 8 * 1024 * 1024;
const MAX_CSS_BYTES = 2.5 * 1024 * 1024;
const MAX_ASSET_BYTES = 6 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const FETCH_TIMEOUT_MS = 14000;
const BROWSER_NAV_TIMEOUT_MS = 25000;
const MAX_INLINED_STYLESHEETS = 45;
const MAX_CAPTURED_CSS_ENTRIES = 60;

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

let activeBrowserRenders = 0;
const MAX_CONCURRENT_RENDERS = 2;

interface ExtractedButton {
  id: string;
  tag: string;
  text: string;
  href: string;
  isCheckout: boolean;
  provider: string;
}

interface ExtractedImage {
  id: string;
  src: string;
  alt: string;
}

interface ExtractedVideo {
  id: string;
  provider: string;
  url: string;
  embedUrl: string;
  thumbUrl?: string;
  label?: string;
}

function findChromiumExecutable(): string | null {
  const candidates: string[] = [];
  const basePath = process.env.PLAYWRIGHT_BROWSERS_PATH || '/ms-playwright';

  if (fs.existsSync(basePath)) {
    try {
      const entries = fs.readdirSync(basePath);
      for (const entry of entries) {
        if (entry.includes('chromium') || entry.includes('chrome')) {
          const full = path.join(basePath, entry);
          candidates.push(
            path.join(full, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
            path.join(full, 'chrome-linux', 'chrome'),
            path.join(full, 'chrome-linux64', 'chrome'),
            path.join(full, 'chrome-headless-shell'),
          );
        }
      }
    } catch {
      // ignore directory read errors
    }
  }

  candidates.push(
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
  );

  for (const binPath of candidates) {
    if (fs.existsSync(binPath)) return binPath;
  }
  return null;
}

function isPrivateIp(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0) return true;
    if (a === 10) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 192 && b === 0 && parts[2] === 0) return true;
    if (a === 192 && b === 0 && parts[2] === 2) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a >= 224) return true;
    return false;
  }

  if (version === 6) {
    const lower = ip.toLowerCase();
    if (lower === '::' || lower === '::1') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true;
    if (
      lower.startsWith('fe80') ||
      lower.startsWith('fe9') ||
      lower.startsWith('fea') ||
      lower.startsWith('feb')
    ) {
      return true;
    }
    if (lower.startsWith('ff')) return true;
    if (lower.startsWith('::ffff:')) {
      const mapped = lower.slice(7);
      if (net.isIP(mapped) === 4) return isPrivateIp(mapped);
    }
    return false;
  }

  return true;
}

function isHostObviouslyBlocked(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    return true;
  }
  if (net.isIP(host) !== 0 && isPrivateIp(host)) {
    return true;
  }
  return false;
}

async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('URL inválida. Informe um endereço completo como https://exemplo.com/oferta.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Apenas endereços HTTP e HTTPS são permitidos.');
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (isHostObviouslyBlocked(hostname)) {
    throw new Error('Endereços locais ou privados não são permitidos.');
  }

  if (net.isIP(hostname) !== 0) {
    return parsed;
  }

  let resolved: { address: string }[];
  try {
    resolved = await dns.lookup(hostname, { all: true });
  } catch {
    throw new Error(`Não foi possível resolver o domínio "${hostname}". Verifique se a URL está correta.`);
  }

  if (!resolved.length || resolved.some((entry) => isPrivateIp(entry.address))) {
    throw new Error('O domínio informado aponta para um endereço interno ou bloqueado.');
  }

  return parsed;
}

async function readResponseWithLimit(response: Response, maxBytes: number): Promise<Buffer> {
  const contentLength = response.headers.get('content-length');
  if (contentLength && Number(contentLength) > maxBytes) {
    throw new Error('O arquivo retornado pelo site excede o limite de tamanho permitido.');
  }

  const reader = response.body?.getReader();
  if (!reader) {
    const arr = await response.arrayBuffer();
    if (arr.byteLength > maxBytes) {
      throw new Error('O arquivo retornado pelo site excede o limite de tamanho permitido.');
    }
    return Buffer.from(arr);
  }

  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error('O arquivo retornado pelo site excede o limite de tamanho permitido.');
      }
      chunks.push(value);
    }
  }

  return Buffer.concat(chunks);
}

async function fetchPublicResource(
  initialUrl: string,
  accept: string,
  maxBytes: number,
  referer?: string,
): Promise<{ buffer: Buffer; finalUrl: string; contentType: string }> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const safeUrl = await assertSafePublicUrl(currentUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    const headers: Record<string, string> = {
      'User-Agent': USER_AGENT,
      Accept: accept,
      'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
      'Cache-Control': 'no-cache',
    };
    if (referer) {
      headers.Referer = referer;
    }

    let response: Response;
    try {
      response = await fetch(safeUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers,
      });
    } catch (err) {
      clearTimeout(timer);
      if (err instanceof Error && err.name === 'AbortError') {
        throw new Error('Tempo limite esgotado ao conectar no site original.');
      }
      throw new Error('Falha de rede ao acessar a página original.');
    } finally {
      clearTimeout(timer);
    }

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      if (!location) {
        throw new Error('O site retornou um redirecionamento inválido.');
      }
      currentUrl = new URL(location, safeUrl.toString()).toString();
      continue;
    }

    if (!response.ok) {
      if (response.status === 403 || response.status === 429 || response.status === 503) {
        throw new Error(
          `O site bloqueou o acesso automatizado (HTTP ${response.status}). Tente outra URL pública ou use um modelo de demonstração.`,
        );
      }
      throw new Error(`O site original respondeu com erro HTTP ${response.status}.`);
    }

    const buffer = await readResponseWithLimit(response, maxBytes);
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    return { buffer, finalUrl: safeUrl.toString(), contentType };
  }

  throw new Error('Muitos redirecionamentos ao tentar carregar a página.');
}

function decodeHtmlBuffer(buffer: Buffer, contentType: string): string {
  const headerCharsetMatch = contentType.match(/charset=([^\s;]+)/i);
  let charset = headerCharsetMatch?.[1]?.replace(/["']/g, '').toLowerCase() || '';

  if (!charset) {
    const snippet = buffer.subarray(0, 2048).toString('latin1');
    const metaMatch =
      snippet.match(/<meta[^>]+charset=["']?\s*([a-z0-9_-]+)/i) ||
      snippet.match(/content=["'][^"']*charset=([a-z0-9_-]+)/i);
    charset = metaMatch?.[1]?.toLowerCase() || 'utf-8';
  }

  const normalizedCharset =
    charset === 'iso-8859-1' || charset === 'latin1' || charset === 'windows-1252'
      ? 'windows-1252'
      : 'utf-8';

  try {
    return new TextDecoder(normalizedCharset).decode(buffer);
  } catch {
    return new TextDecoder('utf-8').decode(buffer);
  }
}

function resolveAbsoluteUrl(raw: string | undefined, baseUrl: string): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith('data:') ||
    lower.startsWith('blob:') ||
    lower.startsWith('javascript:') ||
    lower.startsWith('mailto:') ||
    lower.startsWith('tel:') ||
    lower.startsWith('#')
  ) {
    return lower.startsWith('javascript:') ? '#' : trimmed;
  }
  try {
    return new URL(trimmed, baseUrl).toString();
  } catch {
    return trimmed;
  }
}

function rewriteSrcset(srcset: string, baseUrl: string): string {
  return srcset
    .split(',')
    .map((entry) => {
      const parts = entry.trim().split(/\s+/);
      if (!parts[0]) return '';
      parts[0] = resolveAbsoluteUrl(parts[0], baseUrl);
      return parts.join(' ');
    })
    .filter(Boolean)
    .join(', ');
}

function rewriteCssUrls(css: string, baseUrl: string): string {
  return css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (full, quote, target) => {
    const cleanTarget = String(target).trim();
    if (
      !cleanTarget ||
      cleanTarget.startsWith('data:') ||
      cleanTarget.startsWith('#') ||
      cleanTarget.startsWith('blob:')
    ) {
      return full;
    }
    const absolute = resolveAbsoluteUrl(cleanTarget, baseUrl);
    return `url(${quote || '"'}${absolute}${quote || '"'})`;
  });
}

function detectCheckoutInfo(url: string, _buttonText: string): { isCheckout: boolean; provider: string } {
  const trimmed = (url || '').trim();
  if (!trimmed || trimmed.startsWith('#')) {
    return { isCheckout: false, provider: 'Âncora interna' };
  }
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('mailto:') || lower.startsWith('tel:')) {
    return { isCheckout: false, provider: 'Contato' };
  }
  if (lower.startsWith('javascript:') || lower.startsWith('data:')) {
    return { isCheckout: false, provider: 'Link' };
  }

  const withoutProto = trimmed.replace(/^(https?:)?\/\//i, '').replace(/^www\./i, '');
  const firstSegment = withoutProto.split(/[/?#]/)[0].toLowerCase();

  const nonCheckoutHosts: Array<{ hosts: string[]; label: string }> = [
    { hosts: ['wa.me', 'whatsapp.com', 'whatsapp.net'], label: 'WhatsApp' },
    { hosts: ['t.me', 'telegram.me', 'telegram.org'], label: 'Telegram' },
    {
      hosts: [
        'instagram.com',
        'facebook.com',
        'fb.com',
        'youtube.com',
        'youtu.be',
        'tiktok.com',
        'twitter.com',
        'x.com',
        'linkedin.com',
        'pinterest.com',
        'discord.gg',
        'discord.com',
      ],
      label: 'Rede social',
    },
    {
      hosts: ['zendesk.com', 'freshdesk.com', 'intercom.io', 'crisp.chat', 'docs.google.com', 'forms.gle'],
      label: 'Suporte',
    },
  ];
  for (const group of nonCheckoutHosts) {
    if (group.hosts.some((h) => firstSegment === h || firstSegment.endsWith(`.${h}`))) {
      return { isCheckout: false, provider: group.label };
    }
  }

  const startRe =
    /^(pay|payment|payments|checkout|chk|pagar|pagamento|payfast|seguro|buy|order|billing|cart|carrinho)\./i;

  if (startRe.test(withoutProto)) {
    const wp = withoutProto.toLowerCase();
    if (wp.startsWith('pay.kirvano')) return { isCheckout: true, provider: 'Kirvano' };
    if (wp.startsWith('pay.kiwify')) return { isCheckout: true, provider: 'Kiwify' };
    if (wp.startsWith('pay.hotmart')) return { isCheckout: true, provider: 'Hotmart' };
    if (wp.startsWith('pay.cakto')) return { isCheckout: true, provider: 'Cakto' };
    if (wp.startsWith('payfast.greenn')) return { isCheckout: true, provider: 'Greenn' };
    if (wp.startsWith('pay.lowify')) return { isCheckout: true, provider: 'Lowify' };
    if (wp.startsWith('pay.pepper')) return { isCheckout: true, provider: 'Pepper' };
    if (wp.startsWith('pay.hub.la')) return { isCheckout: true, provider: 'Hubla' };
    return { isCheckout: true, provider: 'Checkout (pay.)' };
  }

  const providers: { hosts: string[]; name: string }[] = [
    { hosts: ['kiwify.com', 'kiwify.app'], name: 'Kiwify' },
    { hosts: ['hotmart.com', 'hotm.art'], name: 'Hotmart' },
    { hosts: ['kirvano.com'], name: 'Kirvano' },
    { hosts: ['eduzz.com', 'nutror.com'], name: 'Eduzz' },
    { hosts: ['braip.com'], name: 'Braip' },
    { hosts: ['monetizze.com'], name: 'Monetizze' },
    { hosts: ['perfectpay.com'], name: 'PerfectPay' },
    { hosts: ['greenn.com'], name: 'Greenn' },
    { hosts: ['cakto.com'], name: 'Cakto' },
    { hosts: ['ticto.app', 'ticto.com'], name: 'Ticto' },
    { hosts: ['lastlink.com'], name: 'Lastlink' },
    { hosts: ['payt.com'], name: 'Payt' },
    { hosts: ['yampi.com'], name: 'Yampi' },
    { hosts: ['cartpanda.com', 'mycartpanda.com'], name: 'Cartpanda' },
    { hosts: ['stripe.com'], name: 'Stripe' },
    { hosts: ['mercadopago.com', 'mpago.la'], name: 'Mercado Pago' },
    { hosts: ['pagseguro.uol.com.br', 'pagbank.com.br'], name: 'PagBank' },
    { hosts: ['asaas.com'], name: 'Asaas' },
    { hosts: ['lowify.com'], name: 'Lowify' },
    { hosts: ['pepper.com.br'], name: 'Pepper' },
    { hosts: ['hub.la'], name: 'Hubla' },
    { hosts: ['appmax.com'], name: 'Appmax' },
    { hosts: ['doppus.com'], name: 'Doppus' },
    { hosts: ['herospark.com'], name: 'HeroSpark' },
    { hosts: ['kapsula.com.br'], name: 'Kapsula' },
    { hosts: ['disrupty.com'], name: 'Disrupty' },
    { hosts: ['abacatepay.com'], name: 'AbacatePay' },
    { hosts: ['pagglo.com'], name: 'Pagglo' },
    { hosts: ['tribopay.com'], name: 'TriboPay' },
    { hosts: ['zouti.com'], name: 'Zouti' },
    { hosts: ['buckpay.com'], name: 'BuckPay' },
    { hosts: ['ggcheckout.com'], name: 'GGCheckout' },
    { hosts: ['vegacheckout.com'], name: 'Vega Checkout' },
  ];

  for (const p of providers) {
    if (p.hosts.some((h) => firstSegment === h || firstSegment.includes(`.${h}`) || firstSegment.includes(h))) {
      return { isCheckout: true, provider: p.name };
    }
  }

  if (!lower.startsWith('http://') && !lower.startsWith('https://') && !lower.startsWith('//')) {
    return { isCheckout: false, provider: 'Link' };
  }

  let parsed: URL;
  try {
    parsed = new URL(lower.startsWith('//') ? `https:${trimmed}` : trimmed);
  } catch {
    return { isCheckout: false, provider: 'Link' };
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const pathname = parsed.pathname.toLowerCase();

  if (/\/(suporte|support|ajuda|help|termos|terms|privacidade|privacy|politica|policy|contato|contact|atendimento|faq)(\/|$)/i.test(pathname)) {
    return { isCheckout: false, provider: 'Suporte / Institucional' };
  }

  if (/(^|\.)(pay|payment|payments|checkout|chk|pagar|pagamento|payfast|seguro|buy|order|billing|cart|carrinho)(\.|$)/i.test(host)) {
    return { isCheckout: true, provider: 'Checkout detectado' };
  }

  if (
    /\/(checkout|pay|payment|pagamento|finalizar|finalizar-compra|pagar|order|cart|carrinho)(\/|$)/i.test(pathname) ||
    /(^|[&?])(checkout|pay)=/i.test(parsed.search)
  ) {
    return { isCheckout: true, provider: 'Checkout detectado' };
  }

  return { isCheckout: false, provider: 'Link externo' };
}

function normalizeIncomingUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

function shouldUseHeadlessBrowser(rawHtml: string): boolean {
  const $ = cheerio.load(rawHtml);
  $('script, style, noscript, svg').remove();
  const textLen = $('body').text().replace(/\s+/g, ' ').trim().length;
  const linkCount = $('a[href], button').length;
  const imgCount = $('img').length;

  const lower = rawHtml.toLowerCase();
  const hasSpaHints =
    lower.includes('id="root"') ||
    lower.includes('id="app"') ||
    lower.includes('id="__next"') ||
    lower.includes('id="__nuxt"') ||
    lower.includes('rel="modulepreload"') ||
    lower.includes('type="module"');

  const hasDynamicCssHints =
    lower.includes('cdn.tailwindcss.com') ||
    lower.includes('tailwindcss') && lower.includes('<script') && lower.includes('tailwind') ||
    lower.includes('data-styled') ||
    lower.includes('data-emotion') ||
    lower.includes('data-litespeed-href') ||
    lower.includes('data-rocket-href') ||
    lower.includes('rocketlazyloadscript') ||
    (lower.includes('rel="preload"') && lower.includes('as="style"')) ||
    (lower.includes('media="print"') && lower.includes('onload=')) ||
    lower.includes('elementor-invisible');

  if (textLen < 350) return true;
  if (hasSpaHints && (textLen < 900 || linkCount < 3)) return true;
  if (hasDynamicCssHints) return true;
  if (linkCount === 0 && imgCount === 0) return true;
  return false;
}

async function renderWithHeadlessBrowser(
  initialUrl: string,
): Promise<{ html: string; finalUrl: string; capturedCss: Map<string, string> }> {
  const executablePath = findChromiumExecutable();
  if (!executablePath) {
    throw new Error('Navegador headless não disponível neste ambiente para renderizar SPAs.');
  }

  if (activeBrowserRenders >= MAX_CONCURRENT_RENDERS) {
    throw new Error('Servidor ocupado processando outras páginas. Tente novamente em alguns segundos.');
  }

  await assertSafePublicUrl(initialUrl);
  activeBrowserRenders += 1;

  let browser;
  try {
    browser = await chromium.launch({
      executablePath,
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
      ],
    });

    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      userAgent: USER_AGENT,
      locale: 'pt-BR',
      ignoreHTTPSErrors: true,
    });

    // Guard every outgoing request inside Chromium against private/internal addresses
    await context.route('**/*', async (route) => {
      const reqUrl = route.request().url();
      const resourceType = route.request().resourceType();

      if (reqUrl.startsWith('data:') || reqUrl.startsWith('blob:')) {
        return route.continue();
      }

      if (!reqUrl.startsWith('http://') && !reqUrl.startsWith('https://')) {
        return route.abort();
      }

      try {
        const parsed = new URL(reqUrl);
        if (isHostObviouslyBlocked(parsed.hostname)) {
          return route.abort();
        }
      } catch {
        return route.abort();
      }

      // Skip heavy streaming media so capture stays fast
      if (resourceType === 'media') {
        return route.abort();
      }

      return route.continue();
    });

    const page = await context.newPage();
    page.setDefaultNavigationTimeout(BROWSER_NAV_TIMEOUT_MS);

    // Capture live CSS responses directly from Chromium so hotlink/Cloudflare/signed stylesheets never drop
    const capturedCss = new Map<string, string>();
    page.on('response', async (response) => {
      try {
        if (capturedCss.size >= MAX_CAPTURED_CSS_ENTRIES) return;
        const status = response.status();
        if (status < 200 || status >= 300) return;
        const resType = response.request().resourceType();
        const ct = (response.headers()['content-type'] || '').toLowerCase();
        const resUrl = response.url();
        if (resType === 'stylesheet' || ct.includes('text/css')) {
          const text = await response.text();
          if (text && text.length <= MAX_CSS_BYTES) {
            capturedCss.set(resUrl, text);
          }
        }
      } catch {
        // ignore aborted or unreadable responses
      }
    });

    await page.goto(initialUrl, {
      waitUntil: 'domcontentloaded',
      timeout: BROWSER_NAV_TIMEOUT_MS,
    });

    // Wait for JS hydration & API calls to settle
    try {
      await page.waitForLoadState('networkidle', { timeout: 8000 });
    } catch {
      // networkidle timeout is okay for pages with polling/analytics
    }

    // Extra brief settle for React/Vue/Framer Motion/Elementor initial renders
    await page.waitForTimeout(1200);

    // Scroll gently to trigger lazy-loaded sections/images/backgrounds, then return to top
    await page.evaluate(async () => {
      // Promote deferred stylesheets inside Chromium before snapshotting
      document.querySelectorAll('link[data-href], link[data-rocket-href], link[data-litespeed-href]').forEach((lnk) => {
        const alt =
          lnk.getAttribute('data-href') ||
          lnk.getAttribute('data-rocket-href') ||
          lnk.getAttribute('data-litespeed-href');
        if (alt && !lnk.getAttribute('href')) {
          lnk.setAttribute('href', alt);
        }
      });
      document.querySelectorAll('link[rel="preload"][as="style"][href]').forEach((lnk) => {
        lnk.setAttribute('rel', 'stylesheet');
      });
      document.querySelectorAll('link[rel*="stylesheet"][media="print"]').forEach((lnk) => {
        if (lnk.hasAttribute('onload') || lnk.hasAttribute('data-media')) {
          lnk.setAttribute('media', lnk.getAttribute('data-media') || 'all');
        }
      });

      const maxScroll = Math.min(document.body.scrollHeight || 0, 12000);
      for (let y = 0; y <= maxScroll; y += 900) {
        window.scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 80));
      }
      window.scrollTo(0, 0);
      await new Promise((r) => setTimeout(r, 200));

      // Promote lazy image attributes
      document.querySelectorAll('img').forEach((img) => {
        const lazy =
          img.getAttribute('data-src') ||
          img.getAttribute('data-lazy-src') ||
          img.getAttribute('data-original');
        if (lazy && (!img.getAttribute('src') || img.getAttribute('src')?.includes('data:image/svg'))) {
          img.setAttribute('src', lazy);
        }
      });

      // Reveal scroll-animated elements stuck at opacity: 0 without ever exposing hidden modals/overlays/backdrops
      document.querySelectorAll('.elementor-invisible, [data-aos], [data-wow], [style*="opacity:0"], [style*="opacity: 0"]').forEach((node) => {
        const el = node as HTMLElement;
        if (!el.style) return;
        const tag = el.tagName.toLowerCase();
        if (tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'script' || tag === 'style') return;
        if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') return;
        if (el.closest('[hidden], [role="dialog"], [role="tooltip"], [data-state="closed"], [role="region"]')) return;
        const st = window.getComputedStyle(el);
        if (st.position === 'fixed' || st.display === 'none') return;
        if (st.pointerEvents === 'none' && (!el.textContent || !el.textContent.trim())) return;
        if (st.opacity === '0' && el.textContent && el.textContent.trim().length > 0) {
          el.classList.remove('elementor-invisible');
          el.style.opacity = '1';
          if (st.transform && st.transform !== 'none') {
            el.style.transform = 'none';
          }
        }
      });

      // Capture content of JS-mounted FAQ/accordion panels (e.g. Radix UI / React)
      // while keeping them cleanly closed on initial render.
      const accTriggers = Array.from(
        document.querySelectorAll<HTMLElement>(
          'button[aria-expanded="false"][aria-controls], [data-radix-collection-item][data-state="closed"], button[data-state="closed"][aria-expanded="false"]',
        ),
      )
        .filter((btn) => {
          if (btn.closest('header, nav')) return false;
          if (btn.hasAttribute('aria-haspopup')) return false;
          const label = (btn.textContent || '').toLowerCase();
          if (/\b(menu|navega|abrir menu|carrinho|cart|perfil|conta|login)\b/.test(label)) {
            return false;
          }
          const controlsId = btn.getAttribute('aria-controls');
          if (!controlsId) return false;
          const panel = document.getElementById(controlsId);
          if (!panel) return false;
          // Only snapshot panels that are currently empty or hidden
          const isEmpty = !panel.textContent || panel.textContent.trim().length === 0;
          const isHidden = panel.hasAttribute('hidden') || panel.getAttribute('data-state') === 'closed';
          return isEmpty || isHidden;
        })
        .slice(0, 25);

      const capturedPanels: Array<{ id: string; html: string }> = [];
      for (const trigger of accTriggers) {
        const controlsId = trigger.getAttribute('aria-controls');
        if (!controlsId) continue;
        const panelBefore = document.getElementById(controlsId);
        if (panelBefore && panelBefore.textContent && panelBefore.textContent.trim().length > 0) {
          capturedPanels.push({ id: controlsId, html: panelBefore.innerHTML });
          continue;
        }
        try {
          trigger.click();
          await new Promise((r) => setTimeout(r, 90));
          const panelAfter = document.getElementById(controlsId);
          if (panelAfter && panelAfter.textContent && panelAfter.textContent.trim().length > 0) {
            capturedPanels.push({ id: controlsId, html: panelAfter.innerHTML });
          }
          // Close it back so initial page stays tidy
          trigger.click();
          await new Promise((r) => setTimeout(r, 40));
        } catch {
          // ignore trigger errors
        }
      }

      if (capturedPanels.length > 0) {
        // Wait for React collapse animations/unmounts to settle
        await new Promise((r) => setTimeout(r, 320));
        for (const item of capturedPanels) {
          const panel = document.getElementById(item.id);
          if (!panel) continue;
          if (!panel.textContent || panel.textContent.trim().length === 0) {
            panel.innerHTML = item.html;
          }
          // Ensure captured panel stays closed initially
          if (panel.getAttribute('data-state') === 'open') {
            panel.setAttribute('data-state', 'closed');
          }
          if (!panel.hasAttribute('hidden')) {
            panel.setAttribute('hidden', '');
          }
        }
        // Reset triggers back to closed visual state
        for (const trigger of accTriggers) {
          if (trigger.getAttribute('aria-expanded') === 'true') {
            trigger.setAttribute('aria-expanded', 'false');
          }
          if (trigger.getAttribute('data-state') === 'open') {
            trigger.setAttribute('data-state', 'closed');
          }
          const parent = trigger.parentElement;
          if (parent && parent.getAttribute('data-state') === 'open') {
            parent.setAttribute('data-state', 'closed');
          }
          const itemWrap = parent?.parentElement;
          if (itemWrap && itemWrap.getAttribute('data-state') === 'open') {
            itemWrap.setAttribute('data-state', 'closed');
          }
        }
        window.scrollTo(0, 0);
      }

      // Materialize CSSOM-only style rules into textContent so page.content() preserves them
      document.querySelectorAll('style').forEach((styleTag) => {
        if (!styleTag.textContent?.trim() && styleTag.sheet) {
          try {
            const rules = Array.from(styleTag.sheet.cssRules || [])
              .map((r) => r.cssText)
              .join('\n');
            if (rules) styleTag.textContent = rules;
          } catch {
            // cross-origin or inaccessible stylesheet
          }
        }
      });

      // Preserve adoptedStyleSheets (used by some modern frameworks)
      if (Array.isArray(document.adoptedStyleSheets) && document.adoptedStyleSheets.length > 0) {
        const adoptedRules: string[] = [];
        for (const sheet of document.adoptedStyleSheets) {
          try {
            for (const r of Array.from(sheet.cssRules || [])) {
              adoptedRules.push(r.cssText);
            }
          } catch {
            // ignore inaccessible sheet
          }
        }
        if (adoptedRules.length > 0) {
          const styleEl = document.createElement('style');
          styleEl.setAttribute('data-cx-adopted', 'true');
          styleEl.textContent = adoptedRules.join('\n');
          (document.head || document.body).appendChild(styleEl);
        }
      }
    });

    // Wait briefly for late fonts/CSS to finish downloading
    await page.waitForTimeout(250);

    const finalUrl = page.url();
    await assertSafePublicUrl(finalUrl);
    const html = await page.content();

    return { html, finalUrl, capturedCss };
  } finally {
    activeBrowserRenders = Math.max(0, activeBrowserRenders - 1);
    if (browser) {
      await browser.close().catch(() => {});
    }
  }
}

async function inlineCssImports(
  css: string,
  baseUrl: string,
  referer: string,
  capturedCss?: Map<string, string>,
  depth = 0,
): Promise<string> {
  if (depth > 2 || !/@import\b/i.test(css)) return css;

  const importRegex = /@import\s+(?:url\(\s*(['"]?)([^'")]+)\1\s*\)|(['"])([^'"]+)\3)\s*([^;]*);/gi;
  const matches = Array.from(css.matchAll(importRegex));
  if (matches.length === 0) return css;

  let result = css;
  for (const match of matches.slice(0, 12)) {
    const full = match[0];
    const rawTarget = (match[2] || match[4] || '').trim();
    const mediaQuery = (match[5] || '').trim();
    if (!rawTarget || rawTarget.startsWith('data:')) continue;
    const absUrl = resolveAbsoluteUrl(rawTarget, baseUrl);
    if (!/^https?:\/\//i.test(absUrl)) continue;

    try {
      let importedCss = capturedCss?.get(absUrl);
      let effectiveUrl = absUrl;
      if (!importedCss) {
        const fetched = await fetchPublicResource(
          absUrl,
          'text/css,*/*;q=0.1',
          MAX_CSS_BYTES,
          referer,
        );
        if (
          fetched.contentType &&
          !fetched.contentType.includes('text/css') &&
          !fetched.contentType.includes('text/plain') &&
          !absUrl.toLowerCase().includes('.css')
        ) {
          continue;
        }
        importedCss = decodeHtmlBuffer(fetched.buffer, fetched.contentType);
        effectiveUrl = fetched.finalUrl;
      }
      const rewritten = rewriteCssUrls(importedCss, effectiveUrl);
      const nested = await inlineCssImports(rewritten, effectiveUrl, referer, capturedCss, depth + 1);
      const wrapped =
        mediaQuery && mediaQuery.toLowerCase() !== 'all'
          ? `@media ${mediaQuery} {\n${nested}\n}`
          : nested;
      result = result.replace(full, wrapped);
    } catch {
      // Leave @import as absolute URL if fetch fails
      result = result.replace(full, `@import url("${absUrl}")${mediaQuery ? ` ${mediaQuery}` : ''};`);
    }
  }
  return result;
}

async function inlineExternalStylesheets(
  $: cheerio.CheerioAPI,
  effectiveBaseUrl: string,
  capturedCss?: Map<string, string>,
) {
  const linkElems = $('link[rel*="stylesheet"][href]').toArray().slice(0, MAX_INLINED_STYLESHEETS);

  await Promise.all(
    linkElems.map(async (elem) => {
      const el = $(elem);
      const href = el.attr('href');
      if (!href) return;
      const absUrl = resolveAbsoluteUrl(href, effectiveBaseUrl);
      if (!/^https?:\/\//i.test(absUrl)) return;
      const mediaAttr = (el.attr('media') || '').trim();

      try {
        let rawCss = capturedCss?.get(absUrl);
        let finalCssUrl = absUrl;

        if (!rawCss) {
          const { buffer, contentType, finalUrl } = await fetchPublicResource(
            absUrl,
            'text/css,*/*;q=0.1',
            MAX_CSS_BYTES,
            effectiveBaseUrl,
          );
          if (
            contentType &&
            !contentType.includes('text/css') &&
            !contentType.includes('text/plain') &&
            !absUrl.toLowerCase().includes('.css')
          ) {
            return;
          }
          rawCss = decodeHtmlBuffer(buffer, contentType);
          finalCssUrl = finalUrl;
        }

        const rewrittenCss = rewriteCssUrls(rawCss, finalCssUrl);
        const withImports = await inlineCssImports(
          rewrittenCss,
          finalCssUrl,
          effectiveBaseUrl,
          capturedCss,
        );
        const lowerMedia = mediaAttr.toLowerCase();
        const finalCss =
          lowerMedia && lowerMedia !== 'all' && lowerMedia !== 'screen' && lowerMedia !== 'print'
            ? `@media ${mediaAttr} {\n${withImports}\n}`
            : withImports;
        // Escape </style> safely if present inside CSS content
        const safeCss = finalCss.replace(/<\/style/gi, '<\\/style');
        el.replaceWith(`<style data-cx-inlined-from="${absUrl.replace(/"/g, '&quot;')}">${safeCss}</style>`);
      } catch {
        // Leave original absolute link as fallback if stylesheet cannot be fetched
        el.attr('href', absUrl);
        el.removeAttr('crossorigin');
        el.removeAttr('integrity');
        if (mediaAttr.toLowerCase() === 'print') {
          el.attr('media', 'all');
        }
      }
    }),
  );
}

function mapElementorRatio(raw?: unknown): string | undefined {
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

function parseVideoEmbedInfo(
  rawUrl: string,
): { provider: string; id: string; embedUrl: string; thumbUrl: string; defaultRatio?: string } | null {
  const input = (rawUrl || '').trim();
  if (!input || !/^https?:\/\//i.test(input)) return null;

  // YouTube (watch, youtu.be, shorts, embed, live, nocookie)
  const ytMatch = input.match(
    /(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/|v\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/i,
  );
  if (ytMatch) {
    const id = ytMatch[1];
    const isShort = /youtube(?:-nocookie)?\.com\/shorts\//i.test(input);
    return {
      provider: 'youtube',
      id,
      embedUrl: `https://www.youtube.com/embed/${id}?rel=0&modestbranding=1&playsinline=1`,
      thumbUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      defaultRatio: isShort ? '9 / 16' : undefined,
    };
  }

  // Vimeo
  const vmMatch = input.match(/(?:player\.)?vimeo\.com\/(?:video\/)?(\d{6,12})/i);
  if (vmMatch) {
    const id = vmMatch[1];
    const hashMatch = input.match(/[?&]h=([A-Za-z0-9]+)/i);
    const hashQuery = hashMatch ? `?h=${hashMatch[1]}` : '';
    return {
      provider: 'vimeo',
      id,
      embedUrl: `https://player.vimeo.com/video/${id}${hashQuery}`,
      thumbUrl: '',
    };
  }

  // Wistia
  const wistiaMatch = input.match(/wistia\.(?:com|net)\/(?:medias|embed\/iframe)\/([A-Za-z0-9]+)/i);
  if (wistiaMatch) {
    const id = wistiaMatch[1];
    return {
      provider: 'wistia',
      id,
      embedUrl: `https://fast.wistia.net/embed/iframe/${id}`,
      thumbUrl: '',
    };
  }

  // Dailymotion
  const dmMatch = input.match(/(?:dailymotion\.com\/(?:embed\/)?video\/|dai\.ly\/)([A-Za-z0-9]+)/i);
  if (dmMatch) {
    const id = dmMatch[1];
    return {
      provider: 'dailymotion',
      id,
      embedUrl: `https://www.dailymotion.com/embed/video/${id}`,
      thumbUrl: `https://www.dailymotion.com/thumbnail/video/${id}`,
    };
  }

  // Loom
  const loomMatch = input.match(/loom\.com\/(?:share|embed)\/([A-Za-z0-9]+)/i);
  if (loomMatch) {
    const id = loomMatch[1];
    return {
      provider: 'loom',
      id,
      embedUrl: `https://www.loom.com/embed/${id}`,
      thumbUrl: '',
    };
  }

  // PandaVideo
  if (/pandavideo\.com\.br/i.test(input)) {
    return {
      provider: 'pandavideo',
      id: '',
      embedUrl: input,
      thumbUrl: '',
    };
  }

  // ConverteAI / VTurb
  const vturbMatch = input.match(
    /scripts\.converteai\.net\/([a-f0-9-]+)\/players\/([a-f0-9-]+)\/(?:v\d+\/)?player\.js/i,
  );
  if (vturbMatch) {
    const orgId = vturbMatch[1];
    const playerId = vturbMatch[2];
    return {
      provider: 'converteai',
      id: playerId,
      embedUrl: `https://scripts.converteai.net/${orgId}/players/${playerId}/embed.html`,
      thumbUrl: `https://images.converteai.net/${orgId}/players/${playerId}/thumbnail.jpg`,
    };
  }
  if (/converteai\.net/i.test(input)) {
    return {
      provider: 'converteai',
      id: '',
      embedUrl: input,
      thumbUrl: '',
    };
  }

  // Bunny Stream
  if (/iframe\.mediadelivery\.net\/(?:embed|play)\//i.test(input)) {
    return {
      provider: 'bunny',
      id: '',
      embedUrl: input.replace(/\/play\//i, '/embed/'),
      thumbUrl: '',
    };
  }

  // Cloudflare Stream
  if (/cloudflarestream\.com|videodelivery\.net/i.test(input)) {
    return {
      provider: 'cloudflare',
      id: '',
      embedUrl: input,
      thumbUrl: '',
    };
  }

  // Direct video file
  if (/\.(mp4|webm|ogg|mov|m4v)(?:[?#].*)?$/i.test(input)) {
    return {
      provider: 'direct',
      id: '',
      embedUrl: input,
      thumbUrl: '',
    };
  }

  return null;
}

function inferVideoUrlFromThumb(thumbUrl: string): string {
  const input = (thumbUrl || '').trim();
  if (!input || !/^https?:\/\//i.test(input)) return '';
  const ytThumb = input.match(
    /(?:i\d*\.ytimg\.com|img\.youtube\.com)\/vi(?:_webp)?\/([A-Za-z0-9_-]{11})(?:\/|\?|$)/i,
  );
  if (ytThumb && ytThumb[1]) return `https://www.youtube.com/watch?v=${ytThumb[1]}`;
  const vmThumb = input.match(/vumbnail\.com\/(\d{6,12})/i);
  if (vmThumb && vmThumb[1]) return `https://vimeo.com/${vmThumb[1]}`;
  const dmThumb = input.match(/dailymotion\.com\/thumbnail\/video\/([A-Za-z0-9]+)/i);
  if (dmThumb && dmThumb[1]) return `https://www.dailymotion.com/video/${dmThumb[1]}`;
  const vtThumb = input.match(/images\.converteai\.net\/([a-f0-9-]+)\/players\/([a-f0-9-]+)\/thumbnail/i);
  if (vtThumb && vtThumb[1] && vtThumb[2]) {
    return `https://scripts.converteai.net/${vtThumb[1]}/players/${vtThumb[2]}/embed.html`;
  }
  return '';
}

const KNOWN_VIDEO_HOST_REGEX =
  /youtube(?:-nocookie)?\.com|youtu\.be|vimeo\.com|wistia\.(?:com|net)|dailymotion\.com|dai\.ly|loom\.com|pandavideo\.com\.br|converteai\.net|mediadelivery\.net|cloudflarestream\.com|videodelivery\.net/i;

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function transformClonedHtml(
  rawHtml: string,
  finalUrl: string,
  capturedCss?: Map<string, string>,
) {
  const $ = cheerio.load(rawHtml);

  const baseHref = $('base[href]').first().attr('href');
  const effectiveBaseUrl = baseHref ? resolveAbsoluteUrl(baseHref, finalUrl) : finalUrl;
  $('base').remove();

  // Promote deferred/lazy-loaded stylesheets BEFORE stripping onload/scripts
  $('link[data-href], link[data-rocket-href], link[data-litespeed-href]').each((_, elem) => {
    const el = $(elem);
    const deferredHref =
      el.attr('data-href') || el.attr('data-rocket-href') || el.attr('data-litespeed-href');
    if (deferredHref && !el.attr('href')) {
      el.attr('href', deferredHref);
    }
  });
  const existingStylesheets = new Set<string>();
  $('link[rel*="stylesheet"][href]').each((_, elem) => {
    const el = $(elem);
    const h = el.attr('href');
    if (h) existingStylesheets.add(resolveAbsoluteUrl(h, effectiveBaseUrl));
    const media = (el.attr('media') || '').toLowerCase().trim();
    if (media === 'print' && (el.attr('onload') || el.attr('data-media'))) {
      el.attr('media', el.attr('data-media') || 'all');
    }
  });
  $('link[rel="preload"][as="style"][href]').each((_, elem) => {
    const el = $(elem);
    const h = el.attr('href');
    if (!h) return;
    const abs = resolveAbsoluteUrl(h, effectiveBaseUrl);
    if (existingStylesheets.has(abs)) {
      el.remove();
      return;
    }
    el.attr('rel', 'stylesheet');
    el.removeAttr('as');
    existingStylesheets.add(abs);
  });

  // Remove CSP metas & meta refresh redirects that break isolated preview
  $('meta[http-equiv="Content-Security-Policy"], meta[http-equiv="content-security-policy"]').remove();
  $('meta[http-equiv="refresh"], meta[http-equiv="Refresh"]').remove();

  // Harvest ConverteAI / VTurb player references BEFORE stripping <script> tags
  const scriptDetectedPlayers: Array<{ orgId: string; playerId: string; scriptUrl: string; embedUrl: string; thumbUrl: string }> = [];
  const seenScriptPlayers = new Set<string>();
  $('script').each((_, elem) => {
    const el = $(elem);
    const srcAttr = el.attr('src') || '';
    const text = `${srcAttr}\n${el.html() || ''}`;
    const vturbRegex = /scripts\.converteai\.net\/([a-f0-9-]+)\/players\/([a-f0-9-]+)\/(?:v\d+\/)?player\.js/gi;
    let m: RegExpExecArray | null;
    while ((m = vturbRegex.exec(text)) !== null) {
      const orgId = m[1];
      const playerId = m[2];
      if (!seenScriptPlayers.has(playerId)) {
        seenScriptPlayers.add(playerId);
        scriptDetectedPlayers.push({
          orgId,
          playerId,
          scriptUrl: `https://scripts.converteai.net/${orgId}/players/${playerId}/player.js`,
          embedUrl: `https://scripts.converteai.net/${orgId}/players/${playerId}/embed.html`,
          thumbUrl: `https://images.converteai.net/${orgId}/players/${playerId}/thumbnail.jpg`,
        });
      }
    }
  });

  // Remove executable scripts, modulepreloads & noscript fallbacks for safe, stable editing
  $('script').remove();
  $('noscript').remove();
  $('link[rel="modulepreload"], link[rel="preload"][as="script"]').remove();

  // Preserve origin referrer for video embeds (YouTube blocks embeds under no-referrer with Error 153)
  if ($('head').length > 0) {
    $('head').prepend('<meta name="referrer" content="strict-origin-when-cross-origin" />');
  }

  // Strip inline event handler attributes
  $('*').each((_, elem) => {
    if (elem.type !== 'tag') return;
    const attribs = elem.attribs || {};
    for (const attr of Object.keys(attribs)) {
      if (attr.toLowerCase().startsWith('on')) {
        $(elem).removeAttr(attr);
      }
    }
  });

  // Inline external stylesheets so srcdoc opaque-origin iframe renders identical design & colors!
  await inlineExternalStylesheets($, effectiveBaseUrl, capturedCss);

  // Rewrite remaining link hrefs
  $('link[href]').each((_, elem) => {
    const el = $(elem);
    const href = el.attr('href');
    if (href) {
      el.attr('href', resolveAbsoluteUrl(href, effectiveBaseUrl));
      el.removeAttr('crossorigin');
      el.removeAttr('integrity');
    }
  });

  // Rewrite <style> blocks url(...) and inline @import rules, and strip Elementor background lazyload blocker
  const styleNodes = $('style').toArray();
  await Promise.all(
    styleNodes.map(async (elem) => {
      const el = $(elem);
      if (el.attr('data-cx-inlined-from')) return;
      const css = el.html();
      if (css) {
        if (css.includes('e-lazyloaded') && /background-image\s*:\s*none/i.test(css)) {
          const cleaned = css
            .replace(/@media\s+screen\s+and\s+\(max-height:\s*\d+px\)\s*\{[^}]*e-lazyloaded[^}]*\}/gi, '')
            .replace(/[^{}]*:not\(\.e-lazyloaded\)[^{]*\{[^}]*background-image\s*:\s*none[^}]*\}/gi, '')
            .trim();
          if (!cleaned) {
            el.remove();
            return;
          }
          el.html(cleaned.replace(/<\/style/gi, '<\\/style'));
          return;
        }
        const rewritten = rewriteCssUrls(css, effectiveBaseUrl);
        const withImports = await inlineCssImports(
          rewritten,
          effectiveBaseUrl,
          effectiveBaseUrl,
          capturedCss,
        );
        el.html(withImports.replace(/<\/style/gi, '<\\/style'));
      }
    }),
  );

  // Rewrite inline style url(...)
  $('[style]').each((_, elem) => {
    const styleVal = $(elem).attr('style');
    if (styleVal && styleVal.toLowerCase().includes('url(')) {
      $(elem).attr('style', rewriteCssUrls(styleVal, effectiveBaseUrl));
    }
  });

  // Promote lazy-loaded backgrounds
  $('[data-bg], [data-background-image]').each((_, elem) => {
    const el = $(elem);
    const bg = el.attr('data-bg') || el.attr('data-background-image');
    if (bg) {
      const absBg = resolveAbsoluteUrl(bg, effectiveBaseUrl);
      const currentStyle = el.attr('style') || '';
      if (!currentStyle.toLowerCase().includes('background-image')) {
        el.attr('style', `${currentStyle}; background-image: url("${absBg}");`);
      }
    }
  });

  $('source[srcset]').each((_, elem) => {
    const el = $(elem);
    const srcset = el.attr('srcset');
    if (srcset) el.attr('srcset', rewriteSrcset(srcset, effectiveBaseUrl));
  });

  $('video[poster]').each((_, elem) => {
    const el = $(elem);
    const poster = el.attr('poster');
    if (poster) el.attr('poster', resolveAbsoluteUrl(poster, effectiveBaseUrl));
  });

  $('video[src], iframe[src], embed[src], audio[src]').each((_, elem) => {
    const el = $(elem);
    const src = el.attr('src');
    if (src) el.attr('src', resolveAbsoluteUrl(src, effectiveBaseUrl));
  });

  // Promote lazy-loaded iframes (YouTube / Vimeo / Wistia / Loom / PandaVideo / Bunny / VTurb / Cloudflare) and normalize referrer policy
  const videos: ExtractedVideo[] = [];
  let vidCounter = 1;

  // First hydrate any VTurb / ConverteAI players extracted from <script> tags
  for (const player of scriptDetectedPlayers) {
    let targetEl = $(`#vid_${player.playerId}, #vid-${player.playerId}, vturb-smartplayer[id*="${player.playerId}"]`).first();
    if (targetEl.length === 0) {
      targetEl = $(`[id*="${player.playerId}"]`).first();
    }
    if (targetEl.length === 0) continue;
    const vidId = targetEl.attr('data-cx-id') || `cx-vid-${vidCounter++}`;
    const existingThumbImg = targetEl.find('img').first().attr('src');
    const resolvedThumb = existingThumbImg
      ? resolveAbsoluteUrl(existingThumbImg, effectiveBaseUrl)
      : player.thumbUrl;
    targetEl.attr('data-cx-id', vidId);
    targetEl.attr('data-cx-video-box', 'true');
    targetEl.attr('data-cx-video-url', player.embedUrl);
    targetEl.attr('data-cx-video-embed', player.embedUrl);
    targetEl.attr('data-cx-video-type', 'converteai');
    targetEl.attr('data-cx-video-id', player.playerId);
    if (resolvedThumb) targetEl.attr('data-cx-video-thumb', resolvedThumb);
    const curStyle = targetEl.attr('style') || '';
    if (targetEl.find('img').length === 0 && resolvedThumb) {
      targetEl.html(
        `<div class="elementor-custom-embed-image-overlay" data-cx-video-trigger="true" style="position:relative;width:100%;aspect-ratio:16/9;overflow:hidden;cursor:pointer;display:flex;align-items:center;justify-content:center;background-image:url('${escapeHtmlAttr(resolvedThumb)}');background-size:cover;background-position:center;border-radius:inherit;">` +
          `<div class="elementor-custom-embed-play" data-cx-video-trigger="true" role="button" aria-label="Reproduzir vídeo" style="width:68px;height:68px;border-radius:9999px;background:rgba(0,0,0,0.68);border:2px solid #fff;display:flex;align-items:center;justify-content:center;">` +
            `<svg aria-hidden="true" width="26" height="26" viewBox="0 0 24 24" fill="#fff"><path d="M8 5v14l11-7z"/></svg>` +
          `</div></div>`,
      );
    } else if (!curStyle.includes('position')) {
      targetEl.attr('style', `${curStyle}; position: relative; cursor: pointer;`);
    }
    if (!videos.some((v) => v.id === vidId)) {
      videos.push({
        id: vidId,
        provider: 'converteai',
        url: player.embedUrl,
        embedUrl: player.embedUrl,
        thumbUrl: resolvedThumb || undefined,
        label: `Vídeo ${videos.length + 1}`,
      });
    }
  }

  $('iframe').each((_, elem) => {
    const el = $(elem);
    const lazySrc =
      el.attr('data-src') ||
      el.attr('data-lazy-src') ||
      el.attr('data-litespeed-src') ||
      el.attr('data-rocket-src') ||
      el.attr('data-embed-src') ||
      el.attr('data-original') ||
      '';
    const curSrc = el.attr('src') || '';
    if (lazySrc && (!curSrc || curSrc === 'about:blank' || curSrc.startsWith('data:'))) {
      el.attr('src', resolveAbsoluteUrl(lazySrc, effectiveBaseUrl));
    }
    const finalSrc = el.attr('src') || '';
    if (KNOWN_VIDEO_HOST_REGEX.test(finalSrc)) {
      const parsed = parseVideoEmbedInfo(finalSrc);
      const embedUrl = parsed ? parsed.embedUrl : finalSrc;
      const provider = parsed ? parsed.provider : 'generic';
      const thumbUrl = parsed?.thumbUrl || '';
      if (parsed) {
        el.attr('src', parsed.embedUrl);
        if (parsed.id) el.attr('data-cx-video-id', parsed.id);
      }
      el.attr('referrerpolicy', 'strict-origin-when-cross-origin');
      el.attr('allowfullscreen', '');
      if (!el.attr('allow')) {
        el.attr('allow', 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share');
      }
      const parentWidget = el.closest('[data-widget_type="video.default"], .elementor-widget-video');
      const targetBox = parentWidget.length > 0 ? parentWidget.first() : el.parent().length > 0 && el.parent().children('iframe').length === 1 && el.parent().is('div, figure') ? el.parent() : el;
      const vidId = targetBox.attr('data-cx-id') || `cx-vid-${vidCounter++}`;
      targetBox.attr('data-cx-id', vidId);
      targetBox.attr('data-cx-video-box', 'true');
      targetBox.attr('data-cx-video-url', finalSrc);
      targetBox.attr('data-cx-video-embed', embedUrl);
      targetBox.attr('data-cx-video-type', provider);
      if (parsed?.defaultRatio && !targetBox.attr('data-cx-video-ratio')) {
        targetBox.attr('data-cx-video-ratio', parsed.defaultRatio);
      }
      if (thumbUrl && !targetBox.attr('data-cx-video-thumb')) {
        targetBox.attr('data-cx-video-thumb', thumbUrl);
      }
      if (!videos.some((v) => v.id === vidId)) {
        videos.push({
          id: vidId,
          provider,
          url: finalSrc,
          embedUrl,
          thumbUrl: thumbUrl || undefined,
          label: el.attr('title') || `Vídeo ${videos.length + 1}`,
        });
      }
    }
  });

  // Tag direct HTML5 <video> elements (including lazy-loaded, empty, and wrapped players with play overlays/captions)
  $('video').each((_, elem) => {
    const el = $(elem);
    const attrW = parseFloat(el.attr('width') || '');
    const attrH = parseFloat(el.attr('height') || '');
    if (attrW === 0 || attrH === 0) return;

    const firstSource = el.find('source').first();
    const directSrc =
      el.attr('src') ||
      el.attr('data-src') ||
      el.attr('data-lazy-src') ||
      el.attr('data-video-src') ||
      el.attr('data-original') ||
      el.attr('data-mp4') ||
      el.attr('data-hls') ||
      firstSource.attr('src') ||
      firstSource.attr('data-src') ||
      firstSource.attr('data-lazy-src') ||
      '';
    const isBlobOrInvalid = /^blob:/i.test(directSrc.trim());
    const resolvedSrc = directSrc && !isBlobOrInvalid ? resolveAbsoluteUrl(directSrc, effectiveBaseUrl) : '';
    if (resolvedSrc) {
      if (!el.attr('src') && !firstSource.attr('src')) {
        el.attr('src', resolvedSrc);
      } else if (firstSource.length > 0 && !firstSource.attr('src')) {
        firstSource.attr('src', resolvedSrc);
      }
    }
    const posterRaw = el.attr('poster') || el.attr('data-poster') || '';
    const poster = posterRaw ? resolveAbsoluteUrl(posterRaw, effectiveBaseUrl) : '';
    if (poster && !el.attr('poster')) el.attr('poster', poster);

    // Promote compact single-video wrapper (holding custom play button / caption overlay) so clicking anywhere edits the video
    let targetBox: ReturnType<typeof $> = el;
    const parentWidget = el.closest('[data-widget_type="video.default"], .elementor-widget-video');
    if (parentWidget.length > 0) {
      targetBox = parentWidget.first();
    } else {
      let candidate = el.parent();
      let depth = 0;
      while (candidate.length > 0 && depth < 2) {
        const pTag = candidate[0]?.type === 'tag' ? candidate[0].tagName.toLowerCase() : '';
        if (!['div', 'figure', 'article', 'section'].includes(pTag)) break;
        if (candidate.find('video, iframe').length !== 1) break;
        if (candidate.find('h1, h2, h3, form, table, ul, ol').length > 0) break;
        const txtLen = candidate.text().replace(/\s+/g, ' ').trim().length;
        if (txtLen > 140) break;
        if (candidate.find('button, [role="button"], svg, img, .play, [class*="play" i], [aria-label*="play" i], [aria-label*="reproduzir" i]').length > 0 || txtLen > 0) {
          targetBox = candidate;
          if (pTag === 'section') break;
          candidate = candidate.parent();
          depth++;
          continue;
        }
        break;
      }
    }

    const vidId = targetBox.attr('data-cx-id') || el.attr('data-cx-id') || `cx-vid-${vidCounter++}`;
    targetBox.attr('data-cx-id', vidId);
    targetBox.attr('data-cx-video-box', 'true');
    if (resolvedSrc) {
      targetBox.attr('data-cx-video-url', resolvedSrc);
      targetBox.attr('data-cx-video-embed', resolvedSrc);
    }
    targetBox.attr('data-cx-video-type', 'direct');
    const innerThumbRaw = poster || targetBox.find('img').first().attr('src') || '';
    const innerThumb = innerThumbRaw ? resolveAbsoluteUrl(innerThumbRaw, effectiveBaseUrl) : '';
    if (innerThumb && !targetBox.attr('data-cx-video-thumb')) {
      targetBox.attr('data-cx-video-thumb', innerThumb);
    }
    if (!videos.some((v) => v.id === vidId)) {
      videos.push({
        id: vidId,
        provider: 'direct',
        url: resolvedSrc,
        embedUrl: resolvedSrc,
        thumbUrl: innerThumb || undefined,
        label: `Vídeo ${videos.length + 1}`,
      });
    }
  });

  // Hydrate Elementor lazy video widgets (YouTube, Vimeo, VideoPress, AND self-hosted MP4/external URLs)
  $('[data-widget_type="video.default"][data-settings], .elementor-widget-video[data-settings]').each((_, elem) => {
    const el = $(elem);
    const rawSettings = el.attr('data-settings') || '';
    if (!rawSettings) return;
    let settings: Record<string, unknown> = {};
    try {
      settings = JSON.parse(rawSettings);
    } catch {
      return;
    }
    const hostedObj =
      settings.hosted_url && typeof settings.hosted_url === 'object'
        ? (settings.hosted_url as { url?: string })
        : null;
    const externalObj =
      settings.external_url && typeof settings.external_url === 'object'
        ? (settings.external_url as { url?: string })
        : null;
    const rawVideoUrl = String(
      settings.youtube_url ||
        settings.vimeo_url ||
        settings.videopress_url ||
        hostedObj?.url ||
        externalObj?.url ||
        settings.video_url ||
        '',
    ).trim();
    const resolvedVideoUrl = rawVideoUrl ? resolveAbsoluteUrl(rawVideoUrl, effectiveBaseUrl) : '';
    const videoInfo = parseVideoEmbedInfo(resolvedVideoUrl);
    if (!videoInfo) return;

    const imageOverlayObj =
      settings.image_overlay && typeof settings.image_overlay === 'object'
        ? (settings.image_overlay as { url?: string })
        : null;
    const rawThumb =
      imageOverlayObj?.url && typeof imageOverlayObj.url === 'string'
        ? resolveAbsoluteUrl(imageOverlayObj.url, effectiveBaseUrl)
        : '';
    const thumbUrl = rawThumb || videoInfo.thumbUrl;
    const detectedRatio = mapElementorRatio(settings.aspect_ratio) || videoInfo.defaultRatio;

    const vidId = el.attr('data-cx-id') || `cx-vid-${vidCounter++}`;
    el.attr('data-cx-id', vidId);
    el.attr('data-cx-video-box', 'true');
    el.attr('data-cx-video-url', resolvedVideoUrl);
    el.attr('data-cx-video-embed', videoInfo.embedUrl);
    el.attr('data-cx-video-type', videoInfo.provider);
    if (detectedRatio && !el.attr('data-cx-video-ratio')) {
      el.attr('data-cx-video-ratio', detectedRatio);
    }
    if (videoInfo.id) el.attr('data-cx-video-id', videoInfo.id);
    if (thumbUrl) {
      el.attr('data-cx-video-thumb', thumbUrl);
    }

    let wrapper = el.find('.elementor-wrapper').first();
    if (wrapper.length === 0) {
      el.append('<div class="elementor-wrapper elementor-open-inline"></div>');
      wrapper = el.find('.elementor-wrapper').first();
    }

    const overlay = wrapper.find('.elementor-custom-embed-image-overlay').first();
    const effectiveRatio = detectedRatio || el.attr('data-cx-video-ratio') || '16 / 9';
    if (overlay.length > 0) {
      const existingStyle = overlay.attr('style') || '';
      if (thumbUrl && !existingStyle.toLowerCase().includes('background-image')) {
        overlay.attr(
          'style',
          `${existingStyle}; background-image: url("${escapeHtmlAttr(thumbUrl)}"); background-size: cover; background-position: center;`,
        );
      } else if (existingStyle.toLowerCase().includes('url(')) {
        overlay.attr('style', rewriteCssUrls(existingStyle, effectiveBaseUrl));
      }
      if (!existingStyle.toLowerCase().includes('min-height') && !existingStyle.toLowerCase().includes('aspect-ratio') && !overlay.find('img').length) {
        overlay.attr(
          'style',
          `${overlay.attr('style') || ''}; aspect-ratio: ${effectiveRatio}; background-size: cover; background-position: center; cursor: pointer;`,
        );
      }
      overlay.attr('data-cx-video-trigger', 'true');
      overlay.find('.elementor-custom-embed-play').attr('data-cx-video-trigger', 'true');
    } else if (wrapper.find('iframe, video').length === 0) {
      const bgStyle = thumbUrl
        ? `background-image: url('${escapeHtmlAttr(thumbUrl)}'); background-size: cover; background-position: center;`
        : 'background: #111111;';
      el.attr('data-cx-video-autoframe', 'true');
      wrapper.html(
        `<div class="elementor-custom-embed-image-overlay" data-cx-video-trigger="true" style="position:relative;width:100%;aspect-ratio:${effectiveRatio};border-radius:inherit;overflow:hidden;cursor:pointer;display:flex;align-items:center;justify-content:center;${bgStyle}">` +
          `<div class="elementor-custom-embed-play" data-cx-video-trigger="true" role="button" aria-label="Reproduzir vídeo" tabindex="0" style="width:72px;height:72px;border-radius:9999px;background:rgba(0,0,0,0.65);border:2px solid #ffffff;display:flex;align-items:center;justify-content:center;box-shadow:0 8px 24px rgba(0,0,0,0.35);">` +
            `<svg aria-hidden="true" width="28" height="28" viewBox="0 0 24 24" fill="#ffffff" xmlns="http://www.w3.org/2000/svg"><path d="M8 5v14l11-7z"/></svg>` +
          `</div>` +
        `</div>`,
      );
    }

    if (!videos.some((v) => v.id === vidId)) {
      videos.push({
        id: vidId,
        provider: videoInfo.provider,
        url: resolvedVideoUrl,
        embedUrl: videoInfo.embedUrl,
        thumbUrl: thumbUrl || undefined,
        label: `Vídeo ${videos.length + 1}`,
      });
    }
  });

  // Also handle generic lazy video wrappers, lite-youtube, vturb-smartplayer & custom play cards
  $(
    '[data-youtube-id], [data-yt-id], [data-videoid], [data-vimeo-id], [data-video-url], [data-video-src], [data-embed], [data-embed-url], [data-video], lite-youtube, vturb-smartplayer',
  ).each((_, elem) => {
    const el = $(elem);
    if (el.attr('data-cx-video-embed') || el.find('iframe, video').length > 0) return;
    if (el.closest('[data-cx-video-box="true"]').length > 0) return;
    const ytId = el.attr('data-youtube-id') || el.attr('data-yt-id') || el.attr('videoid') || el.attr('data-videoid') || '';
    const vmId = el.attr('data-vimeo-id') || '';
    const rawCandidate =
      el.attr('data-video-url') ||
      el.attr('data-video-src') ||
      el.attr('data-embed-url') ||
      el.attr('data-embed') ||
      el.attr('data-video') ||
      (ytId && /^[A-Za-z0-9_-]{11}$/.test(ytId) ? `https://youtu.be/${ytId}` : vmId ? `https://vimeo.com/${vmId}` : '');
    const vUrl = rawCandidate ? resolveAbsoluteUrl(rawCandidate, effectiveBaseUrl) : '';
    const videoInfo = parseVideoEmbedInfo(vUrl);
    if (!videoInfo) return;
    const vidId = el.attr('data-cx-id') || `cx-vid-${vidCounter++}`;
    el.attr('data-cx-id', vidId);
    el.attr('data-cx-video-box', 'true');
    el.attr('data-cx-video-url', vUrl);
    el.attr('data-cx-video-embed', videoInfo.embedUrl);
    el.attr('data-cx-video-type', videoInfo.provider);
    if (videoInfo.defaultRatio && !el.attr('data-cx-video-ratio')) {
      el.attr('data-cx-video-ratio', videoInfo.defaultRatio);
    }
    if (videoInfo.id) el.attr('data-cx-video-id', videoInfo.id);
    if (videoInfo.thumbUrl) {
      el.attr('data-cx-video-thumb', videoInfo.thumbUrl);
      if (!el.attr('style')?.toLowerCase().includes('background-image') && el.find('img').length === 0) {
        el.attr(
          'style',
          `${el.attr('style') || ''}; background-image: url("${escapeHtmlAttr(videoInfo.thumbUrl)}"); background-size: cover; background-position: center; aspect-ratio: ${videoInfo.defaultRatio || '16 / 9'}; cursor: pointer;`,
        );
      }
    }
    if (!videos.some((v) => v.id === vidId)) {
      videos.push({
        id: vidId,
        provider: videoInfo.provider,
        url: vUrl,
        embedUrl: videoInfo.embedUrl,
        thumbUrl: videoInfo.thumbUrl || undefined,
        label: `Vídeo ${videos.length + 1}`,
      });
    }
  });

  // Detect anchor cards that wrap a thumbnail/image and link directly to YouTube/Shorts/Vimeo/Loom
  $('a[href]').each((_, elem) => {
    const el = $(elem);
    if (el.attr('data-cx-video-box') || el.closest('[data-cx-video-box="true"]').length > 0) return;
    const href = el.attr('href') || '';
    if (!KNOWN_VIDEO_HOST_REGEX.test(href)) return;
    if (el.find('img').length === 0) return;
    const parsed = parseVideoEmbedInfo(resolveAbsoluteUrl(href, effectiveBaseUrl));
    if (!parsed) return;
    const imgSrc = el.find('img').first().attr('src') || '';
    const thumbUrl = imgSrc ? resolveAbsoluteUrl(imgSrc, effectiveBaseUrl) : parsed.thumbUrl;
    const vidId = el.attr('data-cx-id') || `cx-vid-${vidCounter++}`;
    el.attr('data-cx-id', vidId);
    el.attr('data-cx-video-box', 'true');
    el.attr('data-cx-video-url', href);
    el.attr('data-cx-video-embed', parsed.embedUrl);
    el.attr('data-cx-video-type', parsed.provider);
    if (parsed.defaultRatio && !el.attr('data-cx-video-ratio')) {
      el.attr('data-cx-video-ratio', parsed.defaultRatio);
    }
    if (thumbUrl) el.attr('data-cx-video-thumb', thumbUrl);
    if (!videos.some((v) => v.id === vidId)) {
      videos.push({
        id: vidId,
        provider: parsed.provider,
        url: href,
        embedUrl: parsed.embedUrl,
        thumbUrl: thumbUrl || undefined,
        label: `Vídeo ${videos.length + 1}`,
      });
    }
  });

  // Detect custom JS video facade cards (e.g. vertical 9:16 <img> or bg-image + centered Play button/SVG icon)
  const isPlayIndicatorEl = (node: ReturnType<typeof $>): boolean => {
    const label = `${node.attr('aria-label') || ''} ${node.attr('title') || ''} ${node.attr('class') || ''}`.toLowerCase();
    if (/(?:^|[\s_-])(?:play|reproduzir|assistir|play-btn|btn-play|video-play|play-button|play-icon|fa-play|lucide-play)(?:$|[\s_-])/i.test(label)) {
      return true;
    }
    const svgs = node.is('svg') ? node : node.find('svg');
    let hasPlayShape = false;
    svgs.each((_, s) => {
      const sel = $(s);
      const sLabel = `${sel.attr('aria-label') || ''} ${sel.attr('class') || ''}`.toLowerCase();
      if (/(?:^|[\s_-])(?:play|lucide-play|fa-play)(?:$|[\s_-])/.test(sLabel)) {
        hasPlayShape = true;
        return;
      }
      const poly = sel.find('polygon');
      if (poly.length === 1 && sel.find('path, circle, rect, line').length <= 1) {
        const pts = (poly.attr('points') || '').trim().split(/[\s,]+/).filter(Boolean);
        if (pts.length === 6) {
          hasPlayShape = true;
          return;
        }
      }
      sel.find('path').each((__, p) => {
        const d = ($(p).attr('d') || '').replace(/\s+/g, ' ').trim();
        if (
          /^(?:M\s*5\s*5\s*a\s*2\s*2|M\s*6\s*3\s*l\s*14\s*9|M\s*5\s*3\s*l\s*14\s*9|M\s*8\s*5\s*v\s*14|M\s*6\s*4\s*l\s*14\s*8|M\s*7\s*4\s*v\s*16)/i.test(d)
        ) {
          hasPlayShape = true;
        }
      });
    });
    return hasPlayShape;
  };

  $('div, figure').each((_, elem) => {
    const el = $(elem);
    if (el.attr('data-cx-video-box') === 'true' || el.closest('[data-cx-video-box="true"]').length > 0) return;
    if (el.closest('nav, .offer-topbar').length > 0) return;
    if (el.find('iframe, video, [data-cx-video-box="true"], h1, h2, h3, form, table, ul, ol').length > 0) return;
    const textLen = el.text().replace(/\s+/g, ' ').trim().length;
    if (textLen > 140) return;
    const imgs = el.find('img');
    const styleLower = (el.attr('style') || '').toLowerCase();
    const hasBgImage = /background(?:-image)?\s*:[^;]*url\(/i.test(styleLower);
    if (imgs.length === 0 && !hasBgImage) return;
    if (imgs.length > 1) return;
    const firstImg = imgs.first();
    const rawThumb =
      firstImg.attr('src') ||
      firstImg.attr('data-src') ||
      firstImg.attr('data-lazy-src') ||
      '';
    const thumbUrl = rawThumb ? resolveAbsoluteUrl(rawThumb, effectiveBaseUrl) : '';
    const inferredUrl = inferVideoUrlFromThumb(thumbUrl);

    const triggerCandidates = el.find('button, [role="button"], .play, [class*="play" i], [aria-label*="play" i], [aria-label*="reproduzir" i], [aria-label*="assistir" i], svg');
    if (triggerCandidates.length === 0 && !inferredUrl) return;
    let playTrigger: ReturnType<typeof $> | null = null;
    triggerCandidates.each((__, cand) => {
      const c = $(cand);
      if (isPlayIndicatorEl(c)) {
        playTrigger = c;
        return false;
      }
      return undefined;
    });
    if (!playTrigger && !inferredUrl) return;
    // Prefer the tightest wrapper (skip outer wrapper if a direct child div already qualifies)
    const childHasSame = el.children('div, figure').toArray().some((child) => {
      const ch = $(child);
      return (ch.find('img').length === 1 || /background(?:-image)?\s*:[^;]*url\(/i.test((ch.attr('style') || '').toLowerCase())) &&
        ch.find('button, [role="button"], [class*="play" i], svg').length > 0;
    });
    if (childHasSame) return;

    const inferredParsed = inferredUrl ? parseVideoEmbedInfo(inferredUrl) : null;
    const vidId = el.attr('data-cx-id') || `cx-vid-${vidCounter++}`;
    el.attr('data-cx-id', vidId);
    el.attr('data-cx-video-box', 'true');
    if (inferredParsed) {
      el.attr('data-cx-video-url', inferredUrl);
      el.attr('data-cx-video-embed', inferredParsed.embedUrl);
      el.attr('data-cx-video-type', inferredParsed.provider);
      if (inferredParsed.id) el.attr('data-cx-video-id', inferredParsed.id);
      if (inferredParsed.defaultRatio && !el.attr('data-cx-video-ratio')) {
        el.attr('data-cx-video-ratio', inferredParsed.defaultRatio);
      }
    } else {
      el.attr('data-cx-video-type', 'facade');
    }
    if (thumbUrl) el.attr('data-cx-video-thumb', thumbUrl);
    if (playTrigger) {
      const btnWrap = (playTrigger as ReturnType<typeof $>).closest('button, [role="button"], .play, [class*="play" i]');
      const btnElem = btnWrap.get(0);
      if (btnElem && btnElem.type === 'tag' && el.has(btnElem).length > 0) {
        btnWrap.attr('data-cx-video-trigger', 'true');
      } else {
        (playTrigger as ReturnType<typeof $>).attr('data-cx-video-trigger', 'true');
      }
    }
    if (!videos.some((v) => v.id === vidId)) {
      videos.push({
        id: vidId,
        provider: inferredParsed?.provider || 'facade',
        url: inferredUrl,
        embedUrl: inferredParsed?.embedUrl || '',
        thumbUrl: thumbUrl || inferredParsed?.thumbUrl || undefined,
        label: `Vídeo ${videos.length + 1}`,
      });
    }
  });

  // Handle images
  const images: ExtractedImage[] = [];
  let imgCounter = 1;
  $('img').each((_, elem) => {
    const el = $(elem);
    const currentSrc = el.attr('src') || '';
    const lazySrc =
      el.attr('data-src') ||
      el.attr('data-lazy-src') ||
      el.attr('data-original') ||
      el.attr('data-ll-src') ||
      el.attr('data-image') ||
      '';
    const lazySrcset = el.attr('data-srcset') || el.attr('data-lazy-srcset') || '';

    let chosenSrc = currentSrc;
    if (
      lazySrc &&
      (!chosenSrc ||
        chosenSrc.startsWith('data:image/svg') ||
        chosenSrc.includes('blank.gif') ||
        chosenSrc.includes('placeholder'))
    ) {
      chosenSrc = lazySrc;
    }

    if (chosenSrc) {
      chosenSrc = resolveAbsoluteUrl(chosenSrc, effectiveBaseUrl);
      el.attr('src', chosenSrc);
    }

    const activeSrcset = el.attr('srcset') || lazySrcset;
    if (activeSrcset) {
      el.attr('srcset', rewriteSrcset(activeSrcset, effectiveBaseUrl));
    }

    el.attr('loading', 'eager');
    el.attr('referrerpolicy', 'no-referrer');

    const insideVideoBox = el.closest('[data-cx-video-box="true"]').length > 0;
    const id = insideVideoBox ? '' : `cx-img-${imgCounter++}`;
    if (id) {
      el.attr('data-cx-id', id);
    }

    if (id && chosenSrc && !chosenSrc.startsWith('data:image/svg+xml')) {
      images.push({
        id,
        src: chosenSrc,
        alt: (el.attr('alt') || '').trim() || `Imagem ${imgCounter - 1}`,
      });
    }
  });

  // Fix Elementor / fade-in hidden sections & background lazyload blockers
  $('.e-con.e-parent, .e-con, [data-element_type="container"], [data-element_type="section"]').each((_, elem) => {
    $(elem).addClass('e-lazyloaded');
  });
  $('[style*="opacity:0"], [style*="opacity: 0"], .elementor-invisible').each((_, elem) => {
    const el = $(elem);
    el.removeClass('elementor-invisible');
    const st = el.attr('style') || '';
    if (/opacity\s*:\s*0(?:\s*;|$)/i.test(st)) {
      el.attr('style', st.replace(/opacity\s*:\s*0\s*;?/gi, 'opacity: 1;'));
    }
  });

  // Rewrite links and extract buttons/checkouts
  const buttons: ExtractedButton[] = [];
  let btnCounter = 1;
  $('a[href], button, [role="button"]').each((_, elem) => {
    const el = $(elem);
    const tag = elem.type === 'tag' ? elem.tagName.toLowerCase() : 'a';

    if (tag === 'a') {
      const rawHref = el.attr('href') || '';
      const absHref = resolveAbsoluteUrl(rawHref, effectiveBaseUrl);
      el.attr('href', absHref || '#');
      const target = (el.attr('target') || '').toLowerCase();
      if (target === '_top' || target === '_parent') {
        el.attr('target', '_blank');
      }

      const text = el.text().replace(/\s+/g, ' ').trim();
      const id = el.attr('data-cx-id') || `cx-link-${btnCounter++}`;
      el.attr('data-cx-id', id);

      const { isCheckout, provider } = detectCheckoutInfo(absHref, text);
      if (absHref && (text || isCheckout || el.find('img').length === 0)) {
        buttons.push({
          id,
          tag,
          text: text || (el.find('img').length > 0 ? 'Botão com imagem' : 'Link sem texto'),
          href: absHref,
          isCheckout,
          provider,
        });
      }
      return;
    }

    if (el.closest('a[href]').length === 0) {
      if (el.closest('[data-cx-video-box="true"], .elementor-widget-video').length > 0) return;
      const text = el.text().replace(/\s+/g, ' ').trim();
      const id = el.attr('data-cx-id') || `cx-btn-${btnCounter++}`;
      el.attr('data-cx-id', id);
      const dataHref = el.attr('data-href') || el.attr('data-url') || '';
      const resolvedDataHref = dataHref ? resolveAbsoluteUrl(dataHref, effectiveBaseUrl) : '';
      const { isCheckout, provider } = detectCheckoutInfo(resolvedDataHref, text);
      if (text || resolvedDataHref) {
        buttons.push({
          id,
          tag,
          text: text || 'Botão',
          href: resolvedDataHref || '#',
          isCheckout,
          provider: resolvedDataHref ? provider : isCheckout ? provider : 'Botão',
        });
      }
    }
  });

  // Tag text elements for visual editing
  let textCounter = 1;
  $('h1, h2, h3, h4, h5, h6, p, li, blockquote, label, span, strong, b').each((_, elem) => {
    const el = $(elem);
    if (el.attr('data-cx-id')) return;
    if (el.closest('a[href], button, [data-cx-video-box="true"]').length > 0) return;
    const tag = elem.type === 'tag' ? elem.tagName.toLowerCase() : 'span';
    const text = el.text().replace(/\s+/g, ' ').trim();
    if (!text) return;

    if (
      (tag === 'span' || tag === 'strong' || tag === 'b') &&
      el.children('div, p, h1, h2, h3, h4, ul, ol').length > 0
    ) {
      return;
    }
    el.attr('data-cx-id', `cx-txt-${textCounter++}`);
  });

  // Also tag leaf <div> elements with direct text (e.g., countdown labels, badges, social proof pills)
  $('div').each((_, elem) => {
    const el = $(elem);
    if (el.attr('data-cx-id')) return;
    if (el.closest('a[href], button, [role="button"], [data-cx-video-box="true"]').length > 0) return;
    if (el.children('div, p, h1, h2, h3, h4, h5, h6, ul, ol, img, svg, video, iframe, button, a, input, select, textarea').length > 0) return;
    if (el.find('[data-cx-id]').length > 0) return;
    const text = el.text().replace(/\s+/g, ' ').trim();
    if (!text || text.length > 300) return;
    el.attr('data-cx-id', `cx-txt-${textCounter++}`);
  });

  // Tag FAQ / Accordion question titles universally (Elementor nested accordion <summary>, classic accordion, Bootstrap, Radix, native <details>/<summary>, etc.)
  $('.e-n-accordion-item-title-text, .elementor-accordion-title, .accordion-button, .faq-question, .faq-title, [data-accordion-trigger], [role="tab"]').each((_, elem) => {
    const el = $(elem);
    if (el.attr('data-cx-id')) return;
    if (el.closest('[data-cx-video-box="true"]').length > 0) return;
    const text = el.text().replace(/\s+/g, ' ').trim();
    if (!text) return;
    el.attr('data-cx-id', `cx-txt-${textCounter++}`);
  });

  $('summary, .elementor-tab-title, .e-n-accordion-item-title').each((_, elem) => {
    const el = $(elem);
    if (el.attr('data-cx-id')) return;
    // Prefer inner dedicated title text element so editing text never removes chevron/plus icons
    if (el.find('[data-cx-id^="cx-txt-"]').length > 0) return;
    const text = el.text().replace(/\s+/g, ' ').trim();
    if (!text) return;
    el.attr('data-cx-id', `cx-txt-${textCounter++}`);
  });

  // Also tag plain text containers inside FAQ/accordion panels (e.g. Radix UI <div role="region"><div>Resposta</div></div>)
  $('[role="region"] div, [role="region"], details > div').each((_, elem) => {
    const el = $(elem);
    if (el.attr('data-cx-id')) return;
    if (el.closest('a[href], button').length > 0) return;
    if (el.find('div, p, h1, h2, h3, h4, ul, ol, button, a').length > 0) return;
    const text = el.text().replace(/\s+/g, ' ').trim();
    if (!text) return;
    el.attr('data-cx-id', `cx-txt-${textCounter++}`);
  });

  // Tag standalone emoji divs & icons (SVG / <i>) so users can edit, swap, recolor, or delete emojis/X icons
  let iconCounter = 1;
  $('i, em').each((_, elem) => {
    const el = $(elem);
    if (el.attr('data-cx-id')) return;
    if (el.closest('a[href], button, [role="button"]').length > 0) return;
    const cls = (el.attr('class') || '').toLowerCase();
    const isIconClass = /\b(fa|fas|far|fab|fal|fad|bi|ri|ti|mdi|lucide|icon|material-icons|eicon)\b|fa-|bi-|ri-|icon-/.test(cls);
    const text = el.text().replace(/\s+/g, ' ').trim();
    if (!isIconClass && (!text || text.length > 8)) return;
    if (el.children().length > 0 && !isIconClass) return;
    el.attr('data-cx-id', `cx-ico-${iconCounter++}`);
  });

  $('svg').each((_, elem) => {
    const el = $(elem);
    if (el.attr('data-cx-id')) return;
    if (el.closest('a[href], button, [role="button"]').length > 0) return;
    const w = parseFloat(el.attr('width') || '');
    const h = parseFloat(el.attr('height') || '');
    if ((!Number.isNaN(w) && w > 140) || (!Number.isNaN(h) && h > 140)) return;
    el.attr('data-cx-id', `cx-ico-${iconCounter++}`);
  });

  $('div').each((_, elem) => {
    const el = $(elem);
    if (el.attr('data-cx-id')) return;
    if (el.closest('a[href], button, [role="button"]').length > 0) return;
    if (el.children().length > 0) return;
    const text = el.text().replace(/\s+/g, ' ').trim();
    if (!text || text.length > 10) return;
    if (/[\p{Extended_Pictographic}\u2713-\u2718\u274C\u274E\u26A0\u26D4\u2B50\u2605\u2606\u00D7\u2297\u2298]/u.test(text)) {
      el.attr('data-cx-id', `cx-txt-${textCounter++}`);
    }
  });

  const pageTitle =
    $('title').first().text().replace(/\s+/g, ' ').trim() || new URL(finalUrl).hostname;
  const bodyTextLength = $('body').text().replace(/\s+/g, ' ').trim().length;
  const warnings: string[] = [];

  if (bodyTextLength < 100) {
    warnings.push(
      'Esta página retornou muito pouco texto visível mesmo após a renderização. Ela pode exigir login ou bloquear acesso automatizado.',
    );
  }

  return {
    title: pageTitle,
    html: $.html(),
    buttons,
    images,
    videos,
    warnings,
    effectiveBaseUrl,
  };
}

async function startServer() {
  const app = express();
  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    }),
  );

  // Admin API, public platform status, user notifications/tickets, and HMAC payment webhook
  registerAdminRoutes(app);

  app.get('/api/plans', (_req, res) => {
    return res.json({
      plans: PLAN_ORDER.map((id) => PLANS[id]),
    });
  });

  app.get('/api/auth/me', async (req, res) => {
    const authCtx = await verifyFirebaseRequest(req);
    if (!authCtx) {
      return res.status(401).json({ error: 'Token de autenticação ausente ou inválido.' });
    }
    const uid = authCtx.decoded.uid;
    const entitlement = await fetchAuthoritativeUserPlan(uid, authCtx.token);
    const planDef = getPlanDefinition(entitlement.plan);
    return res.json({
      uid,
      email: authCtx.decoded.email || '',
      emailVerified: Boolean(authCtx.decoded.email_verified),
      plan: entitlement.plan,
      planName: getPlanDisplayName(entitlement.plan),
      planStatus: entitlement.status,
      subscriptionsEnabled: entitlement.subscriptionsEnabled,
      expired: entitlement.expired,
      permissions: planDef?.permissions || null,
      projectCount: entitlement.projectCount,
      clonesUsedToday: getDailyClonesUsed(uid),
    });
  });

  app.post('/api/plans/check', async (req, res) => {
    const authCtx = await verifyFirebaseRequest(req);
    if (!authCtx) {
      return res.status(401).json({ error: 'Token de autenticação ausente ou inválido.' });
    }
    const uid = authCtx.decoded.uid;
    const entitlement = await fetchAuthoritativeUserPlan(uid, authCtx.token);
    const planDef = getPlanDefinition(entitlement.plan);

    const action = typeof req.body?.action === 'string' ? req.body.action : '';
    const feature = typeof req.body?.feature === 'string' ? req.body.feature : '';

    if (action === 'create_project') {
      const check = canCreateMoreProjects(
        entitlement.plan,
        entitlement.projectCount,
        entitlement.subscriptionsEnabled,
        entitlement.customMaxProjects,
      );
      return res.json({
        allowed: check.allowed,
        plan: entitlement.plan,
        subscriptionsEnabled: entitlement.subscriptionsEnabled,
        projectCount: entitlement.projectCount,
        maxProjects: check.maxProjects,
        requiredPlan: check.requiredPlan || null,
      });
    }

    if (feature && VALID_PLAN_FEATURES.has(feature as PlanFeatureKey)) {
      const key = feature as PlanFeatureKey;
      const allowed = hasPlanFeature(entitlement.plan, key, entitlement.subscriptionsEnabled);
      return res.json({
        allowed,
        feature: key,
        plan: entitlement.plan,
        subscriptionsEnabled: entitlement.subscriptionsEnabled,
        requiredPlan: allowed ? null : getRequiredPlanForFeature(key),
      });
    }

    return res.status(400).json({
      error: 'Informe uma ação ou recurso válido para verificação de plano.',
      plan: entitlement.plan,
      subscriptionsEnabled: entitlement.subscriptionsEnabled,
      permissions: planDef?.permissions || null,
    });
  });

  app.post('/api/clone', async (req, res) => {
    const authCtx = await verifyFirebaseRequest(req);
    if (!authCtx) {
      return res.status(401).json({
        error: 'Entre na sua conta para clonar páginas.',
      });
    }

    const uid = authCtx.decoded.uid;
    const isAdminUser =
      uid === PRIMARY_ADMIN_UID ||
      authCtx.decoded.admin === true ||
      (authCtx.decoded.email === PRIMARY_ADMIN_EMAIL && authCtx.decoded.email_verified === true);

    if (!isAdminUser) {
      try {
        const userSnap = await fetch(`${FIRESTORE_DOCS_BASE}/users/${encodeURIComponent(uid)}`, {
          method: 'GET',
          headers: { Authorization: `Bearer ${authCtx.token}`, Accept: 'application/json' },
        });
        if (userSnap.ok) {
          const docBody = (await userSnap.json()) as {
            fields?: { suspended?: { booleanValue?: boolean } };
          };
          if (docBody.fields?.suspended?.booleanValue === true) {
            return res.status(403).json({
              error: 'Sua conta está suspensa. Entre em contato com o suporte.',
            });
          }
        }
      } catch {
        // Non-fatal check
      }
    }

    const entitlement = await fetchAuthoritativeUserPlan(uid, authCtx.token);
    const planDef = getPlanDefinition(entitlement.plan);
    const planName = getPlanDisplayName(entitlement.plan);

    // Only enforce subscription limits once the admin enables subscriptions
    if (entitlement.subscriptionsEnabled && !isAdminUser) {
      const projectCheck = canCreateMoreProjects(
        entitlement.plan,
        entitlement.projectCount,
        true,
        entitlement.customMaxProjects,
      );
      if (!projectCheck.allowed) {
        return res.status(403).json({
          error:
            entitlement.plan === 'trial'
              ? 'As assinaturas estão ativas. Escolha o plano Standard, Pro ou Enterprise para continuar.'
              : `Seu plano ${planName} permite até ${projectCheck.maxProjects} projetos salvos. Faça upgrade para continuar clonando.`,
          upgradeRequired: true,
          requiredPlan: projectCheck.requiredPlan || 'standard',
          plan: entitlement.plan,
        });
      }

      const maxClonesPerDay = planDef?.permissions.maxClonesPerDay ?? 0;
      const usedToday = getDailyClonesUsed(uid);
      if (maxClonesPerDay !== -1 && usedToday >= maxClonesPerDay) {
        return res.status(429).json({
          error: `Você atingiu o limite diário de ${maxClonesPerDay} clonagens do plano ${planName}.`,
          upgradeRequired: true,
          plan: entitlement.plan,
        });
      }
    }

    try {
      const rawUrl = typeof req.body?.url === 'string' ? req.body.url : '';
      const normalized = normalizeIncomingUrl(rawUrl);
      if (!normalized) {
        return res.status(400).json({ error: 'Informe uma URL válida para clonar.' });
      }

      let rawHtml = '';
      let finalUrl = normalized;
      let renderMode: 'static' | 'browser' = 'static';
      let needsBrowser = false;

      try {
        const staticRes = await fetchPublicResource(
          normalized,
          'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          MAX_HTML_BYTES,
        );

        if (
          staticRes.contentType &&
          !staticRes.contentType.includes('text/html') &&
          !staticRes.contentType.includes('application/xhtml+xml') &&
          !staticRes.contentType.includes('text/plain')
        ) {
          return res.status(400).json({
            error: `A URL retornou um formato não suportado (${staticRes.contentType.split(';')[0]}). Cole o link de uma página HTML.`,
          });
        }

        rawHtml = decodeHtmlBuffer(staticRes.buffer, staticRes.contentType);
        finalUrl = staticRes.finalUrl;
        needsBrowser = shouldUseHeadlessBrowser(rawHtml);
      } catch (staticErr) {
        // Retry with real headless browser in case site blocks plain HTTP fetches
        if (findChromiumExecutable()) {
          needsBrowser = true;
        } else {
          throw staticErr;
        }
      }

      let capturedCss: Map<string, string> | undefined;
      if (needsBrowser) {
        try {
          const rendered = await renderWithHeadlessBrowser(finalUrl);
          rawHtml = rendered.html;
          finalUrl = rendered.finalUrl;
          capturedCss = rendered.capturedCss;
          renderMode = 'browser';
        } catch (browserErr) {
          if (!rawHtml) {
            throw browserErr;
          }
          // Fall back to static HTML if browser render fails after static fetch succeeded
        }
      }

      const parsed = await transformClonedHtml(rawHtml, finalUrl, capturedCss);
      const domain = new URL(finalUrl).hostname.replace(/^www\./, '');
      const clonesUsedToday = incrementDailyClones(uid);

      return res.json({
        sourceUrl: normalized,
        finalUrl,
        domain,
        title: parsed.title,
        html: parsed.html,
        buttons: parsed.buttons,
        images: parsed.images,
        videos: parsed.videos,
        warnings: parsed.warnings,
        renderMode,
        plan: entitlement.plan,
        clonesUsedToday,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Não foi possível capturar o site informado.';
      return res.status(422).json({ error: message });
    }
  });

  app.get('/api/proxy-asset', async (req, res) => {
    try {
      const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
      const normalized = normalizeIncomingUrl(rawUrl);
      if (!normalized) {
        return res.status(400).json({ error: 'URL do recurso ausente.' });
      }

      const { buffer, contentType } = await fetchPublicResource(
        normalized,
        'image/*,text/css,font/*,*/*;q=0.5',
        MAX_ASSET_BYTES,
      );

      const allowed =
        contentType.startsWith('image/') ||
        contentType.startsWith('text/css') ||
        contentType.startsWith('font/') ||
        contentType.includes('woff') ||
        contentType.includes('svg');

      if (!allowed) {
        return res.status(415).json({ error: 'Tipo de arquivo não suportado para empacotamento.' });
      }

      res.setHeader('Content-Type', contentType.split(';')[0] || 'application/octet-stream');
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.send(buffer);
    } catch {
      return res.status(404).end();
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `ClonerX server listening on http://localhost:${PORT} (browser: ${findChromiumExecutable() ? 'enabled' : 'unavailable'})`,
    );
  });
}

void startServer();
