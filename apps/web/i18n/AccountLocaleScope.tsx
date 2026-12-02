'use client';

import { useCurrentUser } from '@genfeedai/contexts/user/user-context/user-context';
import type { AppLocale } from '@genfeedai/contracts/constants';
import { useViewerTimeZone } from '@genfeedai/hooks/ui/use-viewer-time-zone/use-viewer-time-zone';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { useAppLocale } from './app-locale';
import { LocaleScope } from './locale-scope';
import { isSelectableLocale, usePickedLocale } from './locale-store';
import { useLocaleIntl } from './use-locale-intl';

/**
 * Shows the signed-in account's language. A language picked on this screen
 * still wins, so it stays in place while its save is in flight. Until the
 * account's pack has loaded, the language already showing stays.
 */
export default function AccountLocaleScope({
  children,
}: {
  children: ReactNode;
}) {
  const { currentUser } = useCurrentUser();
  const outer = useAppLocale();
  const picked = usePickedLocale();
  const timeZone = useViewerTimeZone();
  const stored = currentUser?.settings?.locale;
  const account: AppLocale | undefined = isSelectableLocale(stored)
    ? stored
    : undefined;
  const wanted = picked ?? account ?? outer.locale;
  const intl = useLocaleIntl(wanted);

  if (!intl || intl.locale === outer.locale) {
    return <>{children}</>;
  }

  return (
    <LocaleScope locale={intl.locale}>
      <NextIntlClientProvider
        locale={intl.locale}
        messages={intl.messages}
        timeZone={timeZone}
      >
        {children}
      </NextIntlClientProvider>
    </LocaleScope>
  );
}
