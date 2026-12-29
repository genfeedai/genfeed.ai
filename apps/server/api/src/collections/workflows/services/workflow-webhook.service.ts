import { createHash, randomBytes } from 'node:crypto';
import { runWithGenerationEntry } from '@api/action-origin/action-origin.context';
import { type WorkflowDocument } from '@api/collections/workflows/schemas/workflow.schema';
import { WorkflowExecutorService } from '@api/collections/workflows/services/workflow-executor.service';
import { WorkflowsService } from '@api/collections/workflows/services/workflows.service';
import { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
import { runWithOrganizationModule } from '@api/common/organization-modules/organization-module-execution.context';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { HandleErrors } from '@api/helpers/decorators/error-handler.decorator';
import { scopedWhere } from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  WorkflowExecutionTrigger,
  WorkflowWebhookAuthType,
} from '@genfeedai/contracts';
import {
  GenerationEntryAttribution,
  GenerationEntryChannel,
} from '@genfeedai/contracts/interfaces/content/generation-entry.interface';
import { Prisma, toPrismaJson } from '@genfeedai/prisma';
import { ConfigService } from '@libs/config/config.service';
import { runHandledRawSql } from '@libs/prisma/brand-limit.context';
import { Traced } from '@libs/tracing/traced';
import { Injectable, Optional } from '@nestjs/common';

/**
 * Every workflow webhook ID starts with this prefix. The public trigger route
 * matches on it, so fixed provider callbacks such as `/v1/webhooks/instagram`
 * never land on the workflow trigger.
 */
export const WORKFLOW_WEBHOOK_ID_PREFIX = 'wh_';

/**
 * Per-workflow inbound webhook subsystem: credential generation/rotation,
 * webhook-id lookup, and the public trigger path. Split out of
 * `WorkflowsService` (#754) — webhook crypto and trigger accounting are a
 * cohesive concern that does not belong in the core workflow service.
 */
@Traced()
@Injectable()
export class WorkflowWebhookService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly workflowsService: WorkflowsService,
    private readonly moduleAccess: OrganizationModuleAccessService,
    @Optional()
    private readonly workflowExecutorService?: WorkflowExecutorService,
  ) {}

  /**
   * Generate a webhook URL for a workflow
   */
  @HandleErrors('generate webhook', 'workflows')
  async generateWebhook(
    workflowId: string,
    organizationId: string,
    authType: WorkflowWebhookAuthType = WorkflowWebhookAuthType.SECRET,
  ): Promise<{
    webhookId: string;
    webhookUrl: string;
    webhookSecret: string | null;
    authType: WorkflowWebhookAuthType;
  }> {
    const webhookId = this.generateWebhookId();
    const webhookSecret =
      authType !== WorkflowWebhookAuthType.NONE
        ? this.generateWebhookSecret()
        : null;
    const baseUrl = this.configService.apiUrl;

    await this.patchWorkflowConfig(workflowId, organizationId, {
      webhookAuthType: authType,
      webhookId,
      webhookSecret,
    });

    return {
      authType,
      webhookId,
      webhookSecret,
      webhookUrl: `${baseUrl}/v1/webhooks/${webhookId}`,
    };
  }

  /**
   * Regenerate webhook secret
   */
  @HandleErrors('regenerate webhook secret', 'workflows')
  async regenerateWebhookSecret(
    workflowId: string,
    organizationId: string,
  ): Promise<{ webhookSecret: string }> {
    const webhookSecret = this.generateWebhookSecret();

    await this.patchWorkflowConfig(workflowId, organizationId, {
      webhookSecret,
    });

    return { webhookSecret };
  }

  /**
   * Delete webhook configuration
   */
  @HandleErrors('delete webhook', 'workflows')
  async deleteWebhook(
    workflowId: string,
    organizationId: string,
  ): Promise<void> {
    await this.patchWorkflowConfig(workflowId, organizationId, {
      webhookAuthType: WorkflowWebhookAuthType.SECRET,
      webhookId: null,
      webhookLastTriggeredAt: null,
      webhookSecret: null,
      webhookTriggerCount: 0,
    });
  }

  /**
   * Find workflow by webhook ID (for public trigger endpoint).
   *
   * Filters on `config->>'webhookId'` in the database (backed by the partial
   * expression index `workflows_config_webhook_id_idx`) instead of loading
   * every workflow and scanning in JS.
   */
  @HandleErrors('find by webhook', 'workflows')
  async findByWebhookId(webhookId: string): Promise<WorkflowDocument | null> {
    const matches = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT id
      FROM "workflows"
      WHERE "isDeleted" = false
        AND config->>'webhookId' = ${webhookId}
      LIMIT 1
    `;

    const match = matches[0];
    if (!match) {
      return null;
    }

    return this.workflowsService.findOne({
      id: match.id,
    });
  }

  /**
   * Trigger workflow via webhook
   */
  @HandleErrors('trigger via webhook', 'workflows')
  async triggerViaWebhook(
    webhookId: string,
    payload: Record<string, unknown>,
    deliveryId?: string,
  ): Promise<{ runId: string; status: string }> {
    const workflow = await this.findByWebhookId(webhookId);

    if (!workflow) {
      throw new NotFoundException({
        message: 'Webhook not found or workflow deleted',
      });
    }

    // Systemic workflow templates legitimately have no scalar owner IDs.
    const userId = workflow.userId ?? undefined;
    const organizationId = workflow.organizationId ?? undefined;

    if (!userId || !organizationId) {
      throw new Error(
        'Systemic workflow templates cannot be executed directly. Clone the workflow first.',
      );
    }

    await this.moduleAccess.assertAccess(organizationId, 'automation');

    await this.recordWebhookTrigger(String(workflow.id), organizationId);

    if (!this.workflowExecutorService) {
      throw new Error(
        'Workflow executor service is not available - cannot trigger workflow',
      );
    }

    const executor = this.workflowExecutorService;
    // The caller is a server outside the Genfeed app: the run keeps that.
    const result = await runWithGenerationEntry(
      {
        attribution: GenerationEntryAttribution.SERVER_VERIFIED,
        channel: GenerationEntryChannel.API,
      },
      () =>
        runWithOrganizationModule(
          { organizationId, moduleId: 'automation' },
          () =>
            executor.executeManualWorkflow(
              String(workflow.id),
              userId,
              organizationId,
              payload,
              {
                triggerSource: 'webhook',
                webhookId,
              },
              WorkflowExecutionTrigger.API,
              undefined,
              deliveryId
                ? this.buildDeliveryIdempotencyKey(
                    String(workflow.id),
                    deliveryId,
                  )
                : undefined,
            ),
        ),
    );

    return {
      runId: result.executionId,
      status: result.status,
    };
  }

  /**
   * Generate a unique, unguessable webhook ID.
   *
   * For `authType: 'none'` webhooks this ID is the *only* credential — it
   * must not be enumerable or predictable, so it uses the same CSPRNG as
   * the secret (128 bits of entropy is plenty for an identifier that isn't
   * itself compared, just looked up). Previously `Date.now()` + `Math.random()`,
   * which is both time-correlated and not cryptographically secure — see
   * genfeedai/genfeed.ai#5248.
   */
  private generateWebhookId(): string {
    return `${WORKFLOW_WEBHOOK_ID_PREFIX}${randomBytes(16).toString('base64url')}`;
  }

  /**
   * One run per (workflow, provider delivery id). The id is hashed so an
   * arbitrarily long header value still yields a bounded key.
   */
  private buildDeliveryIdempotencyKey(
    workflowId: string,
    deliveryId: string,
  ): string {
    const digest = createHash('sha256')
      .update(deliveryId, 'utf8')
      .digest('hex');
    return `webhook:${workflowId}:${digest}`;
  }

  /**
   * Record a trigger in the config's bookkeeping keys with one statement.
   *
   * The count is incremented in SQL and only `webhookLastTriggeredAt` and
   * `webhookTriggerCount` are written, so concurrent deliveries each count,
   * and a secret rotated or any other config edit saved meanwhile is not
   * overwritten by a stale copy of the whole `config` blob.
   */
  private async recordWebhookTrigger(
    workflowId: string,
    organizationId: string,
  ): Promise<void> {
    // sql-risk-audit: ignore raw-sql-review -- every value is a bound parameter; the JSON paths are constants
    const updated = await runHandledRawSql('checked-records', () =>
      this.prisma.$executeRaw(Prisma.sql`
      UPDATE "workflows"
      SET "config" = jsonb_set(
        jsonb_set(
          COALESCE("config", '{}'::jsonb),
          '{webhookLastTriggeredAt}',
          to_jsonb(${new Date().toISOString()}::text)
        ),
        '{webhookTriggerCount}',
        to_jsonb(
          CASE
            WHEN "config" #>> '{webhookTriggerCount}' ~ '^[0-9]+$'
              THEN ("config" #>> '{webhookTriggerCount}')::int
            ELSE 0
          END + 1
        )
      )
      WHERE "id" = ${workflowId}
        AND "organizationId" = ${organizationId}
        AND "isDeleted" = false
    `),
    );

    if (updated === 0) {
      throw new NotFoundException('Workflow');
    }
  }

  private getWorkflowConfigRecord(config: unknown): Record<string, unknown> {
    if (config && typeof config === 'object' && !Array.isArray(config)) {
      return { ...(config as Record<string, unknown>) };
    }

    return {};
  }

  private async patchWorkflowConfig(
    workflowId: string,
    organizationId: string,
    updates: Record<string, unknown>,
  ): Promise<void> {
    const workflow = await this.prisma.workflow.findFirst({
      select: { config: true, id: true, organizationId: true },
      where: scopedWhere(organizationId, { id: workflowId }),
    });

    if (!workflow) {
      throw new NotFoundException('Workflow');
    }

    const nextConfig = {
      ...this.getWorkflowConfigRecord(workflow.config),
      ...updates,
    };

    await this.prisma.workflow.update({
      data: {
        config: toPrismaJson(nextConfig),
      },
      where: scopedWhere(workflow.organizationId, { id: workflow.id }),
    });
  }

  /**
   * Generate a secure webhook secret: 256 bits from `crypto.randomBytes`,
   * base64url-encoded. Previously built from `Math.random()` (not a CSPRNG —
   * predictable given enough samples) — see genfeedai/genfeed.ai#5248.
   */
  private generateWebhookSecret(): string {
    return `whsec_${randomBytes(32).toString('base64url')}`;
  }
}
