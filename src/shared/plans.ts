export type PlanId = 'free' | 'starter' | 'pro' | 'agency';

export type PlanStatus = 'active' | 'trialing' | 'past_due' | 'canceled';

export type PlanFeatureKey =
  | 'cloudSync'
  | 'zipExport'
  | 'customCode'
  | 'priorityRender'
  | 'whiteLabelExport'
  | 'teamAccess';

export interface PlanPermissions {
  maxProjects: number; // -1 means unlimited
  maxClonesPerDay: number; // -1 means unlimited
  maxTeamMembers: number;
  allowCloudSync: boolean;
  allowZipExport: boolean;
  allowCustomCode: boolean;
  allowPriorityRender: boolean;
  allowWhiteLabelExport: boolean;
  allowTeamAccess: boolean;
}

export interface PlanDefinition {
  id: PlanId;
  name: string;
  tagline: string;
  priceMonthlyBRL: number;
  highlighted?: boolean;
  permissions: PlanPermissions;
  highlights: string[];
}

export const PLAN_ORDER: PlanId[] = ['free', 'starter', 'pro', 'agency'];

export const PLANS: Record<PlanId, PlanDefinition> = {
  free: {
    id: 'free',
    name: 'Gratuito',
    tagline: 'Para testar e publicar suas primeiras páginas.',
    priceMonthlyBRL: 0,
    permissions: {
      maxProjects: 5,
      maxClonesPerDay: 10,
      maxTeamMembers: 1,
      allowCloudSync: true,
      allowZipExport: true,
      allowCustomCode: true,
      allowPriorityRender: false,
      allowWhiteLabelExport: false,
      allowTeamAccess: false,
    },
    highlights: [
      'Até 5 projetos salvos na nuvem',
      'Até 10 clonagens por dia',
      'Editor visual completo (textos, imagens, vídeos e FAQ)',
      'Exportação HTML e ZIP',
    ],
  },
  starter: {
    id: 'starter',
    name: 'Starter',
    tagline: 'Para quem está escalando campanhas e ofertas.',
    priceMonthlyBRL: 47,
    permissions: {
      maxProjects: 25,
      maxClonesPerDay: 60,
      maxTeamMembers: 1,
      allowCloudSync: true,
      allowZipExport: true,
      allowCustomCode: true,
      allowPriorityRender: true,
      allowWhiteLabelExport: false,
      allowTeamAccess: false,
    },
    highlights: [
      'Até 25 projetos salvos na nuvem',
      'Até 60 clonagens por dia',
      'Renderização avançada (JS) prioritária',
      'Exportação HTML e ZIP ilimitada',
    ],
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    tagline: 'Para operações digitais com alto volume.',
    priceMonthlyBRL: 97,
    highlighted: true,
    permissions: {
      maxProjects: 150,
      maxClonesPerDay: 300,
      maxTeamMembers: 3,
      allowCloudSync: true,
      allowZipExport: true,
      allowCustomCode: true,
      allowPriorityRender: true,
      allowWhiteLabelExport: true,
      allowTeamAccess: true,
    },
    highlights: [
      'Até 150 projetos salvos na nuvem',
      'Até 300 clonagens por dia',
      'Exportação white-label limpa',
      'Até 3 membros de equipe',
    ],
  },
  agency: {
    id: 'agency',
    name: 'Agência',
    tagline: 'Sem limites de projetos para times e agências.',
    priceMonthlyBRL: 247,
    permissions: {
      maxProjects: -1,
      maxClonesPerDay: 1000,
      maxTeamMembers: 10,
      allowCloudSync: true,
      allowZipExport: true,
      allowCustomCode: true,
      allowPriorityRender: true,
      allowWhiteLabelExport: true,
      allowTeamAccess: true,
    },
    highlights: [
      'Projetos ilimitados na nuvem',
      'Até 1.000 clonagens por dia',
      'Exportação white-label e prioridade máxima',
      'Até 10 membros de equipe',
    ],
  },
};

export function isValidPlanId(value: unknown): value is PlanId {
  return value === 'free' || value === 'starter' || value === 'pro' || value === 'agency';
}

export function isValidPlanStatus(value: unknown): value is PlanStatus {
  return (
    value === 'active' ||
    value === 'trialing' ||
    value === 'past_due' ||
    value === 'canceled'
  );
}

/**
 * Resolves the effective plan for a user, automatically downgrading
 * expired or canceled paid subscriptions back to the free plan.
 */
export function resolveEffectivePlan(
  rawPlan: unknown,
  rawStatus: unknown,
  expiresAtMs?: number | null,
): { plan: PlanId; status: PlanStatus; expired: boolean } {
  const plan: PlanId = isValidPlanId(rawPlan) ? rawPlan : 'free';
  const status: PlanStatus = isValidPlanStatus(rawStatus) ? rawStatus : 'active';

  if (plan === 'free') {
    return { plan: 'free', status: 'active', expired: false };
  }

  const now = Date.now();
  const isExpired = typeof expiresAtMs === 'number' && Number.isFinite(expiresAtMs) && expiresAtMs < now;
  const isInactive = status === 'canceled' || status === 'past_due';

  if (isExpired || isInactive) {
    return { plan: 'free', status, expired: true };
  }

  return { plan, status, expired: false };
}

export function getPlanDefinition(plan: PlanId): PlanDefinition {
  return PLANS[plan] || PLANS.free;
}

export function hasPlanFeature(plan: PlanId, feature: PlanFeatureKey): boolean {
  const perms = getPlanDefinition(plan).permissions;
  switch (feature) {
    case 'cloudSync':
      return perms.allowCloudSync;
    case 'zipExport':
      return perms.allowZipExport;
    case 'customCode':
      return perms.allowCustomCode;
    case 'priorityRender':
      return perms.allowPriorityRender;
    case 'whiteLabelExport':
      return perms.allowWhiteLabelExport;
    case 'teamAccess':
      return perms.allowTeamAccess;
    default:
      return false;
  }
}

export function getRequiredPlanForFeature(feature: PlanFeatureKey): PlanId {
  for (const planId of PLAN_ORDER) {
    if (hasPlanFeature(planId, feature)) return planId;
  }
  return 'agency';
}

export function canCreateMoreProjects(
  plan: PlanId,
  currentProjectCount: number,
): { allowed: boolean; maxProjects: number; requiredPlan?: PlanId } {
  const maxProjects = getPlanDefinition(plan).permissions.maxProjects;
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
    requiredPlan: nextPlan || 'agency',
  };
}

export function formatPlanPrice(priceMonthlyBRL: number): string {
  if (priceMonthlyBRL <= 0) return 'Grátis';
  return `R$ ${priceMonthlyBRL}/mês`;
}

export function formatPlanLimit(value: number): string {
  return value === -1 ? 'Ilimitado' : String(value);
}
