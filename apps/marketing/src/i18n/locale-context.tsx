'use client';

import { usePathname } from 'next/navigation';
import { createContext, type ReactNode, useContext } from 'react';
import { CHROME_COPY_EN } from './copy/chrome.en';
import type { ChromeCopy } from './copy/chrome-types';
import {
  DEFAULT_MARKETING_LOCALE,
  isLocalizedMarketingLocale,
  type MarketingLocale,
} from './marketing-locales';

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
  return (
    <MarketingLocaleContext.Provider value={{ chrome, locale }}>
      {children}
    </MarketingLocaleContext.Provider>
  );
}

/** The language a visitor's URL puts them in, from its first segment. */
function localeFromPathname(pathname: string | null): MarketingLocale {
  const first = pathname?.split('/')[1];
  return isLocalizedMarketingLocale(first) ? first : DEFAULT_MARKETING_LOCALE;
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

  return fromProvider?.locale ?? localeFromPathname(pathname);
}

/** The top bar and footer words of the page being rendered; English outside a translated page. */
export function useChromeCopy(): ChromeCopy {
  return useContext(MarketingLocaleContext)?.chrome ?? CHROME_COPY_EN;
}
