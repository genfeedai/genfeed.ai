import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { CreateTrackedLinkDto } from '@api/collections/tracked-links/dto/create-tracked-link.dto';
import { LinkResultsQueryDto } from '@api/collections/tracked-links/dto/link-results-query.dto';
import { TrackClickDto } from '@api/collections/tracked-links/dto/track-click.dto';
import { TrackedLinksQueryDto } from '@api/collections/tracked-links/dto/tracked-links-query.dto';
import { UpdateTrackedLinkDto } from '@api/collections/tracked-links/dto/update-tracked-link.dto';
import { LinkCardService } from '@api/collections/tracked-links/services/link-card.service';
import { LinkResultsService } from '@api/collections/tracked-links/services/link-results.service';
import { TrackedLinksService } from '@api/collections/tracked-links/services/tracked-links.service';
import {
  isCardCrawler,
  renderLinkCardPage,
} from '@api/collections/tracked-links/utils/link-card-page.util';
import { isCountableVisitor } from '@api/endpoints/public/services/public-views.service';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { ApiKeyScope } from '@genfeedai/contracts';
import type { LinkResults } from '@genfeedai/contracts/interfaces';
import { TrackedLinkSerializer } from '@genfeedai/serializers';
import { Public } from '@libs/decorators/public.decorator';
import { LoggerService } from '@libs/logger/logger.service';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type {
  Request as ExpressRequest,
  Response as ExpressResponse,
} from 'express';

@AutoSwagger()
@ApiTags('Tracking')
@Controller('tracking')
export class TrackedLinksController {
  constructor(
    private readonly trackedLinksService: TrackedLinksService,
    private readonly linkCardService: LinkCardService,
    private readonly linkResultsService: LinkResultsService,
  ) {}

  /**
   * Generate tracking link
   */
  @Post('links')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async generateLink(
    @Req() req: ExpressRequest,
    @Body() dto: CreateTrackedLinkDto,
    @CurrentUser() user: User,
  ) {
    const organization = user.organizationId;
    const data = await this.trackedLinksService.generateTrackingLink(
      dto,
      organization,
    );
    // Ready before the first crawler asks; the caller does not wait for it.
    void this.linkCardService.getCard(data);
    return serializeSingle(req, TrackedLinkSerializer, data);
  }

  /**
   * Get link by ID
   */
  @TenantReadPolicy('selected')
  @Get('links/:id')
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async getLink(
    @Req() req: ExpressRequest,
    @Param('id') linkId: string,
    @CurrentUser() user: User,
  ) {
    const readScope = resolveTenantReadScope(user);
    const organization = readScope.organizationId;
    const data = await this.trackedLinksService.getById(linkId, organization);
    return serializeSingle(req, TrackedLinkSerializer, data);
  }

  /**
   * Get links (by content or organization)
   */
  @TenantReadPolicy('selected')
  @Get('links')
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async getLinks(
    @Req() req: ExpressRequest,
    @Query() query: TrackedLinksQueryDto,
    @CurrentUser() user: User,
  ) {
    const readScope = resolveTenantReadScope(user);
    const organization = readScope.organizationId;
    const paging = { limit: query.limit, page: query.page };

    const result = query.contentId
      ? await this.trackedLinksService.listContentLinks(
          query.contentId,
          organization,
          paging,
        )
      : await this.trackedLinksService.listOrganizationLinks(
          organization,
          {
            brandId: query.brandId,
            campaignName: query.campaignName,
            platform: query.platform,
            postId: query.postId,
          },
          paging,
        );
    return serializeCollection(req, TrackedLinkSerializer, result);
  }

  /**
   * Clicks over a period: totals, timeline, referrers, platforms, posts and
   * campaigns
   */
  @TenantReadPolicy('selected')
  @Get('results')
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async getResults(
    @Query() query: LinkResultsQueryDto,
    @CurrentUser() user: User,
  ): Promise<LinkResults> {
    const { organizationId } = resolveTenantReadScope(user);
    return await this.linkResultsService.getResults(organizationId, query);
  }

  /**
   * Get link performance
   */
  @TenantReadPolicy('selected')
  @Get('links/:id/performance')
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async getLinkPerformance(
    @Param('id') linkId: string,
    @CurrentUser() user: User,
  ) {
    const readScope = resolveTenantReadScope(user);
    const organization = readScope.organizationId;
    return await this.trackedLinksService.getLinkPerformance(
      linkId,
      organization,
    );
  }

  /**
   * Get content CTA stats
   */
  @TenantReadPolicy('selected')
  @Get('content/:contentId/cta-stats')
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async getContentCTAStats(
    @Param('contentId') contentId: string,
    @CurrentUser() user: User,
  ) {
    const readScope = resolveTenantReadScope(user);
    const organization = readScope.organizationId;
    return await this.trackedLinksService.getContentCTAStats(
      contentId,
      organization,
    );
  }

  /**
   * Update link
   */
  @Patch('links/:id')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async updateLink(
    @Req() req: ExpressRequest,
    @Param('id') linkId: string,
    @Body() updates: UpdateTrackedLinkDto,
    @CurrentUser() user: User,
  ) {
    const organization = user.organizationId;
    const data = await this.trackedLinksService.update(
      linkId,
      organization,
      updates,
    );
    return serializeSingle(req, TrackedLinkSerializer, data);
  }

  /**
   * Delete link
   */
  @Delete('links/:id')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async deleteLink(@Param('id') linkId: string, @CurrentUser() user: User) {
    const organization = user.organizationId;
    await this.trackedLinksService.delete(linkId, organization);
    return { success: true };
  }

  /**
   * Track click (PUBLIC - no auth required)
   */
  @Public()
  @Post('clicks')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async trackClick(@Body() dto: TrackClickDto, @Req() req: ExpressRequest) {
    await this.trackedLinksService.trackClick(dto, {
      headers: req.headers,
      ip: req.ip,
    });
    return { success: true };
  }
}

/**
 * Redirect Controller (separate route for short links)
 */
@AutoSwagger()
@ApiTags('Redirect')
@Controller('l')
export class RedirectController {
  constructor(
    private readonly trackedLinksService: TrackedLinksService,
    private readonly linkCardService: LinkCardService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Redirect short link (PUBLIC - no auth required). People are counted and
   * redirected; a social card crawler gets the destination's card; any other
   * bot and a HEAD probe are redirected without being counted.
   */
  @Public()
  @Get(':shortCode')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async redirect(
    @Param('shortCode') shortCode: string,
    @Req() req: ExpressRequest,
    @Res() res: ExpressResponse,
  ) {
    const link = await this.trackedLinksService.getByShortCode(shortCode);

    if (!link) {
      return res.status(404).send('Link not found');
    }

    if (link.expiresAt && link.expiresAt < new Date()) {
      return res.status(410).send('Link expired');
    }

    const userAgent = req.get('user-agent');

    if (isCardCrawler(userAgent)) {
      const card = await this.linkCardService.getCard(link);
      if (card) {
        return res
          .status(200)
          .set({
            'Cache-Control': 'no-store',
            'Content-Type': 'text/html; charset=utf-8',
            Vary: 'User-Agent',
          })
          .send(
            renderLinkCardPage(
              { ...card, title: link.title || card.title },
              link,
            ),
          );
      }
    } else if (
      req.method !== 'HEAD' &&
      isCountableVisitor({ ip: req.ip ?? '', userAgent: userAgent ?? '' })
    ) {
      this.recordClick(link.id, shortCode, req);
    }

    return res.redirect(302, link.originalUrl);
  }

  /** The visitor is redirected at once; a failed count only reaches the log. */
  private recordClick(
    linkId: string,
    shortCode: string,
    req: ExpressRequest,
  ): void {
    this.trackedLinksService
      .trackClick(
        {
          gaClientId: req.get('x-ga-client-id'),
          linkId,
          sessionId: req.get('x-session-id'),
        },
        { headers: req.headers, ip: req.ip },
      )
      .catch((error) => {
        this.logger.error('Click tracking failed', error, {
          linkId,
          shortCode,
        });
      });
  }
}
