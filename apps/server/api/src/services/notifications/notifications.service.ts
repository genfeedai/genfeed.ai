import { describeDeliveryFailureCause } from '@api/services/notifications/delivery-failure-cause.util';
import {
  SystemNotificationDeliveryError,
  systemNotificationStatusCode,
} from '@api/services/notifications/system-notification-delivery.error';
import type {
  DiscordChannelTestFailure,
  DiscordTestChannel,
  EmailBatchDeliveryResult,
  IChannelDeliveryRequest,
  IChannelDeliveryResponse,
  IDiscordChannelTestResult,
  IDiscordTransportStatus,
  IEmailBatchDeliveryRequest,
  IEmailDeliveryErrorResponse,
  IEmailDeliveryRequest,
  IEmailDeliveryResponse,
  IEmailDeliveryStatusResponse,
  IPushDeliveryRequest,
  IPushDeliveryResponse,
} from '@genfeedai/contracts/interfaces';
import { EMAIL_BATCH_CONTENT_TYPE } from '@genfeedai/contracts/interfaces';
import { ConfigService } from '@libs/config/config.service';
import type {
  SystemEvent,
  SystemNotificationDeliveryRequest,
  SystemNotificationTarget,
} from '@libs/interfaces/system-event.interface';
import { LoggerService } from '@libs/logger/logger.service';
import { safeFetch } from '@libs/security/destination-guard';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

export class EmailDeliveryError extends Error {
  constructor(
    readonly retryable: boolean,
    readonly statusCode?: number,
    cause?: unknown,
  ) {
    super(`Email delivery failed (status ${statusCode ?? 'unknown'})`, {
      cause,
    });
    this.name = EmailDeliveryError.name;
  }
}

/** A channel message the notifications service did not accept. */
export class ChannelDeliveryError extends Error {
  constructor(
    readonly retryable: boolean,
    readonly statusCode?: number,
    cause?: unknown,
  ) {
    super(`Channel delivery failed (status ${statusCode ?? 'unknown'})`, {
      cause,
    });
    this.name = ChannelDeliveryError.name;
  }
}

/** A push batch the notifications service did not accept. */
export class PushDeliveryError extends Error {
  constructor(
    readonly retryable: boolean,
    readonly statusCode?: number,
    cause?: unknown,
  ) {
    super(`Push delivery failed (status ${statusCode ?? 'unknown'})`, {
      cause,
    });
    this.name = PushDeliveryError.name;
  }
}

function readPushDeliveryResponse(
  value: unknown,
): IPushDeliveryResponse | null {
  if (typeof value !== 'object' || value === null) return null;
  const deliveredCount = Reflect.get(value, 'deliveredCount');
  const invalidTokens = Reflect.get(value, 'invalidTokens');
  const isConfigured = Reflect.get(value, 'isConfigured');
  const messageIds = Reflect.get(value, 'messageIds');
  if (
    typeof deliveredCount !== 'number' ||
    !Array.isArray(invalidTokens) ||
    typeof isConfigured !== 'boolean' ||
    !Array.isArray(messageIds)
  ) {
    return null;
  }
  return {
    deliveredCount,
    invalidTokens: invalidTokens.filter(
      (token): token is string => typeof token === 'string',
    ),
    isConfigured,
    messageIds: messageIds.filter((id): id is string => typeof id === 'string'),
  };
}

function readChannelDeliveryResponse(
  value: unknown,
): IChannelDeliveryResponse | null {
  if (typeof value !== 'object' || value === null) return null;
  const status = Reflect.get(value, 'status');
  const messageId = Reflect.get(value, 'messageId');
  const reason = Reflect.get(value, 'reason');
  if (status === 'delivered' && typeof messageId === 'string' && messageId) {
    return { messageId, status };
  }
  if (status === 'skipped' && typeof reason === 'string' && reason) {
    return { reason: reason.slice(0, 200), status };
  }
  return null;
}

const DISCORD_CHANNEL_TEST_FAILURES: readonly DiscordChannelTestFailure[] = [
  'bot_not_configured',
  'bot_not_ready',
  'channel_id_missing',
  'channel_unreachable',
  'send_failed',
];

function readDiscordChannelTestResult(
  value: unknown,
): IDiscordChannelTestResult | null {
  if (typeof value !== 'object' || value === null) return null;
  const status = Reflect.get(value, 'status');
  const reason = Reflect.get(value, 'reason');
  if (status === 'delivered') return { status };
  const failure = DISCORD_CHANNEL_TEST_FAILURES.find(
    (known) => known === reason,
  );
  return status === 'skipped' && failure ? { reason: failure, status } : null;
}

function readDiscordTransportStatus(
  value: unknown,
): IDiscordTransportStatus | null {
  if (typeof value !== 'object' || value === null) return null;
  const isBotConfigured = Reflect.get(value, 'isBotConfigured');
  const isBotReady = Reflect.get(value, 'isBotReady');
  const missingChannels = Reflect.get(value, 'missingChannels');
  if (
    typeof isBotConfigured !== 'boolean' ||
    typeof isBotReady !== 'boolean' ||
    !Array.isArray(missingChannels)
  )
    return null;
  return {
    isBotConfigured,
    isBotReady,
    missingChannels: missingChannels
      .filter((name): name is string => typeof name === 'string')
      .slice(0, 10),
  };
}

function isRetryableEmailDeliveryStatus(
  statusCode: number | undefined,
): boolean {
  return (
    statusCode === undefined ||
    statusCode === 401 ||
    statusCode === 403 ||
    statusCode === 404 ||
    statusCode === 408 ||
    statusCode === 425 ||
    statusCode === 429 ||
    statusCode >= 500
  );
}

/**
 * Synchronous client for the notifications service's internal endpoints.
 * Every notification is recorded through the activity recording API (#5197);
 * the durable delivery worker calls these methods to hand a claimed delivery
 * to its provider and waits for the acknowledgement.
 */
@Traced()
@Injectable()
export class NotificationsService {
  private readonly constructorName = this.constructor.name;
  private static readonly EMAIL_DELIVERY_TIMEOUT_MS = 10_000;
  private static readonly EMAIL_STATUS_TTL_MS = 60_000;
  private static readonly EMAIL_STATUS_RETRY_MS = 10_000;
  private static readonly EMAIL_STATUS_TIMEOUT_MS = 3_000;
  private emailDeliveryStatus:
    | { expiresAtMs: number; isConfigured: boolean }
    | undefined;
  private pendingEmailDeliveryStatus: Promise<boolean> | undefined;

  constructor(
    private readonly configService: ConfigService,
    private readonly logger: LoggerService,
  ) {}

  /** Request-time provider acceptance for durable and authentication email. */
  async systemNotificationStatus(): Promise<{
    discord: IDiscordTransportStatus | null;
    transportConfigured: boolean;
  }> {
    const result = await this.requestSystemNotifications();
    if (
      !result ||
      typeof result !== 'object' ||
      !('isAvailable' in result) ||
      result.isAvailable !== true
    )
      throw new Error('Invalid notifications status');
    return {
      discord: readDiscordTransportStatus(Reflect.get(result, 'discord')),
      transportConfigured: true,
    };
  }

  async deliverSystemNotification(
    event: SystemEvent,
    target: SystemNotificationTarget,
    idempotencyKey: string,
  ): Promise<void> {
    const result = await this.requestSystemNotifications({
      event,
      target,
      idempotencyKey,
    });
    if (
      !result ||
      typeof result !== 'object' ||
      !('delivered' in result) ||
      result.delivered !== true
    )
      throw new Error('Notification delivery was not acknowledged');
  }

  /** Posts a test message to one operator Discord channel and reports the outcome. */
  async testDiscordChannel(
    channel: DiscordTestChannel,
  ): Promise<IDiscordChannelTestResult> {
    const result = readDiscordChannelTestResult(
      await this.requestSystemNotifications(
        { channel },
        'discord-channel-test',
      ),
    );
    if (!result) throw new Error('Invalid Discord channel test response');
    return result;
  }

  private async requestSystemNotifications(
    delivery?: SystemNotificationDeliveryRequest | { channel: string },
    path?: string,
  ): Promise<unknown> {
    const endpoint = this.configService
      .get('GENFEEDAI_MICROSERVICES_NOTIFICATIONS_URL')
      ?.trim();
    const key = this.configService.get('GENFEEDAI_API_KEY')?.trim();
    if (!endpoint || !key)
      throw new Error('Notifications service is not configured');
    try {
      const base = new URL(endpoint.endsWith('/') ? endpoint : `${endpoint}/`);
      if (!['http:', 'https:'].includes(base.protocol))
        throw new Error('Invalid service URL');
      const response = await safeFetch(
        new URL(
          path
            ? `v1/internal/system-notifications/${path}`
            : 'v1/internal/system-notifications',
          base,
        ),
        {
          method: delivery ? 'POST' : 'GET',
          headers: {
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
          },
          ...(delivery ? { body: JSON.stringify(delivery) } : {}),
          signal: AbortSignal.timeout(15_000),
        },
        {
          allowedOrigins: [base.origin],
          allowPrivateNetwork: true,
          maxRedirects: 0,
        },
      );
      if (!response.ok) {
        await response.body?.cancel();
        throw new SystemNotificationDeliveryError(
          'Notifications service rejected delivery',
          response.status,
        );
      }
      return await response.json();
    } catch (error) {
      throw new SystemNotificationDeliveryError(
        'Notifications service request failed',
        systemNotificationStatusCode(error),
      );
    }
  }

  /**
   * Whether the notifications service can send email (it holds
   * `RESEND_API_KEY`; this process does not, so it asks). Cached for a minute
   * because the answer gates every auth request.
   *
   * No notifications URL or internal key means no mailer is reachable: `false`.
   * A failed check keeps the last answer, and before any answer assumes a
   * mailer exists, so an outage never silently disables email verification
   * where one is deployed.
   */
  async isEmailDeliveryConfigured(): Promise<boolean> {
    const notificationsUrl = this.configService
      .get('GENFEEDAI_MICROSERVICES_NOTIFICATIONS_URL')
      ?.trim();
    const internalApiKey = this.configService.get('GENFEEDAI_API_KEY')?.trim();
    if (!notificationsUrl || !internalApiKey) {
      return false;
    }

    const cached = this.emailDeliveryStatus;
    if (cached && Date.now() < cached.expiresAtMs) {
      return cached.isConfigured;
    }

    this.pendingEmailDeliveryStatus ??= this.loadEmailDeliveryStatus(
      notificationsUrl,
      internalApiKey,
    ).finally(() => {
      this.pendingEmailDeliveryStatus = undefined;
    });
    return this.pendingEmailDeliveryStatus;
  }

  private async loadEmailDeliveryStatus(
    notificationsUrl: string,
    internalApiKey: string,
  ): Promise<boolean> {
    try {
      const baseUrl = new URL(
        notificationsUrl.endsWith('/')
          ? notificationsUrl
          : `${notificationsUrl}/`,
      );
      if (baseUrl.protocol !== 'http:' && baseUrl.protocol !== 'https:') {
        throw new Error('Notifications service URL must use HTTP or HTTPS');
      }

      const response = await safeFetch(
        new URL('v1/internal/email-deliveries', baseUrl),
        {
          headers: { Authorization: `Bearer ${internalApiKey}` },
          method: 'GET',
          signal: AbortSignal.timeout(
            NotificationsService.EMAIL_STATUS_TIMEOUT_MS,
          ),
        },
        {
          allowedOrigins: [baseUrl.origin],
          allowPrivateNetwork: true,
          maxRedirects: 0,
        },
      );
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(
          `Notifications service returned HTTP ${response.status}`,
        );
      }

      const body: unknown = await response.json();
      if (!this.isEmailDeliveryStatusResponse(body)) {
        throw new Error('Notifications service returned an invalid status');
      }

      this.emailDeliveryStatus = {
        expiresAtMs: Date.now() + NotificationsService.EMAIL_STATUS_TTL_MS,
        isConfigured: body.isConfigured,
      };
      return body.isConfigured;
    } catch (error: unknown) {
      const isConfigured = this.emailDeliveryStatus?.isConfigured ?? true;
      this.logger.warn(
        `${this.constructorName} could not read the email provider status`,
        { error, isAssumedConfigured: isConfigured },
      );
      // Back off briefly so an outage is not one 3s request per auth call.
      this.emailDeliveryStatus = {
        expiresAtMs: Date.now() + NotificationsService.EMAIL_STATUS_RETRY_MS,
        isConfigured,
      };
      return isConfigured;
    }
  }

  async deliverEmail(payload: IEmailDeliveryRequest): Promise<string> {
    return this.requestEmail(payload, (value) =>
      this.isEmailDeliveryResponse(value) ? value.emailId : null,
    );
  }

  async deliverEmailBatch(
    payload: IEmailBatchDeliveryRequest,
  ): Promise<EmailBatchDeliveryResult[]> {
    return this.requestEmail(payload, (value) => {
      if (!value || typeof value !== 'object') return null;
      const results: unknown = Reflect.get(value, 'results');
      if (!Array.isArray(results) || results.length !== payload.messages.length)
        return null;
      const parsed: EmailBatchDeliveryResult[] = [];
      for (const result of results) {
        if (this.isEmailDeliveryResponse(result))
          parsed.push({ emailId: result.emailId });
        else if (
          result &&
          typeof result.message === 'string' &&
          typeof result.retryable === 'boolean'
        ) {
          parsed.push({ message: result.message, retryable: result.retryable });
        } else return null;
      }
      return parsed;
    });
  }

  private async requestEmail<T>(
    payload: IEmailDeliveryRequest | IEmailBatchDeliveryRequest,
    read: (value: unknown) => T | null,
  ): Promise<T> {
    const batch = 'messages' in payload;
    let explicitRetryability: boolean | undefined;
    let statusCode: number | undefined;

    try {
      const notificationsUrl = this.configService
        .get('GENFEEDAI_MICROSERVICES_NOTIFICATIONS_URL')
        ?.trim();
      const internalApiKey = this.configService
        .get('GENFEEDAI_API_KEY')
        ?.trim();

      if (!notificationsUrl || !internalApiKey) {
        throw new Error('Synchronous notifications delivery is not configured');
      }

      const baseUrl = new URL(
        notificationsUrl.endsWith('/')
          ? notificationsUrl
          : `${notificationsUrl}/`,
      );
      if (baseUrl.protocol !== 'http:' && baseUrl.protocol !== 'https:') {
        throw new Error('Notifications service URL must use HTTP or HTTPS');
      }

      const deliveryUrl = new URL(
        `v1/internal/email-deliveries${batch ? '/batch' : ''}`,
        baseUrl,
      );
      const response = await safeFetch(
        deliveryUrl,
        {
          body: JSON.stringify(payload),
          headers: {
            Authorization: `Bearer ${internalApiKey}`,
            'Content-Type': batch
              ? EMAIL_BATCH_CONTENT_TYPE
              : 'application/json',
          },
          method: 'POST',
          signal: AbortSignal.timeout(
            NotificationsService.EMAIL_DELIVERY_TIMEOUT_MS,
          ),
        },
        {
          allowedOrigins: [baseUrl.origin],
          allowPrivateNetwork: true,
        },
      );

      statusCode = response.status;
      if (!response.ok) {
        const errorResponse =
          await this.readEmailDeliveryErrorResponse(response);
        explicitRetryability = errorResponse?.retryable;
        throw new Error(
          `Notifications service returned HTTP ${response.status}`,
        );
      }

      // An unreadable acknowledgement is ambiguous, not a rejection.
      if (batch) explicitRetryability = true;
      const responseBody = read(await response.json());
      if (responseBody === null) {
        throw new Error(
          'Notifications service returned an invalid delivery response',
        );
      }

      return responseBody;
    } catch (error: unknown) {
      this.logger.error(
        `${this.constructorName} synchronous email delivery failed`,
        new Error('Synchronous email provider request failed'),
        {
          ...describeDeliveryFailureCause(error),
          ...(statusCode === undefined ? {} : { statusCode }),
        },
      );
      throw new EmailDeliveryError(
        explicitRetryability ?? isRetryableEmailDeliveryStatus(statusCode),
        statusCode,
        error,
      );
    }
  }

  /**
   * Send one rendered channel message (Discord, Telegram, Slack or an
   * explicit email) through the notifications service and wait for its
   * acknowledgement. Called only by the durable delivery worker.
   */
  async deliverChannelMessage(
    request: IChannelDeliveryRequest,
  ): Promise<IChannelDeliveryResponse> {
    let explicitRetryability: boolean | undefined;
    let statusCode: number | undefined;
    try {
      const notificationsUrl = this.configService
        .get('GENFEEDAI_MICROSERVICES_NOTIFICATIONS_URL')
        ?.trim();
      const internalApiKey = this.configService
        .get('GENFEEDAI_API_KEY')
        ?.trim();
      if (!notificationsUrl || !internalApiKey) {
        throw new Error('Channel delivery is not configured');
      }
      const baseUrl = new URL(
        notificationsUrl.endsWith('/')
          ? notificationsUrl
          : `${notificationsUrl}/`,
      );
      if (baseUrl.protocol !== 'http:' && baseUrl.protocol !== 'https:') {
        throw new Error('Notifications service URL must use HTTP or HTTPS');
      }
      const response = await safeFetch(
        new URL('v1/internal/channel-deliveries', baseUrl),
        {
          body: JSON.stringify(request),
          headers: {
            Authorization: `Bearer ${internalApiKey}`,
            'Content-Type': 'application/json',
          },
          method: 'POST',
          signal: AbortSignal.timeout(
            NotificationsService.EMAIL_DELIVERY_TIMEOUT_MS,
          ),
        },
        { allowedOrigins: [baseUrl.origin], allowPrivateNetwork: true },
      );
      statusCode = response.status;
      if (!response.ok) {
        explicitRetryability = (
          await this.readEmailDeliveryErrorResponse(response)
        )?.retryable;
        throw new Error(
          `Notifications service returned HTTP ${response.status}`,
        );
      }
      const body: unknown = await response.json();
      const outcome = readChannelDeliveryResponse(body);
      if (!outcome) {
        throw new Error(
          'Notifications service returned an invalid delivery response',
        );
      }
      return outcome;
    } catch (error: unknown) {
      this.logger.error(
        `${this.constructorName} channel delivery failed`,
        new Error('Channel delivery request failed'),
        {
          action: request.message.action,
          channel: request.message.type,
          ...describeDeliveryFailureCause(error),
          ...(statusCode === undefined ? {} : { statusCode }),
        },
      );
      throw new ChannelDeliveryError(
        explicitRetryability ?? isRetryableEmailDeliveryStatus(statusCode),
        statusCode,
        error,
      );
    }
  }

  /**
   * Send mobile push notifications through the notifications service
   * and return delivery counts plus any tokens Apple reported invalid (#6313).
   */
  async deliverPush(
    request: IPushDeliveryRequest,
  ): Promise<IPushDeliveryResponse> {
    let explicitRetryability: boolean | undefined;
    let statusCode: number | undefined;
    try {
      const notificationsUrl = this.configService
        .get('GENFEEDAI_MICROSERVICES_NOTIFICATIONS_URL')
        ?.trim();
      const internalApiKey = this.configService
        .get('GENFEEDAI_API_KEY')
        ?.trim();
      if (!notificationsUrl || !internalApiKey) {
        throw new Error('Push delivery is not configured');
      }
      const baseUrl = new URL(
        notificationsUrl.endsWith('/')
          ? notificationsUrl
          : `${notificationsUrl}/`,
      );
      if (baseUrl.protocol !== 'http:' && baseUrl.protocol !== 'https:') {
        throw new Error('Notifications service URL must use HTTP or HTTPS');
      }
      const response = await safeFetch(
        new URL('v1/internal/push-deliveries', baseUrl),
        {
          body: JSON.stringify(request),
          headers: {
            Authorization: `Bearer ${internalApiKey}`,
            'Content-Type': 'application/json',
          },
          method: 'POST',
          signal: AbortSignal.timeout(
            NotificationsService.EMAIL_DELIVERY_TIMEOUT_MS,
          ),
        },
        { allowedOrigins: [baseUrl.origin], allowPrivateNetwork: true },
      );
      statusCode = response.status;
      if (!response.ok) {
        explicitRetryability = (
          await this.readEmailDeliveryErrorResponse(response)
        )?.retryable;
        throw new Error(
          `Notifications service returned HTTP ${response.status}`,
        );
      }
      const outcome = readPushDeliveryResponse(await response.json());
      if (!outcome) {
        throw new Error(
          'Notifications service returned an invalid push delivery response',
        );
      }
      return outcome;
    } catch (error: unknown) {
      this.logger.error(
        `${this.constructorName} push delivery failed`,
        new Error('Push delivery request failed'),
        {
          messageCount: request.messages.length,
          ...describeDeliveryFailureCause(error),
          ...(statusCode === undefined ? {} : { statusCode }),
        },
      );
      throw new PushDeliveryError(
        explicitRetryability ?? isRetryableEmailDeliveryStatus(statusCode),
        statusCode,
        error,
      );
    }
  }

  private async readEmailDeliveryErrorResponse(
    response: Response,
  ): Promise<IEmailDeliveryErrorResponse | null> {
    try {
      const value: unknown = await response.json();
      if (typeof value !== 'object' || value === null) {
        return null;
      }

      const message = Reflect.get(value, 'message');
      const retryable = Reflect.get(value, 'retryable');
      if (typeof message !== 'string' || typeof retryable !== 'boolean') {
        return null;
      }

      return { message, retryable };
    } catch {
      return null;
    }
  }

  private isEmailDeliveryStatusResponse(
    value: unknown,
  ): value is IEmailDeliveryStatusResponse {
    return (
      typeof value === 'object' &&
      value !== null &&
      typeof Reflect.get(value, 'isConfigured') === 'boolean'
    );
  }

  private isEmailDeliveryResponse(
    value: unknown,
  ): value is IEmailDeliveryResponse {
    if (typeof value !== 'object' || value === null) {
      return false;
    }

    const emailId = Reflect.get(value, 'emailId');
    return typeof emailId === 'string' && emailId.trim().length > 0;
  }
}
