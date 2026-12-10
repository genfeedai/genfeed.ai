import '@testing-library/jest-dom/vitest';
import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SettingsWebhooksPage from './content';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../../tests/next-intl.stub'
  );

  return { useTranslations: translateFromCatalog };
});

const mocks = vi.hoisted(() => ({
  getSettings: vi.fn(),
  isReady: true,
  loggerError: vi.fn(),
  notificationsError: vi.fn(),
  notificationsSuccess: vi.fn(),
  organizationId: 'org-1',
  patchSettings: vi.fn(),
  testWebhookDelivery: vi.fn(),
}));

vi.mock(
  '@genfeedai/contexts/user/organization-context/organization-context',
  () => ({
    useRoutedOrganization: () => ({
      organizations: [{ id: 'org-1', label: 'Acme', logoUrl: null }],
    }),
  }),
);

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    isReady: mocks.isReady,
    organizationId: mocks.organizationId,
  }),
}));

// The real hook returns a referentially stable callback; the mock must too,
// or every render re-fires the load effect and it never settles.
const getServiceStable = vi.hoisted(() => {
  let factoryRef: (token: string) => unknown;
  const getService = async () => factoryRef('test-token');
  return {
    getService,
    setFactory: (factory: (token: string) => unknown) => {
      factoryRef = factory;
    },
  };
});

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: (factory: (token: string) => unknown) => {
    getServiceStable.setFactory(factory);
    return getServiceStable.getService;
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
      getSettings: mocks.getSettings,
      patchSettings: mocks.patchSettings,
      testWebhookDelivery: mocks.testWebhookDelivery,
    }),
  },
}));

describe('SettingsWebhooksPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isReady = true;
  });

  const savedSettings = {
    isWebhookEnabled: true,
    webhookDeliveryStatus: {
      completedAt: '2026-12-08T22:12:00.000Z',
      deliveryId: 'delivery-1',
      event: 'release.published',
      status: 'delivered',
      statusCode: 200,
    },
    webhookEndpoint: 'https://hooks.example.com/genfeed',
    webhookEventTypes: ['release.published'],
  };

  it("lists the organization's endpoint as a table row, with its URL under the name", async () => {
    mocks.getSettings.mockResolvedValue(savedSettings);

    render(<SettingsWebhooksPage />, { wrapper: queryClientWrapper() });

    const table = await screen.findByRole('table', { name: 'Endpoints' });
    expect(
      await within(table).findByText('https://hooks.example.com/genfeed'),
    ).toBeInTheDocument();
    expect(within(table).getByText('Acme')).toBeInTheDocument();
    expect(within(table).getByText('On')).toBeInTheDocument();
    expect(within(table).getByText('1')).toBeInTheDocument();
  });

  it('says when no endpoint is set up yet', async () => {
    mocks.getSettings.mockResolvedValue({
      isWebhookEnabled: false,
      webhookDeliveryStatus: null,
      webhookEndpoint: '',
      webhookEventTypes: [],
    });

    render(<SettingsWebhooksPage />, { wrapper: queryClientWrapper() });

    expect(await screen.findByText('No endpoint yet')).toBeInTheDocument();
    expect(screen.getByText('Not set up')).toBeInTheDocument();
  });

  it('opens the edit page in place, events grouped, and saves back to the list', async () => {
    mocks.getSettings.mockResolvedValue(savedSettings);
    mocks.patchSettings.mockResolvedValue({
      ...savedSettings,
      webhookEventTypes: ['release.published', 'target.failed'],
    });

    render(<SettingsWebhooksPage />, { wrapper: queryClientWrapper() });

    fireEvent.click(
      await screen.findByText('https://hooks.example.com/genfeed'),
    );

    const page = await screen.findByTestId('webhook-edit-page');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(within(page).getByLabelText('URL')).toHaveValue(
      'https://hooks.example.com/genfeed',
    );
    expect(within(page).getByText('Releases')).toBeInTheDocument();
    expect(within(page).getByText('Workflows')).toBeInTheDocument();
    expect(
      within(page).getByRole('button', { name: 'Send test' }),
    ).toBeEnabled();

    fireEvent.click(
      within(page).getByRole('checkbox', { name: 'Target failed' }),
    );
    fireEvent.click(within(page).getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(mocks.patchSettings).toHaveBeenCalledWith(
        'org-1',
        expect.objectContaining({
          webhookEventTypes: ['release.published', 'target.failed'],
        }),
      ),
    );
    expect(await screen.findByRole('table')).toBeInTheDocument();
  });

  it('paints the cached endpoint at once when coming back', async () => {
    mocks.getSettings.mockResolvedValue(savedSettings);
    const client = createTestQueryClient();
    const firstVisit = render(<SettingsWebhooksPage />, {
      wrapper: queryClientWrapper(client),
    });
    await screen.findByText('https://hooks.example.com/genfeed');
    firstVisit.unmount();

    mocks.getSettings.mockReturnValue(new Promise(() => {}));
    render(<SettingsWebhooksPage />, { wrapper: queryClientWrapper(client) });

    expect(
      screen.getByText('https://hooks.example.com/genfeed'),
    ).toBeInTheDocument();
  });
});
