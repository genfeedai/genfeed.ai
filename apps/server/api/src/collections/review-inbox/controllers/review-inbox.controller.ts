import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import {
  ReviewInboxBatchDecisionDto,
  ReviewInboxDecisionDto,
} from '@api/collections/review-inbox/dto/review-inbox-decision.dto';
import { PublishApprovalHistoryService } from '@api/collections/review-inbox/services/publish-approval-history.service';
import { ReviewInboxService } from '@api/collections/review-inbox/services/review-inbox.service';
import { ReviewInboxDecisionService } from '@api/collections/review-inbox/services/review-inbox-decision.service';
import { ScheduledReleaseBatchApprovalService } from '@api/collections/review-inbox/services/scheduled-release-batch-approval.service';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { ApiKeyScope } from '@genfeedai/contracts';
import type {
  IReviewInboxBatchDecisionResult,
  IReviewInboxCount,
  IScheduledReleaseBatchReview,
  JsonApiCollectionResponse,
  JsonApiSingleResponse,
} from '@genfeedai/contracts/interfaces';
import {
  PublishApprovalHistorySerializer,
  ReviewInboxDecisionSerializer,
  ReviewInboxItemSerializer,
} from '@genfeedai/serializers';
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

/**
 * One review inbox (#7340): workflow review gates and MCP approvals waiting on
 * a human. Membership is required; resolving a row needs the role its owner
 * requires (MCP approvals stay owner/admin only).
 */
@ApiTags('Review inbox')
@AutoSwagger()
@Controller('review-inbox')
@UseGuards(RolesGuard)
export class ReviewInboxController {
  constructor(
    private readonly reviewInbox: ReviewInboxService,
    private readonly decisions: ReviewInboxDecisionService,
    private readonly scheduledBatches: ScheduledReleaseBatchApprovalService,
    private readonly approvalHistory: PublishApprovalHistoryService,
  ) {}

  @TenantReadPolicy('selected')
  @Get()
  @ApiKeyReadAccess()
  @ApiOperation({
    summary: 'List pending workflow review gates and MCP approvals',
  })
  async list(
    @Req() req: Request,
    @CurrentUser() user: User,
  ): Promise<JsonApiCollectionResponse> {
    const scope = resolveTenantReadScope(user);
    const access = await this.reviewInbox.resolveViewerAccess(
      Object.assign(req, { user }),
      scope,
    );
    const items = await this.reviewInbox.listPending(
      {
        brandId: scope.brandId,
        organizationId: scope.organizationId,
      },
      access,
    );
    return serializeCollection(req, ReviewInboxItemSerializer, {
      docs: items,
      total: items.length,
    });
  }

  @TenantReadPolicy('selected')
  @Get('count')
  @ApiKeyReadAccess()
  @ApiOperation({
    summary: 'How many drafts and requests wait for a decision',
  })
  async count(
    @Req() req: Request,
    @CurrentUser() user: User,
  ): Promise<IReviewInboxCount> {
    const scope = resolveTenantReadScope(user);
    const access = await this.reviewInbox.resolveViewerAccess(
      Object.assign(req, { user }),
      scope,
    );
    return {
      waitingCount: await this.reviewInbox.countWaiting(
        { brandId: scope.brandId, organizationId: scope.organizationId },
        access,
      ),
    };
  }

  @TenantReadPolicy('selected')
  @Get('history')
  @ApiKeyReadAccess()
  @ApiOperation({
    summary: 'List the latest publish approvals and how each was given',
  })
  async listHistory(
    @Req() req: Request,
    @CurrentUser() user: User,
  ): Promise<JsonApiCollectionResponse> {
    const scope = resolveTenantReadScope(user);
    const access = await this.reviewInbox.resolveViewerAccess(
      Object.assign(req, { user }),
      scope,
    );
    const items = await this.approvalHistory.listRecent(
      {
        brandId: scope.brandId,
        organizationId: scope.organizationId,
      },
      access,
    );
    return serializeCollection(req, PublishApprovalHistorySerializer, {
      docs: items,
      total: items.length,
    });
  }

  @TenantReadPolicy('selected')
  @Get('batches/:approvalId')
  @ApiKeyReadAccess()
  @ApiOperation({
    summary:
      'Every post of a scheduled release batch an MCP client asked to schedule, for review before approving',
  })
  async getBatch(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Param('approvalId') approvalId: string,
  ): Promise<IScheduledReleaseBatchReview> {
    const scope = resolveTenantReadScope(user);
    const access = await this.reviewInbox.resolveViewerAccess(
      Object.assign(req, { user }),
      scope,
    );
    if (!access.canResolveMcpApprovals) {
      throw new ForbiddenException(
        'Only organization owners and admins can review MCP approvals',
      );
    }
    const review = await this.scheduledBatches.getReview(
      scope.organizationId,
      user.userId ?? user.id,
      approvalId,
      access.brandIds,
    );
    if (review.status !== 'scheduling') return review;
    // An approved week with no outcome is one whose run stopped: finish it
    // here, with the posts the reviewer kept, rather than leave it unscheduled.
    const resumed = await this.scheduledBatches.resumeStalled(
      scope.organizationId,
      approvalId,
      user,
      access.brandIds,
    );
    return resumed
      ? this.scheduledBatches.getReview(
          scope.organizationId,
          user.userId ?? user.id,
          approvalId,
          access.brandIds,
        )
      : review;
  }

  @Post('decisions')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Approve or reject one review inbox item through its owner',
  })
  async decide(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Body() dto: ReviewInboxDecisionDto,
  ): Promise<JsonApiSingleResponse> {
    const access = await this.reviewInbox.resolveViewerAccess(
      Object.assign(req, { user }),
      resolveTenantReadScope(user),
    );
    const result = await this.decisions.decide(user, access, dto);
    return serializeSingle(req, ReviewInboxDecisionSerializer, result);
  }

  @Post('decisions/batch')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Approve or reject several review inbox items in one request; per-item failures are reported without aborting the rest',
  })
  async decideMany(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Body() dto: ReviewInboxBatchDecisionDto,
  ): Promise<IReviewInboxBatchDecisionResult> {
    const access = await this.reviewInbox.resolveViewerAccess(
      Object.assign(req, { user }),
      resolveTenantReadScope(user),
    );
    return this.decisions.decideMany(user, access, dto);
  }
}
