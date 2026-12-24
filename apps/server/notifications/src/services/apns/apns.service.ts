import type {
  IPushDeliveryMessage,
  IPushDeliveryRequest,
  IPushDeliveryResponse,
} from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@notifications/config/config.service';
import Joi from 'joi';
import { importPKCS8, SignJWT } from 'jose';

/**
 * A token belongs to one of Apple's two servers: TestFlight and App Store
 * builds use the first, builds run from Xcode the second. Apple answers
 * `BadDeviceToken` for a token of the other one.
 */
const PRODUCTION_ORIGIN = 'https://api.push.apple.com';
const SANDBOX_ORIGIN = 'https://api.sandbox.push.apple.com';
/** `ios.bundleIdentifier` in `apps/mobile/app.config.js`. */
const APNS_TOPIC = 'ai.genfeed.mobile';
/** Below the 10 seconds the API waits for a delivery. */
const APNS_TIMEOUT_MS = 8_000;
/** How long Apple keeps a message for a phone that is off. */
const APNS_EXPIRATION_SECONDS = 28 * 24 * 60 * 60;
/** Apple refuses a token older than an hour, and a new one within 20 minutes. */
const PROVIDER_TOKEN_LIFETIME_MS = 45 * 60 * 1000;

interface ApnsCredentials {
  keyId: string;
  privateKey: string;
  teamId: string;
}

interface ApnsResult {
  messageId: string | null;
  reason: string | null;
  /** `null` when Apple could not be reached. */
  status: number | null;
}

type ApnsSigner = () => Promise<string>;

const credentialsSchema = Joi.object<ApnsCredentials, true>({
  keyId: Joi.string().length(10).required(),
  privateKey: Joi.string().required(),
  teamId: Joi.string().length(10).required(),
});

export class ApnsUnavailableError extends Error {
  constructor(readonly statusCode: number | null) {
    super(`Apple push service unavailable (status ${statusCode ?? 'none'})`);
    this.name = ApnsUnavailableError.name;
  }
}

function isTransient({ status }: ApnsResult): boolean {
  return status === null || status === 429 || status >= 500;
}

/** The app was removed from the phone, or the token was never valid. */
function isInvalidToken({ reason, status }: ApnsResult): boolean {
  return status === 410 || reason === 'BadDeviceToken';
}

function readReason(text: string): string | null {
  try {
    const { reason } = JSON.parse(text) as { reason?: unknown };
    return typeof reason === 'string' ? reason : null;
  } catch {
    return null;
  }
}

async function createSigner(serialized: string): Promise<ApnsSigner> {
  const credentials: ApnsCredentials = Joi.attempt(
    JSON.parse(serialized),
    credentialsSchema,
  );
  const key = await importPKCS8(credentials.privateKey, 'ES256');

  let current: { expiresAt: number; token: Promise<string> } | null = null;
  return () => {
    if (!current || current.expiresAt <= Date.now()) {
      current = {
        expiresAt: Date.now() + PROVIDER_TOKEN_LIFETIME_MS,
        token: new SignJWT()
          .setProtectedHeader({ alg: 'ES256', kid: credentials.keyId })
          .setIssuer(credentials.teamId)
          .setIssuedAt()
          .sign(key),
      };
    }
    return current.token;
  };
}

/** Sends mobile push notifications straight to Apple (#6313). */
@Injectable()
export class ApnsService implements OnModuleInit {
  private readonly context = { service: ApnsService.name };
  private sign: ApnsSigner | null = null;

  constructor(
    private readonly configService: ConfigService,
    private readonly loggerService: LoggerService,
  ) {}

  /** Push is optional: a server without a usable key starts and says so. */
  async onModuleInit(): Promise<void> {
    const serialized = this.configService.get('APNS_CREDENTIALS')?.trim();
    if (!serialized) {
      this.loggerService.warn(
        'APNS_CREDENTIALS is not set, so mobile push notifications are off',
        this.context,
      );
      return;
    }
    try {
      this.sign = await createSigner(serialized);
    } catch {
      // The parser's own message can quote the key, so it is not logged.
      this.loggerService.error(
        'APNS_CREDENTIALS is not valid, so mobile push notifications are off',
        undefined,
        this.context,
      );
    }
  }

  async sendPushMessages({
    messages,
  }: IPushDeliveryRequest): Promise<IPushDeliveryResponse> {
    const { sign } = this;
    if (!sign) {
      return {
        deliveredCount: 0,
        invalidTokens: [],
        isConfigured: false,
        messageIds: [],
      };
    }

    const results = await Promise.all(
      messages.map(async (message) => ({
        ...(await this.sendMessage(message, sign)),
        token: message.to,
      })),
    );
    const delivered = results.filter(({ status }) => status === 200);
    const invalid = results.filter(isInvalidToken);
    for (const result of results) {
      if (delivered.includes(result) || invalid.includes(result)) continue;
      this.loggerService.warn('Apple rejected a push message', {
        ...this.context,
        reason: result.reason,
        statusCode: result.status,
      });
    }

    // A retry sends to every phone again, so only ask for one if none got it.
    const unavailable = results.find(isTransient);
    if (unavailable && delivered.length === 0) {
      throw new ApnsUnavailableError(unavailable.status);
    }

    return {
      deliveredCount: delivered.length,
      invalidTokens: invalid.map(({ token }) => token),
      isConfigured: true,
      messageIds: delivered.flatMap(({ messageId }) => messageId ?? []),
    };
  }

  private async sendMessage(
    message: IPushDeliveryMessage,
    sign: ApnsSigner,
  ): Promise<ApnsResult> {
    const signal = AbortSignal.timeout(APNS_TIMEOUT_MS);
    const result = await this.post(PRODUCTION_ORIGIN, message, sign, signal);
    return result.reason === 'BadDeviceToken'
      ? this.post(SANDBOX_ORIGIN, message, sign, signal)
      : result;
  }

  private async post(
    origin: string,
    message: IPushDeliveryMessage,
    sign: ApnsSigner,
    signal: AbortSignal,
  ): Promise<ApnsResult> {
    try {
      // Apple only speaks HTTP/2, which `fetch` negotiates by itself.
      const response = await fetch(
        `${origin}/3/device/${encodeURIComponent(message.to)}`,
        {
          body: JSON.stringify({
            aps: {
              alert: { body: message.body, title: message.title },
              badge: message.badge,
              sound: message.sound ?? 'default',
            },
            // Where `expo-notifications` reads a remote notification's data.
            body: message.data,
          }),
          headers: {
            'apns-expiration': String(
              Math.floor(Date.now() / 1000) + APNS_EXPIRATION_SECONDS,
            ),
            'apns-priority': '10',
            'apns-push-type': 'alert',
            'apns-topic': APNS_TOPIC,
            authorization: `bearer ${await sign()}`,
          },
          method: 'POST',
          redirect: 'error',
          signal,
        },
      );
      return {
        messageId: response.headers.get('apns-id'),
        reason: readReason(await response.text()),
        status: response.status,
      };
    } catch (error: unknown) {
      return {
        messageId: null,
        reason: error instanceof Error ? error.name : null,
        status: null,
      };
    }
  }
}
