import type { WorkflowLifecycle } from '@genfeedai/workflows/contracts';
import type { ReactNode } from 'react';

export interface WorkflowNewTopbarProps {
  currentWorkflowId: string | null;
  graphChrome: ReactNode;
  isRunning: boolean;
  lifecycle: WorkflowLifecycle;
  onArchive: () => void;
  onPublish: () => void;
  onRun: () => void;
  title: string;
}

export interface WorkflowDetailTopbarProps extends WorkflowNewTopbarProps {
  onSchedule: () => void;
}
