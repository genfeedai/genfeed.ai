import { useMemo, useSyncExternalStore } from 'react';

/**
 * `next/navigation` over the test's own address bar, so a spec sets a starting
 * address, acts on the page and reads the address that results:
 *
 *   vi.mock('next/navigation', () => import('@app-tests/url-navigation.fake'));
 */
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const go = (path: string) => {
  window.history.replaceState(null, '', path);
  for (const listener of listeners) listener();
};

const router = { push: go, replace: go };

export function useRouter() {
  return router;
}

export function usePathname(): string {
  return useSyncExternalStore(subscribe, () => window.location.pathname);
}

export function useSearchParams(): URLSearchParams {
  const search = useSyncExternalStore(subscribe, () => window.location.search);
  return useMemo(() => new URLSearchParams(search), [search]);
}
