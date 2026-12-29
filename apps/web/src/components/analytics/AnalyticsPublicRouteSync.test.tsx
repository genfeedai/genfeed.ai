// @vitest-environment jsdom
'use client';

import { createFakePostHog } from '@app-tests/posthog.fake';
import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  __resetAnalyticsForTests,
  initAnalytics,
} from '@/lib/analytics/posthog-client';
import AnalyticsPublicRouteSync from './AnalyticsPublicRouteSync';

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
    pathname: '/login',
    /** The tags Sentry puts on the next issue. */
    sentryTags: {} as Record<string, string | undefined>,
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

describe('AnalyticsPublicRouteSync', () => {
  beforeEach(async () => {
    vi.stubGlobal('requestIdleCallback', (run: () => void) => run());
    __resetAnalyticsForTests();
    browser.account = { isLoaded: true, user: null };
    browser.isSaaS = true;
    browser.pathname = '/login';
    browser.sentryTags = {};
    await loadAnalyticsSdk();
    posthog.restore();
  });

  it('counts a signed-out visit for nobody, even after someone used this browser', () => {
    posthog.restore({ organization: 'org-1', person: 'user-1' });

    render(<AnalyticsPublicRouteSync />);

    expect(posthog.state.events).toEqual([
      { app: 'public', event: '$pageview', organization: null, person: null },
    ]);
  });

  it('keeps a signed-out visitor the same visitor from page to page', () => {
    const { rerender } = render(<AnalyticsPublicRouteSync />);

    browser.pathname = '/forgot-password';
    rerender(<AnalyticsPublicRouteSync />);

    expect(posthog.state.events).toHaveLength(2);
    expect(posthog.state.anonymousVisitor).toBe(1);
  });

  it('counts a signed-in visit for the person but no organization', () => {
    posthog.restore({ organization: 'org-1' });
    browser.account = { isLoaded: true, user: ada };

    render(<AnalyticsPublicRouteSync />);

    expect(posthog.state.events).toEqual([
      {
        app: 'public',
        event: '$pageview',
        organization: null,
        person: 'user-1',
      },
    ]);
    expect(posthog.state.persons['user-1']).toEqual({
      email: 'ada@example.com',
      is_internal: false,
      name: 'Ada Lovelace',
    });
    expect(browser.sentryTags).toEqual({
      organization_id: undefined,
      posthog_distinct_id: 'user-1',
    });
  });

  it.each([
    ['the session is still loading', { isLoaded: false, user: null }, '/login'],
    [
      'the logout page owns the reset',
      { isLoaded: true, user: ada },
      '/logout',
    ],
  ])('leaves analytics alone while %s', (_case, account, pathname) => {
    posthog.restore({ organization: 'org-1', person: 'user-1' });
    browser.account = account;
    browser.pathname = pathname;

    render(<AnalyticsPublicRouteSync />);

    expect(posthog.state).toMatchObject({
      events: [],
      groups: { organization: 'org-1' },
      person: 'user-1',
      persons: {},
    });
    expect(browser.sentryTags).toEqual({});
  });

  it('sends nothing from a build without analytics', () => {
    browser.isSaaS = false;

    render(<AnalyticsPublicRouteSync />);

    expect(posthog.state.events).toEqual([]);
    expect(browser.sentryTags).toEqual({});
  });
});
