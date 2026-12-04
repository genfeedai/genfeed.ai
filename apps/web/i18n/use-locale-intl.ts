'use client';

import type { AppLocale } from '@genfeedai/contracts/constants';
import { useMemo } from 'react';
import type { IntlMessageTree } from '../src/props/providers/intl-provider.props';
import { loadClientMessages } from './client-messages';
import { hasLocalePack } from './locale-packs';
import { useLocalePack } from './locale-store';
import { fillFromEnglish } from './message-tree';

export interface LocaleIntl {
  locale: AppLocale;
  messages: IntlMessageTree;
}

const SHARED_ENGLISH = loadClientMessages('en');

/**
 * The language and shared messages (`agent`, `common`, `ui`) to render for the
 * language a viewer `wanted`. A language with a pack shows only once its base
 * pack has loaded, so a screen is never half in one language and half in
 * another; `null` means "not ready, keep what is showing". Route page catalogs
 * are loaded on demand by `AppPageIntlProvider`.
 */
export function useLocaleIntl(wanted: AppLocale): LocaleIntl | null {
  const pack = useLocalePack(wanted);
  const isPackLocale = hasLocalePack(wanted);

  return useMemo(() => {
    if (!isPackLocale) {
      return { locale: wanted, messages: loadClientMessages(wanted) };
    }
    if (!pack) {
      return null;
    }
    return {
      locale: wanted,
      messages: fillFromEnglish(SHARED_ENGLISH, pack),
    };
  }, [isPackLocale, pack, wanted]);
}
