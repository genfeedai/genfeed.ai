'use client';

import { type AppLocale, DEFAULT_LOCALE } from '@genfeedai/contracts/constants';
import { createContext, useContext } from 'react';

export interface AppLocaleContextValue {
  locale: AppLocale;
  /** Switches the interface language. Saving it on the account is the caller's job. */
  setLocale: (locale: AppLocale) => void;
}

export const AppLocaleContext = createContext<AppLocaleContextValue>({
  locale: DEFAULT_LOCALE,
  setLocale: () => undefined,
});

export function useAppLocale(): AppLocaleContextValue {
  return useContext(AppLocaleContext);
}
