import { randomUUID } from 'node:crypto';
import { getActionOriginContext } from '@api/action-origin/action-origin.context';
import { withStoredBrandLimit } from '@api/collections/workflow-executions/services/run-brand-limit.util';
import type {
  WorkflowDocument,
  WorkflowEdge,
  WorkflowInputVariable,
  WorkflowVersionDocument,
  WorkflowVersionGraph,
  WorkflowVisualNode,
} from '@api/collections/workflows/schemas/workflow.schema';
import { SYSTEM_WORKFLOW_PRINCIPAL_ID } from '@api/collections/workflows/system-workflow.contract';
import { findTenantGraphViolation } from '@api/collections/workflows/utils/tenant-action-policy.util';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  GENFEED_ACTION_NODE_TYPE,
  getActionDefinition,
} from '@genfeedai/actions';
import { type EdgeStyle, EdgeStyleEnum } from '@genfeedai/contracts/types';
import { Prisma, toPrismaJson } from '@genfeedai/prisma';
import { readRecord } from '@genfeedai/utils/data/extract.util';
import {
  isEngineNativeNodeType,
  validateWorkflow,
} from '@genfeedai/workflows/engine';
import type { BrandLimit } from '@libs/prisma/brand-limit.context';
import { sha256Hex, stableStringify } from '@libs/utils/canonical-hash.util';
import { BadRequestException } from '@nestjs/common';

export interface WorkflowDefinitionInput {
  edgeStyle?: EdgeStyle;
  edges?: WorkflowEdge[];
  inputVariables?: WorkflowInputVariable[];
  lockedNodeIds?: string[];
  nodes?: WorkflowVisualNode[];
}

/**
 * Definition input for graphs that are authored in code (system workflows,
 * templates). Those always ship a complete graph, so `nodes` and `edges` are
 * required — callers never have to narrow them.
 */
export interface WorkflowGraphDefinitionInput extends WorkflowDefinitionInput {
  edges: WorkflowEdge[];
  nodes: WorkflowVisualNode[];
}

export function isPersistableWorkflowNodeType(nodeType: string): boolean {
  return (
    nodeType === GENFEED_ACTION_NODE_TYPE || isEngineNativeNodeType(nodeType)
  );
}

function readEdgeStyle(value: unknown): EdgeStyle | undefined {
  switch (value) {
    case EdgeStyleEnum.DEFAULT:
    case EdgeStyleEnum.SMOOTHSTEP:
    case EdgeStyleEnum.STRAIGHT:
      return value;
    default:
      return undefined;
  }
}

function validateActionBackedNode(
  node: WorkflowVisualNode,
): WorkflowVisualNode {
  if (!isPersistableWorkflowNodeType(node.type)) {
    throw new Error(
      `Workflow node ${node.id} uses unsupported product node type ${node.type}; use a registered Genfeed action node`,
    );
  }
  if (node.type !== 'genfeedAction') {
    return node;
  }

  const actionId = readRecord(node.data?.config).actionId;
  if (typeof actionId !== 'string' || !getActionDefinition(actionId)) {
    throw new Error(
      `Workflow node ${node.id} references unknown Genfeed action ${String(actionId)}`,
    );
  }
  return node;
}

function assertValidWorkflowGraph(graph: WorkflowVersionGraph): void {
  if (graph.nodes.length === 0) {
    return;
  }
  const validation = validateWorkflow(
    {
      edges: graph.edges,
      id: 'workflow-version-validation',
      lockedNodeIds: graph.lockedNodeIds,
      nodes: graph.nodes.map((node) => ({
        config: readRecord(node.data?.config),
        id: node.id,
        inputs: [],
        label:
          typeof node.data?.label === 'string' ? node.data.label : node.type,
        type: node.type,
      })),
      organizationId: 'workflow-version-validation',
      userId: 'workflow-version-validation',
      versionId: 'workflow-version-validation',
    },
    {
      checkDisconnected: false,
      maxNodes: 500,
      validateConfigs: false,
    },
  );
  const unknownLockedNodeIds = graph.lockedNodeIds.filter(
    (nodeId) => !graph.nodes.some((node) => node.id === nodeId),
  );
  const messages = validation.errors.map((error) => error.message);
  if (unknownLockedNodeIds.length > 0) {
    messages.push(
      `Locked node IDs do not exist: ${unknownLockedNodeIds.join(', ')}`,
    );
  }
  if (messages.length > 0) {
    throw new Error(`Invalid workflow graph: ${messages.join('; ')}`);
  }
}

/** Refuses to store, for an organization, a graph its runs would be refused. */
function assertTenantGraph(
  organizationId: string,
  graph: WorkflowVersionGraph,
): void {
  if (organizationId === SYSTEM_WORKFLOW_PRINCIPAL_ID) return;
  const violation = findTenantGraphViolation(graph.nodes, organizationId);
  if (violation) throw new BadRequestException(violation);
}

export function buildWorkflowVersionDefinition(
  input: WorkflowDefinitionInput,
): {
  contentHash: string;
  graph: WorkflowVersionGraph;
  inputSchema: WorkflowInputVariable[];
} {
  const graph: WorkflowVersionGraph = {
    ...(input.edgeStyle !== undefined ? { edgeStyle: input.edgeStyle } : {}),
    edges: input.edges ?? [],
    lockedNodeIds: input.lockedNodeIds ?? [],
    nodes: (input.nodes ?? []).map(validateActionBackedNode),
  };
  assertValidWorkflowGraph(graph);
  const inputSchema = input.inputVariables ?? [];
  const contentHash = `sha256:v1:${sha256Hex(
    stableStringify({ graph, inputSchema }),
  )}`;

  return { contentHash, graph, inputSchema };
}

/**
 * The saver's brands without who that was: these runs follow whoever starts
 * them, and the graph is shown to others.
 */
function withSavingBrandLimit(graph: WorkflowVersionGraph, limit?: BrandLimit) {
  return withStoredBrandLimit(
    graph,
    limit && { ...limit, heldByUserId: undefined },
  );
}

type VersionedWorkflowTransaction = Pick<
  Prisma.TransactionClient,
  'workflow' | 'workflowVersion'
>;
/**
 * Caller-supplied workflow identity. `platformSeedKey` is omitted on purpose: the platform
 * authority marker is server-only and travels only through the `platformSeedKey` option below.
 */
export type VersionedWorkflowIdentityInput = Omit<
  Prisma.WorkflowUncheckedCreateInput,
  'currentVersionId' | 'platformSeedKey'
>;

export async function createVersionedWorkflow(
  transaction: VersionedWorkflowTransaction,
  identityData: VersionedWorkflowIdentityInput,
  definitionInput: WorkflowDefinitionInput,
  options: { brandLimit?: BrandLimit; platformSeedKey?: string } = {},
) {
  // What a brand-limited key or member saves runs later, so it must name one of its
  // brands, and its runs are held to them (#9130).
  if (options.brandLimit && !identityData.brandId) {
    throw new BadRequestException(
      'Choose one of your brands for the workflow.',
    );
  }
  const definition = buildWorkflowVersionDefinition(definitionInput);
  assertTenantGraph(identityData.organizationId, definition.graph);
  const versionId = randomUUID();
  const identity = await transaction.workflow.create({
    data: {
      ...identityData,
      currentVersionId: versionId,
      ...(options.platformSeedKey
        ? { platformSeedKey: options.platformSeedKey }
        : {}),
    },
  });
  await transaction.workflowVersion.create({
    data: {
      contentHash: definition.contentHash,
      createdOrigin: getActionOriginContext().origin,
      graph: toPrismaJson(
        withSavingBrandLimit(definition.graph, options.brandLimit),
      ),
      id: versionId,
      inputSchema: toPrismaJson(definition.inputSchema),
      organizationId: identity.organizationId,
      userId: identity.userId,
      version: 1,
      workflowId: identity.id,
    },
  });

  return transaction.workflow.findFirstOrThrow({
    include: { currentVersion: true },
    where: scopedWhere(identity.organizationId, { id: identity.id }),
  });
}

/**
 * Appends the next immutable version and moves `currentVersionId` to it in one compare-and-set,
 * together with the scalar columns of the same edit (so a platform marker cleared by the edit
 * leaves in the same write). Throws if the workflow was edited concurrently.
 */
export async function appendWorkflowVersion(
  transaction: VersionedWorkflowTransaction,
  existing: Pick<
    WorkflowDocument,
    'id' | 'organizationId' | 'userId' | 'version' | 'versionId'
  >,
  definition: ReturnType<typeof buildWorkflowVersionDefinition>,
  scalarPatch: Record<string, unknown>,
  brandLimit?: BrandLimit,
) {
  assertTenantGraph(existing.organizationId, definition.graph);
  const version = await transaction.workflowVersion.create({
    data: {
      contentHash: definition.contentHash,
      createdOrigin: getActionOriginContext().origin,
      graph: toPrismaJson(withSavingBrandLimit(definition.graph, brandLimit)),
      inputSchema: toPrismaJson(definition.inputSchema),
      organizationId: existing.organizationId,
      userId: existing.userId,
      version: existing.version + 1,
      workflowId: existing.id,
    },
  });
  // sql-risk-audit: ignore bulk-write-tenant-review -- compare-and-set on workflow.id after the tenant-scoped load; currentVersionId is the concurrency token.
  const changed = await transaction.workflow.updateMany({
    data: { ...scalarPatch, currentVersionId: version.id },
    where: {
      currentVersionId: existing.versionId,
      id: existing.id,
      isDeleted: false,
      organizationId: existing.organizationId,
    },
  });
  if (changed.count !== 1) {
    throw new Error(`Workflow ${existing.id} was edited concurrently`);
  }

  return transaction.workflow.findFirstOrThrow({
    include: { currentVersion: true },
    where: scopedWhere(existing.organizationId, { id: existing.id }),
  });
}

export function hydrateWorkflowDefinition(
  workflow: Record<string, unknown>,
): WorkflowDocument {
  const currentVersion = workflow.currentVersion as
    | WorkflowVersionDocument
    | null
    | undefined;
  if (!currentVersion) {
    throw new Error(`Workflow ${String(workflow.id)} has no current version`);
  }

  const graph = readRecord(currentVersion.graph);
  return {
    ...(workflow as unknown as WorkflowDocument),
    currentVersionId: currentVersion.id,
    edgeStyle: readEdgeStyle(graph.edgeStyle) ?? EdgeStyleEnum.DEFAULT,
    edges: Array.isArray(graph.edges) ? (graph.edges as WorkflowEdge[]) : [],
    inputVariables: Array.isArray(currentVersion.inputSchema)
      ? currentVersion.inputSchema
      : [],
    lockedNodeIds: Array.isArray(graph.lockedNodeIds)
      ? graph.lockedNodeIds.filter(
          (nodeId): nodeId is string => typeof nodeId === 'string',
        )
      : [],
    nodes: Array.isArray(graph.nodes)
      ? (graph.nodes as WorkflowVisualNode[])
      : [],
    version: currentVersion.version,
    versionId: currentVersion.id,
  };
}

export const WORKFLOW_DEFINITION_FIELDS = [
  'edgeStyle',
  'edges',
  'inputVariables',
  'lockedNodeIds',
  'nodes',
] as const;

export function splitWorkflowDefinition(input: Record<string, unknown>): {
  definition: WorkflowDefinitionInput;
  workflow: Record<string, unknown>;
} {
  if ('steps' in input) {
    throw new Error(
      'Workflow.steps was removed; submit an action-backed graph',
    );
  }

  const workflow = { ...input };
  const definition: WorkflowDefinitionInput = {
    edgeStyle: readEdgeStyle(input.edgeStyle),
    edges: Array.isArray(input.edges)
      ? (input.edges as WorkflowEdge[])
      : undefined,
    inputVariables: Array.isArray(input.inputVariables)
      ? (input.inputVariables as WorkflowInputVariable[])
      : undefined,
    lockedNodeIds: Array.isArray(input.lockedNodeIds)
      ? input.lockedNodeIds.filter(
          (nodeId): nodeId is string => typeof nodeId === 'string',
        )
      : undefined,
    nodes: Array.isArray(input.nodes)
      ? (input.nodes as WorkflowVisualNode[])
      : undefined,
  };

  for (const field of WORKFLOW_DEFINITION_FIELDS) {
    delete workflow[field];
  }

  return { definition, workflow };
}
