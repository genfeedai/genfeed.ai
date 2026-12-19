import { ContentCampaignStatus } from '@genfeedai/contracts';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import CampaignDetailShell from '@/features/campaigns/detail/CampaignDetailShell';
import '@testing-library/jest-dom/vitest';

const mockUseCampaign = vi.fn();

vi.mock('@/features/campaigns/hooks/use-campaign', () => ({
  useCampaign: () => mockUseCampaign(),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/demo${path}` }),
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => vi.fn(),
}));

vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({
    useConfirmModal: () => ({ openConfirm: vi.fn() }),
  }),
);

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      error: vi.fn(),
      success: vi.fn(),
    }),
  },
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn() },
}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock('@/features/campaigns/detail/CampaignUnavailableState', () => ({
  default: () => <div data-testid="campaign-unavailable">unavailable</div>,
}));

vi.mock('@ui/layout/container/Container', () => ({
  default: ({
    children,
    headerTabs,
    label,
    overflow,
    right,
  }: {
    children: ReactNode;
    headerTabs?: { items?: Array<{ href: string; label: string }> };
    label: string;
    overflow?: ReactNode;
    right?: ReactNode;
  }) => (
    <section>
      <h1>{label}</h1>
      {headerTabs?.items?.map((tab) => (
        <a href={tab.href} key={tab.href}>
          {tab.label}
        </a>
      ))}
      <div data-testid="overflow">{overflow}</div>
      <div data-testid="controls">{right}</div>
      {children}
    </section>
  ),
}));

vi.mock('@ui/loading/default/Loading', () => ({
  default: () => <div>loading</div>,
}));

/** The visible buttons of the bar, then the entries behind its "..." menu. */
async function readActions() {
  const visible = within(screen.getByTestId('controls'))
    .queryAllByRole('button')
    .map((button) => button.textContent);
  await userEvent.click(
    within(screen.getByTestId('overflow')).getByRole('button', {
      name: 'moreActions',
    }),
  );
  const menu = screen.getAllByRole('menuitem').map((item) => item.textContent);
  return { menu, visible };
}

describe('CampaignDetailShell', () => {
  beforeEach(() => {
    mockUseCampaign.mockReturnValue({
      campaign: {
        brandId: 'brand-1',
        id: 'cmp-1',
        name: 'Autumn Reveal',
        status: ContentCampaignStatus.DRAFT,
      },
      isLoading: false,
      isUnavailable: false,
      refetch: vi.fn(),
    });
  });

  it('renders overview, content, calendar, and performance destinations', () => {
    render(
      <CampaignDetailShell campaignId="cmp-1" section="overview">
        <div>overview body</div>
      </CampaignDetailShell>,
    );

    expect(screen.getByText('Autumn Reveal')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'tabs.overview' })).toHaveAttribute(
      'href',
      '/acme/demo/publishing/campaigns/cmp-1',
    );
    expect(screen.getByRole('link', { name: 'tabs.content' })).toHaveAttribute(
      'href',
      '/acme/demo/publishing/campaigns/cmp-1/content',
    );
    expect(screen.getByRole('link', { name: 'tabs.calendar' })).toHaveAttribute(
      'href',
      '/acme/demo/publishing/campaigns/cmp-1/calendar',
    );
    expect(
      screen.getByRole('link', { name: 'tabs.performance' }),
    ).toHaveAttribute(
      'href',
      '/acme/demo/publishing/campaigns/cmp-1/performance',
    );
    expect(screen.getByRole('link', { name: 'tabs.ads' })).toHaveAttribute(
      'href',
      '/acme/demo/publishing/campaigns/cmp-1/ads',
    );
    expect(screen.getByText('overview body')).toBeInTheDocument();
  });

  it('shows only generate on a draft campaign and keeps the rest in the menu', async () => {
    mockUseCampaign.mockReturnValue({
      campaign: {
        brandId: 'brand-1',
        id: 'cmp-1',
        name: 'Autumn Reveal',
        status: ContentCampaignStatus.DRAFT,
      },
      isLoading: false,
      isUnavailable: false,
      refetch: vi.fn(),
    });

    render(<CampaignDetailShell campaignId="cmp-1" section="overview" />);

    expect(await readActions()).toEqual({
      menu: ['start', 'edit', 'archive'],
      visible: ['generate'],
    });
  });

  it('keeps pause and complete in the menu of an active campaign', async () => {
    mockUseCampaign.mockReturnValue({
      campaign: {
        brandId: 'brand-1',
        id: 'cmp-1',
        name: 'Autumn Reveal',
        status: ContentCampaignStatus.ACTIVE,
      },
      isLoading: false,
      isUnavailable: false,
      refetch: vi.fn(),
    });

    render(<CampaignDetailShell campaignId="cmp-1" section="overview" />);

    expect(await readActions()).toEqual({
      menu: ['pause', 'complete', 'edit', 'archive'],
      visible: ['generate'],
    });
  });

  it('keeps the lifecycle menu on the calendar tab', async () => {
    mockUseCampaign.mockReturnValue({
      campaign: {
        brandId: 'brand-1',
        id: 'cmp-1',
        name: 'Autumn Reveal',
        status: ContentCampaignStatus.ACTIVE,
      },
      isLoading: false,
      isUnavailable: false,
      refetch: vi.fn(),
    });

    render(<CampaignDetailShell campaignId="cmp-1" section="calendar" />);

    expect(await readActions()).toEqual({
      menu: ['pause', 'complete', 'archive'],
      visible: ['generate'],
    });
  });

  it('offers only restore and edit on an archived campaign', async () => {
    mockUseCampaign.mockReturnValue({
      campaign: {
        brandId: 'brand-1',
        id: 'cmp-1',
        name: 'Autumn Reveal',
        status: ContentCampaignStatus.ARCHIVED,
      },
      isLoading: false,
      isUnavailable: false,
      refetch: vi.fn(),
    });

    render(<CampaignDetailShell campaignId="cmp-1" section="overview" />);

    expect(await readActions()).toEqual({
      menu: ['edit'],
      visible: ['restore'],
    });
  });

  it('shows the canonical unavailable state without campaign details', () => {
    mockUseCampaign.mockReturnValue({
      campaign: null,
      isLoading: false,
      isUnavailable: true,
      refetch: vi.fn(),
    });

    render(<CampaignDetailShell campaignId="missing" section="overview" />);

    expect(screen.getByTestId('campaign-unavailable')).toBeInTheDocument();
    expect(screen.queryByText('Autumn Reveal')).not.toBeInTheDocument();
  });
});
