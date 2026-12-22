import { isDeepStrictEqual } from 'node:util';

/**
 * The entries, insights and metrics of one brand and day. `brand_memories` has
 * no column for any of them, so they ride in the daily row's `metadata`.
 */
export interface DailyMemoryBody {
  entries: unknown[];
  insights: unknown[];
  metrics: Record<string, unknown>;
}

/**
 * Who reads what is written. YouTube is available only in the Genfeed app, so a
 * day keeps a second body for outside callers, built without YouTube.
 */
export type DailyMemoryAudience = 'app' | 'outside' | 'everyone';

interface StoredDailyMemory extends DailyMemoryBody {
  withoutYoutube?: DailyMemoryBody;
}

/** What is known about the sources of a brand's app-side memory. */
export interface DailyMemoryProof {
  /** False when nothing the brand measured can be on YouTube. */
  hasYoutubeHistory: boolean;
  postIdsOffYoutube: ReadonlySet<string>;
}

const ANALYTICS_INSIGHT_SOURCES = [
  'analytics-threshold:',
  'analytics-winner:',
  'campaign-winner-extraction',
  'memory_distiller_30d',
];

function readRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function readDailyBody(value: unknown): DailyMemoryBody {
  const { entries, insights, metrics } = readRecord(value);
  return {
    entries: Array.isArray(entries) ? entries : [],
    insights: Array.isArray(insights) ? insights : [],
    metrics: readRecord(metrics),
  };
}

function readStoredMemory(metadata: unknown): StoredDailyMemory {
  const { withoutYoutube } = readRecord(metadata);
  return {
    ...readDailyBody(metadata),
    ...(withoutYoutube
      ? { withoutYoutube: readDailyBody(withoutYoutube) }
      : {}),
  };
}

/** The day's `metadata` after `change` is applied for its audience. */
export function changeDailyMemory(
  metadata: unknown,
  audience: DailyMemoryAudience,
  change: (body: DailyMemoryBody) => DailyMemoryBody,
): StoredDailyMemory {
  const { withoutYoutube, ...app } = readStoredMemory(metadata);
  const outside =
    audience === 'app' ? withoutYoutube : change(readDailyBody(withoutYoutube));
  return {
    ...(audience === 'outside' ? app : change(app)),
    ...(outside ? { withoutYoutube: outside } : {}),
  };
}

/** The post an entry is about: a measured post or the winner of a test. */
export function readEntryPostId(entry: unknown): string | undefined {
  const { postId, winnerPostId } = readRecord(readRecord(entry).metadata);
  return [postId, winnerPostId].find(
    (id): id is string => typeof id === 'string' && id.length > 0,
  );
}

/** Computed from the brand's own measurements, never from free text. */
function isMeasuredInsight(insight: unknown): boolean {
  const { category, source } = readRecord(insight);
  if (typeof source !== 'string') return false;
  return (
    ANALYTICS_INSIGHT_SOURCES.some((prefix) => source.startsWith(prefix)) ||
    (source === 'optimization_engine' &&
      (category === 'timing' || category === 'format'))
  );
}

function withoutRepeats(items: unknown[], known: unknown[]): unknown[] {
  return items.filter(
    (item) => !known.some((other) => isDeepStrictEqual(item, other)),
  );
}

/**
 * The day as an outside caller reads it: what was written without YouTube, plus
 * the app's items that are known to come from other platforms. Anything else is
 * left out, because its text does not say where it came from.
 */
export function readDailyBodyWithoutYoutube(
  metadata: unknown,
  { hasYoutubeHistory, postIdsOffYoutube }: DailyMemoryProof,
): DailyMemoryBody {
  const { withoutYoutube, ...app } = readStoredMemory(metadata);
  const outside = readDailyBody(withoutYoutube);
  const entries = app.entries.filter((entry) => {
    const postId = readEntryPostId(entry);
    return postId !== undefined && postIdsOffYoutube.has(postId);
  });
  const insights = hasYoutubeHistory
    ? []
    : app.insights.filter(isMeasuredInsight);
  return {
    entries: [...outside.entries, ...withoutRepeats(entries, outside.entries)],
    insights: [
      ...outside.insights,
      ...withoutRepeats(insights, outside.insights),
    ],
    metrics: hasYoutubeHistory ? outside.metrics : app.metrics,
  };
}
