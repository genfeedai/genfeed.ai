'use client';

import type { AppLocale } from '@genfeedai/contracts/constants';
import { useViewerTimeZone } from '@genfeedai/hooks/ui/use-viewer-time-zone/use-viewer-time-zone';
import { NextIntlClientProvider } from 'next-intl';
import { type ReactNode, useMemo } from 'react';
import { loadClientMessages } from './client-messages';
import { LocaleScope } from './locale-scope';
import { usePickedLocale, useRememberedLocale } from './locale-store';
import { useLocaleIntl } from './use-locale-intl';

interface AppIntlProviderProps {
  children: ReactNode;
  /** The language the server renders. The viewer's own choice applies after load. */
  locale: AppLocale;
}

/**
 * Dates format in the viewer's own time zone. The root layout stays
 * request-free, so the server cannot know that zone: server HTML and the
 * hydrating render share a fixed zone and the viewer's zone applies right
 * after hydration (see `useViewerTimeZone`).
 *
 * The language follows the same rule. Server HTML and the hydrating render use
 * the server's language; the language this tab picked, or this browser
 * remembered, applies right after, once its pack has loaded, so a language
 * never renders half in one and half in another. The signed-in account's
 * language is applied further down by `AccountLocaleScope`.
 */
export default function AppIntlProvider({
  children,
  locale: serverLocale,
}: AppIntlProviderProps) {
  const picked = usePickedLocale();
  const remembered = useRememberedLocale();
  const timeZone = useViewerTimeZone();
  const intl = useLocaleIntl(picked ?? remembered ?? serverLocale);
  const serverIntl = useMemo(
    () => ({
      locale: serverLocale,
      messages: loadClientMessages(serverLocale),
    }),
    [serverLocale],
  );
  const active = intl ?? serverIntl;

  return (
    <LocaleScope locale={active.locale}>
      <NextIntlClientProvider
        locale={active.locale}
        messages={active.messages}
        timeZone={timeZone}
      >
        {children}
      </NextIntlClientProvider>
    </LocaleScope>
  );
}
