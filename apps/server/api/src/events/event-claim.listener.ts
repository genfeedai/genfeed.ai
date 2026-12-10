import { BETTER_AUTH_SESSION_CREATED_EVENT } from '@api/auth/better-auth/better-auth.constants';
import type { BetterAuthSessionCreatedEvent } from '@api/auth/better-auth/better-auth.types';
import { EventLibraryImportService } from '@api/events/event-library-import.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';

/** Imports a buyer's event photos into their Library when they sign in with the address they paid with. */
@Traced()
@Injectable()
export class EventClaimListener {
  constructor(
    private readonly library: EventLibraryImportService,
    private readonly loggerService: LoggerService,
  ) {}

  @OnEvent(BETTER_AUTH_SESSION_CREATED_EVENT)
  async handleSessionCreated(
    event: BetterAuthSessionCreatedEvent,
  ): Promise<void> {
    try {
      await this.library.importForUser(event.userId);
    } catch (error: unknown) {
      // Never block sign-in over a photo import.
      this.loggerService.error('Event claim import failed', error);
    }
  }
}
