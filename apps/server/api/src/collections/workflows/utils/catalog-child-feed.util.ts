import { listInstallableSystemWorkflowCatalog } from '@api/collections/workflows/system-workflow-catalog';
import {
  WORKFLOW_FOR_EACH_ACTION_ID,
  WORKFLOW_RUN_CHILD_ACTION_ID,
} from '@api/collections/workflows/system-workflow-for-each.util';
import type { CacheService } from '@api/services/cache/cache.service';
import { readRecord, readString } from '@genfeedai/utils/data/extract.util';
import {
  buildActionExecutionInput,
  type ExecutionContext,
} from '@genfeedai/workflows/engine';
import { traced } from '@libs/tracing/traced';
import { sha256Hex, stableStringify } from '@libs/utils/canonical-hash.util';

/**
 * A child workflow that works on one record acts on whatever the record holds.
 * The catalog only ever hands it records that a discovery action returned, so a
 * tenant graph may only do the same.
 */

/** Longest a run can stay parked on a delay, plus a day. */
const FEED_TTL_SECONDS = 31 * 24 * 60 * 60;

type FeedStore = Pick<CacheService, 'get' | 'set'>;

type CatalogChildFeed = {
  actionId: string;
  handle: string;
  itemInputKey: string;
  baseInput?: string;
  baseInputHandle?: string;
};

type CatalogGraph = ReturnType<
  typeof listInstallableSystemWorkflowCatalog
>[number];

type FeedRecord = Pick<CatalogChildFeed, 'actionId' | 'handle'>;

function canonical(value: unknown): string {
  return stableStringify(JSON.parse(JSON.stringify(value) ?? 'null'));
}

/** The feed of one catalog fan-out, when its items come from another action. */
function readFeed(
  graph: CatalogGraph,
  nodeId: string,
  input: Record<string, unknown>,
): CatalogChildFeed | undefined {
  const readSource = (targetHandle: string) => {
    const edge = (graph.edges ?? []).find(
      (candidate) =>
        candidate.target === nodeId && candidate.targetHandle === targetHandle,
    );
    const source = graph.nodes.find((node) => node.id === edge?.source);
    const actionId = readString(readRecord(source?.data.config).actionId);
    return actionId && edge?.sourceHandle
      ? { actionId, handle: edge.sourceHandle }
      : undefined;
  };
  const items = readSource('items');
  if (!items) return undefined;
  return {
    ...items,
    itemInputKey: readString(input.itemInputKey) ?? 'item',
    ...(input.baseInput === undefined
      ? {}
      : { baseInput: canonical(input.baseInput) }),
    baseInputHandle: readSource('baseInput')?.handle,
  };
}

let cachedFeeds: ReadonlyMap<string, readonly CatalogChildFeed[]> | undefined;

/**
 * Children that every installable catalog graph starts from another action's
 * result, or with no input at all (no feed). Children that some graph starts
 * with authored values are not listed.
 */
export function listCatalogChildFeeds(): ReadonlyMap<
  string,
  readonly CatalogChildFeed[]
> {
  if (cachedFeeds) return cachedFeeds;
  const feeds = new Map<string, CatalogChildFeed[]>();
  const authored = new Set<string>();
  for (const graph of listInstallableSystemWorkflowCatalog()) {
    for (const node of graph.nodes) {
      const config = readRecord(node.data.config);
      const actionId = readString(config.actionId);
      if (
        actionId !== WORKFLOW_FOR_EACH_ACTION_ID &&
        actionId !== WORKFLOW_RUN_CHILD_ACTION_ID
      ) {
        continue;
      }
      const input = buildActionExecutionInput(config, {});
      const childWorkflowId = readString(input.childWorkflowId);
      if (!childWorkflowId) continue;
      const known = feeds.get(childWorkflowId) ?? [];
      feeds.set(childWorkflowId, known);
      if (actionId === WORKFLOW_FOR_EACH_ACTION_ID) {
        const feed = readFeed(graph, node.id, input);
        if (feed) known.push(feed);
        else authored.add(childWorkflowId);
      } else if (
        Object.keys(input).length > 1 ||
        (graph.edges ?? []).some((edge) => edge.target === node.id)
      ) {
        authored.add(childWorkflowId);
      }
    }
  }
  for (const childWorkflowId of authored) feeds.delete(childWorkflowId);
  cachedFeeds = feeds;
  return cachedFeeds;
}

/** What this action returns that a catalog fan-out consumes. */
export function listFeedRecords(actionId: string): readonly FeedRecord[] {
  const records = new Map<string, FeedRecord>();
  for (const feed of [...listCatalogChildFeeds().values()].flat()) {
    if (feed.actionId !== actionId) continue;
    for (const handle of [feed.handle, feed.baseInputHandle]) {
      if (handle) records.set(handle, { actionId, handle });
    }
  }
  return [...records.values()];
}

function feedKey(
  context: ExecutionContext,
  { actionId, handle }: FeedRecord,
): string {
  return `workflow:child-feed:${context.organizationId}:${context.executionId}:${actionId}:${handle}`;
}

/** The values an action returned under one output, as hashes. */
async function readRecorded(
  store: FeedStore,
  context: ExecutionContext,
  record: FeedRecord,
): Promise<ReadonlySet<string>> {
  return new Set(await store.get<string[]>(feedKey(context, record)));
}

/** Remembers what this execution's discovery action really returned. */
export const recordFeedOutput = traced(
  'recordFeedOutput',
  async (
    store: FeedStore,
    context: ExecutionContext,
    records: readonly FeedRecord[],
    output: unknown,
  ): Promise<void> => {
    for (const record of records) {
      const value = readRecord(output)[record.handle];
      const values = Array.isArray(value) ? value : value ? [value] : [];
      if (values.length === 0) continue;
      const hashes = await readRecorded(store, context, record);
      await store.set(
        feedKey(context, record),
        [
          ...new Set([
            ...hashes,
            ...values.map((entry) => sha256Hex(canonical(entry))),
          ]),
        ],
        { ttl: FEED_TTL_SECONDS },
      );
    }
  },
);

/** True when a tenant graph starts this child the way some catalog graph does. */
export const isCatalogChildStart = traced(
  'isCatalogChildStart',
  async (
    store: FeedStore,
    context: ExecutionContext,
    actionId: string,
    input: Record<string, unknown>,
  ): Promise<boolean> => {
    const childWorkflowId = readString(input.childWorkflowId);
    const feeds = childWorkflowId
      ? listCatalogChildFeeds().get(childWorkflowId)
      : undefined;
    if (!feeds) return true;
    if (actionId === WORKFLOW_RUN_CHILD_ACTION_ID) {
      return feeds.length === 0 && Object.keys(input).length === 1;
    }
    const items = Array.isArray(input.items) ? input.items : undefined;
    if (items?.length === 0) return true;
    const itemInputKey = readString(input.itemInputKey) ?? 'item';

    const wasReturned = async (record: FeedRecord, values: unknown[]) => {
      const hashes = await readRecorded(store, context, record);
      return values.every((value) => hashes.has(sha256Hex(canonical(value))));
    };

    for (const feed of feeds) {
      if (!items || feed.itemInputKey !== itemInputKey) continue;
      const isBaseInputAllowed =
        input.baseInput === undefined ||
        canonical(input.baseInput) === feed.baseInput ||
        (feed.baseInputHandle !== undefined &&
          (await wasReturned(
            { actionId: feed.actionId, handle: feed.baseInputHandle },
            [input.baseInput],
          )));
      if (isBaseInputAllowed && (await wasReturned(feed, items))) return true;
    }
    return false;
  },
);
