// @vitest-environment jsdom
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompleteOnboardingOptions } from '@/features/onboarding/props/complete-onboarding.props';
import { ONBOARDING_STORAGE_KEYS } from '@/lib/onboarding/onboarding-access.util';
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
  /** Finishes onboarding and returns the pages the user was sent to. */
  async function finish(options?: CompleteOnboardingOptions) {
    const visited: string[] = [];
    vi.stubGlobal('location', {
      ...window.location,
      assign: (href: string) => visited.push(href),
    });
    const { result } = renderHook(() => useCompleteOnboarding());
    await result.current(options);
    return visited;
  }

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
    localStorage.setItem(ONBOARDING_STORAGE_KEYS.brandDomain, 'acme.co');
  });
  afterEach(() => vi.unstubAllGlobals());

  it('keeps onboarding open when the authenticated completion write fails', async () => {
    mocks.patch.mockRejectedValue(new Error('network'));
    const { result } = renderHook(() => useCompleteOnboarding());
    await expect(result.current()).rejects.toThrow('network');
    expect(mocks.reload).not.toHaveBeenCalled();
    expect(localStorage.getItem(ONBOARDING_STORAGE_KEYS.brandDomain)).toBe(
      'acme.co',
    );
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
    expect(await finish()).toEqual([APP_ROUTES.AGENT.ROOT]);
    expect(mocks.patch).not.toHaveBeenCalled();
    expect(mocks.reload).not.toHaveBeenCalled();
  });
  it('marks the user as onboarded and clears the saved answers', async () => {
    await finish();
    expect(mocks.patch).toHaveBeenCalledWith({ isOnboardingCompleted: true });
    expect(
      localStorage.getItem(ONBOARDING_STORAGE_KEYS.brandDomain),
    ).toBeNull();
  });
  it('falls back to the Agent homepage when the brand slugs are not known yet', async () => {
    expect(await finish({ isLandingOnDrafts: true })).toEqual([
      APP_ROUTES.AGENT.ROOT,
    ]);
  });

  describe('with a known brand', () => {
    const drafts = '/acme/main/publishing/posts?status=draft';

    beforeEach(() => {
      mocks.brand = { organization: { slug: 'acme' }, slug: 'main' };
    });

    it('lands on the Agent homepage by default', async () => {
      expect(await finish()).toEqual(['/acme/main/agent']);
    });
    it('lands on Agent for a cloud organization with nothing released', async () => {
      mocks.settings = {
        hasOrganizationBilling: true,
        isReleasePreviewEnabled: false,
        releasedItemIds: [],
      };
      expect(await finish()).toEqual(['/acme/main/agent']);
    });
    it('falls back to Workspace when the platform agent flag is off', async () => {
      mocks.flags = { agent: false };
      expect(await finish()).toEqual(['/acme/main/workspace/overview']);
    });
    it('lands on the draft posts when asked to', async () => {
      expect(await finish({ isLandingOnDrafts: true })).toEqual([drafts]);
    });

    it.each([
      {
        name: 'sends a Cloud organization that never paid to the plan choice',
        isNeverPaid: true,
        isPlanChoiceSeen: false,
        page: APP_ROUTES.ONBOARDING.PLANS,
      },
      {
        name: 'lands an unpaid organization in its drafts once the onboarding offered the payment',
        isNeverPaid: true,
        isPlanChoiceSeen: true,
        page: drafts,
      },
      {
        name: 'sends a paying Cloud organization straight to its drafts',
        isNeverPaid: false,
        isPlanChoiceSeen: false,
        page: drafts,
      },
    ])('$name', async ({ isNeverPaid, isPlanChoiceSeen, page }) => {
      mocks.billing = true;
      mocks.getBootstrap.mockResolvedValue({
        access: { isSuperAdmin: false, isNeverPaid },
      });
      expect(
        await finish({ isLandingOnDrafts: true, isPlanChoiceSeen }),
      ).toEqual([page]);
    });
  });
});
