# ClonerX — Firestore & Backend Security Spec

## Project
- Firebase Project ID: `clonex-45988`
- Database: `(default)`

## Core Invariants
1. **Default-Deny:** Every unlisted collection and document path is explicitly denied via `match /{document=**} { allow read, write: if false; }`.
2. **Owner Isolation:** Users may only read, create, update, and delete projects and content chunks under `/users/{request.auth.uid}/...`.
3. **Privilege & Plan Immutability:**
   - New profiles created via client SDK must strictly have `role == 'user'`, `plan == 'free'`, and `planStatus == 'active'`.
   - Owners cannot alter `uid`, `role`, `plan`, `planStatus`, `planExpiresAt`, or `createdAt` on update.
   - `/subscriptions/{userId}` is read-only for the owner and writable only by verified admins/trusted billing backend.
   - `/admins/{userId}` cannot be modified from clients (`allow write: if false`).
4. **Verified Admin Gate:** `isAdmin()` requires `request.auth.token.email_verified == true` for the bootstrapped admin email (`luis123stort@gmail.com`) or existence of `/admins/{uid}`.
5. **Backend Enforcement:**
   - `GET /api/auth/me`, `POST /api/plans/check`, and `POST /api/clone` require a valid Firebase ID token verified via `firebase-admin/auth`.
   - Effective plan and project count are fetched from Firestore REST API using the caller's own verified Bearer token; expired/past_due/canceled paid plans automatically downgrade to `free`.
   - `POST /api/clone` enforces both `maxProjects` and daily clone quota (`maxClonesPerDay`).
6. **Parent Gate & Size Bounds:** Project content chunks require the parent project document to exist, validate safe IDs (`^[a-zA-Z0-9_-]+$`), and enforce field allowlists and size caps below Firestore's 1 MiB document limit.

## Rejected Test Cases ("Dirty Dozen")
1. **Unauthenticated clone request:** `POST /api/clone` without `Authorization: Bearer` -> `401 Unauthorized`.
2. **Forged JWT token:** `POST /api/clone` with tampered Bearer token -> `401 Unauthorized`.
3. **Client self-upgrade on signup:** `setDoc(/users/{uid}, { plan: 'agency', ... })` -> `PERMISSION_DENIED`.
4. **Client self-upgrade on update:** `updateDoc(/users/{uid}, { plan: 'pro' })` -> `PERMISSION_DENIED`.
5. **Client role escalation:** `updateDoc(/users/{uid}, { role: 'admin' })` -> `PERMISSION_DENIED`.
6. **Client forging subscription:** `setDoc(/subscriptions/{uid}, { plan: 'agency', status: 'active' })` -> `PERMISSION_DENIED`.
7. **Client adding self to admins:** `setDoc(/admins/{uid}, { enabled: true })` -> `PERMISSION_DENIED`.
8. **Cross-user project read/write:** User A calling `getDocs(/users/{userB}/projects)` -> `PERMISSION_DENIED`.
9. **Spoofed project owner:** Creating `/users/{uid}/projects/p1` with `ownerId: otherUid` -> `PERMISSION_DENIED`.
10. **Orphan chunk injection:** Writing `/users/{uid}/projects/missing/content/chunk_0` without parent project -> `PERMISSION_DENIED`.
11. **Oversized chunk / payload bloat:** Writing chunk `data` > 900,000 bytes or `htmlChunkCount` > 12 -> `PERMISSION_DENIED`.
12. **Unlisted collection access:** Reading/writing `/arbitrary/doc` -> `PERMISSION_DENIED`.
