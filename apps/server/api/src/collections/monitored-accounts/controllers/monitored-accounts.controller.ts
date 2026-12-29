import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { CreateMonitoredAccountDto } from '@api/collections/monitored-accounts/dto/create-monitored-account.dto';
import { MonitoredAccountsQueryDto } from '@api/collections/monitored-accounts/dto/monitored-accounts-query.dto';
import { UpdateMonitoredAccountDto } from '@api/collections/monitored-accounts/dto/update-monitored-account.dto';
import { ValidateTwitterUsernameDto } from '@api/collections/monitored-accounts/dto/validate-twitter-username.dto';
import type { MonitoredAccountDocument } from '@api/collections/monitored-accounts/schemas/monitored-account.schema';
import { MonitoredAccountsService } from '@api/collections/monitored-accounts/services/monitored-accounts.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { AnyMemberWrite } from '@api/helpers/decorators/roles/roles.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { InheritedRouteAccess } from '@api/helpers/decorators/scopes/inherited-route-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { CollectionFilterUtil } from '@api/helpers/utils/collection-filter/collection-filter.util';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { handleQuerySort } from '@api/helpers/utils/sort/sort.util';
import { TwitterService } from '@api/services/integrations/twitter/services/twitter.service';
import { BaseCRUDController } from '@api/shared/controllers/base-crud/base-crud.controller';
import { ApiKeyScope } from '@genfeedai/contracts';
import { MonitoredAccountSerializer } from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

@ApiTags('Monitored Accounts')
@AutoSwagger()
@Controller('monitored-accounts')
@OrganizationModule('discovery')
@InheritedRouteAccess({
  create: RequiredScopes(ApiKeyScope.ADMIN),
  findAll: ApiKeyReadAccess(),
  patch: RequiredScopes(ApiKeyScope.ADMIN),
  remove: RequiredScopes(ApiKeyScope.ADMIN),
})
export class MonitoredAccountsController extends BaseCRUDController<
  MonitoredAccountDocument,
  CreateMonitoredAccountDto,
  UpdateMonitoredAccountDto,
  MonitoredAccountsQueryDto
> {
  constructor(
    public readonly monitoredAccountsService: MonitoredAccountsService,
    public readonly loggerService: LoggerService,
    private readonly twitterService: TwitterService,
  ) {
    super(
      loggerService,
      monitoredAccountsService,
      MonitoredAccountSerializer,
      'MonitoredAccount',
      ['organization', 'brand', 'user', 'credential', 'botConfig'],
    );
  }

  public buildFindAllQuery(user: User, query: MonitoredAccountsQueryDto) {
    const match: Record<string, unknown> = {
      isDeleted: query.isDeleted ?? false,
    };

    CollectionFilterUtil.applyAuthorizedTenantMatch(match, query, user);

    // Filter by bot config if provided
    if (query.botConfigId) {
      match.botConfigId = query.botConfigId;
    }

    // Filter by active status if provided
    if (query.isActive !== undefined) {
      match.isActive = query.isActive;
    }

    return {
      orderBy: handleQuerySort(query.sort),
      where: match,
    };
  }

  public canUserModifyEntity(user: User, entity: unknown): boolean {
    const entityRecord = entity as {
      organizationId?: string | null;
      brandId?: string | null;
    };

    const entityOrganizationId = entityRecord.organizationId;
    const entityBrandId = entityRecord.brandId;
    if (
      entityOrganizationId &&
      user.organizationId &&
      entityOrganizationId === user.organizationId &&
      (!user.brandId || entityBrandId === user.brandId)
    ) {
      return true;
    }

    return Boolean(user?.isSuperAdmin);
  }

  @TenantReadPolicy('selected')
  @Get(':id')
  @ApiKeyReadAccess()
  async findOne(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
  ) {
    const readScope = resolveTenantReadScope(user);
    const data = await this.monitoredAccountsService.findOne({
      ...(readScope.brandId ? { brandId: readScope.brandId } : {}),
      id: id,
      organizationId: readScope.organizationId,
    });

    return serializeSingle(request, MonitoredAccountSerializer, data);
  }

  /**
   * Validate a Twitter username and fetch user details
   */
  @AnyMemberWrite()
  @Post('validate')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Validate Twitter username and fetch details' })
  @ApiResponse({
    description: 'Returns Twitter user details if valid',
    status: 200,
  })
  async validateTwitterUsername(
    @Body() body: ValidateTwitterUsernameDto,
  ): Promise<{
    valid: boolean;
    id?: string;
    username?: string;
    displayName?: string;
    avatarUrl?: string;
    followersCount?: number;
    bio?: string;
    error?: string;
  }> {
    try {
      const user = await this.twitterService.getUserByUsername(body.username);

      if (!user) {
        return { error: 'Account not found', valid: false };
      }

      return {
        avatarUrl: user.profileImageUrl,
        bio: user.description,
        displayName: user.name,
        followersCount: user.followersCount,
        id: user.id,
        username: user.username,
        valid: true,
      };
    } catch (error: unknown) {
      this.loggerService.error('Failed to validate Twitter username', {
        error: (error as Error)?.message,
        username: body.username,
      });

      return {
        error: 'Failed to validate username',
        valid: false,
      };
    }
  }
}
