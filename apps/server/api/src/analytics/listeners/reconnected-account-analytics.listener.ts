import { PostAnalyticsCollectionStateService } from '@api/analytics/services/post-analytics-collection-state.service';
import { CREDENTIAL_CONNECTED_EVENT } from '@api/collections/credentials/constants/credential-events.constants';
import type { CredentialConnectedEvent } from '@api/collections/credentials/credential.types';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';

/**
 * A reconnected account gets its numbers back without anyone touching a post.
 * A failure is logged and never reaches the connect callback.
 */
@Traced()
@Injectable()
export class ReconnectedAccountAnalyticsListener {
  constructor(
    private readonly collectionState: PostAnalyticsCollectionStateService,
    private readonly logger: LoggerService,
  ) {}

  @OnEvent(CREDENTIAL_CONNECTED_EVENT)
  async handleCredentialConnected(
    event: CredentialConnectedEvent,
  ): Promise<void> {
    try {
      await this.collectionState.resumeAfterReconnect({
        brandId: event.brandId,
        credentialId: event.credentialId,
        organizationId: event.organizationId,
        platform: event.platform,
        reconnectedAt: new Date(),
      });
    } catch (error: unknown) {
      this.logger.warn('Could not resume analytics for a reconnected account', {
        credentialId: event.credentialId,
        error: error instanceof Error ? error.message : String(error),
        organizationId: event.organizationId,
      });
    }
  }
}
