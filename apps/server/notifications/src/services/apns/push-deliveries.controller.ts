import type {
  IEmailDeliveryErrorResponse,
  IPushDeliveryRequest,
  IPushDeliveryResponse,
} from '@genfeedai/contracts/interfaces';
import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { InternalApiKeyGuard } from '@notifications/guards/internal-api-key.guard';
import {
  ApnsService,
  ApnsUnavailableError,
} from '@notifications/services/apns/apns.service';

@Controller('internal/push-deliveries')
@UseGuards(InternalApiKeyGuard)
export class PushDeliveriesController {
  constructor(private readonly apnsService: ApnsService) {}

  @HttpCode(HttpStatus.OK)
  @Post()
  async deliver(
    @Body() payload: IPushDeliveryRequest,
  ): Promise<IPushDeliveryResponse> {
    try {
      return await this.apnsService.sendPushMessages(payload);
    } catch (error: unknown) {
      if (error instanceof ApnsUnavailableError) {
        throw new ServiceUnavailableException({
          message: 'Push delivery is temporarily unavailable',
          retryable: true,
        } satisfies IEmailDeliveryErrorResponse);
      }
      throw error;
    }
  }
}
