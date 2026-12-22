import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { TrackSubscriptionDto } from '@api/collections/subscription-attributions/dto/track-subscription.dto';
import { SubscriptionAttributionsService } from '@api/collections/subscription-attributions/services/subscription-attributions.service';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { ApiKeyScope, Timeframe } from '@genfeedai/contracts';
import { SubscriptionAttributionSerializer } from '@genfeedai/serializers';
import { Body, Controller, Get, Param, Post, Query, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

@AutoSwagger()
@ApiTags('Analytics')
@Controller('analytics')
export class SubscriptionAttributionsController {
  constructor(
    private readonly subscriptionAttributionsService: SubscriptionAttributionsService,
  ) {}

  /**
   * Track subscription attribution
   */
  @Post('subscription-attribution')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async trackSubscription(
    @Req() req: Request,
    @Body() dto: TrackSubscriptionDto,
    @CurrentUser() user: User,
  ) {
    const data = await this.subscriptionAttributionsService.trackSubscription(
      dto,
      user.organizationId,
    );
    return serializeSingle(req, SubscriptionAttributionSerializer, data);
  }

  /**
   * Get subscription stats for content
   */
  @AssignedBrandsOnly()
  @Get('content/:contentId/subscription-stats')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async getContentSubscriptionStats(
    @Param('contentId') contentId: string,
    @CurrentUser() user: User,
  ) {
    return await this.subscriptionAttributionsService.getContentSubscriptionStats(
      contentId,
      user.organizationId,
    );
  }

  /**
   * Get top content by subscriptions
   */
  @AssignedBrandsOnly()
  @Get('top-content-by-subscriptions')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async getTopContent(
    @Query('limit') limit: string | undefined,
    @Query('period') period:
      | Timeframe.D7
      | Timeframe.D30
      | Timeframe.D90
      | undefined,
    @CurrentUser() user: User,
  ) {
    return await this.subscriptionAttributionsService.getTopContentBySubscriptions(
      {
        limit: limit ? parseInt(limit, 10) : 10,
        organizationId: user.organizationId,
        period: period || Timeframe.D30,
      },
    );
  }
}
