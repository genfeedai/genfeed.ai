import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import type { CreateOrganizationDto } from '@api/collections/organizations/dto/create-organization.dto';
import { CreateOrganizationRequestDto } from '@api/collections/organizations/dto/create-organization-request.dto';
import { OrganizationQueryDto } from '@api/collections/organizations/dto/organization-query.dto';
import type { UpdateOrganizationDto } from '@api/collections/organizations/dto/update-organization.dto';
import type { OrganizationDocument } from '@api/collections/organizations/schemas/organization.schema';
import { OrganizationLogoService } from '@api/collections/organizations/services/organization-logo.service';
import { OrganizationsService } from '@api/collections/organizations/services/organizations.service';
import { OrganizationsOperationsService } from '@api/collections/organizations/services/organizations-operations.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { SkipRoles } from '@api/helpers/decorators/roles/roles.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { InheritedRouteAccess } from '@api/helpers/decorators/scopes/inherited-route-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { getIsSuperAdmin } from '@api/helpers/utils/auth/auth.util';
import { customLabels } from '@api/helpers/utils/pagination.util';
import { QueryDefaultsUtil } from '@api/helpers/utils/query-defaults/query-defaults.util';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { handleQuerySort } from '@api/helpers/utils/sort/sort.util';
import { BaseCRUDController } from '@api/shared/controllers/base-crud/base-crud.controller';
import type { AggregatePaginateResult } from '@api/types/aggregate-paginate-result';
import { ApiKeyScope } from '@genfeedai/contracts';
import type {
  JsonApiCollectionResponse,
  JsonApiSingleResponse,
  OrganizationOption,
} from '@genfeedai/contracts/interfaces';
import { OrganizationSerializer } from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

@WithoutBrandLimit('own-account')
@AutoSwagger()
@ApiTags('organizations')
@ApiBearerAuth()
@Controller('organizations')
@UseGuards(RolesGuard)
@InheritedRouteAccess({
  findOne: ApiKeyReadAccess(),
  patch: RequiredScopes(ApiKeyScope.ADMIN),
  remove: RequiredScopes(ApiKeyScope.ADMIN),
})
export class OrganizationsController extends BaseCRUDController<
  OrganizationDocument,
  CreateOrganizationDto,
  UpdateOrganizationDto,
  OrganizationQueryDto
> {
  constructor(
    public readonly loggerService: LoggerService,
    private readonly organizationsService: OrganizationsService,
    private readonly operationsService: OrganizationsOperationsService,
    private readonly organizationLogoService: OrganizationLogoService,
  ) {
    super(
      loggerService,
      organizationsService,
      OrganizationSerializer,
      'Organization',
      ['settings'],
    );
  }

  public override canUserReadEntity(
    user: User,
    entity: OrganizationDocument,
  ): Promise<boolean> {
    return this.operationsService.canUserReadEntity(user, entity);
  }

  @Get('by-slug/:slug')
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async findBySlug(
    @Req() request: Request,
    @Param('slug') slug: string,
    @CurrentUser() user: User,
  ): Promise<unknown> {
    const organization = await this.organizationsService.findBySlug(slug);
    const notFound = (): NotFoundException =>
      new NotFoundException({
        message: `Organization with slug "${slug}" not found`,
      });

    if (!organization) {
      throw notFound();
    }

    const canRead = await this.operationsService.canUserReadEntity(
      user,
      organization,
      getIsSuperAdmin(user, request),
    );
    if (!canRead) {
      throw notFound();
    }

    return serializeSingle(request, OrganizationSerializer, organization);
  }

  findAll(
    request: Request,
    user: User,
    query: OrganizationQueryDto & { readonly mine: true },
  ): Promise<OrganizationOption[]>;
  findAll(
    request: Request,
    user: User,
    query: OrganizationQueryDto,
  ): Promise<JsonApiCollectionResponse>;
  @Get()
  @ApiKeyReadAccess()
  @SkipRoles()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async findAll(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Query() query: OrganizationQueryDto,
  ): Promise<JsonApiCollectionResponse | OrganizationOption[]> {
    const isSuperAdmin = getIsSuperAdmin(user, request);
    if (query.mine || !isSuperAdmin) {
      return this.operationsService.findMine(user);
    }

    const options = {
      customLabels,
      ...QueryDefaultsUtil.getPaginationDefaults(query),
    };
    const isDeleted = QueryDefaultsUtil.getIsDeletedDefault(query.isDeleted);
    const data: AggregatePaginateResult<OrganizationDocument> =
      await this.organizationsService.findAll(
        {
          orderBy: handleQuerySort(query.sort),
          where: { isDeleted },
        },
        options,
      );

    const logoUrls = await this.organizationLogoService.resolveLogoUrls(
      data.docs.map((organization) => organization.id.toString()),
    );
    return serializeCollection(request, OrganizationSerializer, {
      ...data,
      docs: data.docs.map((organization) => ({
        ...organization,
        logoUrl: logoUrls.get(organization.id.toString()) ?? null,
      })),
    });
  }

  @Post()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  override async create(
    @Req() _request: Request,
    @CurrentUser() user: User,
    @Body() createDto: CreateOrganizationRequestDto,
  ): Promise<JsonApiSingleResponse> {
    const result = await this.operationsService.createOrganization(
      {
        description: createDto.description,
        label: createDto.label,
        websiteUrl: createDto.websiteUrl,
      },
      user,
    );

    return result as unknown as JsonApiSingleResponse;
  }
}
