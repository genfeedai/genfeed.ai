/**
 * Webhooks Controller
 *
 * Public endpoint for triggering workflows via webhook.
 * No authentication guard - uses webhook secret validation.
 */

import { createHash, timingSafeEqual } from 'node:crypto';
import {
  WORKFLOW_WEBHOOK_ID_PREFIX,
  WorkflowWebhookService,
} from '@api/collections/workflows/services/workflow-webhook.service';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import {
  RateLimit,
  RateLimitPresets,
} from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { WorkflowWebhookAuthType } from '@genfeedai/contracts';
import { parseAuthorizationHeader } from '@libs/auth/authorization-header';
import { Public } from '@libs/decorators/public.decorator';
import { LoggerService } from '@libs/logger/logger.service';
import {
  Body,
  Controller,
  Headers,
  HttpException,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';

interface WebhookPayload {
  [key: string]: unknown;
}

const WORKFLOW_WEBHOOK_AUTH_TYPES = new Set<string>(
  Object.values(WorkflowWebhookAuthType),
);

function isWorkflowWebhookAuthType(
  value: unknown,
): value is WorkflowWebhookAuthType {
  return typeof value === 'string' && WORKFLOW_WEBHOOK_AUTH_TYPES.has(value);
}

@AutoSwagger()
@Public()
@Controller('webhooks')
export class WebhooksController {
  constructor(
    private readonly workflowWebhookService: WorkflowWebhookService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Trigger workflow via webhook
   *
   * Validates authentication based on workflow's webhook configuration:
   * - 'none': No authentication required
   * - 'secret': Requires X-Webhook-Secret header
   * - 'bearer': Requires Authorization: Bearer {token} header
   *
   * Every rejection on this route — an unknown webhook ID, an unrecognized
   * stored auth type, a missing/invalid secret, or a missing/invalid bearer
   * token — returns the identical generic 401 below. This route is
   * unauthenticated by design (`@Public()`), so a caller must not be able to
   * use the response to tell an unknown ID apart from a known one with the
   * wrong credential (see genfeedai/genfeed.ai#5248).
   *
   * The path is `wh_:webhookId`, not a bare `:webhookId`. A bare param shares
   * the single segment of every fixed `/v1/webhooks/<provider>` route, and
   * Nest registers routes in module scan order, so it swallowed Meta's
   * `POST /v1/webhooks/instagram` deliveries. `webhookId` here is the part
   * after the prefix; the rate limit keys on it.
   */
  @Post(`${WORKFLOW_WEBHOOK_ID_PREFIX}:webhookId`)
  @RateLimit(RateLimitPresets.webhook)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async triggerWebhook(
    @Param('webhookId') webhookIdSuffix: string,
    @Body() payload: WebhookPayload, // body-validation-audit: ignore - free-form workflow input by design; the secret or bearer check runs before the payload is used
    @Headers('x-webhook-secret') secretHeader?: string,
    @Headers('authorization') authHeader?: string,
    @Headers('idempotency-key') idempotencyKeyHeader?: string,
    @Headers('webhook-id') webhookDeliveryIdHeader?: string,
  ): Promise<{ data: { runId: string; status: string; message: string } }> {
    const webhookId = `${WORKFLOW_WEBHOOK_ID_PREFIX}${webhookIdSuffix}`;
    const workflow =
      await this.workflowWebhookService.findByWebhookId(webhookId);

    if (!workflow) {
      this.logger.warn(`Webhook trigger rejected: unknown id`);
      throw this.unauthorized();
    }
    // The webhook ID is the workflow's address and may be its only secret, so
    // the log names the workflow instead.
    const workflowId = workflow.id.toString();

    const authType = this.resolveAuthType(workflow.webhookAuthType);
    if (!authType) {
      this.logger.warn(`Webhook trigger rejected: unrecognized auth type`, {
        authType: workflow.webhookAuthType,
        workflowId,
      });
      throw this.unauthorized();
    }

    if (authType === WorkflowWebhookAuthType.NONE) {
      // Explicit no-op: this workflow opted out of a credential check. The
      // webhook ID itself (128 bits of CSPRNG entropy) is the only secret.
    } else if (authType === WorkflowWebhookAuthType.SECRET) {
      if (
        !secretHeader ||
        !workflow.webhookSecret ||
        !this.validateSecret(secretHeader, workflow.webhookSecret)
      ) {
        this.logger.warn(`Webhook trigger rejected: invalid secret`, {
          workflowId,
        });
        throw this.unauthorized();
      }
    } else if (authType === WorkflowWebhookAuthType.BEARER) {
      // RFC 7235: scheme names are case-insensitive — parseAuthorizationHeader
      // (shared with CombinedAuthGuard, ApiKeyAuthGuard, etc. — see #5206)
      // rejects anything but exactly one scheme and one token.
      const parsedAuthHeader = parseAuthorizationHeader(authHeader);
      const token =
        parsedAuthHeader?.normalizedScheme === 'bearer'
          ? parsedAuthHeader.token
          : undefined;
      if (
        !token ||
        !workflow.webhookSecret ||
        !this.validateSecret(token, workflow.webhookSecret)
      ) {
        this.logger.warn(`Webhook trigger rejected: invalid bearer token`, {
          workflowId,
        });
        throw this.unauthorized();
      }
    } else {
      // Unreachable given `resolveAuthType`'s exhaustive check above, but
      // fail closed rather than silently falling through if that ever
      // changes.
      throw this.unauthorized();
    }

    this.logger.log('Webhook triggered', {
      payloadKeys: Object.keys(payload),
      workflowId,
    });

    try {
      const result = await this.workflowWebhookService.triggerViaWebhook(
        webhookId,
        payload,
        idempotencyKeyHeader?.trim() ||
          webhookDeliveryIdHeader?.trim() ||
          undefined,
      );

      return {
        data: {
          message: 'Workflow execution queued',
          runId: result.runId,
          status: result.status,
        },
      };
    } catch (error: unknown) {
      // This runs only after webhook credential validation. Known module
      // denials retain their status; arbitrary internal errors stay sanitized.
      if (error instanceof HttpException) {
        const response = error.getResponse();
        if (
          typeof response === 'object' &&
          response !== null &&
          'code' in response &&
          typeof response.code === 'string' &&
          [
            'ORGANIZATION_MODULE_SUBSCRIPTION_REQUIRED',
            'ORGANIZATION_MODULE_UNAVAILABLE',
          ].includes(response.code)
        ) {
          throw error;
        }
      }

      // Never return `error.message` to the caller: this is an
      // unauthenticated public endpoint, and an internal error can carry
      // details (a Prisma error, a stack fragment) that shouldn't leave the
      // server. The full error is logged server-side instead.
      this.logger.error(`Webhook trigger failed: ${workflowId}`, error);

      throw new HttpException(
        { error: 'Failed to trigger workflow', status: 500 },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  /**
   * Resolve and validate the workflow's stored `webhookAuthType`.
   *
   * `webhookAuthType` is a plain string inside the workflow's JSON `config`
   * blob (not a Prisma enum column), so nothing at the database layer stops
   * a bad write from persisting an unrecognized value. A missing/empty value
   * defaults to `'secret'` (the historical default); anything else must be
   * one of `WorkflowWebhookAuthType`'s members or this returns `undefined`,
   * which the caller treats as a hard rejection rather than an open gate —
   * see genfeedai/genfeed.ai#5248.
   */
  private resolveAuthType(
    raw: string | null | undefined,
  ): WorkflowWebhookAuthType | undefined {
    if (raw === null || raw === undefined || raw === '') {
      return WorkflowWebhookAuthType.SECRET;
    }

    return isWorkflowWebhookAuthType(raw) ? raw : undefined;
  }

  /**
   * Validate webhook secret using a timing-safe comparison of fixed-length
   * SHA-256 digests. Hashing first (rather than comparing the raw buffers'
   * lengths before `timingSafeEqual`) means the comparison never depends on
   * the provided value's length, so a caller can't use response timing to
   * learn how long the real secret is.
   */
  private validateSecret(provided: string, expected: string): boolean {
    try {
      const providedDigest = createHash('sha256')
        .update(provided, 'utf8')
        .digest();
      const expectedDigest = createHash('sha256')
        .update(expected, 'utf8')
        .digest();

      return timingSafeEqual(providedDigest, expectedDigest);
    } catch {
      return false;
    }
  }

  private unauthorized(): HttpException {
    return new HttpException(
      { error: 'Unauthorized', status: 401 },
      HttpStatus.UNAUTHORIZED,
    );
  }
}
