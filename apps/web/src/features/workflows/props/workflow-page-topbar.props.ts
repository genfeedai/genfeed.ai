import type { WorkflowLifecycle } from '@genfeedai/workflows/contracts';

export interface WorkflowEditorSectionTopbarProps {
  isRunning: boolean;
  isSaving: boolean;
  /** A new, never-saved workflow with no nodes yet — Run/Publish stay disabled until it has one. */
  isUnsavedEmpty?: boolean;
  lifecycle: WorkflowLifecycle;
  onArchive: () => void;
  onPublish: () => void;
  /** Persists the workflow once its new name is in the editor store. */
  onRename: () => Promise<void> | void;
  onRun: () => void;
  onSchedule?: () => void;
  title: string;
}

export interface WorkflowNewTopbarProps
  extends Omit<
    WorkflowEditorSectionTopbarProps,
    'isUnsavedEmpty' | 'onSchedule'
  > {
  currentWorkflowId: string | null;
}

export interface WorkflowDetailTopbarProps extends WorkflowNewTopbarProps {
  onSchedule: () => void;
}

export interface WorkflowRenameDialogProps {
  onOpenChange: (isOpen: boolean) => void;
  onRename: () => Promise<void> | void;
}
