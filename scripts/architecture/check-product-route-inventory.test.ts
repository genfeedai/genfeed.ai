import { describe, expect, it } from 'vitest';
import {
  compareProductRouteInventories,
  normalizeNextPageRoute,
  PROTECTED_HARD_CUT_PREFIXES,
  runCheckProductRouteInventory,
} from './check-product-route-inventory';

const VALID_INVENTORY_INPUTS = {
  catchAllExpansions: ['/org/expanded'],
  catchAllPage: '/org/*segments?',
  discoveredProtectedRoutes: ['/kept', '/org/*segments?'],
  discoveredPublicRoutes: [],
  hardCutPages: [],
  hardCutPrefixes: ['/legacy'],
  protectedRoutes: [
    { canonicalUrl: '/kept', productClass: 'control-plane' },
    { canonicalUrl: '/org/expanded', productClass: 'control-plane' },
  ],
  publicRoutes: [],
} as const;

describe('normalizeNextPageRoute', () => {
  it('normalizes route groups and dynamic segments', () => {
    expect(
      normalizeNextPageRoute(
        '/repo/apps/web/app',
        '/repo/apps/web/app/(public)/oauth/[platform]/page.tsx',
      ),
    ).toBe('/oauth/:platform');
  });

  it('normalizes required and optional catch-all segments', () => {
    expect(
      normalizeNextPageRoute(
        '/repo/apps/web/app',
        '/repo/apps/web/app/files/[...path]/page.tsx',
      ),
    ).toBe('/files/*path');
    expect(
      normalizeNextPageRoute(
        '/repo/apps/web/app',
        '/repo/apps/web/app/(protected)/[orgSlug]/~/[orgRootApp]/[[...segments]]/page.tsx',
      ),
    ).toBe('/:orgSlug/~/:orgRootApp/*segments?');
  });
});

describe('compareProductRouteInventories', () => {
  it('treats an app catch-all page as served by its expansions, not as a registration', () => {
    const issues = compareProductRouteInventories({
      ...VALID_INVENTORY_INPUTS,
      appCatchAllPages: ['/org/app/*segments?'],
      discoveredProtectedRoutes: [
        '/kept',
        '/org/*segments?',
        '/org/app/*segments?',
      ],
    });

    expect(issues).toEqual([]);
  });

  it('reports an app catch-all page that no longer exists', () => {
    const issues = compareProductRouteInventories({
      ...VALID_INVENTORY_INPUTS,
      appCatchAllPages: ['/org/app/*segments?'],
    });

    expect(issues).toEqual([
      'Missing organization app catch-all page: /org/app/*segments?',
    ]);
  });

  it('reports drift in both protected and public directions', () => {
    const issues = compareProductRouteInventories({
      catchAllExpansions: ['/org/expanded'],
      catchAllPage: '/org/*segments?',
      discoveredProtectedRoutes: [
        '/kept',
        '/missing',
        '/org/*segments?',
        '/legacy',
      ],
      discoveredPublicRoutes: [{ application: 'app', canonicalUrl: '/login' }],
      hardCutPages: ['/legacy'],
      hardCutPrefixes: ['/legacy'],
      protectedRoutes: [
        { canonicalUrl: '/kept', productClass: 'control-plane' },
        { canonicalUrl: '/org/expanded', productClass: 'control-plane' },
        { canonicalUrl: '/stale', productClass: 'control-plane' },
      ],
      publicRoutes: [
        {
          application: 'website',
          canonicalUrl: '/stale',
          productClass: 'marketing',
        },
      ],
    });

    expect(issues).toEqual([
      'Missing protected registration: /missing',
      'Missing public classification: app:/login',
      'Stale protected registration: /stale',
      'Stale public classification: website:/stale',
    ]);
  });

  it('rejects duplicate and invalid classifications', () => {
    const issues = compareProductRouteInventories({
      catchAllExpansions: [],
      catchAllPage: '/org/*segments?',
      discoveredProtectedRoutes: ['/kept', '/kept', '/org/*segments?'],
      discoveredPublicRoutes: [
        { application: 'app', canonicalUrl: '/login' },
        { application: 'app', canonicalUrl: '/login' },
      ],
      hardCutPages: [],
      hardCutPrefixes: [],
      protectedRoutes: [
        { canonicalUrl: '/kept', productClass: 'unknown' },
        { canonicalUrl: '/kept', productClass: 'unknown' },
      ],
      publicRoutes: [
        {
          application: 'app',
          canonicalUrl: '/login',
          productClass: 'authentication',
        },
        {
          application: 'app',
          canonicalUrl: '/login',
          productClass: 'authentication',
        },
      ],
    });

    expect(issues).toEqual([
      'Duplicate protected page route: /kept',
      'Duplicate protected registration: /kept',
      'Duplicate public classification: app:/login',
      'Duplicate public page route: app:/login',
      'Invalid protected product class for /kept: unknown',
      'Invalid protected product class for /kept: unknown',
    ]);
  });

  it('requires protected registrations for routes served by a nested catch-all', () => {
    const campaigns = '/org/publishing/campaigns/*segments?';
    const detail = '/org/publishing/campaigns/:id';
    expect(
      compareProductRouteInventories({
        ...VALID_INVENTORY_INPUTS,
        appCatchAllPages: [campaigns],
        catchAllExpansions: [
          ...VALID_INVENTORY_INPUTS.catchAllExpansions,
          detail,
        ],
        discoveredProtectedRoutes: [
          ...VALID_INVENTORY_INPUTS.discoveredProtectedRoutes,
          campaigns,
        ],
      }),
    ).toEqual([`Missing protected registration: ${detail}`]);
  });

  it('fails closed when the organization catch-all page is missing', () => {
    const issues = compareProductRouteInventories({
      ...VALID_INVENTORY_INPUTS,
      discoveredProtectedRoutes: ['/kept'],
    });

    expect(issues).toEqual([
      'Missing organization catch-all page: /org/*segments?',
    ]);
  });

  it('fails closed when a declared hard-cut page is missing', () => {
    const issues = compareProductRouteInventories({
      ...VALID_INVENTORY_INPUTS,
      hardCutPages: ['/legacy'],
    });

    expect(issues).toEqual(['Missing protected hard-cut page: /legacy']);
  });

  it('fails closed when a hard-cut page is not explicitly declared', () => {
    const issues = compareProductRouteInventories({
      ...VALID_INVENTORY_INPUTS,
      discoveredProtectedRoutes: [
        ...VALID_INVENTORY_INPUTS.discoveredProtectedRoutes,
        '/legacy/details',
      ],
    });

    expect(issues).toEqual([
      'Unclassified protected hard-cut page: /legacy/details',
    ]);
  });

  it('fails closed when a hard-cut route enters the trusted registry', () => {
    const issues = compareProductRouteInventories({
      ...VALID_INVENTORY_INPUTS,
      discoveredProtectedRoutes: [
        ...VALID_INVENTORY_INPUTS.discoveredProtectedRoutes,
        '/legacy',
      ],
      hardCutPages: ['/legacy'],
      protectedRoutes: [
        ...VALID_INVENTORY_INPUTS.protectedRoutes,
        { canonicalUrl: '/legacy', productClass: 'control-plane' },
      ],
    });

    expect(issues).toEqual([
      'Hard-cut route is registered: /legacy',
      'Stale protected registration: /legacy',
    ]);
  });

  it('rejects reintroduced Lab pages and registrations', () => {
    const route = '/:orgSlug/:brandSlug/lab/library-preview';
    const issues = compareProductRouteInventories({
      ...VALID_INVENTORY_INPUTS,
      discoveredProtectedRoutes: [
        ...VALID_INVENTORY_INPUTS.discoveredProtectedRoutes,
        route,
      ],
      hardCutPrefixes: PROTECTED_HARD_CUT_PREFIXES,
      protectedRoutes: [
        ...VALID_INVENTORY_INPUTS.protectedRoutes,
        { canonicalUrl: route, productClass: 'control-plane' },
      ],
    });

    expect(issues).toContain(`Hard-cut route is registered: ${route}`);
    expect(issues).toContain(`Unclassified protected hard-cut page: ${route}`);
  });
});

describe('runCheckProductRouteInventory', () => {
  it('keeps the checked-in registries aligned with every app-router page', () => {
    // Four creation routes moved into their app workspaces; Motion gained a
    // detail route. The registry also drops /~/editor/new. The agent's
    // /agent/[id]/full pages (org and brand) are gone: full view is
    // /agent/[id]?view=full. Library gained the digital twin page. The lead
    // invite moved from the app's /preview/[token] to the website's
    // /@handle/invite/[token]. The voice studio is also served at the
    // organization level by the catch-all. Creator profiles and their
    // articles live under /creator-profile/[handle] (served at /@handle; the
    // content type is a ?type= tab on the one wall, not a route),
    // and the website gained /community. Newsletter added its audience,
    // settings and analytics pages, and the website its /newsletter archive.
    // Creator payments added the earnings settings page and the support page
    // (org and top level). Community gained its Creators, Images and Videos
    // pages, and admin organizations a Community tab. Connectors also opens
    // under a brand (`/:org/:brand/connectors/*`, six pages; Channels lives only there).
    // The bare `/connectors` paths are configuration redirects, not pages, and
    // organization Library and Publishing got static entries in front of the
    // catch-all. Organization settings Preferences folded into General. The
    // brand kit is one page with anchors; its /:tab route is gone. Discovery dropped its
    // Following and Trend Turnover pages (four routes across brand and org),
    // and its per-platform trend pages: the platform is a Filters facet on Trends.
    // Desktop local mode and its /desktop/local page were removed.
    // Library types, Starred, Recent and shelves became filters on All
    // assets, the org-scoped copies of personal settings went, settings
    // models and admin ingredients take `?type=`. Brand Socials and Links
    // became their own settings pages. The creator posts and articles pages
    // joined the website routes. The Library's Prompts page left with the prompt gallery,
    // which opens from the Playground's Presets menu. The /connectors/* pages
    // went: Connectors opens as a modal over the current page. The website added
    // /models/:slug for public model pricing & provider detail pages. The creator
    // profile gained its public analytics page. The website added the Christmas event
    // page with its thank-you and private photos routes. The website added the MCP
    // scheduling guide, the alternative page under /vs and the fashion camera loop.
    // The lead invite page left: a prepared profile is claimed from its public page.
    // The Christmas photo offer moved to its own /christmas/photos page.
    // Discovery > News came: one page per brand and one per organization.
    // Gift pages gained their own order pages: start and the private film link.
    // The website gained two landing pages that compare headlines.
    // The Ads module came: its entry and Campaigns, per brand and per organization.
    // Schedules became a view of Runs, so both Scheduled routes left.
    // Analytics gained Short links, per brand and per organization (#13577).
    // Login gained its signed-out start page (/login/start, #13757).
    // A chat app's private link opens its own consent page (/oauth/chat, #8198).
    // The start page gained Library, Calendar and Analytics examples (#14428).
    // Ads gained Accounts, Creatives, Overview, Recommendations and its form for a new ad, per brand and per organization (#13403).
    // The brand readiness page left: Accounts in the settings window replaced it.
    // The settings pages left: they only open in the Settings window.
    // The admin organization Settings page left: it is a window now.
    // The website's /posts/:id page left: a post opens on its creator's profile.
    // The website's /mcp page left the shared product template for its own page.
    // The private link page to a prepared profile came back.
    expect(runCheckProductRouteInventory()).toMatchObject({
      appPublicRouteCount: 31,
      issues: [],
      protectedPageCount: 216,
      protectedRouteCount: 248,
      publicRouteCount: 166,
      websitePublicRouteCount: 135,
    });
  });
});
