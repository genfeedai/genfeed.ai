import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { MarketplaceInstallDto } from '@api/marketplace-integration/marketplace-install.dto';
import { MarketplaceInstallService } from '@api/marketplace-integration/marketplace-install.service';
import { ApiKeyScope } from '@genfeedai/contracts';
import { Body, Controller, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';

const BEARER_PATTERN = /^Bearer (\S+)$/i;

@AutoSwagger()
@AssignedBrandsOnly('content')
@Controller('marketplace-installs')
export class MarketplaceInstallController {
  constructor(
    private readonly marketplaceInstallService: MarketplaceInstallService,
  ) {}

  /**
   * Add an item from the caller's marketplace library to their workspace.
   * The caller's own bearer token is relayed to the marketplace, which
   * verifies it and the purchase before returning the payload.
   */
  @Post(':listingId')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async install(
    @Param('listingId') listingId: string,
    @Body() body: MarketplaceInstallDto,
    @CurrentUser() user: User,
    @Req() request: Request,
  ) {
    const buyerToken =
      request.headers.authorization?.match(BEARER_PATTERN)?.[1];

    const result = await this.marketplaceInstallService.installToWorkspace(
      listingId,
      {
        apiKeyId: user.apiKeyId,
        isApiKey: user.isApiKey,
        organizationId: user.organizationId,
        scopes: user.scopes,
        userId: user.userId ?? user.id,
      },
      buyerToken,
      body.brandId,
    );

    return { data: result };
  }
}
