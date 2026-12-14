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
  UnprocessableEntityException,
  UseGuards,
} from '@nestjs/common';
import { InternalApiKeyGuard } from '@notifications/guards/internal-api-key.guard';
import {
  ExpoPushDeliveryError,
  ExpoPushService,
} from '@notifications/services/expo-push/expo-push.service';

@Controller('internal/push-deliveries')
@UseGuards(InternalApiKeyGuard)
export class PushDeliveriesController {
  constructor(private readonly expoPushService: ExpoPushService) {}

  @HttpCode(HttpStatus.OK)
  @Post()
  async deliver(
    @Body() payload: IPushDeliveryRequest,
  ): Promise<IPushDeliveryResponse> {
    try {
      return await this.expoPushService.sendPushMessages(payload);
    } catch (error: unknown) {
      if (error instanceof ExpoPushDeliveryError) {
        if (error.retryable) {
          throw new ServiceUnavailableException({
            message: 'Push delivery is temporarily unavailable',
            retryable: true,
          } satisfies IEmailDeliveryErrorResponse);
        }

        throw new UnprocessableEntityException({
          message: 'Push provider rejected delivery',
          retryable: false,
        } satisfies IEmailDeliveryErrorResponse);
      }

      throw error;
    }
  }
}
