import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { MergeCharacterDto } from '@api/collections/personas/dto/character-lifecycle.dto';
import { CharacterReferenceBrandDto } from '@api/collections/personas/dto/character-references.dto';
import { CharacterLifecycleService } from '@api/collections/personas/services/character-lifecycle.service';
import { PersonaReferencesService } from '@api/collections/personas/services/persona-references.service';
import {
  toPersonaReferenceReadScope,
  toPersonaReferenceScope,
} from '@api/collections/personas/utils/persona-reference-scope.util';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { API_KEY_BRAND_EDIT_SCOPES } from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import { EntityIdUtil } from '@api/helpers/utils/entity-id/entity-id.util';
import { MemberRole } from '@genfeedai/contracts';
import type {
  CharacterMergePreview,
  CharacterReferenceItem,
  CharacterUsage,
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
 * Keeping one character per person.
 */
@AutoSwagger()
@Controller('personas')
@UseGuards(RolesGuard)
export class CharacterLifecycleController {
  constructor(
    private readonly lifecycle: CharacterLifecycleService,
    private readonly references: PersonaReferencesService,
  ) {}

  @Get(':id/usage')
  @TenantReadPolicy('selected')
  @RequiredScopes(...API_KEY_BRAND_EDIT_SCOPES)
  async getUsage(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Query() query: CharacterReferenceBrandDto,
  ): Promise<{ data: CharacterUsage }> {
    return {
      data: await this.lifecycle.getUsage({
        ...toPersonaReferenceReadScope(request, user, query.brandId),
        personaId: EntityIdUtil.validate(id, 'personaId'),
      }),
    };
  }

  @Get(':id/merge')
  @TenantReadPolicy('selected')
  @RequiredScopes(...API_KEY_BRAND_EDIT_SCOPES)
  async previewMerge(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Query() query: MergeCharacterDto,
  ): Promise<{ data: CharacterMergePreview }> {
    return {
      data: await this.lifecycle.previewMerge({
        ...toPersonaReferenceReadScope(request, user, query.brandId),
        duplicateId: query.duplicateId,
        personaId: EntityIdUtil.validate(id, 'personaId'),
      }),
    };
  }

  /** Returns the kept character's pictures in their new order. */
  @Post(':id/merge')
  @RolesDecorator(
    MemberRole.OWNER,
    MemberRole.ADMIN,
    MemberRole.CREATOR,
    MemberRole.USER,
  )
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
