import { CREDENTIAL_CONNECTED_EVENT } from '@api/collections/credentials/constants/credential-events.constants';
import type { CredentialConnectedEvent } from '@api/collections/credentials/credential.types';
import { WorkflowTemplateSeederService } from '@api/collections/workflows/services/workflow-template-seeder.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';

/**
 * A brand with a connected channel gets its measurement and learning loop
 * without anyone installing it: the six-hourly analytics sync, and the daily
 * promotion of its best posts into the brand's winners context (#12293).
 *
 * Both installs are idempotent, so a reconnect or a second channel changes
 * nothing. A failure is logged and never reaches the connect callback.
 */
@Traced()
@Injectable()
export class ConnectedChannelWorkflowsListener {
  constructor(
    private readonly seeder: WorkflowTemplateSeederService,
    private readonly logger: LoggerService,
  ) {}

  @OnEvent(CREDENTIAL_CONNECTED_EVENT)
  async handleCredentialConnected(
    event: CredentialConnectedEvent,
  ): Promise<void> {
    try {
      await this.seeder.ensureAnalyticsSyncWorkflows(
        event.userId,
        event.organizationId,
      );
      await this.seeder.ensureContentLoopAutopilotWorkflows(
        event.userId,
        event.organizationId,
      );
    } catch (error: unknown) {
      this.logger.warn('Could not install the loop for a connected channel', {
        credentialId: event.credentialId,
        error: error instanceof Error ? error.message : String(error),
        organizationId: event.organizationId,
      });
    }
  }
}
