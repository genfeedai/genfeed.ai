import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { TrendCoverService } from '@api/collections/trends/services/modules/trend-cover.service';
import { TrendPlaybackService } from '@api/collections/trends/services/modules/trend-playback.service';
import { TrendsService } from '@api/collections/trends/services/trends.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { getIsSuperAdmin } from '@api/helpers/utils/auth/auth.util';
import {
  GetTrendingHashtagsDto,
  GetTrendingSoundsDto,
  GetViralVideosDto,
} from '@api/services/integrations/apify/dto/apify-trend.dto';
import { Timeframe } from '@genfeedai/contracts';
import { areDerivedMetricsPermitted } from '@genfeedai/contracts/analytics';
import {
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseInterceptors,
} from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';

@AutoSwagger()
@OrganizationModule('discovery')
@Controller('trends')
@UseInterceptors(CreditsInterceptor)
export class TrendsAnalyticsController {
  constructor(
    private readonly trendsService: TrendsService,
    private readonly trendPlaybackService: TrendPlaybackService,
    private readonly trendCoverService: TrendCoverService,
  ) {}

  @TenantReadPolicy('selected')
  @Get('videos')
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @ApiOperation({
    operationId: 'TrendsController.getViralVideos',
    summary: 'getViralVideos',
  })
  async getViralVideos(
    @Query() query: GetViralVideosDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const { organizationId, brandId } = this.resolveBrandScope(query, user);
    const videos =
      query.relevance === 'market'
        ? await this.trendsService.getViralVideos({
            limit: query.limit,
            platform: query.platform,
            timeframe: query.timeframe,
          })
        : await this.trendsService.getBrandViralVideos(
            organizationId,
            brandId ?? '',
            {
              limit: query.limit,
              platform: query.platform,
              timeframe: query.timeframe,
            },
          );

    const scored = videos.filter((video) =>
      areDerivedMetricsPermitted(video.platform),
    );

    return {
      summary: {
        avgViralScore:
          scored.length > 0
            ? Math.round(
                scored.reduce(
                  (sum, video) => sum + this.toSafeNumber(video.viralScore),
                  0,
                ) / scored.length,
              )
            : 0,
        platforms: [...new Set(videos.map((video) => video.platform))],
        totalVideos: videos.length,
      },
      videos,
    };
  }

  @Post('videos/:id/playback')
  @ApiKeyReadAccess()
  @HttpCode(HttpStatus.OK)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @ApiOperation({
    operationId: 'TrendsController.getVideoPlayback',
    summary: 'getVideoPlayback',
  })
  getVideoPlayback(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.trendPlaybackService.getPlayback(id, user);
  }

  @Post('references/:id/playback')
  @ApiKeyReadAccess()
  @HttpCode(HttpStatus.OK)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @ApiOperation({
    operationId: 'TrendsController.getReferencePlayback',
    summary: 'getReferencePlayback',
  })
  getReferencePlayback(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.trendPlaybackService.getReferencePlayback(id, user);
  }

  @Post('source-posts/:id/playback')
  @ApiKeyReadAccess()
  @HttpCode(HttpStatus.OK)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @ApiOperation({
    operationId: 'TrendsController.getSourcePostPlayback',
    summary: 'getSourcePostPlayback',
  })
  getSourcePostPlayback(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.trendPlaybackService.getSourcePostPlayback(id, user);
  }

  @Post('videos/:id/cover')
  @ApiKeyReadAccess()
  @HttpCode(HttpStatus.OK)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @ApiOperation({
    operationId: 'TrendsController.getVideoCover',
    summary: 'getVideoCover',
  })
  getVideoCover(@Param('id') id: string) {
    return this.trendCoverService.getVideoCover(id);
  }

  @Post('references/:id/cover')
  @ApiKeyReadAccess()
  @HttpCode(HttpStatus.OK)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @ApiOperation({
    operationId: 'TrendsController.getReferenceCover',
    summary: 'getReferenceCover',
  })
  getReferenceCover(@Param('id') id: string) {
    return this.trendCoverService.getReferenceCover(id);
  }

  @Post('source-posts/:id/cover')
  @ApiKeyReadAccess()
  @HttpCode(HttpStatus.OK)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @ApiOperation({
    operationId: 'TrendsController.getSourcePostCover',
    summary: 'getSourcePostCover',
  })
  getSourcePostCover(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.trendCoverService.getSourcePostCover(id, user);
  }

  @Get('leaderboard')
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @ApiOperation({
    operationId: 'TrendsController.getViralLeaderboard',
    summary: 'getViralLeaderboard',
  })
  async getViralLeaderboard(
    @Query('timeframe') timeframe?:
      | Timeframe.H24
      | Timeframe.H72
      | Timeframe.D7,
    @Query('limit') limit?: number,
  ) {
    const videos = await this.trendsService.getViralLeaderboard({
      limit: limit || 20,
      timeframe: timeframe || Timeframe.H24,
    });

    return {
      leaderboard: videos,
      timeframe: timeframe || Timeframe.H24,
      totalVideos: videos.length,
    };
  }

  @TenantReadPolicy('selected')
  @Get('hashtags')
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @ApiOperation({
    operationId: 'TrendsController.getTrendingHashtags',
    summary: 'getTrendingHashtags',
  })
  async getTrendingHashtags(
    @Query() query: GetTrendingHashtagsDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const { organizationId, brandId } = this.resolveBrandScope(query, user);
    const options = {
      limit: query.limit,
      platform: query.platform,
      timeframe: query.timeframe,
    };
    const hashtags =
      query.relevance === 'market'
        ? await this.trendsService.getTrendingHashtags(options)
        : await this.trendsService.getBrandTrendingHashtags(
            organizationId,
            brandId ?? '',
            options,
          );

    return {
      hashtags,
      summary: {
        avgViralityScore:
          hashtags.length > 0
            ? Math.round(
                hashtags.reduce(
                  (sum, hashtag) =>
                    sum + this.toSafeNumber(hashtag.viralityScore),
                  0,
                ) / hashtags.length,
              )
            : 0,
        platforms: [...new Set(hashtags.map((hashtag) => hashtag.platform))],
        totalHashtags: hashtags.length,
      },
    };
  }

  @TenantReadPolicy('selected')
  @Get('sounds')
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @ApiOperation({
    operationId: 'TrendsController.getTrendingSounds',
    summary: 'getTrendingSounds',
  })
  async getTrendingSounds(
    @Query() query: GetTrendingSoundsDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const { organizationId, brandId } = this.resolveBrandScope(query, user);
    const options = {
      limit: query.limit,
      platform: query.platform,
      timeframe: query.timeframe,
    };
    const sounds =
      query.relevance === 'market'
        ? await this.trendsService.getTrendingSounds(options)
        : await this.trendsService.getBrandTrendingSounds(
            organizationId,
            brandId ?? '',
            options,
          );

    return {
      sounds,
      summary: {
        avgViralityScore:
          sounds.length > 0
            ? Math.round(
                sounds.reduce(
                  (sum, sound) => sum + this.toSafeNumber(sound.viralityScore),
                  0,
                ) / sounds.length,
              )
            : 0,
        totalSounds: sounds.length,
        totalUsage: sounds.reduce(
          (sum, sound) => sum + this.toSafeNumber(sound.usageCount),
          0,
        ),
      },
    };
  }

  private resolveBrandScope(query: GetViralVideosDto, user: AuthenticatedUser) {
    const readScope = resolveTenantReadScope(user);
    const brandId = query.brandId || readScope.brandId;
    if (
      query.relevance !== 'market' &&
      !getIsSuperAdmin(user) &&
      (!user.brandId || brandId !== user.brandId)
    ) {
      throw new ForbiddenException(
        'Select an authorized brand before reading its trends.',
      );
    }
    if (query.relevance !== 'market')
      void this.trendsService.noteBrandRead(readScope.organizationId, brandId);
    return { organizationId: readScope.organizationId, brandId };
  }

  private toSafeNumber(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : 0;
  }
}
