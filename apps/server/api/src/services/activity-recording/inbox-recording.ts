import type { RecordingClient } from '@api/services/activity-recording/activity-recording.core';
import {
  type OutboxEventInput,
  writeNotificationOutbox,
} from '@api/services/activity-recording/notification-outbox.writer';
import { traced } from '@libs/tracing/traced';

/** Record an inbox-only event in the producer's transaction. The delivery
 * trigger materializes the bell items. No channel has work to enqueue. */
export const recordInboxInTransaction = traced(
  'recordInboxInTransaction',
  async (
    tx: RecordingClient,
    event: OutboxEventInput & { organizationId: string },
    recipients: readonly string[],
  ) => {
    const result = await writeNotificationOutbox(
      tx,
      event,
      recipients.map((userId) => ({
        channel: 'in_app',
        provider: 'inbox',
        topic: event.eventKey,
        userId,
        isDelivered: true,
        idempotencyKey: `${event.deduplicationKey}/in_app/${userId}`,
      })),
    );
    return result.inboxUserIds;
  },
);
