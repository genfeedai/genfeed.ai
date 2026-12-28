'use client';

import type { AdMultiplierRun } from '@genfeedai/contracts/api-types/contracts/ad-multiplier-run.contract';
import { AdMultiplierRunsService } from '@genfeedai/services/content/ad-multiplier-runs.service';
import { logger } from '@genfeedai/services/core/logger.service';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef } from 'react';
import { isAdMultiplierRunLive } from '@/features/ad-multiplier/ad-multiplier.util';
import { dispatchLibraryAssetsRefresh } from '@/features/ingredients/hooks/library-assets-refresh';

const LIVE_REFRESH_MS = 8_000;
const NO_RUNS: AdMultiplierRun[] = [];

async function readRuns(
  service: AdMultiplierRunsService,
  brandId: string,
  sourceVideoId: string,
  signal: AbortSignal,
): Promise<AdMultiplierRun[]> {
  const runs = await service.list(brandId, sourceVideoId, signal);
  const current = await Promise.all(
    runs.map(async (run) => {
      if (!isAdMultiplierRunLive(run)) return run;
      try {
        return await service.reconcile(brandId, run.id);
      } catch (error) {
        // The stored run is still true, only older; the next look tries again.
        logger.error('Ad versions could not be refreshed', error);
        return run;
      }
    }),
  );
  return current.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Every run made from one video, newest first, followed while it is live. */
export function useAdMultiplierRuns(
  brandId: string,
  sourceVideoId: string,
): {
  hasError: boolean;
  isLoading: boolean;
  refresh: () => Promise<unknown>;
  runs: AdMultiplierRun[];
} {
  const queryClient = useQueryClient();
  const query = useAuthedQuery({
    queryFn: (service, signal) =>
      readRuns(service, brandId, sourceVideoId, signal),
    queryKey: ['ad-multiplier-runs', brandId, sourceVideoId],
    refetchInterval: ({ state }) =>
      state.data?.some(isAdMultiplierRunLive) ? LIVE_REFRESH_MS : false,
    service: (token: string) => AdMultiplierRunsService.getInstance(token),
    staleTime: 0,
  });
  const runs = query.data ?? NO_RUNS;

  const readyCount = query.data
    ? runs
        .flatMap((run) => run.versions)
        .filter(({ state }) => state === 'ready').length
    : undefined;
  const seenReadyRef = useRef<number | undefined>(undefined);
  // use-effect-audit: ignore tells the Library, outside this tree, that new videos exist
  useEffect(() => {
    if (readyCount === undefined) return;
    const seen = seenReadyRef.current;
    seenReadyRef.current = readyCount;
    if (seen === undefined || readyCount <= seen) return;
    dispatchLibraryAssetsRefresh({ isListRefresh: true });
    void queryClient.invalidateQueries({ queryKey: ['ingredient-lineage'] });
  }, [queryClient, readyCount]);

  const refresh = useCallback(
    () =>
      queryClient.invalidateQueries({
        queryKey: ['ad-multiplier-runs', brandId, sourceVideoId],
      }),
    [brandId, queryClient, sourceVideoId],
  );

  return {
    hasError: query.isError && !query.data,
    isLoading: query.isLoading,
    refresh,
    runs,
  };
}
