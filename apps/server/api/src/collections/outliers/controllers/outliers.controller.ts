import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import {
  OutlierAccountDto,
  OutlierPaginationDto,
  OutlierQueryDto,
  OutlierRankedQueryDto,
} from '@api/collections/outliers/dto/outlier-query.dto';
import { OutlierConfigurationService } from '@api/collections/outliers/services/outlier-configuration.service';
import { OutliersService } from '@api/collections/outliers/services/outliers.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import type { ITenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.types';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { ApiKeyScope, MemberRole } from '@genfeedai/contracts';
import {
  OutlierBaselineSnapshotSerializer,
  OutlierConfigurationSerializer,
  OutlierPostPerformanceSerializer,
} from '@genfeedai/serializers';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

@ApiTags('Outlier baselines')
@OrganizationModule('analytics')
@Controller('outlier-baselines')
@UseGuards(RolesGuard)
export class OutliersController {
  constructor(
    private readonly service: OutliersService,
    private readonly configuration: OutlierConfigurationService,
  ) {}
  private organization(
    user: AuthenticatedUser,
    readScope?: ITenantReadScope,
  ): string {
    if (!user.organizationId)
      throw new BadRequestException('Organization context is required');
    return readScope ? readScope.organizationId : user.organizationId;
  }
  @TenantReadPolicy('selected')
  @Get('configuration')
  @ApiKeyReadAccess()
  async getConfiguration(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return serializeSingle(
      request,
      OutlierConfigurationSerializer,
      await this.configuration.resolve(
        this.organization(user, resolveTenantReadScope(user)),
      ),
    );
  }
  @Patch('configuration')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  async patchConfiguration(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: unknown, // body-validation-audit: ignore - merged and parsed with a zod schema in OutlierConfigurationService.update
  ) {
    return serializeSingle(
      request,
      OutlierConfigurationSerializer,
      await this.configuration.update(this.organization(user), body),
    );
  }
  @Post('refresh')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  async refresh(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: OutlierAccountDto,
  ) {
    return serializeCollection(request, OutlierBaselineSnapshotSerializer, {
      docs: await this.service.refresh({
        brandId: body.brandId,
        accountType: body.accountType,
        accountId: body.accountId,
        organizationId: this.organization(user),
      }),
    });
  }
  @TenantReadPolicy('selected')
  @Get()
  @ApiKeyReadAccess()
  async list(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Query(new ValidationPipe({ transform: true })) query: OutlierQueryDto,
  ) {
    return serializeCollection(
      request,
      OutlierBaselineSnapshotSerializer,
      await this.service.list(
        {
          organizationId: this.organization(user, resolveTenantReadScope(user)),
          brandId: query.brandId,
          accountType: query.accountType,
          accountId: query.accountId,
        },
        query,
      ),
    );
  }
  @TenantReadPolicy('selected')
  @Get('posts')
  @ApiKeyReadAccess()
  async rankedPosts(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Query(new ValidationPipe({ transform: true }))
    query: OutlierRankedQueryDto,
  ) {
    return serializeCollection(
      request,
      OutlierPostPerformanceSerializer,
      await this.service.listLatestPerformances(
        this.organization(user, resolveTenantReadScope(user)),
        query,
      ),
    );
  }
  @TenantReadPolicy('selected')
  @Get(':id')
  @ApiKeyReadAccess()
  async findOne(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return serializeSingle(
      request,
      OutlierBaselineSnapshotSerializer,
      await this.service.findOne(
        this.organization(user, resolveTenantReadScope(user)),
        id,
      ),
    );
  }
  @TenantReadPolicy('selected')
  @Get(':id/posts')
  @ApiKeyReadAccess()
  async posts(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Query(new ValidationPipe({ transform: true })) query: OutlierPaginationDto,
  ) {
    return serializeCollection(
      request,
      OutlierPostPerformanceSerializer,
      await this.service.posts(
        this.organization(user, resolveTenantReadScope(user)),
        id,
        query.page,
        query.limit,
      ),
    );
  }
}
