'use client';

import { useCallback, useMemo, useState } from 'react';
import type { StudioPlaygroundJob } from '@/features/studio/playground/types';
import { filterStudioPlaygroundJobs } from '@/features/studio/playground/utils/studio-playground-asset';
import type { StudioPlaygroundFilter } from '@/features/studio/props/studio-playground.props';

type StudioResultsSort = 'newest' | 'oldest';

export interface UseStudioResultsFiltersReturn {
  clearFilters: () => void;
  resultSort: StudioResultsSort;
  resultType: StudioPlaygroundFilter;
  setResultSort: (sort: StudioResultsSort) => void;
  setResultType: (type: StudioPlaygroundFilter) => void;
  visibleJobs: StudioPlaygroundJob[];
}

/**
 * Type and order filters apply only to results; composer drafts remain independent.
 */
export function useStudioResultsFilters(
  galleryJobs: readonly StudioPlaygroundJob[],
): UseStudioResultsFiltersReturn {
  const [resultType, setResultType] = useState<StudioPlaygroundFilter>('all');
  const [resultSort, setResultSort] = useState<StudioResultsSort>('newest');

  const visibleJobs = useMemo(() => {
    const filtered = filterStudioPlaygroundJobs(galleryJobs, {
      type: resultType,
    });
    return resultSort === 'oldest' ? [...filtered].reverse() : filtered;
  }, [galleryJobs, resultSort, resultType]);

  const clearFilters = useCallback(() => {
    setResultType('all');
    setResultSort('newest');
  }, []);

  return {
    clearFilters,
    resultSort,
    resultType,
    setResultSort,
    setResultType,
    visibleJobs,
  };
}
