import { BetterAuthModule } from '@api/auth/better-auth/better-auth.module';
import { BillingAccountsModule } from '@api/collections/billing-accounts/billing-accounts.module';
import { CreditsModule } from '@api/collections/credits/credits.module';
import { MarketplaceCreditPurchaseService } from '@api/marketplace-integration/marketplace-credit-purchase.service';
import { MarketplaceIntegrationModule } from '@api/marketplace-integration/marketplace-integration.module';
import { MarketplacePurchaseController } from '@api/marketplace-integration/marketplace-purchase.controller';
import { MarketplacePurchaseRequestsService } from '@api/marketplace-integration/marketplace-purchase-requests.service';
import { NotificationsPublisherModule } from '@api/services/notifications/publisher/notifications-publisher.module';
import { ConfigModule } from '@libs/config/config.module';
import { LoggerModule } from '@libs/logger/logger.module';
import { Module } from '@nestjs/common';

/**
 * Paying for a marketplace listing with credits. Kept apart from
 * MarketplaceIntegrationModule because signing the service token needs
 * BetterAuthModule, and that module reaches back into
 * MarketplaceIntegrationModule through BrandsModule -> PromptsModule.
 */
@Module({
  controllers: [MarketplacePurchaseController],
  imports: [
    BetterAuthModule,
    BillingAccountsModule,
    ConfigModule,
    CreditsModule,
    LoggerModule,
    MarketplaceIntegrationModule,
    NotificationsPublisherModule,
  ],
  providers: [
    MarketplaceCreditPurchaseService,
    MarketplacePurchaseRequestsService,
  ],
})
export class MarketplaceCreditPurchaseModule {}
