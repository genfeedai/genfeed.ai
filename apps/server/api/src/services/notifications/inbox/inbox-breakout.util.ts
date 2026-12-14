import { inboxSourceHref } from '@api/services/notifications/inbox/inbox-collaboration.util';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import {
  BREAKOUT_REMIX_NOTIFICATION_TOPIC,
  type INotificationInboxAction,
} from '@genfeedai/contracts/interfaces';
import type { Prisma } from '@genfeedai/prisma';

type BreakoutRemixInboxPayload = {
  brandId: string;
  /** The channel the post broke out on. */
  platform: string | null;
  /** Query that opens the remix for the post the offer is about. */
  remixQuery: string;
  /** Query that opens the repurpose of the same post for another channel. */
  repurposeQuery: string;
};

/**
 * The channel a breakout offers to repurpose into (#13088): a post that works
 * on one network gets a business-audience draft on LinkedIn. A breakout on
 * LinkedIn itself offers no repurpose.
 */
const BREAKOUT_REPURPOSE_PLATFORM = 'linkedin';

/** A breakout offer; the inbox item opens the remix of the post in its brand. */
export function readBreakoutRemixPayload(
  topic: string,
  payload: Prisma.JsonValue,
): BreakoutRemixInboxPayload | null {
  if (
    topic !== BREAKOUT_REMIX_NOTIFICATION_TOPIC ||
    !payload ||
    typeof payload !== 'object' ||
    Array.isArray(payload) ||
    payload.kind !== 'breakout_remix_offer' ||
    payload.version !== 1 ||
    typeof payload.brandId !== 'string'
  ) {
    return null;
  }
  const postId = typeof payload.postId === 'string' ? payload.postId : null;
  const sourcePostId =
    typeof payload.sourcePostId === 'string' ? payload.sourcePostId : null;
  const postQuery = postId
    ? `PostId=${encodeURIComponent(postId.slice(0, 200))}`
    : sourcePostId
      ? `SourcePostId=${encodeURIComponent(sourcePostId.slice(0, 200))}`
      : null;
  if (!postQuery) return null;
  return {
    brandId: payload.brandId,
    platform:
      typeof payload.platform === 'string'
        ? payload.platform.slice(0, 40).toLowerCase()
        : null,
    remixQuery: `remix${postQuery}`,
    repurposeQuery: `repurpose${postQuery}`,
  };
}

/** Offers the breakout's repurpose on the brand's Outliers page, where it saves imports first. */
export function breakoutRepurposeAction(
  remix: BreakoutRemixInboxPayload,
  orgSlug: string,
  brandSlug: string | undefined,
): INotificationInboxAction | null {
  if (!brandSlug || remix.platform === BREAKOUT_REPURPOSE_PLATFORM) {
    return null;
  }
  // The picker hides the channel the post is already on.
  const from = remix.platform
    ? `&repurposeFrom=${encodeURIComponent(remix.platform)}`
    : '';
  const href = inboxSourceHref(
    orgSlug,
    brandSlug,
    `${APP_ROUTES.ANALYTICS.OUTLIERS}?${remix.repurposeQuery}${from}&repurposeTo=${BREAKOUT_REPURPOSE_PLATFORM}`,
  );
  if (!href) return null;
  return {
    href,
    kind: 'repurpose',
    platform: BREAKOUT_REPURPOSE_PLATFORM,
  };
}
