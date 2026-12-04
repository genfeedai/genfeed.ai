'use client';

import {
  type AppLocale,
  DEFAULT_LOCALE,
  PSEUDO_LOCALE,
} from '@genfeedai/contracts/constants';
import {
  NextIntlClientProvider,
  useLocale,
  useMessages,
  useTimeZone,
} from 'next-intl';
import { useMemo } from 'react';
import type {
  IntlMessageTree,
  PageIntlProviderProps,
} from '@/props/providers/intl-provider.props';
import { useLocalePages } from './locale-store';
import { fillFromEnglish, mergeMessageTrees } from './message-tree';
import { pseudoLocalizeMessages } from './pseudo';

/**
 * The page scope is English source. A language with a pack lazily loads only
 * the page catalogs this scope carries, keeps every translated key, and falls
 * back to English for the rest so a route never flashes blank or untranslated
 * keys.
 */
function localizePages(
  pages: IntlMessageTree,
  inherited: IntlMessageTree,
  lazyPages: IntlMessageTree | null,
  locale: string,
): IntlMessageTree {
  if (locale === PSEUDO_LOCALE) {
    return pseudoLocalizeMessages(pages);
  }
  if (locale === DEFAULT_LOCALE) {
    return pages;
  }
  const inheritedPages =
    typeof inherited.pages === 'object' && inherited.pages !== null
      ? inherited.pages
      : {};
  const localized = lazyPages
    ? mergeMessageTrees(inheritedPages, lazyPages)
    : inheritedPages;
  return fillFromEnglish(pages, localized);
}

export default function AppPageIntlProvider({
  children,
  pages,
}: PageIntlProviderProps) {
  const inherited = useMessages();
  const locale = useLocale();
  const timeZone = useTimeZone();
  const pageKeys = useMemo(() => Object.keys(pages), [pages]);
  const lazyPages = useLocalePages(locale as AppLocale, pageKeys);
  const messages = useMemo(
    () =>
      mergeMessageTrees(inherited, {
        pages: localizePages(pages, inherited, lazyPages, locale),
      }),
    [inherited, lazyPages, locale, pages],
  );
  return (
    <NextIntlClientProvider
      locale={locale}
      timeZone={timeZone}
      messages={messages}
    >
      {children}
    </NextIntlClientProvider>
  );
}
