import { UsersService } from '@api/collections/users/services/users.service';
import { StripeSubscriptionCreditReconcilerService } from '@api/endpoints/webhooks/stripe/handlers/stripe-subscription-credit-reconciler.service';
import { StripeWebhookSupportService } from '@api/endpoints/webhooks/stripe/handlers/stripe-webhook-support.service';
import { StripeWebhookBillingError } from '@api/endpoints/webhooks/stripe/stripe-webhook-billing.error';
import {
  StripeWebhookBillingService,
  type StripeWebhookSubscriptionPatch,
  stripeWebhookPeriod,
} from '@api/endpoints/webhooks/stripe/stripe-webhook-billing.service';
import type { StripeSubscription } from '@api/services/integrations/stripe/services/stripe.service';
import { LifecycleEmailService } from '@api/services/lifecycle-emails/lifecycle-email.service';
import { isCloudDeployment } from '@genfeedai/config';
import {
  formatEnumLabel,
  SubscriptionStatus,
  SubscriptionTier,
  toPrismaSubscriptionStatus,
} from '@genfeedai/contracts';
import {
  type ISubscriptionOssReadModel,
  type ISubscriptionsService,
  SUBSCRIPTIONS_SERVICE,
} from '@genfeedai/contracts/interfaces/billing';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Inject, Injectable } from '@nestjs/common';

/**
 * Tier named by a signed `genfeed_software_tier` price metadata value. Only
 * the self-serve tiers can be negotiated this way; anything else is ignored.
 */
function resolveNegotiatedTier(
  negotiatedTier: string | undefined,
): SubscriptionTier | null {
  if (negotiatedTier === 'scale') return SubscriptionTier.SCALE;
  if (negotiatedTier === 'team') return SubscriptionTier.TEAM;
  if (negotiatedTier === 'pro') return SubscriptionTier.PRO;
  if (negotiatedTier === 'creator') return SubscriptionTier.CREATOR;
  return null;
}

/** Handles customer.subscription.* Stripe webhook events. */
@Traced()
@Injectable()
export class StripeSubscriptionWebhookHandler {
  constructor(
    private readonly loggerService: LoggerService,

    @Inject(SUBSCRIPTIONS_SERVICE)
    private readonly subscriptionsService: ISubscriptionsService,
    private readonly usersService: UsersService,
    private readonly supportService: StripeWebhookSupportService,
    private readonly lifecycleEmailService: LifecycleEmailService,
    private readonly creditReconciler: StripeSubscriptionCreditReconcilerService,
    private readonly billingService: StripeWebhookBillingService,
  ) {}

  async handleSubscriptionCreated(
    subscription: StripeSubscription,
    url: string,
  ): Promise<void> {
    if (subscription.metadata?.billing_scope === 'service') return;
    try {
      const identity = await this.billingService.resolve({
        customer: subscription.customer,
        stripeSubscriptionId: subscription.id,
        metadata: subscription.metadata,
      });
      const existingSubscription = identity.subscription;
      const organizationId = existingSubscription.organizationId;
      const subscriptionData = this.buildSubscriptionCreatePatch(subscription);
      const stripePriceId = subscriptionData.stripePriceId as string;
      const updatedSubscription = await this.billingService.persist(
        identity,
        subscriptionData,
      );

      await this.subscriptionsService.syncSubscriptionState(
        updatedSubscription,
        subscription.id,
        this.supportService.softwareItem(subscription)?.price.id,
        subscription.status,
      );

      const tier =
        this.supportService.resolveTierFromPriceId(stripePriceId) ??
        resolveNegotiatedTier(
          this.supportService.softwareItem(subscription)?.price.metadata
            ?.genfeed_software_tier,
        );
      if (tier) {
        if (organizationId) {
          await this.supportService.updateOrganizationTierAndModels(
            organizationId,
            tier,
            url,
          );
        }

        // Sync tier to DB
        await this.subscriptionsService.syncSubscriptionState(
          updatedSubscription,
          subscription.id,
          this.supportService.softwareItem(subscription)?.price.id,
          subscription.status,
          tier,
        );
      }

      await this.creditReconciler.reconcile({
        billingAccountId: identity.billingAccountId,
        billingReason: 'subscription_create',
        ...(subscriptionData.currentPeriodEnd
          ? { periodEnd: subscriptionData.currentPeriodEnd }
          : {}),
        ...(subscriptionData.currentPeriodStart
          ? { periodStart: subscriptionData.currentPeriodStart }
          : {}),
        ...(subscriptionData.currentPeriodStart &&
        subscriptionData.currentPeriodEnd
          ? {
              servicePeriod: {
                end: subscriptionData.currentPeriodEnd,
                start: subscriptionData.currentPeriodStart,
              },
            }
          : {}),
        stripeSubscriptionId: subscription.id,
        subscription: {
          ...existingSubscription,
          ...(updatedSubscription ?? {}),
          plan: subscriptionData.plan,
          stripePriceId,
        },
        subscriptionStatus: subscription.status,
        trigger: 'customer.subscription.created',
        url,
      });

      if (organizationId) {
        await this.supportService.notifyOperatorOfBillingEvent({
          kind: 'subscription_created',
          organizationId,
          planLabel: tier ? (formatEnumLabel(tier) ?? undefined) : undefined,
          stripeObjectId: subscription.id,
        });
      }

      this.loggerService.log(`${url} subscription created successfully`, {
        organizationId,
        status: subscription.status,
        stripeSubscriptionId: subscription.id,
      });
    } catch (error: unknown) {
      if (!(error instanceof StripeWebhookBillingError)) {
        this.loggerService.error(
          `${url} failed to handle subscription created`,
          { category: 'reconciliation_failed' },
        );
      }
      throw error;
    }
  }

  /** Build the DB patch for a newly created Stripe subscription. */
  private buildSubscriptionCreatePatch(
    subscription: StripeSubscription,
  ): StripeWebhookSubscriptionPatch {
    const item = this.supportService.softwareItem(subscription);
    if (
      !item?.price ||
      typeof item.price.id !== 'string' ||
      !item.price.id.trim() ||
      ![
        'active',
        'canceled',
        'past_due',
        'trialing',
        'incomplete',
        'incomplete_expired',
        'unpaid',
        'paused',
      ].includes(subscription.status) ||
      typeof subscription.cancel_at_period_end !== 'boolean'
    ) {
      throw new StripeWebhookBillingError('invalid_payload');
    }
    // Determine the canonical plan from the Stripe price.
    // Stripe's Interval includes an open `OtherString` brand; re-check via
    // plain string so TS narrows to our closed StripeRecurringInterval union.
    const rawInterval: string | undefined = item.price.recurring?.interval;
    const recurringInterval =
      rawInterval === 'day' ||
      rawInterval === 'week' ||
      rawInterval === 'month' ||
      rawInterval === 'year'
        ? rawInterval
        : undefined;
    const plan = this.supportService.resolveSubscriptionPlan(
      item.price.id,
      recurringInterval,
    );

    // Stripe API: cancel_at_period_end is on Subscription,
    // current_period_end is on subscription items (moved in newer API versions)
    const currentPeriodEnd = item.current_period_end;
    const currentPeriodStart = item.current_period_start;

    return {
      cancelAtPeriodEnd: subscription.cancel_at_period_end,
      currentPeriodEnd: stripeWebhookPeriod(currentPeriodEnd),
      currentPeriodStart: stripeWebhookPeriod(currentPeriodStart),
      status: toPrismaSubscriptionStatus(subscription.status),
      stripePriceId: item.price.id,
      stripeSubscriptionId: subscription.id,
      plan,
    };
  }

  /** Update the org tier when the new price maps to one. */
  private async updateTierFromPrice(
    stripePriceId: string | undefined,
    organizationId: string,
    url: string,
    negotiatedTier?: string,
  ): Promise<void> {
    if (!stripePriceId) {
      return;
    }

    const tier =
      this.supportService.resolveTierFromPriceId(stripePriceId) ??
      resolveNegotiatedTier(negotiatedTier);
    if (tier) {
      await this.supportService.updateOrganizationTierAndModels(
        organizationId,
        tier,
        url,
      );
    }
  }

  async handleSubscriptionUpdated(
    subscription: StripeSubscription,
    url: string,
  ): Promise<void> {
    if (subscription.metadata?.billing_scope === 'service') return;
    try {
      const existingSubscription = await this.subscriptionsService.findOne({
        stripeSubscriptionId: subscription.id,
      });

      if (!existingSubscription) {
        this.loggerService.warn(`${url} subscription not found for update`, {
          stripeSubscriptionId: subscription.id,
        });
        return;
      }

      const organizationId = this.resolveSubscriptionOrganizationId(
        existingSubscription,
        url,
      );
      const currentPeriodEnd =
        this.supportService.softwareItem(subscription)?.current_period_end;
      const updateData = {
        cancelAtPeriodEnd: subscription.cancel_at_period_end,
        currentPeriodEnd: currentPeriodEnd
          ? new Date(currentPeriodEnd * 1000)
          : undefined,
        status: toPrismaSubscriptionStatus(subscription.status),
      };

      const updatedSubscription = await this.subscriptionsService.patch(
        String(existingSubscription.id),
        updateData,
      );

      const user = await this.findSubscriptionUser(existingSubscription, url);
      if (!user && !isCloudDeployment()) {
        return;
      }

      await this.subscriptionsService.syncSubscriptionState(
        updatedSubscription,
        subscription.id,
        this.supportService.softwareItem(subscription)?.price?.id,
        subscription.status,
      );

      // Update tier if price changed
      if (organizationId) {
        await this.updateTierFromPrice(
          this.supportService.softwareItem(subscription)?.price?.id,
          organizationId,
          url,
          this.supportService.softwareItem(subscription)?.price.metadata
            ?.genfeed_software_tier,
        );
      }

      // Invalidate request context cache only after all dependent writes complete.
      const userId = user?.id?.toString();
      if (userId) {
        await this.supportService.invalidateUserCaches(userId);
      }

      this.loggerService.log(`${url} subscription updated successfully`, {
        organizationId,
        status: subscription.status,
        stripeSubscriptionId: subscription.id,
      });
    } catch (error: unknown) {
      this.loggerService.error(
        `${url} failed to handle subscription updated`,
        error,
      );
    }
  }

  async handleSubscriptionDeleted(
    subscription: StripeSubscription,
    url: string,
  ): Promise<void> {
    if (subscription.metadata?.billing_scope === 'service') return;
    try {
      const existingSubscription = await this.subscriptionsService.findOne({
        stripeSubscriptionId: subscription.id,
      });

      if (!existingSubscription) {
        return this.loggerService.warn(
          `${url} subscription not found for deletion`,
          {
            stripeSubscriptionId: subscription.id,
          },
        );
      }

      const organizationId = this.resolveSubscriptionOrganizationId(
        existingSubscription,
        url,
      );

      // Soft delete subscription and update cancellation details
      const updatedSubscription = await this.subscriptionsService.patch(
        String(existingSubscription.id),
        {
          cancelAtPeriodEnd: subscription.cancel_at_period_end,
          isDeleted: true,
          status: SubscriptionStatus.CANCELLED,
        },
      );

      // The credit balance is left untouched on cancellation, immediate or at
      // period end. Purchased packs and already-granted monthly credits belong
      // to the organization; cancelling only stops future subscription grants.

      const user = await this.findSubscriptionUser(existingSubscription, url);
      if (!user && !isCloudDeployment()) {
        return;
      }

      await this.subscriptionsService.syncSubscriptionState(
        updatedSubscription,
        subscription.id,
        undefined,
        'canceled',
      );

      // Drop the organization back to the free tier
      if (organizationId) {
        await this.supportService.updateOrganizationTierAndModels(
          organizationId,
          SubscriptionTier.FREE,
          url,
          String(existingSubscription.id),
        );
      }

      // Invalidate request context cache only after all dependent writes complete.
      const userId = user?.id?.toString();
      if (userId) {
        await this.supportService.invalidateUserCaches(userId);
      }

      if (organizationId && userId) {
        try {
          await this.lifecycleEmailService.recordSubscriptionLapsed({
            organizationId,
            subscriptionId: subscription.id,
            // Sourced from the loaded user row so the recipient is verified.
            userId,
          });
        } catch (error: unknown) {
          this.loggerService.warn(
            `${url} lifecycle email subscription-lapsed recording skipped`,
            {
              error: error instanceof Error ? error.message : error,
              subscriptionId: subscription.id,
            },
          );
        }
      }

      if (organizationId) {
        const canceledTier = existingSubscription.stripePriceId
          ? this.supportService.resolveTierFromPriceId(
              existingSubscription.stripePriceId,
            )
          : null;
        await this.supportService.notifyOperatorOfBillingEvent({
          kind: 'subscription_canceled',
          organizationId,
          planLabel: canceledTier
            ? (formatEnumLabel(canceledTier) ?? undefined)
            : undefined,
          stripeObjectId: subscription.id,
        });
      }

      this.loggerService.log(`${url} subscription deleted successfully`, {
        organizationId,
        stripeSubscriptionId: subscription.id,
      });
    } catch (error: unknown) {
      this.loggerService.error(
        `${url} failed to handle subscription deleted`,
        error,
      );
    }
  }

  /** Resolve the subscription's organization from its scalar foreign key. */
  private resolveSubscriptionOrganizationId(
    existingSubscription: Pick<
      ISubscriptionOssReadModel,
      'id' | 'organizationId'
    >,
    url: string,
  ): string | null {
    const organizationId = existingSubscription.organizationId;

    if (!organizationId) {
      this.loggerService.error(
        `${url} subscription is missing an organization id`,
        {
          subscriptionId: existingSubscription.id,
        },
      );
      return null;
    }

    return organizationId;
  }

  /** Look up the subscription's user; warns and returns null when missing. */
  private async findSubscriptionUser(
    existingSubscription: Pick<ISubscriptionOssReadModel, 'id' | 'userId'>,
    url: string,
  ) {
    const userId = existingSubscription.userId;

    if (!userId) {
      this.loggerService.error(`${url} subscription is missing a user id`, {
        subscriptionId: existingSubscription.id,
      });
      return null;
    }

    const user = await this.usersService.findOne({
      id: userId,
    });

    if (!user) {
      this.loggerService.warn(`${url} user not found for subscription`, {
        subscriptionId: existingSubscription.id,
      });
      return null;
    }

    return user;
  }
}
