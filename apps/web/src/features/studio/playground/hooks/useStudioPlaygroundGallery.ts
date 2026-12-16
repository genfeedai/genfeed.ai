'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { IngredientStatus } from '@genfeedai/contracts';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { updateCachedQueries } from '@hooks/auth/update-cached-queries/update-cached-queries';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import {
  isViewerQueryKey,
  useAuthedQuery,
} from '@hooks/auth/use-authed-query/use-authed-query';
import { IngredientsService } from '@services/content/ingredients.service';
import { EnvironmentService } from '@services/core/environment.service';
import { logger } from '@services/core/logger.service';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useRef, useState } from 'react';
import type { StudioPlaygroundJob } from '@/features/studio/playground/types';
import {
  isAwaitingBrandedCopy,
  STUDIO_BRAND_LAYER_POLL_MS,
} from '@/features/studio/playground/utils/studio-brand-layer';
import { toStudioPlaygroundJob } from '@/features/studio/playground/utils/studio-playground-asset';
import type { StudioPlaygroundFilter } from '@/features/studio/playground/utils/studio-playground-gallery';
import { loadStudioGalleryIngredients } from '@/features/studio/playground/utils/studio-playground-gallery';

const EMPTY_JOBS: readonly StudioPlaygroundJob[] = [];

export interface UseStudioPlaygroundGalleryParams {
  brandId: string;
  filter: StudioPlaygroundFilter;
  /** Receives the jobs of every completed read, never of a superseded one. */
  onRead?: (brandId: string, jobs: readonly StudioPlaygroundJob[]) => void;
}

export interface UseStudioPlaygroundGalleryReturn {
  galleryError: 'load' | 'refresh' | null;
  isLoadingGallery: boolean;
  refresh: () => Promise<void>;
  updateAsset: (
    id: string,
    changes: Partial<Pick<IIngredient, 'status' | 'isFavorite'>> | null,
  ) => Promise<void>;
  storedJobs: readonly StudioPlaygroundJob[];
}

/**
 * The Studio generation history for one brand and filter. It is cached per
 * organization, brand, filter, session and API, so reopening Studio paints the
 * last history at once and refreshes it in the background; another scope
 * never sees it, and a superseded read is cancelled. `isLoadingGallery` is
 * true for the first read and for an asked-for refresh, never for the quiet
 * background one.
 */
export function useStudioPlaygroundGallery({
  brandId,
  filter,
  onRead,
}: UseStudioPlaygroundGalleryParams): UseStudioPlaygroundGalleryReturn {
  const { organizationId } = useBrand();
  const { sessionId, userId, orgId } = useAuthIdentity();
  const client = useQueryClient();
  const apiEndpoint = EnvironmentService.apiEndpoint;
  const scopeKey = JSON.stringify([
    organizationId ?? null,
    brandId,
    filter,
    sessionId ?? null,
    apiEndpoint,
  ]);

  const galleryQuery = useAuthedQuery<
    IngredientsService,
    StudioPlaygroundJob[]
  >({
    enabled: Boolean(brandId),
    // Cache edits already preserve the identity of unchanged jobs, including
    // jobs shifted to a different index by a delete.
    structuralSharing: false,
    queryFn: async (service, signal) => {
      // A read superseded while it waited for its token never reaches the API.
      signal.throwIfAborted();
      try {
        const ingredients = await loadStudioGalleryIngredients(
          service,
          brandId,
          filter,
          signal,
        );
        const readJobs = ingredients
          .map(toStudioPlaygroundJob)
          .filter((job): job is StudioPlaygroundJob => job !== null)
          .toSorted((left, right) => right.createdAt - left.createdAt);
        if (!signal.aborted) onRead?.(brandId, readJobs);
        return readJobs;
      } catch (error) {
        if (!signal.aborted) {
          logger.error('Failed to load Studio generation history', error);
        }
        throw error;
      }
    },
    queryKey: [
      'studio-playground-gallery',
      organizationId ?? null,
      brandId,
      filter,
      sessionId ?? null,
      apiEndpoint,
    ],
    // The copy with the logo or headline lands seconds after its clean picture.
    refetchInterval: ({ state }) =>
      state.data?.some((job) => isAwaitingBrandedCopy(job, Date.now()))
        ? STUDIO_BRAND_LAYER_POLL_MS
        : false,
    // A failed read shows the "couldn't load" alert with its own Retry at
    // once; a silent automatic retry would hold the history on loading.
    retry: false,
    service: (token: string) => IngredientsService.getInstance(token),
  });

  // An asked-for refresh shows its progress; it belongs to the scope it was
  // asked in, so a later scope never inherits it.
  const [refreshingScope, setRefreshingScope] = useState<string | null>(null);
  const currentScopeRef = useRef(scopeKey);
  currentScopeRef.current = scopeKey;
  const { refetch } = galleryQuery;
  const refresh = useCallback(async () => {
    // A refresh captured under an earlier scope never restarts the current read.
    if (!brandId || currentScopeRef.current !== scopeKey) return;
    setRefreshingScope(scopeKey);
    try {
      await refetch();
    } finally {
      setRefreshingScope((current) => (current === scopeKey ? null : current));
    }
  }, [brandId, refetch, scopeKey]);

  // The same asset can be cached in All and in its category. Restrict writes
  // to the original viewer, session, API and brand, even after a scope switch.
  const updateAsset = useCallback<
    UseStudioPlaygroundGalleryReturn['updateAsset']
  >(
    async (id, changes) => {
      if (!brandId) return;
      await updateCachedQueries<StudioPlaygroundJob[]>(
        client,
        {
          queryKey: [
            'studio-playground-gallery',
            organizationId ?? null,
            brandId,
          ],
          predicate: ({ queryKey }) =>
            queryKey[4] === (sessionId ?? null) &&
            queryKey[5] === apiEndpoint &&
            isViewerQueryKey(queryKey, userId, orgId),
        },
        (jobs) =>
          jobs.flatMap((job) => {
            if (job.id !== id && job.ingredientId !== id) return [job];
            if (
              !changes ||
              changes.status === IngredientStatus.ARCHIVED ||
              changes.status === IngredientStatus.REJECTED
            )
              return [];
            return job.ingredient
              ? [{ ...job, ingredient: { ...job.ingredient, ...changes } }]
              : [job];
          }),
      );
    },
    [brandId, client, organizationId, orgId, sessionId, userId],
  );

  if (!brandId) {
    return {
      galleryError: null,
      isLoadingGallery: false,
      refresh,
      updateAsset,
      storedJobs: EMPTY_JOBS,
    };
  }

  const jobs = galleryQuery.data;
  const isRefreshing = refreshingScope === scopeKey;
  // A retry after a failed first read starts without an error; the failure
  // stays on screen until a read succeeds.
  const hasFailed =
    galleryQuery.error !== null ||
    (galleryQuery.isFetching &&
      galleryQuery.errorUpdatedAt > galleryQuery.dataUpdatedAt);
  return {
    galleryError: hasFailed ? (jobs ? 'refresh' : 'load') : null,
    isLoadingGallery:
      jobs === undefined
        ? galleryQuery.isPending || galleryQuery.isFetching
        : galleryQuery.isFetching && isRefreshing,
    refresh,
    updateAsset,
    storedJobs: jobs ?? EMPTY_JOBS,
  };
}
