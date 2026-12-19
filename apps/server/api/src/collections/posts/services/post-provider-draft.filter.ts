import { TargetExecutionState } from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';

/**
 * A provider draft as a Prisma `where`: the target reads `published`, but the
 * provider holds it as a draft (a DEV draft, a TikTok Inbox upload).
 * Restates `isProviderDraftDelivered` (`@genfeedai/contracts`), which the spec
 * checks it against row for row.
 */
export const PROVIDER_DRAFT_WHERE: Prisma.PostWhereInput = {
  AND: [
    { targetExecutionState: TargetExecutionState.PUBLISHED },
    { externalId: { not: null } },
    { externalId: { not: '' } },
    { publicationDate: null },
    { publishedAt: null },
  ],
};

/**
 * Every row that is not a provider draft. Spelled out branch by branch rather
 * than as `NOT` over the filter above, because SQL `NOT` over a NULL column
 * drops the row instead of keeping it.
 */
export const NOT_PROVIDER_DRAFT_WHERE: Prisma.PostWhereInput = {
  OR: [
    { targetExecutionState: { not: TargetExecutionState.PUBLISHED } },
    { externalId: null },
    { externalId: '' },
    { publicationDate: { not: null } },
    { publishedAt: { not: null } },
  ],
};

/** Posts that are live: `published` and not a provider draft. */
export const PUBLISHED_AND_LIVE_WHERE: Prisma.PostWhereInput = {
  AND: [
    { targetExecutionState: TargetExecutionState.PUBLISHED },
    NOT_PROVIDER_DRAFT_WHERE,
  ],
};

/** Posts a "not posted" view lists: anything not live, provider drafts included. */
export const NOT_LIVE_WHERE: Prisma.PostWhereInput = {
  OR: [
    { targetExecutionState: { not: TargetExecutionState.PUBLISHED } },
    PROVIDER_DRAFT_WHERE,
  ],
};

/**
 * Posts whose release roll-up state is one of `states`: a provider draft counts
 * as `draft`, never as `published` (`releaseRollupTargetState`).
 */
export function postRollupExecutionStateFilter(
  states: TargetExecutionState | readonly TargetExecutionState[],
): Prisma.PostWhereInput {
  const requested: readonly TargetExecutionState[] =
    typeof states === 'string' ? [states] : states;
  return {
    OR: requested.map((state): Prisma.PostWhereInput => {
      switch (state) {
        case TargetExecutionState.PUBLISHED:
          return PUBLISHED_AND_LIVE_WHERE;
        case TargetExecutionState.DRAFT:
          return {
            OR: [
              { targetExecutionState: TargetExecutionState.DRAFT },
              PROVIDER_DRAFT_WHERE,
            ],
          };
        default:
          return { targetExecutionState: state };
      }
    }),
  };
}
