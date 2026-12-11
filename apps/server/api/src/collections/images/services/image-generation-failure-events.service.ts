import { GenerationEventWebhookService } from '@api/services/webhook-client/generation-event-webhook.service';
import { FailedGenerationService } from '@api/shared/services/failed-generation/failed-generation.service';
import { Injectable } from '@nestjs/common';

/** The two outbound notifications of a finished or failed image output. */
@Injectable()
export class ImageGenerationFailureEventsService {
  constructor(
    readonly failedGeneration: FailedGenerationService,
    readonly webhook: GenerationEventWebhookService,
  ) {}
}
