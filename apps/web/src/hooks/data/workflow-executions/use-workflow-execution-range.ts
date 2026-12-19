'use client';

import { WorkflowExecutionStatus } from '@genfeedai/contracts';
import type { IWorkflowExecution } from '@genfeedai/contracts/interfaces';
import { WorkflowExecutionsService } from '@genfeedai/services/automation/workflow-executions.service';
import { resolveAuthToken } from '@helpers/auth/auth.helper';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { keepPreviousData, useQuery } from '@tanstack/react-query';

/** The most rows the API returns at once. */
const PAGE_SIZE = 100;
/** Enough for a busy month; beyond it the caller says the range is cut short. */
const MAX_PAGES = 10;
const ACTIVE_POLL_MS = 5_000;

export interface UseWorkflowExecutionRangeParams {
  brandId?: string;
  /** Inclusive. */
  from: Date;
  /** Exclusive. */
  to: Date;
}

export interface UseWorkflowExecutionRangeReturn {
  executions: IWorkflowExecution[];
  isError: boolean;
  isLoading: boolean;
  /** The range holds more runs than were loaded; the oldest are missing. */
  isTruncated: boolean;
  refresh: () => Promise<void>;
}

const EMPTY_EXECUTIONS: IWorkflowExecution[] = [];

function isActive(execution: IWorkflowExecution): boolean {
  return (
    execution.status === WorkflowExecutionStatus.PENDING ||
    execution.status === WorkflowExecutionStatus.RUNNING
  );
}

/** Every run created in a date range, newest first, for a calendar. */
export function useWorkflowExecutionRange(
  { brandId, from, to }: UseWorkflowExecutionRangeParams,
  options: { enabled?: boolean } = {},
): UseWorkflowExecutionRangeReturn {
  const { getToken, isLoaded, orgId, userId } = useAuthIdentity();
  const createdFrom = from.toISOString();
  const createdTo = to.toISOString();

  const { data, isError, isPending, refetch } = useQuery({
    enabled: isLoaded && Boolean(userId) && (options.enabled ?? true),
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const token = await resolveAuthToken(getToken);
      if (!token) {
        throw new Error('Authentication is required to load workflow activity');
      }
      const service = WorkflowExecutionsService.getInstance(token);
      // A run created while the pages load shifts the rest by one, so the
      // same row can come back twice.
      const executions = new Map<string, IWorkflowExecution>();
      let totalPages = 1;
      for (let page = 1; page <= Math.min(totalPages, MAX_PAGES); page += 1) {
        const result = await service.list({
          ...(brandId ? { brandId } : {}),
          createdFrom,
          createdTo,
          limit: PAGE_SIZE,
          page,
          sort: 'createdAt: -1',
        });
        for (const execution of result.items) {
          executions.set(execution.id, execution);
        }
        totalPages = result.totalPages;
      }
      return {
        executions: [...executions.values()],
        isTruncated: totalPages > MAX_PAGES,
      };
    },
    queryKey: [
      'workflow-executions',
      userId ?? 'anonymous',
      orgId ?? 'no-org',
      'range',
      { brandId: brandId ?? null, createdFrom, createdTo },
    ],
    refetchInterval: (query) =>
      query.state.data?.executions.some(isActive) ? ACTIVE_POLL_MS : false,
  });

  return {
    executions: data?.executions ?? EMPTY_EXECUTIONS,
    isError,
    isLoading: isPending,
    isTruncated: data?.isTruncated ?? false,
    refresh: async () => {
      await refetch();
    },
  };
}
