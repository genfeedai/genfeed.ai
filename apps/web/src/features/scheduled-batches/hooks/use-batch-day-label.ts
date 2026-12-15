'use client';

import type { IScheduledReleaseBatchPost } from '@genfeedai/contracts/interfaces';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback } from 'react';
import {
  formatBatchPostTime,
  UNSCHEDULED_DAY_KEY,
} from '../scheduled-release-batch.helpers';

/** The full name of a batch day ("Monday, 3 August" or "Unscheduled"). */
export function useBatchDayLabel() {
  const translate = useTranslations('pages.publishing.batch');
  const locale = useLocale();
  return useCallback(
    (key: string, dayPosts: readonly IScheduledReleaseBatchPost[]) =>
      key === UNSCHEDULED_DAY_KEY
        ? translate('unscheduled')
        : formatBatchPostTime(dayPosts[0], locale, {
            day: 'numeric',
            month: 'long',
            weekday: 'long',
          }),
    [locale, translate],
  );
}
