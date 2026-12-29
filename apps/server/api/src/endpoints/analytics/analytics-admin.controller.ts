import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { RedisCacheInterceptor } from '@api/cache/redis/redis-cache.interceptor';
import { AnalyticsAdminSummaryService } from '@api/endpoints/analytics/analytics-admin-summary.service';
import {
  buildAnalyticsCacheKey,
  resolveAnalyticsTenantScope,
  runInAnalyticsTenantScope,
} from '@api/endpoints/analytics/analytics-tenant-scope';
import {
  AdminBrandsQueryDto,
  AdminOrgsQueryDto,
  LeaderboardQueryDto,
} from '@api/endpoints/analytics/dto/leaderboard-query.dto';
import { EntityLeaderboardService } from '@api/endpoints/analytics/entity-leaderboard.service';
import { Cache } from '@api/helpers/decorators/cache/cache.decorator';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { BaseQueryDto } from '@api/helpers/dto/base-query.dto';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { ApiKeyScope } from '@genfeedai/contracts';
import {
  AnalyticSerializer,
  AnalyticsBrandLeaderboardSerializer,
  AnalyticsBrandStatsSerializer,
  AnalyticsOrgLeaderboardSerializer,
  AnalyticsOrgStatsSerializer,
} from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import {
  Controller,
  Get,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import type { Request as ExpressRequest } from 'express';

@AutoSwagger()
@Controller('analytics')
@UseGuards(RolesGuard)
@UseInterceptors(RedisCacheInterceptor)
export class AnalyticsAdminController {
  private readonly constructorName = 'AnalyticsController';

  constructor(
    private readonly loggerService: LoggerService,
    private readonly summaryService: AnalyticsAdminSummaryService,
    private readonly entityLeaderboardService: EntityLeaderboardService,
  ) {}

  @Get()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RolesDecorator('superadmin')
  @Cache({
    keyGenerator: (req) => buildAnalyticsCacheKey('super-admin', req),
    tags: ['analytics', 'super-admin'],
    ttl: 300,
  })
  @ApiOperation({
    operationId: 'AnalyticsController.findAll',
    summary: 'findAll',
  })
  async findAll(
    @Req() req: ExpressRequest,
    @Query() query: BaseQueryDto,
  ): Promise<unknown> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(url, { query });

    // Superadmin-only (RolesDecorator): platform-wide totals across every org.
    const data = await runInAnalyticsTenantScope(undefined, async () =>
      this.summaryService.getSummary(query),
    );
    return serializeSingle(req, AnalyticSerializer, data);
  }

  @Get('organizations/leaderboard')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RolesDecorator('superadmin')
  @Cache({
    keyGenerator: (req) =>
      buildAnalyticsCacheKey('leaderboard', req, [
        req.query?.startDate || 'default',
        req.query?.endDate || 'default',
        req.query?.sort || 'engagement',
        req.query?.limit || '10',
      ]),
    tags: ['analytics', 'super-admin', 'leaderboard'],
    ttl: 300,
  })
  @ApiOperation({
    operationId: 'AnalyticsController.getOrganizationsLeaderboard',
    summary: 'getOrganizationsLeaderboard',
  })
  async getOrganizationsLeaderboard(
    @Req() req: ExpressRequest,
    @Query() query: LeaderboardQueryDto,
  ): Promise<unknown> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(url, { query });

    // Superadmin-only (RolesDecorator): every organization by design.
    const data = await runInAnalyticsTenantScope(undefined, async () =>
      this.entityLeaderboardService.getOrganizationsLeaderboard(
        query.startDate,
        query.endDate,
        query.sort,
        query.limit,
      ),
    );
    return serializeSingle(req, AnalyticsOrgLeaderboardSerializer, data);
  }

  @Get('organizations')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RolesDecorator('superadmin')
  @Cache({
    keyGenerator: (req) =>
      buildAnalyticsCacheKey('orgs', req, [
        req.query?.startDate || 'default',
        req.query?.endDate || 'default',
        req.query?.page || '1',
        req.query?.limit || '20',
        req.query?.sort || 'engagement',
        ...(req.query?.search ? [req.query.search] : []),
        req.query?.organizationId || 'all',
        req.query?.type || 'any',
        req.query?.order || 'desc',
        req.query?.emailClass || 'any',
        req.query?.usage || 'any',
        req.query?.status || 'any',
        req.query?.source || 'any',
      ]),
    tags: ['analytics', 'super-admin', 'organizations'],
    ttl: 300,
  })
  @ApiOperation({
    operationId: 'AnalyticsController.getOrganizationsWithStats',
    summary: 'getOrganizationsWithStats',
  })
  async getOrganizationsWithStats(
    @Req() req: ExpressRequest,
    @Query() query: AdminOrgsQueryDto,
  ): Promise<unknown> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(url, { query });

    // Superadmin-only (RolesDecorator): every organization by design.
    const data = await runInAnalyticsTenantScope(undefined, async () =>
      this.entityLeaderboardService.getOrganizationsWithStats(
        query.startDate,
        query.endDate,
        query.page,
        query.limit,
        query.sort,
        query.search,
        query.organizationId,
        query.type,
        query.order,
        {
          emailClass: query.emailClass,
          source: query.source,
          status: query.status,
          usage: query.usage,
        },
      ),
    );
    return serializeSingle(req, AnalyticsOrgStatsSerializer, data);
  }

  @Get('brands/leaderboard')
  @ApiKeyReadAccess()
  @Cache({
    keyGenerator: (req) =>
      buildAnalyticsCacheKey('brands-leaderboard', req, [
        req.query?.startDate || 'default',
        req.query?.endDate || 'default',
        req.query?.sort || 'engagement',
        req.query?.limit || '10',
      ]),
    tags: ['analytics', 'brands-leaderboard'],
    ttl: 300,
  })
  @ApiOperation({
    operationId: 'AnalyticsController.getBrandsLeaderboard',
    summary: 'getBrandsLeaderboard',
  })
  async getBrandsLeaderboard(
    @CurrentUser() user: User,
    @Req() req: ExpressRequest,
    @Query() query: LeaderboardQueryDto,
  ): Promise<unknown> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    const organizationId = this.getScopedOrganizationId(user, req);
    this.loggerService.log(url, { query });

    const data = await runInAnalyticsTenantScope(organizationId, async () =>
      this.entityLeaderboardService.getBrandsLeaderboard(
        query.startDate,
        query.endDate,
        query.sort,
        query.limit,
        organizationId,
      ),
    );
    return serializeSingle(req, AnalyticsBrandLeaderboardSerializer, data);
  }

  @Get('brands')
  @ApiKeyReadAccess()
  @Cache({
    keyGenerator: (req) =>
      buildAnalyticsCacheKey('brands', req, [
        req.query?.startDate || 'default',
        req.query?.endDate || 'default',
        req.query?.page || '1',
        req.query?.limit || '20',
        req.query?.sort || 'engagement',
        req.query?.brandId || 'all',
        ...(req.query?.search ? [req.query.search] : []),
      ]),
    tags: ['analytics', 'brands'],
    ttl: 300,
  })
  @ApiOperation({
    operationId: 'AnalyticsController.getBrandsWithStats',
    summary: 'getBrandsWithStats',
  })
  async getBrandsWithStats(
    @CurrentUser() user: User,
    @Req() req: ExpressRequest,
    @Query() query: AdminBrandsQueryDto,
  ): Promise<unknown> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    const organizationId = this.getScopedOrganizationId(user, req);
    this.loggerService.log(url, { query });

    const data = await runInAnalyticsTenantScope(organizationId, async () =>
      this.entityLeaderboardService.getBrandsWithStats(
        query.startDate,
        query.endDate,
        query.page,
        query.limit,
        query.sort,
        organizationId,
        query.search,
        query.brandId,
      ),
    );
    return serializeSingle(req, AnalyticsBrandStatsSerializer, data);
  }

  private getScopedOrganizationId(
    user: User,
    request?: ExpressRequest,
  ): string | undefined {
    return resolveAnalyticsTenantScope(user, request).organizationId;
  }
}
