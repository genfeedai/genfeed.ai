'use client';

import type { EventPageConfig } from '@genfeedai/contracts/constants';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import { useMemo, useSyncExternalStore } from 'react';
import { packValue } from './christmas-format';
import { createOnceStore } from './christmas-poll-store';
import { trackChristmasPurchase } from './christmas-track';

const getNothing = (): null => null;

export interface ChristmasPurchaseTrackedProps {
  config: EventPageConfig;
  locale: MarketingLocale;
  /** Photos in the paid order; a count that matches no pack sold here is not reported. */
  photoCount: number;
}

/**
 * Tells the ad platforms about a paid order once, when the thank-you page
 * first shows it. It renders only after the order is known to be paid, and
 * reports the pack price the buyer saw, never anything they typed.
 */
export default function ChristmasPurchaseTracked({
  config,
  locale,
  photoCount,
}: ChristmasPurchaseTrackedProps): null {
  const store = useMemo(
    () =>
      createOnceStore(() => {
        const pack = packValue(config, photoCount, locale);
        if (pack) {
          trackChristmasPurchase({ ...pack, locale, photos: photoCount });
        }
      }),
    [config, locale, photoCount],
  );
  useSyncExternalStore(store.subscribe, store.getSnapshot, getNothing);
  return null;
}
