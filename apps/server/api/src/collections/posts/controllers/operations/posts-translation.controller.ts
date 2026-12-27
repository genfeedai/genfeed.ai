import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { TranslatePostDto } from '@api/collections/posts/dto/translate-post.dto';
import { PostTranslationService } from '@api/collections/posts/services/post-translation.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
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
import { API_KEY_POST_DRAFTING_SCOPES } from '@api/helpers/utils/auth/api-key-publishing-scope.util';
import { finalizeDeferredTextCredits } from '@api/helpers/utils/credits/finalize-deferred-credits.util';
import { serializeCollection } from '@api/helpers/utils/response/response.util';
import { ActivitySource, MemberRole } from '@genfeedai/contracts';
import type { JsonApiCollectionResponse } from '@genfeedai/contracts/interfaces';
import { PostListSerializer } from '@genfeedai/serializers';
import {
  Body,
  Controller,
  Param,
  Post,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { Request } from 'express';

@AutoSwagger()
@AssignedBrandsOnly('content')
@OrganizationModule('publishing')
@RequiredScopes(...API_KEY_POST_DRAFTING_SCOPES)
@Controller('posts')
@UseGuards(RolesGuard)
export class PostsTranslationController {
  constructor(
    private readonly postTranslationService: PostTranslationService,
  ) {}

  /**
   * Translate a post, or the whole thread it belongs to, into other languages.
   * Each language becomes its own linked draft. The service checks the balance
   * once it knows the length; only saved languages are charged.
   */
  @Post(':postId/translations')
  // It writes drafts and spends credits, so read-only members (analytics, support) are refused.
  @RolesDecorator(
    MemberRole.OWNER,
    MemberRole.ADMIN,
    MemberRole.CREATOR,
    MemberRole.USER,
  )
  @Credits({
    description: 'Post translation',
    source: ActivitySource.POST_ENHANCEMENT,
  })
  @DeferCreditsUntilModelResolution()
  @UseGuards(CreditsGuard)
  @UseInterceptors(CreditsInterceptor)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async translatePost(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('postId') postId: string,
    @Body() dto: TranslatePostDto,
  ): Promise<JsonApiCollectionResponse> {
    const { creditCost, drafts, failedLanguages } =
      await this.postTranslationService.translate({
        languages: dto.languages,
        organizationId: user.organizationId,
        postId,
        userId: user.userId ?? user.id,
      });
    finalizeDeferredTextCredits(request, creditCost);

    return {
      ...serializeCollection(request, PostListSerializer, { docs: drafts }),
      meta: { creditCost, failedLanguages },
    };
  }
}
