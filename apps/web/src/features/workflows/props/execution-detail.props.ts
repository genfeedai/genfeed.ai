import type { WorkflowNodeAccounting } from '@genfeedai/contracts/interfaces';
import type { ReactNode } from 'react';
import type { RunStepResultProps } from '@/features/workflows/props/run-detail.props';

export interface ExecutionDetailPageProps {
  executionId: string;
}

export interface ExecutionDetailFrameProps {
  children: ReactNode;
  controls?: ReactNode;
  label?: string;
}

export interface ExecutionFailureNoticeProps {
  completedSteps: number;
  isResumable: boolean;
  /** What went wrong, in plain words. Never the raw engine error. */
  message: string;
  /** Name of the step the run stopped at, when the run recorded one. */
  stepName: string | null;
}

export interface ExecutionStepRowProps extends RunStepResultProps {
  accounting?: WorkflowNodeAccounting;
  /** The run waits for a person to decide on this step. */
  isAwaitingApproval: boolean;
}

export interface ExecutionStepLabel {
  title: string;
  /** What the step does; null when the title already says it. */
  typeLabel: string | null;
}
