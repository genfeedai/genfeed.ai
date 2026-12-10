// @vitest-environment jsdom
import type { IOrganizationSetting } from '@genfeedai/contracts/interfaces';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getSettings: vi.fn(),
  notificationsError: vi.fn(),
  notificationsSuccess: vi.fn(),
  organizations: [
    { id: 'org-1', isActive: true, isOwner: true, label: 'Acme', slug: 'acme' },
    {
      id: 'org-2',
      isActive: false,
      isOwner: false,
      label: 'Beta Studio',
      slug: 'beta',
    },
  ],
  patchSettings: vi.fn(),
  refreshSettings: vi.fn().mockResolvedValue(undefined),
}));

vi.mock(
  '@genfeedai/contexts/user/organization-context/organization-context',
  () => ({
    useRoutedOrganization: () => ({
      organizations: mocks.organizations,
    }),
  }),
);

vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    organizationId: 'org-1',
    refreshSettings: mocks.refreshSettings,
  }),
}));

vi.mock('@hooks/auth/use-authed-query/use-authed-query', () => ({
  useAuthedQuery: ({
    enabled,
    queryFn,
  }: {
    enabled: boolean;
    queryFn: (service: unknown) => Promise<unknown>;
  }) => {
    const [data, setData] = React.useState<unknown>(undefined);
    const [isPending, setIsPending] = React.useState(false);
    const queryFnRef = React.useRef(queryFn);
    queryFnRef.current = queryFn;

    React.useEffect(() => {
      if (!enabled) {
        return;
      }
      setIsPending(true);
      void queryFnRef
        .current({ getSettings: mocks.getSettings })
        .then((res) => {
          setData(res);
          setIsPending(false);
        });
    }, [enabled]);

    return { data, isPending };
  },
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      error: mocks.notificationsError,
      success: mocks.notificationsSuccess,
    }),
  },
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

import React from 'react';
import {
  ModalOrganizationScopeProvider,
  MultiOrgScopeBanner,
  useModalOrganizationScope,
} from './modal-organization-scope.context';

function ScopeHarness() {
  const scope = useModalOrganizationScope();
  return (
    <div>
      <span data-testid="can-use-all">
        {String(scope.canUseAllOrganizations)}
      </span>
      <span data-testid="is-all">{String(scope.isAllOrganizations)}</span>
      <span data-testid="loaded-count">{scope.fulfilledSettings.length}</span>
      <button onClick={() => scope.setAllOrganizations(true)} type="button">
        Enable All
      </button>
      <button
        onClick={() => {
          void scope.confirmMultiOrgWrite({
            execute: (org) =>
              mocks.patchSettings(org.id, { defaultLocale: 'fr' }),
          });
        }}
        type="button"
      >
        Trigger Write
      </button>
      <MultiOrgScopeBanner />
    </div>
  );
}

function renderHarness() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ModalOrganizationScopeProvider>
        <ScopeHarness />
      </ModalOrganizationScopeProvider>
    </QueryClientProvider>,
  );
}

describe('ModalOrganizationScopeProvider', () => {
  beforeEach(() => {
    mocks.getSettings.mockReset();
    mocks.patchSettings.mockReset();
    mocks.notificationsError.mockReset();
    mocks.notificationsSuccess.mockReset();
    mocks.refreshSettings.mockClear();
    mocks.organizations = [
      {
        id: 'org-1',
        isActive: true,
        isOwner: true,
        label: 'Acme',
        slug: 'acme',
      },
      {
        id: 'org-2',
        isActive: false,
        isOwner: false,
        label: 'Beta Studio',
        slug: 'beta',
      },
    ];
    mocks.getSettings.mockImplementation(
      async (orgId: string) =>
        ({
          defaultLocale: orgId === 'org-1' ? 'en' : 'fr',
          id: `settings-${orgId}`,
          organizationId: orgId,
        }) as unknown as IOrganizationSetting,
    );
  });

  it('disables All organizations when the member belongs to only one organization', () => {
    mocks.organizations = [mocks.organizations[0]];
    renderHarness();

    expect(screen.getByTestId('can-use-all')).toHaveTextContent('false');
    fireEvent.click(screen.getByRole('button', { name: 'Enable All' }));
    expect(screen.getByTestId('is-all')).toHaveTextContent('false');
    expect(mocks.getSettings).not.toHaveBeenCalled();
  });

  it('fans out one settings read per organization when All organizations is selected', async () => {
    renderHarness();

    fireEvent.click(screen.getByRole('button', { name: 'Enable All' }));

    await waitFor(() => {
      expect(screen.getByTestId('loaded-count')).toHaveTextContent('2');
    });
    expect(mocks.getSettings).toHaveBeenCalledWith('org-1');
    expect(mocks.getSettings).toHaveBeenCalledWith('org-2');
  });

  it('confirms with Apply to N organizations listing names and cancels without writing', async () => {
    renderHarness();
    fireEvent.click(screen.getByRole('button', { name: 'Enable All' }));
    await waitFor(() => {
      expect(screen.getByTestId('loaded-count')).toHaveTextContent('2');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Trigger Write' }));

    const dialog = screen.getByTestId('multi-org-confirm-dialog');
    expect(dialog).toHaveTextContent('Apply to 2 organizations');
    const list = within(dialog).getByTestId('multi-org-confirm-list');
    expect(list).toHaveTextContent('Acme');
    expect(list).toHaveTextContent('Beta Studio');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByTestId('multi-org-confirm-dialog')).toBeNull();
    expect(mocks.patchSettings).not.toHaveBeenCalled();
  });

  it('fans out per-organization writes on confirm and reports partial 403 failures per organization', async () => {
    mocks.patchSettings.mockImplementation(async (orgId: string) => {
      if (orgId === 'org-2') {
        const error = Object.assign(new Error('Forbidden'), {
          response: {
            data: {
              errors: [
                { detail: 'Required roles: owner, admin. Your role: user' },
              ],
            },
            status: 403,
          },
        });
        throw error;
      }
      return { defaultLocale: 'fr', id: `settings-${orgId}` };
    });

    renderHarness();
    fireEvent.click(screen.getByRole('button', { name: 'Enable All' }));
    await waitFor(() => {
      expect(screen.getByTestId('loaded-count')).toHaveTextContent('2');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Trigger Write' }));
    fireEvent.click(screen.getByTestId('multi-org-confirm-apply'));

    await waitFor(() => {
      expect(screen.getByTestId('multi-org-failure-report')).toBeVisible();
    });

    expect(mocks.patchSettings).toHaveBeenCalledWith('org-1', {
      defaultLocale: 'fr',
    });
    expect(mocks.patchSettings).toHaveBeenCalledWith('org-2', {
      defaultLocale: 'fr',
    });
    const report = screen.getByTestId('multi-org-failure-report');
    expect(report).toHaveTextContent('Beta Studio');
    expect(report).toHaveTextContent(
      'Required roles: owner, admin. Your role: user',
    );
    expect(report).not.toHaveTextContent('Acme');
  });
});
