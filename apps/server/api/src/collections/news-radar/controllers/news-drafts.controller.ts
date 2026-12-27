import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { ModelsService } from '@api/collections/models/services/models.service';
import { CreateNewsDraftDto } from '@api/collections/news-radar/dto/create-news-draft.dto';
import { NewsDraftService } from '@api/collections/news-radar/services/news-draft.service';
import { newsPostPrompt } from '@api/collections/news-radar/utils/news-draft-prompt.util';
import { PostGenerationService } from '@api/collections/posts/services/post-generation.service';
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
import { finalizeBrandedTextCredits } from '@api/helpers/utils/credits/finalize-branded-text-credits.util';
import { resolveTextModelMinimumCredits } from '@api/helpers/utils/credits/organization-credits-gate.util';
import { TextGenerationCreditsService } from '@api/services/byok/text-generation-credits.service';
import { ActivitySource, MemberRole, Platform } from '@genfeedai/contracts';
import type { INewsDraftResult } from '@genfeedai/contracts/interfaces';
import {
  Body,
  Controller,
  Post,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import type { Request } from 'express';

/** Drafts a member asks for from one news story; each waits for approval. */
@AutoSwagger()
@OrganizationModule('publishing')
@RequiredScopes(...API_KEY_POST_DRAFTING_SCOPES)
@AssignedBrandsOnly('content')
@Controller('news')
@UseGuards(RolesGuard)
export class NewsDraftsController {
  constructor(
    private readonly modelsService: ModelsService,
    private readonly newsDraftService: NewsDraftService,
    private readonly postGenerationService: PostGenerationService,
    private readonly textGenerationCreditsService: TextGenerationCreditsService,
  ) {}

  @Post('draft-posts')
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.CREATOR)
  @Credits({
    description: 'Generate news post draft (text model)',
    source: ActivitySource.POST_GENERATION,
  })
  @DeferCreditsUntilModelResolution()
  @UseGuards(CreditsGuard)
  @UseInterceptors(CreditsInterceptor)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @ApiOperation({
    operationId: 'NewsDraftsController.draftPost',
    summary: 'Draft a post about a news story for approval',
  })
  async draftPost(
    @Req() request: Request,
    @Body() dto: CreateNewsDraftDto,
    @CurrentUser() user: User,
  ): Promise<INewsDraftResult> {
    const draft = await finalizeBrandedTextCredits(
      request,
      (model) => resolveTextModelMinimumCredits(this.modelsService, model),
      (onProviderDispatch) =>
        this.postGenerationService.generateDraftText(
          {
            brandId: dto.brandId,
            platform: dto.platform ?? Platform.TWITTER,
            prompt: newsPostPrompt(dto),
            requestKey: dto.requestKey,
          },
          user,
          this.textGenerationCreditsService.deferredKeyResolver(
            request,
            user.organizationId,
          ),
          { onProviderDispatch },
        ),
    );
    return this.newsDraftService.queuePost(dto, user, draft.postId);
  }

  @Post('draft-articles')
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.CREATOR)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @ApiOperation({
    operationId: 'NewsDraftsController.draftArticle',
    summary: 'Draft an article about a news story for approval',
  })
  draftArticle(
    @Body() dto: CreateNewsDraftDto,
    @CurrentUser() user: User,
  ): Promise<INewsDraftResult> {
    return this.newsDraftService.draftArticle(dto, user);
  }

  @Post('draft-images')
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.CREATOR)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @ApiOperation({
    operationId: 'NewsDraftsController.draftImage',
    summary: 'Generate an image about a news story for approval',
  })
  draftImage(
    @Body() dto: CreateNewsDraftDto,
    @CurrentUser() user: User,
  ): Promise<INewsDraftResult> {
    return this.newsDraftService.draftImage(dto, user);
  }
}
