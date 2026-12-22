import type {
  WorkflowInputVariable,
  WorkflowVersionGraph,
} from '@api/collections/workflows/schemas/workflow.schema';
import {
  getSystemWorkflowMetadata,
  isHiddenSystemWorkflowMetadata,
  SYSTEM_WORKFLOW_PRINCIPAL_ID,
} from '@api/collections/workflows/system-workflow.contract';
import type { SystemWorkflowGraphDefinition } from '@api/collections/workflows/system-workflow-definition';
import {
  findTenantActionViolation,
  readPinnedChildWorkflow,
} from '@api/collections/workflows/utils/tenant-action-policy.util';
import { buildWorkflowVersionDefinition } from '@api/collections/workflows/workflow-version-definition';
import { CONTENT_PIPELINE_WORKFLOW_ID_PREFIX } from '@api/services/content-orchestration/content-pipeline-workflow-definition';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { readRecord } from '@genfeedai/utils/data/extract.util';
import {
  type ActionAdmission,
  buildActionExecutionInput,
  type ExecutionContext,
} from '@genfeedai/workflows/engine';

type AdmissionRequest = Parameters<ActionAdmission>[0];
type Definitions = ReadonlyMap<string, SystemWorkflowGraphDefinition>;
type ExecutionPin = NonNullable<Awaited<ReturnType<typeof findExecutionPin>>>;

const CLIPPER_ACTION_PREFIX = 'clipper.';
const MAX_REMEMBERED_EXECUTIONS = 500;

/** Reads the workflow version an execution is pinned to, with its owner. */
async function findExecutionPin(
  prisma: PrismaService,
  context: ExecutionContext,
  userId?: string,
) {
  if (!context.executionId) return null;
  const execution = await prisma.workflowExecution.findFirst({
    select: {
      workflowVersion: {
        select: {
          id: true,
          workflowId: true,
          organizationId: true,
          userId: true,
          contentHash: true,
          graph: true,
          inputSchema: true,
          workflow: {
            select: {
              metadata: true,
              organizationId: true,
              userId: true,
              isDeleted: true,
            },
          },
        },
      },
    },
    where: {
      id: context.executionId,
      organizationId: context.organizationId,
      userId,
      workflowId: context.workflowId,
      workflowVersionId: context.workflowVersionId,
      isDeleted: false,
    },
  });
  return execution?.workflowVersion ?? null;
}

/** The canonical id of a live hidden system workflow version, if it is one. */
function readSystemCanonicalId(version: ExecutionPin): string | undefined {
  const mirror = version.workflow;
  if (
    !mirror ||
    mirror.isDeleted ||
    !isHiddenSystemWorkflowMetadata(mirror.metadata) ||
    version.organizationId !== SYSTEM_WORKFLOW_PRINCIPAL_ID ||
    version.userId !== SYSTEM_WORKFLOW_PRINCIPAL_ID ||
    mirror.organizationId !== SYSTEM_WORKFLOW_PRINCIPAL_ID ||
    mirror.userId !== SYSTEM_WORKFLOW_PRINCIPAL_ID
  ) {
    return undefined;
  }
  return getSystemWorkflowMetadata(mirror.metadata)?.canonicalId;
}

function actionNodeKeys(nodes: unknown): ReadonlySet<string> {
  return new Set(
    (Array.isArray(nodes) ? nodes : []).map((node) => {
      const record = readRecord(node);
      const actionId = readRecord(readRecord(record.data).config).actionId;
      return `${String(record.id)}:${String(actionId)}`;
    }),
  );
}

/**
 * The action nodes a registered system workflow run may execute. The pinned
 * version is written only by the platform, so a run queued before a deploy
 * keeps the graph it was queued with.
 */
async function findSystemActionNodes(
  prisma: PrismaService,
  definitions: Definitions,
  context: ExecutionContext,
): Promise<ReadonlySet<string>> {
  const version = await findExecutionPin(prisma, context);
  const canonicalId = version ? readSystemCanonicalId(version) : undefined;
  if (
    !version ||
    !canonicalId ||
    !(
      definitions.has(canonicalId) ||
      canonicalId.startsWith(CONTENT_PIPELINE_WORKFLOW_ID_PREFIX)
    )
  ) {
    return new Set();
  }
  return actionNodeKeys(readRecord(version.graph).nodes);
}

/** Reserved Clip orchestration runs only the current registered definition. */
async function assertRegisteredClipperExecution(
  prisma: PrismaService,
  definitions: Definitions,
  { actionId, node, context }: AdmissionRequest,
): Promise<void> {
  const version = await findExecutionPin(prisma, context, context.userId);
  const canonicalId = version ? readSystemCanonicalId(version) : undefined;
  const definition = canonicalId ? definitions.get(canonicalId) : undefined;
  if (
    !version ||
    !definition ||
    !actionNodeKeys(definition.definition.nodes).has(`${node.id}:${actionId}`)
  )
    throw new Error('Reserved Clip action requires its registered execution');
  const expected = buildWorkflowVersionDefinition(definition.definition);
  const actual = buildWorkflowVersionDefinition({
    ...(version.graph as unknown as WorkflowVersionGraph),
    inputVariables: version.inputSchema as unknown as WorkflowInputVariable[],
  });
  if (
    version.contentHash !== expected.contentHash ||
    actual.contentHash !== expected.contentHash
  )
    throw new Error(
      'Reserved Clip execution differs from its registered definition',
    );
}

/** What a tenant graph is held to for this node. */
function readTenantLimits({
  actionId,
  node,
  inputs,
  context,
}: AdmissionRequest) {
  const input = buildActionExecutionInput(node.config, inputs);
  return {
    pinnedChild: readPinnedChildWorkflow(actionId, input),
    violation: findTenantActionViolation({
      actionId,
      config: node.config,
      input,
      organizationId: context.organizationId,
    }),
  };
}

/** The admission in force until system workflows are registered. */
export const admitTenantActionsOnly: ActionAdmission = async (request) => {
  const { pinnedChild, violation } = readTenantLimits(request);
  if (
    request.actionId.startsWith(CLIPPER_ACTION_PREFIX) ||
    pinnedChild ||
    violation
  ) {
    throw new Error(
      violation ??
        `Action ${request.actionId} requires a registered system workflow`,
    );
  }
};

/**
 * Decides, before an action runs, whether this execution may run it. Anything
 * past a tenant graph's limits needs an execution of a registered system
 * workflow that contains the node.
 */
export function createSystemActionAdmission(
  prisma: PrismaService,
  definitions: Definitions,
): ActionAdmission {
  const rememberedNodes = new Map<string, Promise<ReadonlySet<string>>>();

  /** One lookup per execution; only a positive answer is kept. */
  function readSystemActionNodes(
    context: ExecutionContext,
  ): Promise<ReadonlySet<string>> {
    const key = JSON.stringify([
      context.organizationId,
      context.executionId,
      context.workflowId,
      context.workflowVersionId,
    ]);
    const remembered = rememberedNodes.get(key);
    if (remembered !== undefined) return remembered;
    const lookup = findSystemActionNodes(prisma, definitions, context);
    rememberedNodes.set(key, lookup);
    const forget = () => rememberedNodes.delete(key);
    lookup.then((nodes) => (nodes.size === 0 ? forget() : false), forget);
    if (rememberedNodes.size > MAX_REMEMBERED_EXECUTIONS) {
      const [oldest] = rememberedNodes.keys();
      rememberedNodes.delete(oldest as string);
    }
    return lookup;
  }

  return async (request) => {
    const { actionId, node, context } = request;
    if (actionId.startsWith(CLIPPER_ACTION_PREFIX)) {
      await assertRegisteredClipperExecution(prisma, definitions, request);
      return;
    }
    const { pinnedChild, violation } = readTenantLimits(request);
    if (!pinnedChild && !violation) return;
    const systemNodes = await readSystemActionNodes(context);
    if (systemNodes.has(`${node.id}:${actionId}`)) return;
    if (violation) throw new Error(violation);
    if (!pinnedChild) return;
    const ownVersion = await prisma.workflowVersion.findFirst({
      select: { id: true },
      where: {
        id: pinnedChild.workflowVersionId,
        organizationId: context.organizationId,
        workflow: {
          isDeleted: false,
          organizationId: context.organizationId,
        },
        workflowId: pinnedChild.workflowId,
      },
    });
    if (!ownVersion) {
      throw new Error(
        `Action ${actionId} can only run a workflow version of this organization`,
      );
    }
  };
}
