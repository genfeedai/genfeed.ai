'use client';

import LanguageSuggestionBanner from '@web-components/language/LanguageSuggestionBanner';
import { LANGUAGE_SUGGESTIONS } from '@website-src/i18n/copy/language';
import {
  readStoredLanguage,
  storeLanguage,
  suggestedVersion,
} from '@website-src/i18n/language-preference';
import {
  DEFAULT_MARKETING_LOCALE,
  type LocalizedMarketingLocale,
  type MarketingLocale,
} from '@website-src/i18n/locale-codes';
import { useMarketingLocale } from '@website-src/i18n/locale-context';
import {
  languageVersions,
  splitLocalePath,
} from '@website-src/i18n/locale-pages';
import { usePathname } from 'next/navigation';
import { useState, useSyncExternalStore } from 'react';

interface Suggestion {
  href: string;
  locale: LocalizedMarketingLocale;
}

function subscribeToNothing() {
  return () => {};
}

/**
 * Snapshots are compared by identity, so the same suggestion must come back as
 * the same object between renders.
 */
const suggestionCache = new Map<string, Suggestion>();

function readSuggestion(
  locale: MarketingLocale,
  pathname: string,
): Suggestion | null {
  if (locale !== DEFAULT_MARKETING_LOCALE || readStoredLanguage() !== null) {
    return null;
  }

  const languages = navigator.languages?.length
    ? navigator.languages
    : [navigator.language];
  const version = suggestedVersion(
    languages,
    languageVersions(splitLocalePath(pathname).path),
  );

  if (!version) {
    return null;
  }

  const key = `${version.locale}|${version.href}`;
  const cached = suggestionCache.get(key);
  if (cached) {
    return cached;
  }

  const suggestion = { href: version.href, locale: version.locale };
  suggestionCache.set(key, suggestion);
  return suggestion;
}

/**
 * Offers the page in the browser's language, once. It decides in the browser
 * after the page has loaded, so the page itself stays one cacheable document
 * for everyone, and a crawler, which reads English, never sees it.
 *
 * Nothing is suggested on a translated page, on a page with no translation in
 * the visitor's language, or to a visitor who already chose or dismissed.
 */
export default function LanguageSuggestion() {
  const locale = useMarketingLocale();
  const pathname = usePathname();
  const [, setDismissals] = useState(0);
  // The browser's language and storage exist only in the browser. The server
  // snapshot is empty, so the page renders the same everywhere and the banner
  // appears after hydration.
  const suggestion = useSyncExternalStore(
    subscribeToNothing,
    () => readSuggestion(locale, pathname),
    () => null,
  );

  if (suggestion === null) {
    return null;
  }

  return (
    <LanguageSuggestionBanner
      copy={LANGUAGE_SUGGESTIONS[suggestion.locale]}
      href={suggestion.href}
      locale={suggestion.locale}
      onDismiss={() => {
        storeLanguage(DEFAULT_MARKETING_LOCALE);
        setDismissals((count) => count + 1);
      }}
      onSwitch={() => storeLanguage(suggestion.locale)}
    />
  );
}
