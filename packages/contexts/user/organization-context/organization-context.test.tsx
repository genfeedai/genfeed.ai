// @vitest-environment jsdom
'use client';

import { ROUTED_ORGANIZATION_STORAGE_KEY } from '@genfeedai/contracts/constants';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ContextAuthenticationTokenUnavailableError } from '../internal/context-authed-service';
import {
  ROUTE_CONFIRMATION_TIMEOUT_MS,
  RoutedOrganizationProvider,
  useRoutedOrganization,
} from './organization-context';

const getOrganizationsServiceMock = vi.fn();
const switchOrganizationMock = vi.fn();
const getMyOrganizationsMock = vi.fn();
const clearBootstrapCacheMock = vi.hoisted(() => vi.fn());
const cancelAndClearServicesMock = vi.hoisted(() => vi.fn());
const setRequestOrganizationIdMock = vi.hoisted(() => vi.fn());
const setProvisionalOrganizationMock = vi.hoisted(() => vi.fn());
const refusalListeners = vi.hoisted(
  () => new Set<(organizationId: string) => void>(),
);
const loggerWarnMock = vi.hoisted(() => vi.fn());
const replaceMock = vi.hoisted(() => vi.fn());
const isDesktopClientMock = vi.hoisted(() => vi.fn(() => false));
let pathname = '/alpha/~/workspace/overview';
// What `useContextAuthedService` hands back; a test swaps it to stand for the
// new function the real hook returns when the session's organization changes.
let membershipGetter: typeof getOrganizationsServiceMock | null = null;

vi.mock('next/navigation', () => ({
  usePathname: () => pathname,
  useRouter: () => ({ replace: replaceMock }),
}));

vi.mock('@genfeedai/auth-client', () => ({
  isBetterAuthEnabled: () => true,
}));

vi.mock('@genfeedai/config/deployment', () => ({
  isDesktopClient: isDesktopClientMock,
}));

const useAuthIdentityMock = vi.hoisted(() => vi.fn());

vi.mock('@genfeedai/hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => useAuthIdentityMock(),
}));

vi.mock('../internal/context-authed-service', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../internal/context-authed-service')
  >()),
  useContextAuthedService: () =>
    membershipGetter ?? getOrganizationsServiceMock,
}));

vi.mock(
  '../../providers/protected-bootstrap/client-protected-bootstrap',
  () => ({
    clearClientProtectedBootstrapCache: clearBootstrapCacheMock,
  }),
);

vi.mock('@genfeedai/services/core/interceptor.service', () => ({
  cancelAndClearAllServiceInstances: cancelAndClearServicesMock,
  setProvisionalRequestOrganization: setProvisionalOrganizationMock,
  setRequestOrganizationId: setRequestOrganizationIdMock,
  subscribeToRequestOrganizationRefusals: (
    listener: (organizationId: string) => void,
  ) => {
    refusalListeners.add(listener);
    return () => refusalListeners.delete(listener);
  },
}));

vi.mock('@genfeedai/services/core/logger.service', () => ({
  logger: { warn: loggerWarnMock },
}));

vi.mock('@genfeedai/services/organization/organizations.service', () => ({
  OrganizationsService: { getInstance: vi.fn() },
}));

const ALPHA_ACTIVE = [
  {
    brand: null,
    id: 'org_alpha',
    isActive: true,
    isOwner: true,
    label: 'Alpha',
    slug: 'alpha',
  },
  {
    brand: null,
    id: 'org_bravo',
    isActive: false,
    isOwner: true,
    label: 'Bravo',
    slug: 'bravo',
  },
];

const BRAVO_ACTIVE = ALPHA_ACTIVE.map((organization) => ({
  ...organization,
  isActive: organization.id === 'org_bravo',
}));

function ContextProbe() {
  const context = useRoutedOrganization();
  const [switchResult, setSwitchResult] = useState<string | null | undefined>();
  const [refusals, setRefusals] = useState(0);

  return (
    <div>
      <span data-testid="status">{context.status}</span>
      <span data-testid="confirmed-id">
        {context.confirmedOrganizationId ?? 'none'}
      </span>
      <span data-testid="is-confirmed">{String(context.isRouteConfirmed)}</span>
      <span data-testid="pending-id">
        {context.pendingOrganizationId ?? 'none'}
      </span>
      <span data-testid="refusals">{refusals}</span>
      <span data-testid="switch-result">
        {switchResult === undefined ? 'pending' : (switchResult ?? 'null')}
      </span>
      {['alpha', 'bravo', 'unknown'].map((slug) => (
        <button
          key={slug}
          type="button"
          onClick={async () => {
            setSwitchResult(
              await context.switchOrganization(`org_${slug}`, () =>
                setRefusals((count) => count + 1),
              ),
            );
          }}
        >
          Switch to {slug}
        </button>
      ))}
      <button type="button" onClick={context.retry}>
        Retry
      </button>
    </div>
  );
}

function Orphan() {
  useRoutedOrganization();
  return null;
}

function renderProvider(queryClient = new QueryClient()) {
  return {
    queryClient,
    ...render(
      <QueryClientProvider client={queryClient}>
        <RoutedOrganizationProvider>
          <ContextProbe />
        </RoutedOrganizationProvider>
      </QueryClientProvider>,
    ),
  };
}

describe('RoutedOrganizationProvider', () => {
  beforeEach(() => {
    pathname = '/alpha/~/workspace/overview';
    membershipGetter = null;
    getOrganizationsServiceMock.mockReset();
    getOrganizationsServiceMock.mockResolvedValue({
      getMyOrganizations: getMyOrganizationsMock,
      switchOrganization: switchOrganizationMock,
    });
    getMyOrganizationsMock.mockReset();
    switchOrganizationMock.mockReset();
    switchOrganizationMock.mockResolvedValue({
      brand: { id: 'brand_alpha', label: 'Alpha Brand' },
      organization: { id: 'org_alpha', label: 'Alpha' },
    });
    clearBootstrapCacheMock.mockReset();
    cancelAndClearServicesMock.mockReset();
    setRequestOrganizationIdMock.mockReset();
    setProvisionalOrganizationMock.mockReset();
    loggerWarnMock.mockReset();
    replaceMock.mockReset();
    isDesktopClientMock.mockReturnValue(false);
    useAuthIdentityMock.mockReset();
    useAuthIdentityMock.mockReturnValue({
      getToken: vi.fn(),
      isLoaded: true,
      isSignedIn: true,
      orgId: 'org_bravo',
      sessionId: 'session-1',
      userId: 'user-1',
    });
  });

  it('reconciles the routed organization on the desktop shell like on the web', async () => {
    isDesktopClientMock.mockReturnValue(true);
    getMyOrganizationsMock.mockResolvedValue(ALPHA_ACTIVE);

    renderProvider();

    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('matched'),
    );
    expect(getMyOrganizationsMock).toHaveBeenCalled();
    expect(screen.getByTestId('confirmed-id')).toHaveTextContent('org_alpha');
    expect(setRequestOrganizationIdMock).toHaveBeenLastCalledWith('org_alpha');
  });

  it('names a padded provisional organization the way the request gate does', async () => {
    getMyOrganizationsMock.mockResolvedValue(ALPHA_ACTIVE);

    render(
      <QueryClientProvider client={new QueryClient()}>
        <RoutedOrganizationProvider
          provisional={{ organizationId: ' org_alpha ', userId: 'user-1' }}
          wipeDeviceStores={async () => undefined}
        >
          <ContextProbe />
        </RoutedOrganizationProvider>
      </QueryClientProvider>,
    );

    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('matched'),
    );
    expect(setProvisionalOrganizationMock).toHaveBeenCalledWith(
      'org_alpha',
      'user-1',
    );
  });

  it('wipes the device through the latest callback when the check refuses the copy', async () => {
    getMyOrganizationsMock.mockResolvedValue([]);
    const firstWipe = vi.fn(async () => undefined);
    const latestWipe = vi.fn(async () => undefined);
    const copy = { organizationId: 'org_alpha', userId: 'user-1' };
    const queryClient = new QueryClient();
    const tree = (wipeDeviceStores: () => Promise<void>) => (
      <QueryClientProvider client={queryClient}>
        <RoutedOrganizationProvider
          provisional={copy}
          wipeDeviceStores={wipeDeviceStores}
        >
          <ContextProbe />
        </RoutedOrganizationProvider>
      </QueryClientProvider>
    );

    const rendered = render(tree(firstWipe));
    rendered.rerender(tree(latestWipe));

    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('unauthorized'),
    );
    expect(latestWipe).toHaveBeenCalledTimes(1);
    expect(firstWipe).not.toHaveBeenCalled();
  });

  it('confirms an already-matched route before exposing its organization id', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    getMyOrganizationsMock.mockResolvedValue(ALPHA_ACTIVE);

    try {
      renderProvider();

      await waitFor(() =>
        expect(screen.getByTestId('status')).toHaveTextContent('matched'),
      );
      expect(screen.getByTestId('confirmed-id')).toHaveTextContent('org_alpha');
      expect(screen.getByTestId('is-confirmed')).toHaveTextContent('true');
      expect(switchOrganizationMock).not.toHaveBeenCalled();
      expect(setRequestOrganizationIdMock).toHaveBeenLastCalledWith(
        'org_alpha',
      );
      expect(setItem).not.toHaveBeenCalledWith(
        ROUTED_ORGANIZATION_STORAGE_KEY,
        expect.any(String),
      );
    } finally {
      setItem.mockRestore();
    }
  });

  it('switches a stale backend context, clears tenant state, refreshes the token, and verifies before matching', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const queryClient = new QueryClient();
    let resolveSwitch: (() => void) | undefined;
    switchOrganizationMock.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveSwitch = resolve;
        }),
    );
    queryClient.setQueryData(['tenant-data'], { organizationId: 'org_bravo' });
    getMyOrganizationsMock
      .mockResolvedValueOnce(BRAVO_ACTIVE)
      .mockResolvedValueOnce(ALPHA_ACTIVE);

    try {
      renderProvider(queryClient);

      await waitFor(() =>
        expect(switchOrganizationMock).toHaveBeenCalledWith('org_alpha'),
      );
      expect(screen.getByTestId('is-confirmed')).toHaveTextContent('false');
      expect(setItem).not.toHaveBeenCalledWith(
        ROUTED_ORGANIZATION_STORAGE_KEY,
        expect.any(String),
      );

      await act(async () => {
        resolveSwitch?.();
        await Promise.resolve();
      });

      await waitFor(() =>
        expect(screen.getByTestId('status')).toHaveTextContent('matched'),
      );
      expect(getOrganizationsServiceMock).toHaveBeenCalledWith({
        forceRefresh: true,
      });
      expect(getMyOrganizationsMock).toHaveBeenNthCalledWith(2, {
        fresh: true,
      });
      expect(queryClient.getQueryData(['tenant-data'])).toBeUndefined();
      expect(cancelAndClearServicesMock).toHaveBeenCalled();
      expect(clearBootstrapCacheMock).toHaveBeenCalled();
      expect(setRequestOrganizationIdMock).toHaveBeenLastCalledWith(
        'org_alpha',
      );
      expect(setItem).toHaveBeenCalledWith(
        ROUTED_ORGANIZATION_STORAGE_KEY,
        expect.any(String),
      );
      expect(loggerWarnMock).toHaveBeenCalledWith(
        'Routed organization context mismatch',
        expect.objectContaining({
          reportToSentry: false,
          tags: expect.objectContaining({
            reason: 'route-auth-mismatch',
          }),
        }),
      );
    } finally {
      setItem.mockRestore();
    }
  });

  it('fails closed when the routed slug is not an authorized membership', async () => {
    pathname = '/private/~/workspace/overview';
    getMyOrganizationsMock.mockResolvedValue(ALPHA_ACTIVE);

    renderProvider();

    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('unauthorized'),
    );
    expect(screen.getByTestId('is-confirmed')).toHaveTextContent('false');
    expect(switchOrganizationMock).not.toHaveBeenCalled();
    expect(setRequestOrganizationIdMock).toHaveBeenLastCalledWith(null);
    expect(loggerWarnMock).toHaveBeenCalledWith(
      'Routed organization context mismatch',
      expect.objectContaining({
        reportToSentry: false,
        tags: expect.objectContaining({ reason: 'route-unauthorized' }),
      }),
    );
  });

  it('keeps a failed switch recoverable without confirming stale data', async () => {
    getMyOrganizationsMock
      .mockResolvedValueOnce(BRAVO_ACTIVE)
      .mockResolvedValueOnce(BRAVO_ACTIVE)
      .mockResolvedValueOnce(ALPHA_ACTIVE);
    switchOrganizationMock
      .mockRejectedValueOnce(new Error('switch rejected'))
      .mockResolvedValueOnce({
        brand: { id: 'brand_alpha', label: 'Alpha Brand' },
        organization: { id: 'org_alpha', label: 'Alpha' },
      });

    renderProvider();

    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('failed'),
    );
    expect(screen.getByTestId('is-confirmed')).toHaveTextContent('false');
    expect(loggerWarnMock).toHaveBeenCalledWith(
      'Routed organization context mismatch',
      expect.objectContaining({
        reportToSentry: true,
        tags: expect.objectContaining({ reason: 'switch-failed' }),
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('matched'),
    );
    expect(switchOrganizationMock).toHaveBeenCalledTimes(2);
  });

  it('serializes back-forward reconciliation so the final route wins exactly once', async () => {
    getMyOrganizationsMock
      .mockResolvedValueOnce(ALPHA_ACTIVE)
      .mockResolvedValueOnce(ALPHA_ACTIVE)
      .mockResolvedValueOnce(BRAVO_ACTIVE);

    const rendered = renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('matched'),
    );

    pathname = '/bravo/~/workspace/overview';
    rendered.rerender(
      <QueryClientProvider client={rendered.queryClient}>
        <RoutedOrganizationProvider>
          <ContextProbe />
        </RoutedOrganizationProvider>
      </QueryClientProvider>,
    );

    await waitFor(() =>
      expect(screen.getByTestId('confirmed-id')).toHaveTextContent('org_bravo'),
    );
    expect(switchOrganizationMock).toHaveBeenCalledTimes(1);
    expect(switchOrganizationMock).toHaveBeenCalledWith('org_bravo');
  });

  it('verifies an explicit switch and waits for the destination route before confirming requests', async () => {
    getMyOrganizationsMock
      .mockResolvedValueOnce(ALPHA_ACTIVE)
      .mockResolvedValueOnce(ALPHA_ACTIVE)
      .mockResolvedValue(BRAVO_ACTIVE);
    const rendered = renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('matched'),
    );
    rendered.queryClient.setQueryData(['tenant-data'], {
      organizationId: 'org_alpha',
    });
    clearBootstrapCacheMock.mockClear();
    cancelAndClearServicesMock.mockClear();

    fireEvent.click(screen.getByRole('button', { name: 'Switch to bravo' }));

    await waitFor(() =>
      expect(screen.getByTestId('switch-result')).toHaveTextContent('bravo'),
    );
    expect(switchOrganizationMock).toHaveBeenCalledWith('org_bravo');
    expect(switchOrganizationMock).toHaveBeenCalledTimes(1);
    expect(getOrganizationsServiceMock).toHaveBeenLastCalledWith({
      forceRefresh: true,
    });
    expect(getMyOrganizationsMock).toHaveBeenNthCalledWith(3, { fresh: true });
    expect(rendered.queryClient.getQueryData(['tenant-data'])).toBeUndefined();
    expect(clearBootstrapCacheMock).toHaveBeenCalled();
    expect(cancelAndClearServicesMock).toHaveBeenCalled();
    expect(screen.getByTestId('status')).toHaveTextContent('switching');
    expect(screen.getByTestId('is-confirmed')).toHaveTextContent('false');
    expect(setRequestOrganizationIdMock).toHaveBeenLastCalledWith(null);

    pathname = '/bravo/~/workspace/overview';
    rendered.rerender(
      <QueryClientProvider client={rendered.queryClient}>
        <RoutedOrganizationProvider>
          <ContextProbe />
        </RoutedOrganizationProvider>
      </QueryClientProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('matched'),
    );
    expect(screen.getByTestId('is-confirmed')).toHaveTextContent('true');
    expect(setRequestOrganizationIdMock).toHaveBeenLastCalledWith('org_bravo');
    expect(switchOrganizationMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['alpha', 'alpha'],
    ['unknown', 'null'],
  ])(
    'resolves an explicit %s target without switching the backend',
    async (target, result) => {
      getMyOrganizationsMock.mockResolvedValue(ALPHA_ACTIVE);
      renderProvider();
      await waitFor(() =>
        expect(screen.getByTestId('status')).toHaveTextContent('matched'),
      );
      getOrganizationsServiceMock.mockClear();
      getMyOrganizationsMock.mockClear();

      fireEvent.click(
        screen.getByRole('button', { name: `Switch to ${target}` }),
      );

      await waitFor(() =>
        expect(screen.getByTestId('switch-result')).toHaveTextContent(result),
      );
      expect(switchOrganizationMock).not.toHaveBeenCalled();
      expect(getOrganizationsServiceMock).not.toHaveBeenCalled();
      expect(getMyOrganizationsMock).not.toHaveBeenCalled();
      expect(screen.getByTestId('status')).toHaveTextContent('matched');
      expect(setRequestOrganizationIdMock).toHaveBeenLastCalledWith(
        'org_alpha',
      );
    },
  );

  it('puts the previous organization back, with the error, when the API refuses an explicit switch', async () => {
    getMyOrganizationsMock.mockResolvedValue(ALPHA_ACTIVE);
    switchOrganizationMock.mockRejectedValue(
      Object.assign(new Error('Forbidden'), { status: 403 }),
    );
    renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('matched'),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Switch to bravo' }));

    await waitFor(() =>
      expect(screen.getByTestId('switch-result')).toHaveTextContent('null'),
    );
    expect(screen.getByTestId('status')).toHaveTextContent('matched');
    expect(screen.getByTestId('confirmed-id')).toHaveTextContent('org_alpha');
    expect(screen.getByTestId('is-confirmed')).toHaveTextContent('true');
    expect(screen.getByTestId('pending-id')).toHaveTextContent('none');
    expect(screen.getByTestId('refusals')).toHaveTextContent('1');
    expect(setRequestOrganizationIdMock).toHaveBeenLastCalledWith('org_alpha');
  });

  it('fails closed with Retry when the API answers an explicit switch with a server error', async () => {
    getMyOrganizationsMock.mockResolvedValue(ALPHA_ACTIVE);
    switchOrganizationMock.mockRejectedValue(
      Object.assign(new Error('Server error'), { status: 500 }),
    );
    renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('matched'),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Switch to bravo' }));

    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('failed'),
    );
    expect(screen.getByTestId('refusals')).toHaveTextContent('0');
    expect(setRequestOrganizationIdMock).toHaveBeenLastCalledWith(null);
  });

  it('fails closed with Retry when an explicit switch request never reached the server', async () => {
    getMyOrganizationsMock.mockResolvedValue(ALPHA_ACTIVE);
    switchOrganizationMock.mockRejectedValue(new TypeError('Failed to fetch'));
    renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('matched'),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Switch to bravo' }));

    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('failed'),
    );
    expect(screen.getByTestId('is-confirmed')).toHaveTextContent('false');
    expect(setRequestOrganizationIdMock).toHaveBeenLastCalledWith(null);
  });

  it('names the chosen organization and clears the previous tenant state before any request completes', async () => {
    getMyOrganizationsMock.mockResolvedValue(ALPHA_ACTIVE);
    let resolveActivate: (() => void) | undefined;
    switchOrganizationMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveActivate = () =>
            resolve({
              brand: { id: 'brand_bravo', label: 'Bravo Brand' },
              organization: { id: 'org_bravo', label: 'Bravo' },
            });
        }),
    );
    const rendered = renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('matched'),
    );
    rendered.queryClient.setQueryData(['tenant-data'], {
      organizationId: 'org_alpha',
    });

    fireEvent.click(screen.getByRole('button', { name: 'Switch to bravo' }));

    expect(screen.getByTestId('pending-id')).toHaveTextContent('org_bravo');
    expect(screen.getByTestId('status')).toHaveTextContent('switching');
    expect(screen.getByTestId('is-confirmed')).toHaveTextContent('false');
    await waitFor(() => expect(switchOrganizationMock).toHaveBeenCalled());
    expect(rendered.queryClient.getQueryData(['tenant-data'])).toBeUndefined();
    expect(setRequestOrganizationIdMock).toHaveBeenLastCalledWith(null);
    resolveActivate?.();
    getMyOrganizationsMock.mockResolvedValue(BRAVO_ACTIVE);
    await waitFor(() =>
      expect(screen.getByTestId('switch-result')).toHaveTextContent('bravo'),
    );
  });

  it('reads the organization list once during a switch and not again when the route catches up', async () => {
    getMyOrganizationsMock
      .mockResolvedValueOnce(ALPHA_ACTIVE)
      .mockResolvedValue(BRAVO_ACTIVE);
    const rendered = renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('matched'),
    );
    getMyOrganizationsMock.mockClear();

    fireEvent.click(screen.getByRole('button', { name: 'Switch to bravo' }));
    await waitFor(() =>
      expect(screen.getByTestId('switch-result')).toHaveTextContent('bravo'),
    );
    expect(getMyOrganizationsMock).toHaveBeenCalledTimes(1);
    expect(getMyOrganizationsMock).toHaveBeenCalledWith({ fresh: true });
    expect(switchOrganizationMock).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('status')).toHaveTextContent('switching');

    pathname = '/bravo/~/workspace/overview';
    rendered.rerender(
      <QueryClientProvider client={rendered.queryClient}>
        <RoutedOrganizationProvider>
          <ContextProbe />
        </RoutedOrganizationProvider>
      </QueryClientProvider>,
    );

    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('matched'),
    );
    expect(screen.getByTestId('confirmed-id')).toHaveTextContent('org_bravo');
    expect(screen.getByTestId('pending-id')).toHaveTextContent('none');
    expect(getMyOrganizationsMock).toHaveBeenCalledTimes(1);
    expect(setRequestOrganizationIdMock).toHaveBeenLastCalledWith('org_bravo');
  });

  it('fails closed when an explicit switch never becomes active after revalidation', async () => {
    getMyOrganizationsMock.mockResolvedValue(ALPHA_ACTIVE);
    renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('matched'),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Switch to bravo' }));

    await waitFor(() =>
      expect(screen.getByTestId('switch-result')).toHaveTextContent('null'),
    );
    expect(switchOrganizationMock).toHaveBeenCalledWith('org_bravo');
    expect(getOrganizationsServiceMock).toHaveBeenLastCalledWith({
      forceRefresh: true,
    });
    expect(screen.getByTestId('status')).toHaveTextContent('failed');
    expect(screen.getByTestId('is-confirmed')).toHaveTextContent('false');
    expect(setRequestOrganizationIdMock).toHaveBeenLastCalledWith(null);
    expect(loggerWarnMock).toHaveBeenCalledWith(
      'Routed organization context mismatch',
      {
        reportToSentry: true,
        tags: {
          eventType: 'organization-context-mismatch',
          failure: 'verification',
          reason: 'switch-failed',
        },
      },
    );
  });

  it('fails closed when the backend rejects an explicit switch', async () => {
    getMyOrganizationsMock.mockResolvedValue(ALPHA_ACTIVE);
    switchOrganizationMock.mockRejectedValueOnce(new Error('switch rejected'));
    renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('matched'),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Switch to bravo' }));

    await waitFor(() =>
      expect(screen.getByTestId('switch-result')).toHaveTextContent('null'),
    );
    expect(switchOrganizationMock).toHaveBeenCalledWith('org_bravo');
    expect(screen.getByTestId('status')).toHaveTextContent('failed');
    expect(screen.getByTestId('confirmed-id')).toHaveTextContent('none');
    expect(screen.getByTestId('is-confirmed')).toHaveTextContent('false');
    expect(setRequestOrganizationIdMock).toHaveBeenLastCalledWith(null);
  });

  it('confirms a cross-tab refresh that retains the current route without navigation', async () => {
    getMyOrganizationsMock.mockResolvedValue(ALPHA_ACTIVE);
    renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('matched'),
    );
    getOrganizationsServiceMock.mockClear();

    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'genfeed:routed-organization-context:v1',
          newValue: 'changed',
        }),
      );
    });

    await waitFor(() =>
      expect(getOrganizationsServiceMock).toHaveBeenCalledWith({
        forceRefresh: true,
      }),
    );
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('matched'),
    );
    expect(screen.getByTestId('is-confirmed')).toHaveTextContent('true');
    expect(screen.getByTestId('confirmed-id')).toHaveTextContent('org_alpha');
    expect(setRequestOrganizationIdMock).toHaveBeenLastCalledWith('org_alpha');
    expect(replaceMock).not.toHaveBeenCalled();
    expect(switchOrganizationMock).not.toHaveBeenCalled();
  });

  it('fails closed when a cross-tab refresh has no active membership', async () => {
    getMyOrganizationsMock
      .mockResolvedValueOnce(ALPHA_ACTIVE)
      .mockResolvedValue(
        ALPHA_ACTIVE.map((organization) => ({
          ...organization,
          isActive: false,
        })),
      );
    renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('matched'),
    );

    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'genfeed:routed-organization-context:v1',
          newValue: 'changed',
        }),
      );
    });

    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('failed'),
    );
    expect(screen.getByTestId('confirmed-id')).toHaveTextContent('none');
    expect(screen.getByTestId('is-confirmed')).toHaveTextContent('false');
    expect(setRequestOrganizationIdMock).toHaveBeenLastCalledWith(null);
    expect(replaceMock).not.toHaveBeenCalled();
    expect(switchOrganizationMock).not.toHaveBeenCalled();
  });

  it('moves another tab to the authoritative organization while preserving its current surface', async () => {
    pathname = '/alpha/moonrise/playground';
    getMyOrganizationsMock
      .mockResolvedValueOnce(ALPHA_ACTIVE)
      .mockResolvedValue(BRAVO_ACTIVE);
    renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('matched'),
    );

    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'genfeed:routed-organization-context:v1',
          newValue: 'changed',
        }),
      );
    });

    await waitFor(() =>
      expect(replaceMock).toHaveBeenCalledWith('/bravo/~/playground'),
    );
    expect(screen.getByTestId('status')).toHaveTextContent('switching');
    expect(screen.getByTestId('is-confirmed')).toHaveTextContent('false');
    expect(setRequestOrganizationIdMock).toHaveBeenLastCalledWith(null);
    expect(getOrganizationsServiceMock).toHaveBeenLastCalledWith({
      forceRefresh: true,
    });
    expect(switchOrganizationMock).not.toHaveBeenCalled();
    expect(clearBootstrapCacheMock).toHaveBeenCalled();
    expect(cancelAndClearServicesMock).toHaveBeenCalled();
  });

  it('works in the organization a page names outside its path', async () => {
    pathname = '/onboarding/plans';
    getMyOrganizationsMock.mockResolvedValue(ALPHA_ACTIVE);
    const createHref = (slug: string) =>
      `/onboarding/plans?organization=${slug}`;
    render(
      <QueryClientProvider client={new QueryClient()}>
        <RoutedOrganizationProvider
          organizationRoute={{ createHref, slug: 'alpha' }}
        >
          <ContextProbe />
        </RoutedOrganizationProvider>
      </QueryClientProvider>,
    );
    expect(screen.getByTestId('is-confirmed')).toHaveTextContent('false');
    await waitFor(() =>
      expect(screen.getByTestId('is-confirmed')).toHaveTextContent('true'),
    );
    expect(screen.getByTestId('confirmed-id')).toHaveTextContent('org_alpha');

    getMyOrganizationsMock.mockResolvedValue(BRAVO_ACTIVE);
    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: ROUTED_ORGANIZATION_STORAGE_KEY,
          newValue: 'changed',
        }),
      );
    });

    await waitFor(() =>
      expect(replaceMock).toHaveBeenCalledWith(
        '/onboarding/plans?organization=bravo',
      ),
    );
  });

  it('follows the session when the API refuses the confirmed organization, and stops listening on unmount', async () => {
    pathname = '/alpha/moonrise/playground';
    getMyOrganizationsMock
      .mockResolvedValueOnce(ALPHA_ACTIVE)
      .mockResolvedValue(BRAVO_ACTIVE);
    const { unmount } = renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('matched'),
    );

    act(() => {
      for (const listener of [...refusalListeners]) listener('org_alpha');
    });

    await waitFor(() =>
      expect(replaceMock).toHaveBeenCalledWith('/bravo/~/playground'),
    );
    expect(switchOrganizationMock).not.toHaveBeenCalled();

    unmount();
    expect(refusalListeners.size).toBe(0);
  });

  it('reports failed cross-tab reconciliation to Sentry', async () => {
    getMyOrganizationsMock
      .mockResolvedValueOnce(ALPHA_ACTIVE)
      .mockRejectedValueOnce(new Error('refresh failed'));
    renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('matched'),
    );

    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'genfeed:routed-organization-context:v1',
          newValue: 'changed',
        }),
      );
    });

    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('failed'),
    );
    expect(loggerWarnMock).toHaveBeenCalledWith(
      'Routed organization context mismatch',
      expect.objectContaining({
        reportToSentry: true,
        tags: expect.objectContaining({ reason: 'cross-tab-sync-failed' }),
      }),
    );
  });

  it('treats a route with no organization slug as unscoped without calling the backend', async () => {
    pathname = '/sign-in';

    renderProvider();

    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('unscoped'),
    );
    expect(screen.getByTestId('is-confirmed')).toHaveTextContent('true');
    expect(screen.getByTestId('confirmed-id')).toHaveTextContent('none');
    expect(getOrganizationsServiceMock).not.toHaveBeenCalled();
    expect(getMyOrganizationsMock).not.toHaveBeenCalled();
    expect(setRequestOrganizationIdMock).toHaveBeenLastCalledWith(null);
  });

  it('treats a signed-out user on a scoped route as unscoped', async () => {
    useAuthIdentityMock.mockReturnValue({
      getToken: vi.fn(),
      isLoaded: true,
      isSignedIn: false,
      orgId: null,
      sessionId: null,
      userId: null,
    });

    renderProvider();

    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('unscoped'),
    );
    expect(screen.getByTestId('is-confirmed')).toHaveTextContent('true');
    expect(getOrganizationsServiceMock).not.toHaveBeenCalled();
    expect(setRequestOrganizationIdMock).toHaveBeenLastCalledWith(null);
  });

  it('reports loading, unconfirmed, without querying the backend while auth identity resolves', async () => {
    useAuthIdentityMock.mockReturnValue({
      getToken: vi.fn(),
      isLoaded: false,
      isSignedIn: false,
      orgId: null,
      sessionId: null,
      userId: null,
    });

    renderProvider();

    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('loading'),
    );
    expect(screen.getByTestId('is-confirmed')).toHaveTextContent('false');
    expect(getOrganizationsServiceMock).not.toHaveBeenCalled();
    expect(setRequestOrganizationIdMock).toHaveBeenLastCalledWith(null);
  });

  it('fails closed when an automatic route switch never reconfirms an active membership', async () => {
    getMyOrganizationsMock
      .mockResolvedValueOnce(BRAVO_ACTIVE)
      .mockResolvedValue(
        ALPHA_ACTIVE.map((organization) => ({
          ...organization,
          isActive: false,
        })),
      );

    renderProvider();

    await waitFor(() =>
      expect(switchOrganizationMock).toHaveBeenCalledWith('org_alpha'),
    );
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('failed'),
    );
    expect(screen.getByTestId('confirmed-id')).toHaveTextContent('none');
    expect(screen.getByTestId('is-confirmed')).toHaveTextContent('false');
    expect(setRequestOrganizationIdMock).toHaveBeenLastCalledWith(null);
    expect(loggerWarnMock).toHaveBeenCalledWith(
      'Routed organization context mismatch',
      expect.objectContaining({
        reportToSentry: true,
        tags: expect.objectContaining({ reason: 'switch-failed' }),
      }),
    );
    expect(getMyOrganizationsMock).toHaveBeenNthCalledWith(2, { fresh: true });
    expect(getMyOrganizationsMock).toHaveBeenNthCalledWith(3, { fresh: true });
  });

  it('confirms a deep link when the first post-switch membership list is stale', async () => {
    getMyOrganizationsMock
      .mockResolvedValueOnce(BRAVO_ACTIVE)
      .mockResolvedValueOnce(BRAVO_ACTIVE)
      .mockResolvedValueOnce(ALPHA_ACTIVE);

    renderProvider();

    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('matched'),
    );
    expect(switchOrganizationMock).toHaveBeenCalledWith('org_alpha');
    expect(getMyOrganizationsMock).toHaveBeenNthCalledWith(2, { fresh: true });
    expect(getMyOrganizationsMock).toHaveBeenNthCalledWith(3, { fresh: true });
    expect(screen.getByTestId('confirmed-id')).toHaveTextContent('org_alpha');
    expect(screen.getByTestId('is-confirmed')).toHaveTextContent('true');
    expect(setRequestOrganizationIdMock).toHaveBeenLastCalledWith('org_alpha');
    expect(loggerWarnMock).not.toHaveBeenCalledWith(
      'Routed organization context mismatch',
      expect.objectContaining({
        tags: expect.objectContaining({ reason: 'switch-failed' }),
      }),
    );
  });

  it('retries a cancelled post-switch read without reporting a persistent mismatch', async () => {
    getMyOrganizationsMock
      .mockResolvedValueOnce(BRAVO_ACTIVE)
      .mockRejectedValueOnce({ isCancelled: true, silent: true })
      .mockResolvedValueOnce(ALPHA_ACTIVE);

    renderProvider();

    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('matched'),
    );
    expect(screen.getByTestId('confirmed-id')).toHaveTextContent('org_alpha');
    expect(setRequestOrganizationIdMock).toHaveBeenLastCalledWith('org_alpha');
    expect(loggerWarnMock).not.toHaveBeenCalledWith(
      'Routed organization context mismatch',
      expect.objectContaining({
        tags: expect.objectContaining({ reason: 'switch-failed' }),
      }),
    );
  });

  it('logs a post-switch read that never reached the server without alerting on a mismatch', async () => {
    getMyOrganizationsMock
      .mockResolvedValueOnce(BRAVO_ACTIVE)
      .mockRejectedValue({ isNetworkError: true });

    renderProvider();

    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('failed'),
    );
    expect(screen.getByTestId('is-confirmed')).toHaveTextContent('false');
    expect(setRequestOrganizationIdMock).toHaveBeenLastCalledWith(null);
    expect(loggerWarnMock).toHaveBeenCalledWith(
      'Routed organization context mismatch',
      {
        reportToSentry: false,
        tags: {
          eventType: 'organization-context-mismatch',
          failure: 'network',
          reason: 'switch-failed',
        },
      },
    );
  });

  it('still reports a rejected switch with its failure kind', async () => {
    getMyOrganizationsMock.mockResolvedValue(BRAVO_ACTIVE);
    switchOrganizationMock.mockRejectedValueOnce({ isAuthError: true });

    renderProvider();

    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('failed'),
    );
    expect(loggerWarnMock).toHaveBeenCalledWith(
      'Routed organization context mismatch',
      {
        reportToSentry: true,
        tags: {
          eventType: 'organization-context-mismatch',
          failure: 'auth',
          reason: 'switch-failed',
        },
      },
    );
  });

  it('tags an unclassified switch failure with its error name only', async () => {
    getMyOrganizationsMock.mockResolvedValue(BRAVO_ACTIVE);
    const failure = new TypeError('secret detail 123');
    switchOrganizationMock.mockRejectedValueOnce(failure);

    renderProvider();

    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('failed'),
    );
    expect(loggerWarnMock).toHaveBeenCalledWith(
      'Routed organization context mismatch',
      {
        reportToSentry: true,
        tags: {
          errorName: 'TypeError',
          eventType: 'organization-context-mismatch',
          failure: 'unknown',
          reason: 'switch-failed',
        },
      },
    );
  });

  it('tags a rejected switch with its numeric status from a JSON:API body, never its text', async () => {
    getMyOrganizationsMock.mockResolvedValue(BRAVO_ACTIVE);
    switchOrganizationMock.mockRejectedValueOnce({
      errors: [
        {
          detail: 'user_secret_id is not a member of acme-corp',
          status: '403',
          title: 'Forbidden',
        },
      ],
    });

    renderProvider();

    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('failed'),
    );
    expect(loggerWarnMock).toHaveBeenCalledWith(
      'Routed organization context mismatch',
      {
        reportToSentry: true,
        tags: {
          errorName: 'NonError',
          errorStatus: '403',
          eventType: 'organization-context-mismatch',
          failure: 'unknown',
          reason: 'switch-failed',
        },
      },
    );
  });

  it('tags the status of an Error that carries one and drops an out-of-range value', async () => {
    getMyOrganizationsMock.mockResolvedValue(BRAVO_ACTIVE);
    switchOrganizationMock.mockRejectedValueOnce(
      Object.assign(new Error('Request failed with status 502'), {
        status: 502,
      }),
    );

    renderProvider();

    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('failed'),
    );
    expect(loggerWarnMock).toHaveBeenLastCalledWith(
      'Routed organization context mismatch',
      {
        reportToSentry: true,
        tags: {
          errorName: 'Error',
          errorStatus: '502',
          eventType: 'organization-context-mismatch',
          failure: 'unknown',
          reason: 'switch-failed',
        },
      },
    );

    loggerWarnMock.mockClear();
    getMyOrganizationsMock.mockResolvedValue(BRAVO_ACTIVE);
    switchOrganizationMock.mockRejectedValueOnce(
      Object.assign(new Error('odd'), { status: 70000 }),
    );
    fireEvent.click(screen.getByText('Retry'));

    await waitFor(() =>
      expect(loggerWarnMock).toHaveBeenCalledWith(
        'Routed organization context mismatch',
        {
          reportToSentry: true,
          tags: {
            errorName: 'Error',
            eventType: 'organization-context-mismatch',
            failure: 'unknown',
            reason: 'switch-failed',
          },
        },
      ),
    );
  });

  it('classifies an unavailable auth token as an auth failure', async () => {
    getMyOrganizationsMock.mockResolvedValue(BRAVO_ACTIVE);
    getOrganizationsServiceMock.mockRejectedValueOnce(
      new ContextAuthenticationTokenUnavailableError(),
    );

    renderProvider();

    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('failed'),
    );
    expect(loggerWarnMock).toHaveBeenCalledWith(
      'Routed organization context mismatch',
      {
        reportToSentry: true,
        tags: {
          eventType: 'organization-context-mismatch',
          failure: 'auth',
          reason: 'switch-failed',
        },
      },
    );
  });

  it.each([
    'Failed to fetch',
    'Load failed',
    'NetworkError when attempting to fetch resource.',
    'Failed to fetch (api.genfeed.ai)',
    'Load failed (api.genfeed.ai)',
    'NetworkError when attempting to fetch resource. (api.genfeed.ai)',
  ])(
    'treats a fetch rejection (%s) as a transport failure, not a mismatch',
    async (message) => {
      getMyOrganizationsMock.mockResolvedValue(BRAVO_ACTIVE);
      switchOrganizationMock.mockRejectedValueOnce(new TypeError(message));

      renderProvider();

      await waitFor(() =>
        expect(screen.getByTestId('status')).toHaveTextContent('failed'),
      );
      expect(loggerWarnMock).toHaveBeenCalledWith(
        'Routed organization context mismatch',
        {
          reportToSentry: false,
          tags: {
            eventType: 'organization-context-mismatch',
            failure: 'network',
            reason: 'switch-failed',
          },
        },
      );
    },
  );

  it('fails closed without reporting when the post-switch read stays cancelled', async () => {
    getMyOrganizationsMock
      .mockResolvedValueOnce(BRAVO_ACTIVE)
      .mockRejectedValue({ isCancelled: true, silent: true });

    renderProvider();

    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('failed'),
    );
    expect(screen.getByTestId('is-confirmed')).toHaveTextContent('false');
    expect(screen.getByTestId('confirmed-id')).toHaveTextContent('none');
    expect(setRequestOrganizationIdMock).toHaveBeenLastCalledWith(null);
    expect(loggerWarnMock).not.toHaveBeenCalledWith(
      'Routed organization context mismatch',
      expect.objectContaining({
        tags: expect.objectContaining({ reason: 'switch-failed' }),
      }),
    );
  });

  it('keeps the current route when a stale cross-tab list is replaced by the routed organization', async () => {
    getMyOrganizationsMock
      .mockResolvedValueOnce(ALPHA_ACTIVE)
      .mockResolvedValueOnce(BRAVO_ACTIVE)
      .mockResolvedValueOnce(ALPHA_ACTIVE);
    renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('matched'),
    );

    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'genfeed:routed-organization-context:v1',
          newValue: 'changed',
        }),
      );
    });

    await waitFor(() =>
      expect(getMyOrganizationsMock).toHaveBeenCalledTimes(3),
    );
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('matched'),
    );
    expect(screen.getByTestId('confirmed-id')).toHaveTextContent('org_alpha');
    expect(screen.getByTestId('is-confirmed')).toHaveTextContent('true');
    expect(setRequestOrganizationIdMock).toHaveBeenLastCalledWith('org_alpha');
    expect(replaceMock).not.toHaveBeenCalled();
    expect(loggerWarnMock).not.toHaveBeenCalledWith(
      'Routed organization context mismatch',
      expect.objectContaining({
        tags: expect.objectContaining({ reason: 'cross-tab-sync-failed' }),
      }),
    );
  });

  it('confirms an explicit switch when the first post-switch list is stale', async () => {
    getMyOrganizationsMock
      .mockResolvedValueOnce(ALPHA_ACTIVE)
      .mockResolvedValueOnce(ALPHA_ACTIVE)
      .mockResolvedValueOnce(BRAVO_ACTIVE);
    renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('matched'),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Switch to bravo' }));

    await waitFor(() =>
      expect(screen.getByTestId('switch-result')).toHaveTextContent('bravo'),
    );
    expect(screen.getByTestId('status')).toHaveTextContent('switching');
    expect(screen.getByTestId('is-confirmed')).toHaveTextContent('false');
    expect(setRequestOrganizationIdMock).toHaveBeenLastCalledWith(null);
    expect(getMyOrganizationsMock).toHaveBeenNthCalledWith(2, { fresh: true });
    expect(getMyOrganizationsMock).toHaveBeenNthCalledWith(3, { fresh: true });
    expect(loggerWarnMock).not.toHaveBeenCalledWith(
      'Routed organization context mismatch',
      expect.objectContaining({
        tags: expect.objectContaining({ reason: 'switch-failed' }),
      }),
    );
  });

  it('does not take the organization back when another tab changes the session organization', async () => {
    getMyOrganizationsMock.mockResolvedValue(ALPHA_ACTIVE);
    const rendered = renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('matched'),
    );

    // Another tab activated bravo. This tab's session now reports it, so the
    // hook returns a new function; reconciling again would activate alpha
    // back and start a ping-pong between the two tabs.
    const calls: string[] = [];
    getMyOrganizationsMock.mockImplementation(async () => {
      calls.push('read organizations');
      return BRAVO_ACTIVE;
    });
    switchOrganizationMock.mockImplementation(async () => {
      calls.push('activate organization');
      return {};
    });
    membershipGetter = vi.fn((...args: unknown[]) =>
      Reflect.apply(getOrganizationsServiceMock, undefined, args),
    );
    rendered.rerender(
      <QueryClientProvider client={rendered.queryClient}>
        <RoutedOrganizationProvider>
          <ContextProbe />
        </RoutedOrganizationProvider>
      </QueryClientProvider>,
    );
    // Let every queued reconciliation step settle before reading the log.
    await act(async () => {
      for (let step = 0; step < 100; step += 1) {
        await Promise.resolve();
      }
    });

    expect(calls).toEqual([]);
    expect(screen.getByTestId('status')).toHaveTextContent('matched');
    expect(replaceMock).not.toHaveBeenCalled();
  });

  it('ignores an unrelated storage event and never restarts reconciliation', async () => {
    getMyOrganizationsMock.mockResolvedValue(ALPHA_ACTIVE);
    renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('matched'),
    );
    getOrganizationsServiceMock.mockClear();
    getMyOrganizationsMock.mockClear();

    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'some-unrelated-key',
          newValue: 'changed',
        }),
      );
    });

    expect(screen.getByTestId('status')).toHaveTextContent('matched');
    expect(getOrganizationsServiceMock).not.toHaveBeenCalled();
    expect(getMyOrganizationsMock).not.toHaveBeenCalled();
    expect(replaceMock).not.toHaveBeenCalled();
  });

  it('ignores a cross-tab signal while the current tab has no routed organization', async () => {
    pathname = '/sign-in';
    renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('unscoped'),
    );

    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'genfeed:routed-organization-context:v1',
          newValue: 'changed',
        }),
      );
    });

    expect(screen.getByTestId('status')).toHaveTextContent('unscoped');
    expect(getOrganizationsServiceMock).not.toHaveBeenCalled();
    expect(replaceMock).not.toHaveBeenCalled();
  });

  it('discards a slower, superseded cross-tab reconciliation instead of overriding the newer one', async () => {
    let resolveStaleSync: ((value: typeof BRAVO_ACTIVE) => void) | undefined;
    getMyOrganizationsMock
      .mockResolvedValueOnce(ALPHA_ACTIVE)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveStaleSync = resolve;
          }),
      )
      .mockResolvedValueOnce(ALPHA_ACTIVE);

    renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('matched'),
    );

    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'genfeed:routed-organization-context:v1',
          newValue: 'first',
        }),
      );
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'genfeed:routed-organization-context:v1',
          newValue: 'second',
        }),
      );
    });

    await waitFor(() =>
      expect(getMyOrganizationsMock).toHaveBeenCalledTimes(2),
    );

    await act(async () => {
      resolveStaleSync?.(BRAVO_ACTIVE);
      await Promise.resolve();
    });

    await waitFor(() =>
      expect(getMyOrganizationsMock).toHaveBeenCalledTimes(3),
    );
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('matched'),
    );
    expect(screen.getByTestId('confirmed-id')).toHaveTextContent('org_alpha');
    expect(setRequestOrganizationIdMock).toHaveBeenLastCalledWith('org_alpha');
    expect(replaceMock).not.toHaveBeenCalled();
  });

  it('does not re-activate the routed organization from a reconciliation that started before a cross-tab change', async () => {
    pathname = '/alpha/moonrise/playground';
    let resolveRouteRead: ((value: typeof BRAVO_ACTIVE) => void) | undefined;
    getMyOrganizationsMock
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveRouteRead = resolve;
          }),
      )
      .mockResolvedValue(BRAVO_ACTIVE);

    renderProvider();
    await waitFor(() =>
      expect(getMyOrganizationsMock).toHaveBeenCalledTimes(1),
    );

    // The other tab activated Bravo and wrote the storage key while this tab's
    // route reconciliation was still reading the list.
    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: ROUTED_ORGANIZATION_STORAGE_KEY,
          newValue: 'changed',
        }),
      );
    });
    await act(async () => {
      resolveRouteRead?.(BRAVO_ACTIVE);
      await Promise.resolve();
    });

    await waitFor(() =>
      expect(replaceMock).toHaveBeenCalledWith('/bravo/~/playground'),
    );
    expect(switchOrganizationMock).not.toHaveBeenCalled();
  });

  it('ends a route confirmation that never settles in the failed state and recovers on retry', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      getMyOrganizationsMock
        .mockImplementationOnce(() => new Promise(() => undefined))
        .mockResolvedValue(ALPHA_ACTIVE);

      renderProvider();
      await waitFor(() =>
        expect(getMyOrganizationsMock).toHaveBeenCalledTimes(1),
      );
      expect(screen.getByTestId('status')).toHaveTextContent('loading');

      await act(async () => {
        await vi.advanceTimersByTimeAsync(ROUTE_CONFIRMATION_TIMEOUT_MS + 1);
      });
      expect(screen.getByTestId('status')).toHaveTextContent('failed');

      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      await waitFor(() =>
        expect(screen.getByTestId('status')).toHaveTextContent('matched'),
      );
      expect(screen.getByTestId('confirmed-id')).toHaveTextContent('org_alpha');
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    {
      hang: () =>
        getMyOrganizationsMock.mockImplementationOnce(
          () => new Promise(() => undefined),
        ),
      name: 'the membership read',
      pendingStep: 'membership-read',
      stepsBefore: ['clear-caches', 'device-wipe', 'session-token'],
    },
    {
      hang: () =>
        getOrganizationsServiceMock.mockImplementationOnce(
          () => new Promise(() => undefined),
        ),
      name: 'the session token',
      pendingStep: 'session-token',
      stepsBefore: ['clear-caches', 'device-wipe'],
    },
    {
      hang: () => {
        getMyOrganizationsMock.mockResolvedValue(BRAVO_ACTIVE);
        switchOrganizationMock.mockImplementationOnce(
          () => new Promise(() => undefined),
        );
      },
      name: 'the activation',
      pendingStep: 'activate',
      stepsBefore: [
        'clear-caches',
        'device-wipe',
        'membership-read',
        'session-token',
      ],
    },
  ])(
    'names $name as the step a timed-out confirmation was waiting on',
    async ({ hang, pendingStep, stepsBefore }) => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        hang();
        renderProvider();
        await act(async () => {
          await vi.advanceTimersByTimeAsync(ROUTE_CONFIRMATION_TIMEOUT_MS + 1);
        });

        expect(screen.getByTestId('status')).toHaveTextContent('failed');
        const report = loggerWarnMock.mock.calls
          .map((call) => call[1])
          .find((context) => context.tags.reason === 'switch-failed');
        expect(report).toMatchObject({
          reportToSentry: true,
          tags: { errorName: 'RouteConfirmationTimeoutError', pendingStep },
        });
        expect(Object.keys(report.stepDurationsMs).sort()).toEqual(stepsBefore);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it('ends a confirmed switch whose route change never arrives in the failed state', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      getMyOrganizationsMock
        .mockResolvedValueOnce(ALPHA_ACTIVE)
        .mockResolvedValue(BRAVO_ACTIVE);
      renderProvider();
      await waitFor(() =>
        expect(screen.getByTestId('status')).toHaveTextContent('matched'),
      );

      fireEvent.click(screen.getByRole('button', { name: 'Switch to bravo' }));
      await waitFor(() =>
        expect(screen.getByTestId('switch-result')).toHaveTextContent('bravo'),
      );
      expect(screen.getByTestId('status')).toHaveTextContent('switching');

      await act(async () => {
        await vi.advanceTimersByTimeAsync(ROUTE_CONFIRMATION_TIMEOUT_MS + 1);
      });
      expect(screen.getByTestId('status')).toHaveTextContent('failed');
      expect(screen.getByTestId('is-confirmed')).toHaveTextContent('false');
      expect(setRequestOrganizationIdMock).toHaveBeenLastCalledWith(null);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not confirm a switched route once another tab has changed the organization', async () => {
    getMyOrganizationsMock
      .mockResolvedValueOnce(ALPHA_ACTIVE)
      .mockResolvedValueOnce(BRAVO_ACTIVE)
      .mockResolvedValue(ALPHA_ACTIVE);
    const { rerender } = renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('matched'),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Switch to bravo' }));
    await waitFor(() =>
      expect(screen.getByTestId('switch-result')).toHaveTextContent('bravo'),
    );

    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'genfeed:routed-organization-context:v1',
          newValue: 'changed',
        }),
      );
    });
    await waitFor(() =>
      expect(screen.getByTestId('confirmed-id')).toHaveTextContent('org_alpha'),
    );

    pathname = '/bravo/~/workspace/overview';
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <RoutedOrganizationProvider>
          <ContextProbe />
        </RoutedOrganizationProvider>
      </QueryClientProvider>,
    );

    await waitFor(() =>
      expect(getMyOrganizationsMock.mock.calls.length).toBeGreaterThan(3),
    );
    expect(screen.getByTestId('confirmed-id')).not.toHaveTextContent(
      'org_bravo',
    );
  });

  it('starts the token refresh and the list read together after activating the route organization', async () => {
    let resolveList: ((value: typeof ALPHA_ACTIVE) => void) | undefined;
    let resolveRefresh: (() => void) | undefined;
    getMyOrganizationsMock
      .mockResolvedValueOnce(BRAVO_ACTIVE)
      .mockImplementationOnce(
        () =>
          new Promise<typeof ALPHA_ACTIVE>((resolve) => {
            resolveList = resolve;
          }),
      );
    const service = {
      getMyOrganizations: getMyOrganizationsMock,
      switchOrganization: switchOrganizationMock,
    };
    getOrganizationsServiceMock.mockImplementation(
      (options?: { forceRefresh?: boolean }) =>
        options?.forceRefresh
          ? new Promise((resolve) => {
              resolveRefresh = () => resolve(service);
            })
          : Promise.resolve(service),
    );

    renderProvider();

    await waitFor(() =>
      expect(getOrganizationsServiceMock).toHaveBeenCalledWith({
        forceRefresh: true,
      }),
    );
    // Neither the refresh nor the list has answered, yet both have started.
    expect(getMyOrganizationsMock).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('status')).toHaveTextContent('switching');

    await act(async () => {
      resolveList?.(ALPHA_ACTIVE);
      resolveRefresh?.();
    });
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('matched'),
    );
    expect(screen.getByTestId('confirmed-id')).toHaveTextContent('org_alpha');
    expect(getMyOrganizationsMock).toHaveBeenCalledTimes(2);
  });

  it('throws when the hook is used outside its provider', () => {
    expect(() => render(<Orphan />)).toThrow(
      'useRoutedOrganization must be used within RoutedOrganizationProvider',
    );
  });
});
