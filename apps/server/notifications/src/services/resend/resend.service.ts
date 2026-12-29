import {
  EMAIL_BATCH_LIMIT,
  type IEmailBatchDeliveryRequest,
  type IEmailBatchDeliveryResponse,
  type IEmailDeliveryRequest,
} from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@notifications/config/config.service';
import { NotificationRuntimeSettingsService } from '@notifications/services/runtime-settings/notification-runtime-settings.service';
import { type ErrorResponse, Resend } from 'resend';

export interface ResendEmailDeliveryErrorOptions {
  readonly providerCode: ErrorResponse['name'] | null;
  readonly retryable: boolean;
  readonly statusCode: number | null;
}

export class ResendEmailDeliveryError extends Error {
  readonly providerCode: ErrorResponse['name'] | null;
  readonly retryable: boolean;
  readonly statusCode: number | null;

  constructor(message: string, options: ResendEmailDeliveryErrorOptions) {
    super(message);
    this.name = ResendEmailDeliveryError.name;
    this.providerCode = options.providerCode;
    this.retryable = options.retryable;
    this.statusCode = options.statusCode;
  }

  static fromResponse(error: ErrorResponse): ResendEmailDeliveryError {
    return new ResendEmailDeliveryError(error.message, {
      providerCode: error.name,
      retryable: isRetryableResendFailure(error),
      statusCode: error.statusCode,
    });
  }

  static fromCause(error: unknown): ResendEmailDeliveryError {
    return new ResendEmailDeliveryError(
      error instanceof Error ? error.message : 'Resend email delivery failed',
      {
        providerCode: null,
        retryable: true,
        statusCode: null,
      },
    );
  }
}

const RESEND_RETRYABILITY_OVERRIDES: Partial<
  Record<ErrorResponse['name'], boolean>
> = {
  concurrent_idempotent_requests: true,
  daily_quota_exceeded: false,
  monthly_quota_exceeded: false,
  rate_limit_exceeded: true,
};

const RETRYABLE_RESEND_STATUS_CODES = new Set([408, 425, 429]);

/**
 * The SDK sets no deadline of its own. One delivery, settings lookup included,
 * stays under the 10s the API waits for it, so a stalled provider is answered
 * as unconfirmed before that.
 */
const RESEND_REQUEST_TIMEOUT_MS = 8_000;

export const RESEND_DEFAULT_FROM = 'Genfeed <no-reply@send.genfeed.ai>';
export const RESEND_DEVELOPMENT_FROM = 'Genfeed <beth.t@example.com>';

export function resolveResendFromAddress(options: {
  configuredFrom: string | undefined;
  isDevelopment: boolean;
  payloadFrom?: string;
}): string {
  const explicit =
    options.payloadFrom?.trim() || options.configuredFrom?.trim();
  if (options.isDevelopment) {
    return explicit?.toLowerCase().includes('@resend.dev')
      ? explicit
      : RESEND_DEVELOPMENT_FROM;
  }
  return explicit || RESEND_DEFAULT_FROM;
}

const FROM_ADDRESS_PATTERN = /<([^<>]+)>\s*$/;
const SUBJECT_LINE_BREAK = /[\r\n]/;
const DISPLAY_NAME_UNSAFE_PATTERN = /["<>\r\n\\]/g;

/**
 * Put a display name in front of the resolved sending address, keeping the
 * address itself (and so the verified domain) unchanged.
 */
export function withResendDisplayName(
  from: string,
  displayName: string | undefined,
): string {
  const name = displayName?.replace(DISPLAY_NAME_UNSAFE_PATTERN, '').trim();
  if (!name) {
    return from;
  }
  const address = FROM_ADDRESS_PATTERN.exec(from)?.[1]?.trim() ?? from.trim();
  return `"${name.slice(0, 80)}" <${address}>`;
}

function isRetryableResendFailure(error: ErrorResponse): boolean {
  const override = RESEND_RETRYABILITY_OVERRIDES[error.name];
  if (override !== undefined) {
    return override;
  }

  if (error.statusCode === null) {
    return true;
  }

  return (
    error.statusCode >= 500 ||
    RETRYABLE_RESEND_STATUS_CODES.has(error.statusCode)
  );
}

@Injectable()
export class ResendService {
  private readonly constructorName = ResendService.name;

  constructor(
    private readonly runtimeSettings: NotificationRuntimeSettingsService,
    private readonly configService: ConfigService,
    private readonly loggerService: LoggerService,
  ) {}

  /** Whether an email provider is configured; `sendEmail` no-ops without one. */
  isConfigured(): boolean {
    return this.configService.isResendEnabled();
  }

  private emailOptions(
    payload: IEmailDeliveryRequest,
    settings: Awaited<ReturnType<NotificationRuntimeSettingsService['get']>>,
  ) {
    return {
      from: withResendDisplayName(
        resolveResendFromAddress({
          configuredFrom: settings.emailFromAddress ?? undefined,
          isDevelopment: this.configService.isDevelopment,
          payloadFrom: payload.from,
        }),
        payload.from ? undefined : payload.fromName,
      ),
      ...(payload.headers ? { headers: payload.headers } : {}),
      ...(payload.attachments
        ? {
            attachments: payload.attachments.map(
              ({ content, contentId, contentType, filename }) => ({
                content,
                contentId,
                contentType,
                filename,
              }),
            ),
          }
        : {}),
      html: payload.html,
      replyTo: payload.replyTo || (settings.emailReplyToAddress ?? undefined),
      subject: payload.subject
        .replace(/[ \t\r\n]+/g, (space) =>
          SUBJECT_LINE_BREAK.test(space) ? ' ' : space,
        )
        .trim(),
      text: payload.text,
      to: payload.to,
    };
  }

  async sendEmailBatch({
    idempotencyKey,
    messages,
  }: IEmailBatchDeliveryRequest): Promise<IEmailBatchDeliveryResponse> {
    const rejected = {
      message: 'Email provider rejected delivery',
      retryable: false,
    };
    const unavailable = {
      message: 'Email delivery is temporarily unavailable',
      retryable: true,
    };
    if (!messages.length || messages.length > EMAIL_BATCH_LIMIT)
      return { results: messages.map(() => rejected) };
    if (!this.isConfigured())
      return { results: messages.map(() => unavailable) };
    try {
      const resend = new Resend(this.configService.get('RESEND_API_KEY') || '');
      const signal = AbortSignal.timeout(RESEND_REQUEST_TIMEOUT_MS);
      const settings = await this.runtimeSettings.get();
      const { data, error } = await resend.batch.send(
        messages.map((message) => this.emailOptions(message, settings)),
        {
          batchValidation: 'permissive',
          idempotencyKey,
          signal,
        },
      );
      if (error) throw ResendEmailDeliveryError.fromResponse(error);

      // Permissive validation omits rejected messages from the success array.
      const errors = data.errors ?? [];
      const failed = new Set(errors.map((item) => item.index));
      if (
        failed.size !== errors.length ||
        data.data.length + failed.size !== messages.length ||
        errors.some(
          ({ index }) =>
            !Number.isInteger(index) || index < 0 || index >= messages.length,
        ) ||
        data.data.some((item) => !item.id?.trim())
      ) {
        throw new Error('Invalid batch acknowledgement');
      }
      let accepted = 0;
      return {
        results: messages.map((_, index) =>
          failed.has(index) ? rejected : { emailId: data.data[accepted++].id },
        ),
      };
    } catch (error: unknown) {
      const failure =
        error instanceof ResendEmailDeliveryError
          ? error
          : ResendEmailDeliveryError.fromCause(error);
      // Provider text may contain addresses, credentials or personalized links.
      this.loggerService.error(
        'Email batch delivery failed',
        new Error('Email provider request failed'),
        {
          messageCount: messages.length,
          retryable: failure.retryable,
          statusCode: failure.statusCode,
        },
      );
      if (
        failure.statusCode === null ||
        failure.statusCode >= 500 ||
        failure.providerCode === 'concurrent_idempotent_requests'
      ) {
        // No definitive acknowledgement. The worker must replay the original key.
        throw new ServiceUnavailableException(
          'Email batch delivery unconfirmed',
        );
      }
      return {
        results: messages.map(() =>
          failure.retryable ? unavailable : rejected,
        ),
      };
    }
  }

  async sendEmail(payload: IEmailDeliveryRequest): Promise<string | null> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    if (!this.configService.isResendEnabled()) {
      this.loggerService.warn(`${url} skipped - Resend not configured`);
      return null;
    }

    try {
      const resend = new Resend(this.configService.get('RESEND_API_KEY') || '');
      const signal = AbortSignal.timeout(RESEND_REQUEST_TIMEOUT_MS);
      const response = await resend.emails.send(
        this.emailOptions(payload, await this.runtimeSettings.get()),
        {
          ...(payload.idempotencyKey
            ? { idempotencyKey: payload.idempotencyKey }
            : {}),
          signal,
        },
      );

      if (response.error) {
        throw ResendEmailDeliveryError.fromResponse(response.error);
      }

      this.loggerService.log(`${url} success`, {
        emailId: response.data?.id ?? null,
      });

      return response.data?.id ?? null;
    } catch (error: unknown) {
      const deliveryError =
        error instanceof ResendEmailDeliveryError
          ? error
          : ResendEmailDeliveryError.fromCause(error);
      let providerMessage = deliveryError.message;
      for (const sensitiveValue of [
        this.configService.get('RESEND_API_KEY'),
        payload.to,
      ]) {
        if (sensitiveValue) {
          providerMessage = providerMessage.replaceAll(
            sensitiveValue,
            '[REDACTED]',
          );
        }
      }

      this.loggerService.error(
        `${url} failed`,
        new Error('Email provider request failed'),
        {
          provider: 'resend',
          providerCode: deliveryError.providerCode,
          providerMessage,
          retryable: deliveryError.retryable,
          statusCode: deliveryError.statusCode,
        },
      );

      throw deliveryError;
    }
  }
}
