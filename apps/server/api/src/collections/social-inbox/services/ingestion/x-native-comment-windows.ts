import { toPrismaJson } from '@genfeedai/prisma';
import { z } from 'zod';

/** X refuses an end time in the last ten seconds and indexes posts late. */
const X_SEARCH_DELAY_MS = 30_000;

const time = z.iso.datetime();
/** Conversations to read from `from` up to, not including, `to`. */
const windowSchema = z.object({
  from: time,
  postIds: z.array(z.string()),
  to: time,
});
const syncSchema = z.object({
  /** Comments written before this come only from a backfill. */
  activatedAt: time,
  backfill: z
    .object({
      /** Most it can have cost so far, in US dollars. */
      spentUsd: z.number(),
      windows: z.array(windowSchema),
    })
    .optional(),
  /** Posts whose comments were read up to `readThrough`. */
  postIds: z.array(z.string()),
  readThrough: time,
  /** Planned and not read yet: an interrupted sync goes on from here. */
  windows: z.array(windowSchema),
});

export type XCommentWindow = z.infer<typeof windowSchema>;
export type XCommentSync = z.infer<typeof syncSchema>;

export function readXCommentSync(stored: unknown): XCommentSync | null {
  const parsed = syncSchema.safeParse(stored);
  return parsed.success ? parsed.data : null;
}

export function writeXCommentSync(sync: XCommentSync) {
  return toPrismaJson(sync);
}

/** X takes whole seconds, so every bound is one. */
function toWholeSecond(date: Date): Date {
  return new Date(Math.floor(date.getTime() / 1000) * 1000);
}

export function searchableUntil(now: Date): Date {
  return toWholeSecond(new Date(now.getTime() - X_SEARCH_DELAY_MS));
}

/**
 * The windows that bring every post up to now. A post collected since the last
 * sync can have comments older than that sync, so it is read from its own start.
 */
export function planXCommentSync(
  sync: XCommentSync,
  posts: readonly { externalId: string; publishedAt: Date }[],
  now: Date,
): XCommentSync {
  const to = searchableUntil(now).toISOString();
  const known = new Set(sync.postIds);
  const covered = posts.filter((post) => known.has(post.externalId));
  const added = posts.filter((post) => !known.has(post.externalId));
  const oldest = Math.min(...added.map((post) => post.publishedAt.getTime()));
  const windows = [
    { from: sync.readThrough, posts: covered },
    {
      from: toWholeSecond(
        new Date(
          Math.max(
            Date.parse(sync.activatedAt),
            Number.isFinite(oldest) ? oldest : 0,
          ),
        ),
      ).toISOString(),
      posts: added,
    },
  ].flatMap((window) =>
    window.posts.length > 0 && window.from < to
      ? [
          {
            from: window.from,
            postIds: window.posts.map((post) => post.externalId),
            to,
          },
        ]
      : [],
  );
  return {
    ...sync,
    postIds: posts.map((post) => post.externalId),
    ...(to > sync.readThrough ? { readThrough: to } : {}),
    windows: [...sync.windows, ...windows],
  };
}

/**
 * What is left of a window after one page, newest first, or null when it is
 * done. The second of the oldest reply is read again: more can share it.
 */
export function remainingWindow(
  window: XCommentWindow,
  page: { hasMore: boolean; oldestAt: Date | null },
): XCommentWindow | null {
  if (!page.hasMore || !page.oldestAt) return null;
  const oldest = toWholeSecond(page.oldestAt).getTime();
  const next = oldest + 1000 < Date.parse(window.to) ? oldest + 1000 : oldest;
  return next > Date.parse(window.from)
    ? { ...window, to: new Date(next).toISOString() }
    : null;
}
