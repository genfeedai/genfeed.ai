import type {
  IPushDeliveryMessage,
  IPushDeliveryRequest,
  IPushDeliveryResponse,
} from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { Injectable } from '@nestjs/common';

const EXPO_PUSH_ENDPOINT = 'https://exp.host/--/api/v2/push/send';
const EXPO_PUSH_TIMEOUT_MS = 10_000;
const EXPO_PUSH_MAX_BATCH_SIZE = 100;
const RETRYABLE_HTTP_STATUS_CODES = new Set([408, 425, 429]);

interface ExpoPushTicket {
  status?: unknown;
  id?: unknown;
  message?: unknown;
  details?: { error?: unknown };
}

export class ExpoPushDeliveryError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    readonly statusCode: number | null,
  ) {
    super(message);
    this.name = ExpoPushDeliveryError.name;
  }
}

function isRetryableExpoStatus(statusCode: number | null): boolean {
  if (statusCode === null) {
    return true;
  }
  return statusCode >= 500 || RETRYABLE_HTTP_STATUS_CODES.has(statusCode);
}

function parseExpoTickets(body: unknown): ExpoPushTicket[] {
  if (typeof body !== 'object' || body === null) {
    throw new ExpoPushDeliveryError(
      'Expo push provider returned an invalid response',
      true,
      null,
    );
  }
  const data = Reflect.get(body, 'data');
  if (!Array.isArray(data)) {
    throw new ExpoPushDeliveryError(
      'Expo push provider returned a malformed ticket list',
      true,
      null,
    );
  }
  return data.map((entry) =>
    typeof entry === 'object' && entry !== null
      ? (entry as ExpoPushTicket)
      : {},
  );
}

@Injectable()
export class ExpoPushService {
  private readonly context = { service: ExpoPushService.name };

  constructor(private readonly loggerService: LoggerService) {}

  async sendPushMessages(
    request: IPushDeliveryRequest,
  ): Promise<IPushDeliveryResponse> {
    const messages = Array.isArray(request.messages) ? request.messages : [];
    if (messages.length === 0) {
      return { deliveredCount: 0, invalidTokens: [], ticketIds: [] };
    }

    let deliveredCount = 0;
    const invalidTokens: string[] = [];
    const ticketIds: string[] = [];

    for (
      let offset = 0;
      offset < messages.length;
      offset += EXPO_PUSH_MAX_BATCH_SIZE
    ) {
      const chunk = messages.slice(offset, offset + EXPO_PUSH_MAX_BATCH_SIZE);
      const chunkResult = await this.sendChunk(chunk);
      deliveredCount += chunkResult.deliveredCount;
      invalidTokens.push(...chunkResult.invalidTokens);
      ticketIds.push(...chunkResult.ticketIds);
    }

    return {
      deliveredCount,
      invalidTokens: [...new Set(invalidTokens)],
      ticketIds,
    };
  }

  private async sendChunk(
    chunk: readonly IPushDeliveryMessage[],
  ): Promise<IPushDeliveryResponse> {
    let statusCode: number | null = null;
    try {
      const response = await fetch(EXPO_PUSH_ENDPOINT, {
        body: JSON.stringify(
          chunk.map((message) => ({
            ...(message.badge === undefined ? {} : { badge: message.badge }),
            body: message.body,
            ...(message.data ? { data: message.data } : {}),
            sound: message.sound ?? 'default',
            title: message.title,
            to: message.to,
          })),
        ),
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        method: 'POST',
        signal: AbortSignal.timeout(EXPO_PUSH_TIMEOUT_MS),
      });

      statusCode = response.status;
      if (!response.ok) {
        await response.body?.cancel();
        throw new ExpoPushDeliveryError(
          `Expo push provider returned HTTP ${response.status}`,
          isRetryableExpoStatus(response.status),
          response.status,
        );
      }

      const tickets = parseExpoTickets(await response.json());
      let deliveredCount = 0;
      const invalidTokens: string[] = [];
      const ticketIds: string[] = [];

      for (const [index, ticket] of tickets.entries()) {
        if (ticket.status === 'ok') {
          deliveredCount += 1;
          if (typeof ticket.id === 'string' && ticket.id.trim().length > 0) {
            ticketIds.push(ticket.id);
          }
          continue;
        }
        const errorCode =
          ticket.details && typeof ticket.details.error === 'string'
            ? ticket.details.error
            : null;
        if (errorCode === 'DeviceNotRegistered') {
          const token = chunk[index]?.to;
          if (token) {
            invalidTokens.push(token);
          }
        } else {
          // A missing APNs or FCM credential only shows up here.
          this.loggerService.warn('Expo rejected a push message', {
            ...this.context,
            errorCode,
          });
        }
      }

      return { deliveredCount, invalidTokens, ticketIds };
    } catch (error: unknown) {
      const deliveryError =
        error instanceof ExpoPushDeliveryError
          ? error
          : new ExpoPushDeliveryError(
              error instanceof Error
                ? error.message
                : 'Expo push delivery failed',
              isRetryableExpoStatus(statusCode),
              statusCode,
            );
      this.loggerService.error(
        'Expo push delivery request failed',
        new Error('Expo push provider request failed'),
        {
          ...this.context,
          messageCount: chunk.length,
          retryable: deliveryError.retryable,
          statusCode: deliveryError.statusCode,
        },
      );
      throw deliveryError;
    }
  }
}
