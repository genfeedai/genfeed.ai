import '@testing-library/jest-dom/vitest';
import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import {
  fireEvent,
  render as rtlRender,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SettingsIntegrationsPage from './content';

const mocks = vi.hoisted(() => ({
  authedServices: new WeakMap<
    (token: string) => unknown,
    () => Promise<unknown>
  >(),
  desktop: false,
  getByokAllProviders: vi.fn(),
  isBillingEnabled: true,
  isReady: true,
  loggerError: vi.fn(),
  notificationsError: vi.fn(),
  notificationsSuccess: vi.fn(),
  organizationId: 'org-1',
  removeByokProviderKey: vi.fn(),
  saveByokProviderKey: vi.fn(),
  subscriptionTier: 'scale' as string | undefined,
  validateByokProviderKey: vi.fn(),
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    isReady: mocks.isReady,
    organizationId: mocks.organizationId,
    settings: { subscriptionTier: mocks.subscriptionTier },
  }),
}));

vi.mock(
  '@genfeedai/contexts/user/organization-context/organization-context',
  () => ({
    useRoutedOrganization: () => ({
      organizations: [{ id: 'org-1', label: 'Acme', logoUrl: null }],
    }),
  }),
);

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@genfeedai/config/license', () => ({
  hasOrganizationBillingHint: () => mocks.isBillingEnabled,
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ orgHref: (path: string) => `/acme/~${path}` }),
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: (factory: (token: string) => unknown) => {
    const existingService = mocks.authedServices.get(factory);
    if (existingService) {
      return existingService;
    }
    const service = async () => factory('test-token');
    mocks.authedServices.set(factory, service);
    return service;
  },
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: mocks.loggerError },
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      error: mocks.notificationsError,
      success: mocks.notificationsSuccess,
    }),
  },
}));

vi.mock('@services/organization/organizations.service', () => ({
  OrganizationsService: {
    getInstance: () => ({
      getByokAllProviders: mocks.getByokAllProviders,
      removeByokProviderKey: mocks.removeByokProviderKey,
      saveByokProviderKey: mocks.saveByokProviderKey,
      validateByokProviderKey: mocks.validateByokProviderKey,
    }),
  },
}));

vi.mock('lucide-react', () => ({
  Archive: () => <span data-testid="hi-archive" />,
  Ban: () => <span data-testid="hi-ban" />,
  CircleAlert: () => <span data-testid="hi-circle-alert" />,
  CircleCheck: () => <span data-testid="hi-circle-check" />,
  CircleX: () => <span data-testid="hi-circle-x" />,
  ChevronDown: () => <span data-testid="hi-chevron-down" />,
  ChevronRight: () => <span data-testid="hi-chevron-right" />,
  Clipboard: () => <span data-testid="hi-clipboard-document" />,
  Clock3: () => <span data-testid="hi-clock" />,
  Ellipsis: () => <span data-testid="hi-ellipsis" />,
  Eye: () => <span data-testid="hi-eye" />,
  Info: () => <span data-testid="hi-info" />,
  ListTodo: () => <span data-testid="hi-list-todo" />,
  LoaderCircle: () => <span data-testid="hi-loader" />,
  Lock: () => <span data-testid="hi-lock" />,
  Pause: () => <span data-testid="hi-pause" />,
  Play: () => <span data-testid="hi-play" />,
  Plus: () => <span data-testid="hi-plus" />,
  RefreshCw: () => <span data-testid="hi-arrow-path" />,
  RotateCcw: () => <span data-testid="hi-rotate" />,
  TimerOff: () => <span data-testid="hi-timer-off" />,
  TriangleAlert: () => <span data-testid="hi-triangle-alert" />,
  Trash2: () => <span data-testid="hi-trash" />,
  X: () => <span data-testid="hi-x-mark" />,
}));

vi.mock('@ui/card/Card', () => ({
  default: ({
    children,
    className,
  }: {
    children: ReactNode;
    className?: string;
  }) => (
    <div className={className} data-testid="card">
      {children}
    </div>
  ),
}));

vi.mock('@genfeedai/config/deployment', () => ({
  isDesktopClient: () => mocks.desktop,
  isSelfHostedDeployment: () => false,
}));

vi.mock('@/components/desktop/DesktopServerSettings', () => ({
  default: () => <div>Desktop server settings</div>,
}));

function render(ui: ReactElement, client = createTestQueryClient()) {
  return rtlRender(ui, { wrapper: queryClientWrapper(client) });
}

function providerStatuses() {
  return [
    {
      description: 'Hosted open-source image, video, and audio models',
      docsUrl: 'https://replicate.com/account/api-tokens',
      hasKey: true,
      isEnabled: true,
      isValid: true,
      label: 'Replicate',
      maskedKey: 'r8_****1234',
      provider: 'replicate',
      requiresSecret: true,
    },
    {
      description: 'Language, image, audio, and video models',
      docsUrl: 'https://platform.openai.com/api-keys',
      hasKey: false,
      isEnabled: false,
      isValid: false,
      label: 'OpenAI',
      maskedKey: null,
      provider: 'openai',
      requiresSecret: false,
    },
    {
      description: 'Hosted image, video, and audio models',
      docsUrl: 'https://fal.ai/dashboard/keys',
      hasKey: false,
      isEnabled: false,
      isValid: false,
      label: 'fal.ai',
      maskedKey: null,
      provider: 'fal',
      requiresSecret: false,
    },
  ];
}

describe('SettingsIntegrationsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.desktop = false;
    mocks.isBillingEnabled = true;
    mocks.isReady = true;
    mocks.subscriptionTier = 'scale';
    mocks.organizationId = 'org-1';
    mocks.getByokAllProviders.mockResolvedValue(providerStatuses());
    mocks.removeByokProviderKey.mockResolvedValue({});
    mocks.saveByokProviderKey.mockResolvedValue({});
    mocks.validateByokProviderKey.mockResolvedValue({ isValid: true });
  });

  it('lists providers in a bordered list, the key under the name and the organization avatar beside it', async () => {
    render(<SettingsIntegrationsPage />);

    expect(await screen.findByText('OpenAI')).toBeInTheDocument();
    expect(screen.getByTestId('integrations-list')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(
      within(screen.getByTestId('provider-replicate')).getByTestId(
        'provider-key-organization',
      ),
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId('provider-openai')).queryByTestId(
        'provider-key-organization',
      ),
    ).not.toBeInTheDocument();
    expect(screen.getByText('Replicate')).toBeInTheDocument();
    expect(screen.getByText('r8_****1234')).toBeInTheDocument();
    expect(
      within(screen.getByTestId('provider-openai')).getByText(
        'Language, image, audio, and video models',
      ),
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId('provider-replicate')).getByText(
        'Hosted open-source image, video, and audio models',
      ),
    ).toBeInTheDocument();

    const list = screen.getByTestId('integrations-list');
    const renderedProviderIds = Array.from(
      list.querySelectorAll('[data-testid^="provider-"]'),
    )
      .map((element) => element.getAttribute('data-testid'))
      .filter((id) => id !== 'provider-key-organization');
    expect(renderedProviderIds).toEqual([
      'provider-fal',
      'provider-openai',
      'provider-replicate',
    ]);
    expect(
      screen.queryByText(/server-configured providers by default/),
    ).not.toBeInTheDocument();
  });

  it('validates and saves a provider key, then refreshes provider statuses', async () => {
    render(<SettingsIntegrationsPage />);

    await screen.findByText('OpenAI');
    fireEvent.click(screen.getByRole('button', { name: 'Add OpenAI key' }));
    // The key form opens in place, never as a dialog over the modal.
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(
      screen.getByRole('region', { name: 'Add OpenAI key' }),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('Enter API key...'), {
      target: { value: 'sk-test' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Validate and save' }));

    await waitFor(() => {
      expect(mocks.validateByokProviderKey).toHaveBeenCalled();
      expect(mocks.saveByokProviderKey).toHaveBeenCalled();
      expect(mocks.notificationsSuccess).toHaveBeenCalledWith(
        'OpenAI API key saved',
      );
    });
  });

  it('offers Vexqo through the existing provider-key flow and refreshes the connected card', async () => {
    const vexqo = {
      description: 'Meta Ad Library research and analytics',
      docsUrl: 'https://vexqo.dev/meta-ad-library-api/',
      hasKey: false,
      isEnabled: false,
      isValid: false,
      label: 'Vexqo',
      maskedKey: null,
      provider: 'vexqo',
      requiresSecret: false,
    };
    mocks.getByokAllProviders
      .mockResolvedValueOnce([vexqo])
      .mockResolvedValue([
        { ...vexqo, hasKey: true, isEnabled: true, maskedKey: 'fixture-****' },
      ]);
    render(<SettingsIntegrationsPage />);
    await screen.findByText('Vexqo');
    fireEvent.click(screen.getByRole('button', { name: 'Add Vexqo key' }));
    fireEvent.change(screen.getByPlaceholderText('Enter API key...'), {
      target: { value: 'fixture-key' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Validate and save' }));
    expect(await screen.findByText('fixture-****')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Vexqo key actions' }),
    ).toBeInTheDocument();
    // The form closes once the key is saved.
    expect(screen.queryByTestId('provider-key-form')).not.toBeInTheDocument();
  });

  it('shows the Pro upgrade prompt and blocks new keys on the free tier', async () => {
    mocks.subscriptionTier = 'free';

    render(<SettingsIntegrationsPage />);

    await screen.findByText('OpenAI');
    expect(
      screen.getByText('Bring your own keys is included from Pro'),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Get Pro' })).toHaveAttribute(
      'href',
      expect.stringContaining('settings=organization%2Fsubscription'),
    );
    expect(
      screen.queryByRole('button', { name: 'Add OpenAI key' }),
    ).not.toBeInTheDocument();
    fireEvent.pointerDown(
      screen.getByRole('button', { name: 'Replicate key actions' }),
    );
    expect(
      screen.queryByRole('menuitem', { name: 'Replace key' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('menuitem', { name: 'Remove key' }),
    ).toBeInTheDocument();
  });

  it('lets the plan the upgrade prompt names add keys', async () => {
    mocks.subscriptionTier = 'pro';

    render(<SettingsIntegrationsPage />);

    await screen.findByText('OpenAI');
    expect(
      screen.queryByText('Bring your own keys is included from Pro'),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Add OpenAI key' }),
    ).toBeInTheDocument();
  });

  it('never gates BYOK on deployments without organization billing', async () => {
    mocks.isBillingEnabled = false;
    mocks.subscriptionTier = 'free';

    render(<SettingsIntegrationsPage />);

    await screen.findByText('OpenAI');
    expect(
      screen.queryByText('Bring your own keys is included from Pro'),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Add OpenAI key' }),
    ).toBeInTheDocument();
  });

  it('renders desktop server settings without waiting for organization readiness', () => {
    mocks.desktop = true;
    mocks.isReady = false;
    mocks.organizationId = '';

    render(<SettingsIntegrationsPage />);

    expect(screen.getByText('Desktop server settings')).toBeInTheDocument();
    expect(mocks.getByokAllProviders).not.toHaveBeenCalled();
  });

  it('paints the cached provider cards at once when Integrations is reopened', async () => {
    const client = createTestQueryClient();
    const firstVisit = render(<SettingsIntegrationsPage />, client);
    await screen.findByText('OpenAI');
    firstVisit.unmount();

    mocks.getByokAllProviders.mockReturnValue(new Promise(() => {}));
    render(<SettingsIntegrationsPage />, client);

    expect(screen.getByText('OpenAI')).toBeInTheDocument();
    expect(screen.getByText('r8_****1234')).toBeInTheDocument();
  });

  it('never shows one organization provider keys under another', async () => {
    const client = createTestQueryClient();
    const firstVisit = render(<SettingsIntegrationsPage />, client);
    await screen.findByText('OpenAI');
    firstVisit.unmount();

    mocks.organizationId = 'org-2';
    mocks.getByokAllProviders.mockReturnValue(new Promise(() => {}));
    render(<SettingsIntegrationsPage />, client);

    expect(screen.queryByText('OpenAI')).not.toBeInTheDocument();
    expect(screen.queryByText('r8_****1234')).not.toBeInTheDocument();
  });

  it('shows the refreshed key after removing one', async () => {
    mocks.getByokAllProviders
      .mockResolvedValueOnce(providerStatuses())
      .mockResolvedValueOnce(
        providerStatuses().map((status) =>
          status.provider === 'replicate'
            ? { ...status, hasKey: false, maskedKey: null }
            : status,
        ),
      );
    render(<SettingsIntegrationsPage />);

    await screen.findByText('r8_****1234');
    fireEvent.pointerDown(
      screen.getByRole('button', { name: 'Replicate key actions' }),
    );
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove key' }));

    await waitFor(() =>
      expect(screen.queryByText('r8_****1234')).not.toBeInTheDocument(),
    );
  });
});
