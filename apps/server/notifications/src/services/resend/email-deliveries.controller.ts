import type {
  IEmailBatchDeliveryRequest,
  IEmailBatchDeliveryResponse,
  IEmailDeliveryErrorResponse,
  IEmailDeliveryRequest,
  IEmailDeliveryResponse,
  IEmailDeliveryStatusResponse,
} from '@genfeedai/contracts/interfaces';
import { EMAIL_BATCH_LIMIT } from '@genfeedai/contracts/interfaces';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  ServiceUnavailableException,
  UnprocessableEntityException,
  UseGuards,
} from '@nestjs/common';
import { InternalApiKeyGuard } from '@notifications/guards/internal-api-key.guard';
import {
  ResendEmailDeliveryError,
  ResendService,
} from '@notifications/services/resend/resend.service';

@Controller('internal/email-deliveries')
@UseGuards(InternalApiKeyGuard)
export class EmailDeliveriesController {
  constructor(private readonly resendService: ResendService) {}

  @Get()
  status(): IEmailDeliveryStatusResponse {
    return { isConfigured: this.resendService.isConfigured() };
  }

  @HttpCode(HttpStatus.OK)
  @Post('batch')
  deliverBatch(
    @Body() payload: IEmailBatchDeliveryRequest,
  ): Promise<IEmailBatchDeliveryResponse> {
    if (
      !Array.isArray(payload?.messages) ||
      !payload.messages.length ||
      payload.messages.length > EMAIL_BATCH_LIMIT ||
      typeof payload.idempotencyKey !== 'string' ||
      !payload.idempotencyKey.trim() ||
      payload.messages.some(
        (message) =>
          typeof message?.to !== 'string' ||
          typeof message.subject !== 'string' ||
          typeof message.html !== 'string',
      )
    ) {
      throw new BadRequestException('Invalid email batch');
    }
    return this.resendService.sendEmailBatch(payload);
  }

  @HttpCode(HttpStatus.OK)
  @Post()
  async deliver(
    @Body() payload: IEmailDeliveryRequest,
  ): Promise<IEmailDeliveryResponse> {
    try {
      const emailId = await this.resendService.sendEmail(payload);

      if (!emailId) {
        throw new ServiceUnavailableException({
          message: 'Email delivery is not configured',
          retryable: true,
        } satisfies IEmailDeliveryErrorResponse);
      }

      return { emailId };
    } catch (error: unknown) {
      if (error instanceof ServiceUnavailableException) {
        throw error;
      }

      if (error instanceof ResendEmailDeliveryError) {
        if (error.retryable) {
          throw new ServiceUnavailableException({
            message: 'Email delivery is temporarily unavailable',
            retryable: true,
          } satisfies IEmailDeliveryErrorResponse);
        }

        throw new UnprocessableEntityException({
          message: 'Email provider rejected delivery',
          retryable: false,
        } satisfies IEmailDeliveryErrorResponse);
      }

      throw error;
    }
  }
}
