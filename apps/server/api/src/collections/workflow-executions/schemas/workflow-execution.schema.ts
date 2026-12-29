import type { WorkflowNodeResultStatus } from '@genfeedai/contracts';
import type { WorkflowAccounting } from '@genfeedai/contracts/interfaces';
import type { WorkflowExecution as PrismaWorkflowExecution } from '@genfeedai/prisma';

export type WorkflowNodeResult = {
  nodeId: string;
  nodeType: string;
  status: WorkflowNodeResultStatus;
  input?: Record<string, unknown>;
  output?: Record<string, unknown>;
  error?: string;
  startedAt?: Date;
  completedAt?: Date;
  progress?: number;
  retryCount?: number;
  creditsUsed?: number;
  [key: string]: unknown;
};

export interface WorkflowExecutionDocument
  extends Omit<
    PrismaWorkflowExecution,
    'creditsUsed' | 'durationMs' | 'failedNodeId' | 'progress' | 'result'
  > {
  accounting?: WorkflowAccounting | null;
  inputValues?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  nodeResults: WorkflowNodeResult[];
  progress?: number;
  failedNodeId?: string | null;
  isResumable?: boolean;
  creditsUsed?: number;
  durationMs?: number;
  /** The asset a list shows for the run. Only lists read it. */
  outputPreview?: { category: string; id: string } | null;
  result?: Record<string, unknown> | null;
  [key: string]: unknown;
}
