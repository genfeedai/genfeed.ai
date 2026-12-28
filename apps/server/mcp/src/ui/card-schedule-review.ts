import type {
  McpCard,
  McpCardIssue,
  McpCardScheduleReview,
  McpCardScheduleReviewChannel,
} from '@mcp/shared/interfaces/mcp-app.interface';
import {
  fact,
  record,
  rows,
  safeCardUrl,
  scheduleReviewButtons,
  summaryCard,
  text,
} from '@mcp/ui/card-fields';

/**
 * The review card drawn before posts are scheduled (#13003): each post with
 * its time, channels, settings and policy holds, and one closing card that
 * approves, sends back or rejects them.
 */

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : [];
}

function holdText(hold: Record<string, unknown>): string {
  return text(hold, 'detail') || text(hold, 'rule');
}

const LEADING_AT = /^@+/;

function channelLabel(channel: Record<string, unknown>): string {
  const handle = text(channel, 'accountHandle').replace(LEADING_AT, '');
  const account = handle ? `@${handle}` : text(channel, 'accountLabel');
  return [text(channel, 'platform') || 'channel', account]
    .filter(Boolean)
    .join(' · ');
}

/**
 * Every channel a post goes to, each with its account, time and own text.
 * A preview made before channels were sent names only their platforms.
 */
function reviewChannels(
  post: Record<string, unknown>,
  details: Record<string, unknown> | undefined,
): McpCardScheduleReviewChannel[] {
  const channels = rows(post.channels);
  if (channels.length === 0) {
    return strings(details?.channels).map((platform) => ({
      label: platform,
      scheduledAt: text(post, 'scheduledAt'),
      text: '',
      timezone: text(post, 'timezone'),
    }));
  }
  const postText = text(post, 'text');
  return channels.map((channel) => {
    const channelText = text(channel, 'text');
    return {
      label: channelLabel(channel),
      scheduledAt: text(channel, 'scheduledAt'),
      text: channelText === postText ? '' : channelText,
      timezone: text(channel, 'timezone'),
    };
  });
}

/** Whether this approval card is a scheduling review. */
export function readScheduleReview(
  data: Record<string, unknown>,
): Record<string, unknown> | undefined {
  const review = data.scheduleReview;
  return review && typeof review === 'object' ? record(review) : undefined;
}

/** Whether the card may approve the posts it shows. */
function canApproveReview(
  data: Record<string, unknown>,
  batch: Record<string, unknown>,
): boolean {
  return batch.isApprovableHere === true && data.canApproveInCard === true;
}

/**
 * One post's review lines, by its position in the batch. A post can be left
 * out only from a batch of several, all of them shown and approvable here.
 */
export function postScheduleReview(
  data: Record<string, unknown>,
  batch: Record<string, unknown>,
  review: Record<string, unknown>,
  post: Record<string, unknown>,
): McpCardScheduleReview | undefined {
  if (typeof post.index !== 'number') return undefined;
  const { index } = post;
  const details = rows(review.details).find((row) => row.index === index);
  const posts = rows(batch.posts);
  const total = typeof batch.total === 'number' ? batch.total : posts.length;
  return {
    approvalId: text(data, 'approvalId'),
    canLeaveOut:
      review.isBatch === true &&
      total > 1 &&
      posts.length === total &&
      canApproveReview(data, batch),
    channels: reviewChannels(post, details),
    holds: rows(review.policyHolds)
      .filter((hold) => hold.index === index)
      .map(holdText)
      .filter(Boolean),
    index,
    scheduledAt: text(post, 'scheduledAt'),
    settings: strings(details?.settings),
    timezone: text(post, 'timezone'),
  };
}

/** The closing card: what is waiting and the three answers. */
export function scheduleReviewSummary(
  data: Record<string, unknown>,
  batch: Record<string, unknown>,
  review: Record<string, unknown>,
): McpCard {
  const approvalId = text(data, 'approvalId');
  const posts = rows(batch.posts);
  const total = typeof batch.total === 'number' ? batch.total : posts.length;
  const omitted = Math.max(0, total - posts.length);
  const invalid = rows(batch.invalid).length;
  const canApprove = canApproveReview(data, batch);
  const issues: McpCardIssue[] = [
    ...rows(review.policyHolds)
      .filter((hold) => typeof hold.index !== 'number')
      .map((hold) => ({
        message: holdText(hold),
        severity: 'warning' as const,
      }))
      .filter((issue) => issue.message),
    ...(review.isPolicyCheckUnavailable === true
      ? [
          {
            message:
              'Genfeed could not check the brand policy just now. Its rules still apply when the posts are scheduled.',
            severity: 'warning' as const,
          },
        ]
      : []),
  ];
  const noun = (count: number) => (count === 1 ? 'post' : 'posts');
  return summaryCard(
    omitted > 0
      ? `+${omitted} more ${noun(omitted)}`
      : `${total} ${noun(total)} to review`,
    invalid > 0 ? fact('Left out as invalid', `${invalid}`) : [],
    {
      ...scheduleReviewButtons(approvalId, canApprove, total),
      description: canApprove
        ? 'Nothing is scheduled until you approve. Approve schedules exactly what you see here, once.'
        : `Nothing is scheduled yet. Read every post in Genfeed and approve there; Genfeed then schedules all ${total}.`,
      id: approvalId,
      isOnlyWhilePending: true,
      ...(issues.length ? { issues } : {}),
      linkLabel:
        omitted > 0 ? `Review all ${total} in Genfeed` : 'Review in Genfeed',
      status: 'pending_approval',
      url: safeCardUrl(text(data, 'nextStepUrl')),
    },
  );
}
