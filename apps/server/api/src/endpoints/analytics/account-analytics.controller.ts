import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { RedisCacheInterceptor } from '@api/cache/redis/redis-cache.interceptor';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { AccountAnalyticsService } from '@api/endpoints/analytics/account-analytics.service';
import {
  buildOwnedAnalyticsCacheKey,
  resolveOwnedAnalyticsTenantScope,
} from '@api/endpoints/analytics/analytics-tenant-scope';
import {
  AccountAnalyticsQueryDto,
  AccountAnalyticsTopQueryDto,
  FleetEvaluationPolicyDto,
} from '@api/endpoints/analytics/dto/account-analytics-query.dto';
import { XGrowthReportQueryDto } from '@api/endpoints/analytics/dto/x-growth-report-query.dto';
import { XGrowthReportService } from '@api/endpoints/analytics/x-growth-report/x-growth-report.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { Cache } from '@api/helpers/decorators/cache/cache.decorator';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { CacheTagsService } from '@api/services/cache/cache-tags.service';
import { ApiKeyScope, MemberRole } from '@genfeedai/contracts';
import {
  AccountAnalyticsDetailSerializer,
  AccountAnalyticsListSerializer,
  AccountAnalyticsTopSerializer,
  FleetEvaluationPolicySerializer,
  XGrowthReportSerializer,
} from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Query,
  Req,
  SetMetadata,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { Request as ExpressRequest } from 'express';

@AutoSwagger()
@OrganizationModule('analytics')
@Controller('analytics')
@UseGuards(RolesGuard)
@UseInterceptors(RedisCacheInterceptor)
export class AccountAnalyticsController {
  constructor(
    private readonly accountAnalyticsService: AccountAnalyticsService,
    private readonly loggerService: LoggerService,
    private readonly cacheTagsService: CacheTagsService,
    private readonly xGrowthReportService: XGrowthReportService,
  ) {}

  /**
   * Every route here returns provider account identity (handles, avatars,
   * external ids) or per-post rows, so all of them are owned-organization only,
   * superadmins included. See `resolveOwnedAnalyticsTenantScope`.
   */
  private organizationId(user: User, request: ExpressRequest): string {
    return resolveOwnedAnalyticsTenantScope(user, request);
  }

  @Get('accounts')
  @ApiKeyReadAccess()
  @Cache({
    keyGenerator: (req) =>
      buildOwnedAnalyticsCacheKey('accounts', req, [
        req.query?.startDate,
        req.query?.endDate,
        req.query?.brandId,
        req.query?.platform,
        req.query?.metric,
        req.query?.status,
        req.query?.search,
        req.query?.page,
        req.query?.limit,
        req.query?.direction,
      ]),
    tags: ['analytics', 'accounts'],
    ttl: 300,
  })
  async listAccounts(
    @CurrentUser() user: User,
    @Req() req: ExpressRequest,
    @Query() query: AccountAnalyticsQueryDto,
  ): Promise<unknown> {
    this.loggerService.log(
      `AccountAnalyticsController ${CallerUtil.getCallerName()}`,
    );
    const organizationId = this.organizationId(user, req);
    await this.accountAnalyticsService.assertBrandInScope(
      query.brandId,
      organizationId,
    );
    const data = await this.accountAnalyticsService.listAccounts(
      organizationId,
      query,
    );
    return serializeSingle(req, AccountAnalyticsListSerializer, data);
  }

  @Get('accounts/top')
  @ApiKeyReadAccess()
  @Cache({
    keyGenerator: (req) =>
      buildOwnedAnalyticsCacheKey('accounts-top', req, [
        req.query?.startDate,
        req.query?.endDate,
        req.query?.brandId,
        req.query?.platform,
        req.query?.metric,
        req.query?.limit,
      ]),
    tags: ['analytics', 'accounts'],
    ttl: 300,
  })
  async topAccounts(
    @CurrentUser() user: User,
    @Req() req: ExpressRequest,
    @Query() query: AccountAnalyticsTopQueryDto,
  ): Promise<unknown> {
    const organizationId = this.organizationId(user, req);
    await this.accountAnalyticsService.assertBrandInScope(
      query.brandId,
      organizationId,
    );
    const data = await this.accountAnalyticsService.topAccounts(
      organizationId,
      query,
    );
    return serializeSingle(req, AccountAnalyticsTopSerializer, {
      accounts: data,
    });
  }

  /**
   * What one connected X account published in the period, how each publication
   * performed and how its followers moved. Read from stored data only, so it is
   * not cached: a result is bound to the account, brand and period it names.
   */
  @Get('accounts/:credentialId/x-growth-report')
  @ApiKeyReadAccess()
  @SetMetadata('roles', [
    'superadmin',
    MemberRole.OWNER,
    MemberRole.ADMIN,
    MemberRole.CREATOR,
    MemberRole.ANALYTICS,
  ])
  async getXGrowthReport(
    @CurrentUser() user: User,
    @Req() req: ExpressRequest,
    @Param('credentialId') credentialId: string,
    @Query() query: XGrowthReportQueryDto,
  ): Promise<unknown> {
    const organizationId = this.organizationId(user, req);
    const data = await this.xGrowthReportService.build(
      { brandId: query.brandId, organizationId, userId: user.userId },
      {
        credentialId,
        period: {
          from: `${query.startDate.slice(0, 10)}T00:00:00.000Z`,
          to: `${query.endDate.slice(0, 10)}T23:59:59.999Z`,
        },
      },
    );
    return serializeSingle(req, XGrowthReportSerializer, data);
  }

  @Get('accounts/:credentialId')
  @ApiKeyReadAccess()
  @Cache({
    keyGenerator: (req) =>
      buildOwnedAnalyticsCacheKey('account-detail', req, [
        req.params?.credentialId,
        req.query?.startDate,
        req.query?.endDate,
        req.query?.brandId,
      ]),
    tags: ['analytics', 'accounts'],
    ttl: 300,
  })
  async getAccount(
    @CurrentUser() user: User,
    @Req() req: ExpressRequest,
    @Param('credentialId') credentialId: string,
    @Query() query: AccountAnalyticsQueryDto,
  ): Promise<unknown> {
    const organizationId = this.organizationId(user, req);
    await this.accountAnalyticsService.assertBrandInScope(
      query.brandId,
      organizationId,
    );
    const data = await this.accountAnalyticsService.getAccount(
      organizationId,
      credentialId,
      query,
    );
    if (!data) {
      throw new NotFoundException('Account analytics', credentialId);
    }
    return serializeSingle(req, AccountAnalyticsDetailSerializer, data);
  }

  @Get('fleet-evaluation-policy')
  @ApiKeyReadAccess()
  async getPolicy(
    @CurrentUser() user: User,
    @Req() req: ExpressRequest,
    @Query('brandId') brandId?: string,
  ): Promise<unknown> {
    const organizationId = this.organizationId(user, req);
    await this.accountAnalyticsService.assertBrandInScope(
      brandId,
      organizationId,
    );
    const data = await this.accountAnalyticsService.getPolicy(
      organizationId,
      brandId,
    );
    return serializeSingle(req, FleetEvaluationPolicySerializer, data ?? {});
  }

  @Patch('fleet-evaluation-policy')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  async savePolicy(
    @CurrentUser() user: User,
    @Req() req: ExpressRequest,
    @Body() body: FleetEvaluationPolicyDto,
  ): Promise<unknown> {
    const organizationId = this.organizationId(user, req);
    await this.accountAnalyticsService.assertBrandInScope(
      body.brandId,
      organizationId,
    );
    const data = await this.accountAnalyticsService.savePolicy(
      organizationId,
      {
        healthyMin: body.healthyMin,
        isEnabled: body.isEnabled,
        metric: body.metric,
        minPublishedPosts: body.minPublishedPosts,
        version: 1,
        watchMin: body.watchMin,
        windowWeeks: body.windowWeeks,
      },
      body.brandId,
    );
    await this.cacheTagsService.invalidateByTags(['accounts']);
    return serializeSingle(req, FleetEvaluationPolicySerializer, data);
  }
}
