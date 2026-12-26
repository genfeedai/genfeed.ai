import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { brandRestrictionWhere } from '@api/helpers/utils/auth/api-key-brand-restriction.util';
import type { AgentContentMentionsResponse } from '@genfeedai/contracts/interfaces';
import {
  BadRequestException,
  Controller,
  Get,
  Query,
  UseGuards,
} from '@nestjs/common';

@AutoSwagger()
@AssignedBrandsOnly()
@Controller('content')
@UseGuards(RolesGuard)
export class ContentMentionsController {
  constructor(private readonly postsService: PostsService) {}

  @TenantReadPolicy('selected')
  @Get('mentions')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async getMentions(
    @CurrentUser() user: User,
    @Query('brandId') brandIdParam?: unknown,
  ): Promise<AgentContentMentionsResponse> {
    const readScope = resolveTenantReadScope(user);
    if (!user.organizationId) {
      throw new BadRequestException({
        detail: 'Organization not found in metadata',
        title: 'Bad Request',
      });
    }

    const mentions = await this.postsService.listContentMentions(
      readScope.organizationId,
      parseOptionalBrandId(brandIdParam) ?? brandRestrictionWhere(user).brandId,
    );

    return { mentions };
  }
}

function parseOptionalBrandId(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value === 'string') return value;
  throw new BadRequestException({
    detail: 'brandId must be a single string',
    title: 'Bad Request',
  });
}
