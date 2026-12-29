import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { EnsureReleaseFromPostDto } from '@api/collections/post-groups/dto/ensure-release-from-post.dto';
import { PostGroupsQueryDto } from '@api/collections/post-groups/dto/post-groups-query.dto';
import { PreviewReleasePolicyDto } from '@api/collections/post-groups/dto/preview-release-policy.dto';
import {
  PostGroupBatchService,
  readBatchIndexes,
} from '@api/collections/post-groups/services/post-group-batch.service';
import {
  POLICY_PREVIEW_ACTIONS,
  PostGroupPolicyPreviewService,
  type ReleasePolicyAction,
} from '@api/collections/post-groups/services/post-group-policy-preview.service';
import { PostGroupRecurrenceService } from '@api/collections/post-groups/services/post-group-recurrence.service';
import { PostGroupReopenService } from '@api/collections/post-groups/services/post-group-reopen.service';
import { PostGroupsService } from '@api/collections/post-groups/services/post-groups.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { AnyMemberWrite } from '@api/helpers/decorators/roles/roles.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { assertApiKeyPublishingScope } from '@api/helpers/utils/auth/api-key-publishing-scope.util';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { ApiKeyScope } from '@genfeedai/contracts';
import { scheduleRecoveryFromSchema } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import { ReleaseGroupSerializer } from '@genfeedai/serializers';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

/** The one target a resume is limited to, when the body names it. */
function readResumeTargetId(body: unknown): string | undefined {
  const targetId =
    body && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>).targetId
      : undefined;
  if (targetId === undefined) return undefined;
  if (typeof targetId !== 'string' || targetId.trim().length === 0) {
    throw new BadRequestException('targetId must be a non-empty string.');
  }
  return targetId;
}

@AutoSwagger()
@ApiTags('PostGroups')
@OrganizationModule('publishing')
@Controller('post-groups')
export class PostGroupsController {
  constructor(
    private readonly postGroupsService: PostGroupsService,
    private readonly postGroupRecurrenceService: PostGroupRecurrenceService,
    private readonly postGroupBatchService: PostGroupBatchService,
    private readonly postGroupReopenService: PostGroupReopenService,
    private readonly postGroupPolicyPreviewService: PostGroupPolicyPreviewService,
  ) {}

  @TenantReadPolicy('selected')
  @Get()
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async findAll(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Query() query: PostGroupsQueryDto,
  ) {
    const readScope = resolveTenantReadScope(user);
    const organization = readScope.organizationId;
    const data = await this.postGroupsService.list(organization, query);
    return serializeCollection(req, ReleaseGroupSerializer, data);
  }

  @Post()
  @RequiredScopes(ApiKeyScope.POSTS_DRAFT, ApiKeyScope.POSTS_SCHEDULE)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async create(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Body() body: unknown, // body-validation-audit: ignore - create: PostGroupContractService.parseCreateInput (zod)
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    const metadata = user;
    const data = await this.postGroupsService.create(
      metadata.organizationId,
      user.id,
      body,
      idempotencyKey,
      undefined,
      metadata,
    );
    return serializeSingle(req, ReleaseGroupSerializer, data);
  }

  /**
   * Checks every release of a batch without creating any (#10134). Returns the
   * releases that would be refused, by position.
   */
  @AnyMemberWrite()
  @Post('batch/validate')
  @RequiredScopes(ApiKeyScope.POSTS_DRAFT, ApiKeyScope.POSTS_SCHEDULE)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async validateBatch(
    @CurrentUser() user: User,
    @Body() body: { releases?: unknown }, // body-validation-audit: ignore - each release goes through parseCreateInput (zod) in the batch service
  ) {
    this.postGroupBatchService.assertBatchShape(body?.releases);
    await this.postGroupBatchService.assertBrandAccess(
      user.organizationId,
      body.releases,
      user.allowedBrandIds,
    );
    return {
      errors: await this.postGroupBatchService.validate(
        user.organizationId,
        body.releases,
      ),
    };
  }

  /**
   * Checks one release by the rules creation applies, without creating it.
   * `error` says why it would be refused, or is null (#11425).
   */
  @AnyMemberWrite()
  @Post('validate')
  @RequiredScopes(ApiKeyScope.POSTS_DRAFT, ApiKeyScope.POSTS_SCHEDULE)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async validateRelease(
    @CurrentUser() user: User,
    @Body() body: { release?: unknown }, // body-validation-audit: ignore - the release goes through parseCreateInput (zod) in the batch service
  ) {
    await this.postGroupBatchService.assertBrandAccess(
      user.organizationId,
      [body?.release],
      user.allowedBrandIds,
    );
    return {
      error: await this.postGroupBatchService.validateRelease(
        user.organizationId,
        body?.release,
      ),
    };
  }

  /** The posts of a batch as a reviewer reads them (#10134). */
  @AnyMemberWrite()
  @Post('batch/preview')
  @RequiredScopes(ApiKeyScope.POSTS_DRAFT, ApiKeyScope.POSTS_SCHEDULE)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async previewBatch(
    @CurrentUser() user: User,
    @Body() body: { releases?: unknown }, // body-validation-audit: ignore - each release goes through parseCreateInput (zod) in the batch service
  ) {
    this.postGroupBatchService.assertBatchShape(body?.releases);
    await this.postGroupBatchService.assertBrandAccess(
      user.organizationId,
      body.releases,
      user.allowedBrandIds,
    );
    const { posts } = await this.postGroupBatchService.describe(
      user.organizationId,
      user.userId ?? user.id,
      body.releases,
    );
    return { posts };
  }

  /**
   * The brand Policy holds a release would meet, stated before an MCP client
   * asks the person to confirm it. Either `releases` the call would create, or
   * an existing `releaseId` with the `action` that would run on it. Reads only.
   */
  @AnyMemberWrite()
  @Post('policy-preview')
  @RequiredScopes(ApiKeyScope.POSTS_DRAFT, ApiKeyScope.POSTS_SCHEDULE)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async previewPolicy(
    @CurrentUser() user: User,
    @Body() body: PreviewReleasePolicyDto,
  ) {
    if (typeof body?.releaseId === 'string' && body.releaseId) {
      if (!POLICY_PREVIEW_ACTIONS.some((action) => action === body.action)) {
        throw new BadRequestException(
          'action must be publish-now, resume or reopen.',
        );
      }
      return {
        holds: await this.postGroupPolicyPreviewService.previewRelease(
          user.organizationId,
          body.releaseId,
          body.action as ReleasePolicyAction,
          body.scheduledDate,
        ),
      };
    }
    this.postGroupBatchService.assertBatchShape(body?.releases);
    await this.postGroupBatchService.assertBrandAccess(
      user.organizationId,
      body.releases,
      user.allowedBrandIds,
    );
    return {
      holds: await this.postGroupPolicyPreviewService.previewReleases(
        user.organizationId,
        body.releases,
      ),
    };
  }

  /**
   * Creates a batch of releases; a bad release is reported by position and the
   * rest are created. Reached after the batch was approved.
   */
  @Post('batch')
  @RequiredScopes(ApiKeyScope.POSTS_DRAFT, ApiKeyScope.POSTS_SCHEDULE)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async createBatch(
    @CurrentUser() user: User,
    @Body()
    body: { idempotencyKey?: unknown; indexes?: unknown; releases?: unknown }, // body-validation-audit: ignore - each release goes through parseCreateInput (zod) in the batch service; indexes are checked below
  ) {
    this.postGroupBatchService.assertBatchShape(body?.releases);
    const indexes = readBatchIndexes(body.indexes, body.releases.length);
    const keyBase =
      typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()
        ? body.idempotencyKey.trim()
        : null;
    if (!keyBase) {
      throw new BadRequestException('idempotencyKey is required for a batch.');
    }
    // Cut short, two keys would share a prefix and so share releases.
    if (keyBase.length > 200) {
      throw new BadRequestException(
        'idempotencyKey must be at most 200 characters.',
      );
    }
    await this.postGroupBatchService.assertBrandAccess(
      user.organizationId,
      body.releases,
      user.allowedBrandIds,
    );
    return this.postGroupBatchService.create(
      user.organizationId,
      user.id,
      body.releases,
      { apiKeyContext: user, keyBase, ...(indexes ? { indexes } : {}) },
    );
  }

  @Post('from-post')
  @RequiredScopes(ApiKeyScope.POSTS_SCHEDULE)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async ensureFromPost(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Body() body: EnsureReleaseFromPostDto,
  ) {
    const metadata = user;
    const data = await this.postGroupsService.ensureReleaseForPost(
      metadata.organizationId,
      user.id,
      body.postId,
    );
    return serializeSingle(req, ReleaseGroupSerializer, data);
  }

  @AnyMemberWrite()
  @Post('recurrence/preview')
  @RequiredScopes(ApiKeyScope.POSTS_SCHEDULE)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  // body-validation-audit: ignore - previewRecurrenceOccurrences parses it with a zod schema
  previewRecurrence(@Body() body: unknown) {
    return this.postGroupRecurrenceService.preview(body);
  }

  @TenantReadPolicy('selected')
  @Get(':id')
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async getOne(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
  ) {
    const readScope = resolveTenantReadScope(user);
    const organization = readScope.organizationId;
    const data = await this.postGroupsService.getOne(organization, id);
    return serializeSingle(req, ReleaseGroupSerializer, data);
  }

  @Patch(':id')
  @RequiredScopes(
    ApiKeyScope.POSTS_DRAFT,
    ApiKeyScope.POSTS_SCHEDULE,
    ApiKeyScope.POSTS_PUBLISH,
  )
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async update(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() body: unknown, // body-validation-audit: ignore - action is matched against a closed list, and the body goes to parseUpdateInput (zod) or the reopen date check
  ) {
    const metadata = user;
    const organization = metadata.organizationId;
    const action =
      body && typeof body === 'object' && !Array.isArray(body)
        ? (body as Record<string, unknown>).action
        : undefined;

    // State transitions via PATCH body (preferred over POST /:id/{verb}).
    if (typeof action === 'string') {
      let data: Awaited<ReturnType<PostGroupsService['pause']>>;
      switch (action) {
        case 'pause':
          data = await this.postGroupsService.pause(organization, user.id, id);
          break;
        case 'resume':
          data = await this.postGroupsService.resume(
            organization,
            user.id,
            id,
            readResumeTargetId(body),
          );
          break;
        case 'cancel':
          data = await this.postGroupsService.cancel(organization, user.id, id);
          break;
        case 'reopen':
          data = await this.postGroupReopenService.reopen(
            organization,
            user.id,
            id,
            body,
            metadata,
          );
          break;
        case 'publish-now':
          data = await this.postGroupsService.publishNow(
            organization,
            user.id,
            id,
          );
          break;
        case 'series-pause':
          data = await this.postGroupRecurrenceService.pauseFuture(
            organization,
            user.id,
            id,
          );
          break;
        case 'series-resume':
          data = await this.postGroupRecurrenceService.resumeFuture(
            organization,
            user.id,
            id,
          );
          break;
        case 'series-cancel-future':
          data = await this.postGroupRecurrenceService.cancelFuture(
            organization,
            user.id,
            id,
          );
          break;
        case 'republish':
          data = await this.postGroupsService.republishAt(
            organization,
            user.id,
            id,
            body,
            metadata,
          );
          break;
        default:
          throw new BadRequestException('Unknown release action.');
      }
      return serializeSingle(req, ReleaseGroupSerializer, data);
    }

    const data = await this.postGroupsService.update(
      organization,
      user.id,
      id,
      body,
      metadata,
    );
    return serializeSingle(req, ReleaseGroupSerializer, data);
  }

  @Patch(':id/targets/:targetId')
  @RequiredScopes(ApiKeyScope.POSTS_SCHEDULE, ApiKeyScope.POSTS_PUBLISH)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async updateTarget(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Param('targetId') targetId: string,
    @Body() body: unknown, // body-validation-audit: ignore - action is matched against a closed list, and the body goes to parseTargetInput (zod)
  ) {
    const metadata = user;
    const action =
      body && typeof body === 'object' && !Array.isArray(body)
        ? (body as Record<string, unknown>).action
        : undefined;
    if (action === 'schedule') {
      assertApiKeyPublishingScope(user, 'schedule');
      const scheduledDate =
        body && typeof body === 'object' && !Array.isArray(body)
          ? (body as Record<string, unknown>).scheduledDate
          : undefined;
      const data = await this.postGroupsService.scheduleTarget(
        metadata.organizationId,
        user.id,
        id,
        targetId,
        typeof scheduledDate === 'string' ? scheduledDate : '',
        { source: 'post-desk' },
      );
      return serializeSingle(req, ReleaseGroupSerializer, data);
    }
    if (action === 'publish-now') {
      assertApiKeyPublishingScope(user, 'publish');
      const recovery = scheduleRecoveryFromSchema
        .optional()
        .safeParse((body as Record<string, unknown>).recoveryFrom);
      if (!recovery.success)
        throw new BadRequestException('Invalid schedule to recover.');
      const data = await this.postGroupsService.publishTargetNow(
        metadata.organizationId,
        user.id,
        id,
        targetId,
        { source: 'post-desk' },
        ...(recovery.data ? [recovery.data] : []),
      );
      return serializeSingle(req, ReleaseGroupSerializer, data);
    }
    if (action === 'publish-via-tiktok-app') {
      assertApiKeyPublishingScope(user, 'publish');
      const data = await this.postGroupsService.publishTargetViaTikTokApp(
        metadata.organizationId,
        user.id,
        id,
        targetId,
        { source: 'post-desk' },
      );
      return serializeSingle(req, ReleaseGroupSerializer, data);
    }
    const data = await this.postGroupsService.updateTarget(
      metadata.organizationId,
      user.id,
      id,
      targetId,
      body,
      metadata,
    );
    return serializeSingle(req, ReleaseGroupSerializer, data);
  }

  @Patch(':id/series/future')
  @RequiredScopes(ApiKeyScope.POSTS_SCHEDULE)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async editFutureSeries(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() body: unknown, // body-validation-audit: ignore - parseSeriesUpdate (zod) in the recurrence service
  ) {
    const organization = user.organizationId;
    const data = await this.postGroupRecurrenceService.editFuture(
      organization,
      user.id,
      id,
      body,
    );
    return serializeSingle(req, ReleaseGroupSerializer, data);
  }
}
