import { createHash } from 'node:crypto';
import { HeygenWebhookService } from '@api/endpoints/webhooks/heygen/webhooks.heygen.service';
import { HeygenWebhookVerificationService } from '@api/endpoints/webhooks/heygen/webhooks.heygen.verification.service';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { Public } from '@libs/decorators/public.decorator';
import type { HeygenWebhookPayload } from '@libs/interfaces/webhook-payload.interface';
import { LoggerService } from '@libs/logger/logger.service';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import {
  BadRequestException,
  Controller,
  HttpCode,
  Post,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';

@AutoSwagger()
@Public()
@Controller('webhooks/heygen')
export class HeygenWebhookController {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly loggerService: LoggerService,
    private readonly heygenWebhookService: HeygenWebhookService,
    private readonly heygenWebhookVerificationService: HeygenWebhookVerificationService,
  ) {}

  /**
   * Receives deliveries for the endpoint registered with HeyGen.
   *
   * The URL registered there is bare — authenticity comes from the signature
   * over the body, not from anything in the request line. `main.ts` mounts
   * `express.raw` on this path so the bytes reach us exactly as they were
   * signed; the body is parsed only after the signature has been checked.
   */
  @HttpCode(200)
  @Post('callback')
  async handleCallback(@Req() request: Request) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    const rawBody = request.body;

    if (!Buffer.isBuffer(rawBody)) {
      this.loggerService.error(
        `${url} rejected — body was parsed before verification, signature cannot be checked`,
      );
      throw new BadRequestException('Raw webhook body is required');
    }

    this.heygenWebhookVerificationService.assertSignature(
      rawBody,
      request.headers.signature,
    );

    const payload = this.parsePayload(rawBody, url);
    const replayIdentity = this.getReplayIdentity(payload, rawBody);
    if (await this.heygenWebhookVerificationService.isReplay(replayIdentity)) {
      return { detail: 'Webhook already processed' };
    }

    try {
      this.loggerService.log(`${url} received`, {
        eventType: payload.event_type,
        videoId: payload.event_data?.video_id,
      });

      await this.heygenWebhookService.handleCallback(payload);

      return { detail: 'Webhook received' };
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      // The replay claim was taken before processing; releasing it here lets
      // HeyGen's retry (same signed event) be processed instead of being
      // suppressed as "already processed" for the whole replay window.
      await this.heygenWebhookVerificationService.releaseReplayClaim(
        replayIdentity,
      );
      throw error;
    }
  }

  private getReplayIdentity(
    payload: HeygenWebhookPayload,
    rawBody: Buffer,
  ): string {
    const eventType =
      typeof payload.event_type === 'string' ? payload.event_type : 'unknown';
    const resourceId =
      payload.event_data?.video_id ??
      payload.event_data?.callback_id ??
      payload.callback_id;
    return typeof resourceId === 'string' && resourceId.length > 0
      ? JSON.stringify([eventType, resourceId])
      : createHash('sha256').update(rawBody).digest('hex');
  }

  private parsePayload(rawBody: Buffer, url: string): HeygenWebhookPayload {
    let parsed: unknown;

    try {
      parsed = JSON.parse(rawBody.toString());
    } catch (error: unknown) {
      this.loggerService.error(`${url} body is not valid JSON`, error);
      throw new BadRequestException('Webhook body must be valid JSON');
    }

    if (parsed == null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new BadRequestException('Webhook body is required');
    }

    return parsed as HeygenWebhookPayload;
  }
}
