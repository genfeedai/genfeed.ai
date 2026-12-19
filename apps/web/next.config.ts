import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { envFlag, getDeployment } from '@genfeedai/config/deployment';
import { ROUTE_MANIFEST_APPS } from '@genfeedai/contracts/constants/route-manifest.constant';
import {
  APP_ROUTE_PREFIXES,
  APP_ROUTES,
  createBrandAppRoute,
  createOrganizationAppRoute,
  PERSONAL_SETTINGS_CHILD_SEGMENTS,
  STUDIO_APP_ROUTE_PREFIXES,
} from '@genfeedai/contracts/constants/routes.constant';
import { createAppNextConfig } from '@genfeedai/next-config';
import { withSerwist } from '@serwist/turbopack';
import createNextIntlPlugin from 'next-intl/plugin';
import { buildSecurityHeaders } from './src/lib/security/content-security-policy';

const COMMIT_SHA_PATTERN = /^[a-f0-9]{7,40}$/i;

// Deterministic, empty-string-safe build id. A plain `??` chain does NOT skip
// empty strings, and Vercel sets VERCEL_GIT_COMMIT_SHA="" on CLI deploys with no
// git metadata. An empty buildId makes Next.js embed "b":"" in RSC flight
// payloads, so the App Router treats every navigation as a cross-deployment
// change and forces a full hard reload (and silently disables version checks).
// firstNonBlank skips blank/whitespace values so generateBuildId never returns "".
//
// The dev fallback is a STABLE constant, not a timestamp. `config.env` is fed
// straight into the compiler define map (next/dist/build/define-env.js →
// getNextConfigEnv), and Turbopack's dev filesystem cache is on by default
// (`turbopackFileSystemCacheForDev: true`, next/dist/server/config-shared.js).
// A per-start timestamp changes the compilation environment on every `next dev`
// boot, so no cached artifact can ever be reused — every restart is a full cold
// compile and each run leaves behind another stale cache generation. A constant
// keeps the define map identical across restarts so the cache warm-starts, and
// keeps the client bundle and /api/version agreeing on one id in dev.
const firstNonBlank = (
  ...values: Array<string | undefined>
): string | undefined => values.find((value) => value?.trim());

const buildId =
  firstNonBlank(
    process.env.BUILD_ID,
    process.env.VERCEL_GIT_COMMIT_SHA,
    process.env.NEXT_PUBLIC_BUILD_ID,
  ) ?? 'dev';

const appDir = path.dirname(fileURLToPath(import.meta.url));
const packageVersion: unknown = JSON.parse(
  readFileSync(path.resolve(appDir, '../../package.json'), 'utf8'),
).version;
if (typeof packageVersion !== 'string' || !packageVersion.trim())
  throw new Error('Root package version is required');

function resolveCommitSha(): string {
  if (process.env.NODE_ENV !== 'production') {
    return 'dev';
  }
  const supplied = firstNonBlank(
    process.env.BUILD_ID,
    process.env.VERCEL_GIT_COMMIT_SHA,
  );
  if (supplied && COMMIT_SHA_PATTERN.test(supplied)) return supplied;
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: appDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return 'unknown';
  }
}

const NEXT_PUBLIC_GENFEED_CLOUD = envFlag(
  process.env.GENFEED_CLOUD ?? process.env.NEXT_PUBLIC_GENFEED_CLOUD,
)
  ? '1'
  : '';
// TEST-ONLY: Playwright production builds run on localhost against the hosted API, so the
// *.genfeed.ai rule cannot see Cloud. Inlined so the browser agrees with SSR; the resolver
// ignores it on any *.genfeed.ai host.
const NEXT_PUBLIC_GENFEED_E2E_DEPLOYMENT = ['cloud', 'self-hosted'].includes(
  process.env.NEXT_PUBLIC_GENFEED_E2E_DEPLOYMENT?.trim() ?? '',
)
  ? (process.env.NEXT_PUBLIC_GENFEED_E2E_DEPLOYMENT?.trim() ?? '')
  : '';
const IS_CLOUD_APP_SHELL = getDeployment() === 'cloud';
const IS_LOCAL_APP_SHELL = !IS_CLOUD_APP_SHELL;
const IS_DESKTOP_BUNDLE = process.env.GENFEED_DESKTOP_BUNDLE === '1';

if (IS_DESKTOP_BUNDLE && !envFlag(process.env.NEXT_PUBLIC_DESKTOP_SHELL)) {
  throw new Error(
    'GENFEED_DESKTOP_BUNDLE requires NEXT_PUBLIC_DESKTOP_SHELL=1.',
  );
}

const DEFAULT_ORG = 'default';
const DEFAULT_BRAND = 'default';
const resolvedApiBaseUrl = (
  process.env.API_URL || 'http://localhost:3010'
).replace(/\/v1\/?$/, '');

const selfHostedBrandRoutePrefixes = [
  APP_ROUTE_PREFIXES.WORKSPACE,
  APP_ROUTE_PREFIXES.AGENT,
  ...STUDIO_APP_ROUTE_PREFIXES,
  APP_ROUTE_PREFIXES.PUBLISHING,
  APP_ROUTE_PREFIXES.ANALYTICS,
  APP_ROUTE_PREFIXES.AUTOMATION,
  APP_ROUTE_PREFIXES.LIBRARY,
  APP_ROUTE_PREFIXES.DISCOVERY,
] as const;

const selfHostedRewrites = IS_LOCAL_APP_SHELL
  ? selfHostedBrandRoutePrefixes.map((routePrefix) => {
      const segment = routePrefix.slice(1);
      return {
        destination: `/${DEFAULT_ORG}/${DEFAULT_BRAND}/${segment}/:path*`,
        source: `/${segment}/:path*`,
      };
    })
  : [];

const selfHostedOrgRewrites = IS_LOCAL_APP_SHELL
  ? [APP_ROUTE_PREFIXES.SETTINGS.slice(1)].map((segment) => ({
      destination: `/${DEFAULT_ORG}/~/${segment}/:path*`,
      source: `/${segment}/:path*`,
    }))
  : [];

/**
 * Complete-path app home: bare `/[app]` permanently redirects to a named child
 * so the home is a complete path that does not prefix-match its siblings (the
 * `bareRootRedirect` of the app's route manifest entry). Covers unscoped,
 * brand-scoped, and org-scoped (`~/`) routes.
 */
/**
 * Org segment of a brand-scoped redirect source. `v1` is the API prefix and
 * `admin` the platform admin root, never organizations: without the guard
 * `/v1/<segment>/library` and `/admin/overview/analytics` match
 * `/:orgSlug/:brandSlug/<app>` and are redirected away.
 */
const GUARDED_ORG_SLUG = ':orgSlug((?!(?:v1|admin)(?:/|$))[^/]+)';

function appHomeRedirects(appRoot: string, homePath: string) {
  return [
    {
      destination: homePath,
      permanent: true,
      source: appRoot,
    },
    {
      destination: createBrandAppRoute(':orgSlug', ':brandSlug', homePath),
      permanent: true,
      source: createBrandAppRoute(GUARDED_ORG_SLUG, ':brandSlug', appRoot),
    },
    {
      destination: createOrganizationAppRoute(':orgSlug', homePath),
      permanent: true,
      source: createOrganizationAppRoute(':orgSlug', appRoot),
    },
  ];
}

const config = createAppNextConfig({
  inlineCss: false,
  // Defense in depth alongside app/robots.txt/route.ts and root metadata: the
  // header also covers responses that carry no HTML head (API routes, redirects,
  // assets), so nothing under app.genfeed.ai is indexable.
  headers: async () => [
    {
      headers: [
        {
          key: 'Content-Signal',
          value: 'ai-train=no, search=no, ai-input=no',
        },
        {
          key: 'Link',
          value: [
            '<https://genfeed.ai/.well-known/api-catalog>; rel="service-desc"; type="application/linkset+json"',
            '<https://genfeed.ai/.well-known/mcp/server-card.json>; rel="service-desc"; type="application/json"',
          ].join(', '),
        },
        {
          key: 'X-Robots-Tag',
          value: 'noindex, nofollow',
        },
        ...buildSecurityHeaders({
          connectOrigins: [
            process.env.API_URL,
            process.env.NEXT_PUBLIC_API_ENDPOINT,
            process.env.NEXT_PUBLIC_MCP_ENDPOINT,
            process.env.NEXT_PUBLIC_POSTHOG_HOST,
            // A self-hosted install talks to its own socket and files hosts.
            process.env.NEXT_PUBLIC_WS_ENDPOINT,
            process.env.NEXT_PUBLIC_CDN_URL,
          ],
          mediaOrigins: [process.env.NEXT_PUBLIC_CDN_URL],
          isProduction: process.env.NODE_ENV === 'production',
        }),
      ],
      source: '/(.*)',
    },
  ],
  output: IS_DESKTOP_BUNDLE ? 'standalone' : undefined,
  rewrites: async () => [
    {
      destination: `${resolvedApiBaseUrl}/v1/:path*`,
      source: '/v1/:path*',
    },
    ...selfHostedRewrites,
    ...selfHostedOrgRewrites,
  ],
  redirects: async () => [
    // Email already delivered still references the original app URLs.
    {
      source: '/assets/email/platforms/:file',
      destination: 'https://cdn.genfeed.ai/assets/email/platforms/:file',
      permanent: true,
    },
    ...[
      [
        APP_ROUTES.PUBLISHING.NEWSLETTER_SETTINGS,
        APP_ROUTES.NEWSLETTER.SETTINGS,
      ],
      [APP_ROUTES.PUBLISHING.NEWSLETTER, APP_ROUTES.NEWSLETTER.SUBSCRIBERS],
      [APP_ROUTES.ANALYTICS.NEWSLETTER, APP_ROUTES.NEWSLETTER.ANALYTICS],
      [
        `${APP_ROUTES.EDIT.ROOT}/newsletter/:id`,
        `${APP_ROUTES.NEWSLETTER.ISSUES}/:id`,
      ],
      // Schedules are a view of the Runs page.
      [
        APP_ROUTES.AUTOMATION.SCHEDULED,
        `${APP_ROUTES.AUTOMATION.RUNS}?view=schedules`,
      ],
      [
        `${APP_ROUTES.AGENT.ROOT}/scheduled`,
        `${APP_ROUTES.AUTOMATION.RUNS}?view=schedules`,
      ],
    ].map(([source, destination]) => ({
      source: createBrandAppRoute(GUARDED_ORG_SLUG, ':brandSlug', source),
      destination: createBrandAppRoute(':orgSlug', ':brandSlug', destination),
      permanent: true,
    })),
    // Platform admin home is Overview. Bare `/admin` permanently redirects here.
    {
      destination: APP_ROUTES.ADMIN.OVERVIEW.ROOT,
      permanent: true,
      source: APP_ROUTES.ADMIN.ROOT,
    },

    // Brand-scoped /admin/* never existed. Send it to the platform dashboard.
    {
      destination: APP_ROUTES.ADMIN.OVERVIEW.ROOT,
      permanent: true,
      source: createBrandAppRoute(
        GUARDED_ORG_SLUG,
        ':brandSlug',
        APP_ROUTES.ADMIN.ROOT,
      ),
    },
    {
      destination: APP_ROUTES.ADMIN.OVERVIEW.ROOT,
      permanent: true,
      source: createBrandAppRoute(
        GUARDED_ORG_SLUG,
        ':brandSlug',
        `${APP_ROUTES.ADMIN.ROOT}/:path*`,
      ),
    },
    {
      destination: APP_ROUTES.ADMIN.OVERVIEW.ROOT,
      permanent: true,
      source: createOrganizationAppRoute(':orgSlug', APP_ROUTES.ADMIN.ROOT),
    },
    {
      destination: APP_ROUTES.ADMIN.OVERVIEW.ROOT,
      permanent: true,
      source: createOrganizationAppRoute(
        ':orgSlug',
        `${APP_ROUTES.ADMIN.ROOT}/:path*`,
      ),
    },
    {
      destination: APP_ROUTES.DISCOVERY.FEED,
      permanent: false,
      source: APP_ROUTES.DISCOVERY.ROOT,
    },
    {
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
    },
    {
      destination: APP_ROUTES.SETTINGS.PERSONAL,
      permanent: true,
      source: APP_ROUTES.SETTINGS.ROOT,
    },
    {
      destination: createOrganizationAppRoute(
        ':orgSlug',
        APP_ROUTES.SETTINGS.GENERAL,
      ),
      permanent: true,
      source: createOrganizationAppRoute(':orgSlug', APP_ROUTES.SETTINGS.ROOT),
    },
    ...PERSONAL_SETTINGS_CHILD_SEGMENTS.map((segment) => ({
      destination: `${APP_ROUTES.SETTINGS.ROOT}/${segment}`,
      permanent: false,
      source: createOrganizationAppRoute(
        ':orgSlug',
        `${APP_ROUTES.SETTINGS.ROOT}/${segment}`,
      ),
    })),
    // Complete-path homes: bare `/[app]` → the `bareRootRedirect` of its route
    // manifest entry. The former Studio apps have no parent: each is its own
    // app (#5502).
    ...ROUTE_MANIFEST_APPS.flatMap((app) =>
      app.bareRootRedirect
        ? appHomeRedirects(app.rootPath, app.bareRootRedirect)
        : [],
    ),
  ],
  sentryProject: 'app-genfeed-ai',
});

// Electron serves local assets directly and does not need Next's native image
// optimizer. Omitting sharp/libvips from this one standalone trace saves tens
// of megabytes without changing cloud or self-hosted image behavior.
if (IS_DESKTOP_BUNDLE) {
  config.images = {
    ...config.images,
    unoptimized: true,
  };
}

config.env = {
  ...(config.env ?? {}),
  NEXT_PUBLIC_APP_VERSION: packageVersion,
  NEXT_PUBLIC_COMMIT_SHA: resolveCommitSha(),
  NEXT_PUBLIC_RELEASE_TAG: process.env.RELEASE_TAG?.trim() ?? '',
  NEXT_PUBLIC_BUILD_ID: buildId,
  NEXT_PUBLIC_GENFEED_CLOUD,
  NEXT_PUBLIC_GENFEED_E2E_DEPLOYMENT,
};

config.generateBuildId = async () => {
  if (!buildId.trim()) {
    throw new Error(
      'generateBuildId: computed buildId is empty; refusing to build.',
    );
  }
  return buildId;
};

// Cache Components + partial prefetching make in-app navigation instant: the
// static shell prerenders and prefetches, only the dynamic holes wait on the
// server. Prerendered fallback shells expose opaque %%drp:...%% tenant params
// (#6303); every consumer reads them through useRouteParams, which maps them
// to undefined, so no link or API request is built from one.
config.cacheComponents = true;
config.partialPrefetching = true;

config.experimental = {
  ...(config.experimental ?? {}),
  // Let bounded AI handlers return before the same-origin API proxy closes.
  proxyTimeout: 300_000,
  // Keep visited routes in the client router cache so back/forward and repeat
  // clicks are instant; React Query owns data freshness.
  staleTimes: { dynamic: 300, static: 300 },
  optimizePackageImports: [
    ...(config.experimental?.optimizePackageImports ?? []),
    '@tiptap/core',
    '@tiptap/extension-image',
    '@tiptap/extension-link',
    '@tiptap/extension-mention',
    '@tiptap/extension-placeholder',
    '@tiptap/extensions',
    '@tiptap/pm',
    '@tiptap/react',
    '@tiptap/starter-kit',
    '@tiptap/suggestion',
  ],
};

config.sassOptions = {
  loadPaths: [
    path.resolve(appDir, '../../node_modules'),
    path.resolve(appDir, '../../packages/agent/node_modules'),
  ],
};

config.turbopack = {
  ...(config.turbopack ?? {}),
  resolveAlias: {
    ...(config.turbopack?.resolveAlias ?? {}),
    '@components/buttons/refresh/button-refresh/ButtonRefresh':
      '../../packages/ui/src/components/buttons/refresh/button-refresh/ButtonRefresh.tsx',
    '@components/lazy/lazy-modal.admin':
      './src/features/admin/lazy/lazy-modal.admin.ts',
    '@components/loading/fallback/LazyLoadingFallback':
      '../../packages/ui/src/components/loading/fallback/LazyLoadingFallback.tsx',
    '@components/modals/actions/ModalActions':
      '../../packages/ui/src/components/modals/actions/ModalActions.tsx',
    '@components/modals/modal/Modal':
      '../../packages/ui/src/components/modals/modal/Modal.tsx',
    '@components/modals/ModalRole': './src/features/admin/modals/ModalRole.tsx',
    '@genfeedai/actions': '../../packages/actions/src/index.ts',
    '@genfeedai/mcp-kit': '../../packages/mcp-kit/src/index.ts',
    '@genfeedai/agent': '../../packages/agent/src/index.ts',
    '@genfeedai/client': '../../packages/client/src/index.ts',
    '@genfeedai/contracts/constants':
      '../../packages/contracts/src/constants/index.ts',
    '@genfeedai/contracts': '../../packages/contracts/src/index.ts',
    '@genfeedai/helpers': '../../packages/helpers/src/index.ts',
    '@genfeedai/contracts/interfaces':
      '../../packages/contracts/src/interfaces/index.ts',
    '@genfeedai/serializers/request-runtime':
      '../../packages/serializers/dist/request-runtime.bundle.js',
    '@genfeedai/serializers': '../../packages/serializers/src/index.ts',
    '@genfeedai/contracts/types': '../../packages/contracts/src/types/index.ts',
    '@genfeedai/ui': '../../packages/ui/src/index.ts',
    '@genfeedai/workflows/nodes': '../../packages/workflows/src/nodes/index.ts',
    '@genfeedai/workflows/ui': '../../packages/workflows/src/ui/index.ts',
    '@genfeedai/workflows/ui/canvas':
      '../../packages/workflows/src/ui/canvas/index.ts',
    '@genfeedai/workflows/ui/hooks':
      '../../packages/workflows/src/ui/hooks/index.ts',
    '@genfeedai/workflows/ui/lib':
      '../../packages/workflows/src/ui/lib/index.ts',
    '@genfeedai/workflows/ui/nodes':
      '../../packages/workflows/src/ui/nodes/index.ts',
    '@genfeedai/workflows/ui/panels':
      '../../packages/workflows/src/ui/panels/index.ts',
    '@genfeedai/workflows/ui/provider':
      '../../packages/workflows/src/ui/provider/index.ts',
    '@genfeedai/workflows/ui/stores':
      '../../packages/workflows/src/ui/stores/index.ts',
    '@genfeedai/workflows/ui/styles':
      '../../packages/workflows/src/ui/styles/workflow-ui.css',
    '@genfeedai/workflows/ui/toolbar':
      '../../packages/workflows/src/ui/toolbar/index.ts',
    '@genfeedai/workflows/ui/ui': '../../packages/workflows/src/ui/ui/index.ts',
    '@protected': './app/(protected)/admin',
    '@serializers': '../../packages/serializers/src',
    '@ui/forms/base/form-control/FormControl':
      '../../packages/ui/src/primitives/field.tsx',
  },
  ...(process.env.GENFEED_REQUEST_SERIALIZER_PROOF === '1'
    ? {
        rules: {
          ...(config.turbopack?.rules ?? {}),
          '../../packages/serializers/dist/request-runtime.bundle.js': {
            condition: { all: ['browser', 'production'] },
            loaders: [
              path.resolve(
                appDir,
                '../../scripts/request-serializer-input-loader.cjs',
              ),
            ],
          },
        },
      }
    : {}),
  root: path.resolve(appDir, '../..'),
};

if (process.env.NEXT_PUBLIC_PLAYWRIGHT_TEST === 'true') {
  config.devIndicators = false;
}

// Additive: the tiptap packages and most @genfeedai/* workspaces are already
// transpiled by next.config.base.ts — only list what the base does not cover.
config.transpilePackages = [
  ...(config.transpilePackages ?? []),
  'fullcalendar',
  '@genfeedai/actions',
  '@genfeedai/mcp-kit',
  '@genfeedai/contracts/desktop',
  '@genfeedai/hooks',
  '@genfeedai/serializers',
  '@genfeedai/contracts/types',
];

// E2E code-coverage runs against a production build need browser source maps so
// monocart can map executed bytes back to TypeScript. Gated on E2E_COVERAGE so
// normal builds are unaffected. (Dev mode already emits source maps.)
if (process.env.E2E_COVERAGE === '1') {
  config.productionBrowserSourceMaps = true;
}

// Resolves ./i18n/request.ts, next-intl's default request-config location. The
// plugin only registers that alias — there is no `[locale]` segment and no
// next-intl middleware, because the App Shell uses static English (epic #2497).
const withNextIntl = createNextIntlPlugin();

// Bundler-agnostic: withSerwist only appends esbuild to serverExternalPackages
// so app/serwist/[path]/route.ts can require it at runtime to compile the
// service worker. It adds no webpack plugin, so `--turbopack` stays intact.
export default withSerwist(withNextIntl(config));
