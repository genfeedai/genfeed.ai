import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import {
  CreatePlaybookDto,
  UpdatePlaybookDto,
} from '@api/collections/content-intelligence/dto/create-playbook.dto';
import { PlaybookBuilderService } from '@api/collections/content-intelligence/services/playbook-builder.service';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { ErrorResponse } from '@api/helpers/utils/error-response/error-response.util';
import { customLabels } from '@api/helpers/utils/pagination.util';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { isEntityId } from '@api/helpers/validation/entity-id.validator';
import { ApiKeyScope } from '@genfeedai/contracts';
import type {
  JsonApiCollectionResponse,
  JsonApiSingleResponse,
} from '@genfeedai/contracts/interfaces';
import { PatternPlaybookSerializer } from '@genfeedai/serializers';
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
} from '@nestjs/common';
import type { Request } from 'express';

@AutoSwagger()
@Controller('content-intelligence/playbooks')
export class PlaybooksController {
  constructor(
    private readonly playbookBuilderService: PlaybookBuilderService,
    readonly _logger: LoggerService,
  ) {}

  @TenantReadPolicy('selected')
  @Get()
  @ApiKeyReadAccess()
  async findAll(
    @Req() request: Request,
    @CurrentUser() user: User,
  ): Promise<JsonApiCollectionResponse> {
    const readScope = resolveTenantReadScope(user);
    const organizationId = readScope.organizationId;

    const pipeline = {
      include: { sourceCreators: { select: { id: true } } },
      where: {
        isDeleted: false,
        organizationId,
      },
      orderBy: { createdAt: -1 },
    };

    const data = await this.playbookBuilderService.findAll(pipeline, {
      customLabels,
      limit: 100,
      page: 1,
    });

    return serializeCollection(request, PatternPlaybookSerializer, data);
  }

  @TenantReadPolicy('selected')
  @Get(':id')
  @ApiKeyReadAccess()
  async findOne(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
  ): Promise<JsonApiSingleResponse> {
    const readScope = resolveTenantReadScope(user);
    if (!isEntityId(id)) {
      ErrorResponse.notFound('PatternPlaybook', id);
    }

    const data = await this.playbookBuilderService.findOne(
      {
        id: id,
        organizationId: readScope.organizationId,
      },
      ['sourceCreators'],
    );

    if (!data) {
      ErrorResponse.notFound('PatternPlaybook', id);
    }

    return serializeSingle(request, PatternPlaybookSerializer, data);
  }

  @Post()
  @RequiredScopes(ApiKeyScope.ADMIN)
  async create(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() dto: CreatePlaybookDto,
  ): Promise<JsonApiSingleResponse> {
    const organizationId = user.organizationId;
    const userId = user.userId ?? user.id;

    const data = await this.playbookBuilderService.createPlaybook(
      organizationId,
      userId,
      dto,
    );

    return serializeSingle(request, PatternPlaybookSerializer, data);
  }

  @Patch(':id')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async update(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() dto: UpdatePlaybookDto,
  ): Promise<JsonApiSingleResponse> {
    if (!isEntityId(id)) {
      ErrorResponse.notFound('PatternPlaybook', id);
    }

    const existing = await this.playbookBuilderService.findOne(
      {
        id: id,
        organizationId: user.organizationId,
      },
      ['sourceCreators'],
    );

    if (!existing) {
      ErrorResponse.notFound('PatternPlaybook', id);
    }

    const data = await this.playbookBuilderService.updatePlaybook(
      existing,
      dto,
    );

    return serializeSingle(request, PatternPlaybookSerializer, data);
  }

  @Post(':id/build')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async buildInsights(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
  ): Promise<JsonApiSingleResponse> {
    if (!isEntityId(id)) {
      ErrorResponse.notFound('PatternPlaybook', id);
    }

    const existing = await this.playbookBuilderService.findOne(
      {
        id: id,
        organizationId: user.organizationId,
      },
      ['sourceCreators'],
    );

    if (!existing) {
      ErrorResponse.notFound('PatternPlaybook', id);
    }

    const data = await this.playbookBuilderService.buildInsights(
      id,
      user.organizationId,
    );

    return serializeSingle(request, PatternPlaybookSerializer, data);
  }

  @Delete(':id')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async remove(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
  ): Promise<JsonApiSingleResponse> {
    if (!isEntityId(id)) {
      ErrorResponse.notFound('PatternPlaybook', id);
    }

    const existing = await this.playbookBuilderService.findOne(
      {
        id: id,
        organizationId: user.organizationId,
      },
      ['sourceCreators'],
    );

    if (!existing) {
      ErrorResponse.notFound('PatternPlaybook', id);
    }

    const deleted = await this.playbookBuilderService.remove(id);

    return serializeSingle(request, PatternPlaybookSerializer, deleted);
  }
}
