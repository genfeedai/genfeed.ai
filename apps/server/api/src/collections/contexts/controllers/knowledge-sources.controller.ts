import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { CreateKnowledgeSourceDto } from '@api/collections/contexts/dto/create-knowledge-source.dto';
import { CreateKnowledgeVersionDto } from '@api/collections/contexts/dto/create-knowledge-version.dto';
import {
  KnowledgeEligibilityDto,
  KnowledgeProcessingDto,
  KnowledgeVerificationDto,
} from '@api/collections/contexts/dto/knowledge-lifecycle.dto';
import { KnowledgeListDto } from '@api/collections/contexts/dto/knowledge-list.dto';
import { KnowledgeRefreshPolicyDto } from '@api/collections/contexts/dto/knowledge-refresh-policy.dto';
import { UpdateKnowledgeSourceDto } from '@api/collections/contexts/dto/update-knowledge-source.dto';
import { KnowledgeCaptureService } from '@api/collections/contexts/services/knowledge-capture.service';
import { KnowledgeRecordsService } from '@api/collections/contexts/services/knowledge-records.service';
import { KnowledgeRefreshService } from '@api/collections/contexts/services/knowledge-refresh.service';
import { resolveKnowledgeActor } from '@api/collections/contexts/utils/knowledge-actor.util';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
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
import { ApiKeyScope, MemberRole } from '@genfeedai/contracts';
import {
  KnowledgeSourceSerializer,
  KnowledgeSourceVersionSerializer,
} from '@genfeedai/serializers';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiQuery } from '@nestjs/swagger';
import type { Request } from 'express';

const KNOWLEDGE_SOURCE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;

@AutoSwagger()
@ApiBearerAuth()
@Controller('knowledge-sources')
export class KnowledgeSourcesController {
  constructor(
    private readonly records: KnowledgeRecordsService,
    private readonly capture: KnowledgeCaptureService,
    private readonly refresh: KnowledgeRefreshService,
  ) {}

  /**
   * Create a source. With `text` or `referenceUrl` the capture also records
   * version 1 and starts the canonical ingestion workflow.
   */
  @Post()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description:
      'Stable capture identity reused for retries; changing its payload returns 409.',
  })
  @ApiQuery({
    name: 'brandId',
    required: false,
    type: String,
    description:
      'Selected brand in the authenticated organization; omit for organization scope',
  })
  async create(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateKnowledgeSourceDto,
    @Query('brandId') brandId?: string,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    const result = await this.capture.capture(
      resolveKnowledgeActor(user, brandId),
      dto,
      idempotencyKey,
    );
    return {
      ...serializeSingle(request, KnowledgeSourceSerializer, result.source),
      ...(result.jobId ? { jobId: result.jobId } : {}),
      ...(result.version ? { versionId: result.version.id } : {}),
    };
  }

  /** Queue ingestion for every current version that is not ready yet. */
  @Post('backfill')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @UseGuards(RolesGuard)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  async backfill(@CurrentUser() user: AuthenticatedUser) {
    return this.capture.backfill(resolveKnowledgeActor(user));
  }

  @TenantReadPolicy('selected')
  @Get()
  @ApiKeyReadAccess()
  @ApiQuery({
    name: 'brandId',
    required: false,
    type: String,
    description:
      'Selected brand in the authenticated organization; omit for organization scope',
  })
  async list(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: KnowledgeListDto,
    @Query('brandId') brandId?: string,
  ) {
    return serializeCollection(
      request,
      KnowledgeSourceSerializer,
      await this.records.listSources(
        resolveKnowledgeActor(user, brandId, resolveTenantReadScope(user)),
        query.page,
        query.limit,
      ),
    );
  }

  @TenantReadPolicy('selected')
  @Get('eligible-versions')
  @ApiKeyReadAccess()
  @ApiQuery({
    name: 'brandId',
    required: false,
    type: String,
    description:
      'Selected brand in the authenticated organization; omit for organization scope',
  })
  async eligible(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: KnowledgeListDto,
    @Query('brandId') brandId?: string,
  ) {
    return serializeCollection(
      request,
      KnowledgeSourceVersionSerializer,
      await this.records.listEligibleVersions(
        resolveKnowledgeActor(user, brandId, resolveTenantReadScope(user)),
        query.page,
        query.limit,
      ),
    );
  }

  @TenantReadPolicy('selected')
  @Get(':sourceId')
  @ApiKeyReadAccess()
  @ApiQuery({
    name: 'brandId',
    required: false,
    type: String,
    description:
      'Selected brand in the authenticated organization; omit for organization scope',
  })
  async find(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('sourceId') id: string,
    @Query('brandId') brandId?: string,
  ) {
    return serializeSingle(
      request,
      KnowledgeSourceSerializer,
      await this.records.getSource(
        resolveKnowledgeActor(user, brandId, resolveTenantReadScope(user)),
        id,
      ),
    );
  }

  @Patch(':sourceId')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiQuery({
    name: 'brandId',
    required: false,
    type: String,
    description:
      'Selected brand in the authenticated organization; omit for organization scope',
  })
  async update(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('sourceId') id: string,
    @Body() dto: UpdateKnowledgeSourceDto,
    @Query('brandId') brandId?: string,
  ) {
    const actor = resolveKnowledgeActor(user, brandId);
    const source = await this.records.updateSource(actor, id, dto);
    if (dto.isVisible === false) {
      await this.refresh.unscheduleSource(actor, id);
    }
    return serializeSingle(request, KnowledgeSourceSerializer, source);
  }

  @Delete(':sourceId')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiQuery({
    name: 'brandId',
    required: false,
    type: String,
    description:
      'Selected brand in the authenticated organization; omit for organization scope',
  })
  async remove(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('sourceId') id: string,
    @Query('brandId') brandId?: string,
  ) {
    const actor = resolveKnowledgeActor(user, brandId);
    await this.refresh.unscheduleSource(actor, id);
    return serializeSingle(
      request,
      KnowledgeSourceSerializer,
      await this.records.deleteSource(actor, id),
    );
  }

  @Post(':sourceId/versions')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiQuery({
    name: 'brandId',
    required: false,
    type: String,
    description:
      'Selected brand in the authenticated organization; omit for organization scope',
  })
  async version(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('sourceId') id: string,
    @Body() dto: CreateKnowledgeVersionDto,
    @Query('brandId') brandId?: string,
  ) {
    const result = await this.capture.createVersion(
      resolveKnowledgeActor(user, brandId),
      id,
      dto,
    );
    return {
      ...serializeSingle(
        request,
        KnowledgeSourceVersionSerializer,
        result.version,
      ),
      jobId: result.jobId,
    };
  }

  /** Requeue the current version after a failure without creating duplicates. */
  @Patch(':sourceId/refresh-policy')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiQuery({
    name: 'brandId',
    required: false,
    type: String,
  })
  async refreshPolicy(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('sourceId') id: string,
    @Body() dto: KnowledgeRefreshPolicyDto,
    @Query('brandId') brandId?: string,
  ) {
    return serializeSingle(
      request,
      KnowledgeSourceSerializer,
      await this.refresh.setPolicy(
        resolveKnowledgeActor(user, brandId),
        id,
        dto,
      ),
    );
  }

  @Post(':sourceId/refresh')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
  })
  @ApiQuery({
    name: 'brandId',
    required: false,
    type: String,
  })
  async refreshNow(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('sourceId') id: string,
    @Query('brandId') brandId?: string,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    if (!idempotencyKey || !KNOWLEDGE_SOURCE_ID_PATTERN.test(idempotencyKey)) {
      throw new BadRequestException(
        'Idempotency-Key must contain 8–128 letters, digits, dots, colons, underscores or hyphens',
      );
    }
    const actor = resolveKnowledgeActor(user, brandId);
    const result = await this.refresh.refresh(actor, id, idempotencyKey, {
      force: true,
    });
    const source = await this.records.getSource(actor, id);
    return {
      ...serializeSingle(request, KnowledgeSourceSerializer, source),
      jobId: result.jobId,
      refreshRunId: result.refreshRunId,
    };
  }

  @Post(':sourceId/retry')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiQuery({
    name: 'brandId',
    required: false,
    type: String,
    description:
      'Selected brand in the authenticated organization; omit for organization scope',
  })
  async retry(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('sourceId') id: string,
    @Query('brandId') brandId?: string,
  ) {
    const result = await this.capture.retry(
      resolveKnowledgeActor(user, brandId),
      id,
    );
    return {
      ...serializeSingle(
        request,
        KnowledgeSourceVersionSerializer,
        result.version,
      ),
      jobId: result.jobId,
    };
  }

  @TenantReadPolicy('selected')
  @Get(':sourceId/versions')
  @ApiKeyReadAccess()
  @ApiQuery({
    name: 'brandId',
    required: false,
    type: String,
    description:
      'Selected brand in the authenticated organization; omit for organization scope',
  })
  async versions(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('sourceId') sourceId: string,
    @Query() query: KnowledgeListDto,
    @Query('brandId') brandId?: string,
  ) {
    return serializeCollection(
      request,
      KnowledgeSourceVersionSerializer,
      await this.records.listVersions(
        resolveKnowledgeActor(user, brandId, resolveTenantReadScope(user)),
        sourceId,
        query.page,
        query.limit,
      ),
    );
  }

  @TenantReadPolicy('selected')
  @Get(':sourceId/versions/:versionId')
  @ApiKeyReadAccess()
  @ApiQuery({
    name: 'brandId',
    required: false,
    type: String,
    description:
      'Selected brand in the authenticated organization; omit for organization scope',
  })
  async receipt(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('sourceId') sourceId: string,
    @Param('versionId') id: string,
    @Query('brandId') brandId?: string,
  ) {
    return serializeSingle(
      request,
      KnowledgeSourceVersionSerializer,
      await this.records.getVersion(
        resolveKnowledgeActor(user, brandId, resolveTenantReadScope(user)),
        sourceId,
        id,
      ),
    );
  }

  @Post(':sourceId/versions/:versionId/processing')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiQuery({
    name: 'brandId',
    required: false,
    type: String,
    description:
      'Selected brand in the authenticated organization; omit for organization scope',
  })
  async processing(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('sourceId') sourceId: string,
    @Param('versionId') id: string,
    @Body() dto: KnowledgeProcessingDto,
    @Query('brandId') brandId?: string,
  ) {
    return serializeSingle(
      request,
      KnowledgeSourceVersionSerializer,
      await this.records.setProcessing(
        resolveKnowledgeActor(user, brandId),
        sourceId,
        id,
        dto.state,
      ),
    );
  }

  @Post(':sourceId/versions/:versionId/eligibility')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiQuery({
    name: 'brandId',
    required: false,
    type: String,
    description:
      'Selected brand in the authenticated organization; omit for organization scope',
  })
  async eligibility(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('sourceId') sourceId: string,
    @Param('versionId') id: string,
    @Body() dto: KnowledgeEligibilityDto,
    @Query('brandId') brandId?: string,
  ) {
    return serializeSingle(
      request,
      KnowledgeSourceVersionSerializer,
      await this.records.setEligibility(
        resolveKnowledgeActor(user, brandId),
        sourceId,
        id,
        dto.state,
      ),
    );
  }

  @Post(':sourceId/versions/:versionId/verify')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiQuery({
    name: 'brandId',
    required: false,
    type: String,
    description:
      'Selected brand in the authenticated organization; omit for organization scope',
  })
  async verify(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('sourceId') sourceId: string,
    @Param('versionId') id: string,
    @Body() dto: KnowledgeVerificationDto,
    @Query('brandId') brandId?: string,
  ) {
    return serializeSingle(
      request,
      KnowledgeSourceVersionSerializer,
      await this.records.verifyVersion(
        resolveKnowledgeActor(user, brandId),
        sourceId,
        id,
        dto.verifiedAt,
        dto.expiresAt,
      ),
    );
  }
}
