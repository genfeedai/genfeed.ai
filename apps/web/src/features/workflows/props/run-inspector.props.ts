import type { CollectionOverflowAction } from '@genfeedai/props/ui/collection/collection.props';
import type { ExecutionResult } from '@/features/workflows/services/workflow-api';

export type WorkflowRunBusyAction = 'cancel' | 'resume' | 'run-again';

/** Only the actions this run supports right now. */
export interface WorkflowRunActions {
  cancel?: CollectionOverflowAction;
  download?: CollectionOverflowAction;
  openRun?: CollectionOverflowAction;
  openWorkflow?: CollectionOverflowAction;
  resume?: CollectionOverflowAction;
  runAgain?: CollectionOverflowAction;
}

export interface WorkflowRunState {
  actions: WorkflowRunActions;
  busyAction: WorkflowRunBusyAction | null;
  error: Error | null;
  execution: ExecutionResult | null;
  isLoading: boolean;
}

export interface ConfirmWorkflowRunInput {
  name: string;
  onConfirm: () => void | Promise<void>;
  /** Prices the inputs of this saved run. Needs `workflowId`. */
  runId?: string;
  /** Prices the question. Leave out for work without an estimate. */
  workflowId?: string;
}

export interface RunInspectorProps {
  /** Name from the list, shown while the run loads. */
  label: string;
  runId: string;
}

export interface RunSectionProps {
  execution: ExecutionResult;
}

export interface RunFailureProps extends RunSectionProps {
  isResumable: boolean;
}
