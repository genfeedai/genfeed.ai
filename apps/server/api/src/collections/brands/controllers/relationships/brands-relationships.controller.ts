import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
/**
 * Brands Relationships Controller
 * Brand analytics aggregates (no flat dual yet).
 *
 * Media lists use flat collections:
 * - GET /videos?brand= · /images?brand= · /articles?brand=
 * - GET /credentials?brand= · /links?brand= · /posts?brand=
 * - GET /activities?brand= · /musics?brand=
 */

import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { verifyBrandAccess } from '@api/collections/brands/controllers/brand-access.helpers';
import { BrandReadScopes } from '@api/collections/brands/decorators/brand-read-scopes.decorator';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import {
  AnalyticsQueryDto,
  TimeSeriesQueryDto,
} from '@api/collections/posts/dto/analytics-query.dto';
import { AnalyticsAggregationService } from '@api/collections/posts/services/analytics-aggregation.service';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { ApiKeyScope } from '@genfeedai/contracts';
import type { JsonApiSingleResponse } from '@genfeedai/contracts/interfaces';
import {
  AnalyticSerializer,
  AnalyticsTimeseriesWithPlatformsSerializer,
} from '@genfeedai/serializers';
import { Controller, Get, Param, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';

@AutoSwagger()
@Controller('brands')
@UseGuards(RolesGuard)
@BrandReadScopes(ApiKeyScope.ANALYTICS_READ)
export class BrandsRelationshipsController {
  constructor(
    private readonly analyticsAggregationService: AnalyticsAggregationService,
    private readonly brandsService: BrandsService,
    private readonly credentialsService: CredentialsService,
  ) {}

  @TenantReadPolicy('selected')
  @AssignedBrandsOnly()
  @Get(':brandId/analytics')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async findBrandAnalytics(
    @Req() request: Request,
    @Param('brandId') brandId: string,
    @Query() query: AnalyticsQueryDto,
    @CurrentUser() user: User,
  ): Promise<JsonApiSingleResponse> {
    await verifyBrandAccess(
      this.brandsService,
      brandId,
      user,
      resolveTenantReadScope(user),
    );

    const { organizationId } = resolveTenantReadScope(user);
    const [metrics, totalCredentialsConnected] = await Promise.all([
      this.analyticsAggregationService.getOverviewMetrics(
        organizationId,
        brandId,
        query.startDate,
        query.endDate,
      ),
      this.credentialsService.countConnected(organizationId, brandId),
    ]);

    // Same payload as `GET /organizations/:id/analytics`, narrowed to the
    // brand: the overview KPIs read engagement and active platforms too.
    return serializeSingle(request, AnalyticSerializer, {
      ...metrics,
      totalCredentialsConnected,
    });
  }

  @TenantReadPolicy('selected')
  @AssignedBrandsOnly()
  @Get(':brandId/platforms/:platform/analytics')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async findBrandPlatformAnalytics(
    @Req() request: Request,
    @Param('brandId') brandId: string,
    @Param('platform') platform: string,
    @Query() query: AnalyticsQueryDto,
    @CurrentUser() user: User,
  ): Promise<JsonApiSingleResponse> {
    await verifyBrandAccess(
      this.brandsService,
      brandId,
      user,
      resolveTenantReadScope(user),
    );

    // Get platform-specific analytics for this brand
    const startDate = query.startDate;
    const endDate = query.endDate;
    const data = await this.analyticsAggregationService.getPlatformAnalytics(
      resolveTenantReadScope(user).organizationId,
      platform,
      brandId,
      startDate,
      endDate,
    );

    return serializeSingle(request, AnalyticSerializer, {
      ...data,
      platform,
    });
  }

  @TenantReadPolicy('selected')
  @AssignedBrandsOnly()
  @Get(':brandId/analytics/timeseries')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async findBrandAnalyticsTimeSeries(
    @Req() request: Request,
    @Param('brandId') brandId: string,
    @Query() query: TimeSeriesQueryDto,
    @CurrentUser() user: User,
  ): Promise<unknown> {
    await verifyBrandAccess(
      this.brandsService,
      brandId,
      user,
      resolveTenantReadScope(user),
    );

    const startDate = query.startDate;
    const endDate = query.endDate;
    const groupBy = query.groupBy || 'day';

    const timeSeriesData =
      await this.analyticsAggregationService.getTimeSeriesDataWithPlatforms(
        resolveTenantReadScope(user).organizationId,
        brandId,
        startDate,
        endDate,
        groupBy,
      );

    return serializeSingle(
      request,
      AnalyticsTimeseriesWithPlatformsSerializer,
      timeSeriesData,
    );
  }
}
