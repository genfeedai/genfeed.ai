import {
  MemberRole,
  ModalEnum,
  QualityTier,
  SubscriptionTier,
} from '@genfeedai/contracts';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ModalUpgradePrompt from '@/components/modals/upgrade/ModalUpgradePrompt';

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

const subscriptionState = vi.hoisted(() => ({
  creditsBreakdown: null as unknown,
  isDesktop: false,
  read: vi.fn(),
}));

vi.mock('@/hooks/data/subscription/use-subscription/use-subscription', () => ({
  useSubscription: () => {
    subscriptionState.read();
    return { creditsBreakdown: subscriptionState.creditsBreakdown };
  },
}));

vi.mock(
  '@/hooks/ui/use-desktop-runtime-context/use-desktop-runtime-context',
  () => ({
    useDesktopRuntimeContext: () => ({
      status: subscriptionState.isDesktop ? 'ready' : 'web',
    }),
  }),
);

vi.mock('@ui/modals/modal/Modal', () => ({
  default: ({
    children,
    id,
    title,
  }: import('react').ComponentProps<
    typeof import('@ui/modals/modal/Modal').default
  >) => (
    <div data-testid={id}>
      <h2>{title}</h2>
      {children}
    </div>
  ),
}));

vi.mock('@genfeedai/hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ orgHref: (path: string) => `/acme/~${path}` }),
}));

const mockPlans = vi.hoisted(() => ({
  pro: 'price_pro' as string | undefined,
}));

vi.mock('@genfeedai/services/core/environment.service', () => ({
  EnvironmentService: { apps: { app: 'https://app.test' }, plans: mockPlans },
}));

describe('ModalUpgradePrompt', () => {
  const originalLocation = window.location;

  beforeEach(() => {
    viewer.memberRole = MemberRole.OWNER;
    mockPlans.pro = 'price_pro';
    subscriptionState.creditsBreakdown = null;
    subscriptionState.isDesktop = false;
    subscriptionState.read.mockClear();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { href: '' },
    });
  });

  afterEach(() => {
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: originalLocation,
    });
  });

  it('offers a credit pack and the plans from the credits prompt', () => {
    render(<ModalUpgradePrompt reason="credits" />);

    const prompt = screen.getByTestId(ModalEnum.CREDITS_REQUIRED);
    expect(prompt).toHaveTextContent('Not enough usage left');
    expect(prompt).toHaveTextContent('stays in your Library');

    fireEvent.click(screen.getByRole('button', { name: /Buy credits/ }));
    expect(window.location.href).toBe(
      'https://app.test/acme/~/agent?settings=organization%2Fcredits',
    );
  });

  it('tells a member who can pay instead of offering a purchase', () => {
    viewer.memberRole = MemberRole.CREATOR;

    render(<ModalUpgradePrompt reason="credits" />);

    const prompt = screen.getByTestId(ModalEnum.CREDITS_REQUIRED);
    expect(prompt).toHaveTextContent('Not enough usage left');
    expect(prompt).toHaveTextContent('An owner or admin can do this.');
    expect(within(prompt).queryByRole('button')).toBeNull();
  });

  it('announces the missing usage as a status notice', () => {
    render(<ModalUpgradePrompt reason="credits" />);

    const prompt = screen.getByTestId(ModalEnum.CREDITS_REQUIRED);
    expect(within(prompt).getByRole('status')).toHaveTextContent(
      'This needs more usage than you have left',
    );
  });

  function weeklyBreakdown(percentUsed: number, total: number) {
    return {
      total,
      usage: {
        extraUsageUsd: 0,
        included: {
          percentUsed,
          period: 'week',
          resetsAt: '2026-11-23T08:27:00.000Z',
        },
      },
    };
  }

  it('names a reached weekly limit, its reset and both ways past it', () => {
    subscriptionState.creditsBreakdown = weeklyBreakdown(100, 0);
    render(<ModalUpgradePrompt reason="credits" />);

    const notice = screen.getByRole('status');
    expect(notice).toHaveTextContent('Weekly limit reached');
    expect(notice).toHaveTextContent(/Your weekly limit resets Nov 23, .+\./);
    expect(notice).toHaveTextContent(
      'Upgrade your plan or add extra usage to keep going.',
    );
    expect(screen.getByRole('button', { name: 'See plans' })).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: /Get extra usage/ }));
    expect(window.location.href).toBe(
      'https://app.test/acme/~/agent?settings=organization%2Fcredits',
    );
  });

  it('does not claim the limit is reached when one action needs more than is left', () => {
    subscriptionState.creditsBreakdown = weeklyBreakdown(90, 50);
    render(<ModalUpgradePrompt reason="credits" />);

    const notice = screen.getByRole('status');
    expect(notice).toHaveTextContent(
      'This needs more usage than you have left',
    );
    expect(notice).not.toHaveTextContent('limit reached');
  });

  it('keeps the general wording on desktop without reading the plan', () => {
    subscriptionState.isDesktop = true;
    subscriptionState.creditsBreakdown = weeklyBreakdown(100, 0);
    render(<ModalUpgradePrompt reason="credits" />);

    expect(screen.getByRole('button', { name: /Buy credits/ })).toBeVisible();
    expect(subscriptionState.read).not.toHaveBeenCalled();
  });

  it('links the credits prompt to the plans page', () => {
    render(<ModalUpgradePrompt reason="credits" />);

    fireEvent.click(screen.getByRole('button', { name: 'See plans' }));
    expect(window.location.href).toBe(
      'https://app.test/acme/~/agent?settings=organization%2Fsubscription',
    );
  });

  it('keeps the plan upgrade prompt as the default', () => {
    render(<ModalUpgradePrompt />);

    expect(screen.getByTestId(ModalEnum.UPGRADE_PROMPT)).toHaveTextContent(
      'Upgrade your plan',
    );
    expect(screen.queryByTestId(ModalEnum.CREDITS_REQUIRED)).toBeNull();
  });

  it('treats an unknown persisted tier as the free plan instead of crashing', () => {
    render(<ModalUpgradePrompt currentTier="starter" />);

    const prompt = screen.getByTestId(ModalEnum.UPGRADE_PROMPT);
    expect(prompt).toHaveTextContent('Your plan');
    expect(prompt).toHaveTextContent('Recommended');
  });

  it('names the locked quality and the plan that unlocks it', () => {
    render(
      <ModalUpgradePrompt
        currentTier={SubscriptionTier.FREE}
        lockedQualityTier={QualityTier.HIGH}
      />,
    );

    const prompt = screen.getByTestId(ModalEnum.UPGRADE_PROMPT);
    expect(prompt).toHaveTextContent('Premium quality is on Pro');
    expect(prompt).toHaveTextContent('Your plan');
    expect(prompt).toHaveTextContent('Recommended');
    expect(prompt).toHaveTextContent('$49/mo');
  });

  it('points to Scale for a quality Pro would unlock while Pro checkout is not configured', () => {
    mockPlans.pro = undefined;

    render(
      <ModalUpgradePrompt
        currentTier={SubscriptionTier.FREE}
        lockedQualityTier={QualityTier.HIGH}
      />,
    );

    const prompt = screen.getByTestId(ModalEnum.UPGRADE_PROMPT);
    expect(prompt).toHaveTextContent('Premium quality is on Scale');
    expect(prompt).toHaveTextContent('$499/mo');
  });

  it('sends the user to the subscription page from the upgrade action', () => {
    render(<ModalUpgradePrompt lockedQualityTier={QualityTier.ULTRA} />);

    const upgrade = screen.getByRole('button', { name: /Get Pro/ });
    expect(upgrade).toHaveClass('normal-case');
    fireEvent.click(upgrade);
    expect(window.location.href).toBe(
      'https://app.test/acme/~/agent?settings=organization%2Fsubscription',
    );
  });
});
