import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { BulkRestoreIngredientsDto } from '@api/collections/ingredients/dto/bulk-restore-ingredients.dto';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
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
import { LoggerService } from '@libs/logger/logger.service';
import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';

/** Takes Library assets back out of Trash. */
@AutoSwagger()
@AssignedBrandsOnly('content')
@Controller('ingredients')
@UseGuards(RolesGuard)
export class IngredientsRestoreController {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly ingredientsService: IngredientsService,
    private readonly loggerService: LoggerService,
    private readonly moduleRef: ModuleRef,
  ) {}

  /** Restores under the same edit rule as deletion. */
  @Post('restore')
  @RolesDecorator(
    MemberRole.OWNER,
    MemberRole.ADMIN,
    MemberRole.CREATOR,
    MemberRole.USER,
  )
  @RequiredScopes(...API_KEY_MEDIA_WRITE_SCOPES)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async bulkRestore(
    @CurrentUser() user: User,
    @Body() bulkRestoreDto: BulkRestoreIngredientsDto,
  ): Promise<{ failed: string[]; restored: string[] }> {
    const { failed, restored } =
      await this.ingredientsService.bulkRestoreScoped({
        ids: bulkRestoreDto.ids,
        organizationId: user.organizationId.toString(),
        editor: { brandId: user.brandId, userId: user.userId },
      });

    if (restored.length > 0) {
      await this.invalidateIngredientListCache();
    }

    if (failed.length > 0) {
      this.loggerService.warn(
        `${this.constructorName} skipped unrestorable ingredients`,
        {
          count: failed.length,
          organizationId: user.organizationId,
          userId: user.userId,
        },
      );
    }

    return { failed, restored };
  }

  /** Never fails the restore when the cache is unavailable. */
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
