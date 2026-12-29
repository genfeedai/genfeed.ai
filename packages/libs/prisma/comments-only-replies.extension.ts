import { isRecord } from '@genfeedai/contracts/constants/type-guards.constant';

type WriteParams = {
  args: unknown;
  query: (args: unknown) => Promise<unknown>;
};
type WriteQuery = (params: WriteParams) => Promise<unknown>;

type RowWrites = {
  create: WriteQuery;
  createMany: WriteQuery;
  createManyAndReturn: WriteQuery;
  upsert: WriteQuery;
};

/** Rows a write would add. An upsert names them `create`, the others `data`. */
function rowsToAdd(args: unknown): Record<string, unknown>[] {
  if (!isRecord(args)) return [];
  const rows = args.create ?? args.data;
  return (Array.isArray(rows) ? rows : [rows]).filter(isRecord);
}

/** A segment of the brand's own thread is captured as a reply and is a post. */
function isCapturedReply(row: Record<string, unknown>): boolean {
  const settings = row.targetSettings;
  const capture = isRecord(settings) ? settings.extensionCapture : undefined;
  return (
    isRecord(capture) &&
    capture.publicationKind === 'reply' &&
    capture.isThreadSegment !== true
  );
}

function refusing(isReply: (row: Record<string, unknown>) => boolean) {
  const guard: WriteQuery = async ({ args, query }) => {
    if (rowsToAdd(args).some(isReply))
      throw new Error(
        'A reply is stored as a comment, never as a post. Use upsertComment.',
      );
    return query(args);
  };
  return {
    create: guard,
    createMany: guard,
    createManyAndReturn: guard,
    upsert: guard,
  };
}

/**
 * Refuses to add a reply to `posts` or `source_posts`, whoever writes it: every
 * reply is a comment. Rows an earlier version stored can still be updated.
 */
export function createCommentsOnlyRepliesExtension(): {
  query: { post: RowWrites; sourcePost: RowWrites };
} {
  return {
    query: {
      post: refusing(isCapturedReply),
      sourcePost: refusing((row) => row.kind === 'REPLY'),
    },
  };
}
