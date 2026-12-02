'use client';

import type { AppLocale } from '@genfeedai/contracts/constants';
import { type ReactNode, useMemo } from 'react';
import { AppLocaleContext } from './app-locale';
import { pickLocale } from './locale-store';

interface LocaleScopeProps {
  children: ReactNode;
  locale: AppLocale;
}

/**
 * Sets `<html lang>` from a ref callback, which runs on commit, so keeping the
 * document language in step needs no effect. It renders before the scope's
 * children so a nested scope's marker commits after, and the innermost wins.
 */
function DocumentLanguage({ locale }: { locale: AppLocale }) {
  return (
    <template
      hidden
      ref={() => {
        document.documentElement.lang = locale;
      }}
    />
  );
}

/** Tells the tree which language shows and how to switch it. */
export function LocaleScope({ children, locale }: LocaleScopeProps) {
  const value = useMemo(() => ({ locale, setLocale: pickLocale }), [locale]);

  return (
    <AppLocaleContext.Provider value={value}>
      <DocumentLanguage locale={locale} />
      {children}
    </AppLocaleContext.Provider>
  );
}
