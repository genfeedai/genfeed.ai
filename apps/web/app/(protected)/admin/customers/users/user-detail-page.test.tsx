import '@testing-library/jest-dom/vitest';
import { queryClientWrapper } from '@app-tests/query-client.harness';
import { render, screen } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import UserDetailPage from './user-detail-page';

const findOne = vi.hoisted(() => vi.fn());
const route = vi.hoisted((): { id: string | undefined } => ({ id: 'user-1' }));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
vi.mock('@genfeedai/hooks/navigation/use-route-params', () => ({
  useRouteParams: () => ({ id: route.id }),
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({ findOne }),
}));
vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn() },
}));
vi.mock('@ui/layout/admin-page-shell/AdminPageShell', () => ({
  default: ({ children, title }: PropsWithChildren<{ title: string }>) => (
    <>
      <h1>{title}</h1>
      {children}
    </>
  ),
}));
vi.mock('@ui/loading/fallback/LazyLoadingFallback', () => ({
  default: () => <div data-testid="loading" />,
}));
vi.mock('./use-impersonate-user', () => ({
  useImpersonateUser: () => vi.fn(),
}));
vi.mock('./user-details', () => ({ default: () => null }));
vi.mock('./user-standing-actions', () => ({ default: () => null }));

describe('UserDetailPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('asks for no user, and reports none missing, until the id is known', async () => {
    findOne.mockResolvedValue(null);
    route.id = undefined;
    const { rerender } = render(<UserDetailPage />, {
      wrapper: queryClientWrapper(),
    });

    expect(screen.getByTestId('loading')).toBeInTheDocument();
    expect(screen.queryByText('User not found')).not.toBeInTheDocument();

    route.id = 'user-1';
    rerender(<UserDetailPage />);

    await screen.findByRole('heading', { name: 'User not found' });
    expect(findOne.mock.calls.map(([id]) => id)).toEqual(['user-1']);
  });

  it('names the page and shows the shared placeholder while loading', () => {
    findOne.mockReturnValue(new Promise(() => {}));

    render(<UserDetailPage />, { wrapper: queryClientWrapper() });

    expect(
      screen.getByRole('heading', { level: 1, name: 'User' }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('loading')).toBeInTheDocument();
    expect(screen.queryByText('User not found')).not.toBeInTheDocument();
  });

  it('shows the shared empty state when the user is missing', async () => {
    findOne.mockResolvedValue(null);

    render(<UserDetailPage />, { wrapper: queryClientWrapper() });

    expect(
      await screen.findByRole('heading', { name: 'User not found' }),
    ).toBeInTheDocument();
  });
});
