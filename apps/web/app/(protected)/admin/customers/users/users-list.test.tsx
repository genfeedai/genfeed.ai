import { paginatedResponse } from '@app-tests/paginated-response';
import type { AutoPaginationProps } from '@props/ui/navigation/pagination.props';
import '@testing-library/jest-dom/vitest';
import { PlatformRole } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { IUser } from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { type ReactNode, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import UsersList from './users-list';

const mocks = vi.hoisted(() => ({
  findAllPage: vi.fn(),
  copyToClipboard: vi.fn(),
  impersonateUser: vi.fn(),
  holdSentryReport: vi.fn(),
  notificationsError: vi.fn(),
  query: { value: 'page=2' },
  refetch: vi.fn(),
  replace: vi.fn(),
  useQuery: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/admin/customers/users',
  useRouter: () => ({ replace: mocks.replace }),
  useSearchParams: () => new URLSearchParams(mocks.query.value),
}));

vi.mock('@ui/navigation/pagination/auto-pagination/AutoPagination', () => ({
  default: ({ totals }: AutoPaginationProps) => (
    <nav aria-label="pagination">
      {totals?.totalDocs} rows / {totals?.totalPages} pages
    </nav>
  ),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../tests/next-intl.stub'
  );
  return { useTranslations: translateFromCatalog };
});

vi.mock('@ui/buttons/refresh/button-refresh/ButtonRefresh', () => ({
  default: ({ onClick }: { onClick: () => void }) => (
    <button type="button" onClick={onClick}>
      Refresh
    </button>
  ),
}));

vi.mock('@genfeedai/auth-client', () => ({
  authClient: {
    admin: {
      impersonateUser: mocks.impersonateUser,
    },
  },
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: (factory: (token: string) => unknown) => async () =>
    factory('token-1'),
}));

vi.mock('@services/core/clipboard.service', () => ({
  ClipboardService: {
    getInstance: () => ({ copyToClipboard: mocks.copyToClipboard }),
  },
}));

// Without a browser client the real logger queues reports for Sentry.
vi.mock('@services/core/sentry-held-reports', () => ({
  holdSentryReport: mocks.holdSentryReport,
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      error: mocks.notificationsError,
    }),
  },
}));

// The sidebar's activity block has its own test; this suite mocks React Query.
vi.mock('./user-sidebar-activity', () => ({
  default: () => null,
}));

vi.mock('@services/organization/users.service', () => ({
  UsersService: {
    getInstance: () => ({
      findAllPage: mocks.findAllPage,
    }),
  },
}));

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ setQueryData: vi.fn() }),
  useQuery: (options: {
    queryFn: () => Promise<unknown>;
    queryKey: unknown[];
  }) => mocks.useQuery(options),
}));

vi.mock('@ui/display/table/Table', () => ({
  default: ({
    actions,
    columns,
    items,
    emptyLabel,
    getRowKey,
    rowSidebar,
  }: {
    actions: Array<{
      isVisible?: (item: IUser) => boolean;
      onClick?: (item: IUser) => void;
      tooltip: string;
    }>;
    columns: Array<{
      header: string;
      key: string;
      render?: (item: IUser) => ReactNode;
    }>;
    emptyLabel: string;
    getRowKey: (item: IUser, index: number) => string;
    items: IUser[];
    rowSidebar?: {
      getTitle: (item: IUser) => string;
      kind: string;
      render: (item: IUser) => ReactNode;
    };
  }) => {
    const [selected, setSelected] = useState<IUser | null>(null);
    if (items.length === 0) {
      return <div>{emptyLabel}</div>;
    }
    return (
      <div>
        {columns.map((column) => (
          <span key={column.key}>{column.header}</span>
        ))}
        {items.map((item, index) => (
          <div key={getRowKey(item, index)}>
            <button
              type="button"
              aria-label={`Open ${item.email}`}
              onClick={() => setSelected(item)}
            >
              Row
            </button>
            {columns.map((column) => (
              <span key={column.key} data-testid={`${item.id}-${column.key}`}>
                {column.render?.(item) ??
                  String(
                    (item as unknown as Record<string, unknown>)[column.key] ??
                      '',
                  )}
              </span>
            ))}
            {actions
              .filter((action) => action.isVisible?.(item) ?? true)
              .map((action) => (
                <button
                  key={action.tooltip}
                  type="button"
                  aria-label={`${action.tooltip} ${item.email}`}
                  onClick={() => action.onClick?.(item)}
                >
                  {action.tooltip}
                </button>
              ))}
          </div>
        ))}
        {selected && rowSidebar ? (
          <aside aria-label={rowSidebar.getTitle(selected)}>
            {rowSidebar.render(selected)}
          </aside>
        ) : null}
      </div>
    );
  },
}));

vi.mock('@ui/layout/container/Container', () => ({
  default: ({ children, right }: { children: ReactNode; right: ReactNode }) => (
    <section>
      {right}
      {children}
    </section>
  ),
}));

const regularUser = {
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  email: 'jane@example.com',
  firstName: 'Jane',
  id: 'user-1',
  lastName: 'Doe',
  platformRole: PlatformRole.USER,
} as unknown as IUser;

const superAdminUser = {
  createdAt: new Date('2026-01-02T00:00:00.000Z'),
  email: 'operator@example.com',
  firstName: 'Op',
  id: 'user-2',
  lastName: 'Erator',
  platformRole: PlatformRole.SUPERADMIN,
} as unknown as IUser;

const betterAuthUser = {
  createdAt: '2026-08-29T11:55:29.273Z',
  email: 'new-user@example.com',
  firstName: null,
  id: 'user-3',
  lastActiveAt: '2026-08-29T11:55:29.729Z',
  lastName: null,
  name: 'New Better Auth User',
  platformRole: PlatformRole.USER,
} as unknown as IUser;

const originalLocation = window.location;

describe('UsersList', () => {
  const locationAssign = vi.fn();

  beforeEach(() => {
    mocks.findAllPage.mockReset();
    mocks.copyToClipboard.mockReset();
    mocks.impersonateUser.mockReset();
    mocks.holdSentryReport.mockReset();
    mocks.notificationsError.mockReset();
    mocks.refetch.mockReset();
    mocks.useQuery.mockReset();
    mocks.replace.mockReset();
    mocks.query.value = 'page=2';
    locationAssign.mockReset();
    mocks.useQuery.mockReturnValue({
      data: paginatedResponse([regularUser, superAdminUser]),
      error: null,
      isFetching: false,
      isLoading: false,
      refetch: mocks.refetch,
    });
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...originalLocation, assign: locationAssign },
      writable: true,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: originalLocation,
      writable: true,
    });
  });

  it('asks the API for the page in the URL and shows the pager', async () => {
    mocks.findAllPage.mockResolvedValue(paginatedResponse([regularUser]));
    render(<UsersList />);

    const options = mocks.useQuery.mock.calls[0]?.[0];
    expect(options.queryKey).toEqual(['admin-users', 2, '', undefined]);
    await options.queryFn({ signal: new AbortController().signal });
    expect(mocks.findAllPage).toHaveBeenCalledWith(
      { limit: 15, page: 2 },
      expect.any(AbortSignal),
    );
    expect(
      screen.getByRole('navigation', { name: 'pagination' }),
    ).toBeVisible();
  });

  it('sends the q search to the API and keeps it in the query key', async () => {
    mocks.query.value = 'page=2&q=jane';
    mocks.findAllPage.mockResolvedValue(paginatedResponse([regularUser]));
    render(<UsersList />);

    const options = mocks.useQuery.mock.calls[0]?.[0];
    expect(options.queryKey).toEqual(['admin-users', 2, 'jane', undefined]);
    await options.queryFn({ signal: new AbortController().signal });
    expect(mocks.findAllPage).toHaveBeenCalledWith(
      {
        limit: 15,
        page: 2,
        search: 'jane',
      },
      expect.any(AbortSignal),
    );
  });

  it('sends the standing filter to the API and keeps it in the query key', async () => {
    mocks.query.value = 'page=2&standing=banned';
    mocks.findAllPage.mockResolvedValue(paginatedResponse([regularUser]));
    render(<UsersList />);

    const options = mocks.useQuery.mock.calls[0]?.[0];
    expect(options.queryKey).toEqual([
      'admin-users',
      2,
      '',
      undefined,
      'banned',
    ]);
    await options.queryFn({ signal: new AbortController().signal });
    expect(mocks.findAllPage).toHaveBeenCalledWith(
      { limit: 15, page: 2, standing: 'banned' },
      expect.any(AbortSignal),
    );
  });

  it('ignores a standing that is not one of the three', async () => {
    mocks.query.value = 'standing=deleted';
    mocks.findAllPage.mockResolvedValue(paginatedResponse([regularUser]));
    render(<UsersList />);

    const options = mocks.useQuery.mock.calls[0]?.[0];
    await options.queryFn({ signal: new AbortController().signal });
    expect(mocks.findAllPage).toHaveBeenCalledWith(
      { limit: 15, page: 1 },
      expect.any(AbortSignal),
    );
  });

  it.each([
    ['lastActiveAt', 'lastActiveAt: 1'],
    ['-email', 'email: -1'],
    ['-name', 'name: -1'],
    ['createdAt', 'createdAt: 1'],
  ])('sorts the request by ?sort=%s', async (urlSort, apiSort) => {
    mocks.query.value = `page=2&sort=${urlSort}`;
    mocks.findAllPage.mockResolvedValue(paginatedResponse([regularUser]));
    render(<UsersList />);

    const options = mocks.useQuery.mock.calls[0]?.[0];
    expect(options.queryKey).toEqual(['admin-users', 2, '', apiSort]);
    await options.queryFn({ signal: new AbortController().signal });
    expect(mocks.findAllPage).toHaveBeenCalledWith(
      {
        limit: 15,
        page: 2,
        sort: apiSort,
      },
      expect.any(AbortSignal),
    );
  });

  it('ignores a sort column the API cannot order by', async () => {
    mocks.query.value = 'page=2&sort=-platformRole';
    mocks.findAllPage.mockResolvedValue(paginatedResponse([regularUser]));
    render(<UsersList />);

    await mocks.useQuery.mock.calls[0]?.[0].queryFn({
      signal: new AbortController().signal,
    });
    expect(mocks.findAllPage).toHaveBeenCalledWith(
      { limit: 15, page: 2 },
      expect.any(AbortSignal),
    );
  });

  it('offers Impersonate only for non-superadmin users', () => {
    render(<UsersList />);

    expect(
      screen.getByRole('button', { name: 'Impersonate jane@example.com' }),
    ).toBeInTheDocument();
    // The admin plugin rejects impersonating admins — the action is hidden.
    expect(
      screen.queryByRole('button', {
        name: 'Impersonate operator@example.com',
      }),
    ).not.toBeInTheDocument();
  });

  it('shows Better Auth names plus valid joined and last-connected dates', () => {
    mocks.useQuery.mockReturnValue({
      data: paginatedResponse([betterAuthUser]),
      error: null,
      isFetching: false,
      isLoading: false,
      refetch: mocks.refetch,
    });

    render(<UsersList />);

    expect(screen.getByText('Last connected')).toBeInTheDocument();
    expect(screen.getByTestId('user-3-name')).toHaveTextContent(
      'New Better Auth User',
    );
    expect(screen.getByTestId('user-3-createdAt')).not.toHaveTextContent(
      'Invalid Date',
    );
    expect(screen.getByTestId('user-3-lastActiveAt')).not.toHaveTextContent(
      'Invalid Date',
    );
  });

  it('shows a dash, not a placeholder sentence, for missing values', () => {
    mocks.useQuery.mockReturnValue({
      data: paginatedResponse([
        { ...betterAuthUser, lastActiveAt: null, name: null },
      ]),
      error: null,
      isFetching: false,
      isLoading: false,
      refetch: mocks.refetch,
    });

    render(<UsersList />);

    expect(screen.getByTestId('user-3-name')).toHaveTextContent('—');
    expect(screen.getByTestId('user-3-name')).not.toHaveTextContent('No name');
    expect(screen.getByTestId('user-3-lastActiveAt')).toHaveTextContent('-');
    expect(screen.queryByText('Source')).not.toBeInTheDocument();
  });

  it('links the name to the user page and the email to a mailto', () => {
    render(<UsersList />);

    expect(screen.getByRole('link', { name: 'Jane Doe' })).toHaveAttribute(
      'href',
      `${APP_ROUTES.ADMIN.CUSTOMERS.USERS}/user-1`,
    );
    expect(
      screen.getByRole('link', { name: 'jane@example.com' }),
    ).toHaveAttribute('href', 'mailto:jane@example.com');
  });

  it('copies the email without opening the row sidebar', async () => {
    render(<UsersList />);

    fireEvent.click(
      screen.getByRole('button', { name: 'Copy jane@example.com' }),
    );

    await waitFor(() => {
      expect(mocks.copyToClipboard).toHaveBeenCalledWith('jane@example.com');
    });
  });

  it('opens the detail in the right sidebar when a row is clicked', () => {
    render(<UsersList />);

    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: 'Open jane@example.com' }),
    );

    expect(
      screen.getByRole('complementary', { name: 'Jane Doe' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Open full profile' }),
    ).toHaveAttribute('href', `${APP_ROUTES.ADMIN.CUSTOMERS.USERS}/user-1`);
  });

  it('impersonates the user and reloads into their account', async () => {
    mocks.impersonateUser.mockResolvedValue({ data: {}, error: null });

    render(<UsersList />);
    fireEvent.click(
      screen.getByRole('button', { name: 'Impersonate jane@example.com' }),
    );

    await waitFor(() => {
      expect(mocks.impersonateUser).toHaveBeenCalledWith({
        userId: 'user-1',
      });
      expect(locationAssign).toHaveBeenCalledExactlyOnceWith(APP_ROUTES.ROOT);
    });
    expect(mocks.notificationsError).not.toHaveBeenCalled();
    expect(mocks.holdSentryReport).not.toHaveBeenCalled();
  });

  it('keeps a pending invitation refusal local and stays in the admin session', async () => {
    const message = 'Accept the workspace invitation first';
    mocks.impersonateUser.mockResolvedValue({
      data: null,
      error: { code: 'WORKSPACE_INVITATION_PENDING', message },
    });
    const diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {});

    render(<UsersList />);
    fireEvent.click(
      screen.getByRole('button', { name: 'Impersonate jane@example.com' }),
    );

    await waitFor(() => {
      expect(mocks.notificationsError).toHaveBeenCalledExactlyOnceWith(message);
    });
    expect(locationAssign).not.toHaveBeenCalled();
    expect(diagnostic).toHaveBeenCalledWith(expect.stringContaining(message));
    expect(mocks.holdSentryReport).not.toHaveBeenCalled();
  });

  it('surfaces a notification when impersonation is rejected', async () => {
    mocks.impersonateUser.mockResolvedValue({
      data: null,
      error: { message: 'not allowed' },
    });

    render(<UsersList />);
    fireEvent.click(
      screen.getByRole('button', { name: 'Impersonate jane@example.com' }),
    );

    await waitFor(() => {
      expect(mocks.holdSentryReport).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          kind: 'exception',
          error: expect.objectContaining({
            name: 'ImpersonationError',
            message: 'not allowed',
          }),
        }),
      );
      expect(mocks.notificationsError).toHaveBeenCalledWith(
        'Failed to impersonate user',
      );
    });
    expect(locationAssign).not.toHaveBeenCalled();
  });
  it('renders the response totals independently of the number of visible rows', () => {
    mocks.useQuery.mockReturnValue({
      data: paginatedResponse([], { totalDocs: 61, totalPages: 5 }),
      error: null,
      isFetching: false,
      isLoading: false,
      refetch: mocks.refetch,
    });
    render(<UsersList />);
    expect(
      screen.getByRole('navigation', { name: 'pagination' }),
    ).toHaveTextContent('61 rows / 5 pages');
  });

  it('starts with empty totals before its first response arrives', () => {
    mocks.useQuery.mockReturnValue({
      data: undefined,
      error: null,
      isFetching: true,
      isLoading: true,
      refetch: mocks.refetch,
    });
    render(<UsersList />);
    expect(
      screen.getByRole('navigation', { name: 'pagination' }),
    ).toHaveTextContent('0 rows / 1 pages');
  });
});
