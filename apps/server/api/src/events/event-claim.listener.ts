import { BETTER_AUTH_SESSION_CREATED_EVENT } from '@api/auth/better-auth/better-auth.constants';
import type { BetterAuthSessionCreatedEvent } from '@api/auth/better-auth/better-auth.types';
import { EventClaimService } from '@api/events/event-claim.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';

/** Imports event photos into the Library when a buyer who asked for it signs in. */
@Traced()
@Injectable()
export class EventClaimListener {
  constructor(
    private readonly claims: EventClaimService,
    private readonly loggerService: LoggerService,
  ) {}

  @OnEvent(BETTER_AUTH_SESSION_CREATED_EVENT)
  async handleSessionCreated(
    event: BetterAuthSessionCreatedEvent,
  ): Promise<void> {
    try {
      await this.claims.importForUser(event.userId);
    } catch (error: unknown) {
      // Never block sign-in over a photo import.
      this.loggerService.error('Event claim import failed', error);
    }
  }
}
