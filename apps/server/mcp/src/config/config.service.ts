import {
  createServiceConfig,
  genfeedaiMinimalSchema,
  type IEnvConfig,
  redisSchema,
  sentryOptionalSchema,
  webhooksSchema,
} from '@genfeedai/config';
import { Injectable } from '@nestjs/common';
import Joi from 'joi';

@Injectable()
export class ConfigService extends createServiceConfig<IEnvConfig>({
  appName: 'mcp',
  // #484: main.ts reads CHROME_EXTENSION_ID for CORS but the schema never
  // validated it; webhooksSchema is its canonical home (length-32 constraint).
  schemas: [
    redisSchema,
    sentryOptionalSchema,
    genfeedaiMinimalSchema,
    webhooksSchema,
  ],
  extend: {
    // Media origins exposed to sandboxed MCP Apps; no credentials are shared.
    GENFEEDAI_CDN_URL: Joi.string().uri().optional().allow(''),
    GENFEEDAI_MICROSERVICES_FILES_URL: Joi.string().uri().optional().allow(''),
    // MCP-specific
    GENFEEDAI_API_KEY: Joi.string().optional().allow(''),
    // This server's own key for the API's /v1/internal/* routes; falls back
    // to GENFEEDAI_API_KEY.
    GENFEEDAI_API_KEY_MCP: Joi.string().optional().allow(''),
    // Approval cards answer over HTTPS instead of a host tool call (#13248).
    MCP_CARD_DIRECT_ANSWER: Joi.boolean().default(false),
    POSTHOG_HOST: Joi.string().uri().optional().allow(''),
    POSTHOG_PROJECT_API_KEY: Joi.string().optional().allow(''),
    // Per-caller request cap for the MCP transport (sliding window). Keyed by
    // hashed bearer token, or client IP for unauthenticated requests.
    MCP_RATE_LIMIT_PER_MINUTE: Joi.number().min(1).default(60),
    MCP_RATE_LIMIT_WINDOW_MS: Joi.number().min(1000).default(60000),
  },
}) {
  /** Whether approval cards answer over HTTPS first (#13248). */
  get isCardDirectAnswerEnabled(): boolean {
    return String(this.get('MCP_CARD_DIRECT_ANSWER') ?? '') === 'true';
  }
}
