import { paginatedResponse } from '@app-tests/paginated-response';
import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AnnouncementsPage from './announcements-page';

const mocks = vi.hoisted(() => ({
  broadcast: vi.fn(),
  getAnnouncements: vi.fn(),
  notifications: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

const isDesktopNavigationMock = vi.fn(() => true);

vi.mock(
  '@/hooks/ui/use-is-desktop-navigation/use-is-desktop-navigation',
  () => ({
    useIsDesktopNavigation: () => isDesktopNavigationMock(),
  }),
);

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('next/navigation', () => ({
  usePathname: () => '/admin',
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams('page=2'),
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({
    broadcast: mocks.broadcast,
    getAnnouncements: mocks.getAnnouncements,
  }),
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: { getInstance: () => mocks.notifications },
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn(), info: vi.fn() },
}));

vi.mock('@ui/layout/admin-page-shell/AdminPageShell', () => ({
  default: ({
    children,
    tabs,
  }: {
    children: React.ReactNode;
    tabs?: { tabs: { label: string }[] };
  }) => (
    <main>
      <header data-testid="page-header">
        {tabs?.tabs.map((tab) => tab.label).join(',')}
      </header>
      {children}
    </main>
  ),
}));

vi.mock('@ui/navigation/pagination/auto-pagination/AutoPagination', () => ({
  default: ({
    totals,
  }: {
    totals?: { totalDocs: number; totalPages: number };
  }) => (
    <nav
      aria-label="pagination"
      data-total-docs={totals?.totalDocs}
      data-total-pages={totals?.totalPages}
    />
  ),
}));

describe('AnnouncementsPage history', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAnnouncements.mockResolvedValue(
      paginatedResponse([], { totalDocs: 61, totalPages: 5 }),
    );
  });

  it('requests the page in the URL and shows the pager', async () => {
    render(<AnnouncementsPage defaultTab="history" />);

    await waitFor(() =>
      expect(mocks.getAnnouncements).toHaveBeenCalledWith(
        { limit: 15, page: 2 },
        expect.any(AbortSignal),
      ),
    );
    expect(
      await screen.findByRole('navigation', { name: 'pagination' }),
    ).toBeVisible();
    await waitFor(() =>
      expect(
        screen.getByRole('navigation', { name: 'pagination' }),
      ).toHaveAttribute('data-total-docs', '61'),
    );
    expect(
      screen.getByRole('navigation', { name: 'pagination' }),
    ).toHaveAttribute('data-total-pages', '5');
  });
});

describe('AnnouncementsPage tabs', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isDesktopNavigationMock.mockReturnValue(true);
    mocks.getAnnouncements.mockResolvedValue(
      paginatedResponse([], { totalDocs: 0, totalPages: 1 }),
    );
  });

  it('keeps the tabs in the page header on a wide screen', () => {
    render(<AnnouncementsPage />);

    expect(screen.getByTestId('page-header')).toHaveTextContent(
      'Compose,History',
    );
    expect(screen.queryByRole('radio', { name: 'History' })).toBeNull();
  });

  it('puts the tabs under the title on a phone', async () => {
    isDesktopNavigationMock.mockReturnValue(false);
    render(<AnnouncementsPage />);

    expect(screen.getByTestId('page-header')).toBeEmptyDOMElement();
    expect(screen.getByRole('radio', { name: 'Compose' })).toBeChecked();

    await userEvent.click(screen.getByRole('radio', { name: 'History' }));

    await waitFor(() => expect(mocks.getAnnouncements).toHaveBeenCalled());
    expect(screen.getByRole('radio', { name: 'History' })).toBeChecked();
  });
});

describe('AnnouncementsPage tweet count', () => {
  it('shows the weighted count of a long post with no limit', () => {
    mocks.getAnnouncements.mockResolvedValue(
      paginatedResponse([], { totalDocs: 0, totalPages: 1 }),
    );
    const { container } = render(<AnnouncementsPage />);

    // A link weighs 23, so this is 294 on X and 391 characters long.
    fireEvent.change(
      container.querySelector('#announcement-tweet') as HTMLTextAreaElement,
      {
        target: {
          value: `${'a'.repeat(270)} https://example.com/${'p'.repeat(100)}`,
        },
      },
    );

    expect(screen.getByText('294')).toBeInTheDocument();
  });
});

describe('AnnouncementsPage Discord delivery', () => {
  const announcement = (discordStatus: string) => ({
    body: `Launch ${discordStatus}`,
    channels: ['discord'],
    createdAt: '2026-12-01T00:00:00.000Z',
    discordStatus,
    id: discordStatus,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    isDesktopNavigationMock.mockReturnValue(true);
  });

  it('shows in the history what Discord did with each announcement', async () => {
    mocks.getAnnouncements.mockResolvedValue(
      paginatedResponse(['delivered', 'failed', 'unknown'].map(announcement), {
        totalDocs: 3,
        totalPages: 1,
      }),
    );
    render(<AnnouncementsPage defaultTab="history" />);

    expect(await screen.findByText('Launch delivered')).toBeVisible();
    expect(screen.getByText('Discord: delivered')).toBeVisible();
    expect(screen.getByText('Discord: failed')).toBeVisible();
    expect(screen.getByText('Discord: unknown')).toBeVisible();
  });

  it.each([
    ['delivered', 'success', 'Announcement published'],
    ['failed', 'error', 'Discord did not post the announcement'],
    [
      'unknown',
      'warning',
      'Discord did not confirm the announcement. Check the channel before you send it again.',
    ],
  ] as const)(
    'tells the admin when a send is %s',
    async (discordStatus, tone, message) => {
      mocks.broadcast.mockResolvedValue(announcement(discordStatus));
      mocks.getAnnouncements.mockResolvedValue(
        paginatedResponse([], { totalDocs: 0, totalPages: 1 }),
      );
      const { container } = render(<AnnouncementsPage />);
      const fill = (id: string, value: string) =>
        fireEvent.change(container.querySelector(id) as HTMLElement, {
          target: { value },
        });
      fill('#announcement-body', 'Launch day');
      fill('#discord-channel-id', '1234567890');

      await userEvent.click(screen.getByRole('button', { name: 'Publish' }));

      await waitFor(() =>
        expect(mocks.notifications[tone].mock.calls).toEqual([[message]]),
      );
      // The API accepts a list of channels and nothing else.
      expect(mocks.broadcast.mock.calls[0]?.[0].channels).toEqual(['discord']);
    },
  );
});
