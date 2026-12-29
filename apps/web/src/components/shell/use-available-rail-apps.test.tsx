import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  installs: { installedAppIds: [] as string[], status: 'ready' },
  isBrandScopeResolved: true,
  settings: null as Record<string, unknown> | null,
  settingsLoading: false,
}));

vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    isBrandScopeResolved: state.isBrandScopeResolved,
    settings: state.settings,
    settingsLoading: state.settingsLoading,
  }),
}));
vi.mock('@/hooks/feature-flags/provider', () => ({
  useFeatureFlagContext: () => ({ flags: {} }),
}));
vi.mock('@/components/shell/installed-apps.provider', () => ({
  useInstalledApps: () => state.installs,
}));

import { useAvailableRailApps } from './use-available-rail-apps';

function settingsWith(moduleOverrides: Record<string, boolean>) {
  return {
    hasOrganizationBilling: true,
    hasPaidModuleSubscription: true,
    isReleasePreviewEnabled: true,
    moduleOverrides,
    releasedItemIds: [],
  };
}

function readAppIds() {
  const { apps, possibleApps } = renderHook(() => useAvailableRailApps()).result
    .current;
  return {
    apps: apps.map(({ id }) => id),
    possible: possibleApps.map(({ id }) => id),
  };
}

describe('useAvailableRailApps', () => {
  beforeEach(() => {
    Object.assign(state, {
      installs: { installedAppIds: [], status: 'ready' },
      isBrandScopeResolved: true,
      settings: settingsWith({}),
      settingsLoading: false,
    });
  });

  it.each([
    ['the settings load', { settings: null, settingsLoading: true }],
    [
      'the organization is not known yet',
      { isBrandScopeResolved: false, settings: null },
    ],
  ])('says Publishing and Analytics may still come while %s', (_, pending) => {
    Object.assign(state, pending);
    const { apps, possible } = readAppIds();

    expect(apps).not.toContain('publishing');
    expect(apps).not.toContain('analytics');
    expect(possible).toEqual(
      expect.arrayContaining([...apps, 'publishing', 'analytics']),
    );
  });

  it('expects nothing more once the settings show or hide the pages', () => {
    const shown = readAppIds();
    expect(shown.apps).toEqual(
      expect.arrayContaining(['publishing', 'analytics']),
    );
    expect(shown.possible).toEqual(shown.apps);

    state.settings = settingsWith({ analytics: false, publishing: false });
    const hidden = readAppIds();
    expect(hidden.apps).not.toContain('publishing');
    expect(hidden.apps).not.toContain('analytics');
    expect(hidden.possible).toEqual(hidden.apps);
  });

  it('stops waiting when the settings could not be read', () => {
    state.settings = null;
    const { apps, possible } = readAppIds();

    expect(apps).not.toContain('publishing');
    expect(possible).toEqual(apps);
  });

  it('waits for the installed apps, and stops when they could not be read', () => {
    state.settings = settingsWith({ messages: true });
    state.installs = { installedAppIds: [], status: 'loading' };
    const loading = readAppIds();
    expect(loading.possible.length).toBeGreaterThan(loading.apps.length);

    state.installs = { installedAppIds: [], status: 'error' };
    const failed = readAppIds();
    expect(failed.possible).toEqual(failed.apps);
  });
});
