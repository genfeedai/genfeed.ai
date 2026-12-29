'use client';

import { isTerminalWorkflowExecutionStatus } from '@genfeedai/contracts';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useMemo } from 'react';
import type { RunOutputsState } from '@/features/workflows/props/run-detail.props';
import type { ExecutionResult } from '@/features/workflows/services/workflow-api';
import { createWorkflowApiService } from '@/features/workflows/services/workflow-api';
import { useIngredientLookup } from '@/hooks/media/use-ingredients-by-id';

const ACTIVE_OUTPUTS_REFRESH_MS = 5_000;

/** The media a run made, refreshed while the run is active. */
export function useRunOutputs(execution: ExecutionResult): RunOutputsState {
  const isActive = !isTerminalWorkflowExecutionStatus(execution.status);
  const { data: outputs, isError } = useAuthedQuery({
    queryFn: (service) => service.listExecutionOutputs(execution.id),
    // The status is part of the key, so a run that just ended reads the
    // media its last step saved.
    queryKey: ['workflow-execution', execution.id, 'outputs', execution.status],
    refetchInterval: isActive ? ACTIVE_OUTPUTS_REFRESH_MS : false,
    service: createWorkflowApiService,
  });
  const ids = useMemo(
    () =>
      (outputs ?? []).flatMap((output) => (output.isDeleted ? [] : output.id)),
    [outputs],
  );
  const { ingredients, isLoading } = useIngredientLookup(ids);

  return {
    ingredients,
    isError: isError && !outputs,
    isLoadingMedia: isLoading,
    outputs,
  };
}
