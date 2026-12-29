import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { CharacterAvailabilityDto } from '@api/collections/personas/dto/character-availability.dto';
import { CharacterReferenceBrandDto } from '@api/collections/personas/dto/character-references.dto';
import { ComposeCharacterSheetDto } from '@api/collections/personas/dto/compose-character-sheet.dto';
import { CreatePersonaDto } from '@api/collections/personas/dto/create-persona.dto';
import { CreatePersonaFromSheetDto } from '@api/collections/personas/dto/create-persona-from-sheet.dto';
import { MoveCharacterOwnershipDto } from '@api/collections/personas/dto/move-character-ownership.dto';
import { PersonasQueryDto } from '@api/collections/personas/dto/personas-query.dto';
import { UpdatePersonaDto } from '@api/collections/personas/dto/update-persona.dto';
import { type PersonaDocument } from '@api/collections/personas/schemas/persona.schema';
import { CharacterOwnershipService } from '@api/collections/personas/services/character-ownership.service';
import { PersonaReferencesService } from '@api/collections/personas/services/persona-references.service';
import { PersonasService } from '@api/collections/personas/services/personas.service';
import {
  hasSharedAvailability,
  isPersonaAvailableToBrand,
} from '@api/collections/personas/utils/persona-availability.util';
import { stripAvailabilityFields } from '@api/collections/personas/utils/persona-availability-fields.util';
import { validatePersonaMemberIds } from '@api/collections/personas/utils/persona-member-ids.util';
import { toPersonaReferenceScope } from '@api/collections/personas/utils/persona-reference-scope.util';
import {
  buildPersonasFindAllQuery,
  resolveAllowedPersonaBrandIds,
} from '@api/collections/personas/utils/personas-find-all-query.util';
import { composeCharacterSheetPrompt } from '@api/endpoints/ai-actions/prompts/character-sheet-preset';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { ValidationException } from '@api/exceptions/validation.exception';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { InheritedRouteAccess } from '@api/helpers/decorators/scopes/inherited-route-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import {
  API_KEY_BRAND_EDIT_SCOPES,
  API_KEY_CONTENT_GENERATION_SCOPES,
} from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import { getIsSuperAdmin } from '@api/helpers/utils/auth/auth.util';
import { EntityIdUtil } from '@api/helpers/utils/entity-id/entity-id.util';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { isEntityId } from '@api/helpers/validation/entity-id.validator';
import { BaseCRUDController } from '@api/shared/controllers/base-crud/base-crud.controller';
import type { PrismaFindAllInput } from '@api/shared/services/base/base.service';
import { ApiKeyScope } from '@genfeedai/contracts';
import type {
  AgentCharacterMentionsResponse,
  JsonApiCollectionResponse,
  JsonApiSingleResponse,
} from '@genfeedai/contracts/interfaces';
import { PersonaSerializer } from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import { getTenantContext } from '@libs/prisma/tenant-context';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Optional,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';

@AutoSwagger()
@Controller('personas')
@UseGuards(RolesGuard)
@InheritedRouteAccess({
  create: RequiredScopes(ApiKeyScope.ADMIN),
  findOne: ApiKeyReadAccess(),
})
export class PersonasController extends BaseCRUDController<
  PersonaDocument,
  CreatePersonaDto,
  UpdatePersonaDto,
  PersonasQueryDto
> {
  constructor(
    public readonly personasService: PersonasService,
    public readonly loggerService: LoggerService,
    private readonly ownershipService: CharacterOwnershipService,
    private readonly referencesService: PersonaReferencesService,
    @Optional()
    private readonly brandAccess?: BrandAccessService,
  ) {
    super(loggerService, personasService, PersonaSerializer, 'Persona', [
      'user',
      'brand',
    ]);
  }

  /** Brands an `allBrands` read is limited to; `undefined` means every brand of the organization. */
  private readonly allowedBrandIdsByQuery = new WeakMap<
    PersonasQueryDto,
    string[] | undefined
  >();

  /** Binds the concrete query DTO so `?allBrands=true` is parsed, and narrows an organization-wide read to the caller's brands. */
  @Get()
  @ApiKeyReadAccess()
  override async findAll(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Query() query: PersonasQueryDto,
  ): Promise<JsonApiCollectionResponse> {
    if (query.allBrands && !query.brandId) {
      this.allowedBrandIdsByQuery.set(
        query,
        await resolveAllowedPersonaBrandIds(
          this.brandAccess,
          query,
          user,
          request,
        ),
      );
    }

    return super.findAll(request, user, query);
  }

  public buildFindAllQuery(
    user: User,
    query: PersonasQueryDto,
  ): PrismaFindAllInput {
    return buildPersonasFindAllQuery(
      user,
      query,
      this.allowedBrandIdsByQuery.get(query),
    );
  }

  @TenantReadPolicy('selected')
  @Get('mentions')
  @ApiKeyReadAccess()
  async getMentions(
    @CurrentUser() user: User,
    @Query('q') q?: string,
  ): Promise<AgentCharacterMentionsResponse> {
    const { brandId, organizationId } = resolveTenantReadScope(user);
    if (!organizationId) {
      throw new BadRequestException({
        detail: 'Organization not found in metadata',
        title: 'Bad Request',
      });
    }

    const mentions = await this.personasService.listCharacterMentions({
      brandId,
      organizationId,
      q,
    });

    return { mentions };
  }

  @Post('sheet-prompt')
  @ApiKeyReadAccess()
  async composeSheetPrompt(
    @CurrentUser() user: User,
    @Body() body: ComposeCharacterSheetDto,
  ): Promise<{ prompt: string }> {
    if (!user.organizationId || !user.brandId) {
      throw new BadRequestException({
        detail:
          'Organization and brand are required to compose a character sheet',
        title: 'Bad Request',
      });
    }

    return {
      prompt: composeCharacterSheetPrompt({
        description: body.description,
        isNonHumanoid: body.isNonHumanoid,
        environment: body.environment,
      }),
    };
  }

  @Post('from-sheet')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  async createFromSheet(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() body: CreatePersonaFromSheetDto,
  ) {
    // An MCP or API-key caller names the brand it acts in; the service only
    // accepts an image of that brand in the caller's organization.
    const brandId = body.brandId ?? user.brandId;
    if (!user.organizationId || !brandId) {
      throw new BadRequestException({
        detail: 'Organization and brand are required to create a character',
        title: 'Bad Request',
      });
    }

    const persona = await this.personasService.createFromApprovedSheet({
      assetId: body.assetId,
      apiKeyContext: user,
      availability: body.availability,
      brandId,
      isSuperAdmin: getIsSuperAdmin(user, request),
      handle: body.handle,
      label: body.label,
      organizationId: user.organizationId,
      userId: user.userId ?? user.id,
    });

    return { data: persona };
  }

  @Patch(':id/availability')
  @RequiredScopes(...API_KEY_BRAND_EDIT_SCOPES)
  async updateAvailability(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() body: CharacterAvailabilityDto,
  ): Promise<JsonApiSingleResponse> {
    const personaId = EntityIdUtil.validate(id, 'personaId');
    const persona = await this.personasService.updateAvailability({
      actorUserId: user.userId ?? user.id,
      brandId: user.brandId,
      apiKeyContext: user,
      brandIds: body.brandIds,
      isSuperAdmin: getIsSuperAdmin(user, request),
      mode: body.mode,
      organizationId: user.organizationId,
      personaId,
    });
    return serializeSingle(
      request,
      PersonaSerializer,
      await this.decorateForResponse(persona, user),
    );
  }

  @Patch(':id/owner')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async moveOwnership(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() body: MoveCharacterOwnershipDto,
  ): Promise<JsonApiSingleResponse> {
    const personaId = EntityIdUtil.validate(id, 'personaId');
    const persona = await this.ownershipService.moveOwnership({
      actorUserId: user.userId ?? user.id,
      apiKeyContext: user,
      brandId: user.brandId,
      isSuperAdmin: getIsSuperAdmin(user, request),
      organizationId: user.organizationId,
      personaId,
      targetBrandId: body.brandId,
    });
    return serializeSingle(
      request,
      PersonaSerializer,
      await this.decorateForResponse(persona, user),
    );
  }

  public async decorateForResponse(
    data: PersonaDocument,
    user: User,
  ): Promise<PersonaDocument> {
    const organizationId =
      getTenantContext()?.organizationId ?? user.organizationId;
    const [summarized] = await this.personasService.withAvailabilitySummary(
      [data],
      organizationId,
    );
    const [decorated] = await this.personasService.withReferenceIngredientIds(
      [summarized ?? data],
      organizationId,
    );
    return decorated ?? summarized ?? data;
  }

  /** Lookups by id never cross organizations (super admins excepted). */
  public buildFindOneQuery(
    user: User,
    id: string,
    request?: Request,
  ): Record<string, unknown> {
    return {
      ...super.buildFindOneQuery(user, id, request),
      ...(getIsSuperAdmin(user, request)
        ? {}
        : { organizationId: user.organizationId }),
    };
  }

  public canUserReadEntity(user: User, entity: PersonaDocument): boolean {
    return (
      entity.organizationId === user.organizationId &&
      (entity.brandId == null ||
        isPersonaAvailableToBrand(entity, user.brandId))
    );
  }

  public canUserModifyEntity(user: User, entity: PersonaDocument): boolean {
    if (entity.organizationId !== user.organizationId) {
      return false;
    }
    if (hasSharedAvailability(entity)) {
      return isPersonaAvailableToBrand(entity, user.brandId);
    }
    return super.canUserModifyEntity(user, entity);
  }

  private assertCanManageSharing(user: User, request?: Request): Promise<void> {
    return this.personasService.assertCanManageSharing({
      apiKeyContext: user,
      isSuperAdmin: getIsSuperAdmin(user, request),
      organizationId: user.organizationId,
      userId: user.userId ?? user.id,
    });
  }

  /** Identity edits of a shared character are limited to owners and admins. */
  protected async assertPatchAllowed(
    user: User,
    existing: PersonaDocument,
    updateDto: Partial<UpdatePersonaDto>,
    request?: Request,
  ): Promise<void> {
    if (!hasSharedAvailability(existing)) {
      return;
    }
    await this.assertCanManageSharing(user, request);
    const nextBrandId = (updateDto as Record<string, unknown>).brandId;
    if (nextBrandId !== undefined && nextBrandId !== existing.brandId) {
      throw new ValidationException(
        'Move a shared character to another owning brand with the ownership action',
        'brandId',
      );
    }
  }

  public enrichCreateDto(
    createDto: Partial<CreatePersonaDto>,
    user: User,
  ): CreatePersonaDto {
    return super.enrichCreateDto(stripAvailabilityFields(createDto), user);
  }

  public async enrichUpdateDto(
    updateDto: Partial<UpdatePersonaDto>,
    user: User,
  ): Promise<UpdatePersonaDto> {
    const dto = await super.enrichUpdateDto(
      stripAvailabilityFields(updateDto),
      user,
    );
    // Server-side organization (the base strips any client value): scopes the
    // service's handle-collision check to the caller's organization.
    const scoped: Record<string, unknown> = {
      ...dto,
      organizationId: user.organizationId,
    };
    return scoped as UpdatePersonaDto;
  }

  /**
   * Overrides the generic DELETE route so removing a shared character is an
   * identity edit: owners/admins only, and not-found outside its availability.
   */
  @Delete(':id')
  @RequiredScopes(...API_KEY_BRAND_EDIT_SCOPES)
  async remove(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Query() query: CharacterReferenceBrandDto = {},
  ) {
    // An MCP or API-key caller names the brand it acts in.
    const actor = query.brandId ? { ...user, brandId: query.brandId } : user;
    if (query.brandId) {
      await this.referencesService.assertManageable({
        ...toPersonaReferenceScope(request, actor),
        personaId: EntityIdUtil.validate(id, 'personaId'),
      });
    }
    await this.assertSharedPersonaEditable(request, actor, id);
    return super.remove(request, actor, id);
  }

  /**
   * Runs the generic PATCH ownership checks first (404 like the base route),
   * so the references are only touched when the rest of the update would be
   * allowed too.
   */
  private async setPrimaryReference(
    request: Request,
    user: User,
    id: string,
    ingredientId: string | null,
  ): Promise<void> {
    const personaId = EntityIdUtil.validate(id, 'personaId');
    const isSuperAdmin = getIsSuperAdmin(user, request);
    const existing = await this.personasService.findOne({
      id: personaId,
      organizationId: user.organizationId,
    });
    if (
      !existing ||
      (!this.canUserModifyEntity(user, existing) && !isSuperAdmin)
    ) {
      throw new NotFoundException('Persona', id);
    }
    if (existing.avatarIngredientId === ingredientId) {
      return;
    }
    await this.referencesService.setPrimary({
      ...toPersonaReferenceScope(request, user),
      ingredientId,
      personaId,
    });
  }

  private async assertSharedPersonaEditable(
    request: Request,
    user: User,
    id: string,
  ): Promise<void> {
    if (!isEntityId(id)) {
      return;
    }
    // Unscoped by design: a character in another organization must read as
    // not-found, never fall through to the base (global) delete.
    const persona = await this.personasService.findOne({ id });
    if (!persona) {
      return;
    }
    if (
      persona.organizationId !== user.organizationId &&
      !getIsSuperAdmin(user, request)
    ) {
      throw new NotFoundException('Persona', id);
    }
    if (!hasSharedAvailability(persona)) {
      return;
    }
    if (!isPersonaAvailableToBrand(persona, user.brandId)) {
      throw new NotFoundException('Persona', id);
    }
    await this.assertCanManageSharing(user, request);
  }

  /**
   * Overrides the generic PATCH route to fold in member assignment: when
   * `memberIds` is present in the body, apply the assignment (replaces the
   * persona's assigned members) using the same service logic the former
   * `POST /personas/:id/assign` route used, then delegate the rest of the
   * update (ownership check, remaining fields) to the base PATCH flow.
   */
  @Patch(':id')
  @RequiredScopes(...API_KEY_BRAND_EDIT_SCOPES)
  async patch(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() updateDto: UpdatePersonaDto,
  ) {
    if (updateDto.memberIds) {
      await this.assertSharedPersonaEditable(request, user, id);
      const personaId = EntityIdUtil.validate(id, 'personaId');
      const orgId = EntityIdUtil.validate(
        user.organizationId,
        'organizationId',
      );
      const memberIds = validatePersonaMemberIds(updateDto.memberIds);
      // Applied directly here (not via the generic field patch) because
      // assignedMembers is a relation set, not a plain scalar update.
      await this.personasService.assignMembers(personaId, memberIds, orgId);
    }

    // The primary reference image is kept consistent with the ordered
    // references (moved or inserted at position 0, same image validation as
    // the references routes) instead of being written as a bare column.
    if (Object.hasOwn(updateDto, 'avatarIngredientId')) {
      await this.setPrimaryReference(
        request,
        user,
        id,
        updateDto.avatarIngredientId ?? null,
      );
    }

    const {
      avatarIngredientId: _avatarIngredientId,
      memberIds: _memberIds,
      ...rest
    } = updateDto;
    return super.patch(request, user, id, rest);
  }
}
