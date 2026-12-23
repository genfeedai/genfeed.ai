import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { EditPostOnPlatformDto } from '@api/collections/posts/dto/edit-post-on-platform.dto';
import { PostPlatformEditService } from '@api/collections/posts/services/post-platform-edit.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { assertApiKeyPublishingScope } from '@api/helpers/utils/auth/api-key-publishing-scope.util';
import { ApiKeyScope } from '@genfeedai/contracts';
import type { PostPlatformEditResult } from '@genfeedai/contracts/interfaces';
import { Body, Controller, Param, Post, UseGuards } from '@nestjs/common';

@AutoSwagger()
@OrganizationModule('publishing')
@Controller('posts')
@UseGuards(RolesGuard)
export class PostsPlatformEditController {
  constructor(
    private readonly postPlatformEditService: PostPlatformEditService,
  ) {}

  /**
   * Edit a published post on its social network, then store the same text in
   * Genfeed. Refused with a 400 on a network that offers no edit call, and
   * nothing changes when the network refuses. When `localOnly` is true, updates
   * only Genfeed's stored copy so it matches a manual edit made on the network.
   */
  @Post(':postId/platform-edits')
  @AssignedBrandsOnly()
  @RequiredScopes(ApiKeyScope.POSTS_SCHEDULE)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async editPostOnPlatform(
    @CurrentUser() user: User,
    @Param('postId') postId: string,
    @Body() dto: EditPostOnPlatformDto,
  ): Promise<PostPlatformEditResult> {
    assertApiKeyPublishingScope(user, 'schedule');
    return this.postPlatformEditService.editPost({
      brandId: dto.brandId,
      description: dto.description,
      label: dto.label,
      localOnly: dto.localOnly === true,
      organizationId: user.organizationId.toString(),
      postId,
    });
  }
}
