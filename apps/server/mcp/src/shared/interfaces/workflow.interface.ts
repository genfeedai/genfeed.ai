import type { McpWorkflowEffect } from '@genfeedai/actions';
import type {
  WorkflowTemplateEstimate,
  WorkflowTemplateInputSummary,
} from '@genfeedai/contracts/constants/workflow-template-summary.constant';

type WorkflowStatus = 'draft' | 'active' | 'paused' | 'completed' | 'failed';

export interface WorkflowCreateParams {
  name: string;
  description?: string;
  templateId?: string;
  edges?: Array<Record<string, unknown>>;
  inputVariables?: Array<Record<string, unknown>>;
  nodes?: Array<Record<string, unknown>>;
  schedule?: {
    type: 'once' | 'daily' | 'weekly' | 'monthly';
    startAt?: string;
    timezone?: string;
  };
}

export interface WorkflowResponse {
  id: string;
  name: string;
  description?: string;
  status: WorkflowStatus;
  createdAt: string;
  updatedAt?: string;
  lastRunAt?: string;
  nextRunAt?: string;
  edgeCount?: number;
  inputVariables?: Array<Record<string, unknown>>;
  isScheduleEnabled?: boolean;
  lifecycle?: string;
  metadata?: Record<string, unknown>;
  nodeCount?: number;
  schedule?: string;
  timezone?: string;
  version?: number;
  versionId?: string;
}

export interface WorkflowListParams {
  status?: WorkflowStatus;
  limit?: number;
  offset?: number;
}

export interface WorkflowScheduleParams {
  enabled: boolean;
  schedule?: string;
  timezone?: string;
}

export interface WorkflowScheduleResponse {
  id: string;
  message?: string;
  enabled?: boolean;
  schedule?: string;
  timezone?: string;
}

export interface WorkflowRunListParams {
  workflowId?: string;
  status?: string;
  trigger?: string;
  limit?: number;
  offset?: number;
}

/** One item of a run over a list. */
interface WorkflowBatchItem {
  error?: string;
  executionId?: string;
  index: number;
  outputAssetId?: string;
  outputCategory?: string;
  status: 'completed' | 'failed' | 'pending' | 'running';
}

/** Where a run over a list stands, item by item, in the order the list was given. */
interface WorkflowBatchResults {
  runId: string;
  doneCount: number;
  failedCount: number;
  itemCount: number;
  items: WorkflowBatchItem[];
  status: string;
}

/** One variation branch of a run. */
interface WorkflowRunVariation {
  assetCategory?: string;
  /** Library asset the variation produced. */
  assetId?: string;
  error?: string;
  status: 'completed' | 'failed' | 'pending' | 'skipped';
  /** One-based, as the workflow declares it. */
  variationIndex: number;
}

/** Every variation a run declares, the skipped ones included. */
interface WorkflowRunVariations {
  available: number;
  runId: string;
  status: string;
  variations: WorkflowRunVariation[];
}

export interface WorkflowReviewDecision {
  nodeId: string;
  approved: boolean;
  threadId?: string;
  expectedContextVersion?: number;
}

export interface WorkflowRunResponse {
  organizationId?: string;
  reviewCosts?: {
    models: string[];
    prompt: string;
    estimatedCredits?: number;
    actualCredits?: number;
    usedCredits?: number;
  };
  /** Library assets a pending review names by id, keyed by that id. */
  reviewAssets?: Record<string, { kind: string; url: string }>;
  /** Set when the run is a run over a list. */
  batch?: WorkflowBatchResults;
  /** Set when the workflow declares variation branches. */
  variations?: WorkflowRunVariations;
  id: string;
  workflowId?: string;
  status?: string;
  trigger?: string;
  nodeResults?: unknown[];
  progress?: number;
  startedAt?: string;
  completedAt?: string;
  durationMs?: number;
  error?: string;
  metadata?: Record<string, unknown>;
  createdAt?: string;
  updatedAt?: string;
}

/**
 * A catalog workflow as an agent reads it before a run: what to fill, what it
 * returns and what one run costs. `id` is the catalog key.
 */
export interface WorkflowTemplate {
  id: string;
  name: string;
  description: string;
  category: string;
  /** What a run does outside the workspace, as the API reads its steps. */
  effect: McpWorkflowEffect;
  estimate: WorkflowTemplateEstimate;
  inputs: WorkflowTemplateInputSummary[];
  /** A step can change what exists. */
  isDestructive: boolean;
  /** A step reaches past the workspace. */
  isOpenWorld: boolean;
  outputs: string[];
  variations: number;
}

/**
 * One entry of the code-owned system workflow catalog (#2223), including
 * per-organization install state resolved by the API.
 */
export interface SystemWorkflowCatalogEntry {
  canonicalId: string;
  label: string;
  description?: string;
  family: string;
  category?: string;
  installable: boolean;
  installed: boolean;
  installedWorkflowId?: string;
  isScheduleEnabled?: boolean;
  schedule?: string;
  timezone?: string;
  version?: number;
}

export interface SystemWorkflowCatalogListParams {
  family?: string;
  includeNonInstallable?: boolean;
  installedOnly?: boolean;
}

export interface SystemWorkflowInstallParams {
  brandId?: string;
  canonicalId: string;
}
