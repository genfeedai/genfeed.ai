import { act, fireEvent, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrganizationModulePreferenceGateProps } from '@/props/guards/organization-module-preference-gate.props';
import OrganizationModulePreferenceGate from './OrganizationModulePreferenceGate';

const state = vi.hoisted(() => ({
  organizationId: 'org-1',
  settingsLoading: false,
  settings: { hasOrganizationBilling: true, moduleOverrides: {} } as Record<
    string,
    unknown
  > | null,
  refreshSettings: vi.fn(),
  created: vi.fn(),
  disposed: vi.fn(),
}));
vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: () => state,
}));
// Admin → Flags as the release migration leaves it.
vi.mock('@/hooks/feature-flags/provider', () => ({
  useFeatureFlagContext: () => ({
    flags: {
      release_analytics: true,
      release_discovery: true,
      release_publishing: true,
      release_turbo: true,
    },
    isConfigured: true,
    isReady: true,
  }),
}));
vi.mock('@genfeedai/hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ orgHref: (path: string) => `/acme/~${path}` }),
}));
vi.mock('next-intl', async () => {
  const { createTranslateFromCatalog } = await import(
    '@ui/tests/next-intl.stub'
  );
  return {
    useTranslations: createTranslateFromCatalog({
      common: {
        settings: {
          organizationModules: {
            disabledTitle: '{module} is disabled',
            disabledHelp:
              'An owner or admin can enable this module. Existing projects remain readable and exportable.',
            manageModules: 'Organization modules',
            subscriptionTitle: '{module} requires an active paid subscription',
            subscriptionHelp:
              'Existing data remains readable and exportable. A paid plan is required to start new work.',
            manageSubscription: 'Manage subscription',
            unreleasedTitle: '{module} is not released yet',
            unreleasedHelp:
              'Existing projects remain readable and exportable. New work opens when the module is released.',
            loading: 'Loading module settings…',
            unavailable: 'Module settings are unavailable.',
            retry: 'Retry loading',
            loadFailed: 'Could not load module settings. Try again.',
            modules: {
              agent: { label: 'Agent' },
              playground: { label: 'Playground' },
              storyboard: { label: 'Storyboard' },
              turbo: { label: 'Turbo' },
              clipper: { label: 'Clipper' },
              editor: { label: 'Editor' },
              motion: { label: 'Motion' },
              discovery: { label: 'Discovery' },
              automation: { label: 'Automation' },
              messages: { label: 'Messages' },
            },
          },
        },
      },
    }),
  };
});
function CreationForm() {
  useEffect(() => {
    state.created();
    return () => {
      state.disposed();
    };
  }, []);
  return <span>Create a project</span>;
}
function view(
  moduleId: OrganizationModulePreferenceGateProps['moduleId'] = 'turbo',
) {
  return (
    <OrganizationModulePreferenceGate moduleId={moduleId}>
      <CreationForm />
    </OrganizationModulePreferenceGate>
  );
}
beforeEach(() => {
  state.organizationId = 'org-1';
  state.settingsLoading = false;
  state.settings = { hasOrganizationBilling: true, moduleOverrides: {} };
  state.refreshSettings.mockReset();
  state.created.mockClear();
  state.disposed.mockClear();
});
describe('credit-based module creation gate', () => {
  it('does not mount turbo creation under cloud defaults', () => {
    render(view('turbo'));
    expect(state.created).not.toHaveBeenCalled();
    expect(screen.queryByText('Create a project')).not.toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Organization modules' }),
    ).toHaveAttribute('href', '/acme/~/settings/general');
  });
  it.each(['clipper', 'editor', 'motion'] as const)(
    'shows %s as not released on cloud without release preview',
    (moduleId) => {
      state.settings = {
        hasOrganizationBilling: true,
        moduleOverrides: { [moduleId]: true },
      };
      render(view(moduleId));
      expect(state.created).not.toHaveBeenCalled();
      expect(screen.getByRole('status')).toHaveTextContent(
        'is not released yet',
      );
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
    },
  );
  it('mounts unreleased creation on release preview when shown', () => {
    state.settings = {
      hasOrganizationBilling: true,
      isReleasePreviewEnabled: true,
      moduleOverrides: { clipper: true },
    };
    render(view('clipper'));
    expect(state.created).toHaveBeenCalledTimes(1);
  });
  it('mounts enabled credit-based work without subscription or balance signals', () => {
    state.settings = {
      hasOrganizationBilling: true,
      moduleOverrides: { turbo: true },
    };
    render(view());
    expect(state.created).toHaveBeenCalledTimes(1);
  });
  it('hides Playground by default on cloud until explicitly enabled', () => {
    const { rerender } = render(view('playground'));
    expect(state.created).not.toHaveBeenCalled();
    expect(
      screen.getByRole('link', { name: 'Organization modules' }),
    ).toBeInTheDocument();
    state.settings = {
      hasOrganizationBilling: true,
      moduleOverrides: { playground: true },
    };
    rerender(view('playground'));
    expect(state.created).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
  it.each([
    ['storyboard', 'Storyboard'],
    ['agent', 'Agent'],
  ] as const)(
    'shows %s as not released on cloud, and opens it on release preview',
    (moduleId, label) => {
      render(view(moduleId));
      expect(state.created).not.toHaveBeenCalled();
      expect(screen.getByRole('status')).toHaveTextContent(
        `${label} is not released yet`,
      );
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
    },
  );
  it.each(['playground', 'storyboard', 'agent'] as const)(
    'mounts %s on release preview when enabled and on self-hosted',
    (moduleId) => {
      state.settings = {
        hasOrganizationBilling: true,
        isReleasePreviewEnabled: true,
        moduleOverrides: moduleId === 'agent' ? {} : { [moduleId]: true },
      };
      const { unmount } = render(view(moduleId));
      expect(state.created).toHaveBeenCalledTimes(1);
      unmount();
      state.created.mockClear();
      state.settings = { hasOrganizationBilling: false, moduleOverrides: {} };
      render(view(moduleId));
      expect(state.created).toHaveBeenCalledTimes(1);
    },
  );
  it('keeps Agent open for an organization that turned the module switches off', () => {
    state.settings = {
      hasOrganizationBilling: true,
      isReleasePreviewEnabled: true,
      moduleOverrides: { playground: false, storyboard: false },
    };
    render(view('agent'));
    expect(state.created).toHaveBeenCalledTimes(1);
  });
  it('uses explicit self-hosted runtime defaults', () => {
    state.settings = { hasOrganizationBilling: false, moduleOverrides: {} };
    render(view('editor'));
    expect(state.created).toHaveBeenCalledTimes(1);
  });
  it.each([
    null,
    {},
    { hasOrganizationBilling: 'true', moduleOverrides: {} },
    { hasOrganizationBilling: true, moduleOverrides: { turbo: 'true' } },
  ])('does not mount creation from unknown settings: %j', (settings) => {
    state.settings = settings;
    render(view());
    expect(state.created).not.toHaveBeenCalled();
    expect(
      screen.getByRole('button', { name: 'Retry loading' }),
    ).toBeInTheDocument();
  });
  it('waits for settings loading and organization scope before mounting', () => {
    state.settings = {
      hasOrganizationBilling: true,
      moduleOverrides: { turbo: true },
    };
    state.settingsLoading = true;
    const { rerender } = render(view());
    expect(state.created).not.toHaveBeenCalled();
    expect(
      screen.getByRole('button', { name: 'Retry loading' }),
    ).toBeDisabled();
    state.settingsLoading = false;
    state.organizationId = '';
    rerender(view());
    expect(state.created).not.toHaveBeenCalled();
    state.organizationId = 'org-1';
    rerender(view());
    expect(state.created).toHaveBeenCalledTimes(1);
  });
  it('removes the creation view when the enabled preference is revoked', () => {
    state.settings = {
      hasOrganizationBilling: true,
      moduleOverrides: { turbo: true },
    };
    const { rerender } = render(view());
    state.settings = {
      hasOrganizationBilling: true,
      moduleOverrides: { turbo: false },
    };
    rerender(view());
    expect(state.disposed).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Create a project')).not.toBeInTheDocument();
  });
  it('joins repeated retry clicks and reports failed reloads without opening creation', async () => {
    state.settings = null;
    let reject: ((failure: Error) => void) | undefined;
    state.refreshSettings.mockImplementation(
      () =>
        new Promise<void>((_, fail) => {
          reject = fail;
        }),
    );
    render(view());
    const button = screen.getByRole('button', { name: 'Retry loading' });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(state.refreshSettings).toHaveBeenCalledTimes(1);
    await act(async () => {
      reject?.(new Error('Unavailable'));
    });
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Could not load module settings',
    );
    expect(button).toBeEnabled();
    expect(state.created).not.toHaveBeenCalled();
  });
  it('discards a late retry failure after switching organization', async () => {
    state.settings = null;
    let reject: ((failure: Error) => void) | undefined;
    state.refreshSettings.mockImplementation(
      () =>
        new Promise<void>((_, fail) => {
          reject = fail;
        }),
    );
    const { rerender } = render(view());
    fireEvent.click(screen.getByRole('button', { name: 'Retry loading' }));
    state.organizationId = 'org-2';
    state.settings = { hasOrganizationBilling: false, moduleOverrides: {} };
    rerender(view());
    await act(async () => {
      reject?.(new Error('Old org failure'));
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(state.created).toHaveBeenCalledTimes(1);
  });
});

describe('credit-pack module presentation (no subscription paywall)', () => {
  it.each(['automation', 'messages', 'discovery'] as const)(
    'mounts %s creation UI without requiring an active paid subscription',
    (moduleId) => {
      state.settings = {
        hasOrganizationBilling: true,
        hasPaidModuleSubscription: false,
        isReleasePreviewEnabled: true,
        moduleOverrides: { [moduleId]: true },
      };
      render(view(moduleId));
      expect(screen.getByText('Create a project')).toBeInTheDocument();
      expect(
        screen.queryByRole('link', { name: 'Manage subscription' }),
      ).not.toBeInTheDocument();
    },
  );
  it('mounts discovery even when hasPaidModuleSubscription is null under credit-pack access', () => {
    state.settings = {
      hasOrganizationBilling: true,
      hasPaidModuleSubscription: null,
      moduleOverrides: {},
    };
    render(view('discovery'));
    expect(screen.getByText('Create a project')).toBeInTheDocument();
  });
  it('unmounts discovery creation work when the organization turns the module off', () => {
    state.settings = {
      hasOrganizationBilling: true,
      hasPaidModuleSubscription: false,
      moduleOverrides: {},
    };
    const { rerender } = render(view('discovery'));
    expect(screen.getByText('Create a project')).toBeInTheDocument();
    state.settings = {
      ...state.settings,
      moduleOverrides: { discovery: false },
    };
    rerender(view('discovery'));
    expect(state.disposed).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Create a project')).not.toBeInTheDocument();
  });
});
