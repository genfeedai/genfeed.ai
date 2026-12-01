'use client';

import { usePathname } from 'next/navigation';
import { createContext, type ReactNode, useContext } from 'react';
import {
  DEFAULT_MARKETING_LOCALE,
  isLocalizedMarketingLocale,
  type MarketingLocale,
} from './marketing-locales';

const MarketingLocaleContext = createContext<MarketingLocale | null>(null);

export function MarketingLocaleProvider({
  children,
  locale,
}: {
  children: ReactNode;
  locale: MarketingLocale;
}) {
  return (
    <MarketingLocaleContext.Provider value={locale}>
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

  return fromProvider ?? localeFromPathname(pathname);
}
