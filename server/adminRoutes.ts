import crypto from 'node:crypto';
import type express from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import {
  PRIMARY_ADMIN_EMAIL,
  PRIMARY_ADMIN_UID,
  type AdminAiLimits,
  type AdminAnnouncement,
  type AdminAuditLog,
  type AdminAuthorizedRecord,
  type AdminCollectionCheck,
  type AdminCoupon,
  type AdminDiagnosticsData,
  type AdminErrorLog,
  type AdminGeneralSettings,
  type AdminIntegrationsSettings,
  type AdminPlanRecord,
  type AdminProjectRow,
  type AdminSessionInfo,
  type AdminSupportTicket,
  type AdminTransaction,
  type AdminUserRow,
  type DateRangePreset,
  type SupportTicketMessage,
} from '../src/shared/admin.ts';
import { normalizePlanId, PLAN_ORDER, PLANS, TRIAL_ACCESS_LABEL } from '../src/shared/plans.ts';
import {
  AdminFirestoreClient,
  clampText,
  escapeCsvCell,
  FIREBASE_PROJECT_ID,
  formatFirestoreErrorMessage,
  getAdminFirebase,
  isFirestorePermissionError,
  listAllAuthUsers,
  makeId,
  safeFiniteNumber,
  safeHttpUrl,
  safeId,
  toIsoString,
} from './adminStore.ts';

interface AdminAuthContext {
  token: string;
  decoded: DecodedIdToken;
  store: AdminFirestoreClient;
  adminSource: AdminSessionInfo['adminSource'];
}

function extractBearer(req: express.Request): string | null {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  const m = header.match(/^Bearer\s+(.+)$/i);
  return m?.[1]?.trim() || null;
}

export async function verifyBearerToken(req: express.Request): Promise<{ token: string; decoded: DecodedIdToken } | null> {
  const token = extractBearer(req);
  if (!token) return null;
  try {
    const { auth, hasServiceAccount } = getAdminFirebase();
    const decoded = await auth.verifyIdToken(token, hasServiceAccount);
    return { token, decoded };
  } catch {
    return null;
  }
}

async function resolveAdminContext(req: express.Request): Promise<AdminAuthContext | null> {
  const verified = await verifyBearerToken(req);
  if (!verified) return null;

  const { decoded, token } = verified;
  const store = new AdminFirestoreClient(token);

  if (decoded.uid === PRIMARY_ADMIN_UID) {
    return { token, decoded, store, adminSource: 'primary_uid' };
  }
  if (decoded.admin === true) {
    return { token, decoded, store, adminSource: 'custom_claim' };
  }
  if (decoded.email === PRIMARY_ADMIN_EMAIL && decoded.email_verified === true) {
    return { token, decoded, store, adminSource: 'verified_email' };
  }
  try {
    const adminDoc = await store.getDoc(`admins/${decoded.uid}`);
    if (adminDoc) {
      return { token, decoded, store, adminSource: 'admins_collection' };
    }
  } catch {
    // Denied by Firestore rules means user is not an authorized admin
  }
  return null;
}

export function buildDefaultPlans(): AdminPlanRecord[] {
  return PLAN_ORDER.map((id) => {
    const p = PLANS[id];
    return {
      id: p.id,
      name: p.name,
      tagline: p.tagline,
      priceMonthlyBRL: p.priceMonthlyBRL,
      contactOnly: Boolean(p.contactOnly),
      ctaLabel: p.ctaLabel || (p.contactOnly ? 'Entrar em contato' : `Assinar ${p.name}`),
      badgeLabel: p.badgeLabel || '',
      maxProjects: p.permissions.maxProjects,
      maxPublishedSites: p.permissions.maxPublishedSites,
      maxClonesPerDay: p.permissions.maxClonesPerDay,
      aiCreditsLimit: p.permissions.aiCreditsLimit,
      storageLimitMB: p.permissions.storageLimitMB,
      allowCloning: p.permissions.allowCloning,
      allowVisualEditor: p.permissions.allowVisualEditor,
      allowCheckoutLinks: p.permissions.allowCheckoutLinks,
      allowHtmlExport: p.permissions.allowHtmlExport,
      allowSubdomains: p.permissions.allowSubdomains,
      allowSitePublishing: p.permissions.allowSitePublishing,
      allowAiPageCreation: p.permissions.allowAiPageCreation,
      allowCloudSync: p.permissions.allowCloudSync,
      allowZipExport: p.permissions.allowZipExport,
      allowCustomCode: p.permissions.allowCustomCode,
      allowPriorityRender: p.permissions.allowPriorityRender,
      allowWhiteLabelExport: p.permissions.allowWhiteLabelExport,
      allowPrioritySupport: p.permissions.allowPrioritySupport,
      allowExclusiveSupport: p.permissions.allowExclusiveSupport,
      allowTeamAccess: p.permissions.allowTeamAccess,
      active: p.active, // false by default while platform is in testing mode
      highlighted: Boolean(p.highlighted),
      features: [...p.highlights],
    };
  });
}

function mapDocToPlan(d: Record<string, unknown> & { __id: string }): AdminPlanRecord {
  const id = typeof d.id === 'string' && d.id ? d.id : d.__id;
  const fallback =
    id === 'standard' || id === 'pro' || id === 'enterprise' ? PLANS[id] : null;
  const contactOnly = d.contactOnly !== undefined ? Boolean(d.contactOnly) : Boolean(fallback?.contactOnly);
  return {
    id,
    name: typeof d.name === 'string' ? d.name : fallback?.name || id,
    tagline: typeof d.tagline === 'string' ? d.tagline : fallback?.tagline || '',
    priceMonthlyBRL: safeFiniteNumber(
      d.priceMonthlyBRL,
      fallback?.priceMonthlyBRL ?? 0,
      0,
      1_000_000,
    ),
    contactOnly,
    ctaLabel:
      typeof d.ctaLabel === 'string' && d.ctaLabel
        ? d.ctaLabel
        : fallback?.ctaLabel || (contactOnly ? 'Entrar em contato' : `Assinar ${id}`),
    badgeLabel: typeof d.badgeLabel === 'string' ? d.badgeLabel : fallback?.badgeLabel || '',
    maxProjects: safeFiniteNumber(d.maxProjects, fallback?.permissions.maxProjects ?? 5, -1, 100_000),
    maxPublishedSites: safeFiniteNumber(
      d.maxPublishedSites,
      fallback?.permissions.maxPublishedSites ?? 0,
      -1,
      100_000,
    ),
    maxClonesPerDay: safeFiniteNumber(
      d.maxClonesPerDay,
      fallback?.permissions.maxClonesPerDay ?? 25,
      -1,
      100_000,
    ),
    aiCreditsLimit: safeFiniteNumber(
      d.aiCreditsLimit,
      fallback?.permissions.aiCreditsLimit ?? 0,
      -1,
      10_000_000,
    ),
    storageLimitMB: safeFiniteNumber(
      d.storageLimitMB,
      fallback?.permissions.storageLimitMB ?? 100,
      -1,
      1_000_000,
    ),
    allowCloning: d.allowCloning !== undefined ? Boolean(d.allowCloning) : (fallback?.permissions.allowCloning ?? true),
    allowVisualEditor: d.allowVisualEditor !== undefined ? Boolean(d.allowVisualEditor) : (fallback?.permissions.allowVisualEditor ?? true),
    allowCheckoutLinks: d.allowCheckoutLinks !== undefined ? Boolean(d.allowCheckoutLinks) : (fallback?.permissions.allowCheckoutLinks ?? true),
    allowHtmlExport: d.allowHtmlExport !== undefined ? Boolean(d.allowHtmlExport) : (fallback?.permissions.allowHtmlExport ?? true),
    allowSubdomains: d.allowSubdomains !== undefined ? Boolean(d.allowSubdomains) : Boolean(fallback?.permissions.allowSubdomains),
    allowSitePublishing: d.allowSitePublishing !== undefined ? Boolean(d.allowSitePublishing) : Boolean(fallback?.permissions.allowSitePublishing),
    allowAiPageCreation: d.allowAiPageCreation !== undefined ? Boolean(d.allowAiPageCreation) : Boolean(fallback?.permissions.allowAiPageCreation),
    allowCloudSync: d.allowCloudSync !== undefined ? Boolean(d.allowCloudSync) : (fallback?.permissions.allowCloudSync ?? true),
    allowZipExport: d.allowZipExport !== undefined ? Boolean(d.allowZipExport) : (fallback?.permissions.allowZipExport ?? true),
    allowCustomCode: d.allowCustomCode !== undefined ? Boolean(d.allowCustomCode) : (fallback?.permissions.allowCustomCode ?? true),
    allowPriorityRender: d.allowPriorityRender !== undefined ? Boolean(d.allowPriorityRender) : Boolean(fallback?.permissions.allowPriorityRender),
    allowWhiteLabelExport: d.allowWhiteLabelExport !== undefined ? Boolean(d.allowWhiteLabelExport) : Boolean(fallback?.permissions.allowWhiteLabelExport),
    allowPrioritySupport: d.allowPrioritySupport !== undefined ? Boolean(d.allowPrioritySupport) : Boolean(fallback?.permissions.allowPrioritySupport),
    allowExclusiveSupport: d.allowExclusiveSupport !== undefined ? Boolean(d.allowExclusiveSupport) : Boolean(fallback?.permissions.allowExclusiveSupport),
    allowTeamAccess: d.allowTeamAccess !== undefined ? Boolean(d.allowTeamAccess) : Boolean(fallback?.permissions.allowTeamAccess),
    active: d.active !== undefined ? Boolean(d.active) : false,
    highlighted: d.highlighted !== undefined ? Boolean(d.highlighted) : Boolean(fallback?.highlighted),
    features: Array.isArray(d.features)
      ? d.features.filter((f): f is string => typeof f === 'string').slice(0, 20)
      : fallback ? [...fallback.highlights] : [],
    updatedAt: toIsoString(d.updatedAt) || undefined,
  };
}

function sortPlans(plans: AdminPlanRecord[]): AdminPlanRecord[] {
  return [...plans].sort((a, b) => {
    if (Boolean(a.contactOnly) !== Boolean(b.contactOnly)) {
      return a.contactOnly ? 1 : -1;
    }
    return a.priceMonthlyBRL - b.priceMonthlyBRL;
  });
}

function buildPlanRecord(id: string, body: Record<string, unknown>, now: string): AdminPlanRecord {
  const contactOnly = Boolean(body.contactOnly);
  const name = clampText(body.name || id, 80);
  return {
    id,
    name,
    tagline: clampText(body.tagline || '', 240),
    priceMonthlyBRL: contactOnly ? 0 : safeFiniteNumber(body.priceMonthlyBRL, 0, 0, 1_000_000),
    contactOnly,
    ctaLabel: clampText(body.ctaLabel || (contactOnly ? 'Entrar em contato' : `Assinar ${name}`), 60),
    badgeLabel: clampText(body.badgeLabel || '', 40),
    maxProjects: safeFiniteNumber(body.maxProjects, 5, -1, 100_000),
    maxPublishedSites: safeFiniteNumber(body.maxPublishedSites, 0, -1, 100_000),
    maxClonesPerDay: safeFiniteNumber(body.maxClonesPerDay, 25, -1, 100_000),
    aiCreditsLimit: safeFiniteNumber(body.aiCreditsLimit, 0, -1, 10_000_000),
    storageLimitMB: safeFiniteNumber(body.storageLimitMB, 100, -1, 1_000_000),
    allowCloning: body.allowCloning !== false,
    allowVisualEditor: body.allowVisualEditor !== false,
    allowCheckoutLinks: body.allowCheckoutLinks !== false,
    allowHtmlExport: body.allowHtmlExport !== false,
    allowSubdomains: Boolean(body.allowSubdomains),
    allowSitePublishing: Boolean(body.allowSitePublishing),
    allowAiPageCreation: Boolean(body.allowAiPageCreation),
    allowCloudSync: body.allowCloudSync !== false,
    allowZipExport: body.allowZipExport !== false,
    allowCustomCode: body.allowCustomCode !== false,
    allowPriorityRender: Boolean(body.allowPriorityRender),
    allowWhiteLabelExport: Boolean(body.allowWhiteLabelExport),
    allowPrioritySupport: Boolean(body.allowPrioritySupport),
    allowExclusiveSupport: Boolean(body.allowExclusiveSupport),
    allowTeamAccess: Boolean(body.allowTeamAccess),
    active: Boolean(body.active),
    highlighted: Boolean(body.highlighted),
    features: Array.isArray(body.features)
      ? body.features.map((f: unknown) => clampText(f, 140)).filter(Boolean).slice(0, 20)
      : [],
    updatedAt: now,
  };
}

async function fetchAllPlans(
  store: AdminFirestoreClient,
): Promise<{ plans: AdminPlanRecord[]; storedCount: number; error?: string; permissionDenied?: boolean }> {
  try {
    const docs = await store.listCollection('plans', 50);
    if (docs.length === 0) {
      return { plans: buildDefaultPlans(), storedCount: 0 };
    }
    const mapped = sortPlans(docs.map(mapDocToPlan));
    return { plans: mapped, storedCount: docs.length };
  } catch (err) {
    return {
      plans: buildDefaultPlans(),
      storedCount: 0,
      error: formatFirestoreErrorMessage(err, 'plans'),
      permissionDenied: isFirestorePermissionError(err),
    };
  }
}

export const DEFAULT_GENERAL_SETTINGS: AdminGeneralSettings = {
  subscriptionsEnabled: false,
  maintenanceMode: false,
  maintenanceMessage: 'Estamos realizando manutenção programada. Voltamos em breve.',
  signupsDisabled: false,
  features: {
    allowCloning: true,
    allowExports: true,
    allowAiTools: true,
    allowSupportTickets: true,
    allowSubdomains: true,
  },
};

async function fetchGeneralSettingsDetailed(store: AdminFirestoreClient): Promise<{
  general: AdminGeneralSettings;
  error?: string;
  permissionDenied?: boolean;
}> {
  let generalDoc: (Record<string, unknown> & { __id: string; __path: string }) | null = null;
  let error: string | undefined;
  let permissionDenied = false;
  try {
    generalDoc = await store.getDoc('platform_settings/general');
  } catch (err) {
    error = formatFirestoreErrorMessage(err, 'platform_settings/general');
    permissionDenied = isFirestorePermissionError(err);
  }
  return {
    general: {
      subscriptionsEnabled: Boolean(generalDoc?.subscriptionsEnabled),
      maintenanceMode: Boolean(generalDoc?.maintenanceMode),
      maintenanceMessage:
        typeof generalDoc?.maintenanceMessage === 'string' && generalDoc.maintenanceMessage
          ? generalDoc.maintenanceMessage
          : DEFAULT_GENERAL_SETTINGS.maintenanceMessage,
      signupsDisabled: Boolean(generalDoc?.signupsDisabled),
      features: {
        ...DEFAULT_GENERAL_SETTINGS.features,
        ...(typeof generalDoc?.features === 'object' && generalDoc.features !== null
          ? (generalDoc.features as Partial<AdminGeneralSettings['features']>)
          : {}),
      },
      updatedAt: toIsoString(generalDoc?.updatedAt) || undefined,
    },
    error,
    permissionDenied,
  };
}

async function fetchGeneralSettings(store: AdminFirestoreClient): Promise<AdminGeneralSettings> {
  const { general } = await fetchGeneralSettingsDetailed(store);
  return general;
}

export const DEFAULT_AI_LIMITS: AdminAiLimits = {
  planLimits: {
    standard: { monthlyTokens: 0, monthlyCostAlertBRL: 0 },
    pro: { monthlyTokens: 500_000, monthlyCostAlertBRL: 80 },
    enterprise: { monthlyTokens: -1, monthlyCostAlertBRL: 250 },
  },
  globalMonthlyAlertBRL: 500,
  autoBlockOnLimit: false,
};

function defaultIntegrations(): AdminIntegrationsSettings {
  return {
    paymentGatewayName: 'Webhook genérico (Stripe / Kiwify / Hotmart)',
    webhookEndpointUrl: `${process.env.APP_URL || ''}/api/webhooks/payments`.replace(/\/+api\//, '/api/'),
    webhookEnabled: false,
    webhookConfigured: Boolean(process.env.PAYMENT_WEBHOOK_SECRET?.trim()),
    gatewayFeePercent: 3.99,
    gatewayFixedFeeBRL: 0.99,
    supportEmail: PRIMARY_ADMIN_EMAIL,
    aiDefaultModel: 'gemini-2.5-flash',
  };
}

async function recordAuditLog(
  ctx: AdminAuthContext,
  action: string,
  targetType: string,
  targetId: string,
  summary: string,
): Promise<void> {
  const id = makeId('audit');
  const now = new Date().toISOString();
  try {
    await ctx.store.setDoc(
      `admin_audit_logs/${id}`,
      {
        id,
        actorUid: ctx.decoded.uid,
        actorEmail: ctx.decoded.email || '',
        action: clampText(action, 80),
        targetType: clampText(targetType, 40),
        targetId: clampText(targetId, 128),
        summary: clampText(summary, 500),
        createdAt: now,
      },
      { timestampFields: ['createdAt'] },
    );
  } catch {
    // Non-fatal if audit write fails
  }
}

export async function recordPlatformError(
  store: AdminFirestoreClient,
  source: string,
  message: string,
  context = '',
  level: 'error' | 'warn' = 'error',
): Promise<void> {
  const id = makeId('err');
  const now = new Date().toISOString();
  try {
    await store.setDoc(
      `error_logs/${id}`,
      {
        id,
        source: clampText(source, 80),
        level,
        message: clampText(message, 600),
        context: clampText(context, 400),
        createdAt: now,
      },
      { timestampFields: ['createdAt'] },
    );
  } catch {
    // Ignore logging errors
  }
}

function resolveDateRange(presetRaw: unknown, fromRaw: unknown, toRaw: unknown): {
  preset: DateRangePreset;
  fromMs: number;
  toMs: number;
  fromIso: string;
  toIso: string;
} {
  const now = new Date();
  const endOfToday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59, 999));
  let preset: DateRangePreset = '30d';
  if (presetRaw === 'today' || presetRaw === '7d' || presetRaw === '30d' || presetRaw === '90d' || presetRaw === 'custom') {
    preset = presetRaw;
  }

  let fromMs = endOfToday.getTime() - 29 * 86_400_000;
  let toMs = endOfToday.getTime();

  if (preset === 'today') {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0));
    fromMs = start.getTime();
  } else if (preset === '7d') {
    fromMs = endOfToday.getTime() - 6 * 86_400_000;
  } else if (preset === '90d') {
    fromMs = endOfToday.getTime() - 89 * 86_400_000;
  } else if (preset === 'custom') {
    const parsedFrom = typeof fromRaw === 'string' ? Date.parse(fromRaw) : NaN;
    const parsedTo = typeof toRaw === 'string' ? Date.parse(toRaw) : NaN;
    if (!Number.isNaN(parsedFrom)) fromMs = parsedFrom;
    if (!Number.isNaN(parsedTo)) toMs = parsedTo + (parsedTo % 86_400_000 === 0 ? 86_399_999 : 0);
    if (fromMs > toMs) {
      const tmp = fromMs;
      fromMs = toMs;
      toMs = tmp;
    }
  }

  return {
    preset,
    fromMs,
    toMs,
    fromIso: new Date(fromMs).toISOString().slice(0, 10),
    toIso: new Date(toMs).toISOString().slice(0, 10),
  };
}

function mapTransaction(d: Record<string, unknown> & { __id: string }): AdminTransaction {
  const gross = safeFiniteNumber(d.grossAmountBRL, 0, 0, 100_000_000);
  const fee = safeFiniteNumber(d.feeAmountBRL, 0, 0, gross);
  const net = d.netAmountBRL !== undefined ? safeFiniteNumber(d.netAmountBRL, gross - fee, -100_000_000, 100_000_000) : Math.max(0, gross - fee);
  const statusRaw = String(d.status || 'pending');
  const status: AdminTransaction['status'] =
    statusRaw === 'approved' || statusRaw === 'declined' || statusRaw === 'refunded' || statusRaw === 'canceled'
      ? statusRaw
      : 'pending';
  return {
    id: typeof d.id === 'string' && d.id ? d.id : d.__id,
    userId: typeof d.userId === 'string' ? d.userId : '',
    userEmail: typeof d.userEmail === 'string' ? d.userEmail : '',
    userName: typeof d.userName === 'string' ? d.userName : '',
    planId: typeof d.planId === 'string' && d.planId ? d.planId : 'standard',
    planName: typeof d.planName === 'string' ? d.planName : '',
    gateway: typeof d.gateway === 'string' ? d.gateway : 'manual',
    externalId: typeof d.externalId === 'string' ? d.externalId : '',
    status,
    grossAmountBRL: gross,
    feeAmountBRL: fee,
    netAmountBRL: net,
    couponCode: typeof d.couponCode === 'string' ? d.couponCode : '',
    description: typeof d.description === 'string' ? d.description : '',
    createdAt: toIsoString(d.createdAt) || new Date().toISOString(),
  };
}

async function fetchAllProjectsAcrossPlatform(
  store: AdminFirestoreClient,
  usersMap: Map<string, { email: string; displayName: string }>,
): Promise<{ projects: AdminProjectRow[]; warnings: string[]; permissionDenied: boolean }> {
  const warnings: string[] = [];
  let permissionDenied = false;
  let rawDocs: Array<Record<string, unknown> & { __id: string; __path: string }> = [];
  let groupFailed = false;

  try {
    rawDocs = await store.listCollectionGroup('projects', 500);
  } catch (err) {
    groupFailed = true;
    if (isFirestorePermissionError(err)) permissionDenied = true;
    warnings.push(formatFirestoreErrorMessage(err, 'projects (consulta em grupo)'));
  }

  if ((rawDocs.length === 0 || groupFailed) && usersMap.size > 0) {
    // Fallback when collection group query is unavailable on REST or denied
    const ownerIds = Array.from(usersMap.keys()).slice(0, 40);
    let fallbackDenied = false;
    const lists = await Promise.all(
      ownerIds.map((uid) =>
        store
          .listCollection(`users/${uid}/projects`, 100, [
            'id',
            'ownerId',
            'title',
            'domain',
            'sourceUrl',
            'publishedUrl',
            'subdomain',
            'pageType',
            'mode',
            'status',
            'htmlByteLength',
            'buttonsCount',
            'imagesCount',
            'videosCount',
            'createdAt',
            'updatedAt',
          ])
          .catch((err) => {
            if (isFirestorePermissionError(err)) fallbackDenied = true;
            return [];
          }),
      ),
    );
    const flat = lists.flat();
    if (flat.length > 0) {
      rawDocs = flat;
    } else if (fallbackDenied) {
      permissionDenied = true;
      if (!groupFailed) {
        warnings.push(formatFirestoreErrorMessage(new Error('403 PERMISSION_DENIED'), 'users/*/projects'));
      }
    }
  }

  const projects: AdminProjectRow[] = rawDocs.map((d) => {
    const pathMatch = d.__path.match(/^users\/([^/]+)\/projects\//);
    const ownerId = (typeof d.ownerId === 'string' && d.ownerId) || pathMatch?.[1] || '';
    const owner = usersMap.get(ownerId);
    const rawStatus = String(d.status || 'active');
    const status: AdminProjectRow['status'] =
      rawStatus === 'published' || rawStatus === 'suspended' || rawStatus === 'unpublished'
        ? rawStatus
        : 'active';
    return {
      id: typeof d.id === 'string' && d.id ? d.id : d.__id,
      ownerId,
      ownerEmail: owner?.email || '',
      ownerName: owner?.displayName || '',
      title: typeof d.title === 'string' ? d.title : 'Sem título',
      domain: typeof d.domain === 'string' ? d.domain : '',
      sourceUrl: typeof d.sourceUrl === 'string' ? d.sourceUrl : '',
      publishedUrl: typeof d.publishedUrl === 'string' ? d.publishedUrl : '',
      subdomain: typeof d.subdomain === 'string' ? d.subdomain : '',
      pageType: typeof d.pageType === 'string' ? d.pageType : 'sales',
      mode: d.mode === 'template' ? 'template' : 'live',
      status,
      storageBytes: safeFiniteNumber(d.htmlByteLength, 0, 0, 1_000_000_000),
      buttonsCount: safeFiniteNumber(d.buttonsCount, 0, 0, 100_000),
      imagesCount: safeFiniteNumber(d.imagesCount, 0, 0, 100_000),
      videosCount: safeFiniteNumber(d.videosCount, 0, 0, 100_000),
      createdAt: toIsoString(d.createdAt),
      updatedAt: toIsoString(d.updatedAt),
    };
  });

  return { projects, warnings, permissionDenied };
}

function sendAdminError(res: express.Response, err: unknown, context: string) {
  const status = isFirestorePermissionError(err) ? 403 : 500;
  return res.status(status).json({
    error: formatFirestoreErrorMessage(err, context),
    permissionDenied: status === 403,
  });
}

async function fetchUsersBundle(store: AdminFirestoreClient): Promise<{
  users: AdminUserRow[];
  projects: AdminProjectRow[];
  plans: AdminPlanRecord[];
  transactions: AdminTransaction[];
  aiLogs: Array<Record<string, unknown> & { __id: string }>;
  warnings: string[];
  permissionDenied: boolean;
  authSyncAvailable: boolean;
  authUsersCount: number;
  firestoreUsersCount: number;
}> {
  const warnings: string[] = [];
  let permissionDenied = false;

  const trackList = async (colName: string, limitCount: number) => {
    try {
      return await store.listCollection(colName, limitCount);
    } catch (err) {
      if (isFirestorePermissionError(err)) permissionDenied = true;
      warnings.push(formatFirestoreErrorMessage(err, colName));
      return [];
    }
  };

  const [userDocs, subDocs, plansBundle, txDocs, aiDocs, authRes] = await Promise.all([
    trackList('users', 500),
    trackList('subscriptions', 500),
    fetchAllPlans(store),
    trackList('transactions', 500),
    trackList('ai_usage', 500),
    listAllAuthUsers(2000),
  ]);

  if (plansBundle.error) {
    if (plansBundle.permissionDenied) permissionDenied = true;
    warnings.push(plansBundle.error);
  }
  if (authRes.error) {
    warnings.push(`Firebase Auth: ${authRes.error}`);
  }

  const plansById = new Map<string, AdminPlanRecord>();
  for (const p of plansBundle.plans) plansById.set(p.id, p);

  const subByUid = new Map<string, Record<string, unknown>>();
  for (const s of subDocs) {
    const uid = typeof s.uid === 'string' && s.uid ? s.uid : s.__id;
    subByUid.set(uid, s);
  }

  const usersMap = new Map<string, { email: string; displayName: string }>();
  for (const u of userDocs) {
    const uid = typeof u.uid === 'string' && u.uid ? u.uid : u.__id;
    usersMap.set(uid, {
      email: typeof u.email === 'string' ? u.email : '',
      displayName: typeof u.displayName === 'string' ? u.displayName : '',
    });
  }
  for (const au of authRes.users) {
    if (!usersMap.has(au.uid)) {
      usersMap.set(au.uid, { email: au.email, displayName: au.displayName });
    }
  }

  const projectsBundle = await fetchAllProjectsAcrossPlatform(store, usersMap);
  const projects = projectsBundle.projects;
  if (projectsBundle.permissionDenied) permissionDenied = true;
  if (projectsBundle.warnings.length > 0) {
    warnings.push(...projectsBundle.warnings);
  }

  const projectCounts = new Map<string, number>();
  const storageByUid = new Map<string, number>();
  for (const p of projects) {
    projectCounts.set(p.ownerId, (projectCounts.get(p.ownerId) || 0) + 1);
    storageByUid.set(p.ownerId, (storageByUid.get(p.ownerId) || 0) + p.storageBytes);
  }

  const transactions = txDocs.map(mapTransaction);
  const spentByUid = new Map<string, number>();
  for (const tx of transactions) {
    if (tx.status === 'approved' && tx.userId) {
      spentByUid.set(tx.userId, (spentByUid.get(tx.userId) || 0) + tx.grossAmountBRL);
    }
  }

  const aiByUid = new Map<string, { tokens: number; cost: number }>();
  for (const log of aiDocs) {
    const uid = typeof log.userId === 'string' ? log.userId : '';
    if (!uid) continue;
    const prev = aiByUid.get(uid) || { tokens: 0, cost: 0 };
    prev.tokens += safeFiniteNumber(log.totalTokens, 0, 0, 1_000_000_000);
    prev.cost += safeFiniteNumber(log.estimatedCostBRL, 0, 0, 1_000_000);
    aiByUid.set(uid, prev);
  }

  const seenUids = new Set<string>();
  const users: AdminUserRow[] = userDocs.map((u) => {
    const uid = typeof u.uid === 'string' && u.uid ? u.uid : u.__id;
    seenUids.add(uid);
    const sub = subByUid.get(uid);
    const rawPlanValue = sub?.plan ?? u.plan;
    const planId = normalizePlanId(rawPlanValue);
    const rawStatus = String((sub?.status as string) || (u.planStatus as string) || 'trial_access');
    let planStatus: AdminUserRow['planStatus'] = 'trial_access';
    if (planId === 'trial') {
      planStatus =
        rawStatus === 'canceled' || rawStatus === 'past_due' ? rawStatus : 'trial_access';
    } else if (
      rawStatus === 'active' ||
      rawStatus === 'trialing' ||
      rawStatus === 'past_due' ||
      rawStatus === 'canceled'
    ) {
      planStatus = rawStatus;
    } else {
      planStatus = 'active';
    }

    const isTrialAccess = planId === 'trial' || planStatus === 'trial_access';
    const aiStats = aiByUid.get(uid) || { tokens: 0, cost: 0 };
    const planDef = plansById.get(planId);
    const rawCustomLimits =
      typeof sub?.customLimits === 'object' && sub.customLimits !== null
        ? (sub.customLimits as Record<string, unknown>)
        : null;
    const customLimits: AdminUserRow['customLimits'] = rawCustomLimits
      ? {
          maxProjects:
            rawCustomLimits.maxProjects !== undefined && rawCustomLimits.maxProjects !== null
              ? safeFiniteNumber(rawCustomLimits.maxProjects, 15, -1, 100_000)
              : null,
          maxPublishedSites:
            rawCustomLimits.maxPublishedSites !== undefined && rawCustomLimits.maxPublishedSites !== null
              ? safeFiniteNumber(rawCustomLimits.maxPublishedSites, -1, -1, 100_000)
              : null,
          storageLimitMB:
            rawCustomLimits.storageLimitMB !== undefined && rawCustomLimits.storageLimitMB !== null
              ? safeFiniteNumber(rawCustomLimits.storageLimitMB, -1, -1, 1_000_000)
              : null,
          aiCreditsLimit:
            rawCustomLimits.aiCreditsLimit !== undefined && rawCustomLimits.aiCreditsLimit !== null
              ? safeFiniteNumber(rawCustomLimits.aiCreditsLimit, -1, -1, 10_000_000)
              : null,
          customPriceBRL:
            rawCustomLimits.customPriceBRL !== undefined && rawCustomLimits.customPriceBRL !== null
              ? safeFiniteNumber(rawCustomLimits.customPriceBRL, 0, 0, 1_000_000)
              : null,
          notes: typeof rawCustomLimits.notes === 'string' ? rawCustomLimits.notes : '',
        }
      : undefined;

    return {
      uid,
      displayName: typeof u.displayName === 'string' ? u.displayName : 'Usuário',
      email: typeof u.email === 'string' ? u.email : '',
      photoURL: typeof u.photoURL === 'string' ? u.photoURL : '',
      role: u.role === 'admin' || uid === PRIMARY_ADMIN_UID ? 'admin' : 'user',
      plan: planId,
      planName: planId === 'trial' ? TRIAL_ACCESS_LABEL : planDef?.name || planId,
      planStatus,
      isTrialAccess,
      planExpiresAt: toIsoString(sub?.currentPeriodEnd ?? u.planExpiresAt),
      createdAt: toIsoString(u.createdAt),
      lastLoginAt: toIsoString(u.lastLoginAt) || toIsoString(u.updatedAt),
      suspended: Boolean(u.suspended),
      suspendedReason: typeof u.suspendedReason === 'string' ? u.suspendedReason : '',
      revokedAt: toIsoString(u.revokedAt),
      projectCount: projectCounts.get(uid) || 0,
      storageUsedBytes: storageByUid.get(uid) || 0,
      aiCredits: safeFiniteNumber(u.aiCredits, 0, 0, 100_000_000),
      aiTokensUsed: Math.max(safeFiniteNumber(u.aiTokensUsed, 0, 0, 1_000_000_000), aiStats.tokens),
      aiCostEstimatedBRL: Math.max(safeFiniteNumber(u.aiCostEstimated, 0, 0, 1_000_000), aiStats.cost),
      totalSpentBRL: spentByUid.get(uid) || safeFiniteNumber(u.totalSpentBRL, 0, 0, 100_000_000),
      isPrimaryAdmin: uid === PRIMARY_ADMIN_UID,
      customLimits,
    };
  });

  // Merge Firebase Auth users that do not have a /users/{uid} Firestore doc yet
  for (const au of authRes.users) {
    if (seenUids.has(au.uid)) continue;
    const sub = subByUid.get(au.uid);
    const planId = normalizePlanId(sub?.plan);
    const aiStats = aiByUid.get(au.uid) || { tokens: 0, cost: 0 };
    const planDef = plansById.get(planId);
    users.push({
      uid: au.uid,
      displayName: au.displayName,
      email: au.email,
      photoURL: au.photoURL,
      role: au.uid === PRIMARY_ADMIN_UID ? 'admin' : 'user',
      plan: planId,
      planName: planId === 'trial' ? TRIAL_ACCESS_LABEL : planDef?.name || planId,
      planStatus: planId === 'trial' ? 'trial_access' : 'active',
      isTrialAccess: planId === 'trial',
      planExpiresAt: toIsoString(sub?.currentPeriodEnd),
      createdAt: au.createdAt,
      lastLoginAt: au.lastSignInAt,
      suspended: au.disabled,
      suspendedReason: au.disabled ? 'Desabilitado no Firebase Auth' : '',
      revokedAt: null,
      projectCount: projectCounts.get(au.uid) || 0,
      storageUsedBytes: storageByUid.get(au.uid) || 0,
      aiCredits: 0,
      aiTokensUsed: aiStats.tokens,
      aiCostEstimatedBRL: aiStats.cost,
      totalSpentBRL: spentByUid.get(au.uid) || 0,
      isPrimaryAdmin: au.uid === PRIMARY_ADMIN_UID,
      authOnly: true,
    });
  }

  users.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

  return {
    users,
    projects,
    plans: plansBundle.plans,
    transactions,
    aiLogs: aiDocs,
    warnings: Array.from(new Set(warnings)),
    permissionDenied,
    authSyncAvailable: authRes.available,
    authUsersCount: authRes.users.length,
    firestoreUsersCount: userDocs.length,
  };
}

async function syncAuthUsersToFirestore(store: AdminFirestoreClient): Promise<{
  available: boolean;
  error?: string;
  created: number;
  alreadySynced: number;
  totalAuthUsers: number;
  totalFirestoreUsers: number;
}> {
  const authRes = await listAllAuthUsers(2000);
  if (!authRes.available) {
    return {
      available: false,
      error: authRes.error,
      created: 0,
      alreadySynced: 0,
      totalAuthUsers: 0,
      totalFirestoreUsers: 0,
    };
  }

  const existingDocs = await store.listCollection('users', 2000);
  const existingIds = new Set(
    existingDocs.map((d) => (typeof d.uid === 'string' && d.uid ? d.uid : d.__id)),
  );
  const now = new Date().toISOString();
  let created = 0;
  let alreadySynced = 0;

  for (const au of authRes.users) {
    if (existingIds.has(au.uid)) {
      alreadySynced += 1;
      continue;
    }
    const wasCreated = await store.createDocIfMissing(
      `users/${au.uid}`,
      {
        uid: au.uid,
        email: clampText(au.email, 254),
        displayName: clampText(au.displayName || 'Usuário', 120),
        photoURL: clampText(au.photoURL, 500),
        role: au.uid === PRIMARY_ADMIN_UID ? 'admin' : 'user',
        plan: 'trial',
        planStatus: 'trial_access',
        suspended: au.disabled,
        aiCredits: 0,
        aiTokensUsed: 0,
        aiCostEstimated: 0,
        totalSpentBRL: 0,
        createdAt: au.createdAt || now,
        lastLoginAt: au.lastSignInAt || au.createdAt || now,
        updatedAt: now,
      },
      { timestampFields: ['createdAt', 'lastLoginAt', 'updatedAt'] },
    );
    existingIds.add(au.uid);
    if (wasCreated) {
      created += 1;
    } else {
      alreadySynced += 1;
    }
  }

  return {
    available: true,
    created,
    alreadySynced,
    totalAuthUsers: authRes.users.length,
    totalFirestoreUsers: existingIds.size,
  };
}

export function registerAdminRoutes(app: express.Express): void {
  // -------------------------------------------------------------------------
  // Public safe platform status & plans (no secrets exposed)
  // -------------------------------------------------------------------------
  app.get('/api/platform/status', async (_req, res) => {
    const store = new AdminFirestoreClient(null);
    const [general, plansBundle] = await Promise.all([
      fetchGeneralSettings(store),
      fetchAllPlans(store),
    ]);

    return res.json({
      general,
      subscriptionsEnabled: general.subscriptionsEnabled,
      plans: plansBundle.plans,
    });
  });

  // -------------------------------------------------------------------------
  // Authenticated user notifications & support tickets
  // -------------------------------------------------------------------------
  app.get('/api/notifications', async (req, res) => {
    const authCtx = await verifyBearerToken(req);
    if (!authCtx) return res.status(401).json({ error: 'Não autenticado.' });
    const store = new AdminFirestoreClient(authCtx.token);
    try {
      const [userDoc, subDoc, list] = await Promise.all([
        store.getDoc(`users/${authCtx.decoded.uid}`).catch(() => null),
        store.getDoc(`subscriptions/${authCtx.decoded.uid}`).catch(() => null),
        store.listCollection('announcements', 100).catch(() => []),
      ]);
      const userPlan = normalizePlanId(subDoc?.plan ?? userDoc?.plan);
      const items = list
        .filter((a) => a.active !== false)
        .filter((a) => {
          const targets = Array.isArray(a.targetPlans) ? (a.targetPlans as string[]) : [];
          return targets.length === 0 || targets.includes(userPlan);
        })
        .map((a) => ({
          id: typeof a.id === 'string' ? a.id : a.__id,
          title: typeof a.title === 'string' ? a.title : '',
          message: typeof a.message === 'string' ? a.message : '',
          severity: a.severity === 'warning' || a.severity === 'success' ? a.severity : 'info',
          createdAt: toIsoString(a.createdAt) || new Date().toISOString(),
        }))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

      return res.json({ announcements: items });
    } catch {
      return res.json({ announcements: [] });
    }
  });

  app.get('/api/support/tickets', async (req, res) => {
    const authCtx = await verifyBearerToken(req);
    if (!authCtx) return res.status(401).json({ error: 'Não autenticado.' });
    const store = new AdminFirestoreClient(authCtx.token);
    const { hasServiceAccount } = getAdminFirebase();
    try {
      if (hasServiceAccount) {
        const db = getAdminFirebase().db!;
        const snap = await db
          .collection('support_tickets')
          .where('userId', '==', authCtx.decoded.uid)
          .limit(50)
          .get();
        const tickets = snap.docs
          .map((d) => {
            const x = d.data();
            return {
              id: d.id,
              subject: String(x.subject || ''),
              message: String(x.message || ''),
              status: String(x.status || 'open'),
              priority: String(x.priority || 'normal'),
              messages: Array.isArray(x.messages) ? x.messages : [],
              createdAt: toIsoString(x.createdAt) || new Date().toISOString(),
              updatedAt: toIsoString(x.updatedAt) || new Date().toISOString(),
            };
          })
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        return res.json({ tickets });
      }
      // Without service account, return empty list cleanly — client reads own tickets via Firestore SDK directly
      return res.json({ tickets: [], useClientSdk: true });
    } catch {
      return res.json({ tickets: [] });
    }
  });

  app.post('/api/support/tickets', async (req, res) => {
    const authCtx = await verifyBearerToken(req);
    if (!authCtx) return res.status(401).json({ error: 'Não autenticado.' });
    const subject = clampText(req.body?.subject, 200);
    const message = clampText(req.body?.message, 4000);
    const priority = req.body?.priority === 'high' || req.body?.priority === 'low' ? req.body.priority : 'normal';
    if (subject.length < 3 || message.length < 5) {
      return res.status(400).json({ error: 'Informe um assunto e uma mensagem detalhada.' });
    }
    const store = new AdminFirestoreClient(authCtx.token);
    const id = makeId('tkt');
    const now = new Date().toISOString();
    const docData = {
      id,
      userId: authCtx.decoded.uid,
      userEmail: authCtx.decoded.email || '',
      userName: clampText(authCtx.decoded.name || authCtx.decoded.email?.split('@')[0] || 'Usuário', 120),
      subject,
      message,
      status: 'open',
      priority,
      messages: [
        {
          id: makeId('msg'),
          senderRole: 'user',
          senderEmail: authCtx.decoded.email || '',
          text: message,
          createdAt: now,
        },
      ],
      createdAt: now,
      updatedAt: now,
    };
    try {
      await store.setDoc(`support_tickets/${id}`, docData, { timestampFields: ['createdAt', 'updatedAt'] });
      return res.status(201).json({ ticket: docData });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Não foi possível abrir o chamado agora.',
      });
    }
  });

  // -------------------------------------------------------------------------
  // Authenticated Payment Gateway Webhook (HMAC-SHA256)
  // -------------------------------------------------------------------------
  app.post('/api/webhooks/payments', async (req, res) => {
    const publicStore = new AdminFirestoreClient(null);
    const general = await fetchGeneralSettings(publicStore);
    if (!general.subscriptionsEnabled) {
      return res.status(503).json({
        error: 'Sistema de assinaturas e pagamentos desativado no momento (modo de testes).',
      });
    }

    const secret = process.env.PAYMENT_WEBHOOK_SECRET?.trim();
    if (!secret) {
      return res.status(503).json({
        error: 'PAYMENT_WEBHOOK_SECRET não configurado no servidor.',
      });
    }

    const sigHeader =
      (req.headers['x-webhook-signature'] as string) ||
      (req.headers['x-hub-signature-256'] as string) ||
      '';
    const rawBody: Buffer = (req as express.Request & { rawBody?: Buffer }).rawBody || Buffer.from(JSON.stringify(req.body || {}));
    const providedSig = sigHeader.replace(/^sha256=/i, '').trim().toLowerCase();
    const expectedSig = crypto.createHmac('sha256', secret).update(rawBody).digest('hex').toLowerCase();

    const sigBuf = /^[a-f0-9]{64}$/.test(providedSig) ? Buffer.from(providedSig, 'hex') : null;
    const expectedBuf = Buffer.from(expectedSig, 'hex');
    if (!sigBuf || sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      return res.status(401).json({ error: 'Assinatura do webhook inválida.' });
    }

    const { hasServiceAccount } = getAdminFirebase();
    if (!hasServiceAccount) {
      return res.status(503).json({
        error: 'FIREBASE_SERVICE_ACCOUNT_JSON é necessário para gravar eventos de webhook sem sessão de usuário.',
      });
    }

    const store = new AdminFirestoreClient(null);
    const body = req.body || {};
    const userId = safeId(body.userId || body.uid);
    const normalizedPlan = normalizePlanId(body.planId);
    const planId = normalizedPlan === 'trial' ? 'standard' : normalizedPlan;
    const statusRaw = String(body.status || 'pending');
    const status: AdminTransaction['status'] =
      statusRaw === 'approved' || statusRaw === 'declined' || statusRaw === 'refunded' || statusRaw === 'canceled'
        ? statusRaw
        : 'pending';
    const gross = safeFiniteNumber(body.grossAmountBRL ?? body.amount, 0, 0, 1_000_000);
    const fee = safeFiniteNumber(body.feeAmountBRL ?? body.fee, 0, 0, gross);
    const net = Math.max(0, gross - fee);
    const externalId = clampText(body.externalId || body.eventId || '', 128);
    const txId = safeId(body.transactionId || externalId) || makeId('tx');
    const now = new Date().toISOString();

    try {
      await store.setDoc(
        `transactions/${txId}`,
        {
          id: txId,
          userId: userId || '',
          userEmail: clampText(body.userEmail || '', 254),
          userName: clampText(body.userName || '', 120),
          planId,
          planName: clampText(body.planName || planId, 80),
          gateway: clampText(body.gateway || 'webhook', 60),
          externalId,
          status,
          grossAmountBRL: gross,
          feeAmountBRL: fee,
          netAmountBRL: net,
          couponCode: clampText(body.couponCode || '', 40).toUpperCase(),
          description: clampText(body.description || `Webhook ${status}`, 300),
          createdAt: now,
        },
        { merge: true, timestampFields: ['createdAt'] },
      );

      if (userId) {
        if (status === 'approved') {
          const periodEnd = new Date(Date.now() + 30 * 86_400_000).toISOString();
          await store.setDoc(
            `subscriptions/${userId}`,
            {
              uid: userId,
              plan: planId,
              status: 'active',
              currentPeriodEnd: periodEnd,
              updatedAt: now,
            },
            { merge: true, timestampFields: ['currentPeriodEnd', 'updatedAt'] },
          );
          await store.setDoc(
            `users/${userId}`,
            { plan: planId, planStatus: 'active', planExpiresAt: periodEnd, updatedAt: now },
            { merge: true, timestampFields: ['planExpiresAt', 'updatedAt'] },
          );
        } else if (status === 'canceled' || status === 'refunded') {
          await store.setDoc(
            `subscriptions/${userId}`,
            { uid: userId, status: 'canceled', updatedAt: now },
            { merge: true, timestampFields: ['updatedAt'] },
          );
          await store.setDoc(
            `users/${userId}`,
            { planStatus: 'canceled', updatedAt: now },
            { merge: true, timestampFields: ['updatedAt'] },
          );
        }
      }

      return res.json({ received: true, transactionId: txId, status });
    } catch (err) {
      await recordPlatformError(
        store,
        'payment_webhook',
        err instanceof Error ? err.message : 'Erro ao processar webhook.',
        txId,
      );
      return res.status(500).json({ error: 'Falha ao processar evento de pagamento.' });
    }
  });

  // -------------------------------------------------------------------------
  // Protected /api/admin/* middleware
  // -------------------------------------------------------------------------
  const requireAdmin: express.RequestHandler = async (req, res, next) => {
    const ctx = await resolveAdminContext(req);
    if (!ctx) {
      return res.status(403).json({ error: 'Acesso restrito a administradores autorizados.' });
    }
    (req as express.Request & { adminCtx?: AdminAuthContext }).adminCtx = ctx;
    return next();
  };

  const getCtx = (req: express.Request): AdminAuthContext => {
    return (req as express.Request & { adminCtx: AdminAuthContext }).adminCtx;
  };

  // Session check
  app.get('/api/admin/me', requireAdmin, (req, res) => {
    const ctx = getCtx(req);
    const { hasServiceAccount } = getAdminFirebase();
    const info: AdminSessionInfo = {
      uid: ctx.decoded.uid,
      email: ctx.decoded.email || '',
      displayName: String(ctx.decoded.name || ctx.decoded.email?.split('@')[0] || 'Administrador'),
      isPrimaryAdmin: ctx.decoded.uid === PRIMARY_ADMIN_UID,
      adminSource: ctx.adminSource,
      hasServiceAccount,
      hasWebhookSecret: Boolean(process.env.PAYMENT_WEBHOOK_SECRET?.trim()),
      primaryAdminUid: PRIMARY_ADMIN_UID,
    };
    return res.json(info);
  });

  // Real-time Firebase & Firestore integration diagnostics
  app.get('/api/admin/diagnostics', requireAdmin, async (req, res) => {
    const ctx = getCtx(req);
    const { hasServiceAccount, serviceAccountStatus, serviceAccountProjectMatch } = getAdminFirebase();
    const hasWebhookSecret = Boolean(process.env.PAYMENT_WEBHOOK_SECRET?.trim());

    const checkCollection = async (name: string, label: string, maxDocs = 50): Promise<AdminCollectionCheck> => {
      try {
        const docs = await ctx.store.listCollection(name, maxDocs);
        return { name, label, status: 'ok', count: docs.length };
      } catch (err) {
        return {
          name,
          label,
          status: isFirestorePermissionError(err) ? 'permission_denied' : 'error',
          count: 0,
          message: formatFirestoreErrorMessage(err, name),
        };
      }
    };

    const checkDoc = async (path: string, label: string): Promise<AdminCollectionCheck> => {
      try {
        const doc = await ctx.store.getDoc(path);
        return { name: path, label, status: 'ok', count: doc ? 1 : 0 };
      } catch (err) {
        return {
          name: path,
          label,
          status: isFirestorePermissionError(err) ? 'permission_denied' : 'error',
          count: 0,
          message: formatFirestoreErrorMessage(err, path),
        };
      }
    };

    const checkProjectsGroup = async (): Promise<AdminCollectionCheck> => {
      try {
        const docs = await ctx.store.listCollectionGroup('projects', 200);
        return { name: 'projects', label: 'Projetos (collection group)', status: 'ok', count: docs.length };
      } catch (err) {
        return {
          name: 'projects',
          label: 'Projetos (collection group)',
          status: isFirestorePermissionError(err) ? 'permission_denied' : 'error',
          count: 0,
          message: formatFirestoreErrorMessage(err, 'projects'),
        };
      }
    };

    const [checks, authRes] = await Promise.all([
      Promise.all([
        checkCollection('users', 'Usuários (/users)', 500),
        checkCollection('plans', 'Planos (/plans)', 50),
        checkCollection('subscriptions', 'Assinaturas (/subscriptions)', 500),
        checkDoc('platform_settings/general', 'Configuração geral'),
        checkDoc('platform_settings/integrations', 'Integrações'),
        checkDoc('platform_settings/ai_limits', 'Limites de IA'),
        checkProjectsGroup(),
        checkCollection('transactions', 'Transações (/transactions)', 200),
        checkCollection('ai_usage', 'Uso de IA (/ai_usage)', 200),
        checkCollection('coupons', 'Cupons (/coupons)', 100),
        checkCollection('announcements', 'Avisos (/announcements)', 100),
        checkCollection('support_tickets', 'Chamados (/support_tickets)', 100),
        checkCollection('admins', 'Admins (/admins)', 50),
        checkCollection('admin_audit_logs', 'Auditoria (/admin_audit_logs)', 50),
        checkCollection('error_logs', 'Logs de erro (/error_logs)', 50),
      ]),
      listAllAuthUsers(2000),
    ]);

    const deniedCollections = checks
      .filter((c) => c.status === 'permission_denied')
      .map((c) => c.name);
    const firestoreUsersCheck = checks.find((c) => c.name === 'users');

    const payload: AdminDiagnosticsData = {
      projectId: FIREBASE_PROJECT_ID,
      checkedAt: new Date().toISOString(),
      hasServiceAccount,
      serviceAccountStatus,
      serviceAccountProjectMatch,
      hasWebhookSecret,
      authUsersAvailable: authRes.available,
      authUsersCount: authRes.users.length,
      authUsersError: authRes.error,
      firestoreUsersCount: firestoreUsersCheck?.count || 0,
      rulesPublishRequired: deniedCollections.length > 0,
      deniedCollections,
      checks,
    };

    return res.json(payload);
  });

  // Overview KPIs & Charts
  app.get('/api/admin/overview', requireAdmin, async (req, res) => {
    const ctx = getCtx(req);
    try {
      const range = resolveDateRange(req.query.range, req.query.from, req.query.to);
      const [bundle, generalRes] = await Promise.all([
        fetchUsersBundle(ctx.store),
        fetchGeneralSettingsDetailed(ctx.store),
      ]);
      const general = generalRes.general;
      const warnings = [...bundle.warnings];
      if (generalRes.error) warnings.push(generalRes.error);
      const permissionDenied = bundle.permissionDenied || Boolean(generalRes.permissionDenied);

      const nowMs = Date.now();
      const dayStartMs = Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate());
      const monthStartMs = Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1);

      const plansMap = new Map(bundle.plans.map((p) => [p.id, p]));

      const activeUsers = bundle.users.filter((u) => !u.suspended).length;
      const newSignups = bundle.users.filter((u) => {
        const ms = u.createdAt ? Date.parse(u.createdAt) : NaN;
        return !Number.isNaN(ms) && ms >= range.fromMs && ms <= range.toMs;
      }).length;

      let trialAccessUsers = 0;
      let activeSubscribers = 0;
      let standardSubscribers = 0;
      let proSubscribers = 0;
      let enterpriseSubscribers = 0;
      let canceledSubscriptions = 0;
      let mrrBRL = 0;

      const planSubsMap = new Map<string, number>();
      for (const u of bundle.users) {
        const pid = normalizePlanId(u.plan);
        if (u.planStatus === 'canceled') {
          canceledSubscriptions += 1;
        }
        if (u.isTrialAccess || pid === 'trial') {
          trialAccessUsers += 1;
          continue;
        }
        if ((u.planStatus === 'active' || u.planStatus === 'trialing') && !u.suspended) {
          activeSubscribers += 1;
          planSubsMap.set(pid, (planSubsMap.get(pid) || 0) + 1);
          const customPrice = u.customLimits?.customPriceBRL;
          const basePrice = plansMap.get(pid)?.priceMonthlyBRL || 0;
          if (u.planStatus === 'active') {
            mrrBRL += typeof customPrice === 'number' && customPrice > 0 ? customPrice : basePrice;
          }
          if (pid === 'standard') standardSubscribers += 1;
          if (pid === 'pro') proSubscribers += 1;
          if (pid === 'enterprise') enterpriseSubscribers += 1;
        }
      }

      let totalRevenueBRL = 0;
      let dailyRevenueBRL = 0;
      let monthlyRevenueBRL = 0;
      let gatewayFeesBRL = 0;
      let pendingPayments = 0;
      let declinedPayments = 0;
      const planRevenueMap = new Map<string, number>();

      for (const tx of bundle.transactions) {
        const ms = Date.parse(tx.createdAt);
        if (tx.status === 'approved') {
          totalRevenueBRL += tx.grossAmountBRL;
          gatewayFeesBRL += tx.feeAmountBRL;
          planRevenueMap.set(tx.planId, (planRevenueMap.get(tx.planId) || 0) + tx.grossAmountBRL);
          if (!Number.isNaN(ms) && ms >= dayStartMs && ms <= nowMs + 60_000) dailyRevenueBRL += tx.grossAmountBRL;
          if (!Number.isNaN(ms) && ms >= monthStartMs) monthlyRevenueBRL += tx.grossAmountBRL;
        } else if (tx.status === 'pending') {
          pendingPayments += 1;
        } else if (tx.status === 'declined') {
          declinedPayments += 1;
        }
      }

      let aiRequests = 0;
      let aiTokens = 0;
      let aiCostBRL = 0;
      for (const log of bundle.aiLogs) {
        const ms = Date.parse(toIsoString(log.createdAt) || '');
        if (!Number.isNaN(ms) && ms >= range.fromMs && ms <= range.toMs) {
          aiRequests += 1;
          aiTokens += safeFiniteNumber(log.totalTokens, 0, 0, 1_000_000_000);
          aiCostBRL += safeFiniteNumber(log.estimatedCostBRL, 0, 0, 1_000_000);
        }
      }

      const publishedSites = bundle.projects.filter((p) => p.status === 'published' || Boolean(p.publishedUrl)).length;

      // Build daily series inside selected range (capped at 92 points)
      const dayBuckets = new Map<
        string,
        { date: string; label: string; revenueBRL: number; signups: number; projects: number; aiCostBRL: number; aiTokens: number }
      >();
      const startDay = new Date(range.fromMs);
      const totalDays = Math.min(92, Math.max(1, Math.ceil((range.toMs - range.fromMs) / 86_400_000)));
      for (let i = 0; i < totalDays; i++) {
        const d = new Date(startDay.getTime() + i * 86_400_000);
        const key = d.toISOString().slice(0, 10);
        const label = `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
        dayBuckets.set(key, { date: key, label, revenueBRL: 0, signups: 0, projects: 0, aiCostBRL: 0, aiTokens: 0 });
      }

      for (const u of bundle.users) {
        const key = (u.createdAt || '').slice(0, 10);
        const b = dayBuckets.get(key);
        if (b) b.signups += 1;
      }
      for (const p of bundle.projects) {
        const key = (p.createdAt || '').slice(0, 10);
        const b = dayBuckets.get(key);
        if (b) b.projects += 1;
      }
      for (const tx of bundle.transactions) {
        if (tx.status !== 'approved') continue;
        const key = tx.createdAt.slice(0, 10);
        const b = dayBuckets.get(key);
        if (b) b.revenueBRL += tx.grossAmountBRL;
      }
      for (const log of bundle.aiLogs) {
        const key = (toIsoString(log.createdAt) || '').slice(0, 10);
        const b = dayBuckets.get(key);
        if (b) {
          b.aiCostBRL += safeFiniteNumber(log.estimatedCostBRL, 0, 0, 1_000_000);
          b.aiTokens += safeFiniteNumber(log.totalTokens, 0, 0, 1_000_000_000);
        }
      }

      const planBreakdown = bundle.plans.map((p) => ({
        planId: p.id,
        planName: p.name,
        subscribers: planSubsMap.get(p.id) || 0,
        revenueBRL: planRevenueMap.get(p.id) || 0,
      }));

      const totalAiCostAllTime = bundle.aiLogs.reduce(
        (acc, l) => acc + safeFiniteNumber(l.estimatedCostBRL, 0, 0, 1_000_000),
        0,
      );

      return res.json({
        range: { preset: range.preset, from: range.fromIso, to: range.toIso },
        subscriptionsEnabled: general.subscriptionsEnabled,
        kpis: {
          totalUsers: bundle.users.length,
          activeUsers,
          trialAccessUsers,
          newSignups,
          activeSubscribers,
          standardSubscribers,
          proSubscribers,
          enterpriseSubscribers,
          totalRevenueBRL,
          mrrBRL,
          dailyRevenueBRL,
          monthlyRevenueBRL,
          canceledSubscriptions,
          pendingPayments,
          declinedPayments,
          totalProjects: bundle.projects.length,
          publishedSites,
          aiRequests,
          aiTokens,
          aiCostBRL,
          gatewayFeesBRL,
          estimatedProfitBRL: totalRevenueBRL - gatewayFeesBRL - totalAiCostAllTime,
        },
        series: Array.from(dayBuckets.values()),
        planBreakdown,
        warnings: Array.from(new Set(warnings)),
        permissionDenied,
      });
    } catch (err) {
      return sendAdminError(res, err, 'overview');
    }
  });

  // -------------------------------------------------------------------------
  // Users Management
  // -------------------------------------------------------------------------
  app.get('/api/admin/users', requireAdmin, async (req, res) => {
    const ctx = getCtx(req);
    try {
      const bundle = await fetchUsersBundle(ctx.store);
      return res.json({
        users: bundle.users,
        plans: bundle.plans,
        warnings: bundle.warnings,
        permissionDenied: bundle.permissionDenied,
        authSyncAvailable: bundle.authSyncAvailable,
        authUsersCount: bundle.authUsersCount,
        firestoreUsersCount: bundle.firestoreUsersCount,
      });
    } catch (err) {
      return sendAdminError(res, err, 'users');
    }
  });

  app.post('/api/admin/users/sync-auth', requireAdmin, async (req, res) => {
    const ctx = getCtx(req);
    const { hasServiceAccount } = getAdminFirebase();
    if (!hasServiceAccount) {
      return res.status(400).json({
        error: 'Configure FIREBASE_SERVICE_ACCOUNT_JSON no servidor para importar contas diretamente do Firebase Authentication.',
      });
    }
    try {
      const result = await syncAuthUsersToFirestore(ctx.store);
      if (!result.available) {
        return res.status(500).json({
          error: result.error || 'Falha ao consultar usuários no Firebase Auth.',
        });
      }

      await recordAuditLog(
        ctx,
        'users.sync_auth',
        'users',
        'firebase_auth',
        `Sincronização Firebase Auth → Firestore: ${result.created} novos criados, ${result.alreadySynced} já sincronizados (total Auth: ${result.totalAuthUsers})`,
      );

      return res.json({
        ok: true,
        created: result.created,
        alreadySynced: result.alreadySynced,
        totalAuthUsers: result.totalAuthUsers,
        totalFirestoreUsers: result.totalFirestoreUsers,
      });
    } catch (err) {
      return sendAdminError(res, err, 'users');
    }
  });

  app.patch('/api/admin/users/:uid', requireAdmin, async (req, res) => {
    const ctx = getCtx(req);
    const uid = safeId(req.params.uid);
    if (!uid) return res.status(400).json({ error: 'UID inválido.' });

    const body = req.body || {};
    const now = new Date().toISOString();
    const userUpdates: Record<string, unknown> = { updatedAt: now };
    const tsFields = ['updatedAt'];
    const summaryParts: string[] = [];

    if (typeof body.plan === 'string' && safeId(body.plan)) {
      const normalized = normalizePlanId(body.plan);
      userUpdates.plan = normalized;
      summaryParts.push(`plano=${normalized}`);
      if (normalized === 'trial' && !body.planStatus) {
        userUpdates.planStatus = 'trial_access';
      }
    }
    if (
      body.planStatus === 'trial_access' ||
      body.planStatus === 'active' ||
      body.planStatus === 'trialing' ||
      body.planStatus === 'past_due' ||
      body.planStatus === 'canceled'
    ) {
      userUpdates.planStatus = body.planStatus;
      summaryParts.push(`status=${body.planStatus}`);
    }
    if (typeof body.grantDays === 'number' && body.grantDays > 0) {
      const expires = new Date(Date.now() + Math.min(3650, body.grantDays) * 86_400_000).toISOString();
      userUpdates.planExpiresAt = expires;
      tsFields.push('planExpiresAt');
      summaryParts.push(`liberado por ${Math.min(3650, body.grantDays)} dias`);
    }
    if (typeof body.addAiCredits === 'number' && Number.isFinite(body.addAiCredits)) {
      const existing = await ctx.store.getDoc(`users/${uid}`);
      const currentCredits = safeFiniteNumber(existing?.aiCredits, 0, 0, 100_000_000);
      const nextCredits = Math.max(0, Math.min(100_000_000, currentCredits + Math.round(body.addAiCredits)));
      userUpdates.aiCredits = nextCredits;
      summaryParts.push(`créditosIA=${nextCredits}`);
    }
    if (typeof body.suspended === 'boolean') {
      if (uid === PRIMARY_ADMIN_UID && body.suspended) {
        return res.status(400).json({ error: 'Não é possível suspender o administrador principal.' });
      }
      userUpdates.suspended = body.suspended;
      userUpdates.suspendedReason = clampText(body.suspendedReason || '', 300);
      summaryParts.push(body.suspended ? 'conta suspensa' : 'conta reativada');
    } else if (typeof body.suspendedReason === 'string') {
      userUpdates.suspendedReason = clampText(body.suspendedReason, 300);
    }

    let customLimitsPayload: Record<string, unknown> | null = null;
    if (body.customLimits && typeof body.customLimits === 'object') {
      const cl = body.customLimits as Record<string, unknown>;
      customLimitsPayload = {
        maxProjects:
          cl.maxProjects !== null && cl.maxProjects !== undefined && cl.maxProjects !== ''
            ? safeFiniteNumber(cl.maxProjects, 15, -1, 100_000)
            : null,
        maxPublishedSites:
          cl.maxPublishedSites !== null && cl.maxPublishedSites !== undefined && cl.maxPublishedSites !== ''
            ? safeFiniteNumber(cl.maxPublishedSites, -1, -1, 100_000)
            : null,
        storageLimitMB:
          cl.storageLimitMB !== null && cl.storageLimitMB !== undefined && cl.storageLimitMB !== ''
            ? safeFiniteNumber(cl.storageLimitMB, -1, -1, 1_000_000)
            : null,
        aiCreditsLimit:
          cl.aiCreditsLimit !== null && cl.aiCreditsLimit !== undefined && cl.aiCreditsLimit !== ''
            ? safeFiniteNumber(cl.aiCreditsLimit, -1, -1, 10_000_000)
            : null,
        customPriceBRL:
          cl.customPriceBRL !== null && cl.customPriceBRL !== undefined && cl.customPriceBRL !== ''
            ? safeFiniteNumber(cl.customPriceBRL, 0, 0, 1_000_000)
            : null,
        notes: clampText(cl.notes || '', 400),
      };
      summaryParts.push('limites personalizados atualizados');
    }

    try {
      await ctx.store.setDoc(`users/${uid}`, userUpdates, { merge: true, timestampFields: tsFields });

      if (userUpdates.plan || userUpdates.planStatus || userUpdates.planExpiresAt || customLimitsPayload) {
        const subUpdates: Record<string, unknown> = { uid, updatedAt: now };
        const subTs = ['updatedAt'];
        if (userUpdates.plan) subUpdates.plan = userUpdates.plan;
        if (userUpdates.planStatus) subUpdates.status = userUpdates.planStatus;
        if (userUpdates.planExpiresAt) {
          subUpdates.currentPeriodEnd = userUpdates.planExpiresAt;
          subTs.push('currentPeriodEnd');
        }
        if (customLimitsPayload) {
          subUpdates.customLimits = customLimitsPayload;
        }
        await ctx.store.setDoc(`subscriptions/${uid}`, subUpdates, { merge: true, timestampFields: subTs });
      }

      let authSynced = false;
      if (typeof body.suspended === 'boolean') {
        const { auth, hasServiceAccount } = getAdminFirebase();
        if (hasServiceAccount) {
          await auth.updateUser(uid, { disabled: body.suspended }).catch(() => {});
          authSynced = true;
        }
      }

      await recordAuditLog(ctx, 'user.update', 'user', uid, summaryParts.join(', ') || 'Atualização de usuário');
      return res.json({ ok: true, authSynced });
    } catch (err) {
      return sendAdminError(res, err, 'users');
    }
  });

  app.post('/api/admin/users/:uid/revoke', requireAdmin, async (req, res) => {
    const ctx = getCtx(req);
    const uid = safeId(req.params.uid);
    if (!uid) return res.status(400).json({ error: 'UID inválido.' });
    if (uid === PRIMARY_ADMIN_UID) {
      return res.status(400).json({ error: 'Não é possível revogar o acesso do administrador principal.' });
    }
    const now = new Date().toISOString();
    try {
      await ctx.store.setDoc(
        `users/${uid}`,
        { revokedAt: now, updatedAt: now },
        { merge: true, timestampFields: ['revokedAt', 'updatedAt'] },
      );

      let authSynced = false;
      const { auth, hasServiceAccount } = getAdminFirebase();
      if (hasServiceAccount) {
        await auth.revokeRefreshTokens(uid);
        authSynced = true;
      }

      await recordAuditLog(
        ctx,
        'user.revoke',
        'user',
        uid,
        authSynced ? 'Sessões e refresh tokens revogados no Firebase Auth' : 'Acesso marcado como revogado no Firestore',
      );
      return res.json({
        ok: true,
        authSynced,
        notice: authSynced
          ? 'Sessões revogadas imediatamente no Firebase Auth.'
          : 'Revogação registrada no Firestore. Configure FIREBASE_SERVICE_ACCOUNT_JSON para revogar refresh tokens diretamente no Firebase Auth.',
      });
    } catch (err) {
      return sendAdminError(res, err, 'users');
    }
  });

  app.delete('/api/admin/users/:uid', requireAdmin, async (req, res) => {
    const ctx = getCtx(req);
    const uid = safeId(req.params.uid);
    if (!uid) return res.status(400).json({ error: 'UID inválido.' });
    if (uid === PRIMARY_ADMIN_UID) {
      return res.status(400).json({ error: 'Não é possível excluir o administrador principal.' });
    }

    try {
      // Remove projects and chunks belonging to user
      const projs = await ctx.store.listCollection(`users/${uid}/projects`, 200).catch(() => []);
      for (const p of projs) {
        const pid = safeId(p.__id);
        if (!pid) continue;
        const chunks = await ctx.store.listCollection(`users/${uid}/projects/${pid}/content`, 30).catch(() => []);
        for (const c of chunks) {
          await ctx.store.deleteDoc(`users/${uid}/projects/${pid}/content/${c.__id}`).catch(() => {});
        }
        await ctx.store.deleteDoc(`users/${uid}/projects/${pid}`).catch(() => {});
      }
      await ctx.store.deleteDoc(`subscriptions/${uid}`).catch(() => {});
      await ctx.store.deleteDoc(`admins/${uid}`).catch(() => {});
      await ctx.store.deleteDoc(`users/${uid}`);

      let authDeleted = false;
      const { auth, hasServiceAccount } = getAdminFirebase();
      if (hasServiceAccount) {
        await auth.deleteUser(uid).catch(() => {});
        authDeleted = true;
      }

      await recordAuditLog(ctx, 'user.delete', 'user', uid, `Conta excluída (Auth removido: ${authDeleted ? 'sim' : 'não'})`);
      return res.json({
        ok: true,
        authDeleted,
        notice: authDeleted
          ? 'Usuário removido do Firestore e do Firebase Auth.'
          : 'Dados do Firestore excluídos. Configure FIREBASE_SERVICE_ACCOUNT_JSON para também remover o login do Firebase Auth.',
      });
    } catch (err) {
      return sendAdminError(res, err, 'users');
    }
  });

  // -------------------------------------------------------------------------
  // Finance Management & CSV Export
  // -------------------------------------------------------------------------
  app.get('/api/admin/finance', requireAdmin, async (req, res) => {
    const ctx = getCtx(req);
    try {
      const warnings: string[] = [];
      let permissionDenied = false;
      const trackTx = async () => {
        try {
          return await ctx.store.listCollection('transactions', 500);
        } catch (err) {
          if (isFirestorePermissionError(err)) permissionDenied = true;
          warnings.push(formatFirestoreErrorMessage(err, 'transactions'));
          return [];
        }
      };
      const [txDocs, plansBundle, intDoc, generalRes] = await Promise.all([
        trackTx(),
        fetchAllPlans(ctx.store),
        ctx.store.getDoc('platform_settings/integrations').catch((err) => {
          if (isFirestorePermissionError(err)) permissionDenied = true;
          warnings.push(formatFirestoreErrorMessage(err, 'platform_settings/integrations'));
          return null;
        }),
        fetchGeneralSettingsDetailed(ctx.store),
      ]);
      const general = generalRes.general;
      if (plansBundle.error) {
        if (plansBundle.permissionDenied) permissionDenied = true;
        warnings.push(plansBundle.error);
      }
      if (generalRes.error) {
        if (generalRes.permissionDenied) permissionDenied = true;
        warnings.push(generalRes.error);
      }
      const transactions = txDocs.map(mapTransaction).sort((a, b) => b.createdAt.localeCompare(a.createdAt));

      let grossBRL = 0;
      let feesBRL = 0;
      let netBRL = 0;
      let refundedBRL = 0;
      let pendingCount = 0;
      let declinedCount = 0;
      let canceledCount = 0;
      const revByPlan = new Map<string, { planId: string; planName: string; grossBRL: number; count: number }>();

      for (const tx of transactions) {
        if (tx.status === 'approved') {
          grossBRL += tx.grossAmountBRL;
          feesBRL += tx.feeAmountBRL;
          netBRL += tx.netAmountBRL;
          const prev = revByPlan.get(tx.planId) || {
            planId: tx.planId,
            planName: tx.planName || plansBundle.plans.find((p) => p.id === tx.planId)?.name || tx.planId,
            grossBRL: 0,
            count: 0,
          };
          prev.grossBRL += tx.grossAmountBRL;
          prev.count += 1;
          revByPlan.set(tx.planId, prev);
        } else if (tx.status === 'refunded') {
          refundedBRL += tx.grossAmountBRL;
        } else if (tx.status === 'pending') {
          pendingCount += 1;
        } else if (tx.status === 'declined') {
          declinedCount += 1;
        } else if (tx.status === 'canceled') {
          canceledCount += 1;
        }
      }

      return res.json({
        transactions,
        plans: plansBundle.plans,
        subscriptionsEnabled: general.subscriptionsEnabled,
        summary: {
          grossBRL,
          feesBRL,
          netBRL,
          refundedBRL,
          pendingCount,
          declinedCount,
          canceledCount,
          revenueByPlan: Array.from(revByPlan.values()).sort((a, b) => b.grossBRL - a.grossBRL),
        },
        webhookConfigured: Boolean(process.env.PAYMENT_WEBHOOK_SECRET?.trim()),
        webhookEndpointUrl: `${process.env.APP_URL || ''}/api/webhooks/payments`,
        gatewayName:
          typeof intDoc?.paymentGatewayName === 'string'
            ? intDoc.paymentGatewayName
            : 'Webhook genérico',
        warnings: Array.from(new Set(warnings)),
        permissionDenied,
      });
    } catch (err) {
      return sendAdminError(res, err, 'finance');
    }
  });

  app.post('/api/admin/finance/transactions', requireAdmin, async (req, res) => {
    const ctx = getCtx(req);
    const body = req.body || {};
    const id = makeId('tx');
    const gross = safeFiniteNumber(body.grossAmountBRL, 0, 0, 1_000_000);
    const fee = safeFiniteNumber(body.feeAmountBRL, 0, 0, gross);
    const net = Math.max(0, gross - fee);
    const statusRaw = String(body.status || 'approved');
    const status: AdminTransaction['status'] =
      statusRaw === 'approved' || statusRaw === 'pending' || statusRaw === 'declined' || statusRaw === 'refunded' || statusRaw === 'canceled'
        ? statusRaw
        : 'approved';
    const now = new Date().toISOString();
    const tx: AdminTransaction = {
      id,
      userId: clampText(body.userId || '', 128),
      userEmail: clampText(body.userEmail || '', 254),
      userName: clampText(body.userName || '', 120),
      planId: safeId(body.planId) || 'pro',
      planName: clampText(body.planName || '', 80),
      gateway: clampText(body.gateway || 'manual', 60),
      externalId: clampText(body.externalId || '', 128),
      status,
      grossAmountBRL: gross,
      feeAmountBRL: fee,
      netAmountBRL: net,
      couponCode: clampText(body.couponCode || '', 40).toUpperCase(),
      description: clampText(body.description || 'Lançamento manual', 300),
      createdAt: now,
    };

    try {
      await ctx.store.setDoc(`transactions/${id}`, tx as unknown as Record<string, unknown>, {
        timestampFields: ['createdAt'],
      });
      await recordAuditLog(ctx, 'finance.transaction.create', 'transaction', id, `${status} R$ ${gross.toFixed(2)} (${tx.userEmail || 'sem e-mail'})`);
      return res.status(201).json({ transaction: tx });
    } catch (err) {
      return sendAdminError(res, err, 'transactions');
    }
  });

  app.patch('/api/admin/finance/transactions/:id', requireAdmin, async (req, res) => {
    const ctx = getCtx(req);
    const id = safeId(req.params.id);
    if (!id) return res.status(400).json({ error: 'ID inválido.' });
    const statusRaw = String(req.body?.status || '');
    if (!['approved', 'pending', 'declined', 'refunded', 'canceled'].includes(statusRaw)) {
      return res.status(400).json({ error: 'Status de transação inválido.' });
    }
    try {
      await ctx.store.setDoc(`transactions/${id}`, { status: statusRaw }, { merge: true });
      await recordAuditLog(ctx, 'finance.transaction.update', 'transaction', id, `Status alterado para ${statusRaw}`);
      return res.json({ ok: true });
    } catch (err) {
      return sendAdminError(res, err, 'transactions');
    }
  });

  app.get('/api/admin/finance/export.csv', requireAdmin, async (req, res) => {
    const ctx = getCtx(req);
    try {
      const txDocs = await ctx.store.listCollection('transactions', 1000);
      const transactions = txDocs.map(mapTransaction).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const header = [
        'ID',
        'Data',
        'Usuario',
        'Email',
        'Plano',
        'Gateway',
        'Status',
        'Valor Bruto (BRL)',
        'Taxa (BRL)',
        'Valor Liquido (BRL)',
        'Cupom',
        'Descricao',
      ].map(escapeCsvCell).join(',');
      const lines = transactions.map((t) =>
        [
          t.id,
          t.createdAt,
          t.userName,
          t.userEmail,
          t.planName || t.planId,
          t.gateway,
          t.status,
          t.grossAmountBRL.toFixed(2),
          t.feeAmountBRL.toFixed(2),
          t.netAmountBRL.toFixed(2),
          t.couponCode,
          t.description,
        ]
          .map(escapeCsvCell)
          .join(','),
      );
      const csv = [header, ...lines].join('\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="clonerx-financeiro-${new Date().toISOString().slice(0, 10)}.csv"`);
      await recordAuditLog(ctx, 'finance.export_csv', 'report', 'transactions', `Exportados ${transactions.length} registros`);
      return res.send(`\uFEFF${csv}`);
    } catch (err) {
      return sendAdminError(res, err, 'transactions');
    }
  });

  // -------------------------------------------------------------------------
  // Plans Management (Dynamic Firestore Plans)
  // -------------------------------------------------------------------------
  app.get('/api/admin/plans', requireAdmin, async (req, res) => {
    const ctx = getCtx(req);
    const warnings: string[] = [];
    let permissionDenied = false;
    const [plansBundle, generalRes, bundle] = await Promise.all([
      fetchAllPlans(ctx.store),
      fetchGeneralSettingsDetailed(ctx.store),
      fetchUsersBundle(ctx.store).catch((err) => {
        if (isFirestorePermissionError(err)) permissionDenied = true;
        warnings.push(formatFirestoreErrorMessage(err, 'users'));
        return null;
      }),
    ]);
    const general = generalRes.general;
    if (plansBundle.error) {
      if (plansBundle.permissionDenied) permissionDenied = true;
      warnings.push(plansBundle.error);
    }
    if (generalRes.error) {
      if (generalRes.permissionDenied) permissionDenied = true;
      warnings.push(generalRes.error);
    }
    if (bundle) {
      if (bundle.permissionDenied) permissionDenied = true;
      warnings.push(...bundle.warnings);
    }

    const counts = new Map<string, number>();
    let trialAccessCount = 0;
    if (bundle) {
      for (const u of bundle.users) {
        if (u.isTrialAccess || u.plan === 'trial') {
          trialAccessCount += 1;
        } else if ((u.planStatus === 'active' || u.planStatus === 'trialing') && !u.suspended) {
          counts.set(u.plan, (counts.get(u.plan) || 0) + 1);
        }
      }
    }

    const enrichedPlans = plansBundle.plans.map((p) => ({
      ...p,
      subscriberCount: counts.get(p.id) || 0,
    }));

    return res.json({
      plans: enrichedPlans,
      storedCount: plansBundle.storedCount,
      subscriptionsEnabled: general.subscriptionsEnabled,
      trialAccessCount,
      warnings: Array.from(new Set(warnings)),
      permissionDenied,
    });
  });

  app.post('/api/admin/plans', requireAdmin, async (req, res) => {
    const ctx = getCtx(req);
    const body = (req.body || {}) as Record<string, unknown>;
    const rawSlug = String(body.id || body.name || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48);
    const id = safeId(rawSlug);
    if (!id || id === 'trial') {
      return res.status(400).json({ error: 'Informe um nome ou identificador válido para o plano.' });
    }
    const now = new Date().toISOString();
    const record = buildPlanRecord(id, body, now);

    try {
      await ctx.store.setDoc(`plans/${id}`, record as unknown as Record<string, unknown>, {
        timestampFields: ['updatedAt'],
      });
      await recordAuditLog(
        ctx,
        'plan.save',
        'plan',
        id,
        `${record.name} — ${record.contactOnly ? 'Sob consulta' : `R$ ${record.priceMonthlyBRL}/mês`}`,
      );
      return res.status(201).json({ plan: record });
    } catch (err) {
      return sendAdminError(res, err, 'plans');
    }
  });

  app.patch('/api/admin/plans/:id', requireAdmin, async (req, res) => {
    const ctx = getCtx(req);
    const id = safeId(req.params.id);
    if (!id) return res.status(400).json({ error: 'ID de plano inválido.' });
    const body = (req.body || {}) as Record<string, unknown>;
    const now = new Date().toISOString();
    const record = buildPlanRecord(id, body, now);

    try {
      await ctx.store.setDoc(`plans/${id}`, record as unknown as Record<string, unknown>, {
        merge: true,
        timestampFields: ['updatedAt'],
      });
      await recordAuditLog(
        ctx,
        'plan.update',
        'plan',
        id,
        `${record.name} — ativo=${record.active}, ${record.contactOnly ? 'Sob consulta' : `R$ ${record.priceMonthlyBRL}`}`,
      );
      return res.json({ plan: record });
    } catch (err) {
      return sendAdminError(res, err, 'plans');
    }
  });

  app.delete('/api/admin/plans/:id', requireAdmin, async (req, res) => {
    const ctx = getCtx(req);
    const id = safeId(req.params.id);
    if (!id) return res.status(400).json({ error: 'ID de plano inválido.' });
    try {
      await ctx.store.deleteDoc(`plans/${id}`);
      await recordAuditLog(ctx, 'plan.delete', 'plan', id, `Plano ${id} removido`);
      return res.json({ ok: true });
    } catch (err) {
      return sendAdminError(res, err, 'plans');
    }
  });

  // -------------------------------------------------------------------------
  // Projects Management
  // -------------------------------------------------------------------------
  app.get('/api/admin/projects', requireAdmin, async (req, res) => {
    const ctx = getCtx(req);
    try {
      const warnings: string[] = [];
      let permissionDenied = false;
      let userDocs: Array<Record<string, unknown> & { __id: string; __path: string }> = [];
      try {
        userDocs = await ctx.store.listCollection('users', 500);
      } catch (err) {
        if (isFirestorePermissionError(err)) permissionDenied = true;
        warnings.push(formatFirestoreErrorMessage(err, 'users'));
      }
      const usersMap = new Map(
        userDocs.map((u) => [
          typeof u.uid === 'string' && u.uid ? u.uid : u.__id,
          { email: typeof u.email === 'string' ? u.email : '', displayName: typeof u.displayName === 'string' ? u.displayName : '' },
        ]),
      );
      const projBundle = await fetchAllProjectsAcrossPlatform(ctx.store, usersMap);
      if (projBundle.permissionDenied) permissionDenied = true;
      warnings.push(...projBundle.warnings);
      projBundle.projects.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
      return res.json({
        projects: projBundle.projects,
        warnings: Array.from(new Set(warnings)),
        permissionDenied,
      });
    } catch (err) {
      return sendAdminError(res, err, 'projects');
    }
  });

  app.patch('/api/admin/projects/:ownerId/:projectId', requireAdmin, async (req, res) => {
    const ctx = getCtx(req);
    const ownerId = safeId(req.params.ownerId);
    const projectId = safeId(req.params.projectId);
    if (!ownerId || !projectId) return res.status(400).json({ error: 'Identificadores inválidos.' });

    const statusRaw = req.body?.status;
    const updates: Record<string, unknown> = {};
    if (statusRaw === 'active' || statusRaw === 'published' || statusRaw === 'suspended' || statusRaw === 'unpublished') {
      updates.status = statusRaw;
    }
    if (req.body?.publishedUrl !== undefined) {
      updates.publishedUrl = safeHttpUrl(req.body.publishedUrl);
    }
    if (req.body?.subdomain !== undefined) {
      updates.subdomain = clampText(req.body.subdomain, 80).toLowerCase().replace(/[^a-z0-9-]/g, '');
    }
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: 'Nenhuma alteração válida enviada.' });
    }

    try {
      await ctx.store.setDoc(`users/${ownerId}/projects/${projectId}`, updates, { merge: true });
      await recordAuditLog(ctx, 'project.update', 'project', `${ownerId}/${projectId}`, JSON.stringify(updates));
      return res.json({ ok: true });
    } catch (err) {
      return sendAdminError(res, err, 'projects');
    }
  });

  app.delete('/api/admin/projects/:ownerId/:projectId', requireAdmin, async (req, res) => {
    const ctx = getCtx(req);
    const ownerId = safeId(req.params.ownerId);
    const projectId = safeId(req.params.projectId);
    if (!ownerId || !projectId) return res.status(400).json({ error: 'Identificadores inválidos.' });

    try {
      const chunks = await ctx.store.listCollection(`users/${ownerId}/projects/${projectId}/content`, 30).catch(() => []);
      for (const c of chunks) {
        await ctx.store.deleteDoc(`users/${ownerId}/projects/${projectId}/content/${c.__id}`).catch(() => {});
      }
      await ctx.store.deleteDoc(`users/${ownerId}/projects/${projectId}`);
      await recordAuditLog(ctx, 'project.delete', 'project', `${ownerId}/${projectId}`, 'Projeto e chunks removidos');
      return res.json({ ok: true });
    } catch (err) {
      return sendAdminError(res, err, 'projects');
    }
  });

  // -------------------------------------------------------------------------
  // AI Costs Monitoring & Limits
  // -------------------------------------------------------------------------
  app.get('/api/admin/ai', requireAdmin, async (req, res) => {
    const ctx = getCtx(req);
    try {
      const warnings: string[] = [];
      let permissionDenied = false;
      const [aiDocs, limitsDoc, plansBundle] = await Promise.all([
        ctx.store.listCollection('ai_usage', 500).catch((err) => {
          if (isFirestorePermissionError(err)) permissionDenied = true;
          warnings.push(formatFirestoreErrorMessage(err, 'ai_usage'));
          return [];
        }),
        ctx.store.getDoc('platform_settings/ai_limits').catch((err) => {
          if (isFirestorePermissionError(err)) permissionDenied = true;
          warnings.push(formatFirestoreErrorMessage(err, 'platform_settings/ai_limits'));
          return null;
        }),
        fetchAllPlans(ctx.store),
      ]);
      if (plansBundle.error) {
        if (plansBundle.permissionDenied) permissionDenied = true;
        warnings.push(plansBundle.error);
      }

      const logs = aiDocs
        .map((d) => ({
          id: typeof d.id === 'string' && d.id ? d.id : d.__id,
          userId: typeof d.userId === 'string' ? d.userId : '',
          userEmail: typeof d.userEmail === 'string' ? d.userEmail : '',
          projectId: typeof d.projectId === 'string' ? d.projectId : '',
          projectTitle: typeof d.projectTitle === 'string' ? d.projectTitle : '',
          model: typeof d.model === 'string' ? d.model : 'desconhecido',
          promptTokens: safeFiniteNumber(d.promptTokens, 0, 0, 1_000_000_000),
          completionTokens: safeFiniteNumber(d.completionTokens, 0, 0, 1_000_000_000),
          totalTokens: safeFiniteNumber(d.totalTokens, 0, 0, 1_000_000_000),
          estimatedCostBRL: safeFiniteNumber(d.estimatedCostBRL, 0, 0, 1_000_000),
          status: (d.status === 'error' ? 'error' : 'ok') as 'ok' | 'error',
          errorMessage: typeof d.errorMessage === 'string' ? d.errorMessage : '',
          createdAt: toIsoString(d.createdAt) || new Date().toISOString(),
        }))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

      const todayStr = new Date().toISOString().slice(0, 10);
      const monthStr = todayStr.slice(0, 7);

      let totalTokens = 0;
      let totalCostBRL = 0;
      let dailyCostBRL = 0;
      let monthlyCostBRL = 0;
      let errorCount = 0;

      const byUser = new Map<string, { userId: string; userEmail: string; requests: number; tokens: number; costBRL: number }>();
      const byProject = new Map<string, { projectId: string; projectTitle: string; requests: number; tokens: number; costBRL: number }>();
      const byModel = new Map<string, { model: string; requests: number; tokens: number; costBRL: number; errors: number }>();
      const dailySeriesMap = new Map<string, { date: string; tokens: number; costBRL: number; requests: number }>();

      for (const l of logs) {
        totalTokens += l.totalTokens;
        totalCostBRL += l.estimatedCostBRL;
        if (l.createdAt.slice(0, 10) === todayStr) dailyCostBRL += l.estimatedCostBRL;
        if (l.createdAt.slice(0, 7) === monthStr) monthlyCostBRL += l.estimatedCostBRL;
        if (l.status === 'error') errorCount += 1;

        const uk = l.userId || 'desconhecido';
        const uv = byUser.get(uk) || { userId: uk, userEmail: l.userEmail || uk, requests: 0, tokens: 0, costBRL: 0 };
        uv.requests += 1;
        uv.tokens += l.totalTokens;
        uv.costBRL += l.estimatedCostBRL;
        byUser.set(uk, uv);

        if (l.projectId) {
          const pv = byProject.get(l.projectId) || {
            projectId: l.projectId,
            projectTitle: l.projectTitle || l.projectId,
            requests: 0,
            tokens: 0,
            costBRL: 0,
          };
          pv.requests += 1;
          pv.tokens += l.totalTokens;
          pv.costBRL += l.estimatedCostBRL;
          byProject.set(l.projectId, pv);
        }

        const mv = byModel.get(l.model) || { model: l.model, requests: 0, tokens: 0, costBRL: 0, errors: 0 };
        mv.requests += 1;
        mv.tokens += l.totalTokens;
        mv.costBRL += l.estimatedCostBRL;
        if (l.status === 'error') mv.errors += 1;
        byModel.set(l.model, mv);

        const dayKey = l.createdAt.slice(0, 10);
        const dv = dailySeriesMap.get(dayKey) || { date: dayKey, tokens: 0, costBRL: 0, requests: 0 };
        dv.tokens += l.totalTokens;
        dv.costBRL += l.estimatedCostBRL;
        dv.requests += 1;
        dailySeriesMap.set(dayKey, dv);
      }

      const limits: AdminAiLimits = {
        planLimits: {
          ...DEFAULT_AI_LIMITS.planLimits,
          ...(typeof limitsDoc?.planLimits === 'object' && limitsDoc.planLimits !== null
            ? (limitsDoc.planLimits as AdminAiLimits['planLimits'])
            : {}),
        },
        globalMonthlyAlertBRL: safeFiniteNumber(limitsDoc?.globalMonthlyAlertBRL, DEFAULT_AI_LIMITS.globalMonthlyAlertBRL, 0, 1_000_000),
        autoBlockOnLimit: Boolean(limitsDoc?.autoBlockOnLimit),
        updatedAt: toIsoString(limitsDoc?.updatedAt) || undefined,
      };

      return res.json({
        summary: {
          requests: logs.length,
          totalTokens,
          totalCostBRL,
          dailyCostBRL,
          monthlyCostBRL,
          errorCount,
          alertExceeded: limits.globalMonthlyAlertBRL > 0 && monthlyCostBRL >= limits.globalMonthlyAlertBRL,
        },
        byUser: Array.from(byUser.values()).sort((a, b) => b.costBRL - a.costBRL).slice(0, 50),
        byProject: Array.from(byProject.values()).sort((a, b) => b.costBRL - a.costBRL).slice(0, 50),
        byModel: Array.from(byModel.values()).sort((a, b) => b.requests - a.requests),
        dailySeries: Array.from(dailySeriesMap.values()).sort((a, b) => a.date.localeCompare(b.date)).slice(-30),
        recentLogs: logs.slice(0, 100),
        limits,
        plans: plansBundle.plans,
        warnings: Array.from(new Set(warnings)),
        permissionDenied,
      });
    } catch (err) {
      return sendAdminError(res, err, 'ai_usage');
    }
  });

  app.post('/api/admin/ai/limits', requireAdmin, async (req, res) => {
    const ctx = getCtx(req);
    const body = req.body || {};
    const now = new Date().toISOString();
    const cleanedLimits: AdminAiLimits['planLimits'] = {};
    if (body.planLimits && typeof body.planLimits === 'object') {
      for (const [k, v] of Object.entries(body.planLimits as Record<string, Record<string, unknown>>)) {
        const pid = safeId(k);
        if (!pid || !v) continue;
        cleanedLimits[pid] = {
          monthlyTokens: safeFiniteNumber(v.monthlyTokens, 0, -1, 1_000_000_000),
          monthlyCostAlertBRL: safeFiniteNumber(v.monthlyCostAlertBRL, 0, 0, 1_000_000),
        };
      }
    }
    const payload: AdminAiLimits = {
      planLimits: cleanedLimits,
      globalMonthlyAlertBRL: safeFiniteNumber(body.globalMonthlyAlertBRL, 500, 0, 1_000_000),
      autoBlockOnLimit: Boolean(body.autoBlockOnLimit),
      updatedAt: now,
    };

    try {
      await ctx.store.setDoc('platform_settings/ai_limits', payload as unknown as Record<string, unknown>, {
        timestampFields: ['updatedAt'],
      });
      await recordAuditLog(ctx, 'ai.limits.update', 'settings', 'ai_limits', `Alerta global R$ ${payload.globalMonthlyAlertBRL}`);
      return res.json({ limits: payload });
    } catch (err) {
      return sendAdminError(res, err, 'platform_settings/ai_limits');
    }
  });

  // -------------------------------------------------------------------------
  // Coupons
  // -------------------------------------------------------------------------
  app.get('/api/admin/coupons', requireAdmin, async (req, res) => {
    const ctx = getCtx(req);
    try {
      const warnings: string[] = [];
      let permissionDenied = false;
      const [docs, plansBundle] = await Promise.all([
        ctx.store.listCollection('coupons', 200).catch((err) => {
          if (isFirestorePermissionError(err)) permissionDenied = true;
          warnings.push(formatFirestoreErrorMessage(err, 'coupons'));
          return [];
        }),
        fetchAllPlans(ctx.store),
      ]);
      if (plansBundle.error) {
        if (plansBundle.permissionDenied) permissionDenied = true;
        warnings.push(plansBundle.error);
      }
      const coupons: AdminCoupon[] = docs
        .map((d) => ({
          id: typeof d.id === 'string' && d.id ? d.id : d.__id,
          code: typeof d.code === 'string' ? d.code : d.__id,
          discountType: (d.discountType === 'fixed' ? 'fixed' : 'percent') as 'percent' | 'fixed',
          discountValue: safeFiniteNumber(d.discountValue, 0, 0, 100_000),
          expiresAt: toIsoString(d.expiresAt),
          maxUses: safeFiniteNumber(d.maxUses, -1, -1, 10_000_000),
          usedCount: safeFiniteNumber(d.usedCount, 0, 0, 10_000_000),
          eligiblePlans: Array.isArray(d.eligiblePlans) ? (d.eligiblePlans as string[]) : [],
          active: d.active !== false,
          createdAt: toIsoString(d.createdAt) || new Date().toISOString(),
        }))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return res.json({ coupons, plans: plansBundle.plans, warnings: Array.from(new Set(warnings)), permissionDenied });
    } catch (err) {
      return sendAdminError(res, err, 'coupons');
    }
  });

  app.post('/api/admin/coupons', requireAdmin, async (req, res) => {
    const ctx = getCtx(req);
    const body = req.body || {};
    const code = clampText(String(body.code || '').toUpperCase().replace(/[^A-Z0-9_-]/g, ''), 40);
    if (code.length < 2) return res.status(400).json({ error: 'Código de cupom inválido.' });
    const id = code;
    const discountType = body.discountType === 'fixed' ? 'fixed' : 'percent';
    const maxVal = discountType === 'percent' ? 100 : 100_000;
    const discountValue = safeFiniteNumber(body.discountValue, 0, 0.01, maxVal);
    const now = new Date().toISOString();
    const coupon: AdminCoupon = {
      id,
      code,
      discountType,
      discountValue,
      expiresAt: typeof body.expiresAt === 'string' && body.expiresAt ? new Date(body.expiresAt).toISOString() : null,
      maxUses: safeFiniteNumber(body.maxUses, -1, -1, 10_000_000),
      usedCount: 0,
      eligiblePlans: Array.isArray(body.eligiblePlans)
        ? body.eligiblePlans.map((x: unknown) => safeId(x)).filter((x: string | null): x is string => Boolean(x))
        : [],
      active: body.active !== false,
      createdAt: now,
    };

    try {
      await ctx.store.setDoc(`coupons/${id}`, coupon as unknown as Record<string, unknown>, {
        timestampFields: ['createdAt', 'expiresAt'],
      });
      await recordAuditLog(ctx, 'coupon.create', 'coupon', id, `${code} (${discountType === 'percent' ? `${discountValue}%` : `R$ ${discountValue}`})`);
      return res.status(201).json({ coupon });
    } catch (err) {
      return sendAdminError(res, err, 'coupons');
    }
  });

  app.patch('/api/admin/coupons/:id', requireAdmin, async (req, res) => {
    const ctx = getCtx(req);
    const id = safeId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Cupom inválido.' });
    const updates: Record<string, unknown> = {};
    if (typeof req.body?.active === 'boolean') updates.active = req.body.active;
    if (typeof req.body?.maxUses === 'number') updates.maxUses = safeFiniteNumber(req.body.maxUses, -1, -1, 10_000_000);
    if (req.body?.expiresAt !== undefined) {
      updates.expiresAt = req.body.expiresAt ? new Date(req.body.expiresAt).toISOString() : null;
    }
    try {
      await ctx.store.setDoc(`coupons/${id}`, updates, { merge: true, timestampFields: ['expiresAt'] });
      await recordAuditLog(ctx, 'coupon.update', 'coupon', id, JSON.stringify(updates));
      return res.json({ ok: true });
    } catch (err) {
      return sendAdminError(res, err, 'coupons');
    }
  });

  app.delete('/api/admin/coupons/:id', requireAdmin, async (req, res) => {
    const ctx = getCtx(req);
    const id = safeId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Cupom inválido.' });
    try {
      await ctx.store.deleteDoc(`coupons/${id}`);
      await recordAuditLog(ctx, 'coupon.delete', 'coupon', id, `Cupom ${id} excluído`);
      return res.json({ ok: true });
    } catch (err) {
      return sendAdminError(res, err, 'coupons');
    }
  });

  // -------------------------------------------------------------------------
  // Announcements & Support Tickets
  // -------------------------------------------------------------------------
  app.get('/api/admin/announcements', requireAdmin, async (req, res) => {
    const ctx = getCtx(req);
    try {
      const warnings: string[] = [];
      let permissionDenied = false;
      const [docs, plansBundle] = await Promise.all([
        ctx.store.listCollection('announcements', 200).catch((err) => {
          if (isFirestorePermissionError(err)) permissionDenied = true;
          warnings.push(formatFirestoreErrorMessage(err, 'announcements'));
          return [];
        }),
        fetchAllPlans(ctx.store),
      ]);
      if (plansBundle.error) {
        if (plansBundle.permissionDenied) permissionDenied = true;
        warnings.push(plansBundle.error);
      }
      const announcements: AdminAnnouncement[] = docs
        .map((d) => ({
          id: typeof d.id === 'string' && d.id ? d.id : d.__id,
          title: typeof d.title === 'string' ? d.title : '',
          message: typeof d.message === 'string' ? d.message : '',
          severity: (d.severity === 'warning' || d.severity === 'success' ? d.severity : 'info') as AdminAnnouncement['severity'],
          targetPlans: Array.isArray(d.targetPlans) ? (d.targetPlans as string[]) : [],
          active: d.active !== false,
          createdAt: toIsoString(d.createdAt) || new Date().toISOString(),
          createdBy: typeof d.createdBy === 'string' ? d.createdBy : '',
        }))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return res.json({ announcements, plans: plansBundle.plans, warnings: Array.from(new Set(warnings)), permissionDenied });
    } catch (err) {
      return sendAdminError(res, err, 'announcements');
    }
  });

  app.post('/api/admin/announcements', requireAdmin, async (req, res) => {
    const ctx = getCtx(req);
    const body = req.body || {};
    const title = clampText(body.title, 160);
    const message = clampText(body.message, 1500);
    if (!title || !message) return res.status(400).json({ error: 'Informe título e mensagem.' });
    const id = makeId('ann');
    const now = new Date().toISOString();
    const record: AdminAnnouncement = {
      id,
      title,
      message,
      severity: body.severity === 'warning' || body.severity === 'success' ? body.severity : 'info',
      targetPlans: Array.isArray(body.targetPlans)
        ? body.targetPlans.map((x: unknown) => safeId(x)).filter((x: string | null): x is string => Boolean(x))
        : [],
      active: true,
      createdAt: now,
      createdBy: ctx.decoded.email || ctx.decoded.uid,
    };
    try {
      await ctx.store.setDoc(`announcements/${id}`, record as unknown as Record<string, unknown>, {
        timestampFields: ['createdAt'],
      });
      await recordAuditLog(ctx, 'announcement.create', 'announcement', id, `Aviso enviado: ${title}`);
      return res.status(201).json({ announcement: record });
    } catch (err) {
      return sendAdminError(res, err, 'announcements');
    }
  });

  app.delete('/api/admin/announcements/:id', requireAdmin, async (req, res) => {
    const ctx = getCtx(req);
    const id = safeId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Aviso inválido.' });
    try {
      await ctx.store.deleteDoc(`announcements/${id}`);
      await recordAuditLog(ctx, 'announcement.delete', 'announcement', id, `Aviso ${id} removido`);
      return res.json({ ok: true });
    } catch (err) {
      return sendAdminError(res, err, 'announcements');
    }
  });

  app.get('/api/admin/tickets', requireAdmin, async (req, res) => {
    const ctx = getCtx(req);
    try {
      const warnings: string[] = [];
      let permissionDenied = false;
      const docs = await ctx.store.listCollection('support_tickets', 300).catch((err) => {
        if (isFirestorePermissionError(err)) permissionDenied = true;
        warnings.push(formatFirestoreErrorMessage(err, 'support_tickets'));
        return [];
      });
      const tickets: AdminSupportTicket[] = docs
        .map((d) => {
          const s = String(d.status || 'open');
          const status: AdminSupportTicket['status'] =
            s === 'in_progress' || s === 'resolved' || s === 'closed' ? s : 'open';
          const pr = String(d.priority || 'normal');
          const priority: AdminSupportTicket['priority'] = pr === 'high' || pr === 'low' ? pr : 'normal';
          return {
            id: typeof d.id === 'string' && d.id ? d.id : d.__id,
            userId: typeof d.userId === 'string' ? d.userId : '',
            userEmail: typeof d.userEmail === 'string' ? d.userEmail : '',
            userName: typeof d.userName === 'string' ? d.userName : '',
            subject: typeof d.subject === 'string' ? d.subject : '',
            message: typeof d.message === 'string' ? d.message : '',
            status,
            priority,
            messages: Array.isArray(d.messages) ? (d.messages as SupportTicketMessage[]) : [],
            createdAt: toIsoString(d.createdAt) || new Date().toISOString(),
            updatedAt: toIsoString(d.updatedAt) || new Date().toISOString(),
          };
        })
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      return res.json({ tickets, warnings, permissionDenied });
    } catch (err) {
      return sendAdminError(res, err, 'support_tickets');
    }
  });

  app.patch('/api/admin/tickets/:id', requireAdmin, async (req, res) => {
    const ctx = getCtx(req);
    const id = safeId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Chamado inválido.' });
    const now = new Date().toISOString();
    try {
      const existing = await ctx.store.getDoc(`support_tickets/${id}`);
      if (!existing) return res.status(404).json({ error: 'Chamado não encontrado.' });

      const updates: Record<string, unknown> = { updatedAt: now };
      const statusRaw = req.body?.status;
      if (statusRaw === 'open' || statusRaw === 'in_progress' || statusRaw === 'resolved' || statusRaw === 'closed') {
        updates.status = statusRaw;
      }
      const replyText = clampText(req.body?.reply, 4000);
      if (replyText) {
        const prevMsgs = Array.isArray(existing.messages) ? (existing.messages as SupportTicketMessage[]) : [];
        const newMsg: SupportTicketMessage = {
          id: makeId('msg'),
          senderRole: 'admin',
          senderEmail: ctx.decoded.email || 'admin',
          text: replyText,
          createdAt: now,
        };
        updates.messages = [...prevMsgs, newMsg];
        if (!updates.status && existing.status === 'open') {
          updates.status = 'in_progress';
        }
      }

      await ctx.store.setDoc(`support_tickets/${id}`, updates, { merge: true, timestampFields: ['updatedAt'] });
      await recordAuditLog(ctx, 'ticket.update', 'ticket', id, replyText ? 'Resposta enviada ao chamado' : `Status=${updates.status}`);
      return res.json({ ok: true });
    } catch (err) {
      return sendAdminError(res, err, 'support_tickets');
    }
  });

  // -------------------------------------------------------------------------
  // Settings, Authorized Admins & Logs
  // -------------------------------------------------------------------------
  app.get('/api/admin/settings', requireAdmin, async (req, res) => {
    const ctx = getCtx(req);
    try {
      const warnings: string[] = [];
      let permissionDenied = false;
      const [generalRes, intDoc, adminDocs] = await Promise.all([
        fetchGeneralSettingsDetailed(ctx.store),
        ctx.store.getDoc('platform_settings/integrations').catch((err) => {
          if (isFirestorePermissionError(err)) permissionDenied = true;
          warnings.push(formatFirestoreErrorMessage(err, 'platform_settings/integrations'));
          return null;
        }),
        ctx.store.listCollection('admins', 100).catch((err) => {
          if (isFirestorePermissionError(err)) permissionDenied = true;
          warnings.push(formatFirestoreErrorMessage(err, 'admins'));
          return [];
        }),
      ]);
      const general = generalRes.general;
      if (generalRes.error) {
        if (generalRes.permissionDenied) permissionDenied = true;
        warnings.push(generalRes.error);
      }

      const baseInt = defaultIntegrations();
      const integrations: AdminIntegrationsSettings = {
        paymentGatewayName:
          typeof intDoc?.paymentGatewayName === 'string' ? intDoc.paymentGatewayName : baseInt.paymentGatewayName,
        webhookEndpointUrl: baseInt.webhookEndpointUrl,
        webhookEnabled: Boolean(intDoc?.webhookEnabled),
        webhookConfigured: Boolean(process.env.PAYMENT_WEBHOOK_SECRET?.trim()),
        gatewayFeePercent: safeFiniteNumber(intDoc?.gatewayFeePercent, baseInt.gatewayFeePercent, 0, 50),
        gatewayFixedFeeBRL: safeFiniteNumber(intDoc?.gatewayFixedFeeBRL, baseInt.gatewayFixedFeeBRL, 0, 100),
        supportEmail: typeof intDoc?.supportEmail === 'string' ? intDoc.supportEmail : baseInt.supportEmail,
        aiDefaultModel: typeof intDoc?.aiDefaultModel === 'string' ? intDoc.aiDefaultModel : baseInt.aiDefaultModel,
        updatedAt: toIsoString(intDoc?.updatedAt) || undefined,
      };

      const admins: AdminAuthorizedRecord[] = [
        {
          uid: PRIMARY_ADMIN_UID,
          email: PRIMARY_ADMIN_EMAIL,
          displayName: 'Administrador Principal',
          addedBy: 'sistema',
          createdAt: null,
          isPrimary: true,
        },
      ];
      for (const a of adminDocs) {
        const uid = typeof a.uid === 'string' && a.uid ? a.uid : a.__id;
        if (uid === PRIMARY_ADMIN_UID) continue;
        admins.push({
          uid,
          email: typeof a.email === 'string' ? a.email : '',
          displayName: typeof a.displayName === 'string' ? a.displayName : 'Administrador',
          addedBy: typeof a.addedBy === 'string' ? a.addedBy : '',
          createdAt: toIsoString(a.createdAt),
          isPrimary: false,
        });
      }

      return res.json({
        general,
        integrations,
        admins,
        warnings: Array.from(new Set(warnings)),
        permissionDenied,
      });
    } catch (err) {
      return sendAdminError(res, err, 'platform_settings');
    }
  });

  app.patch('/api/admin/settings/:docId', requireAdmin, async (req, res) => {
    const ctx = getCtx(req);
    const docId = req.params.docId;
    if (docId !== 'general' && docId !== 'integrations') {
      return res.status(400).json({ error: 'Grupo de configuração inválido.' });
    }
    const now = new Date().toISOString();
    const body = req.body || {};

    try {
      if (docId === 'general') {
        const existing = await fetchGeneralSettings(ctx.store);
        const payload: AdminGeneralSettings = {
          subscriptionsEnabled:
            body.subscriptionsEnabled !== undefined
              ? Boolean(body.subscriptionsEnabled)
              : existing.subscriptionsEnabled,
          maintenanceMode:
            body.maintenanceMode !== undefined ? Boolean(body.maintenanceMode) : existing.maintenanceMode,
          maintenanceMessage:
            body.maintenanceMessage !== undefined
              ? clampText(body.maintenanceMessage || DEFAULT_GENERAL_SETTINGS.maintenanceMessage, 500)
              : existing.maintenanceMessage,
          signupsDisabled:
            body.signupsDisabled !== undefined ? Boolean(body.signupsDisabled) : existing.signupsDisabled,
          features: {
            allowCloning:
              body.features?.allowCloning !== undefined
                ? Boolean(body.features.allowCloning)
                : existing.features.allowCloning,
            allowExports:
              body.features?.allowExports !== undefined
                ? Boolean(body.features.allowExports)
                : existing.features.allowExports,
            allowAiTools:
              body.features?.allowAiTools !== undefined
                ? Boolean(body.features.allowAiTools)
                : existing.features.allowAiTools,
            allowSupportTickets:
              body.features?.allowSupportTickets !== undefined
                ? Boolean(body.features.allowSupportTickets)
                : existing.features.allowSupportTickets,
            allowSubdomains:
              body.features?.allowSubdomains !== undefined
                ? Boolean(body.features.allowSubdomains)
                : existing.features.allowSubdomains,
          },
          updatedAt: now,
        };
        await ctx.store.setDoc('platform_settings/general', payload as unknown as Record<string, unknown>, {
          timestampFields: ['updatedAt'],
        });
        await recordAuditLog(
          ctx,
          'settings.general.update',
          'settings',
          'general',
          `assinaturasAtivas=${payload.subscriptionsEnabled}, manutenção=${payload.maintenanceMode}, cadastrosBloqueados=${payload.signupsDisabled}`,
        );
        return res.json({ general: payload });
      }

      const payload = {
        paymentGatewayName: clampText(body.paymentGatewayName || 'Webhook genérico', 120),
        webhookEnabled: Boolean(body.webhookEnabled),
        gatewayFeePercent: safeFiniteNumber(body.gatewayFeePercent, 3.99, 0, 50),
        gatewayFixedFeeBRL: safeFiniteNumber(body.gatewayFixedFeeBRL, 0.99, 0, 100),
        supportEmail: clampText(body.supportEmail || PRIMARY_ADMIN_EMAIL, 254),
        aiDefaultModel: clampText(body.aiDefaultModel || 'gemini-2.5-flash', 80),
        updatedAt: now,
      };
      await ctx.store.setDoc('platform_settings/integrations', payload, {
        merge: true,
        timestampFields: ['updatedAt'],
      });
      await recordAuditLog(ctx, 'settings.integrations.update', 'settings', 'integrations', `gateway=${payload.paymentGatewayName}`);
      return res.json({
        integrations: {
          ...payload,
          webhookEndpointUrl: `${process.env.APP_URL || ''}/api/webhooks/payments`,
          webhookConfigured: Boolean(process.env.PAYMENT_WEBHOOK_SECRET?.trim()),
        },
      });
    } catch (err) {
      return sendAdminError(res, err, 'platform_settings');
    }
  });

  app.post('/api/admin/admins', requireAdmin, async (req, res) => {
    const ctx = getCtx(req);
    const uid = safeId(req.body?.uid);
    const email = clampText(req.body?.email || '', 254);
    const displayName = clampText(req.body?.displayName || 'Administrador', 120);
    if (!uid) return res.status(400).json({ error: 'Informe um Firebase UID válido.' });

    const now = new Date().toISOString();
    try {
      await ctx.store.setDoc(
        `admins/${uid}`,
        {
          uid,
          email,
          displayName,
          addedBy: ctx.decoded.email || ctx.decoded.uid,
          createdAt: now,
        },
        { timestampFields: ['createdAt'] },
      );
      await ctx.store.setDoc(`users/${uid}`, { role: 'admin', updatedAt: now }, { merge: true, timestampFields: ['updatedAt'] }).catch(() => {});

      let customClaimSynced = false;
      const { auth, hasServiceAccount } = getAdminFirebase();
      if (hasServiceAccount) {
        await auth.setCustomUserClaims(uid, { admin: true });
        customClaimSynced = true;
      }

      await recordAuditLog(
        ctx,
        'admin.grant',
        'admin',
        uid,
        `Admin autorizado (${email || uid}, customClaim=${customClaimSynced ? 'sim' : 'pendente'})`,
      );
      return res.status(201).json({
        ok: true,
        customClaimSynced,
        notice: customClaimSynced
          ? 'Administrador adicionado e Custom Claim { admin: true } aplicada.'
          : 'Administrador adicionado em /admins. Configure FIREBASE_SERVICE_ACCOUNT_JSON para aplicar Custom Claims automaticamente.',
      });
    } catch (err) {
      return sendAdminError(res, err, 'admins');
    }
  });

  app.delete('/api/admin/admins/:uid', requireAdmin, async (req, res) => {
    const ctx = getCtx(req);
    const uid = safeId(req.params.uid);
    if (!uid) return res.status(400).json({ error: 'UID inválido.' });
    if (uid === PRIMARY_ADMIN_UID) {
      return res.status(400).json({ error: 'O administrador principal não pode ser removido.' });
    }
    try {
      await ctx.store.deleteDoc(`admins/${uid}`);
      await ctx.store.setDoc(`users/${uid}`, { role: 'user', updatedAt: new Date().toISOString() }, { merge: true, timestampFields: ['updatedAt'] }).catch(() => {});

      let customClaimCleared = false;
      const { auth, hasServiceAccount } = getAdminFirebase();
      if (hasServiceAccount) {
        await auth.setCustomUserClaims(uid, { admin: false });
        customClaimCleared = true;
      }

      await recordAuditLog(ctx, 'admin.revoke', 'admin', uid, `Permissão de admin removida (claim limpa=${customClaimCleared ? 'sim' : 'não'})`);
      return res.json({ ok: true, customClaimCleared });
    } catch (err) {
      return sendAdminError(res, err, 'admins');
    }
  });

  app.get('/api/admin/logs', requireAdmin, async (req, res) => {
    const ctx = getCtx(req);
    try {
      const warnings: string[] = [];
      let permissionDenied = false;
      const [errDocs, auditDocs] = await Promise.all([
        ctx.store.listCollection('error_logs', 200).catch((err) => {
          if (isFirestorePermissionError(err)) permissionDenied = true;
          warnings.push(formatFirestoreErrorMessage(err, 'error_logs'));
          return [];
        }),
        ctx.store.listCollection('admin_audit_logs', 300).catch((err) => {
          if (isFirestorePermissionError(err)) permissionDenied = true;
          warnings.push(formatFirestoreErrorMessage(err, 'admin_audit_logs'));
          return [];
        }),
      ]);
      const errorLogs: AdminErrorLog[] = errDocs
        .map((d) => ({
          id: typeof d.id === 'string' && d.id ? d.id : d.__id,
          source: typeof d.source === 'string' ? d.source : 'server',
          level: (d.level === 'warn' ? 'warn' : 'error') as 'error' | 'warn',
          message: typeof d.message === 'string' ? d.message : '',
          context: typeof d.context === 'string' ? d.context : '',
          createdAt: toIsoString(d.createdAt) || new Date().toISOString(),
        }))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

      const auditLogs: AdminAuditLog[] = auditDocs
        .map((d) => ({
          id: typeof d.id === 'string' && d.id ? d.id : d.__id,
          actorUid: typeof d.actorUid === 'string' ? d.actorUid : '',
          actorEmail: typeof d.actorEmail === 'string' ? d.actorEmail : '',
          action: typeof d.action === 'string' ? d.action : '',
          targetType: typeof d.targetType === 'string' ? d.targetType : '',
          targetId: typeof d.targetId === 'string' ? d.targetId : '',
          summary: typeof d.summary === 'string' ? d.summary : '',
          createdAt: toIsoString(d.createdAt) || new Date().toISOString(),
        }))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

      return res.json({ errorLogs, auditLogs, warnings: Array.from(new Set(warnings)), permissionDenied });
    } catch (err) {
      return sendAdminError(res, err, 'logs');
    }
  });

  // Non-blocking startup sync: imports any Firebase Auth users missing in /users without overwriting existing docs
  const adminInit = getAdminFirebase();
  if (adminInit.hasServiceAccount) {
    setImmediate(() => {
      void (async () => {
        try {
          const store = new AdminFirestoreClient(null);
          const result = await syncAuthUsersToFirestore(store);
          if (result.available && result.created > 0) {
            console.info(
              `[Firebase Admin] Startup sync: ${result.created} novo(s) usuário(s) criado(s) em /users (${result.alreadySynced} já sincronizado(s)).`,
            );
          }
        } catch {
          console.warn('[Firebase Admin] Startup Auth→Firestore sync skipped due to error.');
        }
      })();
    });
  }
}
