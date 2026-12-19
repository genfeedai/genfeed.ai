'use client';

import {
  AGENT_RESULT_MODAL_PARAM,
  CONNECTORS_MODAL_PARAM,
  SETTINGS_MODAL_PARAM,
  WORKFLOW_CANVAS_MODAL_PARAM,
} from '@genfeedai/contracts/constants';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useMemo } from 'react';

/**
 * The page the URL points at: the same page and query, with
 * `?workflow-canvas=` set to `workflowId`, or removed. One modal at a time, so
 * Settings, Connectors and an open agent result close.
 */
function buildWorkflowCanvasModalHref(
  pathname: string,
  searchString: string,
  workflowId: string | null,
): string {
  const params = new URLSearchParams(searchString);
  if (workflowId) {
    params.delete(AGENT_RESULT_MODAL_PARAM);
    params.delete(CONNECTORS_MODAL_PARAM);
    params.delete(SETTINGS_MODAL_PARAM);
    params.set(WORKFLOW_CANVAS_MODAL_PARAM, workflowId);
  } else {
    params.delete(WORKFLOW_CANVAS_MODAL_PARAM);
  }
  const query = params.toString();

  return query ? `${pathname}?${query}` : pathname;
}

export interface WorkflowCanvasModalState {
  /** The workflow on the canvas, or `null` while closed. */
  workflowId: string | null;
  /** Open from anywhere. A new history entry, so Back closes it. */
  open: (workflowId: string) => void;
  close: () => void;
}

/**
 * The workflow canvas opens over whichever page the person is on and lives in
 * the URL query, like Settings and Connectors. A conversation underneath keeps
 * its place and its state.
 */
export function useWorkflowCanvasModal(): WorkflowCanvasModalState {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const workflowId = searchParams.get(WORKFLOW_CANVAS_MODAL_PARAM) || null;
  const searchString = searchParams.toString();

  const open = useCallback(
    (next: string) =>
      router.push(buildWorkflowCanvasModalHref(pathname, searchString, next), {
        scroll: false,
      }),
    [pathname, router, searchString],
  );
  const close = useCallback(
    () =>
      router.replace(
        buildWorkflowCanvasModalHref(pathname, searchString, null),
        { scroll: false },
      ),
    [pathname, router, searchString],
  );

  return useMemo(
    () => ({ close, open, workflowId }),
    [close, open, workflowId],
  );
}
