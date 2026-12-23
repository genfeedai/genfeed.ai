import { paginatedResponse } from '@app-tests/paginated-response';
import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AnnouncementsPage from './announcements-page';

const mocks = vi.hoisted(() => ({
  getAnnouncements: vi.fn(),
  notifications: { error: vi.fn(), success: vi.fn() },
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
