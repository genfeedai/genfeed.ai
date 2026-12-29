import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { CreateElementMoodDto } from '@api/collections/elements/moods/dto/create-mood.dto';
import { UpdateElementMoodDto } from '@api/collections/elements/moods/dto/update-mood.dto';
import type { ElementMoodDocument } from '@api/collections/elements/moods/schemas/mood.schema';
import { ElementsMoodsService } from '@api/collections/elements/moods/services/moods.service';
import { buildElementFindAllQuery } from '@api/collections/elements/shared/build-element-find-all-pipeline.util';
import { ElementsCRUDController } from '@api/collections/elements/shared/elements-crud.controller';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { InheritedRouteAccess } from '@api/helpers/decorators/scopes/inherited-route-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { BaseQueryDto } from '@api/helpers/dto/base-query.dto';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { getIsSuperAdmin } from '@api/helpers/utils/auth/auth.util';
import { CollectionFilterUtil } from '@api/helpers/utils/collection-filter/collection-filter.util';
import { ApiKeyScope, MemberRole } from '@genfeedai/contracts';
import { MoodSerializer } from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Req,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

@WithoutBrandLimit('shared-catalog')
@AutoSwagger()
@Controller('elements/moods')
@ApiTags('moods')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@InheritedRouteAccess({
  findAll: ApiKeyReadAccess(),
})
export class ElementsMoodsController extends ElementsCRUDController<
  ElementMoodDocument,
  CreateElementMoodDto,
  UpdateElementMoodDto,
  BaseQueryDto
> {
  constructor(
    public readonly moodsService: ElementsMoodsService,
    public readonly loggerService: LoggerService,
  ) {
    super(loggerService, moodsService, MoodSerializer, 'ElementMood');
  }

  @Get(':id')
  @ApiKeyReadAccess()
  @ApiOperation({ summary: 'Get a specific mood' })
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  findOne(
    @Req() request: Request,
    @CurrentUser() _user: User,
    @Param('id') id: string,
  ) {
    return super.findOne(request, _user, id);
  }

  @Post()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @SetMetadata('roles', ['superadmin', MemberRole.ADMIN])
  @ApiOperation({ summary: 'Create a new mood' })
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  create(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() createDto: CreateElementMoodDto,
  ) {
    return super.create(request, user, createDto);
  }

  @Patch(':id')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @SetMetadata('roles', ['superadmin', MemberRole.ADMIN])
  @ApiOperation({ summary: 'Update a mood' })
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  update(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() updateDto: UpdateElementMoodDto,
  ) {
    return super.patch(request, user, id, updateDto);
  }

  @Delete(':id')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @SetMetadata('roles', ['superadmin', MemberRole.ADMIN])
  @ApiOperation({ summary: 'Delete a mood' })
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  remove(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
  ) {
    return super.remove(request, user, id);
  }

  public buildFindAllQuery(user: User, query: BaseQueryDto) {
    const adminFilter = CollectionFilterUtil.buildAdminFilter(user, query);

    return buildElementFindAllQuery({
      adminFilter,
      metadata: {
        isSuperAdmin: getIsSuperAdmin(user),
        organizationId: user.organizationId,
      },
      query,
    });
  }
}
