import type {
  AgentFailureReason,
  WorkflowExecutionStatus,
  WorkflowExecutionTrigger,
} from '../..';
import type { IAgentFailure } from '../ai/agent-failure.interface';
import type { WorkflowAccounting } from '../billing/workflow-accounting.interface';

export interface IWorkflowExecutionNodeResult {
  actionId?: string;
  completedAt?: string;
  creditsUsed?: number;
  durationMs?: number;
  error?: string;
  nodeId: string;
  output?: Record<string, unknown>;
  startedAt?: string;
  status: WorkflowExecutionStatus;
}

export interface IWorkflowExecution {
  accounting?: WorkflowAccounting | null;
  failureReason?: AgentFailureReason | null;
  failure?: IAgentFailure | null;
  /** Set when a platform admin marked this failed run as handled. */
  failureResolvedAt?: string | null;
  failureResolvedBy?: string | null;
  completedAt?: string;
  createdAt: string;
  /** Absent on rows the API never recorded credits for; treat as zero. */
  creditsUsed?: number;
  durationMs?: number;
  error?: string;
  failedNodeId?: string;
  id: string;
  inputValues: Record<string, unknown>;
  /** Only the run detail endpoint reports this. */
  isResumable?: boolean;
  metadata?: Record<string, unknown>;
  nodeResults: IWorkflowExecutionNodeResult[];
  organization?: {
    id: string;
    label: string;
  };
  organizationId: string;
  /** The asset the run made last. Only lists report this. */
  outputPreview?: { category: string; id: string } | null;
  progress: number;
  result?: Record<string, unknown>;
  startedAt?: string;
  status: WorkflowExecutionStatus;
  trigger: WorkflowExecutionTrigger;
  updatedAt: string;
  userId: string;
  workflow?: {
    description?: string;
    id: string;
    label: string;
  };
  workflowId: string;
}

export interface WorkflowExecutionLabelSource {
  workflow?: { label?: string | null } | string | null;
  workflowId?: string;
  metadata?: Record<string, unknown> | null;
  result?: Record<string, unknown> | null;
}
