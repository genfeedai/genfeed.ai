import { PostAnalyticsCollectionStateService } from '@api/analytics/services/post-analytics-collection-state.service';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { AnswerLiveCheckDto } from '@api/collections/posts/dto/answer-live-check.dto';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { assertApiKeyPublishingScope } from '@api/helpers/utils/auth/api-key-publishing-scope.util';
import { ApiKeyScope, MemberRole } from '@genfeedai/contracts';
import {
  Body,
  ConflictException,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';

@AutoSwagger()
@OrganizationModule('publishing')
@Controller('posts')
@UseGuards(RolesGuard)
export class PostsLiveCheckController {
  constructor(
    private readonly collectionState: PostAnalyticsCollectionStateService,
  ) {}

  /**
   * Record whether a post Genfeed could not read ten times in a row is still on
   * its network. Nothing is sent to the network.
   */
  @Post(':postId/live-checks')
  @HttpCode(HttpStatus.NO_CONTENT)
  // It can take a post off the public pages, so read-only members (analytics, support) are refused.
  @RolesDecorator(
    MemberRole.OWNER,
    MemberRole.ADMIN,
    MemberRole.CREATOR,
    MemberRole.USER,
  )
  @AssignedBrandsOnly()
  @RequiredScopes(ApiKeyScope.POSTS_SCHEDULE)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async answerLiveCheck(
    @CurrentUser() user: User,
    @Param('postId') postId: string,
    @Body() dto: AnswerLiveCheckDto,
  ): Promise<void> {
    assertApiKeyPublishingScope(user, 'schedule');
    const isRecorded = await this.collectionState.answerLiveCheck({
      isLive: dto.isLive,
      organizationId: user.organizationId.toString(),
      postId,
    });
    if (!isRecorded) {
      throw new ConflictException(
        'This post is not waiting for an answer. Reload the page to see where it stands.',
      );
    }
  }
}
