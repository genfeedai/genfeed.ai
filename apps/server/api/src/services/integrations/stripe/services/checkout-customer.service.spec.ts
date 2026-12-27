import type { BillingAccountsService } from '@api/collections/billing-accounts/services/billing-accounts.service';
import { BillingPayerService } from '@api/collections/billing-accounts/services/billing-payer.service';
import type { OrganizationsService } from '@api/collections/organizations/services/organizations.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { CheckoutCustomerService } from '@api/services/integrations/stripe/services/checkout-customer.service';
import type { OrganizationBillingAccountService } from '@api/services/integrations/stripe/services/organization-billing-account.service';
import type { ISubscriptionsService } from '@genfeedai/contracts/interfaces/billing';
import { ForbiddenException } from '@nestjs/common';

const ORGANIZATION = { id: 'org-1', label: 'Acme' };

function setup({
  organization = ORGANIZATION,
  isBillingAdministrator = true,
  mayPay = true,
  subscription = null,
}: {
  organization?: typeof ORGANIZATION | null;
  isBillingAdministrator?: boolean;
  mayPay?: boolean;
  subscription?: {
    customerId: string;
    id: string;
    stripeCustomerId: string;
  } | null;
} = {}) {
  const billingAccounts: Record<string, unknown>[] = [];
  const provisioned: Record<string, unknown>[] = [];
  const subscriptions: Record<string, unknown>[] = subscription
    ? [subscription]
    : [];

  const service = new CheckoutCustomerService(
    {
      createForOrganization: async (
        { id }: { id: string },
        billingEmail: string | undefined,
        userId: string,
      ) => {
        const created = {
          billingEmail,
          customerId: 'customer-1',
          id: 'subscription-1',
          organizationId: id,
          userId,
        };
        subscriptions.push(created);
        return created;
      },
      findByOrganizationId: async () => subscription,
      patch: async (id: string, changes: Record<string, unknown>) =>
        Object.assign(
          subscriptions.find((row) => row.id === id) ?? {},
          changes,
        ),
    } as unknown as ISubscriptionsService,
    { findOne: async () => organization } as unknown as OrganizationsService,
    {
      resolveOrProvision: async (input: Record<string, unknown>) => {
        provisioned.push(input);
        return { customerId: 'customer-1', stripeCustomerId: 'cus_1' };
      },
    } as unknown as OrganizationBillingAccountService,
    {
      ensureForOrganization: async (input: Record<string, unknown>) =>
        billingAccounts.push(input),
      resolveForOrganization: async () => ({ id: 'account-1' }),
    } as unknown as BillingAccountsService,
    {
      canAdminister: async () => isBillingAdministrator,
      requirePayer: async () => {
        if (!mayPay) throw new ForbiddenException();
      },
    } as unknown as BillingPayerService,
  );

  return { billingAccounts, provisioned, service, subscriptions };
}

describe('CheckoutCustomerService', () => {
  it('sets an organization up for its first payment without an email', async () => {
    const { provisioned, service, subscriptions } = setup();

    await expect(
      service.resolveCustomer({
        organizationId: 'org-1',
        userId: 'user-1',
      }),
    ).resolves.toEqual({
      canManageBilling: true,
      stripeCustomerId: 'cus_1',
    });

    expect(provisioned).toEqual([
      expect.objectContaining({
        billingAccountId: 'account-1',
        billingEmail: undefined,
        organizationId: 'org-1',
      }),
    ]);
    expect(subscriptions).toEqual([
      expect.objectContaining({
        billingEmail: undefined,
        organizationId: 'org-1',
      }),
    ]);
  });

  it('points an existing subscription at the customer that pays', async () => {
    const { service, subscriptions } = setup({
      subscription: {
        customerId: 'customer-old',
        id: 'subscription-9',
        stripeCustomerId: 'cus_old',
      },
    });

    await service.resolveCustomer({
      billingEmail: 'owner@example.com',
      organizationId: 'org-1',
      userId: 'user-1',
    });

    expect(subscriptions).toEqual([
      expect.objectContaining({
        customerId: 'customer-1',
        id: 'subscription-9',
      }),
    ]);
  });

  it('leaves the saved cards alone for a payer without a billing role', async () => {
    const { service } = setup({ isBillingAdministrator: false });

    await expect(
      service.resolveCustomer({ organizationId: 'org-1', userId: 'admin-1' }),
    ).resolves.toMatchObject({ canManageBilling: false });
  });

  it('creates nothing for a person who may not pay for the organization', async () => {
    const { billingAccounts, provisioned, service, subscriptions } = setup({
      mayPay: false,
    });

    await expect(
      service.resolveCustomer({
        organizationId: 'org-1',
        userId: 'user-2',
      }),
    ).rejects.toThrow(ForbiddenException);
    expect(billingAccounts).toEqual([]);
    expect(provisioned).toEqual([]);
    expect(subscriptions).toEqual([]);
  });

  it('refuses an organization that does not exist', async () => {
    const { provisioned, service } = setup({ organization: null });

    await expect(
      service.resolveCustomer({
        organizationId: 'org-404',
        userId: 'user-1',
      }),
    ).rejects.toThrow(NotFoundException);
    expect(provisioned).toEqual([]);
  });
});
