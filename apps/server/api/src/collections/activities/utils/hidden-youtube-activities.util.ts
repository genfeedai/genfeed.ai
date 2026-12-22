import {
  isYoutubeHiddenFrom,
  isYoutubePlatform,
} from '@api/action-origin/youtube-app-only.policy';
import type { ActivityDocument } from '@api/collections/activities/schemas/activity.schema';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ActivityEntityModel } from '@genfeedai/contracts';
import { traced } from '@libs/tracing/traced';

const PUBLISHED_TO_YOUTUBE_PATTERN = /^Published to youtube\b/iu;

/** What an activity row says it is about. */
type ActivityEntityReference = {
  entityId?: string | null;
  entityModel?: string | null;
  organizationId?: string | null;
};

/** Entity ids of one model on the page. Older rows store it in lower case. */
function entityIdsOf(
  activities: readonly ActivityEntityReference[],
  entityModel: string,
): string[] {
  return [
    ...new Set(
      activities
        .filter(
          (activity) =>
            String(activity.entityModel ?? '').toLowerCase() ===
            entityModel.toLowerCase(),
        )
        .map((activity) => activity.entityId)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
}

/** True for the line an activity stores when a post went live on YouTube. */
export function isPublishedToYoutubeValue(value: unknown): boolean {
  return typeof value === 'string' && PUBLISHED_TO_YOUTUBE_PATTERN.test(value);
}

/**
 * The entities on these rows that are about YouTube: a post on YouTube, a
 * YouTube account, or a breakout found there. Empty for an in-app caller.
 */
export const loadHiddenYoutubeEntityIds = traced(
  'loadHiddenYoutubeEntityIds',
  async (
    prisma: PrismaService,
    activities: readonly ActivityEntityReference[],
  ): Promise<ReadonlySet<string>> => {
    if (!activities.length || !isYoutubeHiddenFrom()) return new Set();

    const organizationId = {
      in: [
        ...new Set(
          activities
            .map((activity) => activity.organizationId)
            .filter((id): id is string => Boolean(id)),
        ),
      ],
    };
    const postIds = entityIdsOf(activities, ActivityEntityModel.POST);
    const credentialIds = entityIdsOf(activities, 'Credential');
    const responseIds = entityIdsOf(activities, 'BreakoutResponse');
    const [posts, credentials, responses] = await Promise.all([
      // tenant-scope-ignore: filtered by organizationId; a deleted YouTube post still has to be recognised, or its activity would be shown
      prisma.post.findMany({
        select: {
          credential: { select: { platform: true } },
          id: true,
          platform: true,
        },
        where: { id: { in: postIds }, organizationId },
      }),
      // tenant-scope-ignore: filtered by organizationId; a deleted YouTube account still has to be recognised, or its activity would be shown
      prisma.credential.findMany({
        select: { id: true, platform: true },
        where: { id: { in: credentialIds }, organizationId },
      }),
      // tenant-scope-ignore: filtered by organizationId; a deleted YouTube breakout still has to be recognised, or its activity would be shown
      prisma.breakoutResponse.findMany({
        select: { id: true, platform: true },
        where: { id: { in: responseIds }, organizationId },
      }),
    ]);

    return new Set(
      [
        ...posts.map(({ credential, id, platform }) => ({
          id,
          platform: platform ?? credential?.platform,
        })),
        ...credentials,
        ...responses,
      ]
        .filter(({ platform }) => isYoutubePlatform(platform))
        .map(({ id }) => id),
    );
  },
);

/**
 * Leaves the activities about YouTube out of a listed page for a caller outside
 * the Genfeed app. Run it before the rows are folded and labelled, under the
 * list's tenant scope.
 */
export const withoutHiddenYoutubeActivities = traced(
  'withoutHiddenYoutubeActivities',
  async (
    prisma: PrismaService,
    activities: ActivityDocument[],
  ): Promise<ActivityDocument[]> => {
    if (!isYoutubeHiddenFrom()) return activities;
    const hiddenEntityIds = await loadHiddenYoutubeEntityIds(
      prisma,
      activities,
    );
    return activities.filter(
      (activity) =>
        !(activity.entityId && hiddenEntityIds.has(activity.entityId)) &&
        !isPublishedToYoutubeValue(activity.value),
    );
  },
);
