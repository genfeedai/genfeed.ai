import '@testing-library/jest-dom/vitest';
import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import { ModalEnum } from '@genfeedai/contracts';
import {
  closeModal,
  openModal,
} from '@genfeedai/helpers/ui/modal/modal.helper';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ModalMember from './ModalMember';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../tests/next-intl.stub'
  );

  return { useTranslations: translateFromCatalog };
});

const mocks = vi.hoisted(() => ({
  brands: [] as Array<{ id: string; label: string }>,
  findRoles: vi.fn(),
  inviteMember: vi.fn(),
  updateMember: vi.fn(),
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ brands: mocks.brands }),
}));

vi.mock('@services/organization/roles.service', () => ({
  RolesService: {
    getInstance: () => ({ findAll: mocks.findRoles }),
  },
}));

vi.mock('@services/organization/organizations.service', () => ({
  OrganizationsService: {
    getInstance: () => ({
      inviteMember: mocks.inviteMember,
      updateOrganizationMember: mocks.updateMember,
    }),
  },
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn(), info: vi.fn() },
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({ error: vi.fn(), success: vi.fn() }),
  },
}));

const ROLES = [
  { id: 'role-admin', key: 'admin', label: 'Admin' },
  { id: 'role-user', key: 'user', label: 'Member' },
];

function renderInviteModal(client = createTestQueryClient()) {
  return render(<ModalMember onConfirm={vi.fn()} organizationId="org-1" />, {
    wrapper: queryClientWrapper(client),
  });
}

describe('ModalMember', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Brand assignments apply on the hosted product.
    vi.stubEnv('NEXT_PUBLIC_GENFEED_CLOUD', 'true');
    mocks.findRoles.mockResolvedValue(ROLES);
    mocks.brands = [];
    mocks.inviteMember.mockResolvedValue({});
    act(() => openModal(ModalEnum.MEMBER));
  });

  afterEach(() => {
    act(() => closeModal(ModalEnum.MEMBER));
  });

  it('loads the roles and picks the member role by default', async () => {
    renderInviteModal();

    await waitFor(() => {
      expect(screen.getByRole('combobox')).toHaveTextContent('Member');
    });
    expect(screen.getByRole('combobox')).toBeEnabled();
  });

  it('paints the cached roles at once when the invite dialog reopens', async () => {
    const client = createTestQueryClient();
    const firstOpen = renderInviteModal(client);
    await waitFor(() => {
      expect(screen.getByRole('combobox')).toHaveTextContent('Member');
    });
    firstOpen.unmount();

    mocks.findRoles.mockReturnValue(new Promise(() => {}));
    renderInviteModal(client);

    expect(screen.getByRole('combobox')).toBeEnabled();
    await waitFor(() => {
      expect(screen.getByRole('combobox')).toHaveTextContent('Member');
    });
  });

  it('shows the roles error only when no roles were ever loaded', async () => {
    mocks.findRoles.mockRejectedValue(new Error('offline'));
    renderInviteModal();

    expect(await screen.findByText('Failed to load roles')).toBeInTheDocument();
  });

  it('keeps the cached roles usable when a refresh fails', async () => {
    const client = createTestQueryClient();
    const firstOpen = renderInviteModal(client);
    await waitFor(() => {
      expect(screen.getByRole('combobox')).toHaveTextContent('Member');
    });
    firstOpen.unmount();

    mocks.findRoles.mockRejectedValue(new Error('offline'));
    renderInviteModal(client);
    // Let the failed refresh settle.
    await waitFor(() => expect(mocks.findRoles).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(client.isFetching()).toBe(0));

    expect(screen.getByRole('combobox')).toBeEnabled();
    expect(screen.getByRole('combobox')).toHaveTextContent('Member');
    expect(screen.queryByText('Failed to load roles')).not.toBeInTheDocument();
  });

  it('clears a chosen role that a refresh no longer lists', async () => {
    const client = createTestQueryClient();
    renderInviteModal(client);
    await waitFor(() => {
      expect(screen.getByRole('combobox')).toHaveTextContent('Member');
    });

    // The member role was deleted elsewhere; only Admin is left.
    mocks.findRoles.mockResolvedValue([ROLES[0]]);
    await act(() => client.invalidateQueries());

    await waitFor(() => {
      expect(screen.getByRole('combobox')).not.toHaveTextContent('Member');
    });
  });

  it('sends the ticked brands with the invitation', async () => {
    mocks.brands = [
      { id: 'brand-a', label: 'Brand A' },
      { id: 'brand-b', label: 'Brand B' },
    ];
    renderInviteModal();
    await waitFor(() => {
      expect(screen.getByRole('combobox')).toHaveTextContent('Member');
    });

    fireEvent.change(screen.getByPlaceholderText('member@example.com'), {
      target: { value: 'new@example.com' },
    });
    fireEvent.click(screen.getByLabelText('Brand B'));
    const send = screen.getByRole('button', { name: /send invitation/i });
    await waitFor(() => expect(send).toBeEnabled());
    fireEvent.click(send);

    await waitFor(() => expect(mocks.inviteMember).toHaveBeenCalled());
    expect(mocks.inviteMember).toHaveBeenCalledWith(
      'org-1',
      expect.objectContaining({
        brandIds: ['brand-b'],
        email: 'new@example.com',
        roleId: 'role-user',
      }),
    );
  });

  it('assigns the ticked brands to an existing member', async () => {
    mocks.brands = [{ id: 'brand-a', label: 'Brand A' }];
    mocks.updateMember.mockResolvedValue({});
    render(
      <ModalMember
        member={{ brands: [], id: 'member-1', userFullName: 'Sam' } as never}
        onConfirm={vi.fn()}
        organizationId="org-1"
      />,
      { wrapper: queryClientWrapper(createTestQueryClient()) },
    );

    fireEvent.click(await screen.findByLabelText('Brand A'));
    fireEvent.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() =>
      expect(mocks.updateMember).toHaveBeenCalledWith('org-1', 'member-1', {
        brandIds: ['brand-a'],
      }),
    );
    expect(mocks.inviteMember).not.toHaveBeenCalled();
  });

  async function fillInvite() {
    mocks.brands = [
      { id: 'brand-a', label: 'Brand A' },
      { id: 'brand-b', label: 'Brand B' },
    ];
    renderInviteModal();
    await waitFor(() => {
      expect(screen.getByRole('combobox')).toHaveTextContent('Member');
    });
    fireEvent.change(screen.getByPlaceholderText('member@example.com'), {
      target: { value: 'new@example.com' },
    });
    return screen.getByRole('button', { name: /send invitation/i });
  }

  it('does not send a member invite until a brand is picked', async () => {
    const send = await fillInvite();

    expect(screen.getByText('Pick at least one brand.')).toBeInTheDocument();
    expect(
      screen.getByText(/Brands you add later are not included/),
    ).toBeInTheDocument();
    await act(async () => {});
    expect(send).toBeDisabled();

    fireEvent.click(screen.getByLabelText('Brand A'));

    await waitFor(() => expect(send).toBeEnabled());
    expect(
      screen.queryByText('Pick at least one brand.'),
    ).not.toBeInTheDocument();
  });

  it('picks every current brand with "All brands"', async () => {
    const send = await fillInvite();

    fireEvent.click(screen.getByLabelText('All brands'));
    expect(screen.getByLabelText('Brand A')).toBeChecked();
    expect(screen.getByLabelText('Brand B')).toBeChecked();
    await waitFor(() => expect(send).toBeEnabled());
    fireEvent.click(send);

    await waitFor(() =>
      expect(mocks.inviteMember).toHaveBeenCalledWith(
        'org-1',
        expect.objectContaining({ brandIds: ['brand-a', 'brand-b'] }),
      ),
    );
  });

  it('lets an organization with no brand yet invite a member', async () => {
    renderInviteModal();
    await waitFor(() => {
      expect(screen.getByRole('combobox')).toHaveTextContent('Member');
    });
    fireEvent.change(screen.getByPlaceholderText('member@example.com'), {
      target: { value: 'new@example.com' },
    });

    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /send invitation/i }),
      ).toBeEnabled(),
    );
  });

  it('asks for no brand when self-hosted, where assignments are ignored', async () => {
    vi.stubEnv('NEXT_PUBLIC_GENFEED_CLOUD', 'false');
    const send = await fillInvite();

    await waitFor(() => expect(send).toBeEnabled());
    expect(
      screen.getByText(
        'Every member can access all brands on this installation.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('All brands')).not.toBeInTheDocument();
  });
});
