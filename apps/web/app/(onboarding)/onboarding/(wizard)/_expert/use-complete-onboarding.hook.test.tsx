// @vitest-environment jsdom
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useCompleteOnboarding } from './use-complete-onboarding.hook';

const mocks = vi.hoisted(() => ({
  token: 'token' as string | null,
  patch: vi.fn(),
  reload: vi.fn(),
  isCompleted: false,
  billing: false,
  getBootstrap: vi.fn(),
  brand: undefined as
    | { organization: { slug: string }; slug: string }
    | undefined,
  settings: undefined as
    | {
        hasOrganizationBilling?: boolean;
        isReleasePreviewEnabled?: boolean;
        releasedItemIds?: string[];
      }
    | undefined,
  flags: {} as Record<string, boolean>,
}));
vi.mock('@/hooks/feature-flags/provider', () => ({
  useFeatureFlagContext: () => ({ flags: mocks.flags }),
}));
vi.mock('@contexts/user/user-context/user-context', () => ({
  useCurrentUser: () => ({
    currentUser: { id: 'user-1', isOnboardingCompleted: mocks.isCompleted },
  }),
}));
vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    selectedBrand: mocks.brand,
    settings: mocks.settings,
  }),
}));
vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({ getToken: vi.fn() }),
}));
vi.mock('@hooks/auth/use-auth-user/use-auth-user', () => ({
  useAuthUser: () => ({ user: { reload: mocks.reload } }),
}));
vi.mock('@helpers/auth/auth.helper', () => ({
  resolveAuthToken: () => Promise.resolve(mocks.token),
}));
vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn() },
}));
vi.mock('@genfeedai/config/license', () => ({
  hasOrganizationBillingHint: () => mocks.billing,
}));
vi.mock('@services/auth/auth.service', () => ({
  AuthService: {
    getInstance: () => ({ getBootstrap: mocks.getBootstrap }),
  },
}));
vi.mock('@services/organization/users.service', () => ({
  UsersService: { getInstance: () => ({ patchMe: mocks.patch }) },
}));

describe('useCompleteOnboarding', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.patch.mockReset();
    mocks.patch.mockResolvedValue(undefined);
    mocks.token = 'token';
    mocks.isCompleted = false;
    mocks.brand = undefined;
    mocks.settings = undefined;
    mocks.flags = {};
    mocks.billing = false;
    localStorage.setItem('gf_onboarding_brand_domain', 'acme.co');
  });
  it('keeps onboarding open when the authenticated completion write fails', async () => {
    mocks.patch.mockRejectedValue(new Error('network'));
    const { result } = renderHook(() => useCompleteOnboarding());
    await expect(result.current()).rejects.toThrow('network');
    expect(mocks.reload).not.toHaveBeenCalled();
    expect(localStorage.getItem('gf_onboarding_brand_domain')).toBe('acme.co');
  });
  it('does not leave onboarding without authentication', async () => {
    mocks.token = null;
    const { result } = renderHook(() => useCompleteOnboarding());
    await expect(result.current()).rejects.toThrow('Authentication');
    expect(mocks.patch).not.toHaveBeenCalled();
    expect(mocks.reload).not.toHaveBeenCalled();
  });
  it('writes nothing when a finished user replays onboarding', async () => {
    mocks.isCompleted = true;
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    const { result } = renderHook(() => useCompleteOnboarding());
    await result.current();
    expect(mocks.patch).not.toHaveBeenCalled();
    expect(mocks.reload).not.toHaveBeenCalled();
    expect(assign).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
  it('lands on the Agent homepage by default', async () => {
    mocks.brand = { organization: { slug: 'acme' }, slug: 'main' };
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    const { result } = renderHook(() => useCompleteOnboarding());
    await result.current();
    expect(assign).toHaveBeenCalledWith('/acme/main/agent');
    vi.unstubAllGlobals();
  });
  it('falls back to Workspace when Agent is not released for the organization', async () => {
    mocks.brand = { organization: { slug: 'acme' }, slug: 'main' };
    mocks.settings = {
      hasOrganizationBilling: true,
      isReleasePreviewEnabled: false,
      releasedItemIds: [],
    };
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    const { result } = renderHook(() => useCompleteOnboarding());
    await result.current();
    expect(assign).toHaveBeenCalledWith('/acme/main/workspace/overview');
    vi.unstubAllGlobals();
  });
  it('falls back to Workspace when the platform agent flag is off', async () => {
    mocks.brand = { organization: { slug: 'acme' }, slug: 'main' };
    mocks.flags = { agent: false };
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    const { result } = renderHook(() => useCompleteOnboarding());
    await result.current();
    expect(assign).toHaveBeenCalledWith('/acme/main/workspace/overview');
    vi.unstubAllGlobals();
  });
  it('lands on the draft posts when asked to', async () => {
    mocks.brand = { organization: { slug: 'acme' }, slug: 'main' };
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    const { result } = renderHook(() => useCompleteOnboarding());
    await result.current({ isLandingOnDrafts: true });
    expect(assign).toHaveBeenCalledWith(
      '/acme/main/publishing/posts?status=draft',
    );
    vi.unstubAllGlobals();
  });
  it('falls back to the Agent homepage when the brand slugs are not known yet', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    const { result } = renderHook(() => useCompleteOnboarding());
    await result.current({ isLandingOnDrafts: true });
    expect(assign).toHaveBeenCalledWith(APP_ROUTES.AGENT.ROOT);
    vi.unstubAllGlobals();
  });
  it('sends a Cloud organization that never paid to the plan choice', async () => {
    mocks.billing = true;
    mocks.brand = { organization: { slug: 'acme' }, slug: 'main' };
    mocks.getBootstrap.mockResolvedValue({
      access: { isSuperAdmin: false, trialEndsAt: '2026-11-30T10:00:00.000Z' },
    });
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    const { result } = renderHook(() => useCompleteOnboarding());
    await result.current({ isLandingOnDrafts: true });
    expect(assign).toHaveBeenCalledWith(APP_ROUTES.ONBOARDING.PLANS);
    vi.unstubAllGlobals();
  });
  it('lands an unpaid organization in its drafts once the onboarding offered the payment', async () => {
    mocks.billing = true;
    mocks.brand = { organization: { slug: 'acme' }, slug: 'main' };
    mocks.getBootstrap.mockResolvedValue({
      access: { isSuperAdmin: false, trialEndsAt: '2026-11-30T10:00:00.000Z' },
    });
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    const { result } = renderHook(() => useCompleteOnboarding());
    await result.current({ isLandingOnDrafts: true, isPlanChoiceSeen: true });
    expect(assign).toHaveBeenCalledWith(
      expect.stringMatching(/^\/acme\/main\/publishing\/posts/),
    );
    vi.unstubAllGlobals();
  });
  it('sends a paying Cloud organization straight to its drafts', async () => {
    mocks.billing = true;
    mocks.brand = { organization: { slug: 'acme' }, slug: 'main' };
    mocks.getBootstrap.mockResolvedValue({
      access: { isSuperAdmin: false, trialEndsAt: null },
    });
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    const { result } = renderHook(() => useCompleteOnboarding());
    await result.current({ isLandingOnDrafts: true });
    expect(assign).toHaveBeenCalledWith(
      expect.stringMatching(/^\/acme\/main\/publishing\/posts/),
    );
    vi.unstubAllGlobals();
  });
});
