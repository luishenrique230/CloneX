import { cert, getApp, getApps, initializeApp, App } from 'firebase-admin/app';
import { getAuth, Auth } from 'firebase-admin/auth';
import { getFirestore, Firestore } from 'firebase-admin/firestore';

export const FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID || 'clonex-45988';
export const FIRESTORE_DOCS_BASE = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents`;

export type ServiceAccountStatus =
  | 'ok'
  | 'google_adc'
  | 'missing_env'
  | 'invalid_json'
  | 'missing_fields'
  | 'init_error';

let cachedApp: App | null = null;
let cachedAuth: Auth | null = null;
let cachedDb: Firestore | null = null;
let hasServiceAccountCredentials = false;
let cachedServiceAccountStatus: ServiceAccountStatus = 'missing_env';
let cachedServiceAccountProjectMatch: boolean | null = null;

function parseServiceAccountJson(raw: string): {
  parsed?: { project_id?: string; client_email?: string; private_key?: string; [k: string]: unknown };
  status: ServiceAccountStatus;
} {
  let candidate = raw.trim();
  if (!candidate) return { status: 'missing_env' };

  // Strip accidental surrounding quotes from env managers
  if (
    (candidate.startsWith('"') && candidate.endsWith('"')) ||
    (candidate.startsWith("'") && candidate.endsWith("'"))
  ) {
    try {
      const unwrapped = JSON.parse(candidate);
      if (typeof unwrapped === 'string') candidate = unwrapped.trim();
    } catch {
      candidate = candidate.slice(1, -1).trim();
    }
  }

  // Support base64-encoded service account JSON if provided
  if (!candidate.startsWith('{') && /^[A-Za-z0-9+/=\s]+$/.test(candidate)) {
    try {
      const decoded = Buffer.from(candidate.replace(/\s+/g, ''), 'base64').toString('utf8').trim();
      if (decoded.startsWith('{')) candidate = decoded;
    } catch {
      // Fall through to JSON.parse error handling
    }
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(candidate) as Record<string, unknown>;
  } catch {
    return { status: 'invalid_json' };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { status: 'invalid_json' };
  }

  const clientEmail = typeof parsed.client_email === 'string' ? parsed.client_email.trim() : '';
  const rawKey = typeof parsed.private_key === 'string' ? parsed.private_key : '';
  const normalizedKey = rawKey.includes('\\n') ? rawKey.replace(/\\n/g, '\n') : rawKey;

  if (!clientEmail || !normalizedKey || !normalizedKey.includes('PRIVATE KEY')) {
    return { status: 'missing_fields' };
  }

  return {
    status: 'ok',
    parsed: {
      ...parsed,
      client_email: clientEmail,
      private_key: normalizedKey,
      project_id: typeof parsed.project_id === 'string' ? parsed.project_id.trim() : undefined,
    },
  };
}

export function getAdminFirebase(): {
  app: App;
  auth: Auth;
  db: Firestore | null;
  hasServiceAccount: boolean;
  serviceAccountStatus: ServiceAccountStatus;
  serviceAccountProjectMatch: boolean | null;
} {
  if (cachedApp && cachedAuth) {
    return {
      app: cachedApp,
      auth: cachedAuth,
      db: cachedDb,
      hasServiceAccount: hasServiceAccountCredentials,
      serviceAccountStatus: cachedServiceAccountStatus,
      serviceAccountProjectMatch: cachedServiceAccountProjectMatch,
    };
  }

  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim() || '';
  const hasCredsFile = Boolean(process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim());

  if (getApps().length > 0) {
    cachedApp = getApp();
    if (rawJson) {
      const check = parseServiceAccountJson(rawJson);
      hasServiceAccountCredentials = check.status === 'ok';
      cachedServiceAccountStatus = check.status;
      cachedServiceAccountProjectMatch = check.parsed?.project_id
        ? check.parsed.project_id === FIREBASE_PROJECT_ID
        : null;
    } else if (hasCredsFile) {
      hasServiceAccountCredentials = true;
      cachedServiceAccountStatus = 'google_adc';
      cachedServiceAccountProjectMatch = null;
    } else {
      cachedServiceAccountStatus = 'missing_env';
    }
  } else if (rawJson) {
    const check = parseServiceAccountJson(rawJson);
    if (check.status === 'ok' && check.parsed) {
      try {
        cachedApp = initializeApp({
          credential: cert(check.parsed as Parameters<typeof cert>[0]),
          projectId: check.parsed.project_id || FIREBASE_PROJECT_ID,
        });
        hasServiceAccountCredentials = true;
        cachedServiceAccountStatus = 'ok';
        cachedServiceAccountProjectMatch = check.parsed.project_id
          ? check.parsed.project_id === FIREBASE_PROJECT_ID
          : null;
      } catch {
        cachedApp = initializeApp({ projectId: FIREBASE_PROJECT_ID });
        hasServiceAccountCredentials = false;
        cachedServiceAccountStatus = 'init_error';
        cachedServiceAccountProjectMatch = null;
      }
    } else {
      cachedApp = initializeApp({ projectId: FIREBASE_PROJECT_ID });
      hasServiceAccountCredentials = false;
      cachedServiceAccountStatus = check.status;
      cachedServiceAccountProjectMatch = null;
    }
  } else {
    cachedApp = initializeApp({ projectId: FIREBASE_PROJECT_ID });
    hasServiceAccountCredentials = hasCredsFile;
    cachedServiceAccountStatus = hasCredsFile ? 'google_adc' : 'missing_env';
    cachedServiceAccountProjectMatch = null;
  }

  cachedAuth = getAuth(cachedApp);
  if (hasServiceAccountCredentials) {
    try {
      cachedDb = getFirestore(cachedApp);
    } catch {
      cachedDb = null;
      cachedServiceAccountStatus = 'init_error';
      hasServiceAccountCredentials = false;
    }
  }

  return {
    app: cachedApp,
    auth: cachedAuth,
    db: cachedDb,
    hasServiceAccount: hasServiceAccountCredentials,
    serviceAccountStatus: cachedServiceAccountStatus,
    serviceAccountProjectMatch: cachedServiceAccountProjectMatch,
  };
}

// ---------------------------------------------------------------------------
// Firestore REST Value Encoder / Decoder (used when no Service Account JSON)
// ---------------------------------------------------------------------------

export type RestValue = {
  nullValue?: null;
  booleanValue?: boolean;
  integerValue?: string;
  doubleValue?: number;
  timestampValue?: string;
  stringValue?: string;
  arrayValue?: { values?: RestValue[] };
  mapValue?: { fields?: Record<string, RestValue> };
};

export interface RestDoc {
  name?: string;
  fields?: Record<string, RestValue>;
  createTime?: string;
  updateTime?: string;
}

export function decodeRestValue(val?: RestValue): unknown {
  if (!val) return null;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('timestampValue' in val) return val.timestampValue || null;
  if ('stringValue' in val) return val.stringValue ?? '';
  if ('arrayValue' in val) {
    return (val.arrayValue?.values || []).map((item) => decodeRestValue(item));
  }
  if ('mapValue' in val) {
    const out: Record<string, unknown> = {};
    const fields = val.mapValue?.fields || {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = decodeRestValue(v);
    }
    return out;
  }
  return null;
}

export function decodeRestDoc(doc?: RestDoc | null): (Record<string, unknown> & { __id: string; __path: string }) | null {
  if (!doc || !doc.fields) return null;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(doc.fields)) {
    out[k] = decodeRestValue(v);
  }
  const name = doc.name || '';
  const parts = name.split('/');
  const id = parts[parts.length - 1] || '';
  const documentsMarker = name.indexOf('/documents/');
  const relPath = documentsMarker >= 0 ? name.slice(documentsMarker + '/documents/'.length) : name;
  return Object.assign(out, { __id: id, __path: relPath });
}

export function encodeRestValue(val: unknown): RestValue {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { doubleValue: 0 };
    if (Number.isInteger(val)) return { integerValue: String(val) };
    return { doubleValue: val };
  }
  if (val instanceof Date) return { timestampValue: val.toISOString() };
  if (typeof val === 'string') {
    // Preserve ISO timestamps only when field helper explicitly asks, otherwise stringValue
    return { stringValue: val };
  }
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => encodeRestValue(item)) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, RestValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) fields[k] = encodeRestValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function normalizeDocData(data: Record<string, unknown>, timestampFields: string[] = []): Record<string, RestValue> {
  const fields: Record<string, RestValue> = {};
  const tsSet = new Set(timestampFields);
  for (const [k, v] of Object.entries(data)) {
    if (v === undefined) continue;
    if (tsSet.has(k) && typeof v === 'string' && !Number.isNaN(Date.parse(v))) {
      fields[k] = { timestampValue: new Date(v).toISOString() };
    } else if (tsSet.has(k) && v === null) {
      fields[k] = { nullValue: null };
    } else {
      fields[k] = encodeRestValue(v);
    }
  }
  return fields;
}

export function toIsoString(val: unknown): string | null {
  if (!val) return null;
  if (typeof val === 'string') {
    const ms = Date.parse(val);
    return Number.isNaN(ms) ? null : new Date(ms).toISOString();
  }
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'object' && val !== null) {
    const obj = val as { toDate?: () => Date; seconds?: number; _seconds?: number };
    if (typeof obj.toDate === 'function') {
      return obj.toDate().toISOString();
    }
    const sec = obj.seconds ?? obj._seconds;
    if (typeof sec === 'number' && Number.isFinite(sec)) {
      return new Date(sec * 1000).toISOString();
    }
  }
  return null;
}

function convertAdminDoc(id: string, path: string, data: Record<string, unknown>): Record<string, unknown> & { __id: string; __path: string } {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (v && typeof v === 'object' && typeof (v as { toDate?: () => Date }).toDate === 'function') {
      out[k] = (v as { toDate: () => Date }).toDate().toISOString();
    } else {
      out[k] = v;
    }
  }
  return Object.assign(out, { __id: id, __path: path });
}

export class AdminFirestoreClient {
  private readonly idToken: string | null;
  private readonly adminDb: Firestore | null;

  constructor(idToken: string | null) {
    this.idToken = idToken;
    this.adminDb = getAdminFirebase().db;
  }

  private headers(json = false): Record<string, string> {
    const h: Record<string, string> = { Accept: 'application/json' };
    if (this.idToken) h.Authorization = `Bearer ${this.idToken}`;
    if (json) h['Content-Type'] = 'application/json';
    return h;
  }

  async getDoc(docPath: string): Promise<(Record<string, unknown> & { __id: string; __path: string }) | null> {
    if (this.adminDb) {
      const snap = await this.adminDb.doc(docPath).get();
      if (!snap.exists) return null;
      return convertAdminDoc(snap.id, snap.ref.path, snap.data() || {});
    }
    const res = await fetch(`${FIRESTORE_DOCS_BASE}/${docPath}`, {
      method: 'GET',
      headers: this.headers(),
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Firestore GET ${docPath} failed (${res.status}): ${text.slice(0, 200)}`);
    }
    return decodeRestDoc((await res.json()) as RestDoc);
  }

  async listCollection(
    colPath: string,
    pageSize = 300,
    maskFields?: string[],
  ): Promise<Array<Record<string, unknown> & { __id: string; __path: string }>> {
    if (this.adminDb) {
      let ref = this.adminDb.collection(colPath).limit(Math.min(pageSize, 1000));
      if (maskFields && maskFields.length > 0) {
        ref = ref.select(...maskFields) as typeof ref;
      }
      const snap = await ref.get();
      return snap.docs.map((d) => convertAdminDoc(d.id, d.ref.path, d.data() || {}));
    }

    const params = new URLSearchParams({ pageSize: String(Math.min(pageSize, 300)) });
    if (maskFields && maskFields.length > 0) {
      for (const f of maskFields) params.append('mask.fieldPaths', f);
    }

    const out: Array<Record<string, unknown> & { __id: string; __path: string }> = [];
    let pageToken = '';
    for (let page = 0; page < 4; page++) {
      if (pageToken) params.set('pageToken', pageToken);
      const res = await fetch(`${FIRESTORE_DOCS_BASE}/${colPath}?${params.toString()}`, {
        method: 'GET',
        headers: this.headers(),
      });
      if (res.status === 404) break;
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`Firestore LIST ${colPath} failed (${res.status}): ${text.slice(0, 200)}`);
      }
      const body = (await res.json()) as { documents?: RestDoc[]; nextPageToken?: string };
      if (Array.isArray(body.documents)) {
        for (const d of body.documents) {
          const decoded = decodeRestDoc(d);
          if (decoded) out.push(decoded);
        }
      }
      if (!body.nextPageToken) break;
      pageToken = body.nextPageToken;
    }
    return out;
  }

  async listCollectionGroup(
    collectionId: string,
    limitCount = 500,
  ): Promise<Array<Record<string, unknown> & { __id: string; __path: string }>> {
    if (this.adminDb) {
      const snap = await this.adminDb.collectionGroup(collectionId).limit(limitCount).get();
      return snap.docs.map((d) => convertAdminDoc(d.id, d.ref.path, d.data() || {}));
    }

    const res = await fetch(`${FIRESTORE_DOCS_BASE}:runQuery`, {
      method: 'POST',
      headers: this.headers(true),
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId, allDescendants: true }],
          limit: limitCount,
        },
      }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Firestore GROUP ${collectionId} failed (${res.status}): ${text.slice(0, 200)}`);
    }
    const rows = (await res.json()) as Array<{ document?: RestDoc }>;
    const out: Array<Record<string, unknown> & { __id: string; __path: string }> = [];
    for (const row of rows) {
      if (row.document) {
        const decoded = decodeRestDoc(row.document);
        if (decoded) out.push(decoded);
      }
    }
    return out;
  }

  async setDoc(
    docPath: string,
    data: Record<string, unknown>,
    options: { merge?: boolean; timestampFields?: string[] } = {},
  ): Promise<void> {
    if (this.adminDb) {
      const payload: Record<string, unknown> = { ...data };
      for (const f of options.timestampFields || []) {
        if (typeof payload[f] === 'string' && !Number.isNaN(Date.parse(payload[f] as string))) {
          payload[f] = new Date(payload[f] as string);
        }
      }
      await this.adminDb.doc(docPath).set(payload, { merge: Boolean(options.merge) });
      return;
    }

    const fields = normalizeDocData(data, options.timestampFields);
    const fieldPaths = Object.keys(fields);
    const query = options.merge && fieldPaths.length > 0
      ? `?${fieldPaths.map((p) => `updateMask.fieldPaths=${encodeURIComponent(p)}`).join('&')}`
      : '';

    const res = await fetch(`${FIRESTORE_DOCS_BASE}/${docPath}${query}`, {
      method: 'PATCH',
      headers: this.headers(true),
      body: JSON.stringify({ fields }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Firestore SET ${docPath} failed (${res.status}): ${text.slice(0, 220)}`);
    }
  }

  /**
   * Atomically creates a document only if it does not already exist.
   * Returns `true` if created, `false` if it already existed (never overwrites).
   */
  async createDocIfMissing(
    docPath: string,
    data: Record<string, unknown>,
    options: { timestampFields?: string[] } = {},
  ): Promise<boolean> {
    if (this.adminDb) {
      const payload: Record<string, unknown> = { ...data };
      for (const f of options.timestampFields || []) {
        if (typeof payload[f] === 'string' && !Number.isNaN(Date.parse(payload[f] as string))) {
          payload[f] = new Date(payload[f] as string);
        }
      }
      try {
        await this.adminDb.doc(docPath).create(payload);
        return true;
      } catch (err) {
        const code = (err as { code?: unknown })?.code;
        const msg = err instanceof Error ? err.message : String(err || '');
        if (code === 6 || code === 'already-exists' || /ALREADY_EXISTS|already exists/i.test(msg)) {
          return false;
        }
        throw err;
      }
    }

    const existing = await this.getDoc(docPath);
    if (existing) return false;
    await this.setDoc(docPath, data, { merge: false, timestampFields: options.timestampFields });
    return true;
  }

  async deleteDoc(docPath: string): Promise<void> {
    if (this.adminDb) {
      await this.adminDb.doc(docPath).delete();
      return;
    }
    const res = await fetch(`${FIRESTORE_DOCS_BASE}/${docPath}`, {
      method: 'DELETE',
      headers: this.headers(),
    });
    if (!res.ok && res.status !== 404) {
      const text = await res.text().catch(() => '');
      throw new Error(`Firestore DELETE ${docPath} failed (${res.status}): ${text.slice(0, 200)}`);
    }
  }
}

export function safeId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return /^[a-zA-Z0-9_-]{1,128}$/.test(trimmed) ? trimmed : null;
}

export function clampText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().slice(0, maxLen);
}

export function safeHttpUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return u.toString().slice(0, 1024);
  } catch {
    return '';
  }
}

export function safeFiniteNumber(raw: unknown, fallback = 0, min = -1, max = 1_000_000_000): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function escapeCsvCell(value: unknown): string {
  let str = value === null || value === undefined ? '' : String(value);
  // Mitigate CSV formula injection
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

export function makeId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function isFirestorePermissionError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return /\b403\b|PERMISSION_DENIED|permission-denied|Missing or insufficient permissions/i.test(msg);
}

export function formatFirestoreErrorMessage(err: unknown, context = 'Firestore'): string {
  if (isFirestorePermissionError(err)) {
    return `Permissão negada no Firestore ao acessar "${context}". Publique o arquivo firestore.rules atualizado no Firebase Console (${FIREBASE_PROJECT_ID} → Firestore Database → Regras).`;
  }
  const raw = err instanceof Error ? err.message : String(err || '');
  return raw || `Erro ao acessar "${context}" no Firestore.`;
}

export interface AuthUserSummary {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string;
  disabled: boolean;
  emailVerified: boolean;
  createdAt: string | null;
  lastSignInAt: string | null;
}

export async function listAllAuthUsers(maxUsers = 2000): Promise<{
  users: AuthUserSummary[];
  available: boolean;
  error?: string;
}> {
  const { auth, hasServiceAccount } = getAdminFirebase();
  if (!hasServiceAccount) {
    return { users: [], available: false };
  }
  try {
    const out: AuthUserSummary[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < 5 && out.length < maxUsers; page++) {
      const remaining = Math.min(1000, maxUsers - out.length);
      const res = await auth.listUsers(remaining, pageToken);
      for (const u of res.users) {
        out.push({
          uid: u.uid,
          email: u.email || '',
          displayName: u.displayName || u.email?.split('@')[0] || 'Usuário',
          photoURL: u.photoURL || '',
          disabled: Boolean(u.disabled),
          emailVerified: Boolean(u.emailVerified),
          createdAt: u.metadata?.creationTime ? toIsoString(u.metadata.creationTime) : null,
          lastSignInAt: u.metadata?.lastSignInTime ? toIsoString(u.metadata.lastSignInTime) : null,
        });
      }
      if (!res.pageToken) break;
      pageToken = res.pageToken;
    }
    return { users: out, available: true };
  } catch (err) {
    return {
      users: [],
      available: false,
      error: err instanceof Error ? err.message : 'Falha ao consultar usuários no Firebase Auth.',
    };
  }
}

