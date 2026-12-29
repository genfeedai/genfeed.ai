// @vitest-environment jsdom
'use client';

import {
  useBrand,
  useBrandId,
  useSelectedBrand,
} from '@genfeedai/contexts/user/brand-context/brand-context';
import { BrandProvider } from '@genfeedai/contexts/user/brand-context/brand-provider';
import { testId } from '@genfeedai/helpers/testing/test-id.helper';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const useAuthMock = vi.fn();
const useParamsMock = vi.fn();
const usePathnameMock = vi.fn(() => '');
const useUserMock = vi.fn();
const useAuthedServiceMock = vi.fn();
const loadClientProtectedBootstrapMock = vi.hoisted(() => vi.fn());
const clearClientProtectedBootstrapCacheMock = vi.hoisted(() => vi.fn());

vi.mock('@genfeedai/auth-client/react', () => ({
  useAuth: () => useAuthMock(),
}));

vi.mock('@genfeedai/hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => useAuthMock(),
}));

vi.mock('@genfeedai/hooks/auth/use-auth-user/use-auth-user', () => ({
  useAuthUser: () => useUserMock(),
}));

vi.mock('next/navigation', () => ({
  useParams: () => useParamsMock(),
  usePathname: () => usePathnameMock(),
}));

vi.mock('../internal/context-authed-service', () => ({
  clearContextTokenCache: vi.fn(),
  useContextAuthedService: () => useAuthedServiceMock,
}));

vi.mock('@helpers/auth/auth.helper', () => ({
  getAuthPublicData: vi.fn((user: { publicMetadata?: unknown }) => {
    const meta = (user?.publicMetadata ?? {}) as Record<string, string>;
    return { brand: meta.brand ?? '', organization: meta.organization ?? '' };
  }),
  getPlaywrightAuthState: vi.fn(() => null),
}));

vi.mock('@genfeedai/services/organization/organizations.service', () => ({
  OrganizationsService: { getInstance: vi.fn() },
}));

vi.mock('@genfeedai/services/organization/users.service', () => ({
  UsersService: { getInstance: vi.fn() },
}));

vi.mock('@genfeedai/services/auth/auth.service', () => ({
  AuthService: { getInstance: vi.fn(() => ({})) },
}));

vi.mock('@genfeedai/services/core/interceptor.service', () => ({
  clearAllServiceInstances: vi.fn(),
}));

vi.mock('@genfeedai/services/core/logger.service', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

vi.mock(
  '../../providers/protected-bootstrap/client-protected-bootstrap',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('../../providers/protected-bootstrap/client-protected-bootstrap')
    >()),
    clearClientProtectedBootstrapCache: clearClientProtectedBootstrapCacheMock,
    loadClientProtectedBootstrap: loadClientProtectedBootstrapMock,
  }),
);

function BrandIdConsumer({ onRender }: { onRender: () => void }) {
  onRender();
  const brandId = useBrandId();
  return <span data-testid="identity-brand-id">{brandId}</span>;
}

function SelectedBrandConsumer({ onRender }: { onRender: () => void }) {
  onRender();
  const selectedBrand = useSelectedBrand();
  return (
    <span data-testid="identity-selected-brand">
      {selectedBrand?.label ?? ''}
    </span>
  );
}

function SettingsConsumer({
  onRefreshReady,
  onRender,
}: {
  onRefreshReady: (refresh: () => Promise<void>) => void;
  onRender: () => void;
}) {
  onRender();
  const brand = useBrand();
  onRefreshReady(brand.refreshSettings);
  return (
    <span data-testid="settings-model-id">
      {String(brand.settings?.enabledModelIds?.[0] ?? '')}
    </span>
  );
}

function TestQueryWrapper({
  children,
  client,
}: {
  children: ReactNode;
  client: QueryClient;
}) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe('BrandIdentityContext split', () => {
  const enabledModelId = testId('model');
  const updatedModelId = testId('model', 3);

  const initialBootstrap = {
    accessState: null,
    brandId: 'brand_123',
    brands: [
      {
        _id: 'brand_123',
        id: 'brand_123',
        label: 'Alpha',
      },
    ],
    currentUser: null,
    fleetCapabilities: {
      brandEnabled: true,
      brandId: 'brand_123',
      id: 'fleet-capabilities:org_123:brand_123',
      organizationId: 'org_123',
    },
    organizationId: 'org_123',
    settings: {
      enabledModelIds: [enabledModelId],
      organization: 'org_123',
    },
    streak: null,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    useAuthedServiceMock.mockReset();
    loadClientProtectedBootstrapMock.mockResolvedValue(null);
    useParamsMock.mockReturnValue({});
    usePathnameMock.mockReturnValue('');
    useAuthMock.mockReturnValue({
      isLoaded: true,
      isSignedIn: true,
      orgId: 'org_123',
      userId: 'authProvider_123',
    });
    useUserMock.mockReturnValue({
      user: {
        publicMetadata: {
          brand: 'brand_123',
          organization: 'org_123',
        },
      },
    });
  });

  it('does not re-render useBrandId or useSelectedBrand consumers when unrelated BrandProvider state changes', async () => {
    let serverSettings: Record<string, unknown> = initialBootstrap.settings;
    let snapshot: typeof initialBootstrap | null = initialBootstrap;

    loadClientProtectedBootstrapMock.mockImplementation(async () => {
      snapshot ??= { ...initialBootstrap, settings: serverSettings };
      return snapshot;
    });
    clearClientProtectedBootstrapCacheMock.mockImplementation(() => {
      snapshot = null;
    });

    let refreshSettings: (() => Promise<void>) | undefined;
    let brandIdRenders = 0;
    let selectedBrandRenders = 0;
    let fullBrandRenders = 0;

    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { gcTime: 0, retry: false, staleTime: 0 },
      },
    });

    render(
      <TestQueryWrapper client={queryClient}>
        <BrandProvider initialBootstrap={initialBootstrap as never}>
          <BrandIdConsumer
            onRender={() => {
              brandIdRenders += 1;
            }}
          />
          <SelectedBrandConsumer
            onRender={() => {
              selectedBrandRenders += 1;
            }}
          />
          <SettingsConsumer
            onRefreshReady={(refresh) => {
              refreshSettings = refresh;
            }}
            onRender={() => {
              fullBrandRenders += 1;
            }}
          />
        </BrandProvider>
      </TestQueryWrapper>,
    );

    expect(screen.getByTestId('identity-brand-id')).toHaveTextContent(
      'brand_123',
    );
    expect(screen.getByTestId('identity-selected-brand')).toHaveTextContent(
      'Alpha',
    );
    expect(screen.getByTestId('settings-model-id')).toHaveTextContent(
      enabledModelId,
    );

    const initialBrandIdRenders = brandIdRenders;
    const initialSelectedBrandRenders = selectedBrandRenders;
    const initialFullBrandRenders = fullBrandRenders;

    serverSettings = {
      ...initialBootstrap.settings,
      enabledModelIds: [updatedModelId],
    };

    await act(async () => {
      await refreshSettings?.();
    });

    await waitFor(() => {
      expect(screen.getByTestId('settings-model-id')).toHaveTextContent(
        updatedModelId,
      );
    });

    expect(fullBrandRenders).toBeGreaterThan(initialFullBrandRenders);
    expect(brandIdRenders).toBe(initialBrandIdRenders);
    expect(selectedBrandRenders).toBe(initialSelectedBrandRenders);
  });
});
