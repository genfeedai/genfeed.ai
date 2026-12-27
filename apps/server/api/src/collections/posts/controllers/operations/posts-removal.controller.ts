import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { DeletePostDto } from '@api/collections/posts/dto/delete-post.dto';
import {
  type PostRemovalResult,
  PostRemovalService,
} from '@api/collections/posts/services/post-removal.service';
import { toWorkflowSchedulePrincipal } from '@api/collections/workflows/utils/workflow-schedule-actor.util';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { getIsSuperAdmin } from '@api/helpers/utils/auth/auth.util';
import { ApiKeyScope } from '@genfeedai/contracts';
import {
  Body,
  Controller,
  HttpException,
  HttpStatus,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';

@AutoSwagger()
@AssignedBrandsOnly('content')
@OrganizationModule('publishing')
@Controller('posts')
@UseGuards(RolesGuard)
export class PostsRemovalController {
  constructor(
    private readonly postRemovalService: PostRemovalService,
    private readonly brandAccess: BrandAccessService,
  ) {}

  /**
   * Delete a post from Genfeed, published ones included, with `includeMedia`
   * the Library media only it uses, and with `deleteOnPlatform` the post on its
   * social network first (X, Mastodon and Facebook Pages; refused elsewhere).
   * The response says what was deleted and reads it back. The web app, the MCP actions and the
   * CLI all call this route.
   */
  @Post(':postId/deletions')
  @RequiredScopes(ApiKeyScope.POSTS_SCHEDULE)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async deletePost(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('postId') postId: string,
    @Body() dto: DeletePostDto,
  ): Promise<PostRemovalResult> {
    const deleteOnPlatform = dto.deleteOnPlatform === true;
    const result = await this.postRemovalService.removePost({
      brandId: dto.brandId,
      deleteOnPlatform,
      distributionBrandIds:
        deleteOnPlatform && !getIsSuperAdmin(user, request)
          ? await this.brandAccess.distributionBrandIds(
              toWorkflowSchedulePrincipal(user),
            )
          : undefined,
      editor: { brandId: user.brandId, userId: user.userId },
      includeMedia: dto.includeMedia === true,
      organizationId: user.organizationId.toString(),
      postId,
    });
    if (!result) {
      throw new HttpException(
        { detail: 'Post not found', title: `Post ${postId} not found` },
        HttpStatus.NOT_FOUND,
      );
    }
    return result;
  }
}
