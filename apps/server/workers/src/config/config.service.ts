import {
  createServiceConfig,
  higgsfieldSchema,
  type IEnvConfig,
  microservicesSchema,
  postgresSchema,
  redisSchema,
  sentryOptionalSchema,
} from '@genfeedai/config';
import { Injectable } from '@nestjs/common';
import Joi from 'joi';

interface WorkersEnvConfig extends IEnvConfig {
  META_CAPI_ACCESS_TOKEN?: string;
  META_CAPI_PIXEL_ID?: string;
  META_CAPI_TEST_EVENT_CODE?: string;
  GF_DEV_ENABLE_SCHEDULERS?: 'true' | 'false';
  QUEUE_HEALTH_ALERT_THROTTLE_MINUTES?: number;
  QUEUE_HEALTH_ALERT_WEBHOOK_URL?: string;
  QUEUE_HEALTH_MAX_FAILED?: number;
  QUEUE_HEALTH_MAX_OLDEST_WAITING_MINUTES?: number;
  QUEUE_HEALTH_MAX_WAITING?: number;
}

@Injectable()
export class ConfigService extends createServiceConfig<WorkersEnvConfig>({
  appName: 'workers',
  schemas: [
    postgresSchema,
    redisSchema,
    sentryOptionalSchema,
    // #484: workers reaches the files service (clip processors) and the
    // microservices URLs default to localhost in self-hosted instead of
    // silently resolving to undefined.
    microservicesSchema,
    // The weekly model scan samples Higgsfield's estimate endpoint.
    higgsfieldSchema,
  ],
  extend: {
    META_CAPI_ACCESS_TOKEN: Joi.string().trim().optional().allow(''),
    META_CAPI_PIXEL_ID: Joi.string()
      .trim()
      .pattern(/^\d+$/)
      .optional()
      .allow(''),
    META_CAPI_TEST_EVENT_CODE: Joi.string().trim().optional().allow(''),
    GF_DEV_ENABLE_SCHEDULERS: Joi.string()
      .valid('true', 'false')
      .optional()
      .allow(''),
    // #484: workers consumes these genfeed URLs at runtime — GENFEEDAI_CDN_URL
    // via ingredientsEndpoint, GENFEEDAI_WEBHOOKS_URL via the workspace-task
    // processor, GENFEEDAI_APP_URL via the trend-summary cron — but validated
    // none of them. Optional-but-well-formed: absence is tolerated (self-hosted
    // poll fallbacks), a malformed value fails fast at boot instead of producing
    // a broken URL in production.
    GENFEEDAI_APP_URL: Joi.string().uri().optional().allow(''),
    GENFEEDAI_CDN_URL: Joi.string().uri().optional().allow(''),
    GENFEEDAI_WEBHOOKS_URL: Joi.string().uri().optional().allow(''),
    // #484: more vars workers consumes via configService.get() but never
    // validated. Kept optional (no required/conditionalRequired) so a service
    // that runs without them does not crash at boot, and AWS_REGION carries no
    // default so each consumer keeps its own fallback.
    // - OPENROUTER_API_KEY: clip analysis/factory workflow actions
    // - REPLICATE_KEY: model-watcher cron + model-discovery service (soft-fails)
    // - FAL_API_KEY: fal-model-watcher cron (soft-fails when absent, #2422)
    // - AWS_*: queue metrics and the shared API services' AWS clients
    // - SERVICE_NAME: health-response label (main.ts)
    AWS_ACCESS_KEY_ID: Joi.string().optional().allow(''),
    AWS_REGION: Joi.string().optional(),
    AWS_SECRET_ACCESS_KEY: Joi.string().optional().allow(''),
    FAL_API_KEY: Joi.string().optional().allow(''),
    OPENROUTER_API_KEY: Joi.string().optional().allow(''),
    QUEUE_HEALTH_ALERT_THROTTLE_MINUTES: Joi.number()
      .integer()
      .min(1)
      .default(60),
    QUEUE_HEALTH_ALERT_WEBHOOK_URL: Joi.string()
      .uri({ scheme: ['https'] })
      .optional()
      .allow(''),
    QUEUE_HEALTH_MAX_FAILED: Joi.number().integer().min(0).default(25),
    QUEUE_HEALTH_MAX_OLDEST_WAITING_MINUTES: Joi.number()
      .integer()
      .min(0)
      .default(15),
    QUEUE_HEALTH_MAX_WAITING: Joi.number().integer().min(0).default(100),
    REPLICATE_KEY: Joi.string().optional().allow(''),
    SERVICE_NAME: Joi.string().optional().allow(''),
  },
}) {
  public get isDevSchedulersEnabled(): boolean {
    return this.isLocalDevFlagEnabled('GF_DEV_ENABLE_SCHEDULERS');
  }

  public get ingredientsEndpoint(): string {
    return `${this.envConfig.GENFEEDAI_CDN_URL}/ingredients`;
  }

  public get queueHealthAlertThrottleMs(): number {
    return (
      Number(this.envConfig.QUEUE_HEALTH_ALERT_THROTTLE_MINUTES) * 60 * 1000
    );
  }

  public get queueHealthAlertWebhookUrl(): string | undefined {
    return this.envConfig.QUEUE_HEALTH_ALERT_WEBHOOK_URL || undefined;
  }

  public get queueHealthMaxFailed(): number {
    return Number(this.envConfig.QUEUE_HEALTH_MAX_FAILED);
  }

  public get queueHealthMaxOldestWaitingAgeSeconds(): number {
    return Number(this.envConfig.QUEUE_HEALTH_MAX_OLDEST_WAITING_MINUTES) * 60;
  }

  public get queueHealthMaxWaiting(): number {
    return Number(this.envConfig.QUEUE_HEALTH_MAX_WAITING);
  }

  private isLocalDevFlagEnabled(key: 'GF_DEV_ENABLE_SCHEDULERS'): boolean {
    if (!this.isDevelopment) {
      return true;
    }

    return String(this.get(key) ?? '').toLowerCase() === 'true';
  }
}
