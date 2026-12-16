'use client';

import type { NotificationsService } from '@services/core/notifications.service';
import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';
import type { StudioPlaygroundJob } from '@/features/studio/playground/types';
import { getBrandLayerProblem } from '@/features/studio/playground/utils/studio-brand-layer';

export interface UseStudioBrandLayerNoticeParams {
  brandId: string;
  isLoaded: boolean;
  jobs: readonly StudioPlaygroundJob[];
  notificationsService: Pick<NotificationsService, 'warning'>;
}

/**
 * Says so when a picture arrives without the logo or headline that was asked
 * for. Problems already in the history when a brand opens stay quiet.
 */
export function useStudioBrandLayerNotice({
  brandId,
  isLoaded,
  jobs,
  notificationsService,
}: UseStudioBrandLayerNoticeParams): void {
  const translate = useTranslations('pages.studioPlayground.brandLayer');
  const knownRef = useRef<{ brandId: string; ids: Set<string> } | null>(null);

  // use-effect-audit: ignore raises a toast when polled history reports a new problem
  useEffect(() => {
    if (!isLoaded) return;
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
  }, [brandId, isLoaded, jobs, notificationsService, translate]);
}
