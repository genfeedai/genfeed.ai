'use client';

import {
  type AppLocale,
  getSelectableLocales,
  LOCALE_STORAGE_KEY,
} from '@genfeedai/contracts/constants';
import { useMemo, useSyncExternalStore } from 'react';
import type { IntlMessageTree } from '../src/props/providers/intl-provider.props';
import { hasLocalePack, loadLocalePack, loadLocalePage } from './locale-packs';

/**
 * Which language this viewer picked, and the packs that language needs.
 *
 * It is an external store so a language applies with no effect: React reads it
 * after hydration (the server snapshot is always "nothing picked"), so server
 * HTML and the hydrating render agree and the viewer's language follows.
 *
 * - `picked` lives in memory for this tab and wins over everything else, so a
 *   language chosen on screen stays while its save is in flight.
 * - `remembered` is the last language this browser chose, kept in localStorage
 *   for the next visit.
 * - Base packs (`agent`, `common`, `ui`) and per-route page catalogs are cached
 *   separately so switching locale downloads only the shared namespaces first
 *   and fetches each route's page catalog on demand.
 */

const SELECTABLE_LOCALES = getSelectableLocales(
  process.env.NODE_ENV !== 'production',
);

export function isSelectableLocale(value: unknown): value is AppLocale {
  return SELECTABLE_LOCALES.includes(value as AppLocale);
}

type Listener = () => void;

const listeners = new Set<Listener>();
const packs = new Map<AppLocale, IntlMessageTree>();
const packRequests = new Set<AppLocale>();
const pagePacks = new Map<AppLocale, Map<string, IntlMessageTree | null>>();
const pageRequests = new Set<string>();
let picked: AppLocale | null = null;
let storeEpoch = 0;

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  window.addEventListener('storage', listener);

  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

function readRemembered(): AppLocale | null {
  try {
    const stored = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    return isSelectableLocale(stored) ? stored : null;
  } catch {
    return null;
  }
}

function remember(locale: AppLocale): void {
  try {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // Private mode or blocked storage: the account setting still applies.
  }
}

/** Starts fetching a base pack once. Safe to call during render: it only starts a fetch. */
function requestPack(locale: AppLocale): void {
  if (!hasLocalePack(locale) || packs.has(locale) || packRequests.has(locale)) {
    return;
  }
  const epoch = storeEpoch;
  packRequests.add(locale);
  void loadLocalePack(locale)
    .then((pack) => {
      if (epoch !== storeEpoch) {
        return;
      }
      if (pack) {
        packs.set(locale, pack);
      }
    })
    .catch(() => undefined)
    .finally(() => {
      if (epoch !== storeEpoch) {
        return;
      }
      packRequests.delete(locale);
      emit();
    });
}

function getLocalePageCache(
  locale: AppLocale,
): Map<string, IntlMessageTree | null> {
  let cache = pagePacks.get(locale);
  if (!cache) {
    cache = new Map();
    pagePacks.set(locale, cache);
  }
  return cache;
}

/** Starts fetching one page catalog once. Safe to call during render: it only starts a fetch. */
function requestLocalePage(locale: AppLocale, pageKey: string): void {
  if (!hasLocalePack(locale)) {
    return;
  }
  const requestKey = `${locale}:${pageKey}`;
  if (pagePacks.get(locale)?.has(pageKey) || pageRequests.has(requestKey)) {
    return;
  }
  const epoch = storeEpoch;
  pageRequests.add(requestKey);
  let loadedCatalog = false;
  void loadLocalePage(locale, pageKey)
    .then((catalog) => {
      if (epoch !== storeEpoch) {
        return;
      }
      getLocalePageCache(locale).set(pageKey, catalog);
      loadedCatalog = catalog !== null;
    })
    .catch(() => undefined)
    .finally(() => {
      if (epoch !== storeEpoch) {
        return;
      }
      pageRequests.delete(requestKey);
      if (loadedCatalog) {
        emit();
      }
    });
}

/** Switches the interface language and remembers it for the next visit. */
export function pickLocale(locale: AppLocale): void {
  if (!isSelectableLocale(locale)) {
    return;
  }
  picked = locale;
  remember(locale);
  requestPack(locale);
  emit();
}

/** The language picked in this tab, if any. */
export function usePickedLocale(): AppLocale | null {
  return useSyncExternalStore(
    subscribe,
    () => picked,
    () => null,
  );
}

/** The language this browser remembered. Always `null` while hydrating. */
export function useRememberedLocale(): AppLocale | null {
  return useSyncExternalStore(subscribe, readRemembered, () => null);
}

/**
 * The base pack (`agent`, `common`, `ui`) for `locale`, or `null` while it
 * loads. Asking for a language that has a pack is what starts its download.
 */
export function useLocalePack(
  locale: AppLocale | null | undefined,
): IntlMessageTree | null {
  if (locale) {
    requestPack(locale);
  }

  return useSyncExternalStore(
    subscribe,
    () => (locale ? (packs.get(locale) ?? null) : null),
    () => null,
  );
}

/**
 * The loaded translated page catalogs for the requested `pageKeys` in `locale`,
 * or `null` when none of those keys have a loaded translation yet. Subscribes
 * strictly to `pageKeys` so loading another route's page catalog never
 * re-renders unrelated providers.
 */
export function useLocalePages(
  locale: AppLocale | null | undefined,
  pageKeys: readonly string[],
): IntlMessageTree | null {
  const canLoad = Boolean(locale && hasLocalePack(locale));
  if (canLoad && locale) {
    for (const pageKey of pageKeys) {
      requestLocalePage(locale, pageKey);
    }
  }

  const loadedSignature = useSyncExternalStore(
    subscribe,
    () => {
      if (!canLoad || !locale) {
        return '';
      }
      const loaded = pagePacks.get(locale);
      if (!loaded) {
        return '';
      }
      let signature = '';
      for (const pageKey of pageKeys) {
        if (loaded.get(pageKey)) {
          signature += `${pageKey}\0`;
        }
      }
      return signature;
    },
    () => '',
  );

  return useMemo(() => {
    if (!canLoad || !locale || !loadedSignature) {
      return null;
    }
    const loaded = pagePacks.get(locale);
    if (!loaded) {
      return null;
    }
    const resolved: Record<string, IntlMessageTree> = {};
    for (const pageKey of pageKeys) {
      const catalog = loaded.get(pageKey);
      if (catalog) {
        resolved[pageKey] = catalog;
      }
    }
    return resolved;
  }, [canLoad, loadedSignature, locale, pageKeys]);
}

/** Test seam: forgets the picked language and every loaded base and page pack. */
export function resetLocaleStore(): void {
  storeEpoch += 1;
  picked = null;
  packs.clear();
  packRequests.clear();
  pagePacks.clear();
  pageRequests.clear();
}
