import { listInstallableSystemWorkflowCatalog } from '@api/collections/workflows/system-workflow-catalog';
import {
  WORKFLOW_FOR_EACH_ACTION_ID,
  WORKFLOW_RUN_CHILD_ACTION_ID,
} from '@api/collections/workflows/system-workflow-for-each.util';
import { WORKFLOW_TEMPLATES } from '@api/collections/workflows/templates/workflow-templates';
import { getActionDefinition } from '@genfeedai/actions';
import { readRecord, readString } from '@genfeedai/utils/data/extract.util';
import { buildActionExecutionInput } from '@genfeedai/workflows/engine';

/**
 * What a tenant-owned graph may run. Registered system workflows are not bound
 * by these rules; see `reserved-system-action-admission.util.ts`.
 */

const ORGANIZATION_KEYS: ReadonlySet<string> = new Set([
  'organizationId',
  'organizationIds',
  'orgId',
  'orgIds',
]);

/** Keys under which actions, or the children they start, receive nested input. */
const INPUT_CARRIER_KEYS: ReadonlySet<string> = new Set([
  'baseInput',
  'data',
  'input',
  'item',
  'items',
  'parameters',
  'params',
  'payload',
  'request',
]);

const SWEEP_ACTION_SEGMENT = '.sweep.';

/**
 * Tenant fan-out and platform-wide discovery. With the `.sweep.` actions these
 * are never tenant-runnable, whatever the catalog holds.
 */
const PLATFORM_ACTION_IDS: ReadonlySet<string> = new Set([
  'email-digest.discover-recipients',
  'harness.winners.discover-brands',
  'knowledge.source.discover-backfill',
  'listening-topic.collection.discover',
  'review-gate.timeout.discover',
  'social-source.own-account-resync.discover',
  'streak.organization.discover-records',
  'tiktok.status.discover',
  'trends.maintenance.discover-scoped',
  'workflow.artifact.discover-expired',
  'workflow.for-each-tenant',
  'youtube.comments.discover-credentials',
  'youtube.status.discover-posts',
]);

type CatalogNode = { data?: { config?: unknown } };

type TenantActionRequest = {
  actionId: string;
  config: Record<string, unknown>;
  input: Record<string, unknown>;
  organizationId: string;
};

function readConfigs(
  graphs: readonly { nodes?: readonly CatalogNode[] }[],
): Record<string, unknown>[] {
  return graphs.flatMap((graph) =>
    (graph.nodes ?? []).map((node) => readRecord(node.data?.config)),
  );
}

function isPlatformAction(actionId: string): boolean {
  return (
    PLATFORM_ACTION_IDS.has(actionId) || actionId.includes(SWEEP_ACTION_SEGMENT)
  );
}

function isSystemInternalAction(actionId: string): boolean {
  const definition = getActionDefinition(actionId);
  return (
    definition?.authorization === 'system' &&
    definition.visibility === 'internal'
  );
}

/**
 * The system actions a tenant graph may run: those installable, code-owned
 * catalog workflows are built from, less the platform ones.
 */
export function listTenantRunnableSystemActionIds(): ReadonlySet<string> {
  return new Set(
    readConfigs(listInstallableSystemWorkflowCatalog())
      .flatMap((config) => readString(config.actionId) ?? [])
      .filter(
        (actionId) =>
          isSystemInternalAction(actionId) && !isPlatformAction(actionId),
      ),
  );
}

/** Child workflows that catalog and template graphs start. */
function listCatalogChildIds(): ReadonlySet<string> {
  return new Set(
    readConfigs([
      ...listInstallableSystemWorkflowCatalog(),
      ...Object.values(WORKFLOW_TEMPLATES),
    ]).flatMap(
      (config) =>
        readString(readRecord(config.parameters).childWorkflowId) ??
        readString(config.childWorkflowId) ??
        [],
    ),
  );
}

function namesOnly(value: unknown, organizationId: string): boolean {
  if (Array.isArray(value)) {
    return value.every((entry) => namesOnly(entry, organizationId));
  }
  return (
    value === undefined ||
    value === null ||
    value === '' ||
    value === organizationId
  );
}

/**
 * A system action or a child run acts on whatever its input holds, so every
 * nested value is read; other actions only through the keys that carry input.
 */
function findForeignOrganization(
  value: unknown,
  organizationId: string,
  isEveryKeyRead: boolean,
  seen: Set<object> = new Set(),
): boolean {
  if (typeof value !== 'object' || value === null || seen.has(value)) {
    return false;
  }
  seen.add(value);
  const visit = (entry: unknown) =>
    findForeignOrganization(entry, organizationId, isEveryKeyRead, seen);
  if (Array.isArray(value)) return value.some(visit);
  return Object.entries(value).some(([key, entry]) => {
    if (ORGANIZATION_KEYS.has(key)) {
      return !namesOnly(entry, organizationId);
    }
    return (isEveryKeyRead || INPUT_CARRIER_KEYS.has(key)) && visit(entry);
  });
}

/** A tenant workflow version that a for-each asks to run once per item. */
export function readPinnedChildWorkflow(
  actionId: string,
  input: Record<string, unknown>,
): { workflowId: string; workflowVersionId: string } | undefined {
  if (actionId !== WORKFLOW_FOR_EACH_ACTION_ID) return undefined;
  const workflowId = readString(input.childWorkflowId);
  const workflowVersionId = readString(input.childWorkflowVersionId);
  return workflowId && workflowVersionId
    ? { workflowId, workflowVersionId }
    : undefined;
}

/** Why a tenant graph may not run this action, or `undefined` when it may. */
export function findTenantActionViolation({
  actionId,
  config,
  input,
  organizationId,
}: TenantActionRequest): string | undefined {
  if (
    isPlatformAction(actionId) ||
    (isSystemInternalAction(actionId) &&
      actionId !== WORKFLOW_FOR_EACH_ACTION_ID &&
      actionId !== WORKFLOW_RUN_CHILD_ACTION_ID &&
      !listTenantRunnableSystemActionIds().has(actionId))
  ) {
    return `Action ${actionId} is not available in this workflow`;
  }

  // An item key that names the organization turns every item into one.
  const itemKey = readString(input.itemInputKey);
  const namedItems =
    actionId === WORKFLOW_FOR_EACH_ACTION_ID &&
    itemKey !== undefined &&
    ORGANIZATION_KEYS.has(itemKey)
      ? input.items
      : undefined;
  const isEveryKeyRead =
    actionId === WORKFLOW_FOR_EACH_ACTION_ID ||
    actionId === WORKFLOW_RUN_CHILD_ACTION_ID ||
    getActionDefinition(actionId)?.authorization === 'system';
  if (
    findForeignOrganization(input, organizationId, isEveryKeyRead) ||
    findForeignOrganization(config, organizationId, isEveryKeyRead) ||
    !namesOnly(namedItems, organizationId)
  ) {
    return `Action ${actionId} may only act for the workflow's own organization`;
  }

  if (
    actionId !== WORKFLOW_FOR_EACH_ACTION_ID &&
    actionId !== WORKFLOW_RUN_CHILD_ACTION_ID
  ) {
    return undefined;
  }
  const childWorkflowId = readString(input.childWorkflowId);
  if (
    !childWorkflowId ||
    readPinnedChildWorkflow(actionId, input) ||
    listCatalogChildIds().has(childWorkflowId)
  ) {
    return undefined;
  }
  return `Action ${actionId} cannot start workflow ${childWorkflowId}`;
}

/** Refuses a tenant graph at save time, before any of it can be queued. */
export function findTenantGraphViolation(
  nodes: readonly {
    id: string;
    type: string;
    data?: { config?: unknown };
  }[],
  organizationId: string,
): string | undefined {
  for (const node of nodes) {
    if (node.type !== 'genfeedAction') continue;
    const config = readRecord(node.data?.config);
    const actionId = readString(config.actionId);
    if (!actionId) continue;
    const violation = findTenantActionViolation({
      actionId,
      config,
      input: buildActionExecutionInput(config, {}),
      organizationId,
    });
    if (violation) return `Workflow node ${node.id}: ${violation}`;
  }
  return undefined;
}
