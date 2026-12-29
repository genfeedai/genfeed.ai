import {
  isYoutubeHiddenFrom,
  YOUTUBE_SPELLINGS,
} from '@api/action-origin/youtube-app-only.policy';
import { hasHiddenYoutubeHistory } from '@api/action-origin/youtube-app-only.records';
import { PERFORMANCE_WINNER_SOURCE } from '@api/services/harness/harness-context-sources.util';
import { Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

/*
 * Agent memories and the knowledge entries copied from them. What a member
 * wrote stays readable everywhere. What was concluded from results is readable
 * outside the app only when it is known to be free of YouTube.
 */

/** Memories written by a job that sums up the brand's own measurements. */
const MEASURED_SOURCE_TYPES = [
  'campaign-orchestrator',
  'campaign-winner-extraction',
];

/** Kinds that state what performed, whoever wrote them. */
const CONCLUSION_KINDS = ['pattern', 'winner'];

type HistoryClient = Parameters<typeof hasHiddenYoutubeHistory>[0];

/** Marks a memory an outside caller writes: that caller never saw YouTube. */
export function memoryOriginMetadata(): {
  metadata?: { isFromOutsideApp: true };
} {
  return isYoutubeHiddenFrom() ? { metadata: { isFromOutsideApp: true } } : {};
}

/** The memories a caller may read, as a fragment to spread; `{}` for the app. */
export const visibleMemoryWhere = traced(
  'visibleMemoryWhere',
  async (
    client: HistoryClient,
    organizationId: string,
  ): Promise<{ AND?: Prisma.AgentMemoryWhereInput[] }> => {
    if (!isYoutubeHiddenFrom()) return {};
    const hasHistory = await hasHiddenYoutubeHistory(client, organizationId);
    return {
      AND: [
        {
          OR: [{ platform: null }, { platform: { notIn: YOUTUBE_SPELLINGS } }],
        },
        {
          OR: [
            { metadata: { equals: true, path: ['isFromOutsideApp'] } },
            ...(hasHistory
              ? []
              : [{ sourceType: { in: MEASURED_SOURCE_TYPES } }]),
            {
              AND: [
                {
                  OR: [
                    { sourceType: null },
                    { sourceType: { notIn: MEASURED_SOURCE_TYPES } },
                  ],
                },
                { OR: [{ kind: null }, { kind: { notIn: CONCLUSION_KINDS } }] },
              ],
            },
          ],
        },
      ],
    };
  },
);

/**
 * The same rule for the similarity query, where `e` is the knowledge entry and
 * `m` the memory it was copied from, if any. An entry can also carry its own
 * platform and source, as a promoted winner does.
 */
export const visibleMemoryEntrySql = traced(
  'visibleMemoryEntrySql',
  async (
    client: HistoryClient,
    organizationId: string,
  ): Promise<Prisma.Sql> => {
    if (!isYoutubeHiddenFrom()) return Prisma.empty;
    const hasHistory = await hasHiddenYoutubeHistory(client, organizationId);
    const measured = Prisma.join(MEASURED_SOURCE_TYPES);
    const isMeasuredVisible = !hasHistory;
    return Prisma.sql`
      AND lower(COALESCE(e."data"->'metadata'->>'platform', '')) <> 'youtube'
      AND (
        COALESCE(e."data"->'metadata'->>'source', '') <> ${PERFORMANCE_WINNER_SOURCE}
        OR NULLIF(e."data"->'metadata'->>'platform', '') IS NOT NULL
      )
      AND (
        m."id" IS NOT NULL
        OR ${isMeasuredVisible}
        OR COALESCE(e."data"->'metadata'->>'source', '') NOT IN (${measured})
      )
      AND (
        m."id" IS NULL
        OR (
          lower(COALESCE(m."platform", '')) <> 'youtube'
          AND (
            COALESCE(m."metadata"->>'isFromOutsideApp', '') = 'true'
            OR (${isMeasuredVisible} AND COALESCE(m."sourceType", '') IN (${measured}))
            OR (
              COALESCE(m."sourceType", '') NOT IN (${measured})
              AND COALESCE(m."kind", '') NOT IN (${Prisma.join(CONCLUSION_KINDS)})
            )
          )
        )
      )`;
  },
);
