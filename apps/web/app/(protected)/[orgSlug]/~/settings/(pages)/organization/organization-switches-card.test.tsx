import '@testing-library/jest-dom/vitest';
import { readPageControls } from '@genfeedai/agent/utils/page-controls.bridge';
import { MemberRole } from '@genfeedai/contracts';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@/components/agent/page-controls-bridge';
import OrganizationSwitchesCard from './organization-switches-card';

const mocks = vi.hoisted(() => ({
  isLoading: false,
  loggerError: vi.fn(),
  organizationId: 'org-1',
  role: 'owner' as string | null,
  settings: {} as Record<string, unknown> | null,
  updateSettings: vi.fn(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ organizationId: mocks.organizationId }),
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
    isLoading: mocks.isLoading,
    settings: mocks.settings,
    updateSettings: mocks.updateSettings,
  }),
}));
vi.mock('@services/core/logger.service', () => ({
  logger: { error: mocks.loggerError },
}));
/** What an organization is created with. */
const DEFAULTS = {
  isGenerateArticlesEnabled: false,
  isGenerateImagesEnabled: true,
  isGenerateMusicEnabled: true,
  isGenerateVideosEnabled: true,
  isNotificationsEmailEnabled: true,
  isNotificationsTelegramEnabled: true,
};

const toggle = (name: string) => screen.getByRole('switch', { name });

describe('OrganizationSwitchesCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isLoading = false;
    mocks.organizationId = 'org-1';
    mocks.role = MemberRole.OWNER;
    mocks.settings = { ...DEFAULTS };
    mocks.updateSettings.mockResolvedValue(undefined);
  });

  it('shows what the organization can generate', () => {
    render(<OrganizationSwitchesCard group="organizationGeneration" />);
    expect(toggle('Video generation')).toBeChecked();
    expect(toggle('Image generation')).toBeChecked();
    expect(toggle('Music generation')).toBeChecked();
    expect(toggle('Article generation')).not.toBeChecked();
  });

  it.each([
    ['Video generation', 'isGenerateVideosEnabled', false],
    ['Image generation', 'isGenerateImagesEnabled', false],
    ['Music generation', 'isGenerateMusicEnabled', false],
    ['Article generation', 'isGenerateArticlesEnabled', true],
  ])('lets an admin switch %s', async (name, key, isEnabled) => {
    mocks.role = MemberRole.ADMIN;
    render(<OrganizationSwitchesCard group="organizationGeneration" />);
    await userEvent.click(toggle(name));
    await waitFor(() =>
      expect(mocks.updateSettings).toHaveBeenCalledWith(key, isEnabled),
    );
    expect(await screen.findByText('Setting saved.')).toBeInTheDocument();
  });

  it('shows a member the state without letting them change it', () => {
    mocks.role = MemberRole.CREATOR;
    render(<OrganizationSwitchesCard group="organizationGeneration" />);
    for (const item of screen.getAllByRole('switch'))
      expect(item).toBeDisabled();
    expect(
      screen.getByText('Only owners and admins can change these settings.'),
    ).toBeInTheDocument();
  });

  it('leaves every switch to the person, never to the page agent', () => {
    render(<OrganizationSwitchesCard group="organizationGeneration" />);
    const controls = readPageControls() ?? [];
    expect(controls).toHaveLength(4);
    for (const control of controls) expect(control.confirm).toBeTruthy();
  });

  it.each([
    ['Email notifications', 'isNotificationsEmailEnabled'],
    ['Telegram notifications', 'isNotificationsTelegramEnabled'],
  ])('lets an owner turn %s off for the whole team', async (name, key) => {
    render(<OrganizationSwitchesCard group="organizationNotifications" />);
    expect(screen.getAllByRole('switch')).toHaveLength(2);
    await userEvent.click(toggle(name));
    await waitFor(() =>
      expect(mocks.updateSettings).toHaveBeenCalledWith(key, false),
    );
  });
});
