import { createHash } from 'node:crypto';
import type {
  ActivityPostSubject,
  RecordActivityInput,
} from '@api/services/activity-recording/activity-recording.types';
import type { AlertEmailNotificationPayload } from '@api/services/notifications/workflow-notifications/workflow-notification.constants';
import { htmlToText } from '@api/shared/utils/html-to-text/html-to-text.util';
import {
  ActivityEntityModel,
  ActivityKey,
  ActivitySource,
  formatPlatformLabel,
} from '@genfeedai/contracts';

const ALERT_POST_LABEL_LENGTH = 80;
const ALERT_REASON_LENGTH = 300;

export function describePostForAlert(
  post: Pick<ActivityPostSubject, 'description'>,
): string {
  const text = htmlToText(post.description ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) {
    return 'Scheduled post';
  }
  return text.length > ALERT_POST_LABEL_LENGTH
    ? `${text.slice(0, ALERT_POST_LABEL_LENGTH - 1)}…`
    : text;
}

/**
 * Tells the owner a post will not go out. The email names the post, the channel
 * and why.
 */
export function createPublishFailedActivity(
  post: ActivityPostSubject,
  reason: string,
  options?: { isRefusal: boolean },
): RecordActivityInput {
  const channel = formatPlatformLabel(post.platform) ?? 'its channel';
  const date = post.scheduledDate ? new Date(post.scheduledDate) : null;
  const scheduledFor =
    date && Number.isFinite(date.getTime()) ? date.toISOString() : null;
  const willMiss = scheduledFor && Date.parse(scheduledFor) > Date.now();
  const headline = willMiss
    ? `This post won’t go out on ${channel}`
    : `This post did not go out on ${channel}`;
  const due =
    scheduledFor && date
      ? date.toLocaleString('en-GB', {
          day: 'numeric',
          month: 'long',
          hour: '2-digit',
          minute: '2-digit',
          timeZone: 'UTC',
          timeZoneName: 'short',
        })
      : null;
  const summary = due
    ? `${willMiss ? 'Scheduled for' : 'It was due'} ${due}. ${reason.slice(0, ALERT_REASON_LENGTH)}`
    : `It was not published to ${channel}: ${reason.slice(0, ALERT_REASON_LENGTH)}`;
  const payload: AlertEmailNotificationPayload = {
    ...(post.brandId ? { brandId: post.brandId } : {}),
    postId: post.id,
    ...(due ? { headline } : {}),
    ...(post.credentialId ? { credentialId: post.credentialId } : {}),
    event: 'post_failed',
    kind: 'alert_email',
    label: describePostForAlert(post),
    summary,
    version: 1,
  };
  return {
    alert: {
      ...(options?.isRefusal
        ? {
            deduplicationKey: `post-refused/${post.organizationId}/${post.id}/${createHash('sha256').update(reason).digest('hex')}`,
          }
        : {}),
      payload,
    },
    brandId: post.brandId || null,
    entityId: post.id,
    entityModel: ActivityEntityModel.POST,
    key: ActivityKey.POST_FAILED,
    organizationId: post.organizationId || null,
    source: ActivitySource.POST,
    userId: post.userId || null,
    value: reason,
  };
}
