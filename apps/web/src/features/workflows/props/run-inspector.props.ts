import type { WorkflowExecutionStatus } from '@genfeedai/contracts';
import type { CollectionOverflowAction } from '@genfeedai/props/ui/collection/collection.props';
import type { ExecutionResult } from '@/features/workflows/services/workflow-api';
import type { WorkflowActionContext } from '@/features/workflows/services/workflow-api.types';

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
  /** Prices a run that starts with these inputs. Needs `workflowId`. */
  inputValues?: Record<string, unknown>;
  name: string;
  /** Prices only these steps. Needs `inputValues`. */
  nodeIds?: string[];
  /** The run was turned down, or there are not enough credits for it. */
  onCancel?: () => void;
  onConfirm: () => void | Promise<void>;
  /** Prices the inputs of this saved run. Needs `workflowId`. */
  runId?: string;
  /** How many times the workflow runs on this one answer. One by default. */
  runs?: number;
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

export interface RunFactLineProps extends RunSectionProps {
  /** The way back to the workflow, on the run's own page. */
  workflowLink?: { href: string; label: string };
}

export interface RunApprovalProps extends RunSectionProps {
  /** The conversation the decision is made from, when there is one. */
  actionContext?: WorkflowActionContext;
  onDecided?: VoidFunction;
}

/** What a run's status is read from, in a list or on its own page. */
export interface RunStatusSource {
  metadata?: Record<string, unknown>;
  status: WorkflowExecutionStatus;
}

export interface RunStatusBadgeProps {
  isAwaitingApproval: boolean;
  status: WorkflowExecutionStatus;
}

export interface RunFailureProps extends RunSectionProps {
  isResumable: boolean;
}
