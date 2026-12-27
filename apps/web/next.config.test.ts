import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  APP_ROUTES,
  createBrandAppRoute,
} from '@genfeedai/contracts/constants';
import { testId } from '@genfeedai/helpers/testing/test-id.helper';
import { isCsrfOriginAllowed } from 'next/dist/server/app-render/csrf-protection.js';
import { hasRemoteMatch } from 'next/dist/shared/lib/match-remote-pattern.js';
import { unstable_getResponseFromNextConfig } from 'next/experimental/testing/server';
import { describe, expect, it, vi } from 'vitest';
import rootPackage from '../../package.json' with { type: 'json' };
import config from './next.config';
import appPackage from './package.json' with { type: 'json' };

// The shared `config` import below is read once, so pin the deployment it is
// built for: a developer's env file or shell may turn Cloud mode on.
vi.hoisted(() => {
  vi.stubEnv('GENFEED_CLOUD', '0');
  vi.stubEnv('NEXT_PUBLIC_GENFEED_CLOUD', '0');
});

const appDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(appDir, '../..');

/**
 * Org segment of the brand-scoped app-home redirects: `v1` is the API prefix
 * and `admin` the platform admin root, never organizations.
 */
const GUARDED_ORG_SLUG = ':orgSlug((?!(?:v1|admin)(?:/|$))[^/]+)';

describe('app next.config', () => {
  it('opens the current issue editor from a saved agent preview card', async () => {
    const response = await unstable_getResponseFromNextConfig({
      url: 'https://example.com/acme/brand/edit/newsletter/n1?source=desk',
      nextConfig: { redirects: config.redirects },
    });
    expect(response.status).toBe(308);
    expect(response.headers.get('location')).toBe(
      'https://example.com/acme/brand/newsletter/issues/n1?source=desk',
    );
  });

  it('sends the retired Modules page to the Organization tab of Apps', async () => {
    const response = await unstable_getResponseFromNextConfig({
      url: 'https://example.com/acme/~/settings/modules',
      nextConfig: { redirects: config.redirects },
    });
    expect(response.status).toBe(308);
    expect(response.headers.get('location')).toBe(
      'https://example.com/acme/~/apps/organization',
    );
  });

  it.each([
    '/acme/brand/publishing/newsletter',
    '/acme/brand/publishing/newsletter/settings',
    '/acme/brand/analytics/newsletter',
    '/acme/brand/automation/scheduled',
    '/acme/~/automation/scheduled',
    '/acme/brand/agent/scheduled',
  ])('does not redirect the retired address %s', async (source) => {
    const response = await unstable_getResponseFromNextConfig({
      url: `https://example.com${source}`,
      nextConfig: { redirects: config.redirects },
    });
    expect(response.headers.get('location')).toBeNull();
  });

  it.each([
    { bundle: '', cloud: '1', name: 'hosted web' },
    { bundle: '', cloud: '', name: 'self-hosted web' },
    { bundle: '1', cloud: '', name: 'packaged desktop' },
  ])('prerenders and prefetches route shells for $name', async (mode) => {
    // Opaque %%drp:...%% fallback params (#6303) are neutralised at the read
    // site by useRouteParams, so every mode ships the same navigation config.
    vi.stubEnv('GENFEED_DESKTOP_BUNDLE', mode.bundle);
    vi.stubEnv('NEXT_PUBLIC_DESKTOP_SHELL', mode.bundle);
    vi.stubEnv('GENFEED_CLOUD', mode.cloud);
    vi.stubEnv('NEXT_PUBLIC_GENFEED_CLOUD', mode.cloud);
    vi.resetModules();
    try {
      const { default: modeConfig } = await import('./next.config');
      expect(modeConfig.cacheComponents).toBe(true);
      expect(modeConfig.partialPrefetching).toBe(true);
      expect(modeConfig.experimental?.staleTimes).toEqual({
        dynamic: 300,
        static: 300,
      });
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it.each([
    '/admin/automation/models/image?organization=o1',
    '/admin/content/ingredients/images?search=hero',
    '/admin/configuration/tags/account?search=hero',
  ])(
    'does not redirect the retired admin route with query %s',
    async (source) => {
      const response = await unstable_getResponseFromNextConfig({
        url: `https://example.com${source}`,
        nextConfig: { redirects: config.redirects },
      });
      expect(response.status).not.toBe(307);
      expect(response.status).not.toBe(308);
    },
  );

  it.each([
    '/acme/brand/edit/article/a1',
    '/acme/brand/overview/activities',
    '/acme/~/agent/onboarding',
    '/acme/brand/agent/onboarding/thread-1',
    '/acme/brand/analytics/trends',
    '/acme/brand/analytics/trend-turnover',
    '/admin/automation/models/image',
    '/admin/content/ingredients/images',
    '/admin/configuration/tags/account',
    '/admin/overview/analytics/all',
    '/admin/administration/roles',
    '/admin/organizations',
    '/admin/settings/billing',
    '/admin/content/tags/account',
  ])('does not redirect the retired route %s (hard cut)', async (source) => {
    const response = await unstable_getResponseFromNextConfig({
      url: `https://example.com${source}`,
      nextConfig: { redirects: config.redirects },
    });
    expect(response.status).not.toBe(307);
    expect(response.status).not.toBe(308);
  });

  it('keeps the API proxy open for bounded campaign generation', () => {
    expect(config.experimental?.proxyTimeout).toBe(300_000);
  });

  it('bakes the root package version independently from the release tag', () => {
    expect(config.env?.NEXT_PUBLIC_APP_VERSION).toBe(rootPackage.version);
    expect(config.env?.NEXT_PUBLIC_RELEASE_TAG).toBe(
      process.env.RELEASE_TAG?.trim() ?? '',
    );
  });
  it('advertises the public agent catalog without indexing the app', async () => {
    const headers = await config.headers?.();
    const rootHeaders = headers?.find((entry) => entry.source === '/(.*)');

    expect(rootHeaders?.headers).toEqual(
      expect.arrayContaining([
        {
          key: 'X-Robots-Tag',
          value: 'noindex, nofollow',
        },
        expect.objectContaining({
          key: 'Link',
          value: expect.stringContaining(
            '<https://genfeed.ai/.well-known/api-catalog>; rel="service-desc"',
          ),
        }),
      ]),
    );
  });

  describe('allowedDevOrigins', () => {
    // Next runs the configured patterns through this exact matcher before it
    // serves any `/_next/*` dev resource. A rejected origin 403s the dev
    // runtime, so hydration never starts and the app renders a blank shell.
    const isAllowed = (host: string) =>
      isCsrfOriginAllowed(host, config.allowedDevOrigins ?? []);

    it('allows the plain Portless service hosts', () => {
      expect(isAllowed('app.genfeed.localhost')).toBe(true);
      expect(isAllowed('api.genfeed.localhost')).toBe(true);
      expect(isAllowed('genfeed.localhost')).toBe(true);
    });

    it('allows branch-prefixed Portless hosts used by linked worktrees', () => {
      expect(isAllowed('qa-train-2026-07-31.app.genfeed.localhost')).toBe(true);
      expect(isAllowed('feat-something.api.genfeed.localhost')).toBe(true);
    });

    it('still rejects unrelated hosts', () => {
      expect(isAllowed('evil.example.com')).toBe(false);
      expect(isAllowed('genfeed.localhost.evil.com')).toBe(false);
    });
  });

  it('allows Portless local file hosts for next/image', () => {
    // LibrarySourcePreview feeds ingredient URLs from the files service into
    // next/image. Next's default loader throws unconfigured-host unless the
    // hostname matches images.remotePatterns via this exact matcher.
    const remotePatterns = config.images?.remotePatterns ?? [];
    const domains = config.images?.domains ?? [];
    const isAllowed = (href: string) =>
      hasRemoteMatch(domains, remotePatterns, new URL(href));

    expect(
      isAllowed(
        `https://files.genfeed.localhost/local/ingredients/images/${testId('ingredient')}`,
      ),
    ).toBe(true);
    expect(
      isAllowed(
        'https://qa-local-2026-08-13.files.genfeed.localhost/local/ingredients/images/x',
      ),
    ).toBe(true);
    expect(
      isAllowed('https://files.genfeed.ai/local/ingredients/images/x'),
    ).toBe(true);
    expect(
      isAllowed('https://evil.example.com/local/ingredients/images/x'),
    ).toBe(false);
    expect(isAllowed('https://files.genfeed.localhost.evil.com/local/x')).toBe(
      false,
    );
  });

  it('allows current social-provider avatars without retaining Clerk hosts', () => {
    const hostnames = config.images?.remotePatterns?.map((pattern) =>
      pattern instanceof URL ? pattern.hostname : pattern.hostname,
    );

    expect(hostnames).toEqual(
      expect.arrayContaining([
        'avatars.githubusercontent.com',
        'lh3.googleusercontent.com',
      ]),
    );
    expect(hostnames?.some((hostname) => hostname.includes('clerk'))).toBe(
      false,
    );
  });

  it('does not define a stale bare-root redirect', async () => {
    const redirects = await config.redirects?.();
    expect(redirects?.some((redirect) => redirect.source === '/')).toBe(false);
  });

  it.each([
    // The API prefix would otherwise match `/:orgSlug/:brandSlug/library`.
    '/v1/tags/library',
    // Desktop calls the API through this origin, so these must reach it too.
    '/v1/trends/discovery',
    '/v1/subscriptions/admin/billing',
    '/v1/referrals/admin',
    // The admin analytics page would otherwise match
    // `/:orgSlug/:brandSlug/analytics` and land on `/admin/overview/analytics/overview`.
    '/admin/overview/analytics',
  ])(
    'never redirects %s, which only looks like a brand route',
    async (source) => {
      const response = await unstable_getResponseFromNextConfig({
        url: `https://example.com${source}`,
        nextConfig: { redirects: config.redirects },
      });
      expect(response.headers.get('location')).toBeNull();
    },
  );

  it('redirects no API path, whichever brand redirect it resembles', async () => {
    const redirects = (await config.redirects?.()) ?? [];
    // Fill each brand-scoped source the way an API path would: `v1` as the
    // organization. Organization sources need a `~` segment, which no API
    // route has.
    const apiPaths = redirects
      .map((redirect) => redirect.source)
      .filter((source) => /^\/:orgSlug.*\/:brandSlug/.test(source))
      .map(
        (source) =>
          `/v1/trends${source
            .slice(source.indexOf('/:brandSlug') + '/:brandSlug'.length)
            .replace(/:\w+\*?/g, 'item')}`,
      );
    expect(apiPaths).toContain('/v1/trends/discovery');
    expect(apiPaths).toContain('/v1/trends/admin/item');

    const redirected: string[] = [];
    for (const path of apiPaths) {
      const response = await unstable_getResponseFromNextConfig({
        url: `https://example.com${path}`,
        nextConfig: { redirects: config.redirects },
      });
      if (response.headers.get('location')) {
        redirected.push(path);
      }
    }
    expect(redirected).toEqual([]);
  });

  it.each([
    ['/acme/brand/discovery', '/acme/brand/discovery/feed'],
    ['/acme/brand/admin', APP_ROUTES.ADMIN.OVERVIEW.ROOT],
    ['/acme/brand/admin/users', APP_ROUTES.ADMIN.OVERVIEW.ROOT],
  ])('still redirects the brand page %s', async (source, destination) => {
    const response = await unstable_getResponseFromNextConfig({
      url: `https://example.com${source}`,
      nextConfig: { redirects: config.redirects },
    });
    expect(response.headers.get('location')).toBe(
      `https://example.com${destination}`,
    );
  });

  it('still redirects a real brand app home to its overview', async () => {
    const response = await unstable_getResponseFromNextConfig({
      url: 'https://example.com/acme/brand/analytics',
      nextConfig: { redirects: config.redirects },
    });
    expect(response.status).toBe(308);
    expect(response.headers.get('location')).toBe(
      'https://example.com/acme/brand/analytics/overview',
    );
  });

  it('hard-cuts the retired review routes (#5502): no redirects', async () => {
    const redirects = await config.redirects?.();

    expect(
      redirects?.filter(
        (redirect) =>
          String(redirect.source).endsWith('/review') ||
          String(redirect.destination).includes('/publishing/review'),
      ),
    ).toEqual([]);
  });

  it('never redirects /library/assets away — it is the Library home', async () => {
    const redirects = await config.redirects?.();

    expect(
      redirects?.filter((redirect) =>
        String(redirect.source).endsWith(APP_ROUTES.LIBRARY.ASSETS),
      ),
    ).toEqual([]);
  });

  it('redirects brand-scoped and org-scoped /admin to the platform dashboard', async () => {
    const redirects = await config.redirects?.();
    expect(redirects).toContainEqual({
      destination: '/admin/overview',
      permanent: true,
      source: `/${GUARDED_ORG_SLUG}/:brandSlug/admin`,
    });
    expect(redirects).toContainEqual({
      destination: '/admin/overview',
      permanent: true,
      source: `/${GUARDED_ORG_SLUG}/:brandSlug/admin/:path*`,
    });
    expect(redirects).toContainEqual({
      destination: '/admin/overview',
      permanent: true,
      source: '/:orgSlug/~/admin',
    });
    expect(redirects).toContainEqual({
      destination: '/admin/overview',
      permanent: true,
      source: '/:orgSlug/~/admin/:path*',
    });
  });

  it.each(['', '/:orgSlug/:brandSlug', '/:orgSlug/~'])(
    'redirects old filter paths under %s and leaves the inbox paths alone',
    async (prefix) => {
      const redirects = await config.redirects?.();
      // The inbox is one real path; nothing under /workspace/inbox is
      // redirected by config.
      expect(
        redirects?.some((entry) =>
          entry.source.startsWith(`${prefix}/workspace/inbox`),
        ),
      ).toBe(false);
      // Library places, shelves and types are real routes, never redirected.
      expect(
        redirects?.some((entry) =>
          entry.source.startsWith(`${prefix}/library/`),
        ),
      ).toBe(false);
    },
  );

  it.each([
    APP_ROUTES.WORKSPACE.ROOT,
    APP_ROUTES.AUTOMATION.ROOT,
    APP_ROUTES.ANALYTICS.ROOT,
    APP_ROUTES.PUBLISHING.ROOT,
  ] as const)(
    'permanently redirects bare %s to complete-path overview home',
    async (appRoot) => {
      const redirects = await config.redirects?.();
      const overviewPath = `${appRoot}/overview`;

      expect(redirects).toContainEqual({
        destination: overviewPath,
        permanent: true,
        source: appRoot,
      });
      expect(redirects).toContainEqual({
        destination: createBrandAppRoute(
          ':orgSlug',
          ':brandSlug',
          overviewPath,
        ),
        permanent: true,
        source: createBrandAppRoute(GUARDED_ORG_SLUG, ':brandSlug', appRoot),
      });
      // Must not collapse overview back onto bare root.
      expect(
        redirects?.some(
          (redirect) =>
            redirect.source === overviewPath &&
            redirect.destination === appRoot,
        ),
      ).toBe(false);
    },
  );

  it('permanently redirects bare /library to the Library Overview (#5502)', async () => {
    const redirects = await config.redirects?.();

    expect(redirects).toContainEqual({
      destination: APP_ROUTES.LIBRARY.OVERVIEW,
      permanent: true,
      source: APP_ROUTES.LIBRARY.ROOT,
    });
    expect(redirects).toContainEqual({
      destination: createBrandAppRoute(
        ':orgSlug',
        ':brandSlug',
        APP_ROUTES.LIBRARY.OVERVIEW,
      ),
      permanent: true,
      source: createBrandAppRoute(
        GUARDED_ORG_SLUG,
        ':brandSlug',
        APP_ROUTES.LIBRARY.ROOT,
      ),
    });
  });

  it('does not redirect Publish Campaigns into Automation Programs', async () => {
    const redirects = await config.redirects?.();
    const sources = (redirects ?? []).map((redirect) => redirect.source);

    expect(sources).not.toContain('/publishing/campaigns');
    expect(sources).not.toContain('/publishing/campaigns/:path*');
    expect(sources).not.toContain(
      createBrandAppRoute(':orgSlug', ':brandSlug', '/publishing/campaigns'),
    );
  });

  it.each([
    '/overview',
    '/settings/policy',
    '/library/ingredients',
    '/publishing/outreach-campaigns',
    '/automation/outreach-campaigns',
    '/automation/reply-campaigns',
    '/automation/replies',
    '/publishing/newsletters',
    '/workflows',
    '/tasks',
    '/automation/analytics',
    '/automation/configuration',
    '/automation/hire',
    '/automation/library',
    '/automation/agents/new',
    '/automation/orchestrator',
    '/automation/skills',
    '/settings/links',
    '/settings/organization/credentials',
  ])('removes deprecated redirects for %s in every scope', async (route) => {
    const redirects = await config.redirects?.();
    const sources = (redirects ?? []).map((redirect) => redirect.source);
    for (const prefix of ['', '/:orgSlug/:brandSlug', '/:orgSlug/~']) {
      expect(sources).not.toContain(`${prefix}${route}`);
      expect(sources).not.toContain(`${prefix}${route}/:path*`);
    }
  });

  it('does not redirect retired Lab routes', async () => {
    const redirects = await config.redirects?.();

    expect(redirects).toBeDefined();
    expect(
      redirects?.filter(
        (redirect) =>
          /(?:^|\/)lab(?:\/|$)/.test(redirect.source) ||
          /(?:^|\/)lab(?:\/|$)/.test(redirect.destination),
      ),
    ).toEqual([]);
  });

  it('rewrites clean local workspace routes into the default local shell scope', async () => {
    const rewrites = await config.rewrites?.();
    expect(rewrites).toContainEqual({
      destination: '/default/default/workspace/:path*',
      source: '/workspace/:path*',
    });
    expect(rewrites).toContainEqual({
      destination: '/default/default/agent/:path*',
      source: '/agent/:path*',
    });
    expect(rewrites).toContainEqual({
      destination: '/default/~/settings/:path*',
      source: '/settings/:path*',
    });
  });

  it('does not redirect brand-scoped agent routes back to org scope', async () => {
    const redirects = await config.redirects?.();

    expect(
      redirects?.some(
        (redirect) =>
          redirect.source === '/:orgSlug/:brandSlug([^~/][^/]*)/agent/:path*' &&
          redirect.destination === '/:orgSlug/~/agent/:path*',
      ),
    ).toBe(false);
  });

  it('redirects org-scoped /discovery to /discovery/feed', async () => {
    const redirects = await config.redirects?.();
    const discoverRedirect = redirects?.find(
      (redirect) =>
        redirect.source ===
        createBrandAppRoute(
          GUARDED_ORG_SLUG,
          ':brandSlug',
          APP_ROUTES.DISCOVERY.ROOT,
        ),
    );

    expect(discoverRedirect).toEqual({
      destination: createBrandAppRoute(
        ':orgSlug',
        ':brandSlug',
        APP_ROUTES.DISCOVERY.FEED,
      ),
      permanent: false,
      source: createBrandAppRoute(
        GUARDED_ORG_SLUG,
        ':brandSlug',
        APP_ROUTES.DISCOVERY.ROOT,
      ),
    });
  });

  it('serves no Studio root redirect now that each tool is an app (#5502)', async () => {
    const redirects = await config.redirects?.();

    expect(
      redirects?.filter((redirect) => /\/studio\/?$/.test(redirect.source)),
    ).toEqual([]);
  });

  it('keeps no legacy redirect surface for the retired studio tabs', async () => {
    // The one-off tabs came back as `/playground`, so the 28 legacy
    // `/studio/<type>` rules were hard-cut rather than repointed — there is no
    // redirect table to maintain for them.
    const redirects = (await config.redirects?.()) ?? [];
    const legacyStudioSources = redirects.filter((redirect) =>
      /^(\/:orgSlug\/(:brandSlug|~))?\/studio\/(audio|avatar|image|images|music|video|videos)(\/|$)/.test(
        redirect.source,
      ),
    );

    expect(legacyStudioSources).toEqual([]);
  });

  it('keeps no redirect from the old /studio/<app> paths (hard cut)', async () => {
    const redirects = (await config.redirects?.()) ?? [];

    expect(
      redirects.filter((redirect) => redirect.source.includes('/studio')),
    ).toEqual([]);
  });

  it.each([
    '/studio/turbo',
    '/studio/turbo/new',
    '/acme/brand/studio/turbo/abc123',
    '/acme/brand/studio/storyboard',
    '/acme/brand/studio/playground',
    '/acme/~/studio/editor/project-1',
    '/studio',
    '/v1/tags/studio/turbo',
  ])('does not redirect the retired path %s', async (source) => {
    const response = await unstable_getResponseFromNextConfig({
      url: `https://example.com${source}`,
      nextConfig: { redirects: config.redirects },
    });

    expect(response.status).not.toBe(308);
  });

  it('sends X-Robots-Tag: noindex, nofollow on every studio route', async () => {
    const headers = await config.headers?.();
    const catchAll = headers?.find((header) => header.source === '/(.*)');

    expect(catchAll?.headers).toContainEqual({
      key: 'X-Robots-Tag',
      value: 'noindex, nofollow',
    });
  });

  it('never advertises the studio as indexable', async () => {
    const headers = await config.headers?.();
    const robotsValues =
      headers
        ?.flatMap((header) => header.headers)
        .filter((header) => header.key === 'X-Robots-Tag')
        .map((header) => header.value) ?? [];

    expect(robotsValues).not.toHaveLength(0);
    for (const value of robotsValues) {
      expect(value).not.toMatch(/(^|[\s,])index/);
    }
  });

  it('aliases published serializers to the local workspace source', () => {
    expect(config.turbopack?.resolveAlias).toMatchObject({
      '@genfeedai/serializers': '../../packages/serializers/src/index.ts',
      '@serializers': '../../packages/serializers/src',
    });
  });

  it('aliases @genfeedai/contracts to the package index, not the enums file', () => {
    expect(config.turbopack?.resolveAlias).toMatchObject({
      '@genfeedai/contracts': '../../packages/contracts/src/index.ts',
      '@genfeedai/contracts/constants':
        '../../packages/contracts/src/constants/index.ts',
      '@genfeedai/contracts/interfaces':
        '../../packages/contracts/src/interfaces/index.ts',
    });
    expect(
      config.turbopack?.resolveAlias?.['@genfeedai/contracts'],
    ).not.toContain('enums/index.ts');
  });

  it('aliases workflow UI and nodes to package source', () => {
    expect(config.turbopack?.resolveAlias).toMatchObject({
      '@genfeedai/workflows/nodes':
        '../../packages/workflows/src/nodes/index.ts',
      '@genfeedai/workflows/ui': '../../packages/workflows/src/ui/index.ts',
    });
  });

  it('opts out of Next rewriting CLAUDE.md and AGENTS.md', () => {
    // next 16.3+ upserts a managed agent-rules block into the Next project
    // root on `next dev`. That is apps/web here, not the monorepo root.
    expect(config.agentRules).toBe(false);
  });

  it('hoists next-intl to the turbopack root without remapping package exports', () => {
    // bun isolates next-intl under apps/web unless the root workspace lists it.
    // turbopack.root is the repo root, so workspace packages (agent/pages)
    // fail with "Can't resolve 'next-intl'" when it is missing there.
    // A resolveAlias to a filesystem path also fails: it bypasses next-intl's
    // react-server / react-client exports.
    expect(config.turbopack?.root).toBe(repoRoot);
    expect(rootPackage.dependencies['next-intl']).toBe(
      appPackage.dependencies['next-intl'],
    );
    expect(
      existsSync(path.join(repoRoot, 'node_modules/next-intl/package.json')),
    ).toBe(true);
    expect(config.turbopack?.resolveAlias?.['next-intl']).toBeUndefined();
  });

  it('exposes a non-empty build id that generateBuildId agrees with', async () => {
    const buildId = config.env?.NEXT_PUBLIC_BUILD_ID;

    expect(buildId?.trim()).toBeTruthy();
    await expect(config.generateBuildId?.()).resolves.toBe(buildId);
  });

  it('keeps the dev build id stable so the Turbopack dev cache survives restarts', () => {
    // A per-start value (e.g. `dev-${Date.now()}`) lands in the compiler define
    // map and invalidates the whole filesystem cache on every dev-server boot.
    expect(config.env?.NEXT_PUBLIC_BUILD_ID).not.toMatch(/^dev-\d+$/);
  });

  it('does not re-list packages the base config already transpiles', () => {
    const transpiled = config.transpilePackages ?? [];

    expect(new Set(transpiled).size).toBe(transpiled.length);
    expect(transpiled).toEqual(expect.arrayContaining(['@tiptap/core']));
  });
});
