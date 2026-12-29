import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildDocsPosthogOptions } from '../lib/analytics/posthog-client';

/** What the analytics SDK did in the reader's browser. */
const sdk = vi.hoisted(() => ({
  downloads: 0,
  projects: [] as Array<{ key: string; options: unknown }>,
}));

vi.mock('posthog-js', () => {
  sdk.downloads += 1;
  return {
    default: {
      init: (key: string, options: unknown) => {
        sdk.projects.push({ key, options });
      },
    },
  };
});

let idleWork: Array<() => void> = [];

async function openDocsPage(): Promise<void> {
  vi.resetModules();
  await import('../instrumentation-client');
}

async function letBrowserGoIdle(): Promise<void> {
  for (const run of idleWork.splice(0)) run();
  await vi.dynamicImportSettled();
}

beforeEach(() => {
  sdk.downloads = 0;
  sdk.projects = [];
  idleWork = [];
  vi.stubGlobal('window', {
    requestIdleCallback: (callback: () => void): number =>
      idleWork.push(callback),
  });
  vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', 'phc_test123');
  vi.stubEnv('NEXT_PUBLIC_POSTHOG_HOST', '');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('docs PostHog client', () => {
  it('tracks page journeys and semantic controls without browser storage', () => {
    expect(buildDocsPosthogOptions('https://eu.i.posthog.com')).toEqual({
      api_host: 'https://eu.i.posthog.com',
      autocapture: {
        capture_copied_text: false,
        dom_event_allowlist: ['click'],
        element_allowlist: ['a', 'button'],
      },
      capture_dead_clicks: false,
      capture_pageleave: true,
      capture_pageview: 'history_change',
      capture_performance: {
        network_timing: false,
        web_vitals: true,
        web_vitals_attribution: false,
      },
      cookieless_mode: 'always',
      defaults: '2026-05-30',
      disable_session_recording: true,
      disable_surveys: true,
      person_profiles: 'never',
    });
  });

  it('starts analytics for the configured project once the browser is idle', async () => {
    await openDocsPage();
    await vi.dynamicImportSettled();
    expect(sdk).toEqual({ downloads: 0, projects: [] });

    await letBrowserGoIdle();

    expect(sdk).toEqual({
      downloads: 1,
      projects: [
        {
          key: 'phc_test123',
          options: buildDocsPosthogOptions('https://eu.i.posthog.com'),
        },
      ],
    });
  });

  it('starts analytics after a short delay where the browser cannot report idle time', async () => {
    const delays: number[] = [];
    vi.stubGlobal('window', {
      setTimeout: (callback: () => void, delay: number): number => {
        delays.push(delay);
        return idleWork.push(callback);
      },
    });

    await openDocsPage();
    await letBrowserGoIdle();

    expect(delays).toEqual([1500]);
    expect(sdk.projects.map(({ key }) => key)).toEqual(['phc_test123']);
  });

  it.each([
    ['a placeholder', '-'],
    ['empty', ''],
    ['a non-PostHog value', 'project_123'],
  ])('never downloads the SDK when the key is %s', async (_label, key) => {
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', key);

    await openDocsPage();
    await letBrowserGoIdle();

    expect(sdk).toEqual({ downloads: 0, projects: [] });
  });
});
