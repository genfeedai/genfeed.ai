import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { resolveOptionalProvider } from '@api/helpers/utils/module-ref/resolve-optional-provider.util';
import { XActivityWebhookService } from '@api/services/reply-bot/x-activity-webhook.service';
import { Public } from '@libs/decorators/public.decorator';
import { LoggerService } from '@libs/logger/logger.service';
import {
  BadRequestException,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpException,
  Optional,
  Post,
  Query,
  Req,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

/**
 * X Activity / Account Activity webhook pipe.
 * Register URL (when connecting): POST/GET /v1/webhooks/x-activity
 */
@ApiTags('Webhooks')
@AutoSwagger()
@Public()
@Controller('webhooks/x-activity')
export class XActivityWebhookController {
  private readonly constructorName = String(this.constructor.name);

  constructor(
    @Optional()
    private readonly xActivityWebhookService:
      | XActivityWebhookService
      | undefined,
    private readonly logger: LoggerService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  /**
   * CRC challenge (webhook registration).
   */
  @Get()
  @ApiOperation({ summary: 'X webhook CRC challenge' })
  handleCrc(@Query('crc_token') crcToken?: string) {
    if (!crcToken?.trim()) {
      throw new BadRequestException('crc_token is required');
    }

    try {
      return this.resolveService().handleCrcChallenge(crcToken.trim());
    } catch (error: unknown) {
      if (error instanceof HttpException) {
        throw error;
      }
      this.logger.warn(`${this.constructorName} CRC failed`, {
        error: error instanceof Error ? error.message : 'unknown',
      });
      throw new ServiceUnavailableException(
        'X webhook consumer secret is not configured',
      );
    }
  }

  /**
   * Event delivery. When X_ACTIVITY_WEBHOOK_ENABLED is off, accepts and no-ops.
   * `main.ts` mounts `express.raw` on this path so the signature is checked
   * against the exact bytes X signed.
   */
  @Post()
  @HttpCode(200)
  @ApiOperation({ summary: 'X Activity / Account Activity event intake' })
  async handleEvent(
    @Req() request: Request,
    @Headers('x-twitter-webhooks-signature') signature?: string,
  ): Promise<{
    enqueued: number;
    ignored: number;
    mode: string;
    status: string;
  }> {
    const result = await this.resolveService().receiveEvent(
      request.body,
      signature,
    );
    return {
      enqueued: result.enqueued,
      ignored: result.ignored,
      mode: result.mode,
      status: 'accepted',
    };
  }

  private resolveService(): XActivityWebhookService {
    if (this.xActivityWebhookService) {
      return this.xActivityWebhookService;
    }
    const resolved = resolveOptionalProvider(
      this.moduleRef,
      XActivityWebhookService,
    );
    if (resolved) {
      return resolved;
    }
    throw new ServiceUnavailableException(
      'X webhook processing is unavailable',
    );
  }
}
