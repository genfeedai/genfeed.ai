import {
  isYoutubeHiddenFrom,
  isYoutubePlatform,
} from '@api/action-origin/youtube-app-only.policy';
import {
  isPublishedToYoutubeValue,
  loadHiddenYoutubeEntityIds,
} from '@api/collections/activities/utils/hidden-youtube-activities.util';
import { readBreakoutRemixPayload } from '@api/services/notifications/inbox/inbox-breakout.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { SOCIAL_REPLY_NOTIFICATION_TOPIC } from '@genfeedai/contracts/interfaces';
import type { Prisma } from '@genfeedai/prisma';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import { traced } from '@libs/tracing/traced';

type InboxYoutubeRow = {
  activity: {
    data: Prisma.JsonValue;
    entityId: string | null;
    entityModel: string | null;
    organizationId: string | null;
  } | null;
  event: { payload: Prisma.JsonValue };
  topic: string;
};

function conversationIdOf(row: InboxYoutubeRow): string | null {
  const { payload } = row.event;
  return row.topic === SOCIAL_REPLY_NOTIFICATION_TOPIC &&
    isRecord(payload) &&
    typeof payload.newestConversationId === 'string'
    ? payload.newestConversationId
    : null;
}

/**
 * Leaves the alerts about YouTube out of an inbox page for a caller outside the
 * Genfeed app: a published post, a breakout, or replies on a YouTube account.
 */
export const withoutHiddenYoutubeAlerts = traced(
  'withoutHiddenYoutubeAlerts',
  async <R extends InboxYoutubeRow>(
    prisma: PrismaService,
    organizationId: string,
    page: R[],
  ): Promise<R[]> => {
    if (!page.length || !isYoutubeHiddenFrom()) return page;

    const conversationIds = page
      .map(conversationIdOf)
      .filter((id): id is string => id !== null);
    const [hiddenEntityIds, conversations] = await Promise.all([
      loadHiddenYoutubeEntityIds(
        prisma,
        page.flatMap(({ activity }) => (activity ? [activity] : [])),
      ),
      conversationIds.length
        ? prisma.socialConversation.findMany({
            select: { id: true, platform: true },
            where: scopedWhere(organizationId, { id: { in: conversationIds } }),
          })
        : [],
    ]);
    const hiddenConversationIds = new Set(
      conversations
        .filter(({ platform }) => isYoutubePlatform(platform))
        .map(({ id }) => id),
    );

    return page.filter((row) => {
      const { activity, event, topic } = row;
      const conversationId = conversationIdOf(row);
      const value = isRecord(activity?.data) ? activity.data.value : null;
      return !(
        (activity?.entityId && hiddenEntityIds.has(activity.entityId)) ||
        isPublishedToYoutubeValue(value) ||
        isYoutubePlatform(
          readBreakoutRemixPayload(topic, event.payload)?.platform,
        ) ||
        (conversationId && hiddenConversationIds.has(conversationId))
      );
    });
  },
);
