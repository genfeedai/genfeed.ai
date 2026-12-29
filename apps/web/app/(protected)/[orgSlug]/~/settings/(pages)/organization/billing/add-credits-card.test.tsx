// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { MemberRole } from '@genfeedai/contracts';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { InputHTMLAttributes, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AddCreditsCard from './add-credits-card';

const { createCheckoutSessionMock, loggerErrorMock, notificationErrorMock } =
  vi.hoisted(() => ({
    createCheckoutSessionMock: vi.fn(),
    loggerErrorMock: vi.fn(),
    notificationErrorMock: vi.fn(),
  }));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
const viewer = vi.hoisted(() => ({
  memberRole: undefined as string | undefined,
}));

vi.mock('@genfeedai/contexts/user/user-context/user-context', () => ({
  useOptionalUser: () => viewer,
}));
vi.mock(
  '@genfeedai/hooks/data/use-billing-account/use-billing-account',
  () => ({ useBillingAccount: () => ({ account: null }) }),
);

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({
    createCheckoutSession: createCheckoutSessionMock,
  }),
}));

vi.mock('@services/billing/stripe.service', () => ({
  StripeService: { getInstance: vi.fn() },
}));

vi.mock('@services/core/environment.service', () => ({
  EnvironmentService: { plans: { payg: 'price_payg_test' } },
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: loggerErrorMock },
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({ error: notificationErrorMock }),
  },
}));

vi.mock('@ui/primitives/button', () => ({
  Button: ({
    children,
    isDisabled,
    isLoading,
    onClick,
  }: {
    children: ReactNode;
    isDisabled?: boolean;
    isLoading?: boolean;
    onClick?: () => void;
  }) => (
    <button type="button" disabled={isDisabled || isLoading} onClick={onClick}>
      {children}
    </button>
  ),
}));

vi.mock('@ui/primitives/input', () => ({
  Input: ({
    hasError: _hasError,
    isDisabled: _isDisabled,
    isReadOnly: _isReadOnly,
    isRequired: _isRequired,
    ...props
  }: InputHTMLAttributes<HTMLInputElement> & {
    hasError?: boolean;
    isDisabled?: boolean;
    isReadOnly?: boolean;
    isRequired?: boolean;
  }) => <input {...props} />,
}));

describe('AddCreditsCard', () => {
  const PAGE =
    'http://localhost/acme/~/library/assets?settings=organization%2Fcredits';
  let locationState: { href: string };

  beforeEach(() => {
    viewer.memberRole = MemberRole.ADMIN;
    createCheckoutSessionMock.mockReset();
    loggerErrorMock.mockReset();
    notificationErrorMock.mockReset();
    createCheckoutSessionMock.mockResolvedValue({
      url: 'https://checkout.stripe.test/session',
    });

    locationState = {
      href: PAGE,
    };
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: locationState,
    });
  });

  it('renders the canonical preset amounts plus a Custom option', () => {
    render(<AddCreditsCard />);

    for (const label of ['$10', '$20', '$50', '$100', '$1,000', 'Custom']) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
  });

  it('tells a member who can add credits instead of offering amounts', () => {
    viewer.memberRole = MemberRole.CREATOR;

    render(<AddCreditsCard />);

    expect(
      screen.getByText('An owner or admin can do this.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('$10')).toBeNull();
  });

  it('requires an explicit credit amount selection before checkout', () => {
    render(<AddCreditsCard />);

    expect(
      screen.getByText('Choose an amount to continue.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add credits' })).toBeDisabled();
    expect(createCheckoutSessionMock).not.toHaveBeenCalled();
  });

  it('shows the price to pay when a preset is selected', () => {
    render(<AddCreditsCard />);

    fireEvent.click(screen.getByText('$50'));

    expect(screen.getByText('One-time payment of $50')).toBeVisible();
  });

  it('blocks a below-minimum custom amount with a min helper line', () => {
    render(<AddCreditsCard />);

    fireEvent.click(screen.getByText('Custom'));
    fireEvent.change(
      screen.getByLabelText('Custom credit top-up amount in dollars'),
      { target: { value: '5' } },
    );

    expect(screen.getByText('The minimum is $10.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add credits' })).toBeDisabled();
  });

  it('blocks an above-maximum custom amount with a max helper line', () => {
    render(<AddCreditsCard />);

    fireEvent.click(screen.getByText('Custom'));
    fireEvent.change(
      screen.getByLabelText('Custom credit top-up amount in dollars'),
      { target: { value: '20000' } },
    );

    expect(
      screen.getByText('The maximum is $10,000. Contact support for more.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add credits' })).toBeDisabled();
    expect(createCheckoutSessionMock).not.toHaveBeenCalled();
  });

  it('starts PAYG checkout with dollars mapped to credits (× 100)', async () => {
    render(<AddCreditsCard />);

    fireEvent.click(screen.getByText('Custom'));
    fireEvent.change(
      screen.getByLabelText('Custom credit top-up amount in dollars'),
      { target: { value: '250' } },
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add $250' }));

    await waitFor(() => {
      expect(createCheckoutSessionMock).toHaveBeenCalledWith({
        cancelUrl: PAGE,
        quantity: 25_000,
        stripePriceId: 'price_payg_test',
        successUrl: `${PAGE}&credits=success`,
      });
    });

    expect(locationState.href).toBe('https://checkout.stripe.test/session');
  });

  it('does not report a workspace 403 checkout to Sentry', async () => {
    const forbidden = Object.assign(
      new Error('Request failed with status 403'),
      {
        status: 403,
      },
    );
    createCheckoutSessionMock.mockRejectedValueOnce(forbidden);

    render(<AddCreditsCard />);
    fireEvent.click(screen.getByText('$50'));
    fireEvent.click(screen.getByRole('button', { name: 'Add $50' }));

    await waitFor(() => {
      expect(notificationErrorMock).toHaveBeenCalledWith(
        "Checkout isn't available for this workspace.",
      );
    });

    expect(loggerErrorMock).toHaveBeenCalledWith(
      'Failed to start credit top-up checkout',
      expect.objectContaining({ reportToSentry: false }),
    );
  });
});
