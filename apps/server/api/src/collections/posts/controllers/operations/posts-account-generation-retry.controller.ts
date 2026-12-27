import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { RecoverPostDto } from '@api/collections/posts/dto/recover-post.dto';
import { RetryAccountGenerationDto } from '@api/collections/posts/dto/retry-account-generation.dto';
import { PostGenerationService } from '@api/collections/posts/services/post-generation.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { API_KEY_POST_DRAFTING_SCOPES } from '@api/helpers/utils/auth/api-key-publishing-scope.util';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { MemberRole } from '@genfeedai/contracts';
import type { JsonApiSingleResponse } from '@genfeedai/contracts/interfaces';
import { PostSerializer } from '@genfeedai/serializers';
import { Body, Controller, Param, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';

@AutoSwagger()
@AssignedBrandsOnly('content')
@OrganizationModule('publishing')
@Controller('posts')
@UseGuards(RolesGuard)
export class PostsAccountGenerationRetryController {
  constructor(private readonly postGenerationService: PostGenerationService) {}

  @Post(':postId/recovery-quote')
  @RequiredScopes(...API_KEY_POST_DRAFTING_SCOPES)
  @RolesDecorator(
    MemberRole.OWNER,
    MemberRole.ADMIN,
    MemberRole.CREATOR,
    MemberRole.USER,
  )
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async quoteRecovery(
    @Param('postId') postId: string,
    @CurrentUser() user: User,
  ) {
    return this.postGenerationService.quoteRecovery(postId, user);
  }

  @Post(':postId/recovery-drafts')
  @RequiredScopes(...API_KEY_POST_DRAFTING_SCOPES)
  @RolesDecorator(
    MemberRole.OWNER,
    MemberRole.ADMIN,
    MemberRole.CREATOR,
    MemberRole.USER,
  )
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async recoverDraft(
    @Req() request: Request,
    @Param('postId') postId: string,
    @Body() dto: RecoverPostDto,
    @CurrentUser() user: User,
  ) {
    const draft = await this.postGenerationService.recoverDraft(
      postId,
      dto,
      user,
    );
    return serializeSingle(request, PostSerializer, draft);
  }

  /**
   * Retries one failed account-generation placeholder (a thread is retried
   * whole) under a new request key. The retry's credit hold is taken up front
   * and the dispatch finishes in the background, like the original run.
   */
  @Post(':postId/generation-retries')
  @RequiredScopes(...API_KEY_POST_DRAFTING_SCOPES)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async retryAccountGeneration(
    @Req() request: Request,
    @Param('postId') postId: string,
    @Body() dto: RetryAccountGenerationDto,
    @CurrentUser() user: User,
  ): Promise<JsonApiSingleResponse> {
    const post = await this.postGenerationService.retryAccountContentGeneration(
      postId,
      dto.requestKey,
      user,
    );
    return serializeSingle(request, PostSerializer, post);
  }
}
