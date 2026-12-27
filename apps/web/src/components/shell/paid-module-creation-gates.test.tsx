import CampaignNewPage from '@app/(protected)/[orgSlug]/[brandSlug]/automation/campaigns/new/page';
import WorkflowNewPage from '@app/(protected)/[orgSlug]/[brandSlug]/automation/workflows/new/page';
import OutreachNewPage from '@app/(protected)/[orgSlug]/[brandSlug]/messages/outreach/new/page';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  organizationId: 'org-1',
  settingsLoading: false,
  settings: {
    hasOrganizationBilling: true,
    isReleasePreviewEnabled: true,
    moduleOverrides: {},
  } as Record<string, unknown> | null,
  refreshSettings: vi.fn(),
  mounted: vi.fn(),
  create: vi.fn(),
}));
vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: () => state,
}));
vi.mock('@genfeedai/hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ orgHref: (path: string) => `/acme/~${path}` }),
}));
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
vi.mock('@/features/agents', () => {
  function CreationWizard() {
    state.mounted();
    return (
      <button type="button" onClick={state.create}>
        Create new work
      </button>
    );
  }
  return {
    AgentCampaignNewPage: CreationWizard,
    OutreachCampaignWizard: CreationWizard,
  };
});
vi.mock(
  '@app/(protected)/[orgSlug]/[brandSlug]/automation/workflows/new/WorkflowNewPageClient',
  () => ({
    default: () => {
      state.mounted();
      return (
        <button type="button" onClick={state.create}>
          Create new work
        </button>
      );
    },
  }),
);
const routes = [
  ['campaign', 'automation', CampaignNewPage],
  ['workflow', 'automation', WorkflowNewPage],
  ['outreach', 'messages', OutreachNewPage],
] as const;

beforeEach(() => {
  state.organizationId = 'org-1';
  state.settingsLoading = false;
  state.settings = {
    hasOrganizationBilling: true,
    isReleasePreviewEnabled: true,
    moduleOverrides: {},
  };
  state.mounted.mockClear();
  state.create.mockClear();
});

describe.each(routes)(
  '%s creation admission presentation',
  (_label, moduleId, Page) => {
    it('mounts a wizard under the enabled cloud default without requiring a subscription', () => {
      render(<Page />);
      const button = screen.getByRole('button', { name: 'Create new work' });
      expect(button).toBeVisible();
      expect(
        screen.queryByRole('link', { name: 'Manage subscription' }),
      ).toBeNull();
      fireEvent.click(button);
      expect(state.create).toHaveBeenCalledTimes(1);
    });
    it('does not mount a wizard when the organization explicitly hides the module', () => {
      state.settings = {
        hasOrganizationBilling: true,
        isReleasePreviewEnabled: true,
        moduleOverrides: { [moduleId]: false },
      };
      render(<Page />);
      expect(
        screen.queryByRole('button', { name: 'Create new work' }),
      ).toBeNull();
      expect(
        screen.getByRole('link', { name: 'Organization modules' }),
      ).toHaveAttribute(
        'href',
        expect.stringContaining('settings=organization%2Fgeneral'),
      );
    });
    it('allows creation even when hasPaidModuleSubscription is false under credit-pack access', () => {
      state.settings = {
        hasOrganizationBilling: true,
        isReleasePreviewEnabled: true,
        hasPaidModuleSubscription: false,
        moduleOverrides: { [moduleId]: true },
      };
      render(<Page />);
      expect(
        screen.getByRole('button', { name: 'Create new work' }),
      ).toBeVisible();
      expect(
        screen.queryByRole('link', { name: 'Manage subscription' }),
      ).toBeNull();
    });
    it('unmounts creation work when the organization turns the module off', () => {
      state.settings = {
        hasOrganizationBilling: true,
        isReleasePreviewEnabled: true,
        moduleOverrides: { [moduleId]: true },
      };
      const { rerender } = render(<Page />);
      expect(
        screen.getByRole('button', { name: 'Create new work' }),
      ).toBeVisible();
      state.settings = {
        ...state.settings,
        moduleOverrides: { [moduleId]: false },
      };
      rerender(<Page />);
      expect(
        screen.queryByRole('button', { name: 'Create new work' }),
      ).toBeNull();
      expect(
        screen.getByRole('link', { name: 'Organization modules' }),
      ).toBeVisible();
    });
    it('preserves self-hosted access from verified server billing configuration', () => {
      state.settings = { hasOrganizationBilling: false, moduleOverrides: {} };
      render(<Page />);
      expect(
        screen.getByRole('button', { name: 'Create new work' }),
      ).toBeVisible();
    });
  },
);
