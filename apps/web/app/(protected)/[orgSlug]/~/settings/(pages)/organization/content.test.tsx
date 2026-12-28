import { useBrand } from '@contexts/user/brand-context/brand-context';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SettingsOrganizationPage from './content';
import '@testing-library/jest-dom/vitest';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: vi.fn(() => ({
    isReady: true,
    organizationId: 'org-123',
    selectedBrand: null,
  })),
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: vi.fn(() => vi.fn()),
}));

vi.mock('@/hooks/data/organization/use-organization/use-organization', () => ({
  useOrganization: vi.fn(() => ({
    settings: {
      isFleetNsfwVisible: false,
    },
    updateSettings: vi.fn(),
  })),
}));

vi.mock('./organization-identity-card', () => ({
  default: ({ organizationId }: { organizationId: string }) => (
    <div>Organization identity for {organizationId}</div>
  ),
}));

vi.mock('./organization-identity-defaults-card', () => ({
  default: () => <div>Organization identity defaults</div>,
}));

vi.mock('./organization-generation-defaults-card', () => ({
  default: () => <div>Organization generation defaults</div>,
}));

vi.mock('./organization-generation-switches-card', () => ({
  default: () => <div>Organization generation switches</div>,
}));

vi.mock('./organization-prompt-enhancement-card', () => ({
  default: () => <div>Organization prompt enhancement defaults</div>,
}));

vi.mock('./organization-publishing-caps-card', () => ({
  default: () => <div>Organization publishing caps</div>,
}));

vi.mock('@tanstack/react-query', () => ({
  useQuery: vi.fn(() => ({
    data: null,
    isLoading: false,
    refetch: vi.fn(),
  })),
  useQueryClient: vi.fn(() => ({
    setQueryData: vi.fn(),
  })),
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: vi.fn(() => ({
      error: vi.fn(),
      success: vi.fn(),
    })),
  },
}));

const access = vi.hoisted(() => ({ canManage: true }));

vi.mock('@/features/settings/access/use-can-manage-organization', () => ({
  useCanManageOrganization: () => access.canManage,
}));

describe('SettingsOrganizationPage', () => {
  beforeEach(() => {
    access.canManage = true;
    vi.clearAllMocks();
    vi.mocked(useBrand).mockReturnValue({
      isReady: true,
      organizationId: 'org-123',
      selectedBrand: null,
    } as unknown as ReturnType<typeof useBrand>);
  });

  it('should render without crashing', () => {
    const { container } = render(<SettingsOrganizationPage />);
    expect(container.firstChild).toBeInTheDocument();
  });

  it('shows the organization identity instead of raw ids or the current brand', () => {
    render(<SettingsOrganizationPage />);

    expect(
      screen.getByText('Organization identity for org-123'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Organization ID')).not.toBeInTheDocument();
    expect(screen.queryByText('Current Brand')).not.toBeInTheDocument();
  });

  it('shows identity, generation and publishing defaults on the same page', () => {
    render(<SettingsOrganizationPage />);

    expect(screen.getByText('Organization identity defaults')).toBeVisible();
    expect(screen.getByText('Organization generation defaults')).toBeVisible();
    expect(
      screen.getByText('Organization prompt enhancement defaults'),
    ).toBeVisible();
    expect(screen.getByText('Organization publishing caps')).toBeVisible();
  });

  it('offers an organization default language', () => {
    render(<SettingsOrganizationPage />);

    expect(screen.getByTestId('org-default-locale-trigger')).toBeEnabled();
    expect(
      screen.queryByText('Only owners and admins can change these settings.'),
    ).toBeNull();
  });

  it('leaves defaults and fleet controls to their own pages', () => {
    render(<SettingsOrganizationPage />);

    expect(screen.queryByText('Organization Identity Defaults')).toBeNull();
    expect(screen.queryByText(/start agent/i)).toBeNull();
    expect(screen.queryByText(/Reveal fleet NSFW/i)).toBeNull();
  });

  it('shows the language but keeps it read-only for a member who cannot save it', () => {
    access.canManage = false;
    render(<SettingsOrganizationPage />);

    expect(screen.getByTestId('org-default-locale-trigger')).toBeDisabled();
    expect(
      screen.getByText('Only owners and admins can change these settings.'),
    ).toBeVisible();
  });
});
