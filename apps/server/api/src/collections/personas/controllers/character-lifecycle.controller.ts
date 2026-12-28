import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import {
  MergeCharacterDto,
  SimilarCharactersDto,
} from '@api/collections/personas/dto/character-lifecycle.dto';
import { CharacterReferenceBrandDto } from '@api/collections/personas/dto/character-references.dto';
import { CharacterLifecycleService } from '@api/collections/personas/services/character-lifecycle.service';
import { PersonaReferencesService } from '@api/collections/personas/services/persona-references.service';
import { toPersonaReferenceScope } from '@api/collections/personas/utils/persona-reference-scope.util';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import {
  API_KEY_BRAND_EDIT_SCOPES,
  API_KEY_CONTENT_GENERATION_SCOPES,
} from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import { EntityIdUtil } from '@api/helpers/utils/entity-id/entity-id.util';
import type {
  CharacterMergePreview,
  CharacterReferenceItem,
  CharacterUsage,
  SimilarCharacter,
} from '@genfeedai/contracts/interfaces';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';

/**
 * Keeping one character per person. Declared before the personas controller so
 * `similar` is never read as a persona id.
 */
@AutoSwagger()
@Controller('personas')
@UseGuards(RolesGuard)
export class CharacterLifecycleController {
  constructor(
    private readonly lifecycle: CharacterLifecycleService,
    private readonly references: PersonaReferencesService,
  ) {}

  @Get('similar')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  async findSimilar(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Query() query: SimilarCharactersDto,
  ): Promise<{ data: SimilarCharacter[] }> {
    return {
      data: await this.lifecycle.findSimilar({
        ...toPersonaReferenceScope(request, user, query.brandId),
        name: { handle: query.handle, label: query.label },
      }),
    };
  }

  @Get(':id/usage')
  @RequiredScopes(...API_KEY_BRAND_EDIT_SCOPES)
  async getUsage(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Query() query: CharacterReferenceBrandDto,
  ): Promise<{ data: CharacterUsage }> {
    return {
      data: await this.lifecycle.getUsage({
        ...toPersonaReferenceScope(request, user, query.brandId),
        personaId: EntityIdUtil.validate(id, 'personaId'),
      }),
    };
  }

  @Get(':id/merge')
  @RequiredScopes(...API_KEY_BRAND_EDIT_SCOPES)
  async previewMerge(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Query() query: MergeCharacterDto,
  ): Promise<{ data: CharacterMergePreview }> {
    return {
      data: await this.lifecycle.previewMerge({
        ...toPersonaReferenceScope(request, user, query.brandId),
        duplicateId: query.duplicateId,
        personaId: EntityIdUtil.validate(id, 'personaId'),
      }),
    };
  }

  /** Returns the kept character's pictures in their new order. */
  @Post(':id/merge')
  @RequiredScopes(...API_KEY_BRAND_EDIT_SCOPES)
  @HttpCode(HttpStatus.OK)
  async merge(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() body: MergeCharacterDto,
  ): Promise<{ data: CharacterReferenceItem[] }> {
    const scope = {
      ...toPersonaReferenceScope(request, user, body.brandId),
      personaId: EntityIdUtil.validate(id, 'personaId'),
    };
    await this.lifecycle.merge({ ...scope, duplicateId: body.duplicateId });
    const ordered = await this.references.getOrderedReferenceIds(
      scope.organizationId,
      [scope.personaId],
    );
    return {
      data: (ordered.get(scope.personaId) ?? []).map(
        (ingredientId, position) => ({ ingredientId, position }),
      ),
    };
  }
}
