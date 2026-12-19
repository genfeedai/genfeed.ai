'use client';

import type { WorkflowUIRunRequest } from '@genfeedai/workflows/ui';
import { useWorkflowStore } from '@genfeedai/workflows/ui/stores';
import { useCallback } from 'react';
import { useConfirmWorkflowRun } from '@/features/workflows/hooks/use-confirm-workflow-run';

/**
 * Asks before the workflow open in the editor runs, and answers whether it may.
 */
export function useWorkflowRunQuestion() {
  const confirmRun = useConfirmWorkflowRun();

  return useCallback(
    (request: WorkflowUIRunRequest): Promise<boolean> =>
      new Promise((resolve, reject) => {
        confirmRun({
          ...request,
          name: useWorkflowStore.getState().workflowName,
          onCancel: () => resolve(false),
          onConfirm: () => resolve(true),
        }).catch(reject);
      }),
    [confirmRun],
  );
}
