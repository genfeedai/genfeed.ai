import type { BillingAccountsService } from '@api/collections/billing-accounts/services/billing-accounts.service';
import type { OrganizationsService } from '@api/collections/organizations/services/organizations.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { CheckoutCustomerService } from '@api/services/integrations/stripe/services/checkout-customer.service';
import type { OrganizationBillingAccountService } from '@api/services/integrations/stripe/services/organization-billing-account.service';
import { BillingAccountMemberRole } from '@genfeedai/contracts';
import type { ISubscriptionsService } from '@genfeedai/contracts/interfaces/billing';
import { ForbiddenException } from '@nestjs/common';

const ORGANIZATION = { id: 'org-1', label: 'Acme' };

function setup({
  organization = ORGANIZATION,
  role = BillingAccountMemberRole.ADMINISTRATOR,
  subscription = null,
}: {
  organization?: typeof ORGANIZATION | null;
  role?: BillingAccountMemberRole;
  subscription?: {
    customerId: string;
    id: string;
    stripeCustomerId: string;
  } | null;
} = {}) {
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
      ensureForOrganization: async () => undefined,
      requireRole: async (
        _accountId: string,
        _userId: string,
        required: BillingAccountMemberRole,
      ) => {
        if (role !== required) {
          throw new ForbiddenException();
        }
      },
      resolveForOrganization: async () => ({ id: 'account-1' }),
    } as unknown as BillingAccountsService,
  );

  return { provisioned, service, subscriptions };
}

describe('CheckoutCustomerService', () => {
  it('sets an organization up for its first payment without an email', async () => {
    const { provisioned, service, subscriptions } = setup();

    await expect(
      service.resolveStripeCustomerId({
        organizationId: 'org-1',
        userId: 'user-1',
      }),
    ).resolves.toBe('cus_1');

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

    await service.resolveStripeCustomerId({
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

  it('creates nothing for a person who may not pay for the organization', async () => {
    const { provisioned, service, subscriptions } = setup({
      role: BillingAccountMemberRole.VIEWER,
    });

    await expect(
      service.resolveStripeCustomerId({
        organizationId: 'org-1',
        userId: 'user-2',
      }),
    ).rejects.toThrow(ForbiddenException);
    expect(provisioned).toEqual([]);
    expect(subscriptions).toEqual([]);
  });

  it('refuses an organization that does not exist', async () => {
    const { provisioned, service } = setup({ organization: null });

    await expect(
      service.resolveStripeCustomerId({
        organizationId: 'org-404',
        userId: 'user-1',
      }),
    ).rejects.toThrow(NotFoundException);
    expect(provisioned).toEqual([]);
  });
});
