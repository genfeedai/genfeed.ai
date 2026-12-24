import type { PublishingDestination } from '@api/collections/workflows/utils/workflow-publishing.util';
import type { McpWorkflowEffect } from '@genfeedai/actions';

/** A workflow run an agent is about to start, as assessed. */
export interface AgentRunPublishing {
  /** `destinations` lists every place the run posts or sends to. */
  areDestinationsKnown: boolean;
  destinations: PublishingDestination[];
  /** `unknown` when a step or child workflow cannot be read. */
  effect: McpWorkflowEffect;
  /** A step can change what exists; never a reason to ask for approval. */
  isDestructive: boolean;
  /** A step reaches past the workspace; never a reason to ask for approval. */
  isOpenWorld: boolean;
  isPublishing: boolean;
  workflowName: string;
}

/** What a call that can publish needs a person's approval to cover. */
export interface AgentPublishApprovalRequirement {
  /** Set for a call that starts a run now; absent for a schedule. */
  run?: AgentRunPublishing;
  /**
   * The workflow as assessed, stored with the approval so a later change to it
   * asks again. Absent for a content agent, which schedules no workflow.
   */
  workflowFingerprint?: string;
}

/** How the executor treats one call that can publish. */
export interface AgentPublishApprovalGate {
  /** The call's arguments as stored with, and matched against, an approval. */
  approvalParameters: Record<string, unknown>;
  isApprovalRequired: boolean;
  /** The workflow no longer matches the one the person approved. */
  isChanged: boolean;
  run?: AgentRunPublishing;
}
