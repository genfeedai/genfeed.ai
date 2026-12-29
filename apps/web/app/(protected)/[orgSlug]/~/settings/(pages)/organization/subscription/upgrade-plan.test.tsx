import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import { SubscriptionStatus } from '@genfeedai/contracts';
import type {
  CreateCheckoutSessionDto,
  SubscriptionChangePreview,
} from '@genfeedai/contracts/interfaces';
import type { PlanTier } from '@genfeedai/pricing';
import type { NotificationOptions } from '@genfeedai/services/core/notifications.service';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import UpgradePlan from './upgrade-plan';

/** The billing API: the organization's subscription and what was bought. */
const billing = vi.hoisted(() => ({
  checkouts: [] as CreateCheckoutSessionDto[],
  /** Errors the next calls of an operation are refused with. */
  failures: { change: [] as unknown[], preview: [] as unknown[] },
  messages: [] as Array<{
    kind: string;
    options?: NotificationOptions;
    text: string;
  }>,
  preview: {} as Partial<SubscriptionChangePreview>,
  subscription: null as null | {
    status: SubscriptionStatus;
    stripePriceId: string;
    stripeSubscriptionId: string;
  },
}));

const services = vi.hoisted(() => {
  const refuseNext = (failures: unknown[]) => {
    if (failures.length > 0) throw failures.shift();
  };
  const show =
    (kind: string) => (text: string, options?: NotificationOptions) => {
      billing.messages.push({ kind, options, text });
    };
  return {
    notifications: { error: show('error'), success: show('success') },
    organizations: {
      findOrganizationSubscription: async () => billing.subscription,
    },
    stripe: {
      createCheckoutSession: async (session: CreateCheckoutSessionDto) => {
        billing.checkouts.push(session);
        // A fragment, so the test can follow the redirect.
        return { url: `${window.location.href}#checkout` };
      },
    },
    subscriptions: {
      changeSubscriptionPlan: async (stripePriceId: string) => {
        refuseNext(billing.failures.change);
        if (billing.subscription)
          billing.subscription = { ...billing.subscription, stripePriceId };
      },
      getCreditsBreakdown: async () => null,
      previewSubscriptionChange: async () => {
        refuseNext(billing.failures.preview);
        return billing.preview;
      },
    },
  };
});

vi.mock('next-intl', async () => ({
  useTranslations: (await import('@app-tests/next-intl.stub'))
    .translateFromCatalog,
}));
vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ organizationId: 'org-1' }),
}));
vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));
vi.mock(
  '@/hooks/navigation/use-has-no-assigned-brand/use-has-no-assigned-brand',
  () => ({ useCanReadBrandData: () => true }),
);
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: (factory: (token: string) => unknown) => async () =>
    factory('token'),
}));
vi.mock('@genfeedai/services/billing/stripe.service', () => ({
  StripeService: { getInstance: () => services.stripe },
}));
vi.mock('@genfeedai/services/billing/subscriptions.service', () => ({
  SubscriptionsService: { getInstance: () => services.subscriptions },
}));
vi.mock('@genfeedai/services/organization/organizations.service', () => ({
  OrganizationsService: { getInstance: () => services.organizations },
}));
vi.mock('@genfeedai/services/core/logger.service', () => ({
  logger: { error: vi.fn(), info: vi.fn() },
}));
vi.mock('@genfeedai/services/core/notifications.service', () => ({
  NotificationsService: { getInstance: () => services.notifications },
}));
// Stripe price ids come from the environment, which tests do not set.
vi.mock('@genfeedai/pricing', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@genfeedai/pricing')>();
  return {
    ...actual,
    getPlanByTier: (tier: PlanTier) => ({
      ...actual.getPlanByTier(tier),
      stripePriceId: `price_${tier}`,
    }),
  };
});

/** An axios-shaped rejection carrying a JSON:API error document. */
const apiError = (member: Record<string, unknown>) => ({
  response: { data: { errors: [member] } },
});
const transientFailure = (retryAfterSeconds = 0) =>
  apiError({
    code: 'billing_provider_unavailable',
    meta: { isRetryable: true, maxRetries: 1, retryAfterSeconds },
  });
const invoice = (amount: number) => ({
  upcomingInvoice: { amount_due: amount, currency: 'usd', lines: [] },
});

function renderPlans(tiers: PlanTier[] = ['pro', 'scale']) {
  return render(<UpgradePlan tiers={tiers} />, {
    wrapper: queryClientWrapper(createTestQueryClient()),
  });
}

/** Subscribed to Pro, and looking at what a change to Scale would cost. */
async function chooseScale() {
  billing.subscription = {
    status: SubscriptionStatus.ACTIVE,
    stripePriceId: 'price_pro',
    stripeSubscriptionId: 'sub_1',
  };
  renderPlans();
  // The stored subscription decides between Checkout and a plan change.
  await act(async () => undefined);
  await userEvent.click(screen.getByRole('button', { name: 'Get Scale' }));
}
const confirm = () =>
  userEvent.click(screen.getByRole('button', { name: /Confirm change/i }));
const retry = (index: number) =>
  act(async () => billing.messages[index].options?.onAction?.());
const plan = () => billing.subscription?.stripePriceId;

describe('UpgradePlan', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/acme/settings?settings=plan');
    Object.assign(billing, {
      checkouts: [],
      failures: { change: [], preview: [] },
      messages: [],
      preview: { isDowngrade: false, isUpgrade: true, ...invoice(32_500) },
      subscription: null,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('sells only the plans on offer, with price, credits and benefits', () => {
    const { unmount } = renderPlans(['scale']);
    expect(screen.getAllByRole('region')).toHaveLength(1);
    expect(screen.getByText('$499/mo')).toBeVisible();
    expect(screen.getByText('60,000 credits / month')).toBeVisible();
    expect(
      screen.getByText('Unlimited seats and client workspaces'),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Get Scale' })).toHaveClass(
      'bg-primary',
    );
    unmount();

    renderPlans(['pro', 'scale']);
    expect(screen.getAllByRole('region')).toHaveLength(2);
    expect(screen.getByText('$49/mo')).toBeVisible();
    expect(screen.getByText('4,900 credits / month')).toBeVisible();
  });

  it.each([
    ['Pro', 'pro'],
    ['Scale', 'scale'],
  ])(
    'sends a first purchase of %s to checkout and back here',
    async (label, tier) => {
      const page = window.location.href;
      renderPlans();

      await userEvent.click(
        screen.getByRole('button', { name: `Get ${label}` }),
      );

      await waitFor(() => expect(window.location.hash).toBe('#checkout'));
      expect(billing.checkouts).toEqual([
        {
          cancelUrl: page,
          quantity: null,
          stripePriceId: `price_${tier}`,
          successUrl: `${page}&plan=${tier}`,
        },
      ]);
      expect(screen.queryByRole('button', { name: /Confirm/ })).toBeNull();
    },
  );

  it('shows the next invoice before changing an existing plan', async () => {
    await chooseScale();

    expect(
      await screen.findByText(
        /Stripe estimates your next invoice at \$325\.00/,
      ),
    ).toBeVisible();
    expect(plan()).toBe('price_pro');
    expect(billing.checkouts).toEqual([]);

    await confirm();

    await waitFor(() => expect(plan()).toBe('price_scale'));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /Confirm/ })).toBeNull(),
    );
    expect(billing.messages).toMatchObject([
      { kind: 'success', text: 'Subscription plan changed' },
    ]);
  });

  it.each([
    [
      'without an estimate',
      { isDowngrade: false, isUpgrade: true },
      /Stripe could not provide a next-invoice estimate/,
    ],
    [
      'that changes nothing',
      { isDowngrade: false, isUpgrade: false, ...invoice(4_900) },
      /Stripe estimates your next invoice at \$49\.00/,
    ],
  ])('describes a preview %s', async (_name, preview, text) => {
    billing.preview = preview as Partial<SubscriptionChangePreview>;

    await chooseScale();

    expect(await screen.findByText(text)).toBeVisible();
  });

  it.each([
    ['price_not_found', 'This plan is no longer available.'],
    ['brand_new', 'Something went wrong. Please try again.'],
  ])(
    'explains a refused preview (%s) without offering a retry',
    async (code, description) => {
      billing.failures.preview = [apiError({ code })];

      await chooseScale();

      await waitFor(() =>
        expect(billing.messages).toEqual([
          {
            kind: 'error',
            options: { description },
            text: 'Plan preview failed',
          },
        ]),
      );
      expect(screen.queryByRole('button', { name: /Confirm/ })).toBeNull();
    },
  );

  it('shows the preview after a retry the API allowed', async () => {
    billing.failures.preview = [transientFailure()];
    await chooseScale();
    await waitFor(() => expect(billing.messages).toHaveLength(1));
    expect(billing.messages[0].options?.actionLabel).toBe('Try again');

    await retry(0);

    expect(await screen.findByText(/\$325\.00/)).toBeVisible();
  });

  it('offers no more retries than the API allowed', async () => {
    billing.failures.preview = [transientFailure(), transientFailure()];
    await chooseScale();
    await waitFor(() => expect(billing.messages).toHaveLength(1));

    await retry(0);

    await waitFor(() => expect(billing.messages).toHaveLength(2));
    expect(billing.messages[1].options).toEqual({
      description: 'Our billing provider is briefly unavailable.',
    });
  });

  describe('when the change itself fails', () => {
    async function failToChange(...failures: unknown[]) {
      billing.failures.change = failures;
      await chooseScale();
      await screen.findByText(/\$325\.00/);
      await confirm();
      await waitFor(() =>
        expect(billing.messages).toMatchObject([
          {
            kind: 'error',
            options: {
              actionLabel: 'Try again',
              description: 'Our billing provider is briefly unavailable.',
            },
            text: 'Plan change failed',
          },
        ]),
      );
      expect(plan()).toBe('price_pro');
    }

    it('changes the plan on the retry', async () => {
      await failToChange(transientFailure());

      await retry(0);

      await waitFor(() => expect(plan()).toBe('price_scale'));
    });

    it('stops after the retries the API allowed', async () => {
      await failToChange(transientFailure(), transientFailure());

      await retry(0);

      await waitFor(() => expect(billing.messages).toHaveLength(2));
      expect(billing.messages[1].options).not.toHaveProperty('actionLabel');
      expect(plan()).toBe('price_pro');
    });

    it('waits as long as the API asked before the retry', async () => {
      await failToChange(transientFailure(30));
      vi.useFakeTimers();

      await retry(0);
      await act(() => vi.advanceTimersByTimeAsync(20_000));
      expect(plan()).toBe('price_pro');

      await act(() => vi.advanceTimersByTimeAsync(15_000));
      expect(plan()).toBe('price_scale');
    });

    it('never makes a change that was cancelled before the retry', async () => {
      await failToChange(transientFailure());

      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      vi.useFakeTimers();
      await retry(0);
      await act(() => vi.advanceTimersByTimeAsync(60_000));

      expect(plan()).toBe('price_pro');
      expect(screen.queryByText(/\$325\.00/)).toBeNull();
    });
  });
});
