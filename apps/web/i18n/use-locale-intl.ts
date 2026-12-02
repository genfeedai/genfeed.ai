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
 * The language and messages to render for the language a viewer `wanted`.
 * A language with a pack shows only once the pack has loaded, so a screen is
 * never half in one language and half in another; `null` means "not ready,
 * keep what is showing".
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
    // `pages` stays a partial pack: the route scopes that own the English
    // source resolve it key by key (`AppPageIntlProvider`).
    return {
      locale: wanted,
      messages: { ...fillFromEnglish(SHARED_ENGLISH, pack), pages: pack.pages },
    };
  }, [isPackLocale, pack, wanted]);
}
