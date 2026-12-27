import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import {
  LibraryAutoSortApplyDto,
  LibraryAutoSortUndoDto,
} from '@api/collections/library-auto-sort/dto/library-auto-sort.dto';
import { LibraryAutoSortService } from '@api/collections/library-auto-sort/services/library-auto-sort.service';
import type { LibraryAutoSortActor } from '@api/collections/library-auto-sort/utils/library-auto-sort.util';
import { ValidationException } from '@api/exceptions/validation.exception';
import {
  Credits,
  DeferCreditsUntilModelResolution,
} from '@api/helpers/decorators/credits/credits.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { API_KEY_MEDIA_WRITE_SCOPES } from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import { finalizeDeferredTextCredits } from '@api/helpers/utils/credits/finalize-deferred-credits.util';
import { assertOrganizationCreditsAvailable } from '@api/helpers/utils/credits/organization-credits-gate.util';
import { MINIMUM_ACTION_CREDITS } from '@api/helpers/utils/text-pricing/text-pricing.util';
import { ActivitySource, MemberRole } from '@genfeedai/contracts';
import type {
  ILibraryAutoSortApplyResult,
  ILibraryAutoSortSuggestion,
  ILibraryAutoSortUndoResult,
} from '@genfeedai/contracts/api-types/contracts';
import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { Request } from 'express';

/**
 * Library auto-sort (#13075): suggest a folder for each unfiled image of the
 * member's brand, file the ones the member keeps, and undo that filing.
 *
 * Only suggest costs credits: each image the vision model reads is billed to
 * the organization on the tokens it used. Apply and undo are free.
 *
 * Same roles as moving assets to a brand: members who edit the Library, not
 * analytics or support seats.
 */
@AutoSwagger()
@AssignedBrandsOnly('content')
@Controller('ingredients/auto-sort')
@UseGuards(RolesGuard)
@UseInterceptors(CreditsInterceptor)
export class LibraryAutoSortController {
  constructor(
    private readonly libraryAutoSortService: LibraryAutoSortService,
    private readonly creditsUtilsService: CreditsUtilsService,
  ) {}

  @Post('suggest')
  @RolesDecorator(
    MemberRole.OWNER,
    MemberRole.ADMIN,
    MemberRole.CREATOR,
    MemberRole.USER,
  )
  @RequiredScopes(...API_KEY_MEDIA_WRITE_SCOPES)
  @HttpCode(HttpStatus.OK)
  @UseGuards(CreditsGuard)
  @Credits({
    description: 'Library auto-sort (vision model)',
    source: ActivitySource.IMAGE_EVALUATION,
  })
  @DeferCreditsUntilModelResolution()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async suggest(
    @Req() req: Request,
    @CurrentUser() user: User,
  ): Promise<ILibraryAutoSortSuggestion> {
    const actor = toActor(user);
    await assertOrganizationCreditsAvailable(
      this.creditsUtilsService,
      actor.organizationId,
      MINIMUM_ACTION_CREDITS,
    );
    let billedCredits = 0;
    const suggestion = await this.libraryAutoSortService.suggest(
      actor,
      (credits) => {
        billedCredits += credits;
      },
    );
    finalizeDeferredTextCredits(req, billedCredits);
    return suggestion;
  }

  @Post('apply')
  @RolesDecorator(
    MemberRole.OWNER,
    MemberRole.ADMIN,
    MemberRole.CREATOR,
    MemberRole.USER,
  )
  @RequiredScopes(...API_KEY_MEDIA_WRITE_SCOPES)
  @HttpCode(HttpStatus.OK)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  apply(
    @CurrentUser() user: User,
    @Body() dto: LibraryAutoSortApplyDto,
  ): Promise<ILibraryAutoSortApplyResult> {
    return this.libraryAutoSortService.apply(toActor(user), dto.groups);
  }

  @Post('undo')
  @RolesDecorator(
    MemberRole.OWNER,
    MemberRole.ADMIN,
    MemberRole.CREATOR,
    MemberRole.USER,
  )
  @RequiredScopes(...API_KEY_MEDIA_WRITE_SCOPES)
  @HttpCode(HttpStatus.OK)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  undo(
    @CurrentUser() user: User,
    @Body() dto: LibraryAutoSortUndoDto,
  ): Promise<ILibraryAutoSortUndoResult> {
    return this.libraryAutoSortService.undo(toActor(user), dto);
  }
}

/** Auto-sort works inside one brand: the member's current one. */
function toActor(user: User): LibraryAutoSortActor {
  if (!user.organizationId || !user.brandId) {
    throw new ValidationException(
      'Pick a brand before sorting its Library',
      'brandId',
    );
  }
  return {
    brandId: user.brandId,
    editor: { brandId: user.brandId, userIds: [user.userId, user.id] },
    organizationId: user.organizationId,
    userId: user.userId,
  };
}
