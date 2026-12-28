import { vercelWebhookPayloadSchema } from '@api/endpoints/webhooks/vercel/webhooks.vercel.schema';
import { VercelWebhookService } from '@api/endpoints/webhooks/vercel/webhooks.vercel.service';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { Public } from '@libs/decorators/public.decorator';
import { LoggerService } from '@libs/logger/logger.service';
import { markSecurityEvent } from '@libs/logger/wide-event/wide-event.security';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import {
  BadRequestException,
  Controller,
  HttpCode,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';

@AutoSwagger()
@Public()
@Controller('webhooks/vercel')
export class VercelWebhookController {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly loggerService: LoggerService,
    private readonly vercelWebhookService: VercelWebhookService,
  ) {}

  @HttpCode(200)
  @Post('callback')
  async handleVercel(@Req() request: Request) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    // Get raw body (Buffer) for signature verification
    const rawBody = request.body as Buffer;
    const signature = request.headers['x-vercel-signature'] as string;

    // Validate webhook signature using raw body, before trusting or logging it.
    // A rejected request writes one short line and never the supplied value.
    if (!this.vercelWebhookService.validateSignature(rawBody, signature)) {
      markSecurityEvent('webhook_signature_invalid');
      this.loggerService.warn(`${url} invalid signature`);
      throw new UnauthorizedException('Invalid webhook signature');
    }

    try {
      const payload = this.parsePayload(rawBody);

      this.loggerService.log(`${url} received`, {
        id: payload.id,
        type: payload.type,
      });

      await this.vercelWebhookService.handleWebhook(payload);
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }

    return { success: true };
  }

  private parsePayload(rawBody: Buffer) {
    let json: unknown;
    try {
      json = JSON.parse(rawBody.toString());
    } catch {
      throw new BadRequestException('Webhook body is not valid JSON');
    }

    const parsed = vercelWebhookPayloadSchema.safeParse(json);
    if (!parsed.success) {
      throw new BadRequestException('Webhook body has an unexpected shape');
    }
    return parsed.data;
  }
}
