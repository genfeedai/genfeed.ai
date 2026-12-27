import { paginatedResponse } from '@app-tests/paginated-response';
import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import type { IPageTotals } from '@genfeedai/contracts/interfaces';
import type { AutoPaginationProps } from '@props/ui/navigation/pagination.props';
import '@testing-library/jest-dom/vitest';
import { MemberRole, ModalEnum } from '@genfeedai/contracts';
import type { QueryClient } from '@tanstack/react-query';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import MembersList from './members-list';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');

  return { useTranslations: translateFromCatalog, useLocale: () => 'en' };
});

const mocks = vi.hoisted(() => ({
  isSidebarShown: false,
  findAll: vi.fn(),
  listInvitations: vi.fn(),
  resendInvitation: vi.fn(),
  revokeInvitation: vi.fn(),
  getMembersService: vi.fn(),
  getSeatRetention: vi.fn(),
  saveSeatRetention: vi.fn(),
  getNotificationsService: vi.fn(),
  loggerError: vi.fn(),
  loggerInfo: vi.fn(),
  notificationsError: vi.fn(),
  notificationsSuccess: vi.fn(),
  openModal: vi.fn(),
  replace: vi.fn(),
  useBrand: vi.fn(),
  useUserRole: vi.fn(),
  useSearchParams: vi.fn(),
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => mocks.useBrand(),
}));

vi.mock('@helpers/ui/modal/modal.helper', () => ({
  openModal: mocks.openModal,
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => mocks.getMembersService,
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@/hooks/auth/use-user-role/use-user-role', () => ({
  useUserRole: () => mocks.useUserRole(),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    orgHref: (path: string) => `/org-123/~${path}`,
  }),
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: mocks.loggerError, info: mocks.loggerInfo },
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: mocks.getNotificationsService,
  },
}));

vi.mock('@services/organization/members.service', () => ({
  MembersService: {
    getInstance: () => ({ findAllPage: mocks.findAll }),
  },
}));

vi.mock('@ui/display/table/Table', () => ({
  default: ({
    actions,
    columns,
    emptyLabel,
    isLoading,
    items,
    label,
    rowSidebar,
  }: {
    rowSidebar?: {
      render: (item: Record<string, unknown>) => React.ReactNode;
    };
    actions: Array<{
      isVisible?: (item: Record<string, unknown>) => boolean;
      onClick?: (item: Record<string, unknown>) => void;
      tooltip: string | ((item: Record<string, unknown>) => string);
    }>;
    columns: Array<{
      key: string;
      render?: (item: Record<string, unknown>) => React.ReactNode;
    }>;
    emptyLabel: string;
    isLoading?: boolean;
    items: Array<Record<string, unknown>>;
    label?: string;
  }) => {
    if (isLoading) {
      return <div>{label ? `Loading ${label}` : 'Loading members'}</div>;
    }

    if (items.length === 0) {
      return <div>{emptyLabel}</div>;
    }

    return (
      <div>
        {label ? <h3>{label}</h3> : null}
        <div>{items.length} members</div>
        {rowSidebar && mocks.isSidebarShown ? (
          <aside data-testid="row-sidebar">{rowSidebar.render(items[0])}</aside>
        ) : null}
        {items.map((item, itemIndex) => (
          <div key={String(item.id ?? itemIndex)}>
            {columns.map((column) => (
              <div key={column.key}>
                {column.render
                  ? column.render(item)
                  : String(item[column.key] ?? '')}
              </div>
            ))}
            {actions
              .filter((action) => action.isVisible?.(item) ?? true)
              .map((action) => {
                const tooltip =
                  typeof action.tooltip === 'function'
                    ? action.tooltip(item)
                    : action.tooltip;
                return (
                  <button
                    key={tooltip}
                    type="button"
                    aria-label={tooltip}
                    onClick={() => action.onClick?.(item)}
                  >
                    {tooltip}
                  </button>
                );
              })}
          </div>
        ))}
      </div>
    );
  },
}));

vi.mock('@/components/lazy/modal/LazyModal', () => ({
  LazyModalMember: ({ member }: { member?: { id: string } | null }) =>
    member ? <div data-testid="assign-brands-modal">{member.id}</div> : null,
}));

vi.mock('@ui/navigation/pagination/auto-pagination/AutoPagination', () => ({
  default: ({ totalLabel, totals }: AutoPaginationProps) => (
    <nav aria-label="pagination">
      {totals?.totalDocs} {totalLabel} / {totals?.totalPages} pages
    </nav>
  ),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/org-123/settings/organization/members',
  useRouter: () => ({ replace: mocks.replace }),
  useSearchParams: () => mocks.useSearchParams(),
}));

interface RenderOptions {
  client?: QueryClient;
  organizationId?: string;
  totals?: IPageTotals;
  invitations?: Array<Record<string, unknown>>;
  members?: Array<Record<string, unknown>>;
  page?: string | null;
  pageCount: number;
  role?: MemberRole;
  search?: string;
  sort?: string;
  tier: string | null;
  seatsLimit?: number;
}

function renderMembers({
  client = createTestQueryClient(),
  organizationId = 'org-123',
  invitations = [],
  members,
  page = null,
  pageCount,
  role = MemberRole.OWNER,
  search,
  sort,
  tier,
  seatsLimit,
  totals,
}: RenderOptions) {
  mocks.useBrand.mockReturnValue({
    organizationId,
    settings: { subscriptionTier: tier, seatsLimit },
  });
  mocks.useSearchParams.mockReturnValue({
    get: (key: string) => {
      if (key === 'page') return page;
      if (key === 'sort') return sort ?? null;
      return key === 'q' ? (search ?? null) : null;
    },
    toString: () => {
      const params = new URLSearchParams();
      if (page) params.set('page', page);
      if (search) params.set('q', search);
      if (sort) params.set('sort', sort);
      return params.toString();
    },
  });

  const pageMembers = Array.from({ length: pageCount }, (_, index) => ({
    createdAt: '2026-01-01T00:00:00.000Z',
    id: `member-${index}`,
    roleLabel: 'Member',
    userEmail: `user-${index}@example.test`,
    userFullName: `User ${index}`,
  }));
  mocks.findAll.mockResolvedValue(
    paginatedResponse(members ?? pageMembers, totals),
  );
  mocks.listInvitations.mockResolvedValue(invitations);
  mocks.useUserRole.mockReturnValue(role);

  return render(<MembersList />, { wrapper: queryClientWrapper(client) });
}

function inviteButton(): HTMLElement {
  return screen.getByRole('button', { name: /Invite Member/i });
}

describe('MembersList seat limit', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Brand assignments apply on the hosted product.
    vi.stubEnv('NEXT_PUBLIC_GENFEED_CLOUD', 'true');
    mocks.isSidebarShown = false;
    mocks.findAll.mockResolvedValue(paginatedResponse([]));
    mocks.getSeatRetention.mockResolvedValue(null);
    mocks.getMembersService.mockResolvedValue({
      findAllPage: mocks.findAll,
      getSeatRetention: mocks.getSeatRetention,
      saveSeatRetention: mocks.saveSeatRetention,
      listInvitations: mocks.listInvitations,
      resendInvitation: mocks.resendInvitation,
      revokeInvitation: mocks.revokeInvitation,
    });
    mocks.getNotificationsService.mockReturnValue({
      error: mocks.notificationsError,
      success: mocks.notificationsSuccess,
    });
  });

  it('allows an owner to select a retained owner within the scheduled limit', async () => {
    const plan = {
      effectiveAt: '2027-01-01T00:00:00.000Z',
      memberIds: [],
      limit: 1,
      members: ['owner', 'admin'].map((key) => ({
        id: key,
        user: { name: key, handle: key },
        role: { key },
      })),
    };
    mocks.getSeatRetention.mockResolvedValue(plan);
    mocks.saveSeatRetention.mockResolvedValue({
      ...plan,
      memberIds: ['owner'],
    });
    renderMembers({ pageCount: 1, tier: 'team' });
    const admin = await screen.findByRole('checkbox', { name: /@admin/ });
    const owner = screen.getByRole('checkbox', { name: /@owner/ });
    const save = screen.getByRole('button', { name: 'Save selection' });
    fireEvent.click(admin);
    expect(save).toBeDisabled();
    fireEvent.click(admin);
    fireEvent.click(owner);
    expect(admin).toBeDisabled();
    fireEvent.click(save);
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Selection saved.',
    );
    expect(mocks.saveSeatRetention).toHaveBeenCalledWith({
      effectiveAt: plan.effectiveAt,
      memberIds: ['owner'],
    });
  });
  it('keeps the member list accessible after a downgrade with a retained seat grant', async () => {
    renderMembers({ pageCount: 0, tier: 'free', seatsLimit: 2 });
    expect(await screen.findByText('No members found')).toBeVisible();
    expect(screen.queryByText(/Unlock team members/i)).not.toBeInTheDocument();
    expect(inviteButton()).toBeEnabled();
  });

  it('replaces the member table with an upgrade state for solo plans', async () => {
    renderMembers({ pageCount: 1, tier: 'free' });

    expect(
      screen.getByText('Unlock team members with the Team plan'),
    ).toBeVisible();
    expect(screen.getByRole('link', { name: 'Get Team' })).toHaveAttribute(
      'href',
      expect.stringContaining('settings=organization%2Fsubscription'),
    );
    expect(
      screen.queryByRole('button', { name: /Invite Member/i }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('1 members')).not.toBeInTheDocument();
    expect(mocks.findAll).not.toHaveBeenCalled();
  });

  it('applies the same solo-workspace gate to BYOK', () => {
    renderMembers({ pageCount: 0, tier: 'byok' });

    expect(
      screen.getByText('Unlock team members with the Team plan'),
    ).toBeInTheDocument();
    expect(mocks.findAll).not.toHaveBeenCalled();
  });

  it('loads the member table and enables invites for Scale', async () => {
    renderMembers({ pageCount: 0, tier: 'scale' });

    await screen.findByText('No members found');
    expect(inviteButton()).toBeEnabled();
    expect(screen.queryByText(/Unlock team members/i)).not.toBeInTheDocument();
    expect(mocks.findAll).toHaveBeenCalled();
  });

  it('reloads members and invitations from the Refresh button', async () => {
    renderMembers({ pageCount: 0, tier: 'scale' });
    await screen.findByText('No members found');
    await waitFor(() => expect(mocks.listInvitations).toHaveBeenCalled());
    mocks.findAll.mockClear();
    mocks.listInvitations.mockClear();

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));

    await waitFor(() => expect(mocks.findAll).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mocks.listInvitations).toHaveBeenCalledTimes(1));
  });

  it('hides Refresh behind the upgrade state on solo plans', () => {
    renderMembers({ pageCount: 0, tier: 'free' });

    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull();
  });

  it('asks the server for the searched member and searches by the q param', async () => {
    renderMembers({ pageCount: 0, search: 'dana', tier: 'scale' });

    await screen.findByText('No members found');
    expect(mocks.findAll).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 1, search: 'dana' }),
      expect.any(AbortSignal),
    );

    const field = screen.getByRole('textbox', { name: 'Search members' });
    expect(field).toHaveValue('dana');
    fireEvent.change(field, { target: { value: 'lee' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(mocks.replace).toHaveBeenCalledWith(
      '/org-123/settings/organization/members?q=lee',
      { scroll: false },
    );
  });

  it.each([
    ['roleLabel', 'roleLabel: 1'],
    ['-createdAt', 'createdAt: -1'],
    ['userFullName', 'userFullName: 1'],
  ])(
    'asks the server to order members by the %s URL sort',
    async (urlSort, apiSort) => {
      renderMembers({ pageCount: 0, sort: urlSort, tier: 'scale' });

      await screen.findByText('No members found');
      expect(mocks.findAll).toHaveBeenLastCalledWith(
        expect.objectContaining({ sort: apiSort }),
        expect.any(AbortSignal),
      );
    },
  );

  it.each(['brands', '-password', ''])(
    'ignores the unsortable URL sort %j',
    async (urlSort) => {
      renderMembers({ pageCount: 0, sort: urlSort, tier: 'scale' });

      await screen.findByText('No members found');
      expect(mocks.findAll).toHaveBeenLastCalledWith(
        expect.not.objectContaining({ sort: expect.anything() }),
        expect.any(AbortSignal),
      );
    },
  );

  it('hides the search behind the upgrade state on solo plans', () => {
    renderMembers({ pageCount: 1, tier: 'free' });

    expect(
      screen.queryByRole('textbox', { name: 'Search members' }),
    ).not.toBeInTheDocument();
  });

  it('shows each member identity, role and the brands they can access', async () => {
    renderMembers({
      members: [
        {
          brands: [],
          createdAt: '2026-01-01T00:00:00.000Z',
          id: 'member-owner',
          role: { id: 'r1', key: 'owner', label: 'Owner' },
          roleLabel: 'Owner',
          user: { avatar: null, id: 'u1' },
          userEmail: 'vincent@example.test',
          userFullName: 'Vincent',
        },
        {
          brands: [
            { id: 'b1', label: 'ShipShit.dev' },
            { id: 'b2', label: 'FUD News' },
          ],
          createdAt: '2026-01-01T00:00:00.000Z',
          id: 'member-creator',
          role: { id: 'r2', key: 'creator', label: 'Creator' },
          roleLabel: 'Creator',
          user: { avatar: null, id: 'u2' },
          userEmail: 'sam@example.test',
          userFullName: 'Sam',
        },
      ],
      pageCount: 2,
      tier: 'scale',
    });

    expect(await screen.findByText('Vincent')).toBeVisible();
    expect(screen.getByText('vincent@example.test')).toBeVisible();
    expect(screen.getByText('All brands')).toBeVisible();
    expect(screen.getByText('ShipShit.dev')).toBeVisible();
    expect(screen.getByText('FUD News')).toBeVisible();
    expect(screen.getByText('Creator')).toBeVisible();
  });

  const brandlessMember = {
    brands: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    id: 'member-new',
    role: { id: 'r3', key: 'user', label: 'User' },
    roleLabel: 'User',
    user: { avatar: null, id: 'u3' },
    userEmail: 'new@example.test',
    userFullName: 'Newcomer',
  };

  it('says a member with no assigned brand has none, and offers to assign some', async () => {
    renderMembers({
      members: [brandlessMember],
      pageCount: 1,
      tier: 'scale',
    });

    expect(await screen.findByText('No brands')).toBeVisible();
    expect(screen.queryByText('All brands')).not.toBeInTheDocument();
    expect(screen.queryByTestId('assign-brands-modal')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Assign brands' }));

    expect(screen.getByTestId('assign-brands-modal')).toHaveTextContent(
      'member-new',
    );
    expect(mocks.openModal).toHaveBeenCalledWith(ModalEnum.MEMBER);

    // Inviting afterwards is not an edit of that member.
    fireEvent.click(inviteButton());
    expect(screen.queryByTestId('assign-brands-modal')).not.toBeInTheDocument();
  });

  it('does not claim a member has no brands to a viewer who cannot see them all', async () => {
    renderMembers({
      members: [brandlessMember],
      pageCount: 1,
      role: MemberRole.USER,
      tier: 'scale',
    });

    expect(await screen.findByText('Newcomer')).toBeVisible();
    expect(screen.queryByText('No brands')).not.toBeInTheDocument();
    expect(screen.queryByText('All brands')).not.toBeInTheDocument();
  });

  it('shows every member as reaching all brands when self-hosted', async () => {
    vi.stubEnv('NEXT_PUBLIC_GENFEED_CLOUD', 'false');
    renderMembers({
      members: [
        brandlessMember,
        {
          ...brandlessMember,
          brands: [{ id: 'b1', label: 'ShipShit.dev' }],
          id: 'member-assigned',
          userFullName: 'Assigned',
        },
      ],
      pageCount: 2,
      tier: 'scale',
    });

    expect(await screen.findAllByText('All brands')).toHaveLength(2);
    expect(screen.queryByText('ShipShit.dev')).not.toBeInTheDocument();
    expect(screen.queryByText('No brands')).not.toBeInTheDocument();
  });

  it('shows the email once for a member without a name', async () => {
    renderMembers({
      members: [
        {
          brands: [],
          createdAt: '2026-01-01T00:00:00.000Z',
          id: 'member-ana',
          roleLabel: 'Creator',
          user: { avatar: null, id: 'u3' },
          userEmail: 'ana@example.test',
          userFullName: 'ana@example.test',
        },
      ],
      pageCount: 1,
      tier: 'scale',
    });

    expect(await screen.findAllByText('ana@example.test')).toHaveLength(1);
  });

  it('never blocks invite for an unlimited tier regardless of member count', async () => {
    renderMembers({ pageCount: 15, tier: 'scale' });

    await screen.findByText('15 members');
    expect(inviteButton()).toBeEnabled();
    expect(
      screen.queryByRole('link', { name: /^Get / }),
    ).not.toBeInTheDocument();
  });

  it('shows invitation lifecycle states and recovery actions to owners', async () => {
    renderMembers({
      invitations: [
        {
          email: 'pending@example.com',
          expiresAt: '2026-09-01T00:00:00.000Z',
          id: 'inv_pending',
          roleKey: 'member',
          status: 'pending',
        },
        {
          email: 'accepted@example.com',
          id: 'inv_accepted',
          roleKey: 'admin',
          status: 'accepted',
        },
        {
          email: 'expired@example.com',
          id: 'inv_expired',
          roleKey: 'member',
          status: 'expired',
        },
        {
          email: 'failed@example.com',
          id: 'inv_failed',
          roleKey: 'member',
          status: 'delivery-failed',
        },
      ],
      pageCount: 0,
      tier: 'scale',
    });

    expect(
      await screen.findByRole('heading', { name: 'Invitations' }),
    ).toBeVisible();
    expect(screen.getByText('Pending')).toBeVisible();
    expect(screen.getByText('Accepted')).toBeVisible();
    expect(screen.getByText('Expired')).toBeVisible();
    expect(screen.getByText('Delivery Failed')).toBeVisible();
    expect(screen.getByText('Admin')).toBeVisible();
    expect(
      screen.getAllByRole('button', { name: 'Resend invitation' }),
    ).not.toHaveLength(0);
    expect(
      screen.getByRole('button', { name: 'Retry delivery' }),
    ).toBeInTheDocument();
  });

  it('hides invitation management from non-admin members', async () => {
    renderMembers({
      pageCount: 0,
      role: MemberRole.USER,
      tier: 'scale',
    });

    await screen.findByText('No members found');
    expect(screen.queryByRole('button', { name: /Invite Member/i })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Invitations' })).toBeNull();
    expect(mocks.listInvitations).not.toHaveBeenCalled();
  });

  it('retries a failed delivery without creating a new UI row', async () => {
    mocks.resendInvitation.mockResolvedValue({
      id: 'inv_failed',
      status: 'delivered',
    });
    renderMembers({
      invitations: [
        {
          email: 'failed@example.com',
          id: 'inv_failed',
          roleKey: 'member',
          status: 'delivery-failed',
        },
      ],
      pageCount: 0,
      tier: 'scale',
    });

    fireEvent.click(
      await screen.findByRole('button', { name: 'Retry delivery' }),
    );

    await waitFor(() => {
      expect(mocks.resendInvitation).toHaveBeenCalledWith('inv_failed');
    });
  });

  it('says why the API refused to send an invitation again', async () => {
    const detail = 'This invitation has no brand.';
    mocks.resendInvitation.mockRejectedValue({
      isAxiosError: true,
      message: 'Request failed with status code 400',
      response: {
        data: { errors: [{ code: '400', detail, status: '400' }] },
        status: 400,
      },
    });
    renderMembers({
      invitations: [
        {
          email: 'failed@example.com',
          id: 'inv_failed',
          roleKey: 'user',
          status: 'delivery-failed',
        },
      ],
      pageCount: 0,
      tier: 'scale',
    });

    fireEvent.click(
      await screen.findByRole('button', { name: 'Retry delivery' }),
    );

    await waitFor(() => {
      expect(mocks.notificationsError).toHaveBeenCalledWith(detail);
    });
  });

  it('summarizes a member in the row sidebar', async () => {
    mocks.isSidebarShown = true;
    renderMembers({ pageCount: 1, tier: 'scale' });

    const sidebar = await screen.findByTestId('row-sidebar');

    expect(within(sidebar).getByText('Email')).toBeVisible();
    expect(within(sidebar).getByText('user-0@example.test')).toBeVisible();
    expect(within(sidebar).getByText('Joined')).toBeVisible();
  });
  it('keeps member totals independent of invitations and visible page size', async () => {
    renderMembers({
      tier: 'scale',
      pageCount: 1,
      totals: { totalDocs: 61, totalPages: 5 },
      invitations: [
        { id: 'invite-1', email: 'invite@example.test', status: 'pending' },
      ],
    });
    await screen.findByText('User 0');
    expect(
      screen.getByRole('navigation', { name: 'pagination' }),
    ).toHaveTextContent('61 members / 5 pages');
  });

  it('counts a single member in the singular', async () => {
    renderMembers({
      tier: 'scale',
      pageCount: 1,
      totals: { totalDocs: 1, totalPages: 1 },
    });
    await screen.findByText('User 0');
    expect(
      screen.getByRole('navigation', { name: 'pagination' }),
    ).toHaveTextContent('1 member / 1 pages');
  });

  it('paints the cached members and invitations at once when coming back', async () => {
    const client = createTestQueryClient();
    const invitations = [
      { email: 'invite@example.test', id: 'invite-1', status: 'pending' },
    ];
    const firstVisit = renderMembers({
      client,
      invitations,
      pageCount: 1,
      tier: 'scale',
    });
    expect(await screen.findByText('User 0')).toBeVisible();
    expect(await screen.findByText('invite@example.test')).toBeVisible();
    firstVisit.unmount();

    mocks.findAll.mockReturnValue(new Promise(() => {}));
    mocks.listInvitations.mockReturnValue(new Promise(() => {}));
    render(<MembersList />, { wrapper: queryClientWrapper(client) });

    expect(screen.getByText('User 0')).toBeVisible();
    expect(screen.getByText('invite@example.test')).toBeVisible();
    expect(screen.queryByText('Loading members')).not.toBeInTheDocument();
    expect(screen.queryByText('Loading Invitations')).not.toBeInTheDocument();
  });

  it('never shows one organization’s members under another', async () => {
    const client = createTestQueryClient();
    const firstVisit = renderMembers({ client, pageCount: 1, tier: 'scale' });
    expect(await screen.findByText('User 0')).toBeVisible();
    firstVisit.unmount();

    mocks.findAll.mockReturnValue(new Promise(() => {}));
    mocks.useBrand.mockReturnValue({
      organizationId: 'org-456',
      settings: { subscriptionTier: 'scale' },
    });
    render(<MembersList />, { wrapper: queryClientWrapper(client) });

    expect(screen.getByText('Loading members')).toBeVisible();
    expect(screen.queryByText('User 0')).not.toBeInTheDocument();
  });

  it('drops one organization’s members when the open list switches organization', async () => {
    const client = createTestQueryClient();
    const view = renderMembers({ client, pageCount: 1, tier: 'scale' });
    expect(await screen.findByText('User 0')).toBeVisible();

    mocks.findAll.mockReturnValue(new Promise(() => {}));
    mocks.useBrand.mockReturnValue({
      organizationId: 'org-456',
      settings: { subscriptionTier: 'scale' },
    });
    view.rerender(<MembersList />);

    expect(await screen.findByText('Loading members')).toBeVisible();
    expect(screen.queryByText('User 0')).not.toBeInTheDocument();
  });
});
