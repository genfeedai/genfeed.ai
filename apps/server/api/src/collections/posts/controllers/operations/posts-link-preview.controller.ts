import { LinkPreviewQueryDto } from '@api/collections/posts/dto/link-preview-query.dto';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { API_KEY_POST_READ_SCOPES } from '@api/helpers/utils/auth/api-key-publishing-scope.util';
import {
  RateLimit,
  RateLimitPresets,
} from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { resolveLinkPreview } from '@api/shared/utils/link-preview/link-preview.util';
import type { LinkPreviewResponse } from '@genfeedai/contracts/interfaces';
import { Controller, Get, Query, UseGuards } from '@nestjs/common';

/** Reads the card a link shares, so the composer preview shows the real one. */
@WithoutBrandLimit('no-record')
@AutoSwagger()
@OrganizationModule('publishing')
@Controller('posts')
@UseGuards(RolesGuard)
export class PostsLinkPreviewController {
  @RateLimit(RateLimitPresets.standard)
  @Get('link-preview')
  @RequiredScopes(...API_KEY_POST_READ_SCOPES)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async getLinkPreview(
    @Query() query: LinkPreviewQueryDto,
  ): Promise<LinkPreviewResponse> {
    return { preview: await resolveLinkPreview(query.url) };
  }
}
