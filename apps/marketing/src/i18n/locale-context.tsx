'use client';

import { usePathname } from 'next/navigation';
import { createContext, type ReactNode, useContext, useMemo } from 'react';
import { CHROME_COPY_EN } from './copy/chrome.en';
import type { ChromeCopy } from './copy/chrome-types';
import type { MarketingLocale } from './locale-codes';
import { splitLocalePath } from './locale-pages';

interface MarketingLocaleValue {
  chrome: ChromeCopy;
  locale: MarketingLocale;
}

const MarketingLocaleContext = createContext<MarketingLocaleValue | null>(null);

/**
 * `chrome` is handed in by the server layout of a translated page, so the
 * words of languages the visitor is not reading never reach the browser.
 */
export function MarketingLocaleProvider({
  children,
  chrome,
  locale,
}: {
  children: ReactNode;
  chrome: ChromeCopy;
  locale: MarketingLocale;
}) {
  const value = useMemo(() => ({ chrome, locale }), [chrome, locale]);

  return (
    <MarketingLocaleContext.Provider value={value}>
      {children}
    </MarketingLocaleContext.Provider>
  );
}

/**
 * The language of the page being rendered. Inside a translated page it comes
 * from the provider; the root layout sits above that provider, so its widgets
 * fall back to the URL, which carries the same answer. Everywhere else it is
 * English.
 */
export function useMarketingLocale(): MarketingLocale {
  const fromProvider = useContext(MarketingLocaleContext);
  const pathname = usePathname();

  return fromProvider?.locale ?? splitLocalePath(pathname).locale;
}

/** The top bar and footer words of the page being rendered; English outside a translated page. */
export function useChromeCopy(): ChromeCopy {
  return useContext(MarketingLocaleContext)?.chrome ?? CHROME_COPY_EN;
}
