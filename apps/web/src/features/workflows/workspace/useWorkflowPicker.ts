'use client';

import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { logger } from '@services/core/logger.service';
import { type SetStateAction, useCallback, useMemo, useState } from 'react';
import {
  createWorkflowApiService,
  type WorkflowSummary,
} from '@/features/workflows/services/workflow-api';

const WORKFLOW_PICKER_PAGE_SIZE = 12;
const WORKFLOW_PICKER_SORT = 'updatedAt: -1';
const EMPTY_WORKFLOWS: WorkflowSummary[] = [];

interface UseWorkflowPickerOptions {
  /** Organization-level agents can have no brand. Never infer that scope from a missing brand. */
  readonly organizationWide?: boolean;
  readonly activeBrandId?: string | null;
}

/**
 * One server page of authorized workflows, searched on the page.
 *
 * Cached per brand and page, so reopening the picker paints the last list at
 * once and refreshes it in the background. Another brand never sees it, and a
 * brand change starts again at page 1. A failed background refresh keeps the
 * list on screen; the error only replaces it when there is nothing to show.
 */
export function useWorkflowPicker({
  activeBrandId,
  organizationWide = false,
}: UseWorkflowPickerOptions) {
  const brandId = activeBrandId ?? null;
  const scope = brandId || (organizationWide ? 'organization' : null);
  const [pageState, setPageState] = useState({ scope, page: 1 });
  const page = pageState.scope === scope ? pageState.page : 1;
  const setPage = useCallback(
    (next: SetStateAction<number>) => {
      setPageState((current) => {
        const currentPage = current.scope === scope ? current.page : 1;
        return {
          scope,
          page: typeof next === 'function' ? next(currentPage) : next,
        };
      });
    },
    [scope],
  );
  const [search, setSearch] = useState('');

  const workflowsQuery = useAuthedQuery({
    enabled: Boolean(scope),
    queryFn: async (service) => {
      if (!scope) {
        throw new Error('workflow_picker_scope_required');
      }
      try {
        return await service.listPage({
          ...(brandId ? { brandId } : {}),
          limit: WORKFLOW_PICKER_PAGE_SIZE,
          page,
          sort: WORKFLOW_PICKER_SORT,
        });
      } catch (cause) {
        logger.error('Failed to load workflow picker', { cause, page });
        throw cause;
      }
    },
    queryKey: [
      'workflow-picker',
      brandId,
      organizationWide,
      { limit: WORKFLOW_PICKER_PAGE_SIZE, page, sort: WORKFLOW_PICKER_SORT },
    ],
    service: createWorkflowApiService,
  });
  const workflows =
    scope && workflowsQuery.data ? workflowsQuery.data.items : EMPTY_WORKFLOWS;
  // A retry after a failed first read shows the spinner again; a background
  // refresh behind cached rows does not.
  const isLoading =
    Boolean(scope) &&
    !workflowsQuery.data &&
    (workflowsQuery.isPending || workflowsQuery.isFetching);
  const loadError = workflowsQuery.error;
  const error =
    scope && loadError && !workflowsQuery.data
      ? loadError.message || 'Failed to load authorized workflows'
      : null;

  const visibleWorkflows = useMemo(() => {
    const normalizedSearch = search.trim().toLowerCase();

    return workflows.filter((workflow) => {
      if (brandId && workflow.brandId !== brandId) {
        return false;
      }

      if (!normalizedSearch) {
        return true;
      }

      return `${workflow.label} ${workflow.description ?? ''}`
        .toLowerCase()
        .includes(normalizedSearch);
    });
  }, [brandId, search, workflows]);

  const { refetch } = workflowsQuery;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);

  return {
    error,
    hasNextPage: page < (workflowsQuery.data?.pagination.pages ?? 1),
    pages: Math.max(page, workflowsQuery.data?.pagination.pages ?? 1),
    isLoading,
    page,
    retry,
    search,
    setPage,
    setSearch,
    visibleWorkflows,
  };
}
