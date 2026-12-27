import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { UpsertDashboardLayoutDto } from '@api/collections/dashboard-layouts/dto/upsert-dashboard-layout.dto';
import { DashboardLayoutsService } from '@api/collections/dashboard-layouts/services/dashboard-layouts.service';
import { AnyMemberWrite } from '@api/helpers/decorators/roles/roles.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import {
  returnNotFound,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { ApiKeyScope } from '@genfeedai/contracts';
import type { JsonApiSingleResponse } from '@genfeedai/contracts/interfaces';
import { DashboardLayoutSerializer } from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { ApiQuery } from '@nestjs/swagger';
import type { Request } from 'express';

const DEFAULT_PAGE_KEY = 'workspace-overview';

@AnyMemberWrite()
@AutoSwagger()
@AssignedBrandsOnly('content')
@Controller('dashboard-layouts')
export class DashboardLayoutsController {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    readonly logger: LoggerService,
    readonly service: DashboardLayoutsService,
  ) {}

  @TenantReadPolicy('selected')
  @Get()
  // Without the Nest Swagger CLI plugin, @nestjs/swagger can't see that
  // `pageKey` is a TS-optional (`?`) handler param, so it defaults the
  // generated spec to `required: true` — wrong, since findForPage falls back
  // to DEFAULT_PAGE_KEY when it's omitted. Declare it explicitly.
  @ApiQuery({
    description:
      'Page key identifying which dashboard page to load. Defaults to `workspace-overview` when omitted.',
    name: 'pageKey',
    required: false,
  })
  async findForPage(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Query('brand') brandId: string,
    @Query('pageKey') pageKey?: string,
  ): Promise<JsonApiSingleResponse> {
    const readScope = resolveTenantReadScope(user);
    if (!brandId?.trim()) {
      throw new BadRequestException({
        message: 'Query param `brand` is required',
      });
    }

    const organizationId = readScope.organizationId;

    const data = await this.service.findForPage(
      brandId,
      organizationId,
      pageKey ?? DEFAULT_PAGE_KEY,
    );

    // A brand without a saved layout is the normal first-load state. Return an
    // empty JSON:API document so the client can render the built-in default
    // without producing a failed network request in the browser.
    return data
      ? serializeSingle(request, DashboardLayoutSerializer, data)
      : { data: null };
  }

  @Put()
  @RequiredScopes(ApiKeyScope.ADMIN)
  async upsert(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() dto: UpsertDashboardLayoutDto,
  ): Promise<JsonApiSingleResponse> {
    const organizationId = user.organizationId;

    const data = await this.service.upsertForPage(organizationId, dto);
    return serializeSingle(request, DashboardLayoutSerializer, data);
  }

  @Delete(':id')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async remove(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
  ): Promise<JsonApiSingleResponse> {
    const organizationId = user.organizationId;

    const data = await this.service.removeScoped(id, organizationId);
    return data
      ? serializeSingle(request, DashboardLayoutSerializer, data)
      : returnNotFound(this.constructorName, id);
  }
}
