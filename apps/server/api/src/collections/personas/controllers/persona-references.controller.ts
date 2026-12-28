import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import {
  CharacterReferenceBrandDto,
  CharacterReferencesDto,
  CharacterReferenceUsageDto,
} from '@api/collections/personas/dto/character-references.dto';
import { PersonaReferencesService } from '@api/collections/personas/services/persona-references.service';
import type { PersonaReferenceScope } from '@api/collections/personas/services/persona-references.types';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { API_KEY_BRAND_EDIT_SCOPES } from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import { getIsSuperAdmin } from '@api/helpers/utils/auth/auth.util';
import { EntityIdUtil } from '@api/helpers/utils/entity-id/entity-id.util';
import type {
  CharacterReferenceItem,
  CharacterReferenceUsage,
} from '@genfeedai/contracts/interfaces';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';

/**
 * Ordered reference images of a character. Declared before the personas
 * controller so `reference-usage` is never read as a persona id.
 */
@AutoSwagger()
@Controller('personas')
@UseGuards(RolesGuard)
export class PersonaReferencesController {
  constructor(private readonly referencesService: PersonaReferencesService) {}

  @Post('reference-usage')
  @ApiKeyReadAccess()
  @HttpCode(HttpStatus.OK)
  async findReferenceUsage(
    @CurrentUser() user: User,
    @Body() body: CharacterReferenceUsageDto,
  ): Promise<{ data: CharacterReferenceUsage[] }> {
    return {
      data: await this.referencesService.findReferenceUsage(
        user.organizationId,
        body.ingredientIds,
      ),
    };
  }

  @Get(':id/references')
  @TenantReadPolicy('selected')
  async list(
    @CurrentUser() user: User,
    @Param('id') id: string,
  ): Promise<{ data: CharacterReferenceItem[] }> {
    const scope = resolveTenantReadScope(user);
    return {
      data: await this.referencesService.list({
        brandId: scope.brandId,
        organizationId: scope.organizationId,
        personaId: EntityIdUtil.validate(id, 'personaId'),
      }),
    };
  }

  @Post(':id/references')
  @RequiredScopes(...API_KEY_BRAND_EDIT_SCOPES)
  async add(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() body: CharacterReferencesDto,
  ): Promise<{ data: CharacterReferenceItem[] }> {
    return {
      data: await this.referencesService.add({
        ...this.scope(request, user, id, body.brandId),
        ingredientIds: body.ingredientIds,
      }),
    };
  }

  @Put(':id/references')
  @RequiredScopes(...API_KEY_BRAND_EDIT_SCOPES)
  async reorder(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() body: CharacterReferencesDto,
  ): Promise<{ data: CharacterReferenceItem[] }> {
    return {
      data: await this.referencesService.reorder({
        ...this.scope(request, user, id, body.brandId),
        ingredientIds: body.ingredientIds,
      }),
    };
  }

  @Delete(':id/references/:ingredientId')
  @RequiredScopes(...API_KEY_BRAND_EDIT_SCOPES)
  async remove(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Param('ingredientId') ingredientId: string,
    @Query() query: CharacterReferenceBrandDto,
  ): Promise<{ data: CharacterReferenceItem[] }> {
    return {
      data: await this.referencesService.remove({
        ...this.scope(request, user, id, query.brandId),
        ingredientId: EntityIdUtil.validate(ingredientId, 'ingredientId'),
      }),
    };
  }

  /** An MCP or API-key caller names the brand it acts in; the app uses the active one. */
  private scope(
    request: Request,
    user: User,
    id: string,
    brandId?: string,
  ): PersonaReferenceScope {
    return {
      actor: {
        apiKeyContext: user,
        isSuperAdmin: getIsSuperAdmin(user, request),
        userId: user.userId ?? user.id,
      },
      brandId: brandId ?? user.brandId,
      organizationId: user.organizationId,
      personaId: EntityIdUtil.validate(id, 'personaId'),
    };
  }
}
