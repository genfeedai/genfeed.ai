// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import OrganizationAvailabilityPage from './OrganizationAvailabilityPage';

const mocks = vi.hoisted(() => ({
  patchSettings: vi.fn(),
  refresh: vi.fn(),
  redirect: vi.fn(),
  role: 'owner' as string | undefined,
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
vi.mock('next/navigation', () => ({
  usePathname: () => '/acme/~/apps/organization',
  useSearchParams: () => new URLSearchParams(),
  redirect: mocks.redirect,
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    orgHref: (path: string) => `/acme/~${path}`,
    orgSlug: 'acme',
  }),
}));
vi.mock(
  '@genfeedai/contexts/user/organization-context/organization-context',
  () => ({
    useRoutedOrganization: () => ({
      confirmedOrganizationId: 'org-1',
      organizations: [{ id: 'org-1', label: 'Acme Studio' }],
    }),
  }),
);
vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ organizationId: 'org-1' }),
}));
vi.mock(
  '@genfeedai/contexts/providers/protected-bootstrap/client-protected-bootstrap',
  () => ({ clearClientProtectedBootstrapCache: vi.fn() }),
);
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => {
  const getService = async () => ({ patchSettings: mocks.patchSettings });
  return { useAuthedService: () => getService };
});
vi.mock('@/hooks/feature-flags/provider', () => ({
  useFeatureFlagContext: () => ({ flags: {}, isConfigured: true }),
}));
vi.mock(
  '@genfeedai/contexts/providers/access-state/access-state.provider',
  () => ({ useAccessState: () => ({ isSuperAdmin: false }) }),
);
vi.mock('@/hooks/auth/use-user-role/use-user-role', () => ({
  useUserRole: () => mocks.role,
}));
vi.mock('@/hooks/data/organization/use-organization/use-organization', () => ({
  useOrganization: () => ({
    isLoading: false,
    refresh: mocks.refresh,
    settings: { hasOrganizationBilling: false, moduleOverrides: {} },
  }),
}));

const switchFor = (app: string) =>
  screen.queryByRole('switch', { name: `${app} available to members` });

describe('OrganizationAvailabilityPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.role = 'owner';
    mocks.patchSettings.mockResolvedValue({});
    mocks.refresh.mockResolvedValue(undefined);
  });

  it.each(['owner', 'admin'])(
    'shows an %s one switch per organization app',
    (role) => {
      mocks.role = role;
      render(<OrganizationAvailabilityPage />);

      expect(
        screen.getByText(
          'Turning an app off hides it for everyone in Acme Studio.',
        ),
      ).toBeInTheDocument();
      for (const app of ['Messages', 'Discovery', 'Publishing', 'Analytics'])
        expect(switchFor(app)).toBeInTheDocument();
      expect(switchFor('Newsletter')).not.toBeInTheDocument();
      expect(mocks.redirect).not.toHaveBeenCalled();
    },
  );

  it('writes the organization override when a switch is turned off', async () => {
    render(<OrganizationAvailabilityPage />);

    fireEvent.click(switchFor('Turbo') as HTMLElement);

    await waitFor(() =>
      expect(mocks.patchSettings).toHaveBeenCalledWith('org-1', {
        moduleOverrides: { turbo: false },
      }),
    );
  });

  it('sends a member to My apps without showing a switch', () => {
    mocks.role = 'user';
    // The real redirect stops the render by throwing.
    mocks.redirect.mockImplementation(() => {
      throw new Error('NEXT_REDIRECT');
    });
    expect(() => render(<OrganizationAvailabilityPage />)).toThrow(
      'NEXT_REDIRECT',
    );

    expect(mocks.redirect).toHaveBeenCalledWith('/acme/~/apps');
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });

  it('waits for the role before deciding', () => {
    mocks.role = undefined;
    render(<OrganizationAvailabilityPage />);

    expect(mocks.redirect).not.toHaveBeenCalled();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });
});
