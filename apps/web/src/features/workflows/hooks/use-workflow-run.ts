'use client';

import { isTerminalWorkflowExecutionStatus } from '@genfeedai/contracts';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { getJsonApiErrorMember } from '@services/core/json-api-error-message';
import { logger } from '@services/core/logger.service';
import { useState } from 'react';
import { useWorkflowRunActions } from '@/features/workflows/hooks/use-workflow-run-actions';
import type {
  WorkflowRunBusyAction,
  WorkflowRunState,
} from '@/features/workflows/props/run-inspector.props';
import type { ExecutionResult } from '@/features/workflows/services/workflow-api';
import { createWorkflowApiService } from '@/features/workflows/services/workflow-api';

const ACTIVE_RUN_REFRESH_MS = 5_000;
const CHARGE_SETTLE_WINDOW_MS = 60_000;

/**
 * A run is marked finished just before its credits are charged. The window
 * ends the wait for a run whose charge stays unknown.
 */
function isChargeSettling(run: ExecutionResult): boolean {
  const finishedAt = run.completedAt ? Date.parse(run.completedAt) : Number.NaN;
  return (
    (run.accounting?.actualCredits ?? null) === null &&
    Date.now() - finishedAt < CHARGE_SETTLE_WINDOW_MS
  );
}

/**
 * One run with its actions, refreshed while it is active, being changed or
 * waiting for its charge.
 * Cached per run: coming back to a run paints it at once. A 404 resolves to
 * null (not found), not to an error.
 */
export function useWorkflowRun(runId: string): WorkflowRunState {
  const [busyAction, setBusyAction] = useState<WorkflowRunBusyAction | null>(
    null,
  );
  const query = useAuthedQuery({
    enabled: Boolean(runId),
    queryFn: async (service): Promise<ExecutionResult | null> => {
      try {
        return await service.getExecution(runId);
      } catch (err) {
        if (getJsonApiErrorMember(err)?.status === 404) {
          return null;
        }
        logger.error('Failed to load execution details', { err, runId });
        throw err;
      }
    },
    queryKey: ['workflow-execution', runId],
    refetchInterval: ({ state }) => {
      const run = state.data;
      const isChanging =
        run != null &&
        (!isTerminalWorkflowExecutionStatus(run.status) ||
          isChargeSettling(run));
      return busyAction !== null || isChanging ? ACTIVE_RUN_REFRESH_MS : false;
    },
    service: createWorkflowApiService,
  });
  const execution = query.data ?? null;
  const actions = useWorkflowRunActions(execution, setBusyAction);

  return {
    actions,
    busyAction,
    error: query.isError ? query.error : null,
    execution,
    isLoading: Boolean(runId) && query.isPending,
  };
}
