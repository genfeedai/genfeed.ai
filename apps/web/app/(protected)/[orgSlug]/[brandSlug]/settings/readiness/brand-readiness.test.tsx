import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import '@testing-library/jest-dom/vitest';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import BrandReadiness from './brand-readiness';

const CREDENTIALS = [
  {
    externalHandle: 'ready-account',
    id: 'credential-ready',
    isConnected: true,
    platform: 'twitter',
  },
  {
    externalHandle: 'blocked-account',
    id: 'credential-blocked',
    isConnected: true,
    platform: 'linkedin',
  },
];

const READY_CONTEXT = {
  account: {
    handle: 'ready-account',
    id: 'credential-ready',
    label: 'Ready account',
    platform: 'twitter',
  },
  readiness: {
    appReviewStatus: 'pass',
    callbackUrlStatus: 'pass',
    canSchedule: true,
    diagnostics: [],
    isRetryable: false,
    permissionScopeStatus: 'pass',
    providerKey: 'twitter',
    quotaStatus: 'pass',
    state: 'publish_capable',
    tokenFreshness: 'pass',
  },
  surface: 'post',
};

const BLOCKED_CONTEXT = {
  account: {
    handle: 'blocked-account',
    id: 'credential-blocked',
    label: 'Blocked account',
    platform: 'linkedin',
  },
  readiness: {
    appReviewStatus: 'fail',
    callbackUrlStatus: 'pass',
    canSchedule: false,
    diagnostics: [
      {
        classification: 'missing_permission_scope',
        code: 'missing_scope',
        correctiveAction: 'Reconnect with publishing permissions.',
        details: { token: 'must-not-render-or-copy' },
        isRetryable: false,
        message:
          'Publishing permission is missing. token=must-not-render-or-copy',
        severity: 'error',
      },
    ],
    isRetryable: false,
    permissionScopeStatus: 'fail',
    providerKey: 'linkedin',
    quotaStatus: 'unknown',
    requiredAction: 'Reconnect the LinkedIn account.',
    state: 'blocked',
    tokenFreshness: 'pass',
  },
  surface: 'post',
};

const mocks = vi.hoisted(() => ({
  brandDetail: {} as Record<string, unknown>,
  copyToClipboard: vi.fn(),
  credentialsService: {} as Record<string, unknown>,
  getPublishingContext: vi.fn(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@/hooks/pages/use-brand-detail/use-brand-detail', () => ({
  useBrandDetail: () => mocks.brandDetail,
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@services/organization/credentials.service', () => ({
  CredentialsService: { getInstance: () => mocks.credentialsService },
}));

vi.mock('@services/core/clipboard.service', () => ({
  ClipboardService: {
    getInstance: () => ({ copyToClipboard: mocks.copyToClipboard }),
  },
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn() },
}));

vi.mock('@ui/primitives/alert', () => ({
  Alert: ({ children }: { children: ReactNode }) => (
    <div role="alert">{children}</div>
  ),
}));

vi.mock('@ui/layout/container/Container', () => ({
  default: ({ children, label }: { children: ReactNode; label?: string }) => (
    <main aria-label={label}>{children}</main>
  ),
}));

function rowOf(name: string) {
  return within(screen.getByText(name).closest('tr') as HTMLElement);
}

describe('BrandReadiness', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.brandDetail = {
      brand: { credentials: CREDENTIALS },
      brandId: 'brand-1',
      hasBrandId: true,
      isLoading: false,
    };
    mocks.getPublishingContext.mockImplementation(
      async (credentialId: string) =>
        credentialId === 'credential-ready' ? READY_CONTEXT : BLOCKED_CONTEXT,
    );
    Object.assign(mocks.credentialsService, {
      getPublishingContext: mocks.getPublishingContext,
    });
  });

  it('shows a ready and a blocked account with their checks and redacted next step', async () => {
    render(<BrandReadiness />, { wrapper: queryClientWrapper() });

    expect(await screen.findByText('Ready account')).toBeVisible();
    expect(screen.getByRole('main', { name: 'Readiness' })).toBeVisible();
    expect(rowOf('Ready account').getByText('Publish Capable')).toBeVisible();
    expect(rowOf('Ready account').getByText('Ready to publish.')).toBeVisible();
    expect(rowOf('Blocked account').getByText('Blocked')).toBeVisible();
    expect(
      rowOf('Blocked account').getByText('Reconnect the LinkedIn account.'),
    ).toBeVisible();
    expect(
      screen.queryByText('must-not-render-or-copy'),
    ).not.toBeInTheDocument();
  });

  it('copies redacted diagnostics for the account of the row', async () => {
    mocks.getPublishingContext.mockImplementation(
      async (credentialId: string) =>
        credentialId === 'credential-ready'
          ? READY_CONTEXT
          : {
              ...BLOCKED_CONTEXT,
              readiness: { ...BLOCKED_CONTEXT.readiness, requiredAction: '' },
            },
    );
    render(<BrandReadiness />, { wrapper: queryClientWrapper() });
    await screen.findByText('Blocked account');

    expect(
      rowOf('Blocked account').getByText(
        /Publishing permission is missing\. token=\[REDACTED\]/,
      ),
    ).toBeVisible();
    fireEvent.click(
      rowOf('Blocked account').getByRole('button', {
        name: 'Copy diagnostics',
      }),
    );

    await waitFor(() => {
      expect(mocks.copyToClipboard).toHaveBeenCalledTimes(1);
    });
    const copied = mocks.copyToClipboard.mock.calls[0][0] as string;
    expect(copied).toContain(
      'Publishing permission is missing. token=[REDACTED]',
    );
    expect(copied).toContain('Token: Pass');
    expect(copied).not.toContain('must-not-render-or-copy');
  });

  it('marks an account whose readiness could not be read as unavailable', async () => {
    mocks.getPublishingContext.mockImplementation(
      async (credentialId: string) => {
        if (credentialId === 'credential-blocked') {
          throw new Error('provider down');
        }
        return READY_CONTEXT;
      },
    );
    render(<BrandReadiness />, { wrapper: queryClientWrapper() });

    expect(await screen.findByText('Ready account')).toBeVisible();
    expect(await screen.findByText('Unavailable')).toBeVisible();
    expect(
      screen.getByText(
        'Readiness could not be loaded. Refresh this page to retry.',
      ),
    ).toBeVisible();
  });

  it('paints the cached readiness on return while it re-checks, and never for another brand', async () => {
    const client = createTestQueryClient();
    const firstVisit = render(<BrandReadiness />, {
      wrapper: queryClientWrapper(client),
    });
    expect(await screen.findByText('Ready account')).toBeVisible();
    firstVisit.unmount();

    mocks.getPublishingContext.mockReturnValue(new Promise(() => {}));
    const secondVisit = render(<BrandReadiness />, {
      wrapper: queryClientWrapper(client),
    });
    expect(screen.getByText('Ready account')).toBeVisible();
    secondVisit.unmount();

    mocks.brandDetail = { ...mocks.brandDetail, brandId: 'brand-2' };
    render(<BrandReadiness />, { wrapper: queryClientWrapper(client) });
    expect(screen.queryByText('Ready account')).not.toBeInTheDocument();
  });

  it.each([
    ['no account is connected', []],
    [
      'the only login reads ads',
      [
        {
          externalName: 'Person',
          id: 'credential-ads',
          isConnected: true,
          platform: 'facebook',
        },
      ],
    ],
  ])('points to Socials when %s', (_case, credentials) => {
    mocks.brandDetail = { ...mocks.brandDetail, brand: { credentials } };
    render(<BrandReadiness />, { wrapper: queryClientWrapper() });

    expect(screen.getByText('No connected accounts')).toBeVisible();
    expect(
      screen.getByText(
        'Connect an account in Socials to see whether it can publish.',
      ),
    ).toBeVisible();
  });

  it('shows an error for an invalid or missing brand', () => {
    mocks.brandDetail = { ...mocks.brandDetail, hasBrandId: false };
    const { rerender } = render(<BrandReadiness />, {
      wrapper: queryClientWrapper(),
    });
    expect(screen.getByRole('alert')).toHaveTextContent('Invalid brand ID.');
    expect(screen.getByRole('main', { name: 'Readiness' })).toBeInTheDocument();

    mocks.brandDetail = {
      ...mocks.brandDetail,
      brand: null,
      hasBrandId: true,
    };
    rerender(<BrandReadiness />);
    expect(screen.getByRole('alert')).toHaveTextContent('Brand not found.');
  });
});
