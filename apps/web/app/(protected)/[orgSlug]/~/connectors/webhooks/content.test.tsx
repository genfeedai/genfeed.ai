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
  const { createTranslateFromCatalog } = await import(
    '@ui/tests/next-intl.stub'
  );
  const { mergeMessagesWithEnglish } = await import(
    '../../../../../../i18n/messages'
  );
  const { default: connectors } = await import(
    '../../../../../../messages/de/pages/connectors.json'
  );
  const translateGerman = createTranslateFromCatalog(
    mergeMessagesWithEnglish({
      pages: { connectors },
    }) as unknown as Parameters<typeof createTranslateFromCatalog>[0],
  );

  return {
    useTranslations: (namespace: string) =>
      (mocks.locale === 'de' ? translateGerman : translateFromCatalog)(
        namespace,
      ),
  };
});

const mocks = vi.hoisted(() => ({
  getSettings: vi.fn(),
  isReady: true,
  locale: 'en',
  loggerError: vi.fn(),
  modalScope: null as null | Record<string, unknown>,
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

vi.mock('@/components/shell/modal-organization-scope.context', () => ({
  useOptionalModalOrganizationScope: () => mocks.modalScope,
}));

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
    mocks.locale = 'en';
    mocks.modalScope = null;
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
      within(page).getByRole('checkbox', { name: 'Targets: Failed' }),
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

  it('names each event checkbox by its group and event in the reader’s language', async () => {
    mocks.locale = 'de';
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

    expect(
      within(page).getByRole('checkbox', {
        name: 'Veröffentlichungen: Veröffentlicht',
      }),
    ).toBeChecked();
    const failed = within(page).getByRole('checkbox', {
      name: 'Ziele: Fehlgeschlagen',
    });
    expect(failed).not.toBeChecked();
    fireEvent.click(failed);
    fireEvent.click(within(page).getByRole('button', { name: 'Speichern' }));
    await waitFor(() =>
      expect(mocks.patchSettings).toHaveBeenCalledWith(
        'org-1',
        expect.objectContaining({
          webhookEventTypes: ['release.published', 'target.failed'],
        }),
      ),
    );
  });

  it('keeps an organization closed until its settings have loaded', async () => {
    const organizations = [
      { id: 'org-1', label: 'Acme', logoUrl: null },
      { id: 'org-2', label: 'Beta', logoUrl: null },
    ];
    mocks.modalScope = {
      fulfilledSettings: [savedSettings],
      // Acme's settings came back; Beta's are still on their way.
      getSettingsForOrganization: (id: string) =>
        id === 'org-1' ? savedSettings : null,
      isAllOrganizations: true,
      isLoadingAllSettings: false,
      organizations,
      refreshAllSettings: vi.fn(),
    };

    render(<SettingsWebhooksPage />, { wrapper: queryClientWrapper() });

    const table = await screen.findByRole('table', { name: 'Endpoints' });
    const betaRow = within(table).getByText('Beta').closest('tr');
    if (!betaRow) throw new Error('Beta row missing');
    fireEvent.click(betaRow);
    fireEvent.keyDown(betaRow, { key: 'Enter' });
    expect(
      within(betaRow).getByRole('button', { name: 'Edit Beta endpoint' }),
    ).toBeDisabled();
    expect(screen.queryByTestId('webhook-edit-page')).not.toBeInTheDocument();

    const acmeRow = within(table).getByText('Acme').closest('tr');
    if (!acmeRow) throw new Error('Acme row missing');
    fireEvent.keyDown(acmeRow, { key: 'Enter' });
    expect(await screen.findByTestId('webhook-edit-page')).toBeInTheDocument();
  });

  it('steps back from an open editor whose settings are gone after a scope switch', async () => {
    mocks.getSettings.mockResolvedValue(savedSettings);
    const view = render(<SettingsWebhooksPage />, {
      wrapper: queryClientWrapper(),
    });
    fireEvent.click(
      await screen.findByText('https://hooks.example.com/genfeed'),
    );
    expect(await screen.findByTestId('webhook-edit-page')).toBeInTheDocument();

    // All organizations, before any organization's settings have come back.
    mocks.modalScope = {
      fulfilledSettings: [],
      getSettingsForOrganization: () => null,
      isAllOrganizations: true,
      isLoadingAllSettings: true,
      organizations: [{ id: 'org-1', label: 'Acme', logoUrl: null }],
      refreshAllSettings: vi.fn(),
    };
    view.rerender(<SettingsWebhooksPage />);

    expect(screen.queryByTestId('webhook-edit-page')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(mocks.patchSettings).not.toHaveBeenCalled();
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
