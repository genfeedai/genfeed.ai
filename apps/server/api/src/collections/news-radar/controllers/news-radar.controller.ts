import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import type { NewsTimeframe } from '@api/collections/news-radar/interfaces/news-radar.interfaces';
import { NewsRadarService } from '@api/collections/news-radar/services/news-radar.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { Timeframe } from '@genfeedai/contracts';
import type { INewsRadar } from '@genfeedai/contracts/interfaces';
import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';

@AutoSwagger()
@OrganizationModule('discovery')
@AssignedBrandsOnly('content')
@Controller('news')
export class NewsRadarController {
  constructor(private readonly newsRadarService: NewsRadarService) {}

  @TenantReadPolicy('selected')
  @Get()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @ApiOperation({
    operationId: 'NewsRadarController.getNewsRadar',
    summary: "List the news ranked on the selected brand's niche",
  })
  getNewsRadar(
    @CurrentUser() user: User,
    @Query('timeframe') timeframe?: NewsTimeframe,
  ): Promise<INewsRadar> {
    if (
      timeframe &&
      ![Timeframe.H24, Timeframe.H72, Timeframe.D7].includes(timeframe)
    )
      throw new BadRequestException('Invalid timeframe filter.');
    const { brandId, organizationId } = resolveTenantReadScope(user);
    if (!brandId)
      throw new BadRequestException('Choose a brand to read its news.');
    return this.newsRadarService.read({
      brandId,
      includeBuiltInFeeds: true,
      organizationId,
      timeframe,
    });
  }
}
