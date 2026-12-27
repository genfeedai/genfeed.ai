import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import {
  GenerateWorkflowWebhookDto,
  PatchWorkflowWebhookDto,
} from '@api/collections/workflows/dto/webhook.dto';
import { WorkflowWebhookService } from '@api/collections/workflows/services/workflow-webhook.service';
import { WorkflowsService } from '@api/collections/workflows/services/workflows.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { ApiKeyScope, WorkflowWebhookAuthType } from '@genfeedai/contracts';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpException,
  HttpStatus,
  Param,
  Patch,
  Post,
} from '@nestjs/common';

/**
 * Per-workflow webhook configuration (generate / rotate secret / delete /
 * inspect). The inbound trigger traffic itself is handled by
 * `WebhooksController`. Split out of the former monolithic `WorkflowsController`.
 */
@AutoSwagger()
@OrganizationModule('automation')
@AssignedBrandsOnly('content')
@Controller('workflows')
export class WorkflowWebhookManagementController {
  constructor(
    private readonly workflowsService: WorkflowsService,
    private readonly workflowWebhookService: WorkflowWebhookService,
    private readonly configService: ConfigService,
    readonly _loggerService: LoggerService,
  ) {}

  private normalizeWebhookAuthType(value: unknown): WorkflowWebhookAuthType {
    return (Object.values(WorkflowWebhookAuthType) as unknown[]).includes(value)
      ? (value as WorkflowWebhookAuthType)
      : WorkflowWebhookAuthType.SECRET;
  }

  @Post(':workflowId/webhook')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async generateWebhook(
    @Param('workflowId') workflowId: string,
    @Body() body: GenerateWorkflowWebhookDto,
    @CurrentUser() user: User,
  ): Promise<{
    data: {
      webhookId: string;
      webhookUrl: string;
      webhookSecret: string | null;
      authType: WorkflowWebhookAuthType;
    };
  }> {
    await this.workflowsService.findMutableOwnedOrThrow(workflowId, {
      organizationId: user.organizationId,
      userId: user.userId ?? user.id,
    });

    const result = await this.workflowWebhookService.generateWebhook(
      workflowId,
      user.organizationId,
      body.authType || WorkflowWebhookAuthType.SECRET,
    );

    return { data: result };
  }

  /**
   * Update the webhook config. `rotateSecret: true` regenerates the secret in
   * place. Collapsed from the former
   * `POST /workflows/:id/webhook/regenerate-secret` RPC route (#1354); the
   * 'webhook not configured' guard is preserved.
   */
  @Patch(':workflowId/webhook')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async patchWebhook(
    @Param('workflowId') workflowId: string,
    @Body() body: PatchWorkflowWebhookDto,
    @CurrentUser() user: User,
  ): Promise<{ data: { webhookSecret: string } }> {
    const workflow = await this.workflowsService.findMutableOwnedOrThrow(
      workflowId,
      {
        organizationId: user.organizationId,
        userId: user.userId ?? user.id,
      },
    );

    if (!body.rotateSecret) {
      throw new HttpException(
        'No supported webhook update was requested',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (!workflow.webhookId) {
      throw new HttpException(
        'Webhook not configured for this workflow',
        HttpStatus.BAD_REQUEST,
      );
    }

    const result = await this.workflowWebhookService.regenerateWebhookSecret(
      workflowId,
      user.organizationId,
    );
    return { data: result };
  }

  @Delete(':workflowId/webhook')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async deleteWebhook(
    @Param('workflowId') workflowId: string,
    @CurrentUser() user: User,
  ): Promise<{ data: { message: string } }> {
    await this.workflowsService.findMutableOwnedOrThrow(workflowId, {
      organizationId: user.organizationId,
      userId: user.userId ?? user.id,
    });

    await this.workflowWebhookService.deleteWebhook(
      workflowId,
      user.organizationId,
    );
    return { data: { message: 'Webhook deleted' } };
  }

  @TenantReadPolicy('owner')
  @Get(':workflowId/webhook')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async getWebhookInfo(
    @Param('workflowId') workflowId: string,
    @CurrentUser() user: User,
  ): Promise<{
    data: {
      webhookId: string | null;
      webhookUrl: string | null;
      authType: WorkflowWebhookAuthType;
      triggerCount: number;
      lastTriggeredAt: Date | null;
    };
  }> {
    const workflow = await this.workflowsService.findOwnedOrThrow(workflowId, {
      organizationId: user.organizationId,
      userId: user.userId ?? user.id,
    });

    const baseUrl = this.configService.apiUrl;

    return {
      data: {
        authType: this.normalizeWebhookAuthType(workflow.webhookAuthType),
        lastTriggeredAt: workflow.webhookLastTriggeredAt || null,
        triggerCount: workflow.webhookTriggerCount || 0,
        webhookId: workflow.webhookId || null,
        webhookUrl: workflow.webhookId
          ? `${baseUrl}/v1/webhooks/${workflow.webhookId}`
          : null,
      },
    };
  }
}
