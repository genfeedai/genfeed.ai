/**
 * Subscription Attributions Module
 * Subscription attribution: track which content led to subscriptions, Stripe
 * integration, conversion analytics, and revenue attribution.
 *
 * The shared `SUBSCRIPTION_ATTRIBUTIONS_SERVICE` binding follows the
 * runtime gate in `@api/common/subscriptions/billing.providers`.
 */
import { SubscriptionAttributionsService } from '@api/collections/subscription-attributions/services/subscription-attributions.service';
import { subscriptionAttributionsServiceProvider } from '@api/common/subscriptions/billing.providers';
import { SUBSCRIPTION_ATTRIBUTIONS_SERVICE } from '@genfeedai/contracts/interfaces/billing';
import { Module } from '@nestjs/common';

@Module({
  exports: [SubscriptionAttributionsService, SUBSCRIPTION_ATTRIBUTIONS_SERVICE],
  imports: [],
  providers: [
    SubscriptionAttributionsService,
    subscriptionAttributionsServiceProvider(),
  ],
})
export class SubscriptionAttributionsModule {}
