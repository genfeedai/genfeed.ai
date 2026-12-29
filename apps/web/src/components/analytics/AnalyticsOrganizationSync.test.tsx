// @vitest-environment jsdom
'use client';

import { createFakePostHog } from '@app-tests/posthog.fake';
import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  __resetAnalyticsForTests,
  initAnalytics,
} from '@/lib/analytics/posthog-client';
import AnalyticsOrganizationSync from './AnalyticsOrganizationSync';

const browser = vi.hoisted(() => {
  // The analytics client reads its key when it is first imported.
  process.env.NEXT_PUBLIC_POSTHOG_KEY = 'phc_testkey';
  return {
    account: { isLoaded: true, user: null } as {
      isLoaded: boolean;
      user: {
        fullName: string | null;
        id: string;
        primaryEmailAddress: { emailAddress: string } | null;
      } | null;
    },
    isSaaS: true,
    pathname: '/acme/brand/home',
    /** The tags Sentry puts on the next issue. */
    sentryTags: {} as Record<string, string | undefined>,
    scope: { isBrandScopeResolved: true, organizationId: 'org-1' },
  };
});
const posthog = createFakePostHog();

vi.mock('posthog-js', () => ({ default: posthog.client }));
vi.mock('@genfeedai/config/deployment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/config/deployment')>()),
  isSaaS: () => browser.isSaaS,
}));
vi.mock('@sentry/nextjs', () => ({
  addBreadcrumb: () => {},
  captureException: () => '',
  captureMessage: () => '',
  setTag: (key: string, value?: string) => {
    browser.sentryTags[key] = value;
  },
}));
vi.mock('@/hooks/auth/use-auth-user', () => ({
  useAuthUser: () => browser.account,
}));
vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => browser.scope,
}));
vi.mock('next/navigation', () => ({
  usePathname: () => browser.pathname,
}));

const ada = {
  fullName: 'Ada Lovelace',
  id: 'user-1',
  primaryEmailAddress: { emailAddress: 'ada@example.com' },
};

/** Let the deferred PostHog SDK load, as it does once the page is idle. */
async function loadAnalyticsSdk(): Promise<void> {
  initAnalytics();
  await vi.dynamicImportSettled();
}

describe('AnalyticsOrganizationSync', () => {
  beforeEach(async () => {
    vi.stubGlobal('requestIdleCallback', (run: () => void) => run());
    __resetAnalyticsForTests();
    posthog.restore();
    browser.account = { isLoaded: true, user: ada };
    browser.isSaaS = true;
    browser.pathname = '/acme/brand/home';
    browser.scope = { isBrandScopeResolved: true, organizationId: 'org-1' };
    browser.sentryTags = {};
  });

  it('counts the pageview under the person and the organization', async () => {
    await loadAnalyticsSdk();

    render(<AnalyticsOrganizationSync />);

    expect(posthog.state.events).toEqual([
      {
        app: 'other',
        event: '$pageview',
        organization: 'org-1',
        person: 'user-1',
      },
    ]);
    expect(posthog.state.persons['user-1']).toEqual({
      email: 'ada@example.com',
      is_internal: false,
      name: 'Ada Lovelace',
      organization_id: 'org-1',
    });
    expect(browser.sentryTags).toEqual({
      organization_id: 'org-1',
      posthog_distinct_id: 'user-1',
    });
  });

  it('keeps the first pageview until the analytics SDK has loaded', async () => {
    render(<AnalyticsOrganizationSync />);
    expect(posthog.state.events).toEqual([]);

    await loadAnalyticsSdk();

    expect(posthog.state.events).toMatchObject([
      { organization: 'org-1', person: 'user-1' },
    ]);
  });

  it('sends nothing from a build without analytics', async () => {
    await loadAnalyticsSdk();
    browser.isSaaS = false;

    render(<AnalyticsOrganizationSync />);

    expect(posthog.state.events).toEqual([]);
    expect(posthog.state.person).toBeNull();
    expect(browser.sentryTags).toEqual({});
  });

  it('holds the pageview until the account and organization are known', async () => {
    await loadAnalyticsSdk();
    posthog.restore({ organization: 'org-1', person: 'user-1' });
    browser.account = { isLoaded: false, user: ada };
    browser.scope = { isBrandScopeResolved: false, organizationId: '' };
    const { rerender } = render(<AnalyticsOrganizationSync />);

    browser.account = { isLoaded: true, user: ada };
    rerender(<AnalyticsOrganizationSync />);
    expect(posthog.state.events).toEqual([]);
    expect(posthog.state.groups).toEqual({ organization: 'org-1' });
    expect(browser.sentryTags).toEqual({});

    browser.scope = { isBrandScopeResolved: true, organizationId: 'org-2' };
    rerender(<AnalyticsOrganizationSync />);
    expect(posthog.state.events).toMatchObject([
      { organization: 'org-2', person: 'user-1' },
    ]);
  });

  it('counts each route and each organization once, under the active organization', async () => {
    await loadAnalyticsSdk();
    const { rerender } = render(<AnalyticsOrganizationSync />);
    rerender(<AnalyticsOrganizationSync />);

    browser.pathname = '/acme/brand/library';
    rerender(<AnalyticsOrganizationSync />);
    browser.scope = { isBrandScopeResolved: true, organizationId: 'org-2' };
    rerender(<AnalyticsOrganizationSync />);

    expect(
      posthog.state.events.map(({ app, organization }) => [app, organization]),
    ).toEqual([
      ['other', 'org-1'],
      ['library', 'org-1'],
      ['library', 'org-2'],
    ]);
  });

  it('drops the organization of an earlier page when there is none', async () => {
    await loadAnalyticsSdk();
    posthog.restore({ organization: 'org-old', person: 'user-1' });
    browser.scope = { isBrandScopeResolved: true, organizationId: '' };

    render(<AnalyticsOrganizationSync />);

    expect(posthog.state.events).toMatchObject([
      { organization: null, person: 'user-1' },
    ]);
  });

  it('counts nothing more once the session is signed out', async () => {
    await loadAnalyticsSdk();
    const { rerender } = render(<AnalyticsOrganizationSync />);

    browser.account = { isLoaded: true, user: null };
    rerender(<AnalyticsOrganizationSync />);

    expect(posthog.state.events).toHaveLength(1);
    expect(browser.sentryTags.posthog_distinct_id).toBeUndefined();
  });

  it('keeps the person and organization when the shell unmounts', async () => {
    await loadAnalyticsSdk();
    const { unmount } = render(<AnalyticsOrganizationSync />);

    unmount();

    expect(posthog.state.groups).toEqual({ organization: 'org-1' });
    expect(posthog.state.person).toBe('user-1');
  });
});
