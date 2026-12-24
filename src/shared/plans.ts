export type PaidPlanId = 'standard' | 'pro' | 'enterprise';

export type PlanId = 'trial' | PaidPlanId;

export type PlanStatus = 'trial_access' | 'active' | 'trialing' | 'past_due' | 'canceled';

export type PlanFeatureKey =
  | 'cloning'
  | 'visualEditor'
  | 'checkoutLinks'
  | 'htmlExport'
  | 'zipExport'
  | 'cloudSync'
  | 'customCode'
  | 'aiPageCreation'
  | 'sitePublishing'
  | 'subdomains'
  | 'priorityRender'
  | 'whiteLabelExport'
  | 'prioritySupport'
  | 'exclusiveSupport'
  | 'teamAccess';

export interface PlanPermissions {
  maxProjects: number; // -1 = unlimited / custom
  maxPublishedSites: number; // -1 = unlimited / custom
  maxClonesPerDay: number; // -1 = unlimited
  aiCreditsLimit: number; // -1 = custom / unlimited (independent from project limit)
  storageLimitMB: number; // -1 = custom / unlimited
  maxTeamMembers: number;
  allowCloning: boolean;
  allowVisualEditor: boolean;
  allowCheckoutLinks: boolean;
  allowHtmlExport: boolean;
  allowCloudSync: boolean;
  allowZipExport: boolean;
  allowCustomCode: boolean;
  allowAiPageCreation: boolean;
  allowSitePublishing: boolean;
  allowSubdomains: boolean;
  allowPriorityRender: boolean;
  allowWhiteLabelExport: boolean;
  allowPrioritySupport: boolean;
  allowExclusiveSupport: boolean;
  allowTeamAccess: boolean;
}

export interface PlanDefinition {
  id: PaidPlanId;
  name: string;
  tagline: string;
  priceMonthlyBRL: number;
  contactOnly?: boolean;
  ctaLabel?: string;
  badgeLabel?: string;
  highlighted?: boolean;
  active: boolean;
  permissions: PlanPermissions;
  highlights: string[];
}

export const PLAN_ORDER: PaidPlanId[] = ['standard', 'pro', 'enterprise'];

export const TRIAL_ACCESS_LABEL = 'Acesso de teste';

export const PLANS: Record<PaidPlanId, PlanDefinition> = {
  standard: {
    id: 'standard',
    name: 'Standard',
    tagline: 'Essencial para clonar, editar e exportar suas páginas de venda.',
    priceMonthlyBRL: 49.9,
    contactOnly: false,
    ctaLabel: 'Assinar Standard',
    highlighted: false,
    active: false, // Deactivated while platform is in testing mode
    permissions: {
      maxProjects: 5,
      maxPublishedSites: 0,
      maxClonesPerDay: 25,
      aiCreditsLimit: 0,
      storageLimitMB: 100,
      maxTeamMembers: 1,
      allowCloning: true,
      allowVisualEditor: true,
      allowCheckoutLinks: true,
      allowHtmlExport: true,
      allowCloudSync: true,
      allowZipExport: true,
      allowCustomCode: true,
      allowAiPageCreation: false,
      allowSitePublishing: false,
      allowSubdomains: false,
      allowPriorityRender: false,
      allowWhiteLabelExport: false,
      allowPrioritySupport: false,
      allowExclusiveSupport: false,
      allowTeamAccess: false,
    },
    highlights: [
      'Até 5 projetos',
      'Clonar páginas',
      'Edição visual de páginas',
      'Configuração de links de checkout',
      'Exportação de arquivos HTML',
      'Suporte padrão',
    ],
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    tagline: 'Ideal para escalar operações com criação por IA e publicação integrada.',
    priceMonthlyBRL: 99.9,
    contactOnly: false,
    ctaLabel: 'Assinar Pro',
    badgeLabel: 'Recomendado',
    highlighted: true,
    active: false, // Deactivated while platform is in testing mode
    permissions: {
      maxProjects: 15,
      maxPublishedSites: 15,
      maxClonesPerDay: 150,
      aiCreditsLimit: 500,
      storageLimitMB: 500,
      maxTeamMembers: 3,
      allowCloning: true,
      allowVisualEditor: true,
      allowCheckoutLinks: true,
      allowHtmlExport: true,
      allowCloudSync: true,
      allowZipExport: true,
      allowCustomCode: true,
      allowAiPageCreation: true,
      allowSitePublishing: true,
      allowSubdomains: true,
      allowPriorityRender: true,
      allowWhiteLabelExport: true,
      allowPrioritySupport: true,
      allowExclusiveSupport: false,
      allowTeamAccess: true,
    },
    highlights: [
      'Todas as funcionalidades do Standard',
      'Até 15 projetos',
      'Criação de páginas do zero com IA',
      'Publicação de sites na plataforma',
      '500 Créditos de IA/mês (criação de página)',
      'Subdomínios inclusos',
      'Suporte prioritário',
    ],
  },
  enterprise: {
    id: 'enterprise',
    name: 'Enterprise',
    tagline: 'Recursos sob medida com créditos e limites negociados diretamente.',
    priceMonthlyBRL: 0,
    contactOnly: true,
    ctaLabel: 'Entrar em contato',
    highlighted: false,
    active: false, // Deactivated while platform is in testing mode
    permissions: {
      maxProjects: 15,
      maxPublishedSites: -1,
      maxClonesPerDay: -1,
      aiCreditsLimit: -1,
      storageLimitMB: -1,
      maxTeamMembers: 10,
      allowCloning: true,
      allowVisualEditor: true,
      allowCheckoutLinks: true,
      allowHtmlExport: true,
      allowCloudSync: true,
      allowZipExport: true,
      allowCustomCode: true,
      allowAiPageCreation: true,
      allowSitePublishing: true,
      allowSubdomains: true,
      allowPriorityRender: true,
      allowWhiteLabelExport: true,
      allowPrioritySupport: true,
      allowExclusiveSupport: true,
      allowTeamAccess: true,
    },
    highlights: [
      'Todas as funcionalidades do Pro',
      'Limite de 15 projetos (personalizável)',
      'Quantidade personalizada de créditos de IA',
      'Limites personalizados de armazenamento e publicação',
      'Atendimento exclusivo',
      'Preço negociado diretamente com o administrador',
    ],
  },
};

export function isPaidPlanId(value: unknown): value is PaidPlanId {
  return value === 'standard' || value === 'pro' || value === 'enterprise';
}

export function isValidPlanId(value: unknown): value is PlanId {
  return value === 'trial' || isPaidPlanId(value);
}

/**
 * Safely normalizes legacy plan identifiers saved previously in Firestore
 * (`free` -> `trial`, `starter` -> `standard`, `agency` -> `enterprise`).
 */
export function normalizePlanId(raw: unknown): PlanId {
  if (typeof raw !== 'string') return 'trial';
  const v = raw.trim().toLowerCase();
  if (v === 'standard' || v === 'pro' || v === 'enterprise') return v;
  if (v === 'starter') return 'standard';
  if (v === 'agency' || v === 'premium') return 'enterprise';
  return 'trial';
}

export function isValidPlanStatus(value: unknown): value is PlanStatus {
  return (
    value === 'trial_access' ||
    value === 'active' ||
    value === 'trialing' ||
    value === 'past_due' ||
    value === 'canceled'
  );
}

/**
 * Resolves the effective plan for a user.
 * When a user has no paid subscription (or it is expired/canceled), they are
 * classified as `trial` ("Acesso de teste") — never as a permanent free plan or paying subscriber.
 */
export function resolveEffectivePlan(
  rawPlan: unknown,
  rawStatus: unknown,
  expiresAtMs?: number | null,
): { plan: PlanId; status: PlanStatus; expired: boolean } {
  const plan = normalizePlanId(rawPlan);
  const status: PlanStatus = isValidPlanStatus(rawStatus) ? rawStatus : 'trial_access';

  if (plan === 'trial') {
    return { plan: 'trial', status: 'trial_access', expired: false };
  }

  const now = Date.now();
  const isExpired =
    typeof expiresAtMs === 'number' && Number.isFinite(expiresAtMs) && expiresAtMs < now;
  const isInactive = status === 'canceled' || status === 'past_due';

  if (isExpired || isInactive) {
    return { plan: 'trial', status: status === 'canceled' ? 'canceled' : 'past_due', expired: true };
  }

  return { plan, status: status === 'trial_access' ? 'active' : status, expired: false };
}

export function getPlanDisplayName(plan: PlanId | string): string {
  const norm = normalizePlanId(plan);
  if (norm === 'trial') return TRIAL_ACCESS_LABEL;
  return PLANS[norm].name;
}

export function getPlanDefinition(plan: PlanId): PlanDefinition | null {
  if (plan === 'trial') return null;
  return PLANS[plan] || null;
}

export function hasPlanFeature(
  plan: PlanId,
  feature: PlanFeatureKey,
  subscriptionsEnabled = false,
): boolean {
  // While subscription enforcement is disabled (testing mode), keep features unlocked
  if (!subscriptionsEnabled) return true;
  const def = getPlanDefinition(plan);
  if (!def) return false;
  const perms = def.permissions;
  switch (feature) {
    case 'cloning':
      return perms.allowCloning;
    case 'visualEditor':
      return perms.allowVisualEditor;
    case 'checkoutLinks':
      return perms.allowCheckoutLinks;
    case 'htmlExport':
      return perms.allowHtmlExport;
    case 'cloudSync':
      return perms.allowCloudSync;
    case 'zipExport':
      return perms.allowZipExport;
    case 'customCode':
      return perms.allowCustomCode;
    case 'aiPageCreation':
      return perms.allowAiPageCreation;
    case 'sitePublishing':
      return perms.allowSitePublishing;
    case 'subdomains':
      return perms.allowSubdomains;
    case 'priorityRender':
      return perms.allowPriorityRender;
    case 'whiteLabelExport':
      return perms.allowWhiteLabelExport;
    case 'prioritySupport':
      return perms.allowPrioritySupport;
    case 'exclusiveSupport':
      return perms.allowExclusiveSupport;
    case 'teamAccess':
      return perms.allowTeamAccess;
    default:
      return false;
  }
}

export function getRequiredPlanForFeature(feature: PlanFeatureKey): PaidPlanId {
  for (const planId of PLAN_ORDER) {
    if (hasPlanFeature(planId, feature, true)) return planId;
  }
  return 'enterprise';
}

export function canCreateMoreProjects(
  plan: PlanId,
  currentProjectCount: number,
  subscriptionsEnabled = false,
  customMaxProjects?: number | null,
): { allowed: boolean; maxProjects: number; requiredPlan?: PaidPlanId } {
  if (!subscriptionsEnabled) {
    return { allowed: true, maxProjects: -1 };
  }
  const baseDef = getPlanDefinition(plan);
  const maxProjects =
    typeof customMaxProjects === 'number' && Number.isFinite(customMaxProjects)
      ? customMaxProjects
      : (baseDef?.permissions.maxProjects ?? 0);

  if (maxProjects === -1 || currentProjectCount < maxProjects) {
    return { allowed: true, maxProjects };
  }
  const nextPlan = PLAN_ORDER.find((id) => {
    const cap = PLANS[id].permissions.maxProjects;
    return cap === -1 || cap > currentProjectCount;
  });
  return {
    allowed: false,
    maxProjects,
    requiredPlan: nextPlan || 'enterprise',
  };
}

export function formatPlanPrice(priceMonthlyBRL: number, contactOnly = false): string {
  if (contactOnly) return 'Sob consulta';
  if (!Number.isFinite(priceMonthlyBRL) || priceMonthlyBRL <= 0) return 'Sob consulta';
  return `${priceMonthlyBRL.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}/mês`;
}

export function formatPlanLimit(value: number, suffix = ''): string {
  if (value === -1) return 'Personalizado';
  return suffix ? `${value} ${suffix}` : String(value);
}
