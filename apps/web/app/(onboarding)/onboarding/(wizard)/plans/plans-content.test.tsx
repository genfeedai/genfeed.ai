// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ONBOARDING_STORAGE_KEYS,
  persistOnboardingHandoffParams,
} from '@/lib/onboarding/onboarding-access.util';
import PlansContent from './plans-content';

const mocks = vi.hoisted(() => ({
  access: {
    accessState: null as null | { isNeverPaid: boolean },
    isLoading: false,
    isSuperAdmin: false,
    refreshAccessState: vi.fn(),
  },
  openCheckout: vi.fn(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('next/link', () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

vi.mock('@providers/access-state/access-state.provider', () => ({
  AccessStateProvider: ({ children }: { children: ReactNode }) => children,
  useAccessState: () => mocks.access,
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    brands: [],
    selectedBrand: { organization: { slug: 'acme' }, slug: 'main' },
  }),
}));

vi.mock(
  '@/hooks/data/subscription/use-start-checkout/use-start-checkout',
  () => ({ useStartCheckout: () => mocks.openCheckout }),
);

vi.mock('@genfeedai/pricing', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@genfeedai/pricing')>();
  return {
    ...actual,
    getPlanByTier: (tier: Parameters<typeof actual.getPlanByTier>[0]) => ({
      ...actual.getPlanByTier(tier),
      stripePriceId: `price_${tier}`,
    }),
  };
});

vi.mock('@services/core/environment.service', () => ({
  EnvironmentService: {
    apps: { website: 'https://genfeed.ai' },
    plans: { payg: 'price_payg', team: 'price_team' },
  },
}));

describe('PlansContent', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.removeItem(ONBOARDING_STORAGE_KEYS.selectedPlan);
    mocks.openCheckout.mockResolvedValue(undefined);
    mocks.access = {
      accessState: { isNeverPaid: true },
      isLoading: false,
      isSuperAdmin: false,
      refreshAccessState: vi.fn().mockResolvedValue(undefined),
    };
  });

  it('offers the $5 start, Creator, Pro, Team and Scale to an organization that never paid', () => {
    render(<PlansContent />);

    expect(
      screen.getByRole('heading', {
        name: 'Pick how to start.',
      }),
    ).toBeVisible();
    expect(screen.getAllByRole('radio')).toHaveLength(5);
    expect(screen.getByRole('radio', { name: /Start with \$5/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: /^Creator/ })).toBeVisible();
    expect(screen.getByRole('radio', { name: /Pro/ })).toBeVisible();
    expect(screen.getByRole('radio', { name: /Scale/ })).toBeVisible();
    expect(
      screen.getByText(
        'Pay $5, get $10 of credits (1,000 credits). No subscription.',
      ),
    ).toBeVisible();
    expect(
      screen.getByRole('link', { name: 'Read my drafts first' }),
    ).toHaveAttribute('href', '/acme/main/publishing/posts?status=draft');
  });

  it('opens Stripe Checkout for the $5 start on the credits price', async () => {
    render(<PlansContent />);

    fireEvent.click(screen.getByRole('button', { name: 'Pay $5' }));

    await waitFor(() =>
      expect(mocks.openCheckout).toHaveBeenCalledWith(
        expect.objectContaining({
          offer: 'onboarding-starter',
          quantity: 500,
          stripePriceId: 'price_payg',
        }),
      ),
    );
  });

  it('keeps Team selected from signup through subscription checkout', async () => {
    persistOnboardingHandoffParams('?plan=team', localStorage);
    render(<PlansContent />);
    expect(
      screen.getByRole('radio', { name: /^Team.*15,000.*\$149/ }),
    ).toBeChecked();
    fireEvent.click(
      screen.getByRole('button', { name: /^Continue with Team/ }),
    );
    await waitFor(() =>
      expect(mocks.openCheckout).toHaveBeenCalledWith(
        expect.objectContaining({
          quantity: null,
          stripePriceId: 'price_team',
        }),
      ),
    );
    expect(mocks.openCheckout.mock.calls[0][0]).not.toHaveProperty('offer');
  });

  it('opens Stripe Checkout for Pro as one plan seat', async () => {
    render(<PlansContent />);

    fireEvent.click(screen.getByRole('radio', { name: /Pro/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Continue with Pro/ }));

    await waitFor(() =>
      expect(mocks.openCheckout).toHaveBeenCalledWith(
        expect.objectContaining({
          quantity: null,
          stripePriceId: 'price_pro',
        }),
      ),
    );
  });

  it('shows a paid organization the way into its workspace instead', () => {
    mocks.access.accessState = { isNeverPaid: false };
    render(<PlansContent />);

    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Open my workspace' }),
    ).toHaveAttribute('href', '/acme/main/publishing/posts?status=draft');
  });

  it('offers a retry and the drafts when the access read failed', () => {
    mocks.access.accessState = null;
    render(<PlansContent />);

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(mocks.access.refreshAccessState).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole('link', { name: 'Read my drafts first' }),
    ).toHaveAttribute('href', '/acme/main/publishing/posts?status=draft');
  });
});
