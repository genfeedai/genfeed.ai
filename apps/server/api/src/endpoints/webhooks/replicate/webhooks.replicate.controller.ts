import { ReplicateWebhookPayloadDto } from '@api/endpoints/webhooks/dto/replicate-webhook-payload.dto';
import { ReplicateWebhookVerificationService } from '@api/endpoints/webhooks/replicate/webhooks.replicate.verification.service';
import { ReplicateWebhookQueueService } from '@api/endpoints/webhooks/replicate/webhooks.replicate-queue.service';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { ConfigService } from '@libs/config/config.service';
import { Public } from '@libs/decorators/public.decorator';
import type { ReplicateWebhookPayload } from '@libs/interfaces/webhook-payload.interface';
import { LoggerService } from '@libs/logger/logger.service';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import {
  Body,
  Controller,
  HttpCode,
  HttpException,
  HttpStatus,
  Post,
  Query,
  type RawBodyRequest,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import { validateWebhook } from 'replicate';

@AutoSwagger()
@Public()
@Controller('webhooks/replicate')
export class ReplicateWebhookController {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly loggerService: LoggerService,
    private readonly verificationService: ReplicateWebhookVerificationService,
    private readonly webhookQueueService: ReplicateWebhookQueueService,
  ) {}

  /**
   * Validates the webhook signature from Replicate.
   * Fails closed when the signing secret is missing — an unauthenticated
   * public endpoint must not accept callbacks it cannot authenticate.
   */
  private async validateWebhookSignature(
    request: RawBodyRequest<Request>,
    payload: ReplicateWebhookPayload,
  ): Promise<void> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(`${url} received`, payload);

    const secret = this.configService.get('REPLICATE_WEBHOOK_SIGNING_SECRET') as
      | string
      | undefined;

    // Blank counts as unset (same fail-closed contract as assertWebhookToken).
    if (!secret?.trim()) {
      this.loggerService.error(
        `${url} webhook rejected — REPLICATE_WEBHOOK_SIGNING_SECRET is not configured. Set it so Replicate callbacks can be authenticated.`,
      );
      throw new HttpException('Webhook is invalid', HttpStatus.UNAUTHORIZED);
    }

    if (!Buffer.isBuffer(request.rawBody) || request.rawBody.length === 0) {
      throw new HttpException('Webhook is invalid', HttpStatus.UNAUTHORIZED);
    }

    const requestData = {
      // The SDK reserializes objects and strips a BOM from typed arrays.
      body: request.rawBody.toString('utf8'),
      id: request.headers['webhook-id'] as string,
      secret,
      signature: request.headers['webhook-signature'] as string,
      timestamp: request.headers['webhook-timestamp'] as string,
    };

    const isWebhookValid = await validateWebhook(requestData);

    if (!isWebhookValid) {
      throw new HttpException('Webhook is invalid', HttpStatus.UNAUTHORIZED);
    }

    this.loggerService.log(`${url} webhook validated`, payload);
  }

  @HttpCode(200)
  @Post('callback')
  async handleCallback(
    @Req() request: RawBodyRequest<Request>,
    @Body() payload: ReplicateWebhookPayloadDto,
    @Query('workflowContinuationId') workflowContinuationId?: string,
  ) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      // Step 1: Validate webhook signature (synchronous, fail-closed)
      await this.validateWebhookSignature(request, payload);

      // Step 2: Suppress replays of an already-handled delivery. Must run
      // before the 200, otherwise a captured callback replayed concurrently
      // would be processed twice.
      const webhookId = request.headers['webhook-id'];
      const isReplay = await this.verificationService.isReplay(webhookId);

      if (isReplay) {
        return { detail: 'Webhook already processed' };
      }

      // Step 3: Durably enqueue finalization on BullMQ before returning 200.
      // If enqueue fails, release the replay claim and return 503 so the
      // provider retries instead of silently losing the signed callback.
      try {
        await this.webhookQueueService.enqueue(payload, workflowContinuationId);
      } catch (enqueueError: unknown) {
        await this.verificationService
          .releaseReplay?.(webhookId)
          .catch((releaseError: unknown) => {
            this.loggerService.warn(`${url} failed to release replay claim`, {
              error: releaseError,
              webhookId,
            });
          });
        this.loggerService.error(`${url} enqueue failed`, {
          error: enqueueError,
          payloadId: payload.id,
          status: payload.status,
        });
        if (enqueueError instanceof HttpException) {
          throw enqueueError;
        }
        throw new HttpException(
          'Failed to queue webhook for processing',
          HttpStatus.SERVICE_UNAVAILABLE,
        );
      }

      return { detail: 'Webhook processed' };
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }
}
