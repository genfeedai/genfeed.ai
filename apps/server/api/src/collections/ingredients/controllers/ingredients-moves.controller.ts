import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { MoveIngredientsToBrandDto } from '@api/collections/ingredients/dto/move-ingredients-to-brand.dto';
import { IngredientBrandMoveService } from '@api/collections/ingredients/services/ingredient-brand-move.service';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { API_KEY_MEDIA_WRITE_SCOPES } from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import { CacheService } from '@api/services/cache/cache.service';
import { MemberRole } from '@genfeedai/contracts';
import type {
  ILibraryAssetMoveResult,
  ILibraryAssetMoveTargets,
} from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';

/**
 * Library assets moved to another brand, of this organization or another one
 * the member belongs to (#13016). See `IngredientBrandMoveService` for what
 * moves with an asset and what refuses a move.
 */
@AutoSwagger()
@AssignedBrandsOnly('content')
@Controller('ingredients')
@UseGuards(RolesGuard)
export class IngredientsMovesController {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly ingredientBrandMoveService: IngredientBrandMoveService,
    private readonly loggerService: LoggerService,
    private readonly moduleRef: ModuleRef,
  ) {}

  /**
   * The brands the member can move assets to, grouped by each organization
   * they belong to: the picker of the Library's "Move to brand" action.
   */
  @Get('moves/targets')
  @RequiredScopes(...API_KEY_MEDIA_WRITE_SCOPES)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async listTargets(
    @CurrentUser() user: User,
  ): Promise<ILibraryAssetMoveTargets> {
    return await this.ingredientBrandMoveService.listTargets({
      apiKeyId: user.apiKeyId,
      isApiKey: user.isApiKey,
      organizationId: user.organizationId,
      scopes: user.scopes,
      userId: user.userId,
    });
  }

  /**
   * Move up to 100 assets to `targetBrandId`. The whole request is refused
   * when the member cannot reach the target brand; otherwise each asset is
   * reported as moved, or refused with its reason.
   */
  @Post('moves')
  // Non-admin keys are capped at USER. The service checks the live source role.
  @RolesDecorator(
    MemberRole.OWNER,
    MemberRole.ADMIN,
    MemberRole.CREATOR,
    MemberRole.USER,
  )
  @RequiredScopes(...API_KEY_MEDIA_WRITE_SCOPES)
  @HttpCode(HttpStatus.OK)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async move(
    @CurrentUser() user: User,
    @Body() moveDto: MoveIngredientsToBrandDto,
  ): Promise<ILibraryAssetMoveResult> {
    const result = await this.ingredientBrandMoveService.moveToBrand({
      actor: {
        apiKeyId: user.apiKeyId,
        isApiKey: user.isApiKey,
        scopes: user.scopes,
        userId: user.userId,
      },
      editor: {
        brandId: user.brandId,
        userIds: [user.userId, user.id],
      },
      ids: moveDto.ids,
      organizationId: user.organizationId,
      targetBrandId: moveDto.targetBrandId,
    });

    if (result.moved.length > 0) {
      await this.invalidateIngredientListCache();
    }

    return result;
  }

  /**
   * Library lists are cached for a short time; moved assets have to leave the
   * source brand's list on the next read. Never fails the move when the cache
   * is unavailable.
   */
  private async invalidateIngredientListCache(): Promise<void> {
    try {
      await this.moduleRef
        .get(CacheService, { strict: false })
        .invalidateByTags(['ingredients']);
    } catch (error: unknown) {
      this.loggerService.warn(
        `${this.constructorName} could not invalidate the Library list cache`,
        { error },
      );
    }
  }
}
