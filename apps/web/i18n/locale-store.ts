'use client';

import {
  type AppLocale,
  getSelectableLocales,
  LOCALE_STORAGE_KEY,
} from '@genfeedai/contracts/constants';
import { useSyncExternalStore } from 'react';
import type { IntlMessageTree } from '../src/props/providers/intl-provider.props';
import { hasLocalePack, loadLocalePack } from './locale-packs';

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
let picked: AppLocale | null = null;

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

/** Starts fetching a pack once. Safe to call during render: it only starts a fetch. */
function requestPack(locale: AppLocale): void {
  if (!hasLocalePack(locale) || packs.has(locale) || packRequests.has(locale)) {
    return;
  }
  packRequests.add(locale);
  void loadLocalePack(locale)
    .then((pack) => {
      if (pack) {
        packs.set(locale, pack);
      }
    })
    .catch(() => undefined)
    .finally(() => {
      packRequests.delete(locale);
      emit();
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
 * The pack for `locale`, or `null` while it loads. Asking for a language that
 * has a pack is what starts its download.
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

/** Test seam: forgets the picked language and every loaded pack. */
export function resetLocaleStore(): void {
  picked = null;
  packs.clear();
  packRequests.clear();
}
