import {
  GENERATION_OUTPUT_TERMINAL_EVENT,
  type GenerationOutputTerminalEvent,
} from '@api/collections/credits/constants/generation-output-events.constants';
import { GenerationJudgeService } from '@api/services/generation-judge/generation-judge.service';
import {
  MEDIA_READY_EVENT,
  type MediaReadyEvent,
} from '@api/services/output-check/output-check.constants';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';

/**
 * Starts the check when a generated output is delivered. Credits
 * sit below this service, so the billing step emits rather than calls. A
 * failure is logged and never reaches the billing step.
 */
@Traced()
@Injectable()
export class GenerationJudgeListener {
  private readonly context = { service: GenerationJudgeListener.name };

  constructor(
    private readonly judge: GenerationJudgeService,
    private readonly logger: LoggerService,
  ) {}

  @OnEvent(GENERATION_OUTPUT_TERMINAL_EVENT, { async: true })
  async handleOutputTerminal(
    event: GenerationOutputTerminalEvent,
  ): Promise<void> {
    if (event.outcome === 'settled') await this.check(event);
  }

  @OnEvent(MEDIA_READY_EVENT, { async: true })
  async handleMediaReady(event: MediaReadyEvent): Promise<void> {
    await this.check(event);
  }

  private async check(event: MediaReadyEvent): Promise<void> {
    try {
      await this.judge.judge(event.organizationId, event.ingredientId);
    } catch (error: unknown) {
      this.logger.error('Failed to judge a generated output', {
        ...this.context,
        error,
        ingredientId: event.ingredientId,
        organizationId: event.organizationId,
      });
    }
  }
}
