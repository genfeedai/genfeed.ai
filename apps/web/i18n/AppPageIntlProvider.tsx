'use client';

import { DEFAULT_LOCALE, PSEUDO_LOCALE } from '@genfeedai/contracts/constants';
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
import { fillFromEnglish, mergeMessageTrees } from './message-tree';
import { pseudoLocalizeMessages } from './pseudo';

/**
 * The page scope is English source. A language with a pack keeps the pack's
 * translation of every key the scope carries and falls back to English for
 * the rest, so a route never shows English over a translated catalog.
 */
function localizePages(
  pages: IntlMessageTree,
  inherited: IntlMessageTree,
  locale: string,
): IntlMessageTree {
  if (locale === PSEUDO_LOCALE) {
    return pseudoLocalizeMessages(pages);
  }
  if (locale === DEFAULT_LOCALE) {
    return pages;
  }
  const localized = inherited.pages;
  return fillFromEnglish(
    pages,
    typeof localized === 'object' && localized !== null ? localized : {},
  );
}

export default function AppPageIntlProvider({
  children,
  pages,
}: PageIntlProviderProps) {
  const inherited = useMessages();
  const locale = useLocale();
  const timeZone = useTimeZone();
  const messages = useMemo(
    () =>
      mergeMessageTrees(inherited, {
        pages: localizePages(pages, inherited, locale),
      }),
    [inherited, locale, pages],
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
