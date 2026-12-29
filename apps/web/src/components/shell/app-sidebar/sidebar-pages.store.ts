import { useSyncExternalStore } from 'react';

type KeptPages = Readonly<Record<string, boolean>>;

const DEFAULT_KEPT_PAGES: KeptPages = {
  analytics: true,
  approvals: true,
  library: true,
  publishing: true,
};
const DEFAULT_PAGE_ORDER: readonly string[] = [];

/**
 * One UI preference of this device. It has no account data in it, so it
 * outlives a sign-out.
 */
function createDevicePreference<Value>(
  storageKey: string,
  fallback: Value,
  parse: (stored: unknown) => Value,
) {
  const listeners = new Set<() => void>();
  let value: Value | null = null;

  const read = (): Value => {
    try {
      const stored = window.localStorage.getItem(storageKey);
      return stored === null ? fallback : parse(JSON.parse(stored));
    } catch {
      // Blocked or damaged storage: the defaults still give a working sidebar.
      return fallback;
    }
  };
  const get = (): Value => {
    value ??= read();
    return value;
  };
  const emit = () => {
    for (const listener of listeners) listener();
  };
  const handleStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== storageKey) return;
    value = null;
    emit();
  };
  const subscribe = (listener: () => void) => {
    if (listeners.size === 0) window.addEventListener('storage', handleStorage);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) {
        window.removeEventListener('storage', handleStorage);
        value = null;
      }
    };
  };

  return {
    get,
    set: (next: Value) => {
      value = next;
      try {
        window.localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // Blocked storage: the choice lasts for this visit.
      }
      emit();
    },
    use: () => useSyncExternalStore(subscribe, get, () => fallback),
    // Size-dependent rows wait for storage rather than painting the wrong layout.
    useClientValue: () =>
      useSyncExternalStore<Value | null>(subscribe, get, () => null),
  };
}

/** Which pages stay in the sidebar, as changes to the defaults. */
const keptPages = createDevicePreference<KeptPages>(
  'genfeed:sidebar:pages',
  DEFAULT_KEPT_PAGES,
  (stored) => {
    if (!stored || typeof stored !== 'object') return DEFAULT_KEPT_PAGES;
    const overrides = Object.entries(stored).filter(
      (entry): entry is [string, boolean] => typeof entry[1] === 'boolean',
    );
    return { ...DEFAULT_KEPT_PAGES, ...Object.fromEntries(overrides) };
  },
);

/** The order the person dragged the pages into; empty until they do. */
const pageOrder = createDevicePreference<readonly string[]>(
  'genfeed:sidebar:order',
  DEFAULT_PAGE_ORDER,
  (stored) =>
    Array.isArray(stored)
      ? stored.filter((id): id is string => typeof id === 'string')
      : DEFAULT_PAGE_ORDER,
);

export function setSidebarPageKept(pageId: string, isKept: boolean): void {
  keptPages.set({ ...keptPages.get(), [pageId]: isKept });
}

/** Pages left out, such as another organization's apps, keep their order last. */
export function setSidebarPageOrder(pageIds: readonly string[]): void {
  pageOrder.set([
    ...pageIds,
    ...pageOrder.get().filter((id) => !pageIds.includes(id)),
  ]);
}

export const useSidebarKeptPages = keptPages.use;
export const useSidebarPageOrder = pageOrder.use;

const threadRowSize = createDevicePreference<'large' | 'compact'>(
  'genfeed:sidebar:thread-row-size',
  'large',
  (stored) => (stored === 'compact' ? 'compact' : 'large'),
);

export const useThreadRowSize = threadRowSize.useClientValue;
export const setThreadRowSize = threadRowSize.set;
