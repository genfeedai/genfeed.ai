import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { CreateEditorProjectDto } from '@api/collections/editor-projects/dto/create-editor-project.dto';
import { EditorProjectsQueryDto } from '@api/collections/editor-projects/dto/editor-projects-query.dto';
import { UpdateEditorProjectDto } from '@api/collections/editor-projects/dto/update-editor-project.dto';
import { EditorProjectsService } from '@api/collections/editor-projects/editor-projects.service';
import { type EditorProjectDocument } from '@api/collections/editor-projects/schemas/editor-project.schema';
import { EditorProjectDraftService } from '@api/collections/editor-projects/services/editor-project-draft.service';
import { EditorRenderService } from '@api/collections/editor-projects/services/editor-render.service';
import { RemotionCompositionsService } from '@api/collections/editor-projects/services/remotion-compositions.service';
import { buildEditorProjectListAggregate } from '@api/collections/editor-projects/utils/editor-project-list-query.util';
import {
  editorTrackIngredientIds,
  relinkEditorTracks,
} from '@api/collections/editor-projects/utils/editor-track-media.util';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { API_KEY_CONTENT_GENERATION_SCOPES } from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import { CollectionFilterUtil } from '@api/helpers/utils/collection-filter/collection-filter.util';
import { customLabels } from '@api/helpers/utils/pagination.util';
import { QueryDefaultsUtil } from '@api/helpers/utils/query-defaults/query-defaults.util';
import {
  returnNotFound,
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import {
  RateLimit,
  RateLimitPresets,
} from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { AggregatePaginateResult } from '@api/types/aggregate-paginate-result';
import {
  ApiKeyScope,
  categoryToPlural,
  EditorProjectStatus,
} from '@genfeedai/contracts';
import type {
  IEditorTrack,
  JsonApiCollectionResponse,
  JsonApiSingleResponse,
} from '@genfeedai/contracts/interfaces';
import { EditorProjectSerializer } from '@genfeedai/serializers';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import {
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

@AutoSwagger()
@ApiTags('editor-projects')
@ApiBearerAuth()
@OrganizationModule('editor')
@Controller('editor-projects')
@UseGuards(RolesGuard)
export class EditorProjectsController {
  constructor(
    readonly _loggerService: LoggerService,
    private readonly configService: ConfigService,
    private readonly editorProjectDraftService: EditorProjectDraftService,
    private readonly editorProjectsService: EditorProjectsService,
    private readonly editorRenderService: EditorRenderService,
    private readonly ingredientsService: IngredientsService,
    private readonly compositionsService: RemotionCompositionsService,
  ) {}

  @Post()
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async create(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() createDto: CreateEditorProjectDto,
  ): Promise<JsonApiSingleResponse> {
    const data: EditorProjectDocument =
      await this.editorProjectDraftService.create(user, createDto);

    return serializeSingle(request, EditorProjectSerializer, data);
  }

  @Get()
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async findAll(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Query() query: EditorProjectsQueryDto,
  ): Promise<JsonApiCollectionResponse> {
    const tenant = CollectionFilterUtil.resolveListOrganizationId(
      query,
      user,
      request,
    );
    const options = {
      customLabels,
      ...QueryDefaultsUtil.getPaginationDefaults(query),
    };

    const aggregate = buildEditorProjectListAggregate(query, user, tenant);

    const data: AggregatePaginateResult<EditorProjectDocument> =
      await this.editorProjectsService.findAll(aggregate, options);
    return serializeCollection(request, EditorProjectSerializer, data);
  }

  @TenantReadPolicy('selected')
  @Get(':id')
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async findOne(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
  ): Promise<JsonApiSingleResponse> {
    const readScope = resolveTenantReadScope(user);
    // Org-scoped id lookup only — do not require brandId match. Projects are
    // often opened from the org shell (`/:org/~`) even when created under a
    // brand; brand-filtering here caused false 404s ("Controller doesn't exist").
    const data = await this.editorProjectsService.findOne({
      id,
      organizationId: readScope.organizationId,
    });

    if (!data) {
      return returnNotFound('Editor project', id);
    }

    return serializeSingle(request, EditorProjectSerializer, data);
  }

  @Patch(':id')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async update(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() updateDto: UpdateEditorProjectDto,
  ): Promise<JsonApiSingleResponse> {
    const existing = await this.editorProjectsService.findOneSelect(
      { id, organizationId: user.organizationId },
      { config: true },
    );

    if (!existing) {
      return returnNotFound('Editor project', id);
    }

    if (existing.config?.composition) {
      throw new ConflictException(
        'Approved compositions are immutable. Submit updated inputs with a new requestId.',
      );
    }

    const { name, settings, thumbnailUrl, totalDurationFrames, tracks } =
      updateDto;
    const data: EditorProjectDocument =
      await this.editorProjectsService.updateEditorContent(
        id,
        user.organizationId,
        {
          name,
          settings,
          thumbnailUrl,
          totalDurationFrames,
          tracks: tracks as IEditorTrack[] | undefined,
        },
      );

    return serializeSingle(request, EditorProjectSerializer, data);
  }

  /**
   * Copy a project into a new, editable draft. Composition-backed projects are
   * immutable, so this is how a user edits one: the copy keeps the tracks and
   * settings but never the composition provenance or render output.
   */
  @Post(':id/duplicate')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async duplicate(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
  ): Promise<JsonApiSingleResponse> {
    const source = await this.editorProjectsService.findOne({
      id,
      isDeleted: false,
      organizationId: user.organizationId,
    });

    if (!source) {
      return returnNotFound('Editor project', id);
    }

    // The copy lands under the source brand, so the member must be allowed to
    // create work there, not merely belong to the organization.
    if (source.brandId) {
      await this.compositionsService.authorizeBrand(user, source.brandId);
    }

    const sourceName =
      typeof source.name === 'string' && source.name.trim()
        ? source.name.trim()
        : 'Untitled Project';

    const data: EditorProjectDocument = await this.editorProjectsService.create(
      {
        ...(source.brandId ? { brandId: source.brandId } : {}),
        config: {
          name: `${sourceName} (copy)`,
          settings: source.settings,
          status: EditorProjectStatus.DRAFT,
          totalDurationFrames: source.totalDurationFrames,
        },
        organizationId: user.organizationId,
        tracks: await this.resolveMediaClipUrls(
          source.tracks,
          user.organizationId,
        ),
        userId: user.userId ?? user.id,
      } as CreateEditorProjectDto,
    );

    return serializeSingle(request, EditorProjectSerializer, data);
  }

  /**
   * Point media clips at their ingredient's canonical URL. Composition tracks
   * carry a placeholder source URL that only the render path resolves, so a
   * copy would otherwise open with footage that cannot load. Ingredients the
   * organization can no longer read keep their clip unchanged.
   */
  private async resolveMediaClipUrls(
    tracks: IEditorTrack[],
    organizationId: string,
  ): Promise<IEditorTrack[]> {
    const ingredientIds = editorTrackIngredientIds(tracks);

    if (ingredientIds.length === 0) {
      return tracks;
    }

    const result = await this.ingredientsService.findAll(
      {
        where: {
          id: { in: ingredientIds },
          isDeleted: false,
          organizationId,
        },
      },
      { pagination: false },
      false,
    );
    const urlByIngredientId = new Map(
      result.docs.map((ingredient) => [
        String(ingredient.id),
        `${this.configService.ingredientsEndpoint}/${categoryToPlural(String(ingredient.category))}/${ingredient.id}`,
      ]),
    );

    return relinkEditorTracks(tracks, urlByIngredientId);
  }

  @Delete(':id')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async remove(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
  ): Promise<JsonApiSingleResponse> {
    const existing = await this.editorProjectsService.findOneSelect(
      { id, organizationId: user.organizationId },
      { id: true },
    );

    if (!existing) {
      return returnNotFound('Editor project', id);
    }

    // `patch(id)` writes by primary key alone, which the tenant guard rejects.
    const data: EditorProjectDocument | null =
      await this.editorProjectsService.patchOneWhere(
        scopedWhere(user.organizationId, { id }),
        { isDeleted: true },
      );

    if (!data) {
      return returnNotFound('Editor project', id);
    }

    return serializeSingle(request, EditorProjectSerializer, data);
  }

  @RateLimit(RateLimitPresets.generationStart)
  @Post(':id/render')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async render(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
  ): Promise<JsonApiSingleResponse> {
    const project = await this.editorProjectsService.findForRender(
      id,
      user.organizationId,
    );
    if (project.config?.composition)
      throw new ConflictException(
        'Use the composition retry action to retry this render.',
      );
    const result = await this.editorRenderService.render(
      id,
      user.organizationId,
      user,
    );

    return serializeSingle(request, EditorProjectSerializer, result);
  }

  @Post(':id/render/cancel')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @OrganizationModule('editor', 'read')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async cancelRender(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
  ): Promise<JsonApiSingleResponse> {
    const project = await this.editorProjectsService.findForRender(
      id,
      user.organizationId,
    );
    if (project.config?.composition)
      throw new ConflictException(
        'Use the composition cancel action to cancel this render.',
      );
    const result = await this.editorRenderService.cancel(
      id,
      user.organizationId,
    );

    return serializeSingle(request, EditorProjectSerializer, result);
  }
}
