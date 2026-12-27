import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { extractRequestContext } from '@api/helpers/utils/auth/auth.util';
import {
  MarketplaceCreditPurchaseDto,
  MarketplaceDecisionDto,
  MarketplaceRequestDto,
} from '@api/marketplace-integration/marketplace-credit-purchase.dto';
import { MarketplaceCreditPurchaseService } from '@api/marketplace-integration/marketplace-credit-purchase.service';
import { MarketplacePurchaseRequestsService } from '@api/marketplace-integration/marketplace-purchase-requests.service';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { ApiKeyScope, MemberRole } from '@genfeedai/contracts';
import type { IMarketplaceCreditPurchaseResult } from '@genfeedai/contracts/interfaces/billing';
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';

@AutoSwagger()
@UseGuards(RolesGuard)
@AssignedBrandsOnly('content')
@Controller('marketplace-purchases')
export class MarketplacePurchaseController {
  constructor(
    private readonly requests: MarketplacePurchaseRequestsService,
    private readonly marketplaceCreditPurchaseService: MarketplaceCreditPurchaseService,
  ) {}

  // The shop pins the organization shown in the dialog in case another tab switches it.
  private actor(user: User, expected?: string) {
    const actor = extractRequestContext(user);
    if (expected !== undefined && actor.organizationId !== expected) {
      throw new ForbiddenException('Workspace changed. Reopen this item.');
    }
    return actor;
  }

  @Get(':listingId/access')
  @RequiredScopes(ApiKeyScope.ADMIN)
  access(
    @Param('listingId') listingId: string,
    @CurrentUser() user: User,
    @Query('organizationId') organizationId: string,
  ) {
    return this.requests.access(this.actor(user, organizationId), listingId);
  }

  @Post(':listingId/requests')
  @RolesDecorator(
    MemberRole.OWNER,
    MemberRole.ADMIN,
    MemberRole.CREATOR,
    MemberRole.USER,
  )
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 10, scope: 'user', windowMs: 60_000 })
  ask(
    @Param('listingId') listingId: string,
    @Body() body: MarketplaceRequestDto,
    @CurrentUser() user: User,
    @Query('organizationId') organizationId: string,
  ) {
    return this.requests.ask(
      this.actor(user, organizationId),
      listingId,
      body.creditPrice,
    );
  }

  @Post('requests/:id/cancel')
  @RolesDecorator(
    MemberRole.OWNER,
    MemberRole.ADMIN,
    MemberRole.CREATOR,
    MemberRole.USER,
  )
  @RequiredScopes(ApiKeyScope.ADMIN)
  cancel(
    @Param('id') id: string,
    @CurrentUser() user: User,
    @Query('organizationId') organizationId: string,
  ) {
    return this.requests.cancel(this.actor(user, organizationId), id);
  }

  @Post('requests/:id/decision')
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 10, scope: 'user', windowMs: 60_000 })
  decide(
    @Param('id') id: string,
    @Body() body: MarketplaceDecisionDto,
    @CurrentUser() user: User,
    @Query('organizationId') organizationId: string,
  ) {
    return this.requests.decide(
      this.actor(user, organizationId),
      id,
      body.decision,
    );
  }

  /** Pay for a listing with the signed-in buyer's organization credits. */
  @Post(':listingId/credits')
  @RolesDecorator(
    MemberRole.OWNER,
    MemberRole.ADMIN,
    MemberRole.CREATOR,
    MemberRole.USER,
  )
  // Spends the organization's credits: a person's session, or an admin key.
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RateLimit({ limit: 10, scope: 'user', windowMs: 60_000 })
  async payWithCredits(
    @Param('listingId') listingId: string,
    @Body() body: MarketplaceCreditPurchaseDto,
    @CurrentUser() user: User,
    @Query('organizationId') expectedOrganizationId?: string,
  ): Promise<IMarketplaceCreditPurchaseResult> {
    const { organizationId, userId } = this.actor(user, expectedOrganizationId);
    return this.marketplaceCreditPurchaseService.payWithCredits({
      idempotencyKey: body.idempotencyKey,
      listingId,
      organizationId,
      userId,
    });
  }
}
