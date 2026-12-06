// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  availableAppIds: ['workspace', 'agent', 'library'] as string[],
  isLoaded: true,
  isReady: true,
  userHomeAppId: null as string | null,
}));

vi.mock('@/components/shell/rail-preferences.provider', () => ({
  useRailPreferencesContext: () => ({
    homeAppId: state.userHomeAppId,
    isLoaded: state.isLoaded,
  }),
}));
vi.mock('@/components/shell/use-available-rail-apps', () => ({
  useAvailableRailApps: () => ({
    apps: state.availableAppIds.map((id) => ({ id })),
    isReady: state.isReady,
  }),
}));
vi.mock('@/components/shell/app-rail/app-rail.registry', () => ({
  getRailAppRoute: (appId: string, orgSlug: string, brandSlug?: string) =>
    ['workspace', 'agent', 'library', 'turbo'].includes(appId)
      ? `/${orgSlug}/${brandSlug ?? '~'}/${appId}`
      : null,
}));

const { useHomeApp } = await import('./use-home-app');

describe('useHomeApp', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    state.availableAppIds = ['workspace', 'agent', 'library'];
    state.isLoaded = true;
    state.isReady = true;
    state.userHomeAppId = null;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('lands on Agent when nobody chose anything', () => {
    const { result } = renderHook(() => useHomeApp());
    expect(result.current.appId).toBe('agent');
    expect(result.current.isResolved).toBe(true);
    expect(result.current.resolveHref('acme', 'moonrise')).toBe(
      '/acme/moonrise/agent',
    );
  });

  it('lands on the member’s choice', () => {
    state.userHomeAppId = 'workspace';
    expect(renderHook(() => useHomeApp()).result.current.appId).toBe(
      'workspace',
    );
  });

  it('skips a choice the member cannot open', () => {
    state.userHomeAppId = 'turbo';
    expect(renderHook(() => useHomeApp()).result.current.appId).toBe('agent');
  });

  it('falls back to Workspace when Agent is unavailable', () => {
    state.availableAppIds = ['workspace', 'library'];
    expect(renderHook(() => useHomeApp()).result.current.appId).toBe(
      'workspace',
    );
  });

  it('opens the organization route when no brand is given', () => {
    state.userHomeAppId = 'agent';
    const { result } = renderHook(() => useHomeApp());
    expect(result.current.resolveHref('acme')).toBe('/acme/~/agent');
  });

  it('is unresolved while preferences or availability load', () => {
    state.isLoaded = false;
    expect(renderHook(() => useHomeApp()).result.current.isResolved).toBe(
      false,
    );

    state.isLoaded = true;
    state.isReady = false;
    expect(renderHook(() => useHomeApp()).result.current.isResolved).toBe(
      false,
    );
  });

  it('stops waiting after the timeout so a slow read never blocks landing', () => {
    state.isLoaded = false;
    const { result } = renderHook(() => useHomeApp());
    expect(result.current.isResolved).toBe(false);

    act(() => {
      vi.advanceTimersByTime(2_000);
    });

    expect(result.current.isResolved).toBe(true);
    expect(result.current.appId).toBe('agent');
  });
});
