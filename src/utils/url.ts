export function normalizeUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return 'https://exemplo.com/oferta';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export function extractDomain(rawUrl: string): string {
  const normalized = normalizeUrl(rawUrl);
  try {
    const parsed = new URL(normalized);
    return parsed.hostname.replace(/^www\./, '');
  } catch {
    return (
      rawUrl
        .replace(/^https?:\/\//i, '')
        .replace(/^www\./, '')
        .split('/')[0] || 'oferta-exemplo.com.br'
    );
  }
}

export function extractSlugLabel(rawUrl: string): string {
  const normalized = normalizeUrl(rawUrl);
  try {
    const parsed = new URL(normalized);
    const segment = parsed.pathname.split('/').filter(Boolean).pop();
    if (!segment) return '';
    return segment.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  } catch {
    return '';
  }
}

const NON_CHECKOUT_HOSTS: Array<{ hosts: string[]; label: string }> = [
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

const CHECKOUT_PROVIDERS: Array<{ hosts: string[]; name: string }> = [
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
  { hosts: ['hub.la'], name: 'Hubla' },
  { hosts: ['stripe.com'], name: 'Stripe' },
  { hosts: ['mercadopago.com', 'mpago.la'], name: 'Mercado Pago' },
  { hosts: ['pagseguro.uol.com.br', 'pagbank.com.br'], name: 'PagBank' },
  { hosts: ['asaas.com'], name: 'Asaas' },
  { hosts: ['lowify.com'], name: 'Lowify' },
  { hosts: ['pepper.com.br'], name: 'Pepper' },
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

const CHECKOUT_START_RE =
  /^(pay|payment|payments|checkout|chk|pagar|pagamento|payfast|seguro|buy|order|billing|cart|carrinho)\./i;

const CHECKOUT_SUBDOMAIN_RE =
  /(^|\.)(pay|payment|payments|checkout|chk|pagar|pagamento|payfast|seguro|buy|order|billing|cart|carrinho)(\.|$)/i;

const CHECKOUT_PATH_RE =
  /\/(checkout|pay|payment|pagamento|finalizar|finalizar-compra|pagar|order|cart|carrinho)(\/|$)/i;

const NON_CHECKOUT_PATH_RE =
  /\/(suporte|support|ajuda|help|termos|terms|privacidade|privacy|politica|policy|contato|contact|atendimento|faq)(\/|$)/i;

function getProviderNameFromStart(withoutProto: string): string | null {
  const lower = withoutProto.toLowerCase();
  if (lower.startsWith('pay.kirvano') || lower.includes('.kirvano.')) return 'Kirvano';
  if (lower.startsWith('pay.kiwify') || lower.includes('.kiwify.')) return 'Kiwify';
  if (lower.startsWith('pay.hotmart') || lower.startsWith('go.hotmart') || lower.includes('.hotmart.')) return 'Hotmart';
  if (lower.startsWith('sun.eduzz') || lower.startsWith('chk.eduzz') || lower.includes('.eduzz.')) return 'Eduzz';
  if (lower.startsWith('ev.braip') || lower.includes('.braip.')) return 'Braip';
  if (lower.startsWith('pay.cakto') || lower.includes('.cakto.')) return 'Cakto';
  if (lower.startsWith('payfast.greenn') || lower.includes('.greenn.')) return 'Greenn';
  if (lower.startsWith('go.perfectpay') || lower.includes('.perfectpay.')) return 'PerfectPay';
  if (lower.startsWith('app.monetizze') || lower.includes('.monetizze.')) return 'Monetizze';
  if (lower.startsWith('payment.ticto') || lower.includes('.ticto.')) return 'Ticto';
  if (lower.startsWith('pay.lowify') || lower.includes('.lowify.')) return 'Lowify';
  if (lower.startsWith('pay.pepper') || lower.includes('.pepper.')) return 'Pepper';
  if (lower.startsWith('pay.hub.la') || lower.startsWith('hub.la')) return 'Hubla';
  if (lower.startsWith('buy.stripe') || lower.startsWith('checkout.stripe')) return 'Stripe';
  if (CHECKOUT_START_RE.test(withoutProto)) return 'Checkout (pay.)';
  return null;
}

export function classifyCheckoutLink(rawUrl: string): { isCheckout: boolean; provider: string } {
  const trimmed = (rawUrl || '').trim();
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

  // Strip protocol (http://, https://, //) and optional www. so prefix detection works on ANY format:
  // e.g. http://pay.kirvano, https://pay.kiwify.com.br/..., //pay.hotmart.com/..., pay.exemplo...
  const withoutProto = trimmed.replace(/^(https?:)?\/\//i, '').replace(/^www\./i, '');
  const firstSegment = withoutProto.split(/[/?#]/)[0].toLowerCase();

  // Explicitly exclude WhatsApp, Telegram, social networks, and support platforms first
  for (const group of NON_CHECKOUT_HOSTS) {
    if (group.hosts.some((h) => firstSegment === h || firstSegment.endsWith(`.${h}`))) {
      return { isCheckout: false, provider: group.label };
    }
  }

  // Primary prefix check: matches ANY checkout platform starting with pay., checkout., chk., etc.
  if (CHECKOUT_START_RE.test(withoutProto)) {
    return {
      isCheckout: true,
      provider: getProviderNameFromStart(withoutProto) || 'Checkout (pay.)',
    };
  }

  // Known checkout / payment gateways (hostname match, e.g. sun.eduzz.com, lastlink.com, hotm.art)
  for (const p of CHECKOUT_PROVIDERS) {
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

  // Exclude support/legal/help pages even if hosted on a main domain
  if (NON_CHECKOUT_PATH_RE.test(pathname)) {
    return { isCheckout: false, provider: 'Suporte / Institucional' };
  }

  // Nested checkout subdomains like sub.pay.exemplo.com or checkout.exemplo.com
  if (CHECKOUT_SUBDOMAIN_RE.test(host)) {
    return { isCheckout: true, provider: 'Checkout detectado' };
  }

  // Generic checkout path segments like /checkout, /pay/..., /pagamento, ?checkout=
  if (CHECKOUT_PATH_RE.test(pathname) || /(^|[&?])(checkout|pay)=/i.test(parsed.search)) {
    return { isCheckout: true, provider: 'Checkout detectado' };
  }

  return { isCheckout: false, provider: 'Link externo' };
}

export function isStrictCheckoutUrl(url: string): boolean {
  return classifyCheckoutLink(url).isCheckout;
}

export function detectCheckoutProvider(url: string): string {
  return classifyCheckoutLink(url).provider;
}

export function sanitizeHref(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '#';
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('javascript:') || lower.startsWith('data:') || lower.startsWith('vbscript:')) {
    return '#';
  }
  if (
    lower.startsWith('http://') ||
    lower.startsWith('https://') ||
    lower.startsWith('mailto:') ||
    lower.startsWith('tel:') ||
    trimmed.startsWith('#')
  ) {
    return trimmed;
  }
  return `https://${trimmed}`;
}

export function sanitizeImageSrc(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('javascript:') || lower.startsWith('vbscript:')) {
    return '';
  }
  if (lower.startsWith('data:')) {
    if (/^data:image\/(png|jpeg|jpg|gif|webp|avif);base64,[a-z0-9+/=\s]+$/i.test(trimmed)) {
      return trimmed;
    }
    return '';
  }
  if (lower.startsWith('http://') || lower.startsWith('https://') || trimmed.startsWith('/')) {
    return trimmed;
  }
  return `https://${trimmed}`;
}

export function formatRelativeDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Agora';
  const diffMs = Date.now() - date.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return 'Agora mesmo';
  if (diffMin < 60) return `Há ${diffMin} min`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `Há ${diffHours} h`;
  return date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

export function slugifyFilename(value: string): string {
  return (
    value
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'clonerx-pagina'
  );
}
