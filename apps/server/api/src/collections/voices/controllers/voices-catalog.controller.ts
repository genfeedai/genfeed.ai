import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { ImportVoicesDto } from '@api/collections/voices/dto/import-voices.dto';
import { UpdateVoiceCatalogDto } from '@api/collections/voices/dto/update-voice-catalog.dto';
import { VoiceCatalogQueryDto } from '@api/collections/voices/dto/voice-catalog-query.dto';
import { ExternalVoiceCatalogService } from '@api/collections/voices/services/external-voice-catalog.service';
import { buildVoiceCatalogOrderBy } from '@api/collections/voices/utils/voice-catalog-order.util';
import {
  parseVoiceCatalogProvider,
  parseVoiceCatalogProviders,
  toVoiceCatalogWireFormat,
} from '@api/collections/voices/utils/voice-provider.util';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { getIsSuperAdmin } from '@api/helpers/utils/auth/auth.util';
import {
  returnNotFound,
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { isEntityId } from '@api/helpers/validation/entity-id.validator';
import { ApiKeyScope } from '@genfeedai/contracts';
import type {
  JsonApiCollectionResponse,
  JsonApiSingleResponse,
} from '@genfeedai/contracts/interfaces';
import { VoiceCatalogEntrySerializer } from '@genfeedai/serializers';
import {
  Body,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import type { Request } from 'express';

@AutoSwagger()
@AssignedBrandsOnly('content')
@Controller('voices')
export class VoicesCatalogController {
  private readonly resourceName = 'VoicesController';

  constructor(
    private readonly externalVoiceCatalogService: ExternalVoiceCatalogService,
  ) {}

  @Get('catalog')
  @ApiOperation({
    operationId: 'VoicesController.findCatalog',
    summary: 'findCatalog',
  })
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async findCatalog(
    @Req() request: Request,
    @Query() query: VoiceCatalogQueryDto = new VoiceCatalogQueryDto(),
  ): Promise<JsonApiCollectionResponse> {
    try {
      const page = query.page;
      const limit = query.limit;
      const { docs: voices, totalDocs } =
        await this.externalVoiceCatalogService.findRange({
          includeInactive: true,
          orderBy: buildVoiceCatalogOrderBy(query.sort),
          provider: parseVoiceCatalogProvider(query.provider),
          search: query.search,
          skip: (page - 1) * limit,
          take: limit,
        });
      const docs = voices.map(toVoiceCatalogWireFormat);
      const totalPages = Math.max(1, Math.ceil(totalDocs / limit));

      return serializeCollection(request, VoiceCatalogEntrySerializer, {
        docs,
        hasNextPage: page < totalPages,
        hasPrevPage: page > 1,
        limit,
        nextPage: page < totalPages ? page + 1 : null,
        page,
        pagingCounter: docs.length === 0 ? 0 : (page - 1) * limit + 1,
        prevPage: page > 1 ? page - 1 : null,
        totalDocs,
        totalPages,
      });
    } catch (_error: unknown) {
      throw new HttpException(
        'Failed to find catalog voices',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Patch('catalog/:id')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiOperation({
    operationId: 'VoicesController.patchCatalogVoice',
    summary: 'patchCatalogVoice',
  })
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async patchCatalogVoice(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() dto: UpdateVoiceCatalogDto,
  ): Promise<JsonApiSingleResponse> {
    this.assertSuperAdmin(user, request);
    this.validatePatch(id, dto);

    const existing = await this.externalVoiceCatalogService.findOne(id);
    if (!existing) {
      returnNotFound(this.resourceName, id);
    }

    const updated = await this.externalVoiceCatalogService.patch(id, {
      isActive: dto.isActive,
      isDefaultSelectable: dto.isDefaultSelectable,
      isFeatured: dto.isFeatured,
    });
    return serializeSingle(
      request,
      VoiceCatalogEntrySerializer,
      toVoiceCatalogWireFormat(updated),
    );
  }

  @Post('import')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiOperation({
    operationId: 'VoicesController.importCatalogVoices',
    summary: 'importCatalogVoices',
  })
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async importCatalogVoices(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() dto: ImportVoicesDto,
  ): Promise<{ data: { created: number; updated: number; total: number } }> {
    this.assertSuperAdmin(user, request);
    const result = await this.externalVoiceCatalogService.syncFromProviders(
      parseVoiceCatalogProviders(dto.providers),
    );
    return { data: result };
  }

  private assertSuperAdmin(user: User, request: Request): void {
    if (!getIsSuperAdmin(user, request)) {
      throw new HttpException('Forbidden', HttpStatus.FORBIDDEN);
    }
  }

  private validatePatch(id: string, dto: UpdateVoiceCatalogDto): void {
    if (!isEntityId(id)) {
      throw new HttpException(
        { detail: 'Invalid catalog voice ID', title: 'Validation failed' },
        HttpStatus.BAD_REQUEST,
      );
    }

    if (
      dto.isActive === undefined &&
      dto.isDefaultSelectable === undefined &&
      dto.isFeatured === undefined
    ) {
      throw new HttpException(
        {
          detail: 'At least one catalog voice field must be provided',
          title: 'Validation failed',
        },
        HttpStatus.BAD_REQUEST,
      );
    }
  }
}
