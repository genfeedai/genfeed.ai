export type {
  ExecutableEdge,
  ExecutableNode,
  ExecutableWorkflow,
  ExecutionOptions,
  ExecutionProgressEvent,
  ExecutionStatus,
  NodeExecutionStatus,
  NodeStatusChangeEvent,
  RetryConfig,
  ValidationError,
  ValidationResult,
  ValidationWarning,
  WorkflowLifecycle,
} from '../contracts';
export { DEFAULT_RETRY_CONFIG } from '../contracts';

export interface ExecutionContext {
  workflowId: string;
  workflowVersionId: string;
  runId: string;
  organizationId: string;
  userId: string;
  brandId?: string;
  isCustomerWorkflow?: boolean;
  scheduledFireJobId?: string;
  executionId?: string;
  abortSignal?: AbortSignal;
  videoGenerationLineage?: import('./video-generation-lineage').VideoGenerationLineage;
  videoPilotAcceptance?: import('./video-generation-lineage').VideoGenerationAcceptance;
  evaluateVideoPilot?: import('./video-generation-lineage').EvaluateVideoPilotFn;
}

export interface NodeExecutionResult {
  nodeId: string;
  status: import('../contracts').NodeExecutionStatus;
  output?: unknown;
  error?: string;
  startedAt: Date;
  completedAt?: Date;
  retryCount: number;
  creditsUsed: number;
  videoGenerationLineage?: import('./video-generation-lineage').VideoGenerationLineage;
}

export interface ExecutionRunResult {
  runId: string;
  workflowId: string;
  status: import('../contracts').ExecutionStatus;
  nodeResults: Map<string, NodeExecutionResult>;
  totalCreditsUsed: number;
  startedAt: Date;
  completedAt?: Date;
  error?: string;
}

export interface ExecutionRun {
  runId: string;
  status: import('../contracts').ExecutionStatus;
  executedNodeIds: string[];
  failedNodeId?: string;
  error?: string;
  creditsUsed: number;
  startedAt: Date;
  completedAt?: Date;
  nodeResults: Array<{
    nodeId: string;
    status: import('../contracts').NodeExecutionStatus;
    output?: unknown;
    error?: string;
    startedAt: Date;
    completedAt?: Date;
    retryCount: number;
    creditsUsed: number;
  }>;
}

export interface CreditCostConfig {
  [nodeType: string]: number;
}

export interface CreditEstimate {
  /** `null` when at least one step has no known price. */
  totalCredits: number | null;
  breakdown: Array<{
    nodeId: string;
    nodeType: string;
    credits: number | null;
    /** The price depends on a text that an earlier step still has to write. */
    isEstimate?: boolean;
  }>;
  /** At least one step's price is an estimate, so the total is one too. */
  isEstimate?: boolean;
  hasInsufficientCredits: boolean;
  availableCredits: number;
}
