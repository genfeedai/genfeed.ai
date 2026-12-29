import { assertPlatformAvailable } from '@api/action-origin/youtube-app-only.policy';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { CreateContentPerformanceDto } from '@api/collections/content-performance/dto/create-content-performance.dto';
import { ImportCsvDto } from '@api/collections/content-performance/dto/import-csv.dto';
import { ImportManualDto } from '@api/collections/content-performance/dto/import-manual.dto';
import { ManualInputDto } from '@api/collections/content-performance/dto/manual-input.dto';
import { QueryContentPerformanceDto } from '@api/collections/content-performance/dto/query-content-performance.dto';
import { AttributionService } from '@api/collections/content-performance/services/attribution.service';
import { ContentPerformanceService } from '@api/collections/content-performance/services/content-performance.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import {
  returnNotFound,
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { ApiKeyScope } from '@genfeedai/contracts';
import { ContentPerformanceSerializer } from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';

@AutoSwagger()
@OrganizationModule('analytics')
@Controller('content-performance')
@UseGuards(RolesGuard)
export class ContentPerformanceController {
  private readonly constructorName = this.constructor.name;

  constructor(
    private readonly contentPerformanceService: ContentPerformanceService,
    private readonly attributionService: AttributionService,
    readonly _loggerService: LoggerService,
  ) {}

  /**
   * Create a content performance record
   * POST /content-performance
   */
  @Post()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async create(
    @Req() req: Request,
    @Body() dto: CreateContentPerformanceDto,
    @CurrentUser() user: User,
  ) {
    const data = await this.contentPerformanceService.createPerformance(
      dto,
      user.organizationId,
      user.userId ?? user.id,
    );

    return serializeSingle(req, ContentPerformanceSerializer, data);
  }

  /**
   * Query content performance with filters
   * GET /content-performance
   */
  @TenantReadPolicy('selected')
  @Get()
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async query(
    @Req() req: Request,
    @Query() filters: QueryContentPerformanceDto,
    @CurrentUser() user: User,
  ) {
    const readScope = resolveTenantReadScope(user);
    const docs = await this.contentPerformanceService.queryPerformance(
      filters,
      readScope.organizationId,
    );

    return serializeCollection(req, ContentPerformanceSerializer, { docs });
  }

  /**
   * Import CSV-style bulk metrics (structured JSON array)
   * POST /content-performance/import/csv
   */
  @Post('import/csv')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async importCsv(@Body() dto: ImportCsvDto, @CurrentUser() user: User) {
    return this.contentPerformanceService.importCsv(
      dto,
      user.organizationId,
      user.userId ?? user.id,
    );
  }

  /**
   * Import a single manual metric entry (for screenshot-based input)
   * POST /content-performance/import/manual
   */
  @Post('import/manual')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async importManual(
    @Req() req: Request,
    @Body() dto: ImportManualDto,
    @CurrentUser() user: User,
  ) {
    const data = await this.contentPerformanceService.importManual(
      dto,
      user.organizationId,
      user.userId ?? user.id,
    );

    return serializeSingle(req, ContentPerformanceSerializer, data);
  }

  /**
   * Bulk import manual metrics (CSV/screenshot)
   * POST /content-performance/manual-import
   */
  @Post('manual-import')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async manualImport(
    @Req() req: Request,
    @Body() dto: ManualInputDto,
    @CurrentUser() user: User,
  ) {
    const docs = await this.contentPerformanceService.bulkManualImport(
      dto,
      user.organizationId,
      user.userId ?? user.id,
    );

    return serializeCollection(req, ContentPerformanceSerializer, { docs });
  }

  /**
   * Rank generation strategies by performance
   * GET /content-performance/attribution/ranking
   * NOTE: Must be defined BEFORE :generationId to avoid param capture
   */
  @TenantReadPolicy('selected')
  @Get('attribution/ranking')
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async getStrategyRanking(
    @Query('brand') brandId: string,
    @Query('limit') limit: string,
    @CurrentUser() user: User,
  ) {
    const readScope = resolveTenantReadScope(user);
    return this.attributionService.rankGenerationStrategies(
      readScope.organizationId,
      brandId,
      limit ? parseInt(limit, 10) || 20 : 20,
    );
  }

  /**
   * Get attribution data for a generationId
   * GET /content-performance/attribution/:generationId
   */
  @TenantReadPolicy('selected')
  @Get('attribution/:generationId')
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async getAttribution(
    @Param('generationId') generationId: string,
    @CurrentUser() user: User,
  ) {
    const readScope = resolveTenantReadScope(user);
    const result = await this.attributionService.getAttributionByGenerationId(
      readScope.organizationId,
      generationId,
    );

    if (!result) {
      return returnNotFound(this.constructorName, generationId);
    }

    return result;
  }

  /**
   * Get aggregated metrics for a generationId
   * GET /content-performance/aggregate/:generationId
   */
  @TenantReadPolicy('selected')
  @Get('aggregate/:generationId')
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async getAggregated(
    @Param('generationId') generationId: string,
    @CurrentUser() user: User,
  ) {
    const readScope = resolveTenantReadScope(user);
    return this.contentPerformanceService.aggregateByGenerationId(
      readScope.organizationId,
      generationId,
    );
  }

  /**
   * Get a single performance record
   * GET /content-performance/:id
   */
  @TenantReadPolicy('selected')
  @Get(':id')
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async findOne(
    @Req() req: Request,
    @Param('id') id: string,
    @CurrentUser() user: User,
  ) {
    const readScope = resolveTenantReadScope(user);
    const record = await this.contentPerformanceService.findOne({
      id: id,
      organizationId: readScope.organizationId,
    });

    if (!record) {
      return returnNotFound(this.constructorName, id);
    }

    assertPlatformAvailable(record.platform);
    return serializeSingle(req, ContentPerformanceSerializer, record);
  }

  /**
   * Soft delete a performance record
   * DELETE /content-performance/:id
   */
  @Delete(':id')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async delete(@Param('id') id: string, @CurrentUser() user: User) {
    const record = await this.contentPerformanceService.findOneSelect(
      { id: id, organizationId: user.organizationId },
      { id: true, platform: true },
    );

    if (!record) {
      return returnNotFound(this.constructorName, id);
    }

    assertPlatformAvailable(record.platform);
    await this.contentPerformanceService.patch(id, { isDeleted: true });

    return { success: true };
  }
}
