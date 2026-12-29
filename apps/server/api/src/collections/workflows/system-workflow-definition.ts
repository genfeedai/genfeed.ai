import type { SystemWorkflowRetention } from '@api/collections/workflows/workflow-execution-retention.contract';
import type { WorkflowGraphDefinitionInput } from '@api/collections/workflows/workflow-version-definition';
import type { WorkflowExecutionTrigger } from '@genfeedai/contracts';
import type { OrganizationModuleId } from '@genfeedai/contracts/constants';

/**
 * `RunSystemWorkflowInput.source` value used by every platform-cron sweep
 * dispatch (`PlatformWorkflowSchedulesService`: proactive-agent-strategies,
 * analytics-sync, content-loop-autopilot). `SystemWorkflowRunnerService`
 * checks this to route the enqueue onto `PLATFORM_SYSTEM_WORKFLOW_QUEUE`
 * instead of the shared interactive queue — see #5162.
 */
export const PLATFORM_WORKFLOW_SCHEDULE_SOURCE =
  'PlatformWorkflowSchedulesService';

/**
 * `RunSystemWorkflowInput.source` value used only by
 * `AgentAutopilotWorkflowService.executeStrategy`'s own dispatch of the
 * `agent.turn.execute` workflow (up to `MAX_STRATEGIES_PER_CYCLE` per org,
 * per platform sweep tick). Not set by any interactive path —
 * `AgentTurnAcceptanceService.accept` always sets a distinct top-level
 * `source`. `SystemWorkflowRunnerService` checks this the same way as
 * `PLATFORM_WORKFLOW_SCHEDULE_SOURCE` so a burst of proactive turns can't
 * compete with a live user's turn either — see #5162 (#5252 review).
 */
export const PROACTIVE_AGENT_TURN_SOURCE = 'proactive';

/** The source of the turns `AgentRuntimeService` starts: campaign and event runs. */
export const AGENT_RUNTIME_TURN_SOURCE = 'AgentRuntimeService.startTurn';

/** The source of the turns a budgeted agent run starts for its helpers. */
export const HELPER_AGENT_TURN_SOURCE = 'AgentSpawnService.spawnSubAgent';

type SystemWorkflowGraphMetadata = {
  canonicalId: string;
  changeSummary?: string;
  description: string;
  label: string;
  /** Code-owned product admission; never read from editable mirror metadata. */
  organizationModule?: OrganizationModuleId;
  /** Only an exact registered generation graph may receive frozen funding admission. */
  generationAdmission?: boolean;
  /** Code-owned terminal compensation; callers cannot select a failure graph. */
  failureWorkflowCanonicalId?: string;
  /** Terminal state projection after an admitted side effect; never new work. */
  moduleCompletionNodeIds?: readonly string[];
  /**
   * Required so a new system workflow cannot ship without deciding how long
   * its run history is kept (#10382).
   */
  retention: SystemWorkflowRetention;
  schedule?: string;
  version?: number;
};

export type SystemWorkflowGraphDefinition = SystemWorkflowGraphMetadata & {
  definition: WorkflowGraphDefinitionInput;
  resultNodeId: string;
};

export type RunSystemWorkflowInput = {
  /**
   * The workflow is the one action `actionType`, and `inputValues.parameters`
   * are its arguments as a caller wrote them. Arguments its contract refuses
   * are the caller's mistake: throw a 400 and store no failed run.
   */
  areParametersCheckedFirst?: true;
  actionType: string;
  canonicalId: string;
  idempotencyKey?: string;
  inputValues?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  organizationId: string;
  postIds?: string[];
  source: string;
  trigger?: WorkflowExecutionTrigger;
  /** Without it the run is the organization owner's, active or not. */
  userId?: string;
  /**
   * Without `userId`, pick the person when the run starts and let an active
   * owner or admin stand in for an inactive owner. Only for work that cannot
   * spend credits, publish or message somebody: see `resolveScheduledRunActors`.
   */
  canStandInForOwner?: boolean;
  apiKeyId?: string;
  actorScopes?: string[];
  runtimeContext?: unknown;
};
