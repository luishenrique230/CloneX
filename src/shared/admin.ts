export const PRIMARY_ADMIN_UID = 'XxZH7gzOcgQSuIOkm7cV2hLBwuj1';
export const PRIMARY_ADMIN_EMAIL = 'luis123stort@gmail.com';

export type AdminSection =
  | 'dashboard'
  | 'users'
  | 'finance'
  | 'plans'
  | 'projects'
  | 'ai'
  | 'coupons'
  | 'support'
  | 'settings';

export type DateRangePreset = 'today' | '7d' | '30d' | '90d' | 'custom';

export interface AdminUserRow {
  uid: string;
  displayName: string;
  email: string;
  photoURL: string;
  role: 'user' | 'admin';
  plan: string;
  planName: string;
  planStatus: 'trial_access' | 'active' | 'trialing' | 'past_due' | 'canceled';
  isTrialAccess: boolean;
  planExpiresAt: string | null;
  createdAt: string | null;
  lastLoginAt: string | null;
  suspended: boolean;
  suspendedReason: string;
  revokedAt: string | null;
  projectCount: number;
  storageUsedBytes: number;
  aiCredits: number;
  aiTokensUsed: number;
  aiCostEstimatedBRL: number;
  totalSpentBRL: number;
  isPrimaryAdmin: boolean;
  authOnly?: boolean;
  customLimits?: {
    maxProjects?: number | null;
    maxPublishedSites?: number | null;
    storageLimitMB?: number | null;
    aiCreditsLimit?: number | null;
    customPriceBRL?: number | null;
    notes?: string;
  };
}

export interface AdminTransaction {
  id: string;
  userId: string;
  userEmail: string;
  userName: string;
  planId: string;
  planName: string;
  gateway: string;
  externalId: string;
  status: 'approved' | 'pending' | 'declined' | 'refunded' | 'canceled';
  grossAmountBRL: number;
  feeAmountBRL: number;
  netAmountBRL: number;
  couponCode: string;
  description: string;
  createdAt: string;
}

export interface AdminPlanRecord {
  id: string;
  name: string;
  tagline: string;
  priceMonthlyBRL: number;
  contactOnly?: boolean;
  ctaLabel?: string;
  badgeLabel?: string;
  maxProjects: number; // -1 = personalizado / ilimitado
  maxPublishedSites: number; // -1 = personalizado / ilimitado
  maxClonesPerDay: number; // -1 = ilimitado
  aiCreditsLimit: number; // -1 = personalizado / ilimitado (independente do limite de projetos)
  storageLimitMB: number; // -1 = personalizado / ilimitado
  allowCloning: boolean;
  allowVisualEditor: boolean;
  allowCheckoutLinks: boolean;
  allowHtmlExport: boolean;
  allowSubdomains: boolean;
  allowSitePublishing: boolean;
  allowAiPageCreation: boolean;
  allowCloudSync: boolean;
  allowZipExport: boolean;
  allowCustomCode: boolean;
  allowPriorityRender: boolean;
  allowWhiteLabelExport: boolean;
  allowPrioritySupport: boolean;
  allowExclusiveSupport: boolean;
  allowTeamAccess: boolean;
  active: boolean;
  highlighted: boolean;
  features: string[];
  subscriberCount?: number;
  updatedAt?: string;
}

export interface AdminProjectRow {
  id: string;
  ownerId: string;
  ownerEmail: string;
  ownerName: string;
  title: string;
  domain: string;
  sourceUrl: string;
  publishedUrl: string;
  subdomain: string;
  pageType: string;
  mode: 'live' | 'template';
  status: 'active' | 'published' | 'suspended' | 'unpublished';
  storageBytes: number;
  buttonsCount: number;
  imagesCount: number;
  videosCount: number;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface AdminAiUsageLog {
  id: string;
  userId: string;
  userEmail: string;
  projectId: string;
  projectTitle: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimatedCostBRL: number;
  status: 'ok' | 'error';
  errorMessage: string;
  createdAt: string;
}

export interface AdminAiLimits {
  planLimits: Record<string, { monthlyTokens: number; monthlyCostAlertBRL: number }>;
  globalMonthlyAlertBRL: number;
  autoBlockOnLimit: boolean;
  updatedAt?: string;
}

export interface AdminCoupon {
  id: string;
  code: string;
  discountType: 'percent' | 'fixed';
  discountValue: number;
  expiresAt: string | null;
  maxUses: number; // -1 = unlimited
  usedCount: number;
  eligiblePlans: string[]; // empty = all plans
  active: boolean;
  createdAt: string;
}

export interface AdminAnnouncement {
  id: string;
  title: string;
  message: string;
  severity: 'info' | 'warning' | 'success';
  targetPlans: string[]; // empty = all plans
  active: boolean;
  createdAt: string;
  createdBy: string;
}

export interface SupportTicketMessage {
  id: string;
  senderRole: 'user' | 'admin';
  senderEmail: string;
  text: string;
  createdAt: string;
}

export interface AdminSupportTicket {
  id: string;
  userId: string;
  userEmail: string;
  userName: string;
  subject: string;
  message: string;
  status: 'open' | 'in_progress' | 'resolved' | 'closed';
  priority: 'low' | 'normal' | 'high';
  messages: SupportTicketMessage[];
  createdAt: string;
  updatedAt: string;
}

export interface AdminGeneralSettings {
  subscriptionsEnabled: boolean;
  maintenanceMode: boolean;
  maintenanceMessage: string;
  signupsDisabled: boolean;
  features: {
    allowCloning: boolean;
    allowExports: boolean;
    allowAiTools: boolean;
    allowSupportTickets: boolean;
    allowSubdomains: boolean;
  };
  updatedAt?: string;
}

export interface AdminIntegrationsSettings {
  paymentGatewayName: string;
  webhookEndpointUrl: string;
  webhookEnabled: boolean;
  webhookConfigured: boolean; // computed on server from process.env
  gatewayFeePercent: number;
  gatewayFixedFeeBRL: number;
  supportEmail: string;
  aiDefaultModel: string;
  updatedAt?: string;
}

export interface AdminAuthorizedRecord {
  uid: string;
  email: string;
  displayName: string;
  addedBy: string;
  createdAt: string | null;
  isPrimary: boolean;
  customClaimActive?: boolean;
}

export interface AdminErrorLog {
  id: string;
  source: string;
  level: 'error' | 'warn';
  message: string;
  context: string;
  createdAt: string;
}

export interface AdminAuditLog {
  id: string;
  actorUid: string;
  actorEmail: string;
  action: string;
  targetType: string;
  targetId: string;
  summary: string;
  createdAt: string;
}

export interface AdminOverviewData {
  range: {
    preset: DateRangePreset;
    from: string;
    to: string;
  };
  subscriptionsEnabled: boolean;
  kpis: {
    totalUsers: number;
    activeUsers: number;
    trialAccessUsers: number;
    newSignups: number;
    activeSubscribers: number;
    standardSubscribers: number;
    proSubscribers: number;
    enterpriseSubscribers: number;
    totalRevenueBRL: number;
    mrrBRL: number;
    dailyRevenueBRL: number;
    monthlyRevenueBRL: number;
    canceledSubscriptions: number;
    pendingPayments: number;
    declinedPayments: number;
    totalProjects: number;
    publishedSites: number;
    aiRequests: number;
    aiTokens: number;
    aiCostBRL: number;
    gatewayFeesBRL: number;
    estimatedProfitBRL: number;
  };
  series: Array<{
    date: string;
    label: string;
    revenueBRL: number;
    signups: number;
    projects: number;
    aiCostBRL: number;
    aiTokens: number;
  }>;
  planBreakdown: Array<{
    planId: string;
    planName: string;
    subscribers: number;
    revenueBRL: number;
  }>;
  warnings?: string[];
  permissionDenied?: boolean;
}

export interface AdminSessionInfo {
  uid: string;
  email: string;
  displayName: string;
  isPrimaryAdmin: boolean;
  adminSource: 'primary_uid' | 'custom_claim' | 'admins_collection' | 'verified_email';
  hasServiceAccount: boolean;
  hasWebhookSecret: boolean;
  primaryAdminUid: string;
}

export interface AdminCollectionCheck {
  name: string;
  label: string;
  status: 'ok' | 'permission_denied' | 'error';
  count: number;
  message?: string;
}

export interface AdminDiagnosticsData {
  projectId: string;
  checkedAt: string;
  hasServiceAccount: boolean;
  serviceAccountStatus?:
    | 'ok'
    | 'google_adc'
    | 'missing_env'
    | 'invalid_json'
    | 'missing_fields'
    | 'init_error';
  serviceAccountProjectMatch?: boolean | null;
  hasWebhookSecret: boolean;
  authUsersAvailable: boolean;
  authUsersCount: number;
  authUsersError?: string;
  firestoreUsersCount: number;
  rulesPublishRequired: boolean;
  deniedCollections: string[];
  checks: AdminCollectionCheck[];
}
