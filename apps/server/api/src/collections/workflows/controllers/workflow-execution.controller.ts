import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import {
  CreditEstimateQueryDto,
  ExecutePartialDto,
  ExecuteWorkflowDto,
  PatchWorkflowNodesDto,
  ResumeExecutionDto,
  SubmitApprovalDto,
} from '@api/collections/workflows/dto/execute-workflow.dto';
import { WorkflowExecutionAuthorizationService } from '@api/collections/workflows/services/workflow-execution-authorization.service';
import { WorkflowExecutorService } from '@api/collections/workflows/services/workflow-executor.service';
import { WorkflowGenerationAdmissionPlanService } from '@api/collections/workflows/services/workflow-generation-admission-plan.service';
import { WorkflowRunControlService } from '@api/collections/workflows/services/workflow-run-control.service';
import { WorkflowRunVariationsService } from '@api/collections/workflows/services/workflow-run-variations.service';
import { WorkflowsService } from '@api/collections/workflows/services/workflows.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { RefuseBrandLimitedKeys } from '@api/helpers/decorators/scopes/refuse-brand-limited-keys.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { MemberReviewAnswer } from '@api/helpers/guards/api-key/member-review-answer.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { RunCreditsInterceptor } from '@api/helpers/interceptors/run-credits/run-credits.interceptor';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { API_KEY_CONTENT_GENERATION_SCOPES } from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import { wrapError } from '@api/helpers/utils/controller/wrap-error.util';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import {
  RateLimit,
  RateLimitPresets,
} from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { MemberRole } from '@genfeedai/contracts';
import type { JsonApiSingleResponse } from '@genfeedai/contracts/interfaces';
import {
  WorkflowExecutionSerializer,
  WorkflowSerializer,
} from '@genfeedai/serializers';
import type { CreditEstimate } from '@genfeedai/workflows/engine';
import { LoggerService } from '@libs/logger/logger.service';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Optional,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { Request } from 'express';

/**
 * Workflow execution, review-gate approvals, and node locking endpoints. Split
 * out of the former monolithic `WorkflowsController`.
 *
 * Schedule, lifecycle, thumbnail, and marketplace-publish routes that used to
 * live here were collapsed into `PATCH /workflows/:id` by the REST audit
 * (#1354); node lock/unlock became `PATCH /workflows/:id/nodes`.
 */
@AutoSwagger()
@OrganizationModule('automation')
@UseInterceptors(RunCreditsInterceptor)
@Controller('workflows')
@UseGuards(RolesGuard)
export class WorkflowExecutionController {
  constructor(
    private readonly workflowsService: WorkflowsService,
    private readonly workflowRunControlService: WorkflowRunControlService,
    private readonly workflowExecutionAuthorizationService: WorkflowExecutionAuthorizationService,
    private readonly workflowExecutorService: WorkflowExecutorService,
    private readonly workflowExecutionsService: WorkflowExecutionsService,
    readonly _loggerService: LoggerService,
    @Optional()
    private readonly workflowAdmissionPlan?: WorkflowGenerationAdmissionPlanService,
    @Optional()
    private readonly workflowRunVariations?: WorkflowRunVariationsService,
  ) {}

  /**
   * Canvas Run (`POST /workflows/:id/execute`). The page-level Run button
   * uses `POST /workflow-executions`; both must reach executeManualWorkflow
   * so a 1-node prompt actually executes.
   */
  @RateLimit(RateLimitPresets.generationStart)
  @Post(':workflowId/execute')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.CREATOR)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async execute(
    @Req() request: Request,
    @Param('workflowId') workflowId: string,
    @Body() dto: ExecuteWorkflowDto,
    @CurrentUser() user: User,
  ): Promise<JsonApiSingleResponse> {
    return wrapError(async () => {
      const scope = await this.workflowExecutionAuthorizationService.authorize({
        expectedContextVersion: dto.expectedContextVersion,
        organizationId: user.organizationId,
        requestedBrandId: user.brandId || undefined,
        threadId: dto.threadId,
        userId: user.userId ?? user.id,
        workflowId,
      });

      if (dto.selectedNodeIds && dto.selectedNodeIds.length > 0) {
        const partial = await this.workflowRunControlService.executePartial(
          workflowId,
          dto.selectedNodeIds,
          user.userId ?? user.id,
          user.organizationId,
          { inputValues: dto.inputValues },
        );
        return serializeSingle(request, WorkflowExecutionSerializer, partial);
      }

      const result = await this.workflowExecutorService.executeManualWorkflow(
        workflowId,
        user.userId ?? user.id,
        user.organizationId,
        dto.inputValues ?? {},
        {
          ...dto.metadata,
          ...(dto.debugMode === undefined ? {} : { debugMode: dto.debugMode }),
        },
        undefined,
        scope,
      );
      const execution = await this.workflowExecutionsService.findOne({
        id: result.executionId,
        organizationId: user.organizationId,
      });
      return serializeSingle(request, WorkflowExecutionSerializer, execution);
    }, 'Failed to execute workflow');
  }

  @RateLimit(RateLimitPresets.generationStart)
  @Post(':workflowId/execute/partial')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.CREATOR)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async executePartial(
    @Req() request: Request,
    @Param('workflowId') workflowId: string,
    @Body() dto: ExecutePartialDto,
    @CurrentUser() user: User,
  ): Promise<
    | JsonApiSingleResponse
    | { data: { runId: string; status: string; message: string } }
  > {
    return wrapError(async () => {
      const result = await this.workflowRunControlService.executePartial(
        workflowId,
        dto.nodeIds,
        user.userId ?? user.id,
        user.organizationId,
        { dryRun: dto.dryRun, respectLocks: dto.respectLocks },
      );

      if (dto.dryRun) {
        return {
          data: result as { runId: string; status: string; message: string },
        };
      }

      return serializeSingle(request, WorkflowExecutionSerializer, result);
    }, 'Failed to execute partial workflow');
  }

  @RateLimit(RateLimitPresets.generationStart)
  @Post(':workflowId/execute/resume/:runId')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.CREATOR)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async resumeExecution(
    @Param('workflowId') workflowId: string,
    @Param('runId') runId: string,
    @Body() dto: ResumeExecutionDto,
    @CurrentUser() user: User,
  ): Promise<{ data: { runId: string; status: string; message: string } }> {
    return wrapError(async () => {
      await this.workflowExecutionAuthorizationService.authorize({
        expectedContextVersion: dto.expectedContextVersion,
        organizationId: user.organizationId,
        requestedBrandId: user.brandId || undefined,
        threadId: dto.threadId,
        userId: user.userId ?? user.id,
        workflowId,
      });
      const result = await this.workflowRunControlService.resumeFromFailed(
        workflowId,
        runId,
        user.userId ?? user.id,
        user.organizationId,
      );

      return { data: result };
    }, 'Failed to resume workflow execution');
  }

  @TenantReadPolicy('mutating')
  @RefuseBrandLimitedKeys()
  @RateLimit(RateLimitPresets.quote)
  @Get(':workflowId/credits-estimate')
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async getCreditsEstimate(
    @Param('workflowId') workflowId: string,
    @Query() query: CreditEstimateQueryDto,
    @CurrentUser() user: User,
  ): Promise<{ data: CreditEstimate }> {
    return this.estimateCredits(workflowId, query, user);
  }

  /** Same estimate, for the inputs a run is about to start with. */
  @RefuseBrandLimitedKeys()
  @RateLimit(RateLimitPresets.quote)
  @Post(':workflowId/credits-estimate')
  @HttpCode(200)
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.CREATOR)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async getCreditsEstimateForInputs(
    @Param('workflowId') workflowId: string,
    @Body() dto: ExecuteWorkflowDto,
    @CurrentUser() user: User,
  ): Promise<{ data: CreditEstimate }> {
    return this.estimateCredits(
      workflowId,
      { inputValues: dto.inputValues, nodeIds: dto.selectedNodeIds },
      user,
    );
  }

  private estimateCredits(
    workflowId: string,
    options: CreditEstimateQueryDto & Pick<ExecuteWorkflowDto, 'inputValues'>,
    user: User,
  ): Promise<{ data: CreditEstimate }> {
    return wrapError(async () => {
      const estimate = await this.workflowRunControlService.validateCredits({
        actorUserId: user.userId ?? user.id,
        ...(user.apiKeyId
          ? { actorScopes: user.scopes ?? [], apiKeyId: user.apiKeyId }
          : {}),
        inputValues: options.inputValues,
        nodeIds: options.nodeIds,
        organizationId: user.organizationId,
        runId: options.runId,
        workflowId,
      });

      return { data: estimate };
    }, 'Failed to estimate credits');
  }

  @RateLimit(RateLimitPresets.quote)
  @Post(':workflowId/variations-quote')
  @HttpCode(200)
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.CREATOR)
  async getVariationsQuote(
    @Param('workflowId') workflowId: string,
    @Body() dto: ExecuteWorkflowDto,
    @CurrentUser() user: User,
  ) {
    return wrapError(async () => {
      if (dto.selectedNodeIds?.length || !this.workflowAdmissionPlan) {
        throw new BadRequestException(
          'Variation quotes require a full workflow run',
        );
      }
      const userId = user.userId ?? user.id;
      await this.workflowExecutionAuthorizationService.authorize({
        expectedContextVersion: dto.expectedContextVersion,
        organizationId: user.organizationId,
        requestedBrandId: user.brandId || undefined,
        threadId: dto.threadId,
        userId,
        workflowId,
      });
      const workflow = await this.workflowsService.findOne({
        id: workflowId,
        organizationId: user.organizationId,
      });
      if (!workflow?.versionId) {
        throw new BadRequestException('Workflow version is unavailable');
      }
      return {
        data: await this.workflowAdmissionPlan.quoteVariations({
          actorUserId: userId,
          ...(user.apiKeyId
            ? { apiKeyId: user.apiKeyId, actorScopes: user.scopes ?? [] }
            : {}),
          organizationId: user.organizationId,
          selection: { mode: 'full', respectLocks: false },
          trigger: {
            data: dto.inputValues ?? {},
            platform: 'manual',
            type: 'manual',
          },
          workflowId,
          workflowVersionId: workflow.versionId,
        }),
      };
    }, 'Failed to quote workflow variations');
  }

  /** Each variation branch of a run with its status and Library asset id. */
  @TenantReadPolicy('selected')
  @Get(':workflowId/executions/:runId/variations')
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async getRunVariations(
    @Param('workflowId') workflowId: string,
    @Param('runId') runId: string,
    @CurrentUser() user: User,
  ): Promise<{ data: unknown }> {
    return wrapError(async () => {
      const organizationId = resolveTenantReadScope(user).organizationId;
      const execution = await this.workflowExecutionsService.findOne({
        id: runId,
        organizationId,
        workflowId,
      });
      const variations = execution
        ? await this.workflowRunVariations?.read(organizationId, runId)
        : null;
      if (!variations) {
        throw new NotFoundException('Workflow run variations', runId);
      }
      return { data: variations };
    }, 'Failed to get run variations');
  }

  @TenantReadPolicy('selected')
  @Get(':workflowId/executions/:runId/logs')
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async getExecutionLogs(
    @Param('workflowId') workflowId: string,
    @Param('runId') runId: string,
    @CurrentUser() user: User,
  ): Promise<{ data: unknown }> {
    return wrapError(async () => {
      const logs = await this.workflowRunControlService.getExecutionLogs(
        workflowId,
        runId,
        resolveTenantReadScope(user).organizationId,
      );

      return { data: logs };
    }, 'Failed to get execution logs');
  }

  @Post(':workflowId/executions/:executionId/approve')
  @MemberReviewAnswer()
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.CREATOR)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async submitApproval(
    @Param('workflowId') workflowId: string,
    @Param('executionId') executionId: string,
    @Body() dto: SubmitApprovalDto,
    @CurrentUser() user: User,
  ): Promise<{
    data: {
      executionId: string;
      nodeId: string;
      status: 'approved' | 'rejected';
      approvedBy: string;
      approvedAt: string;
      rejectionReason?: string;
    };
  }> {
    return wrapError(async () => {
      await this.workflowExecutionAuthorizationService.authorize({
        expectedContextVersion: dto.expectedContextVersion,
        organizationId: user.organizationId,
        requestedBrandId: user.brandId || undefined,
        threadId: dto.threadId,
        userId: user.userId ?? user.id,
        workflowId,
      });
      const result =
        await this.workflowExecutorService.submitReviewGateApproval(
          workflowId,
          executionId,
          user.userId ?? user.id,
          user.organizationId,
          dto.nodeId,
          dto.approved,
          dto.rejectionReason,
        );

      return { data: result };
    }, 'Failed to submit workflow approval');
  }

  /**
   * Lock and/or unlock workflow nodes. Collapsed from the former
   * `POST /workflows/:id/nodes/lock` and `/nodes/unlock` RPC routes (#1354):
   * `lock` adds node ids to the locked set, `unlock` removes them.
   */
  @Patch(':workflowId/nodes')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.CREATOR)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async patchNodes(
    @Req() request: Request,
    @Param('workflowId') workflowId: string,
    @Body() dto: PatchWorkflowNodesDto,
    @CurrentUser() user: User,
  ): Promise<JsonApiSingleResponse> {
    return wrapError(async () => {
      await this.workflowsService.findMutableOwnedOrThrow(workflowId, {
        organizationId: user.organizationId,
        userId: user.userId ?? user.id,
      });

      if (dto.lock && dto.lock.length > 0) {
        await this.workflowsService.lockNodes(
          workflowId,
          dto.lock,
          user.organizationId,
        );
      }

      if (dto.unlock && dto.unlock.length > 0) {
        await this.workflowsService.unlockNodes(
          workflowId,
          dto.unlock,
          user.organizationId,
        );
      }

      const workflow = await this.workflowsService.findOwnedOrThrow(
        workflowId,
        {
          organizationId: user.organizationId,
          userId: user.userId ?? user.id,
        },
      );

      return serializeSingle(request, WorkflowSerializer, workflow);
    }, 'Failed to update workflow node locks');
  }
}
