import { ContentPreviewsService } from '@api/collections/content-previews/services/content-previews.service';
import { isAutomatedVisitor } from '@api/collections/content-previews/services/preview-visitor.util';
import { ProfileClaimService } from '@api/endpoints/admin/warmup-accounts/profile-claim.service';
import { SkipRoles } from '@api/helpers/decorators/roles/roles.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import type { JsonApiSingleResponse } from '@genfeedai/contracts/interfaces';
import { PublicContentPreviewSerializer } from '@genfeedai/serializers';
import { Public } from '@libs/decorators/public.decorator';
import {
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';

/**
 * The private link to a prepared profile, logged out. The token is the only
 * credential: an unknown, expired, revoked, archived or claimed one answers the
 * same 404 on every route. Reading never claims and never counts; the page
 * posts a view from the reader's browser.
 */
@AutoSwagger()
@Public()
@Controller('public/previews')
export class PublicPreviewsController {
  constructor(
    private readonly previews: ContentPreviewsService,
    private readonly profileClaims: ProfileClaimService,
  ) {}

  @Get(':token')
  @Header('Cache-Control', 'no-store')
  @Header('Referrer-Policy', 'no-referrer')
  @Header('X-Robots-Tag', 'noindex, nofollow, noarchive')
  @RateLimit({
    countsWebsiteVisitor: true,
    limit: 60,
    scope: 'ip',
    windowMs: 60_000,
  })
  async read(
    @Req() request: Request,
    @Param('token') token: string,
  ): Promise<JsonApiSingleResponse> {
    const open = await this.previews.resolveOpen(token);
    const [content, isClaimable] = await Promise.all([
      this.previews.project(open),
      this.profileClaims.isAccountClaimable(open.account),
    ]);
    return serializeSingle(request, PublicContentPreviewSerializer, {
      ...content,
      isClaimable,
    });
  }

  @Post(':token/views')
  @SkipRoles()
  @HttpCode(HttpStatus.NO_CONTENT)
  @Header('Cache-Control', 'no-store')
  @RateLimit({ limit: 30, scope: 'ip', windowMs: 60_000 })
  async view(
    @Req() request: Request,
    @Param('token') token: string,
  ): Promise<void> {
    const open = await this.previews.resolveOpen(token);
    if (isAutomatedVisitor(request.headers['user-agent'])) return;
    await this.previews.recordView(open);
  }

  /** The same claim as "Claim this profile" on a public profile. */
  @Post(':token/claim')
  @SkipRoles()
  @HttpCode(HttpStatus.NO_CONTENT)
  @Header('Cache-Control', 'no-store')
  @RateLimit({ limit: 5, scope: 'ip', windowMs: 60_000 })
  async claim(
    @Req() request: Request,
    @Param('token') token: string,
  ): Promise<void> {
    const open = await this.previews.resolveOpen(token);
    if (!isAutomatedVisitor(request.headers['user-agent']))
      await this.previews.recordClaimClick(open);
    await this.profileClaims.claim(open.account);
  }
}
