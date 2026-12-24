import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { User } from 'firebase/auth';
import { ClonedPage, PageType } from '../types';
import {
  PlanId,
  PlanStatus,
  resolveEffectivePlan,
} from '../shared/plans';
import { auth, db } from './firebase';
import { PRIMARY_ADMIN_EMAIL, PRIMARY_ADMIN_UID } from '../shared/admin';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function isPermissionDeniedError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /missing or insufficient permissions|permission-denied|PERMISSION_DENIED/i.test(msg);
}

// Blueprint boundary constants (kept in sync with firebase-blueprint.json & firestore.rules)
const MAX_DISPLAY_NAME = 120;
const MAX_EMAIL = 254;
const MAX_PHOTO_URL = 500;
const MAX_URL = 2048;
const MAX_DOMAIN = 255;
const MAX_TITLE = 300;
const MAX_WARNINGS = 10;
const MAX_WARNING_LENGTH = 400;
const MAX_CHUNK_CHARS = 700_000;
const MAX_CHUNKS_PER_PROJECT = 12; // ~8.4 MB max per project
const MAX_PROJECTS_QUERY = 50;
const ID_SAFE_REGEX = /^[a-zA-Z0-9_-]+$/;

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned && ID_SAFE_REGEX.test(cleaned) ? cleaned : `proj_${Date.now()}`;
}

function clampStr(value: string | undefined | null, max: number): string {
  if (!value) return '';
  return String(value).slice(0, max);
}

function toTimestampMs(value: unknown): number | null {
  if (!value) return null;
  if (value instanceof Timestamp) return value.toMillis();
  if (typeof value === 'object' && value !== null && 'seconds' in value) {
    const sec = Number((value as { seconds?: unknown }).seconds);
    if (Number.isFinite(sec)) return sec * 1000;
  }
  if (typeof value === 'string') {
    const ms = Date.parse(value);
    return Number.isNaN(ms) ? null : ms;
  }
  return null;
}

function splitIntoChunks(str: string, chunkSize = MAX_CHUNK_CHARS): string[] {
  if (!str) return [];
  const chunks: string[] = [];
  for (let i = 0; i < str.length; i += chunkSize) {
    chunks.push(str.slice(i, i + chunkSize));
  }
  return chunks;
}

export interface UserProfileRecord {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string;
  role: 'user' | 'admin';
  isAdmin?: boolean;
  suspended?: boolean;
  aiCredits?: number;
  plan: PlanId;
  planStatus: PlanStatus;
  planExpiresAtMs: number | null;
  customMaxProjects?: number | null;
}

const inFlightProfileLoads = new Map<string, Promise<UserProfileRecord>>();

/**
 * Ensures the user's profile document exists in `/users/{uid}` without ever
 * escalating privileged fields (`role`, `plan`, `planStatus`, `planExpiresAt`).
 * Deduplicates concurrent calls per UID (e.g. `onAuthStateChanged` + `signUpWithEmail`).
 */
export async function ensureUserProfile(
  user: User,
  overrideDisplayName?: string,
): Promise<UserProfileRecord> {
  const existing = inFlightProfileLoads.get(user.uid);
  if (existing) {
    const result = await existing;
    const cleanOverride = overrideDisplayName?.trim();
    if (cleanOverride && result.displayName !== clampStr(cleanOverride, MAX_DISPLAY_NAME)) {
      await updateUserDisplayName(user, cleanOverride).catch(() => {});
      return { ...result, displayName: clampStr(cleanOverride, MAX_DISPLAY_NAME) };
    }
    return result;
  }

  const promise = ensureUserProfileInternal(user, overrideDisplayName).finally(() => {
    inFlightProfileLoads.delete(user.uid);
  });
  inFlightProfileLoads.set(user.uid, promise);
  return promise;
}

async function ensureUserProfileInternal(
  user: User,
  overrideDisplayName?: string,
): Promise<UserProfileRecord> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  const safeDisplayName = clampStr(
    overrideDisplayName?.trim() || user.displayName || user.email?.split('@')[0] || 'Usuário',
    MAX_DISPLAY_NAME,
  );
  const safeEmail = clampStr(user.email || '', MAX_EMAIL);
  const safePhoto = clampStr(user.photoURL || '', MAX_PHOTO_URL);

  try {
    const tokenResult = await user.getIdTokenResult().catch(() => null);
    const hasClaimAdmin = tokenResult?.claims?.admin === true;
    const isPrimary =
      user.uid === PRIMARY_ADMIN_UID ||
      (user.email === PRIMARY_ADMIN_EMAIL && user.emailVerified);

    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid: user.uid,
        email: safeEmail,
        displayName: safeDisplayName,
        photoURL: safePhoto,
        role: 'user',
        plan: 'trial',
        planStatus: 'trial_access',
        lastLoginAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return {
        uid: user.uid,
        email: safeEmail,
        displayName: safeDisplayName,
        photoURL: safePhoto,
        role: isPrimary || hasClaimAdmin ? 'admin' : 'user',
        isAdmin: isPrimary || hasClaimAdmin,
        suspended: false,
        aiCredits: 0,
        plan: 'trial',
        planStatus: 'trial_access',
        planExpiresAtMs: null,
        customMaxProjects: null,
      };
    }

    const data = snap.data() as Record<string, unknown>;
    const updates: Record<string, unknown> = {
      lastLoginAt: serverTimestamp(),
    };
    if (safeEmail && data.email !== safeEmail) updates.email = safeEmail;
    if (overrideDisplayName?.trim() && data.displayName !== safeDisplayName) {
      updates.displayName = safeDisplayName;
    } else if (!data.displayName && safeDisplayName) {
      updates.displayName = safeDisplayName;
    }
    if (safePhoto && !data.photoURL) updates.photoURL = safePhoto;

    updates.updatedAt = serverTimestamp();
    await updateDoc(ref, updates).catch(() => {
      // Non-fatal if older rules don't list lastLoginAt yet
      const fallbackUpdates = { ...updates };
      delete fallbackUpdates.lastLoginAt;
      if (Object.keys(fallbackUpdates).length > 1) {
        return updateDoc(ref, fallbackUpdates).catch(() => {});
      }
      return undefined;
    });

    // Check authoritative subscription record if present
    let subPlan = data.plan;
    let subStatus = data.planStatus;
    let subExpiresAtMs = toTimestampMs(data.planExpiresAt);
    let customMaxProjects: number | null = null;

    try {
      const subSnap = await getDoc(doc(db, 'subscriptions', user.uid));
      if (subSnap.exists()) {
        const sData = subSnap.data() as Record<string, unknown>;
        if (sData.plan) subPlan = sData.plan;
        if (sData.status) subStatus = sData.status;
        if (sData.currentPeriodEnd !== undefined) {
          subExpiresAtMs = toTimestampMs(sData.currentPeriodEnd);
        }
        if (typeof sData.customLimits === 'object' && sData.customLimits !== null) {
          const cl = sData.customLimits as Record<string, unknown>;
          if (typeof cl.maxProjects === 'number' && Number.isFinite(cl.maxProjects)) {
            customMaxProjects = cl.maxProjects;
          }
        }
      }
    } catch {
      // Subscriptions doc is optional until billing/admin creates it
    }

    let inAdminsCollection = false;
    if (!isPrimary && !hasClaimAdmin) {
      try {
        const admSnap = await getDoc(doc(db, 'admins', user.uid));
        inAdminsCollection = admSnap.exists();
      } catch {
        inAdminsCollection = false;
      }
    }

    const isAdmin = isPrimary || hasClaimAdmin || inAdminsCollection || data.role === 'admin';
    const resolved = resolveEffectivePlan(subPlan, subStatus, subExpiresAtMs);
    return {
      uid: user.uid,
      email: typeof data.email === 'string' ? data.email : safeEmail,
      displayName: typeof data.displayName === 'string' ? data.displayName : safeDisplayName,
      photoURL: typeof data.photoURL === 'string' ? data.photoURL : safePhoto,
      role: isAdmin ? 'admin' : 'user',
      isAdmin,
      suspended: Boolean(data.suspended),
      aiCredits: typeof data.aiCredits === 'number' ? data.aiCredits : 0,
      plan: resolved.plan,
      planStatus: resolved.status,
      planExpiresAtMs: subExpiresAtMs,
      customMaxProjects,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateUserDisplayName(user: User, displayName: string): Promise<void> {
  const path = `users/${user.uid}`;
  const cleanName = clampStr(displayName.trim(), MAX_DISPLAY_NAME);
  if (!cleanName) return;
  try {
    await updateDoc(doc(db, 'users', user.uid), {
      displayName: cleanName,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/**
 * Loads the user's saved projects (metadata + chunked HTML/template payload).
 * Bounded to MAX_PROJECTS_QUERY docs per query to stay quota-efficient.
 */
export async function loadProjectsFromCloud(uid: string): Promise<ClonedPage[]> {
  const colPath = `users/${uid}/projects`;
  try {
    const q = query(
      collection(db, 'users', uid, 'projects'),
      orderBy('updatedAt', 'desc'),
      limit(MAX_PROJECTS_QUERY),
    );
    const snap = await getDocs(q);
    if (snap.empty) return [];

    const pages: ClonedPage[] = [];
    for (const docSnap of snap.docs) {
      const d = docSnap.data() as Record<string, unknown>;
      const id = typeof d.id === 'string' && d.id ? d.id : docSnap.id;
      const mode: 'live' | 'template' = d.mode === 'template' ? 'template' : 'live';
      const chunkCount = typeof d.htmlChunkCount === 'number' ? d.htmlChunkCount : 0;

      let rawHtml: string | undefined;
      let customHtmlOverride: string | undefined;
      let mobileRawHtml: string | undefined;
      let mobileCustomHtmlOverride: string | undefined;
      let mobileEdited: boolean | undefined;
      let mobileButtons: ClonedPage['mobileButtons'];
      let mobileImages: ClonedPage['mobileImages'];
      let mobileVideos: ClonedPage['mobileVideos'];
      let mobileSections: ClonedPage['mobileSections'];
      let mobileElements: ClonedPage['mobileElements'];
      let templateSections: ClonedPage['sections'] = [];
      let templateElements: ClonedPage['elements'] = [];
      let buttons: ClonedPage['buttons'] = [];
      let images: ClonedPage['images'] = [];
      let videos: ClonedPage['videos'] = [];

      if (chunkCount > 0) {
        const contentPath = `users/${uid}/projects/${id}/content`;
        try {
          const contentSnap = await getDocs(
            query(
              collection(db, 'users', uid, 'projects', id, 'content'),
              orderBy('index', 'asc'),
              limit(MAX_CHUNKS_PER_PROJECT + 4),
            ),
          );
          const rawChunks: string[] = [];
          const customChunks: string[] = [];
          const tplChunks: string[] = [];
          for (const cDoc of contentSnap.docs) {
            const c = cDoc.data() as Record<string, unknown>;
            const kind = typeof c.kind === 'string' ? c.kind : 'rawHtml';
            const dataStr = typeof c.data === 'string' ? c.data : '';
            if (kind === 'customHtml') customChunks.push(dataStr);
            else if (kind === 'templateJson') tplChunks.push(dataStr);
            else rawChunks.push(dataStr);
          }

          if (rawChunks.length > 0) rawHtml = rawChunks.join('');
          if (customChunks.length > 0) customHtmlOverride = customChunks.join('');
          if (tplChunks.length > 0) {
            try {
              const parsed = JSON.parse(tplChunks.join('')) as {
                sections?: ClonedPage['sections'];
                elements?: ClonedPage['elements'];
                buttons?: ClonedPage['buttons'];
                images?: ClonedPage['images'];
                videos?: ClonedPage['videos'];
                mobileRawHtml?: string;
                mobileCustomHtmlOverride?: string;
                mobileEdited?: boolean;
                mobileButtons?: ClonedPage['mobileButtons'];
                mobileImages?: ClonedPage['mobileImages'];
                mobileVideos?: ClonedPage['mobileVideos'];
                mobileSections?: ClonedPage['mobileSections'];
                mobileElements?: ClonedPage['mobileElements'];
              };
              if (Array.isArray(parsed.sections)) templateSections = parsed.sections;
              if (Array.isArray(parsed.elements)) templateElements = parsed.elements;
              if (Array.isArray(parsed.buttons)) buttons = parsed.buttons;
              if (Array.isArray(parsed.images)) images = parsed.images;
              if (Array.isArray(parsed.videos)) videos = parsed.videos;
              if (typeof parsed.mobileRawHtml === 'string') mobileRawHtml = parsed.mobileRawHtml;
              if (typeof parsed.mobileCustomHtmlOverride === 'string') {
                mobileCustomHtmlOverride = parsed.mobileCustomHtmlOverride;
              }
              if (typeof parsed.mobileEdited === 'boolean') mobileEdited = parsed.mobileEdited;
              if (Array.isArray(parsed.mobileButtons)) mobileButtons = parsed.mobileButtons;
              if (Array.isArray(parsed.mobileImages)) mobileImages = parsed.mobileImages;
              if (Array.isArray(parsed.mobileVideos)) mobileVideos = parsed.mobileVideos;
              if (Array.isArray(parsed.mobileSections)) mobileSections = parsed.mobileSections;
              if (Array.isArray(parsed.mobileElements)) mobileElements = parsed.mobileElements;
            } catch {
              // ignore malformed payload chunk
            }
          }
        } catch (chunkErr) {
          handleFirestoreError(chunkErr, OperationType.LIST, contentPath);
        }
      }

      const createdAtMs = toTimestampMs(d.createdAt) ?? Date.now();
      const updatedAtMs = toTimestampMs(d.updatedAt) ?? createdAtMs;
      const pageTypeRaw = typeof d.pageType === 'string' ? d.pageType : 'sales';
      const pageType: PageType =
        pageTypeRaw === 'vsl' || pageTypeRaw === 'capture' || pageTypeRaw === 'checkout'
          ? pageTypeRaw
          : 'sales';

      pages.push({
        id,
        mode,
        renderMode: d.renderMode === 'browser' ? 'browser' : d.renderMode === 'static' ? 'static' : undefined,
        sourceUrl: typeof d.sourceUrl === 'string' ? d.sourceUrl : '',
        finalUrl: typeof d.finalUrl === 'string' ? d.finalUrl : undefined,
        domain: typeof d.domain === 'string' ? d.domain : '',
        title: typeof d.title === 'string' ? d.title : 'Página clonada',
        pageType,
        createdAt: new Date(createdAtMs).toISOString(),
        updatedAt: new Date(updatedAtMs).toISOString(),
        sections: templateSections,
        elements: templateElements,
        rawHtml,
        buttons,
        images,
        videos,
        warnings: Array.isArray(d.warnings)
          ? (d.warnings.filter((w): w is string => typeof w === 'string').slice(0, MAX_WARNINGS))
          : [],
        customHtmlOverride,
        mobileRawHtml,
        mobileCustomHtmlOverride,
        mobileEdited,
        mobileButtons,
        mobileImages,
        mobileVideos,
        mobileSections,
        mobileElements,
      });
    }

    return pages;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, colPath);
  }
}

/**
 * Persists a single ClonedPage into `/users/{uid}/projects/{projectId}` and chunks
 * its HTML/assets payload into `/users/{uid}/projects/{projectId}/content/{chunkId}`
 * so large pages cleanly respect Firestore's 1 MiB document size limit.
 */
export async function saveProjectToCloud(
  uid: string,
  page: ClonedPage,
  isNew = false,
): Promise<{ saved: boolean; truncated: boolean }> {
  const projectId = sanitizeId(page.id);
  const projPath = `users/${uid}/projects/${projectId}`;
  const projRef = doc(db, 'users', uid, 'projects', projectId);

  const rawHtml = page.rawHtml || '';
  const customHtml = page.customHtmlOverride || '';
  const metaJson = JSON.stringify({
    sections: page.sections || [],
    elements: page.elements || [],
    buttons: page.buttons || [],
    images: page.images || [],
    videos: page.videos || [],
    ...(page.mobileRawHtml !== undefined ? { mobileRawHtml: page.mobileRawHtml } : {}),
    ...(page.mobileCustomHtmlOverride !== undefined
      ? { mobileCustomHtmlOverride: page.mobileCustomHtmlOverride }
      : {}),
    ...(page.mobileEdited !== undefined ? { mobileEdited: page.mobileEdited } : {}),
    ...(page.mobileButtons !== undefined ? { mobileButtons: page.mobileButtons } : {}),
    ...(page.mobileImages !== undefined ? { mobileImages: page.mobileImages } : {}),
    ...(page.mobileVideos !== undefined ? { mobileVideos: page.mobileVideos } : {}),
    ...(page.mobileSections !== undefined ? { mobileSections: page.mobileSections } : {}),
    ...(page.mobileElements !== undefined ? { mobileElements: page.mobileElements } : {}),
  });

  const plannedChunks: Array<{ kind: 'rawHtml' | 'templateJson' | 'customHtml'; data: string }> = [];
  for (const part of splitIntoChunks(metaJson)) {
    plannedChunks.push({ kind: 'templateJson', data: part });
  }
  for (const part of splitIntoChunks(rawHtml)) {
    plannedChunks.push({ kind: 'rawHtml', data: part });
  }
  for (const part of splitIntoChunks(customHtml)) {
    plannedChunks.push({ kind: 'customHtml', data: part });
  }

  const truncated = plannedChunks.length > MAX_CHUNKS_PER_PROJECT;
  const finalChunks = plannedChunks.slice(0, MAX_CHUNKS_PER_PROJECT);

  const safeWarnings = (page.warnings || [])
    .filter((w): w is string => typeof w === 'string')
    .slice(0, MAX_WARNINGS)
    .map((w) => clampStr(w, MAX_WARNING_LENGTH));

  const checkoutCount =
    page.mode === 'live'
      ? (page.buttons || []).filter((b) => b.isCheckout).length
      : (page.elements || []).filter((el) => el.isCheckout && !el.hidden).length;

  const basePayload: Record<string, unknown> = {
    id: projectId,
    ownerId: uid,
    mode: page.mode === 'template' ? 'template' : 'live',
    sourceUrl: clampStr(page.sourceUrl || '', MAX_URL),
    finalUrl: clampStr(page.finalUrl || '', MAX_URL),
    domain: clampStr(page.domain || 'pagina.local', MAX_DOMAIN),
    title: clampStr(page.title || page.domain || 'Página clonada', MAX_TITLE),
    pageType: page.pageType || 'sales',
    checkoutCount,
    buttonsCount: (page.buttons || []).length,
    imagesCount: (page.images || []).length,
    videosCount: (page.videos || []).length,
    htmlChunkCount: finalChunks.length,
    htmlByteLength: rawHtml.length + customHtml.length,
    hasLocalOnlyData: truncated,
    warnings: safeWarnings,
    updatedAt: serverTimestamp(),
  };
  if (page.renderMode === 'static' || page.renderMode === 'browser') {
    basePayload.renderMode = page.renderMode;
  }

  try {
    // Save metadata first so subcollection security rule Master Gate exists
    const existsSnap = isNew ? null : await getDoc(projRef);
    if (isNew || !existsSnap?.exists()) {
      await setDoc(projRef, {
        ...basePayload,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(projRef, basePayload);
    }

    // Write chunks in batches of 4 to stay well below request size limits
    const batchSize = 4;
    for (let i = 0; i < finalChunks.length; i += batchSize) {
      const slice = finalChunks.slice(i, i + batchSize);
      const batch = writeBatch(db);
      slice.forEach((chunk, offset) => {
        const idx = i + offset;
        const cRef = doc(db, 'users', uid, 'projects', projectId, 'content', `chunk_${idx}`);
        batch.set(cRef, {
          ownerId: uid,
          projectId,
          index: idx,
          kind: chunk.kind,
          data: chunk.data,
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
    }

    // Clean up any stale chunks beyond the new count
    if (!isNew && existsSnap?.exists()) {
      const prevCount = Number(existsSnap.data()?.htmlChunkCount || 0);
      if (prevCount > finalChunks.length) {
        const delBatch = writeBatch(db);
        for (let idx = finalChunks.length; idx < Math.min(prevCount, MAX_CHUNKS_PER_PROJECT + 4); idx++) {
          delBatch.delete(doc(db, 'users', uid, 'projects', projectId, 'content', `chunk_${idx}`));
        }
        await delBatch.commit();
      }
    }

    return { saved: true, truncated };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, projPath);
  }
}

export async function deleteProjectFromCloud(uid: string, projectId: string): Promise<void> {
  const safeId = sanitizeId(projectId);
  const projPath = `users/${uid}/projects/${safeId}`;
  try {
    // Delete content subcollection chunks first
    const chunksSnap = await getDocs(
      query(collection(db, 'users', uid, 'projects', safeId, 'content'), limit(MAX_CHUNKS_PER_PROJECT + 4)),
    );
    if (!chunksSnap.empty) {
      const batch = writeBatch(db);
      chunksSnap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
    await deleteDoc(doc(db, 'users', uid, 'projects', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, projPath);
  }
}

export async function migrateLocalProjectsToCloud(
  uid: string,
  localPages: ClonedPage[],
  maxAllowed: number,
): Promise<{ imported: number; skipped: number }> {
  let imported = 0;
  let skipped = 0;
  for (const page of localPages) {
    if (maxAllowed !== -1 && imported >= maxAllowed) {
      skipped += 1;
      continue;
    }
    await saveProjectToCloud(uid, page, true);
    imported += 1;
  }
  return { imported, skipped };
}
