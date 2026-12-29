import type {
  RunSystemWorkflowInput,
  SystemWorkflowGraphDefinition,
} from '@api/collections/workflows/system-workflow-definition';
import {
  PLATFORM_WORKFLOW_SCHEDULE_SOURCE,
  PROACTIVE_AGENT_TURN_SOURCE,
} from '@api/collections/workflows/system-workflow-definition';
import { inheritedActingForOwner } from '@api/collections/workflows/utils/scheduled-run-actor.util';
import {
  resolveRunRetention,
  type SystemWorkflowRetention,
  WORKFLOW_EXECUTION_RETENTION_METADATA_KEY,
  WORKFLOW_RUN_RETENTION_METADATA_KEY,
} from '@api/collections/workflows/workflow-execution-retention.contract';
import { buildWorkflowVersionDefinition } from '@api/collections/workflows/workflow-version-definition';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  type GenfeedActionDefinition,
  getActionDefinition,
} from '@genfeedai/actions';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import {
  readString as optionalString,
  readRecord,
} from '@genfeedai/utils/data/extract.util';
import type { ExecutionContext } from '@genfeedai/workflows/engine';
import { traced } from '@libs/tracing/traced';
export type SystemWorkflowProvenance = {
  executionId: string;
  idempotencyKey?: string;
  nodeId?: string;
  workflowId: string;
  workflowLabel: string;
};

export type SystemWorkflowActionRequest = {
  context: ExecutionContext;
  input: Record<string, unknown>;
  provenance: SystemWorkflowProvenance;
  runtimeContext?: unknown;
};

/** What a last-resort terminal failure handler receives (#6655). */
export type SystemWorkflowTerminalFailureRequest = {
  inputValues: Record<string, unknown>;
  organizationId: string;
  workflowError: string;
};

/**
 * Marks the record a system workflow owns as terminally failed after both the
 * workflow and its failure workflow failed. Runs without a graph or action
 * contracts, so it must read only the minimal identifiers it needs.
 */
export type SystemWorkflowTerminalFailureHandler = (
  request: SystemWorkflowTerminalFailureRequest,
) => Promise<void>;

/**
 * Last-resort handlers per workflow that owns a record: when the workflow and
 * its failure workflow both fail, the record is still marked terminal instead
 * of staying in flight forever (#6655).
 */
export class SystemWorkflowTerminalFailures {
  private readonly handlers = new Map<
    string,
    SystemWorkflowTerminalFailureHandler
  >();

  register(
    canonicalId: string,
    handler: SystemWorkflowTerminalFailureHandler,
  ): void {
    if (this.handlers.has(canonicalId)) {
      throw new Error(
        `Duplicate system workflow terminal failure handler: ${canonicalId}`,
      );
    }
    this.handlers.set(canonicalId, handler);
  }

  /** Returns whether a registered last resort settled the owned record. */
  async settle(
    input: Pick<
      RunSystemWorkflowInput,
      'canonicalId' | 'inputValues' | 'organizationId'
    >,
    workflowError: string,
  ): Promise<boolean> {
    const handler = this.handlers.get(input.canonicalId);
    if (!handler) {
      return false;
    }
    await handler({
      inputValues: input.inputValues ?? {},
      organizationId: input.organizationId,
      workflowError,
    });
    return true;
  }
}

// Action handlers are either pure state transforms or async I/O. `registerAction`
// wraps every executor in an async node executor, so both shapes are awaited.
export type SystemWorkflowActionExecutor = (
  request: SystemWorkflowActionRequest,
) => unknown;

export function resolveDefinition(
  actionDefinitions: ReadonlyMap<string, GenfeedActionDefinition>,
  actionId: string,
): GenfeedActionDefinition {
  const registeredDefinition = actionDefinitions.get(actionId);
  if (registeredDefinition) {
    return registeredDefinition;
  }
  const action = getActionDefinition(actionId);
  if (!action) {
    throw new Error(`Unknown Genfeed action: ${actionId}`);
  }
  return action;
}

export function validateDefinition(
  definition: SystemWorkflowGraphDefinition,
): void {
  const version = buildWorkflowVersionDefinition(definition.definition);
  if (
    definition.failureWorkflowCanonicalId !== undefined &&
    (!definition.failureWorkflowCanonicalId.trim() ||
      definition.failureWorkflowCanonicalId === definition.canonicalId)
  ) {
    throw new Error('Invalid code-owned system workflow failure definition');
  }
  if (
    definition.moduleCompletionNodeIds?.some(
      (nodeId) =>
        !version.graph.nodes.some(
          (node) =>
            node.id === nodeId &&
            node.type === 'genfeedAction' &&
            typeof readRecord(node.data?.config).actionId === 'string',
        ),
    ) ||
    (definition.moduleCompletionNodeIds?.length &&
      !definition.organizationModule)
  ) {
    throw new Error('Invalid code-owned system workflow completion nodes');
  }
  if (
    !version.graph.nodes.some((node) => node.id === definition.resultNodeId)
  ) {
    throw new Error(
      `System workflow ${definition.canonicalId} result node ${definition.resultNodeId} does not exist`,
    );
  }
}

export function assertDefinitionExecutors(
  definition: SystemWorkflowGraphDefinition,
  actionIds: string[],
): void {
  const registeredActionIds = new Set(actionIds);
  const missingActionIds = definition.definition.nodes.flatMap((node) => {
    if (node.type !== 'genfeedAction') {
      return [];
    }
    const actionId = optionalString(readRecord(node.data?.config).actionId);
    return actionId && !registeredActionIds.has(actionId) ? [actionId] : [];
  });
  if (missingActionIds.length > 0) {
    throw new Error(
      `System workflow action executors missing: ${[
        ...new Set(missingActionIds),
      ]
        .sort()
        .map((actionId) => `${definition.canonicalId}:${actionId}`)
        .join(', ')}`,
    );
  }
}

export function requiredString(value: unknown, field: string): string {
  const parsed = optionalString(value);
  if (!parsed) {
    throw new Error(`${field} is required`);
  }
  return parsed;
}

/**
 * Whether `source` on an `enqueueWorkflow` call identifies platform
 * background work rather than a live interactive request — see
 * `PLATFORM_WORKFLOW_SCHEDULE_SOURCE` and `PROACTIVE_AGENT_TURN_SOURCE`.
 */
export function isPlatformOriginatedSource(source: string): boolean {
  return (
    source === PLATFORM_WORKFLOW_SCHEDULE_SOURCE ||
    source === PROACTIVE_AGENT_TURN_SOURCE
  );
}

/**
 * How a `workflow.for-each` node's `scheduled`-mode children should route,
 * inherited from the PARENT EXECUTION's own persisted dispatch rather than
 * inferred from the workflow's canonical id (#5271, replacing the
 * `isPlatformSweepWorkflow` canonical-id check #5162/#5252 shipped).
 *
 * `enqueueWorkflow` persists both `source` and `dispatchClass` into
 * `WorkflowExecution.result.metadata` at creation time — `source` was
 * already there for `isPlatformOriginatedSource`; no schema migration was
 * needed to add `dispatchClass` alongside it. A run started through any
 * other path (direct `queueSystemWorkflow`, or a synchronous `runWorkflow`)
 * never has `dispatchClass` in its metadata; those producers are already
 * all background in nature (#5271's audit), so a missing value defaults to
 * `BACKGROUND` rather than risking a for-each fan-out landing on the
 * interactive queue by accident.
 */
export async function resolveInheritedDispatch(
  prisma: PrismaService,
  executionId: string,
  organizationId: string,
): Promise<{
  dispatchClass: SystemWorkflowDispatchClass;
  usePlatformQueue: boolean;
}> {
  const execution = await prisma.workflowExecution.findFirst({
    select: { result: true },
    where: { id: executionId, isDeleted: false, organizationId },
  });
  const metadata = readRecord(readRecord(execution?.result).metadata);
  const source = optionalString(metadata.source);
  const dispatchClass =
    Object.values(SystemWorkflowDispatchClass).find(
      (value) => value === metadata.dispatchClass,
    ) ?? SystemWorkflowDispatchClass.BACKGROUND;
  return {
    dispatchClass,
    usePlatformQueue:
      source !== undefined && isPlatformOriginatedSource(source),
  };
}

/** The stored `result` of the run that starts a child. */
async function readParentResult(
  prisma: PrismaService,
  {
    context,
    provenance,
  }: Pick<SystemWorkflowActionRequest, 'context' | 'provenance'>,
): Promise<unknown> {
  const execution = await prisma.workflowExecution.findFirst({
    select: { result: true },
    where: {
      id: provenance.executionId,
      isDeleted: false,
      organizationId: context.organizationId,
    },
  });
  return execution?.result;
}

/** The owner a stand-in runs for, as metadata of a child run (#14652). */
export const resolveInheritedActingForOwner = traced(
  'resolveInheritedActingForOwner',
  async (
    prisma: PrismaService,
    request: SystemWorkflowActionRequest,
  ): Promise<Record<string, unknown>> => {
    return inheritedActingForOwner(await readParentResult(prisma, request));
  },
);

/**
 * What a `workflow.for-each` fan-out copies from the parent execution into
 * every child it creates: the `executionRetention` contract (#5634), without
 * which a parent tagged to self-purge leaves one permanent row per child, and
 * the owner a stand-in runs for. Empty when the parent has neither.
 */
export async function resolveInheritedRunMetadata(
  prisma: PrismaService,
  request: SystemWorkflowActionRequest,
): Promise<Record<string, unknown>> {
  const result = await readParentResult(prisma, request);
  const retention = readRecord(readRecord(result).metadata)[
    WORKFLOW_EXECUTION_RETENTION_METADATA_KEY
  ];
  return {
    ...inheritedActingForOwner(result),
    ...(retention === undefined || retention === null
      ? {}
      : { [WORKFLOW_EXECUTION_RETENTION_METADATA_KEY]: retention }),
  };
}

/**
 * Metadata every system-workflow run carries: the system-action marker and the
 * run's retention class. A background definition stays background unless a user
 * or agent dispatched it interactively (see `resolveRunRetention`), so the
 * purge never deletes a run somebody started on purpose.
 */
export function systemRunMetadata(
  retention: SystemWorkflowRetention,
  dispatchClass?: SystemWorkflowDispatchClass,
): Record<string, unknown> {
  return {
    isSystemAction: true,
    [WORKFLOW_RUN_RETENTION_METADATA_KEY]: resolveRunRetention(
      retention,
      dispatchClass,
    ),
  };
}
