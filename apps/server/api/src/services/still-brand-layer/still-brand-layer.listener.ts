import {
  GENERATION_OUTPUT_TERMINAL_EVENT,
  type GenerationOutputTerminalEvent,
} from '@api/collections/credits/constants/generation-output-events.constants';
import { StillBrandLayerService } from '@api/services/still-brand-layer/still-brand-layer.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';

/**
 * Lays the requested logo and headline over a still once it is delivered. Credits
 * sit below this service, so the billing step emits rather than calls. A
 * failure is logged and never reaches the billing step.
 */
@Traced()
@Injectable()
export class StillBrandLayerListener {
  private readonly context = { service: StillBrandLayerListener.name };

  constructor(
    private readonly brandLayer: StillBrandLayerService,
    private readonly logger: LoggerService,
  ) {}

  @OnEvent(GENERATION_OUTPUT_TERMINAL_EVENT, { async: true })
  async handleOutputTerminal(
    event: GenerationOutputTerminalEvent,
  ): Promise<void> {
    if (event.outcome !== 'settled') return;
    try {
      await this.brandLayer.apply(event.organizationId, event.ingredientId);
    } catch (error: unknown) {
      this.logger.error('Failed to lay the brand over a generated still', {
        ...this.context,
        error,
        ingredientId: event.ingredientId,
        organizationId: event.organizationId,
      });
    }
  }
}
