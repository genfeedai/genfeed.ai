import { paginatedResponse } from '@app-tests/paginated-response';
import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import type { IPaginatedResponse } from '@genfeedai/contracts/interfaces';
import { ApiKey } from '@genfeedai/models/auth/api-key.model';
import '@testing-library/jest-dom/vitest';
import type { QueryClient } from '@tanstack/react-query';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { DialogWindow } from '@ui/primitives/dialog';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SettingsApiKeysPage from './content';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

const mocks = vi.hoisted(() => ({
  authEnabled: true,
  boundFactory: vi.fn(),
  cancelPendingRequests: vi.fn(),
  confirmed: true,
  confirmedId: 'org-1',
  confirmedSlug: 'test-org',
  createApiKey: vi.fn(),
  findAllApiKeys: vi.fn(),
  isReady: true,
  isSelfHosted: false,
  loggerError: vi.fn(),
  notificationsError: vi.fn(),
  notificationsSuccess: vi.fn(),
  organizationId: 'org-1',
  patchApiKey: vi.fn(),
  revokeApiKey: vi.fn(),
  rotateApiKey: vi.fn(),
  routeSlug: 'test-org',
  sessionId: 'session-1',
  status: 'matched',
  tokenWait: null as Promise<void> | null,
  authedServices: new WeakMap<
    (token: string) => unknown,
    () => Promise<unknown>
  >(),
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    brands: [
      { id: 'brand-acme', label: 'Acme' },
      { id: 'brand-zen', label: 'Zen' },
    ],
    isReady: mocks.isReady,
    organizationId: mocks.organizationId,
  }),
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: (factory: (token: string) => unknown) => {
    const existingService = mocks.authedServices.get(factory);

    if (existingService) {
      return existingService;
    }

    const service = async () => {
      await mocks.tokenWait;
      return factory('test-token');
    };
    mocks.authedServices.set(factory, service);
    return service;
  },
}));

vi.mock('@genfeedai/auth-client', () => ({
  isBetterAuthEnabled: () => mocks.authEnabled,
}));
vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({
    orgId: mocks.confirmedId,
    sessionId: mocks.sessionId,
    userId: 'user-1',
  }),
}));
vi.mock('next/navigation', () => ({
  useParams: () => ({ orgSlug: mocks.routeSlug }),
  usePathname: () => '/acme/~/connectors/api-keys',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock(
  '@genfeedai/contexts/user/organization-context/organization-context',
  () => ({
    useRoutedOrganization: () => ({
      confirmedOrganizationId: mocks.confirmedId,
      confirmedOrganizationSlug: mocks.confirmedSlug,
      isRouteConfirmed: mocks.confirmed,
      status: mocks.status,
    }),
  }),
);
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
vi.mock('@services/management/api-keys.service', () => {
  const service = () => ({
    cancelPendingRequests: mocks.cancelPendingRequests,
    createApiKey: mocks.createApiKey,
    findAllPage: mocks.findAllApiKeys,
    patch: mocks.patchApiKey,
    revokeApiKey: mocks.revokeApiKey,
    rotateApiKey: mocks.rotateApiKey,
  });

  return {
    ApiKeysService: {
      forOrganization: (token: string, organizationId: string) => {
        mocks.boundFactory(token, organizationId);
        return service();
      },
      getInstance: () => service(),
    },
  };
});
vi.mock('@genfeedai/config/deployment', () => ({
  isDesktopClient: () => false,
  isSelfHostedDeployment: () => mocks.isSelfHosted,
}));

const NOW = Date.now();
const daysAgo = (days: number) =>
  new Date(NOW - days * 86_400_000).toISOString();

function apiKeys() {
  return [
    new ApiKey({
      createdAt: daysAgo(18),
      id: 'key-weekly',
      keyLastFour: 'x9Lm',
      label: 'Weekly batch',
      lastUsedAt: daysAgo(3),
      metadata: { allowedBrandIds: ['brand-acme'] },
      scopes: ['videos:read', 'videos:create', 'images:read'],
    }),
    new ApiKey({
      createdAt: daysAgo(80),
      id: 'key-legacy',
      keyLastFour: null,
      label: 'Analytics export',
      lastUsedAt: null,
      scopes: ['analytics:read'],
    }),
    new ApiKey({
      createdAt: daysAgo(120),
      expiresAt: daysAgo(31),
      id: 'key-expired',
      keyLastFour: 'Zp40',
      label: 'Old CI key',
      lastUsedAt: daysAgo(40),
      scopes: ['videos:read'],
    }),
  ];
}

function renderPage(
  client: QueryClient = createTestQueryClient(),
  { inWindow = false }: { inWindow?: boolean } = {},
) {
  const Wrapper = queryClientWrapper(client);
  // A new element each time, or React skips the render and nothing re-reads
  // the mocked organization.
  const tree = () => (
    <Wrapper>
      {inWindow ? (
        <DialogWindow backLabel="Back">
          <SettingsApiKeysPage />
        </DialogWindow>
      ) : (
        <SettingsApiKeysPage />
      )}
    </Wrapper>
  );
  const view = render(tree());
  return { ...view, rerenderPage: () => view.rerender(tree()) };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, reject, resolve };
}

async function openPanel(label: string) {
  fireEvent.click(await screen.findByText(label));
  return screen.findByTestId('api-key-panel');
}

describe('SettingsApiKeysPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authEnabled = true;
    mocks.sessionId = 'session-1';
    mocks.routeSlug = mocks.confirmedSlug = 'test-org';
    mocks.confirmedId = 'org-1';
    mocks.confirmed = true;
    mocks.status = 'matched';
    mocks.tokenWait = null;
    mocks.isReady = true;
    mocks.isSelfHosted = false;
    mocks.organizationId = 'org-1';
    mocks.findAllApiKeys.mockResolvedValue(paginatedResponse(apiKeys()));
    mocks.createApiKey.mockResolvedValue({
      id: 'key-new',
      key: 'gf_test_FULLSECRETVALUE',
      label: 'Cursor on laptop',
      scopes: ['videos:read'],
    });
    mocks.rotateApiKey.mockResolvedValue({
      id: 'key-rotated',
      key: 'gf_test_ROTATEDSECRET',
      keyLastFour: 'ECRET',
      label: 'Weekly batch',
      scopes: ['videos:read'],
    });
    mocks.revokeApiKey.mockResolvedValue({
      id: 'key-expired',
      isRevoked: true,
    });
    mocks.patchApiKey.mockResolvedValue({ id: 'key-weekly' });
  });

  describe('scoping', () => {
    it.each(['selected', 'slug', 'confirmation', 'status'])(
      'blocks a %s mismatch and loads after reconciliation',
      async (mismatch) => {
        if (mismatch === 'selected') mocks.organizationId = 'org-other';
        if (mismatch === 'slug') mocks.routeSlug = 'other';
        if (mismatch === 'confirmation') mocks.confirmed = false;
        if (mismatch === 'status') mocks.status = 'reconciling';
        const view = renderPage();
        await act(async () => {});
        expect(mocks.findAllApiKeys).not.toHaveBeenCalled();
        expect(
          screen.queryByRole('button', { name: 'Create key' }),
        ).not.toBeInTheDocument();
        mocks.organizationId = 'org-1';
        mocks.routeSlug = 'test-org';
        mocks.confirmed = true;
        mocks.status = 'matched';
        view.rerenderPage();
        await screen.findByText('Weekly batch');
        expect(mocks.boundFactory).toHaveBeenCalledWith('test-token', 'org-1');
      },
    );

    it('only bypasses confirmation for keyless self-hosting', async () => {
      mocks.isSelfHosted = true;
      mocks.confirmed = false;
      const view = renderPage();
      await act(async () => {});
      expect(mocks.findAllApiKeys).not.toHaveBeenCalled();
      mocks.authEnabled = false;
      view.rerenderPage();
      await screen.findByText('Weekly batch');
      expect(mocks.boundFactory).not.toHaveBeenCalled();
    });

    it('ignores a stale list that lands after switching organization and back', async () => {
      const pending = deferred<IPaginatedResponse<unknown>>();
      mocks.findAllApiKeys.mockReturnValueOnce(pending.promise);
      const view = renderPage();
      await waitFor(() => expect(mocks.findAllApiKeys).toHaveBeenCalled());
      mocks.organizationId = mocks.confirmedId = 'org-2';
      mocks.routeSlug = mocks.confirmedSlug = 'second';
      view.rerenderPage();
      await screen.findByText('Weekly batch');
      mocks.organizationId = mocks.confirmedId = 'org-1';
      mocks.routeSlug = mocks.confirmedSlug = 'test-org';
      view.rerenderPage();
      await screen.findByText('Weekly batch');
      await act(async () =>
        pending.resolve(
          paginatedResponse([new ApiKey({ id: 'stale', label: 'STALE KEY' })]),
        ),
      );
      expect(screen.queryByText('STALE KEY')).not.toBeInTheDocument();
      expect(mocks.notificationsError).not.toHaveBeenCalled();
    });

    it('does not dispatch a rotate that waited for a token across an organization switch', async () => {
      const view = renderPage();
      await openPanel('Weekly batch');
      fireEvent.click(screen.getByRole('button', { name: 'Rotate' }));
      const token = deferred<void>();
      mocks.tokenWait = token.promise;
      fireEvent.click(
        await screen.findByRole('button', { name: 'Rotate key' }),
      );
      mocks.sessionId = 'session-2';
      mocks.tokenWait = null;
      view.rerenderPage();
      await screen.findAllByText('Weekly batch');
      await act(async () => token.resolve());
      expect(mocks.rotateApiKey).not.toHaveBeenCalled();
      expect(mocks.notificationsSuccess).not.toHaveBeenCalled();
    });
  });

  describe('the list', () => {
    it('shows the last 4 characters of each key and never a key', async () => {
      renderPage();

      expect(await screen.findByText('gf_••••x9Lm')).toBeInTheDocument();
      expect(screen.getByText('gf_••••Zp40')).toBeInTheDocument();
      // A key made before the last 4 were kept has none to show.
      expect(screen.getByText('gf_••••••••')).toBeInTheDocument();
      expect(screen.queryByText(/FULLSECRET/)).not.toBeInTheDocument();
    });

    it('counts keys against the cap and reads the whole list in one request', async () => {
      renderPage();

      expect(await screen.findByText('3 of 10 keys')).toBeInTheDocument();
      expect(mocks.findAllApiKeys).toHaveBeenCalledWith(
        { limit: 100, page: 1 },
        expect.any(AbortSignal),
      );
    });

    it('disables Create at the cap and says why', async () => {
      mocks.findAllApiKeys.mockResolvedValue(
        paginatedResponse(
          Array.from(
            { length: 10 },
            (_, index) =>
              new ApiKey({
                id: `key-${index}`,
                label: `Key ${index}`,
                scopes: ['videos:read'],
              }),
          ),
        ),
      );
      renderPage();

      expect(
        await screen.findByText('10 of 10 keys. Revoke one to create another.'),
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Create key' })).toBeDisabled();
    });

    it('shows an expired key as expired', async () => {
      renderPage();

      const row = (await screen.findByText('Old CI key')).closest('tr');
      expect(row).not.toBeNull();
      expect(
        within(row as HTMLElement).getByText('Expired'),
      ).toBeInTheDocument();
    });
  });

  describe('creating a key', () => {
    it('walks four steps, then shows the key once', async () => {
      renderPage();
      fireEvent.click(
        await screen.findByRole('button', { name: 'Create key' }),
      );

      const continueButton = () =>
        screen.getByRole('button', { name: 'Continue' });
      expect(continueButton()).toBeDisabled();
      fireEvent.change(screen.getByLabelText(/Key name/), {
        target: { value: 'Cursor on laptop' },
      });
      fireEvent.click(continueButton());
      // Content step: the presets and the content permissions.
      expect(await screen.findByText('Scope preset')).toBeInTheDocument();
      expect(screen.getByText('Videos')).toBeInTheDocument();
      expect(screen.queryByText('Direct publishing')).not.toBeInTheDocument();
      fireEvent.click(continueButton());
      // Publishing step.
      expect(await screen.findByText('Direct publishing')).toBeInTheDocument();
      expect(screen.queryByText('Videos')).not.toBeInTheDocument();
      fireEvent.click(continueButton());
      // Scope step: brand access and limits.
      expect(await screen.findByLabelText('Rate limit')).toBeInTheDocument();
      fireEvent.change(screen.getByLabelText('Rate limit'), {
        target: { value: '30' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Create key' }));

      expect(await screen.findByTestId('api-key-secret')).toHaveTextContent(
        'gf_test_FULLSECRETVALUE',
      );
      expect(mocks.createApiKey).toHaveBeenCalledWith(
        expect.objectContaining({
          label: 'Cursor on laptop',
          rateLimit: 30,
          scopes: expect.arrayContaining(['videos:read', 'posts:draft']),
        }),
      );
      expect(
        screen.getByText(/only time the full key is shown/),
      ).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Done' }));
      expect(screen.queryByTestId('api-key-secret')).not.toBeInTheDocument();
      expect(screen.queryByText(/FULLSECRET/)).not.toBeInTheDocument();
    });

    it('limits the key to the one brand chosen', async () => {
      renderPage();
      fireEvent.click(
        await screen.findByRole('button', { name: 'Create key' }),
      );
      fireEvent.change(screen.getByLabelText(/Key name/), {
        target: { value: 'Acme only' },
      });
      for (let step = 0; step < 3; step += 1) {
        fireEvent.click(
          await screen.findByRole('button', { name: 'Continue' }),
        );
      }
      fireEvent.click(await screen.findByRole('combobox'));
      fireEvent.click(await screen.findByRole('option', { name: 'Only Acme' }));
      fireEvent.click(screen.getByRole('button', { name: 'Create key' }));

      await screen.findByTestId('api-key-secret');
      expect(mocks.createApiKey).toHaveBeenCalledWith(
        expect.objectContaining({
          allowedBrandIds: ['brand-acme'],
          defaultBrandId: 'brand-acme',
        }),
      );
    });

    it('tells the person when the key limit refuses the request', async () => {
      mocks.createApiKey.mockRejectedValueOnce(
        Object.assign(
          new Error('You have reached the maximum number of API keys (10).'),
          {
            category: 'API Key Limit Reached',
            name: 'ServiceOperationError',
            status: 400,
          },
        ),
      );
      renderPage();
      fireEvent.click(
        await screen.findByRole('button', { name: 'Create key' }),
      );
      fireEvent.change(screen.getByLabelText(/Key name/), {
        target: { value: 'One too many' },
      });
      for (let step = 0; step < 3; step += 1) {
        fireEvent.click(
          await screen.findByRole('button', { name: 'Continue' }),
        );
      }
      fireEvent.click(
        await screen.findByRole('button', { name: 'Create key' }),
      );

      await waitFor(() =>
        expect(mocks.notificationsError).toHaveBeenCalledWith(
          'You have reached the maximum number of API keys (10).',
        ),
      );
      expect(screen.queryByTestId('api-key-secret')).not.toBeInTheDocument();
    });
  });

  describe('inside the Settings modal', () => {
    it('opens a key in place of the table, with its tail under the name and no description', async () => {
      renderPage(createTestQueryClient(), { inWindow: true });

      const table = await screen.findByRole('table');
      expect(within(table).queryByText(/^Key$/)).not.toBeInTheDocument();
      expect(within(table).getByText('gf_••••x9Lm')).toBeInTheDocument();

      fireEvent.click(screen.getByText('Weekly batch'));

      expect(await screen.findByTestId('api-key-panel')).toBeInTheDocument();
      expect(screen.queryByRole('table')).not.toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('shows Create key in place, never as a dialog over the modal', async () => {
      renderPage(createTestQueryClient(), { inWindow: true });

      fireEvent.click(
        await screen.findByRole('button', { name: 'Create key' }),
      );

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.queryByRole('table')).not.toBeInTheDocument();
      expect(screen.getByRole('region')).toBeInTheDocument();
    });
  });

  describe('the key panel', () => {
    it('shows the last 4 characters and nothing more of the key', async () => {
      renderPage();
      const panel = await openPanel('Weekly batch');

      expect(within(panel).getByTestId('api-key-tail')).toHaveTextContent(
        'gf_••••x9Lm',
      );
      expect(
        within(panel).getByText(
          'The full key is shown once, when it is created or rotated.',
        ),
      ).toBeInTheDocument();
    });

    it('points a key without a stored tail at Rotate', async () => {
      renderPage();
      const panel = await openPanel('Analytics export');

      expect(
        within(panel).getByText(
          'Made before Genfeed kept the last 4 characters. Rotate it to see them.',
        ),
      ).toBeInTheDocument();
    });

    it('saves one changed permission and keeps every other scope', async () => {
      renderPage();
      const panel = await openPanel('Weekly batch');

      const images = within(panel).getByRole('radiogroup', { name: 'Images' });
      fireEvent.click(within(images).getByRole('radio', { name: 'None' }));

      await waitFor(() =>
        expect(mocks.patchApiKey).toHaveBeenCalledWith('key-weekly', {
          scopes: ['videos:read', 'videos:create'],
        }),
      );
    });

    it('refuses to take away a key’s last permission', async () => {
      renderPage();
      const panel = await openPanel('Analytics export');

      const analytics = within(panel).getByRole('radiogroup', {
        name: 'Analytics',
      });
      fireEvent.click(within(analytics).getByRole('radio', { name: 'None' }));

      await waitFor(() =>
        expect(mocks.notificationsError).toHaveBeenCalledWith(
          'A key needs at least one permission. Revoke it instead.',
        ),
      );
      expect(mocks.patchApiKey).not.toHaveBeenCalled();
    });

    it('keeps a save in flight across Rotate opened and cancelled', async () => {
      const save = deferred<{ id: string }>();
      mocks.patchApiKey.mockReturnValueOnce(save.promise);
      renderPage();
      const panel = await openPanel('Weekly batch');
      fireEvent.click(
        within(
          within(panel).getByRole('radiogroup', { name: 'Images' }),
        ).getByRole('radio', { name: 'None' }),
      );
      await waitFor(() => expect(mocks.patchApiKey).toHaveBeenCalledTimes(1));

      fireEvent.click(screen.getByRole('button', { name: 'Rotate' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));

      // The panel came back while the save still runs: it shows the level
      // being saved and takes no second change built on the old scopes.
      const images = within(screen.getByTestId('api-key-panel')).getByRole(
        'radiogroup',
        { name: 'Images' },
      );
      expect(within(images).getByRole('radio', { name: 'None' })).toBeChecked();
      fireEvent.click(within(images).getByRole('radio', { name: 'Write' }));
      expect(mocks.patchApiKey).toHaveBeenCalledTimes(1);

      mocks.findAllApiKeys.mockResolvedValue(
        paginatedResponse([
          new ApiKey({
            ...apiKeys()[0],
            scopes: ['videos:read', 'videos:create'],
          }),
        ]),
      );
      await act(async () => save.resolve({ id: 'key-weekly' }));

      await waitFor(() =>
        expect(
          within(
            within(screen.getByTestId('api-key-panel')).getByRole(
              'radiogroup',
              { name: 'Images' },
            ),
          ).getByRole('radio', { name: 'Read' }),
        ).toBeEnabled(),
      );
      expect(
        within(
          within(screen.getByTestId('api-key-panel')).getByRole('radiogroup', {
            name: 'Images',
          }),
        ).getByRole('radio', { name: 'None' }),
      ).toBeChecked();
    });

    it('builds the next change on a save whose refresh failed', async () => {
      renderPage();
      const panel = await openPanel('Weekly batch');
      // The save goes through; the list read after it does not.
      mocks.findAllApiKeys.mockRejectedValue(new Error('offline'));
      fireEvent.click(
        within(
          within(panel).getByRole('radiogroup', { name: 'Images' }),
        ).getByRole('radio', { name: 'None' }),
      );
      await waitFor(() => expect(mocks.patchApiKey).toHaveBeenCalledTimes(1));
      const images = () =>
        within(screen.getByTestId('api-key-panel')).getByRole('radiogroup', {
          name: 'Images',
        });
      await waitFor(() =>
        expect(
          within(images()).getByRole('radio', { name: 'Read' }),
        ).toBeEnabled(),
      );
      expect(
        within(images()).getByRole('radio', { name: 'None' }),
      ).toBeChecked();

      fireEvent.click(
        within(
          within(screen.getByTestId('api-key-panel')).getByRole('radiogroup', {
            name: 'Videos',
          }),
        ).getByRole('radio', { name: 'Read' }),
      );

      await waitFor(() => expect(mocks.patchApiKey).toHaveBeenCalledTimes(2));
      expect(mocks.patchApiKey).toHaveBeenLastCalledWith('key-weekly', {
        scopes: ['videos:read'],
      });
    });

    it('puts the toggle back when the save fails', async () => {
      mocks.patchApiKey.mockRejectedValueOnce(new Error('nope'));
      renderPage();
      const panel = await openPanel('Weekly batch');

      const images = within(panel).getByRole('radiogroup', { name: 'Images' });
      fireEvent.click(within(images).getByRole('radio', { name: 'None' }));

      await waitFor(() =>
        expect(mocks.notificationsError).toHaveBeenCalledWith(
          'Failed to save the permissions',
        ),
      );
      await waitFor(() =>
        expect(
          within(
            within(screen.getByTestId('api-key-panel')).getByRole(
              'radiogroup',
              {
                name: 'Images',
              },
            ),
          ).getByRole('radio', { name: 'Read' }),
        ).toBeChecked(),
      );
    });
  });

  describe('rotating', () => {
    it('asks first, then shows the new key once and the new tail after', async () => {
      renderPage();
      await openPanel('Weekly batch');
      fireEvent.click(screen.getByRole('button', { name: 'Rotate' }));

      expect(
        await screen.findByText('Rotate Weekly batch?'),
      ).toBeInTheDocument();
      expect(mocks.rotateApiKey).not.toHaveBeenCalled();
      expect(
        screen.getByText(/The key ending x9Lm stops working at once/),
      ).toBeInTheDocument();

      mocks.findAllApiKeys.mockResolvedValue(
        paginatedResponse([
          new ApiKey({
            createdAt: daysAgo(0),
            id: 'key-rotated',
            keyLastFour: 'ECRET',
            label: 'Weekly batch',
            scopes: ['videos:read'],
          }),
        ]),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Rotate key' }));

      expect(await screen.findByTestId('api-key-secret')).toHaveTextContent(
        'gf_test_ROTATEDSECRET',
      );
      expect(mocks.rotateApiKey).toHaveBeenCalledWith('key-weekly');

      fireEvent.click(screen.getByRole('button', { name: 'Done' }));
      expect(screen.queryByText(/ROTATEDSECRET/)).not.toBeInTheDocument();
      expect(await screen.findByText('gf_••••ECRET')).toBeInTheDocument();
    });

    it('offers no rotation for a key that already expired', async () => {
      renderPage();
      await openPanel('Old CI key');
      fireEvent.click(screen.getByRole('button', { name: 'Rotate' }));

      expect(
        await screen.findByText(/a rotated key keeps that date/),
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Rotate key' })).toBeDisabled();
    });
  });

  describe('revoking', () => {
    it('asks before it revokes, and revokes the key on confirm', async () => {
      renderPage();
      await openPanel('Old CI key');
      fireEvent.click(screen.getByRole('button', { name: 'Revoke' }));

      expect(mocks.revokeApiKey).not.toHaveBeenCalled();
      const confirm = await screen.findByRole('dialog', {
        name: 'Revoke Old CI key?',
      });

      mocks.findAllApiKeys.mockResolvedValue(
        paginatedResponse(apiKeys().slice(0, 2)),
      );
      await act(async () => {
        fireEvent.click(
          within(confirm).getByRole('button', { name: 'Revoke' }),
        );
      });

      expect(mocks.revokeApiKey).toHaveBeenCalledWith('key-expired');
      await waitFor(() =>
        expect(screen.queryByText('Old CI key')).not.toBeInTheDocument(),
      );
    });
  });

  describe('cleaning up', () => {
    it('offers the keys nobody uses and revokes the ones left ticked', async () => {
      renderPage();
      fireEvent.click(
        await screen.findByRole('button', { name: 'Clean up (2)' }),
      );

      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText('Analytics export')).toBeInTheDocument();
      expect(within(dialog).getByText('Old CI key')).toBeInTheDocument();
      expect(
        within(dialog).queryByText('Weekly batch'),
      ).not.toBeInTheDocument();
      expect(
        within(dialog).getByText(/Never used, created 80 days ago/),
      ).toBeInTheDocument();

      // Leave the expired key out.
      const [, expiredBox] = within(dialog).getAllByRole('checkbox');
      fireEvent.click(expiredBox);
      mocks.findAllApiKeys.mockResolvedValue(
        paginatedResponse([apiKeys()[0], apiKeys()[2]]),
      );
      fireEvent.click(
        within(dialog).getByRole('button', { name: 'Revoke 1 key' }),
      );

      await waitFor(() =>
        expect(mocks.revokeApiKey).toHaveBeenCalledWith('key-legacy'),
      );
      expect(mocks.revokeApiKey).toHaveBeenCalledTimes(1);
    });

    it('reports a revoke that failed and keeps that key', async () => {
      mocks.revokeApiKey.mockRejectedValueOnce(new Error('nope'));
      renderPage();
      fireEvent.click(
        await screen.findByRole('button', { name: 'Clean up (2)' }),
      );
      const dialog = await screen.findByRole('dialog');
      fireEvent.click(
        within(dialog).getByRole('button', { name: 'Revoke 2 keys' }),
      );

      await waitFor(() =>
        expect(mocks.notificationsError).toHaveBeenCalledWith(
          '1 key could not be revoked',
        ),
      );
    });
  });

  it('shows a load error without disabling Create', async () => {
    mocks.findAllApiKeys.mockRejectedValue(new Error('boom'));
    renderPage();

    await waitFor(() =>
      expect(mocks.notificationsError).toHaveBeenCalledWith(
        'Failed to load API keys',
      ),
    );
    for (const button of screen.getAllByRole('button', {
      name: 'Create key',
    })) {
      expect(button).toBeEnabled();
    }
  });
});
