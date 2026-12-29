import { SuperAdminGuard } from '@api/common/guards/super-admin.guard';
import type { RequestWithContext } from '@api/common/middleware/request-context.middleware';
import { EconomicsQueryDto } from '@api/endpoints/admin/economics/dto/economics-query.dto';
import { EconomicsService } from '@api/endpoints/admin/economics/economics.service';
import { ProviderBalancesService } from '@api/endpoints/admin/economics/provider-balances.service';
import { IpWhitelistGuard } from '@api/endpoints/admin/guards/ip-whitelist.guard';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { ApiKeyScope } from '@genfeedai/contracts';
import {
  EconomicsCostReportSerializer,
  EconomicsCoverageReportSerializer,
  EconomicsOverviewReportSerializer,
  EconomicsRevenueReportSerializer,
  ProviderBalanceReportSerializer,
} from '@genfeedai/serializers';
import {
  Controller,
  ForbiddenException,
  Get,
  Header,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

@ApiTags('Admin / Economics')
@Controller('admin/economics')
@UseGuards(IpWhitelistGuard, SuperAdminGuard)
export class EconomicsController {
  constructor(
    private readonly economicsService: EconomicsService,
    private readonly balances: ProviderBalancesService,
  ) {}

  @Get('overview')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 30, scope: 'user', windowMs: 60_000 })
  @ApiOperation({
    summary:
      'Revenue, provider cost, credits and both margins, with a daily series and the previous period',
  })
  async getOverview(
    @Req() request: Request,
    @Query() query: EconomicsQueryDto,
  ) {
    const report = await this.economicsService.getOverview(query);
    return serializeSingle(request, EconomicsOverviewReportSerializer, report);
  }

  @Get('revenue')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 30, scope: 'user', windowMs: 60_000 })
  @ApiOperation({
    summary:
      'Stripe revenue by day and source, top organizations and the latest payments',
  })
  async getRevenue(@Req() request: Request, @Query() query: EconomicsQueryDto) {
    const report = await this.economicsService.getRevenue(query);
    return serializeSingle(request, EconomicsRevenueReportSerializer, report);
  }

  @Get('costs')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 30, scope: 'user', windowMs: 60_000 })
  @ApiOperation({
    summary: 'LLM and generation provider cost by day, model and category',
  })
  async getCosts(@Req() request: Request, @Query() query: EconomicsQueryDto) {
    const report = await this.economicsService.getCosts(query);
    return serializeSingle(request, EconomicsCostReportSerializer, report);
  }

  @Get('provider-balances')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @Header('Cache-Control', 'private, no-store')
  @RateLimit({ limit: 10, scope: 'user', windowMs: 60_000 })
  @ApiOperation({
    summary: 'Current platform provider balances and recent credit activity',
  })
  async getProviderBalances(
    @Req() request: RequestWithContext,
    @Query('refresh') refresh?: string,
  ) {
    if (request.user?.isApiKey)
      throw new ForbiddenException('Super admin session required');
    const report = await this.balances.getBalances(refresh === 'true');
    return serializeSingle(request, ProviderBalanceReportSerializer, {
      id: 'platform',
      ...report,
    });
  }

  @Get('coverage')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 30, scope: 'user', windowMs: 60_000 })
  @ApiOperation({
    summary:
      'Ledger freshness and credits spent per operation next to the provider cost recorded for it',
  })
  async getCoverage(
    @Req() request: Request,
    @Query() query: EconomicsQueryDto,
  ) {
    const report = await this.economicsService.getCoverage(query);
    return serializeSingle(request, EconomicsCoverageReportSerializer, report);
  }
}
