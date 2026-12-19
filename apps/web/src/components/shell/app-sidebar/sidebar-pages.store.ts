import { useSyncExternalStore } from 'react';

/**
 * Which pages stay in the sidebar, as this device's changes to the defaults.
 * A UI preference with no account data in it, so it outlives a sign-out.
 */
const STORAGE_KEY = 'genfeed:sidebar:pages';

type KeptPages = Readonly<Record<string, boolean>>;

const DEFAULT_KEPT_PAGES: KeptPages = {
  analytics: true,
  library: true,
  publishing: true,
};

const listeners = new Set<() => void>();
let keptPages: KeptPages | null = null;

function readStoredPages(): KeptPages {
  try {
    const stored: unknown = JSON.parse(
      window.localStorage.getItem(STORAGE_KEY) ?? '{}',
    );
    if (!stored || typeof stored !== 'object') return DEFAULT_KEPT_PAGES;
    const overrides = Object.entries(stored).filter(
      (entry): entry is [string, boolean] => typeof entry[1] === 'boolean',
    );
    return { ...DEFAULT_KEPT_PAGES, ...Object.fromEntries(overrides) };
  } catch {
    // Blocked or damaged storage: the defaults still give a working sidebar.
    return DEFAULT_KEPT_PAGES;
  }
}

function getKeptPages(): KeptPages {
  keptPages ??= readStoredPages();
  return keptPages;
}

function emit(): void {
  for (const listener of listeners) listener();
}

function handleStorage(event: StorageEvent): void {
  if (event.key !== null && event.key !== STORAGE_KEY) return;
  keptPages = null;
  emit();
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) window.addEventListener('storage', handleStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      window.removeEventListener('storage', handleStorage);
      keptPages = null;
    }
  };
}

export function setSidebarPageKept(pageId: string, isKept: boolean): void {
  const next = { ...getKeptPages(), [pageId]: isKept };
  keptPages = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Blocked storage: the choice lasts for this visit.
  }
  emit();
}

export function useSidebarKeptPages(): KeptPages {
  return useSyncExternalStore(
    subscribe,
    getKeptPages,
    () => DEFAULT_KEPT_PAGES,
  );
}
