import { BillingAccountsService } from '@api/collections/billing-accounts/services/billing-accounts.service';
import { BillingPayerService } from '@api/collections/billing-accounts/services/billing-payer.service';
import { OrganizationsService } from '@api/collections/organizations/services/organizations.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { OrganizationBillingAccountService } from '@api/services/integrations/stripe/services/organization-billing-account.service';
import {
  type ISubscriptionsService,
  SUBSCRIPTIONS_SERVICE,
} from '@genfeedai/contracts/interfaces/billing';
import { Traced } from '@libs/tracing/traced';
import { Inject, Injectable } from '@nestjs/common';

type CheckoutCustomerInput = {
  /** Left out when nobody gave one yet: Stripe asks for it at checkout. */
  billingEmail?: string;
  organizationId: string;
  userId: string;
};

type CheckoutCustomer = {
  /** Only a billing administrator changes the saved cards, name and tax IDs. */
  canManageBilling: boolean;
  stripeCustomerId: string;
};

/**
 * Finds the one Stripe customer an organization pays with, creating what is
 * missing: billing account, customer and subscription record. Only somebody who
 * may pay for the organization gets that far.
 */
@Traced()
@Injectable()
export class CheckoutCustomerService {
  constructor(
    @Inject(SUBSCRIPTIONS_SERVICE)
    private readonly subscriptionsService: ISubscriptionsService,
    private readonly organizationsService: OrganizationsService,
    private readonly billingAccountService: OrganizationBillingAccountService,
    private readonly billingAccountsService: BillingAccountsService,
    private readonly billingPayer: BillingPayerService,
  ) {}

  async resolveCustomer({
    billingEmail,
    organizationId,
    userId,
  }: CheckoutCustomerInput): Promise<CheckoutCustomer> {
    const [existingSubscription, organization] = await Promise.all([
      this.subscriptionsService.findByOrganizationId(organizationId),
      this.organizationsService.findOne({
        id: organizationId,
        isDeleted: false,
      }),
    ]);
    if (!organization) {
      throw new NotFoundException('Organization', organizationId);
    }

    // Checked first: whoever creates the billing account becomes its owner.
    await this.billingPayer.requirePayer({
      billingAccountId: organization.billingAccountId,
      organizationId,
      userId,
    });
    await this.billingAccountsService.ensureForOrganization({
      label: organization.label,
      organizationId,
      userId,
    });
    const account =
      await this.billingAccountsService.resolveForOrganization(organizationId);
    if (account.id !== organization.billingAccountId) {
      // New, or replaced while this request ran: the first check was for another one.
      await this.billingPayer.requirePayer({
        billingAccountId: account.id,
        organizationId,
        userId,
      });
    }

    const { customerId, stripeCustomerId } =
      await this.billingAccountService.resolveOrProvision({
        billingAccountId: account.id,
        billingEmail,
        organizationId,
        organizationLabel: organization.label,
        stripeCustomerId: existingSubscription?.stripeCustomerId,
        userId,
      });

    const subscription =
      existingSubscription ??
      (await this.subscriptionsService.createForOrganization(
        organization,
        billingEmail,
        userId,
      ));
    if (subscription.customerId !== customerId) {
      await this.subscriptionsService.patch(subscription.id, { customerId });
    }

    return {
      canManageBilling: await this.billingPayer.canAdminister(
        account.id,
        userId,
      ),
      stripeCustomerId,
    };
  }
}
