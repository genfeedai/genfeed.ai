import type {
  SwitcherDropdownFooterAction,
  SwitcherDropdownItem,
} from '@genfeedai/props/ui/menus/switcher-dropdown.props';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import OrganizationSwitcher from '@/components/menus/organization-switcher/OrganizationSwitcher';
import { failingImageUrls } from '../../../../tests/image-loading.stub';

const browserLocation = window.location;
const mockPush = vi.fn();
const mockPrefetch = vi.fn();
const mockNotifyError = vi.fn();
let mockPendingOrganizationId: string | null = null;
let mockSwitchFailure: { kind: 'activation' } | null = null;
const mockCreateOrganization = vi.fn();
const mockGetMyOrganizations = vi.fn();
const mockSwitchOrganization = vi.fn();
let mockOrganizations: Array<
  (typeof TWO_ORGS)[number] & { logoUrl?: string | null }
> = [];
let mockConfirmedOrganizationId: string | null = 'org_1';
let mockOrganizationStatus = 'matched';
let mockParams: { orgSlug?: string } = { orgSlug: 'acme-org' };
let mockPathname = '/acme-org/~/agent/new';
let mockSearch = '';
let capturedFooterActions: SwitcherDropdownFooterAction[] = [];
let capturedItems: SwitcherDropdownItem[] = [];
let capturedOnSelect: ((id: string) => void) | undefined;
let capturedIsLoading: boolean | undefined;
let capturedEmptyMessage: string | undefined;
let mockIsSubscriptionActive = true;
let mockIsSuperAdmin = false;
let mockDesktop = false;
let mockPlatformRole = 'USER';
const mockExternalPath = vi.fn();

vi.mock('@/hooks/ui/use-is-desktop-client/use-is-desktop-client', () => ({
  useIsDesktopClient: () => mockDesktop,
}));
vi.mock('@/lib/desktop/runtime', () => ({
  getDesktopBridge: () => ({ app: { openExternalPath: mockExternalPath } }),
}));
vi.mock('@genfeedai/contexts/user/user-context/user-context', () => ({
  useOptionalUser: () => ({ currentUser: { platformRole: mockPlatformRole } }),
}));
let mockIsAccessLoading = false;
let mockSubscriptionTier: string | null = 'scale';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) =>
    ({
      switchFailed: 'Could not switch organization.',
    })[key] ?? key,
}));

// next/image rejects hosts outside the app's image config; the switcher only
// needs a plain <img> whose error event drives the fallback.
vi.mock('next/image', () => ({
  default: ({
    alt,
    onError,
    src,
  }: {
    alt: string;
    onError?: () => void;
    src: string;
  }) => <img alt={alt} onError={onError} src={src} />,
}));

vi.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
  useParams: () => mockParams,
  useSearchParams: () => new URLSearchParams(mockSearch),
  useRouter: () => ({
    prefetch: mockPrefetch,
    push: mockPush,
  }),
}));

vi.mock('@genfeedai/hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({
    createOrganization: mockCreateOrganization,
    getMyOrganizations: mockGetMyOrganizations,
    switchOrganization: mockSwitchOrganization,
  }),
}));

vi.mock(
  '@genfeedai/contexts/user/organization-context/organization-context',
  () => ({
    useRoutedOrganization: () => ({
      confirmedOrganizationId: mockConfirmedOrganizationId,
      organizations: mockOrganizations,
      pendingOrganizationId: mockPendingOrganizationId,
      status: mockOrganizationStatus,
      switchFailure: mockSwitchFailure,
      switchOrganization: mockSwitchOrganization,
    }),
  }),
);

vi.mock(
  '@genfeedai/contexts/providers/access-state/access-state.provider',
  () => ({
    useAccessState: () => ({
      isLoading: mockIsAccessLoading,
      isSuperAdmin: mockIsSuperAdmin,
    }),
  }),
);

vi.mock('@/hooks/data/subscription/use-subscription/use-subscription', () => ({
  useSubscription: () => ({
    isSubscriptionActive: mockIsSubscriptionActive,
  }),
}));

vi.mock('@genfeedai/services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({ error: mockNotifyError }),
  },
}));

vi.mock('@genfeedai/services/organization/organizations.service', () => ({
  OrganizationsService: {
    getInstance: vi.fn(),
  },
}));

vi.mock('@ui/menus/switcher-dropdown/SwitcherDropdown', () => ({
  default: ({
    footerActions = [],
    isLoading,
    items = [],
    emptyMessage,
    onSelect,
    renderTrigger,
  }: {
    footerActions?: SwitcherDropdownFooterAction[];
    isLoading?: boolean;
    items?: SwitcherDropdownItem[];
    emptyMessage?: string;
    onSelect?: (id: string) => void;
    renderTrigger?: (state: {
      isDisabled: boolean;
      isOpen: boolean;
    }) => ReactNode;
  }) => {
    capturedFooterActions = footerActions;
    capturedItems = items;
    capturedIsLoading = isLoading;
    capturedEmptyMessage = emptyMessage;
    capturedOnSelect = onSelect;
    return (
      <div data-testid="switcher-dropdown">
        {renderTrigger?.({ isDisabled: false, isOpen: false })}
      </div>
    );
  },
}));

const TWO_ORGS = [
  {
    brand: null,
    id: 'org_alpha',
    // Server marks Bravo active (lastUsedOrganizationId), but the URL is Alpha —
    // the URL must win so the checkmark tracks what the user is viewing.
    isActive: false,
    isOwner: true,
    label: 'Alpha',
    slug: 'alpha',
  },
  {
    brand: null,
    id: 'org_bravo',
    isActive: true,
    isOwner: false,
    label: 'Bravo',
    slug: 'bravo',
  },
];

function renderSwitcher() {
  return render(
    <OrganizationSwitcher subscriptionTier={mockSubscriptionTier} />,
  );
}

describe('OrganizationSwitcher', () => {
  it('shows the chosen organization in the trigger at once, before the switch is confirmed', () => {
    mockOrganizations = TWO_ORGS;
    mockOrganizationStatus = 'switching';
    mockConfirmedOrganizationId = null;
    mockPendingOrganizationId = 'org_alpha';
    renderSwitcher();

    expect(
      screen.getByRole('button', { name: 'Switch organization, Alpha' }),
    ).toBeInTheDocument();
    expect(capturedItems.find((item) => item.isActive)?.id).toBe('org_alpha');
  });

  it('tells the member once when the API refused the switch', () => {
    const failure = { kind: 'activation' } as const;
    mockSwitchFailure = failure;
    const { rerender } = renderSwitcher();
    rerender(<OrganizationSwitcher subscriptionTier={mockSubscriptionTier} />);

    expect(mockNotifyError).toHaveBeenCalledTimes(1);
    expect(mockNotifyError).toHaveBeenCalledWith(
      'Could not switch organization.',
    );
  });

  beforeEach(() => {
    mockSearch = '';
    capturedFooterActions = [];
    capturedItems = [];
    capturedIsLoading = undefined;
    capturedEmptyMessage = undefined;
    capturedOnSelect = undefined;
    mockIsSubscriptionActive = true;
    mockIsSuperAdmin = false;
    mockDesktop = false;
    mockPlatformRole = 'USER';
    mockExternalPath.mockReset().mockResolvedValue(undefined);
    mockIsAccessLoading = false;
    mockSubscriptionTier = 'scale';
    mockOrganizationStatus = 'matched';
    mockParams = { orgSlug: 'acme-org' };
    mockPathname = '/acme-org/~/agent/new';
    mockGetMyOrganizations.mockReset();
    mockSwitchOrganization.mockReset();
    mockPush.mockReset();
    mockPrefetch.mockReset();
    mockNotifyError.mockReset();
    mockPendingOrganizationId = null;
    mockSwitchFailure = null;
    mockOrganizations = [
      {
        brand: null,
        id: 'org_1',
        isActive: true,
        isOwner: true,
        label: 'Acme Org',
        slug: 'acme-org',
      },
    ];
    mockConfirmedOrganizationId = 'org_1';
    mockSwitchOrganization.mockImplementation(async (organizationId) => {
      return (
        mockOrganizations.find(
          (organization) => organization.id === organizationId,
        )?.slug ?? null
      );
    });

    // jsdom does not implement navigation; provide sp'able assign/reload.
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { assign: vi.fn(), reload: vi.fn() },
      writable: true,
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('falls back to the initial-letter avatar when the active org logo fails to load', async () => {
    const logoUrl = 'https://cdn.test/logos/acme.png?Signature=expired';
    failingImageUrls.add(logoUrl);
    mockOrganizations = [
      {
        brand: null,
        id: 'org_1',
        isActive: true,
        isOwner: true,
        label: 'Acme Org',
        logoUrl,
        slug: 'acme-org',
      },
    ] as typeof mockOrganizations;
    renderSwitcher();

    await waitFor(() => {
      expect(
        screen.getByTestId('organization-switcher-trigger'),
      ).toHaveTextContent('A');
    });
    expect(screen.queryByAltText('Acme Org')).not.toBeInTheDocument();
  });

  it('shows the active org logo when it loads', async () => {
    mockOrganizations = [
      {
        brand: null,
        id: 'org_1',
        isActive: true,
        isOwner: true,
        label: 'Acme Org',
        logoUrl: 'https://cdn.test/logos/acme.png?Signature=fresh',
        slug: 'acme-org',
      },
    ] as typeof mockOrganizations;
    renderSwitcher();

    expect(await screen.findByAltText('Acme Org')).toBeInTheDocument();
  });

  it('loads organizations and exposes contextual row settings action', async () => {
    renderSwitcher();

    await waitFor(() => {
      expect(capturedItems).toHaveLength(1);
    });

    expect(capturedItems[0]?.label).toBe('Acme Org');
    expect(capturedItems[0]?.trailingAction?.ariaLabel).toBe(
      'Open Acme Org settings',
    );
    expect(capturedFooterActions.map((action) => action.label)).toEqual([
      'New Organization',
    ]);

    expect(capturedItems[0]?.trailingAction?.href).toBe(
      '/acme-org/~/workspace/overview?settings=organization%2Fgeneral',
    );
    expect(capturedItems[0]?.extraTrailingActions?.[0]?.href).toBe(
      '/acme-org/~/workspace/overview?connectors=agents',
    );
    expect(capturedItems[0]?.trailingAction?.target).toBeUndefined();
  });

  it('hides organization creation when the subscription is inactive', async () => {
    mockIsSubscriptionActive = false;

    renderSwitcher();

    await waitFor(() => {
      expect(capturedItems).toHaveLength(1);
    });

    expect(capturedFooterActions).toEqual([]);
  });

  it('hides organization creation when the plan has reached its org limit', async () => {
    mockSubscriptionTier = 'free';

    renderSwitcher();

    await waitFor(() => {
      expect(capturedItems).toHaveLength(1);
    });

    expect(capturedFooterActions).toEqual([]);
  });

  it.each(['free', null])(
    'allows an unsubscribed platform superadmin to create beyond the %s plan limit',
    (tier) => {
      mockIsSuperAdmin = true;
      mockIsSubscriptionActive = false;
      mockSubscriptionTier = tier;

      renderSwitcher();

      expect(capturedFooterActions.map((action) => action.label)).toEqual([
        'New Organization',
      ]);
    },
  );

  it('allows a subscribed platform superadmin to create beyond the plan limit', () => {
    mockIsSuperAdmin = true;
    mockSubscriptionTier = 'free';

    renderSwitcher();

    expect(capturedFooterActions.map((action) => action.label)).toEqual([
      'New Organization',
    ]);
  });

  it.each(['access', 'organizations'])(
    'hides creation for a platform superadmin while %s are loading',
    (loading) => {
      mockIsSuperAdmin = true;
      mockIsSubscriptionActive = false;
      mockIsAccessLoading = loading === 'access';
      mockOrganizationStatus =
        loading === 'organizations' ? 'loading' : 'matched';

      renderSwitcher();

      expect(capturedFooterActions).toEqual([]);
    },
  );

  it('allows organization creation when a capped plan only belongs to another org', async () => {
    mockSubscriptionTier = 'free';
    mockOrganizations = [
      {
        brand: null,
        id: 'org_member',
        isActive: true,
        isOwner: false,
        label: 'Client Org',
        slug: 'client-org',
      },
    ];
    mockConfirmedOrganizationId = 'org_member';

    renderSwitcher();

    await waitFor(() => {
      expect(capturedItems).toHaveLength(1);
    });

    expect(capturedFooterActions.map((action) => action.label)).toEqual([
      'New Organization',
    ]);
  });

  it('allows organization creation on unlimited-org tiers', async () => {
    mockSubscriptionTier = 'scale';

    renderSwitcher();

    await waitFor(() => {
      expect(capturedItems).toHaveLength(1);
    });

    expect(capturedFooterActions.map((action) => action.label)).toEqual([
      'New Organization',
    ]);
  });

  it('offers creation from an unsubscribed desktop workspace to a platform superadmin', () => {
    mockDesktop = true;
    mockPlatformRole = 'SUPERADMIN';
    mockIsSubscriptionActive = false;
    mockOrganizations = TWO_ORGS;
    mockConfirmedOrganizationId = 'org_bravo';
    renderSwitcher();
    expect(capturedFooterActions[0]?.label).toBe('New Organization');
    act(() => capturedFooterActions[0]?.onAction());
    expect(mockExternalPath).toHaveBeenCalledWith(
      expect.stringMatching(/^\/bravo\/.*\?createOrganization=1$/),
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it.each([true, false])(
    'checks browser authorization before consuming the desktop intent (admin %s)',
    async (allowed) => {
      Object.defineProperty(window, 'location', {
        value: browserLocation,
        configurable: true,
      });
      mockIsSuperAdmin = allowed;
      mockIsSubscriptionActive = false;
      mockSearch = 'createOrganization=1&keep=yes';
      window.history.replaceState(null, '', `/?${mockSearch}`);
      renderSwitcher();
      if (allowed) {
        expect(
          await screen.findByRole('dialog', { name: 'title' }),
        ).toBeInTheDocument();
        fireEvent.click(screen.getByText('cancel'));
      } else {
        expect(
          screen.getByRole('dialog', { name: 'createUnavailable' }),
        ).toBeInTheDocument();
        expect(screen.queryByLabelText(/nameLabel/)).not.toBeInTheDocument();
        expect(capturedFooterActions).toEqual([]);
        fireEvent.keyDown(document, { key: 'Escape' });
      }
      expect(window.location.search).toBe('?keep=yes');
      window.history.replaceState(null, '', '/');
    },
  );

  it('loads the create dialog only when New Organization is chosen', async () => {
    mockSubscriptionTier = 'scale';

    renderSwitcher();

    await waitFor(() => {
      expect(capturedFooterActions).toHaveLength(1);
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    act(() => capturedFooterActions[0]?.onAction());

    expect(
      await screen.findByRole('dialog', { name: 'title' }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/nameLabel/)).toHaveValue('');
  });

  it('navigates into the new organization after creating it', async () => {
    mockSubscriptionTier = 'scale';
    mockPathname = '/acme-org/~/agent/new';
    mockCreateOrganization.mockResolvedValueOnce({
      brand: { id: 'brand_new', label: 'Globex' },
      organization: { id: 'org_new', label: 'Globex', slug: 'globex' },
    });

    renderSwitcher();

    await waitFor(() => {
      expect(capturedFooterActions).toHaveLength(1);
    });
    act(() => capturedFooterActions[0]?.onAction());

    fireEvent.change(await screen.findByLabelText(/nameLabel/), {
      target: { value: 'Globex' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'create' }));

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith('/globex/~/agent/new');
    });
    expect(window.location.reload).not.toHaveBeenCalled();
  });

  it('shows a failed create as a destructive alert in the dialog', async () => {
    mockSubscriptionTier = 'scale';
    mockCreateOrganization.mockRejectedValueOnce(new Error('network'));

    renderSwitcher();

    await waitFor(() => {
      expect(capturedFooterActions).toHaveLength(1);
    });
    act(() => capturedFooterActions[0]?.onAction());

    fireEvent.change(await screen.findByLabelText(/nameLabel/), {
      target: { value: 'Globex' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'create' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(
      'Could not create the organization. Try again.',
    );
    expect(alert.querySelector('[data-slot="alert-icon"]')).not.toBeNull();
  });

  it('renders the organization as a keyboard-operable h-8 chip', async () => {
    renderSwitcher();

    const trigger = await screen.findByRole('button', {
      name: 'Switch organization, Acme Org',
    });

    // A native button: Enter and Space open the menu without extra handlers.
    expect(trigger.tagName).toBe('BUTTON');
    expect(trigger).toHaveAttribute('type', 'button');
    expect(trigger).toHaveTextContent('Acme Org');
    expect(trigger).toHaveClass('h-8', 'max-w-full');
    expect(trigger).not.toHaveClass('size-9');
    expect(trigger).toHaveAttribute('title', 'Acme Org');
  });

  it('passes the context loading state to the dropdown', async () => {
    mockOrganizationStatus = 'loading';
    mockOrganizations = [];
    mockConfirmedOrganizationId = null;

    renderSwitcher();

    expect(capturedIsLoading).toBe(true);
    expect(capturedItems).toEqual([]);
    expect(capturedEmptyMessage).toBe('No organizations');
  });

  it('marks only the organization confirmed by routed context active', async () => {
    mockParams = { orgSlug: 'alpha' };
    mockOrganizations = TWO_ORGS;
    mockConfirmedOrganizationId = 'org_alpha';

    renderSwitcher();

    await waitFor(() => {
      expect(capturedItems).toHaveLength(2);
    });

    const alpha = capturedItems.find((item) => item.id === 'org_alpha');
    const bravo = capturedItems.find((item) => item.id === 'org_bravo');
    expect(alpha?.isActive).toBe(true);
    expect(bravo?.isActive).toBe(false);
  });

  it('uses confirmed context rather than optimistic route state', async () => {
    mockParams = {};
    mockOrganizations = TWO_ORGS;
    mockConfirmedOrganizationId = 'org_bravo';

    renderSwitcher();

    await waitFor(() => {
      expect(capturedItems).toHaveLength(2);
    });

    const alpha = capturedItems.find((item) => item.id === 'org_alpha');
    const bravo = capturedItems.find((item) => item.id === 'org_bravo');
    expect(alpha?.isActive).toBe(false);
    expect(bravo?.isActive).toBe(true);
  });

  it('does not infer an active organization when context is unresolved', async () => {
    mockParams = { orgSlug: 'default' };
    mockOrganizations = [
      {
        brand: null,
        id: 'org_solo',
        isActive: false,
        isOwner: true,
        label: 'Solo Org',
        slug: 'solo-org',
      },
    ];
    mockConfirmedOrganizationId = null;

    renderSwitcher();

    await waitFor(() => {
      expect(capturedItems).toHaveLength(1);
    });

    expect(capturedItems[0]).toEqual(
      expect.objectContaining({ id: 'org_solo', isActive: false }),
    );
  });

  it('persists the switch and client-navigates to the same surface in the target org', async () => {
    mockParams = { orgSlug: 'alpha' };
    mockPathname = '/alpha/moonrise/library/assets';
    mockOrganizations = TWO_ORGS;
    mockConfirmedOrganizationId = 'org_alpha';

    renderSwitcher();

    await waitFor(() => {
      expect(capturedOnSelect).toBeDefined();
    });

    capturedOnSelect?.('org_bravo');

    await waitFor(() => {
      expect(mockSwitchOrganization).toHaveBeenCalledWith('org_bravo');
    });
    expect(mockPrefetch).toHaveBeenCalledWith('/bravo/~/library/assets');
    expect(mockPush).toHaveBeenCalledWith('/bravo/~/library/assets');
    expect(window.location.assign).not.toHaveBeenCalled();
    expect(window.location.reload).not.toHaveBeenCalled();
  });

  it('follows where the member went while the switch was confirming', async () => {
    mockParams = { orgSlug: 'alpha' };
    mockPathname = '/alpha/moonrise/library/assets';
    mockSearch = 'settings=organization:general';
    mockOrganizations = TWO_ORGS;
    mockConfirmedOrganizationId = 'org_alpha';
    let confirmSwitch: (slug: string) => void = () => undefined;
    mockSwitchOrganization.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          confirmSwitch = resolve;
        }),
    );

    const view = renderSwitcher();
    await waitFor(() => expect(capturedOnSelect).toBeDefined());
    capturedOnSelect?.('org_bravo');
    expect(mockPrefetch).toHaveBeenCalledWith(
      '/bravo/~/library/assets?settings=organization%3Ageneral',
    );

    // The member closes Settings and opens Analytics before the API answers.
    mockPathname = '/alpha/moonrise/analytics';
    mockSearch = '';
    view.rerender(
      <OrganizationSwitcher subscriptionTier={mockSubscriptionTier} />,
    );
    await act(async () => confirmSwitch('bravo'));

    expect(mockPush).toHaveBeenCalledWith('/bravo/~/analytics');
  });

  it('ignores selecting the already-active org', async () => {
    mockParams = { orgSlug: 'alpha' };
    mockOrganizations = TWO_ORGS;
    mockConfirmedOrganizationId = 'org_alpha';

    renderSwitcher();

    await waitFor(() => {
      expect(capturedOnSelect).toBeDefined();
    });

    capturedOnSelect?.('org_alpha');

    await waitFor(() => {
      expect(capturedItems).toHaveLength(2);
    });
    expect(mockSwitchOrganization).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
    expect(window.location.assign).not.toHaveBeenCalled();
  });
});
