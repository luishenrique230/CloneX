import { ClonedPage } from '../types';

const STORAGE_KEY = 'clonerx_saved_pages_v1';
const USER_CACHE_PREFIX = 'clonerx_user_pages_v1_';

export function loadSavedPages(): ClonedPage[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed as ClonedPage[];
  } catch {
    return [];
  }
}

export function persistSavedPages(pages: ClonedPage[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(pages));
  } catch {
    // Ignore storage quota errors silently
  }
}

export function clearLegacySavedPages(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage errors silently
  }
}

export function loadUserCachedPages(uid: string): ClonedPage[] {
  if (!uid) return [];
  try {
    const raw = localStorage.getItem(`${USER_CACHE_PREFIX}${uid}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed as ClonedPage[];
  } catch {
    return [];
  }
}

export function persistUserCachedPages(uid: string, pages: ClonedPage[]): void {
  if (!uid) return;
  try {
    localStorage.setItem(`${USER_CACHE_PREFIX}${uid}`, JSON.stringify(pages));
  } catch {
    // Ignore storage quota errors silently
  }
}

