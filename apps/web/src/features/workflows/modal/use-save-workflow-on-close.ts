'use client';

import { WORKFLOW_CANVAS_MODAL_PARAM } from '@genfeedai/contracts/constants';
import { useWorkflowStore } from '@genfeedai/workflows/ui/stores';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { type RefCallback, useCallback, useRef } from 'react';
import {
  createWorkflowApiService,
  type WorkflowApiService,
} from '@/features/workflows/services/workflow-api';
import { useCloudWorkflowStore } from '@/features/workflows/stores/cloud-workflow-store';
import { resolveWorkflowSurfaceRoute } from '@/features/workflows/workspace/workflow-surface-routing';

/** Whether another canvas took over the shared stores after this one closed. */
function isCanvasOpen(): boolean {
  const { pathname, search } = window.location;
  const params = new URLSearchParams(search);

  return (
    params.has(WORKFLOW_CANVAS_MODAL_PARAM) ||
    resolveWorkflowSurfaceRoute(pathname, params).isGraphCanvas
  );
}

async function saveClosedWorkflow(
  workflowId: string,
  getService: () => Promise<WorkflowApiService>,
): Promise<void> {
  const { isDirty, isSaving } = useWorkflowStore.getState();
  const { sessionEpoch, workflowId: openWorkflowId } =
    useCloudWorkflowStore.getState();
  if (openWorkflowId !== workflowId || (!isDirty && !isSaving)) {
    return;
  }

  const isSameSession = () =>
    useCloudWorkflowStore.getState().sessionEpoch === sessionEpoch;

  try {
    const service = await getService();
    if (!isSameSession()) {
      return;
    }
    await useCloudWorkflowStore.getState().saveToCloud(service);
    // Let go of the saved copy, so the next canvas reads what the agent may
    // have changed since instead of adopting this one.
    if (isSameSession() && !isCanvasOpen()) {
      useCloudWorkflowStore.getState().resetCloudState();
    }
  } catch (error) {
    if (!isSameSession()) {
      return;
    }
    logger.error('Workflow save on close failed', { error });
    NotificationsService.getInstance().error(
      getJsonApiErrorMessage(error, 'Could not save workflow'),
    );
  }
}

/**
 * Closing the canvas cancels the pending auto-save, and nobody is sent back to
 * an editor that would pick the edits up. Save them on the way out, however
 * the modal closed (button, Escape, Back): put the returned ref on the
 * canvas's wrapper, and its cleanup runs when the canvas leaves the page.
 */
export function useSaveWorkflowOnClose(
  workflowId: string,
): RefCallback<HTMLElement> {
  const getService = useAuthedService(createWorkflowApiService);
  const getServiceRef = useRef(getService);
  getServiceRef.current = getService;

  return useCallback(
    () => () => {
      void saveClosedWorkflow(workflowId, () => getServiceRef.current());
    },
    [workflowId],
  );
}
