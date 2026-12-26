'use client';

import {
  selectIsDirty,
  selectWorkflowId,
  useWorkflowStore,
} from '@genfeedai/workflows/ui/stores';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import UsageCostNote from '@ui/feedback/usage-cost-note/UsageCostNote';
import {
  createWorkflowApiService,
  type WorkflowApiService,
} from '@/features/workflows/services/workflow-api';

/**
 * Says when a run of the saved workflow takes a large share of what is left, or
 * more than that. The server prices it, so nothing shows while there are unsaved
 * changes, while a new price loads, or when a step has no known price.
 */
export function CloudCreditsIndicator() {
  const isDirty = useWorkflowStore(selectIsDirty);

  // Unmounting on a change cancels a price still loading, so a save asks again.
  return isDirty ? null : <SavedWorkflowPrice />;
}

function SavedWorkflowPrice() {
  const workflowId = useWorkflowStore(selectWorkflowId);
  const { data, isError, isFetching } = useAuthedQuery({
    enabled: Boolean(workflowId),
    queryFn: (service: WorkflowApiService, signal) =>
      service.getCreditsEstimate(workflowId ?? '', { signal }),
    queryKey: ['workflow-credits-estimate', workflowId],
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    service: createWorkflowApiService,
    staleTime: 0,
  });

  if (!workflowId || isFetching || isError || !data?.totalCredits) {
    return null;
  }

  return (
    <UsageCostNote
      credits={data.totalCredits}
      isEstimate={data.estimatedCredits !== undefined}
      remaining={data.availableCredits}
    />
  );
}
