import type { AgentRuntimeState } from '../../enums/agent-runtime-state.enum';
import type { SystemWorkflowDispatchClass } from '../../queue/system-workflow-dispatch-class.constant';

/**
 * Minimal AgentRuntime turn input — campaign (and future non-chat) callers
 * enqueue the hidden agent-turn system workflow.
 */
export interface IAgentRuntimeStartTurnInput {
  agentType?: string;
  autonomyMode?: string;
  brandId?: string | null;
  campaignId?: string;
  creditBudget?: number;
  /**
   * Whether this turn is a direct user-initiated action (`INTERACTIVE`, e.g.
   * `AgentCampaignExecutionService`'s live "start campaign") or an automated
   * dispatch (`BACKGROUND`, e.g. `ContentEngineService`'s due-orchestration /
   * trigger-evaluation sweep) — see #5271. Required so a new caller of
   * `AgentRuntimeService.startTurn` cannot land without an explicit choice.
   */
  dispatchClass: SystemWorkflowDispatchClass;
  label: string;
  metadata?: Record<string, unknown>;
  model?: string;
  objective: string;
  organizationId: string;
  strategyId: string;
  threadId?: string;
  threadTitle?: string;
  trigger?: string;
  userId: string;
}

export interface IAgentRuntimeTurnHandle {
  executionId: string;
  threadId: string;
}

/** One picture or video a thread generated. */
export interface IAgentThreadGeneratedAsset {
  /** Length of a video, when it is known. */
  durationSeconds?: number;
  kind: 'image' | 'video';
  /** A small copy of a picture. Videos have none. */
  thumbnailUrl?: string;
  url: string;
}

/** What a thread generated, for the picture of its list row. */
export interface IAgentThreadGeneratedAssets {
  /** Every picture and video, not only the ones in `latest`. */
  count: number;
  /** The newest ones first, at most four. */
  latest: IAgentThreadGeneratedAsset[];
}

/**
 * Latest-run projection for the cross-thread runs surface (#4062).
 * Not a Prisma row. `id` is the durable run id (`WorkflowExecution.id`
 * when present, otherwise the snapshot `activeRun.runId`).
 */
export interface IAgentRunProjection {
  brandId?: string | null;
  brandLabel?: string | null;
  decisionHref?: string | null;
  id: string;
  inputRequestId?: string | null;
  isProjectionStale: boolean;
  projectedAt: string;
  runtimeState: AgentRuntimeState;
  startedAt?: string | null;
  threadId: string;
  threadTitle?: string | null;
}
