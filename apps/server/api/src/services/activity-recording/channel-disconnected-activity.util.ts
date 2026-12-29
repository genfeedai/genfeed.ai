import type { CredentialDocument } from '@api/collections/credentials/credential.types';
import type { RecordActivityInput } from '@api/services/activity-recording/activity-recording.types';
import type { AlertEmailNotificationPayload } from '@api/services/notifications/workflow-notifications/workflow-notification.constants';
import {
  ActivityKey,
  ActivitySource,
  formatPlatformLabel,
  fromPrismaCredentialPlatform,
} from '@genfeedai/contracts';

/**
 * Tells the owner a connected account stopped working. The email says what to
 * do; the provider's own reason stays on the activity, for support.
 */
export function createChannelDisconnectedActivity(
  credential: Pick<
    CredentialDocument,
    | 'brandId'
    | 'externalHandle'
    | 'externalName'
    | 'id'
    | 'organizationId'
    | 'platform'
    | 'userId'
  >,
  reason: string,
): RecordActivityInput {
  const platform =
    formatPlatformLabel(
      fromPrismaCredentialPlatform(credential.platform) ?? credential.platform,
    ) ?? 'Channel';
  const payload: AlertEmailNotificationPayload = {
    credentialId: credential.id,
    event: 'channel_disconnected',
    kind: 'alert_email',
    label: credential.externalHandle ?? credential.externalName ?? platform,
    summary: `${platform} ended the connection to Genfeed. Posts scheduled on this account will fail until you reconnect it.`,
    version: 1,
  };
  return {
    alert: { payload },
    brandId: credential.brandId ?? null,
    key: ActivityKey.SOCIAL_INTEGRATION_DISCONNECTED,
    organizationId: credential.organizationId ?? null,
    source: ActivitySource.SOCIAL_INTEGRATION,
    userId: credential.userId ?? null,
    value: `${platform} disconnected: ${reason}`,
  };
}
