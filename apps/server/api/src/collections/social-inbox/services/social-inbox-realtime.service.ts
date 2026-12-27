import type { SocialConversationDocument } from '@api/collections/social-inbox/schemas/social-inbox.schema';
import { WebSocketPaths } from '@api/helpers/utils/websocket/websocket.util';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import type {
  SocialInboxRealtimeEvent,
  SocialInboxSyncRealtimeEvent,
} from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import { Injectable, Optional } from '@nestjs/common';

@Traced()
@Injectable()
export class SocialInboxRealtimeService {
  constructor(
    @Optional()
    private readonly notificationsPublisher?: NotificationsPublisherService,
  ) {}

  async emit(
    conversation: Pick<
      SocialConversationDocument,
      'brandId' | 'id' | 'organizationId'
    >,
    kind: SocialInboxRealtimeEvent['kind'],
  ): Promise<void> {
    if (!this.notificationsPublisher) {
      return;
    }

    const { brandId, id: conversationId, organizationId } = conversation;
    const payload: SocialInboxRealtimeEvent = { conversationId, kind };
    await Promise.allSettled([
      this.notificationsPublisher.emit(
        WebSocketPaths.socialInbox(organizationId),
        payload,
        { brandId, organizationId },
      ),
      this.notificationsPublisher.emit(
        WebSocketPaths.socialConversation(conversationId),
        payload,
        { brandId, organizationId },
      ),
    ]);
  }

  /** Never throws: a lost progress notice must not fail the sync job. */
  async emitSyncResult(
    scope: { brandId?: string; organizationId: string },
    event: SocialInboxSyncRealtimeEvent,
  ): Promise<void> {
    if (!this.notificationsPublisher) {
      return;
    }

    await Promise.allSettled([
      this.notificationsPublisher.emit(
        WebSocketPaths.socialInbox(scope.organizationId),
        event,
        { brandId: scope.brandId, organizationId: scope.organizationId },
      ),
    ]);
  }
}
