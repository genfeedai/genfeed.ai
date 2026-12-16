'use client';

import type { NotificationsService } from '@services/core/notifications.service';
import { useTranslations } from 'next-intl';
import { useCallback, useRef } from 'react';
import type { StudioPlaygroundJob } from '@/features/studio/playground/types';
import { getBrandLayerProblem } from '@/features/studio/playground/utils/studio-brand-layer';

/**
 * Says so when a picture arrives without the logo or headline that was asked
 * for. Call the result with every history read; problems already there when a
 * brand opens stay quiet.
 */
export function useStudioBrandLayerNotice(
  notificationsService: Pick<NotificationsService, 'warning'>,
): (brandId: string, jobs: readonly StudioPlaygroundJob[]) => void {
  const translate = useTranslations('pages.studioPlayground.brandLayer');
  const knownRef = useRef<{ brandId: string; ids: Set<string> } | null>(null);

  return useCallback(
    (brandId, jobs) => {
      const known = knownRef.current;
      const isFirstRead = known?.brandId !== brandId;
      const ids = isFirstRead ? new Set<string>() : known.ids;
      knownRef.current = { brandId, ids };
      const problems = new Set<'noBrandLogo' | 'renderFailed'>();
      for (const job of jobs) {
        const problem = getBrandLayerProblem(job);
        if (!problem || ids.has(job.id)) continue;
        ids.add(job.id);
        problems.add(
          problem === 'no_brand_logo' ? 'noBrandLogo' : 'renderFailed',
        );
      }
      if (isFirstRead) return;
      // One message per cause, however many pictures of a batch it hit.
      for (const problem of problems)
        notificationsService.warning(translate(problem));
    },
    [notificationsService, translate],
  );
}
