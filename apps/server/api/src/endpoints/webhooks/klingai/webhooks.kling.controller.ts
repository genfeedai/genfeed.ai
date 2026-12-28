import { KlingAIWebhookPayloadDto } from '@api/endpoints/webhooks/dto/klingai-webhook-payload.dto';
import { KlingWebhookService } from '@api/endpoints/webhooks/klingai/webhooks.kling.service';
import { WebhooksService } from '@api/endpoints/webhooks/webhooks.service';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { assertWebhookToken } from '@api/webhooks/webhook-token.util';
import { IngredientCategory } from '@genfeedai/contracts';
import { ConfigService } from '@libs/config/config.service';
import { Public } from '@libs/decorators/public.decorator';
import { LoggerService } from '@libs/logger/logger.service';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  Post,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';

@AutoSwagger()
@Public()
@Controller('webhooks/klingai')
export class KlingWebhookController {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly loggerService: LoggerService,
    private readonly klingWebhookService: KlingWebhookService,
    private readonly webhooksService: WebhooksService,
  ) {}

  @HttpCode(200)
  @Post('callback')
  async handleCallback(
    @Req() request: Request,
    @Body() payload: KlingAIWebhookPayloadDto,
  ) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    assertWebhookToken({
      configuredSecret: this.configService.get('KLINGAI_WEBHOOK_SECRET') as
        | string
        | undefined,
      loggerService: this.loggerService,
      request,
      secretEnvVar: 'KLINGAI_WEBHOOK_SECRET',
      url,
    });

    if (
      payload == null ||
      typeof payload !== 'object' ||
      Array.isArray(payload)
    ) {
      throw new BadRequestException('Webhook body is required');
    }

    try {
      this.loggerService.log(`${url} received`, {
        status: payload.task_status,
        taskId: payload.task_id,
      });

      // Handle metadata-based webhook processing if custom_id is present
      const customId = payload.custom_id;
      if (customId) {
        await this.klingWebhookService.handleCallback(payload);
      }

      const externalId = payload.task_id;
      const status = payload.task_status;

      if (status === 'succeed') {
        const { imageUrls, videoUrls } =
          this.klingWebhookService.extractMediaUrls(payload.task_result);

        for (const imageUrl of imageUrls) {
          await this.webhooksService.processMediaFromWebhook(
            'klingai',
            IngredientCategory.IMAGE,
            externalId || '',
            imageUrl,
          );
        }

        for (const videoUrl of videoUrls) {
          await this.webhooksService.processMediaFromWebhook(
            'klingai',
            IngredientCategory.VIDEO,
            externalId || '',
            videoUrl,
          );
        }

        if (imageUrls.length === 0 && videoUrls.length === 0) {
          this.loggerService.warn(
            `${url} succeeded but no media URLs detected`,
            { taskId: externalId },
          );
        }
      } else if (status === 'failed') {
        // Handle confirmed failed generation
        const errorMessage =
          typeof payload.task_error === 'string' &&
          payload.task_error.length > 0
            ? payload.task_error
            : payload.task_error != null
              ? JSON.stringify(payload.task_error)
              : 'Generation failed';
        await this.webhooksService.handleFailedGeneration(
          externalId || '',
          errorMessage,
        );
      }

      return { message: 'Webhook processed successfully', success: true };
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }
}
