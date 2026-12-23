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
): RecordActivityInput {
  const payload: AlertEmailNotificationPayload = {
    ...(post.credentialId ? { credentialId: post.credentialId } : {}),
    event: 'post_failed',
    kind: 'alert_email',
    label: describePostForAlert(post),
    summary: `It was not published to ${formatPlatformLabel(post.platform) ?? 'its channel'}: ${reason.slice(0, ALERT_REASON_LENGTH)}`,
    version: 1,
  };
  return {
    alert: { payload },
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
