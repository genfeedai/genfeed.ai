import { describe, expect, it } from 'vitest';
import { createPublishingPostsFilterRoute } from './publishing-posts-routes.constant';
import {
  APP_ROUTE_PREFIXES,
  APP_ROUTE_TEMPLATES,
  APP_ROUTES,
  createArtifactEditorRoute,
  createBrandAppRoute,
  createOrganizationAppRoute,
  createPlatformHomeRoute,
  getOrgSwitchHref,
  isBrandOnlyConnectorsPath,
  isPersonalSettingsPath,
  isReservedAppRootSegment,
  isUserFacingAppPathname,
  parseScopedAppPath,
  RESERVED_APP_ROOT_SEGMENTS,
  withPlatformQuery,
} from './routes.constant';

function collectRouteValues(value: unknown): string[] {
  if (typeof value === 'string') {
    return [value];
  }

  if (!value || typeof value !== 'object') {
    return [];
  }

  return Object.values(value).flatMap((entry) => collectRouteValues(entry));
}

describe('routes.constant', () => {
  it('hard-cuts the Studio home to Playground without an old route alias', () => {
    expect(APP_ROUTES.STUDIO.PLAYGROUND).toBe('/playground');
    expect('GENERATE' in APP_ROUTES.STUDIO).toBe(false);
    expect(collectRouteValues(APP_ROUTES)).not.toContain('/studio/generate');
  });

  it('exports app route values as slash-prefixed paths', () => {
    for (const route of collectRouteValues(APP_ROUTES)) {
      expect(route.startsWith('/')).toBe(true);
    }
  });

  it('exports route prefixes as slash-prefixed paths', () => {
    for (const routePrefix of Object.values(APP_ROUTE_PREFIXES)) {
      expect(routePrefix.startsWith('/')).toBe(true);
    }
  });

  it.each([
    '/',
    '/onboarding/brand',
    '/oauth/cli',
    '/settings/personal',
    '/acme',
    '/acme/~',
    '/acme/moonrise/workspace/overview',
  ])('recognizes the user-facing auth continuation %s', (pathname) => {
    expect(isUserFacingAppPathname(pathname)).toBe(true);
  });

  it.each([
    '/api/version',
    '/%61pi/version',
    '/api%252Fversion',
    '/v1/auth/get-session',
    '/trpc/session',
    '/_next/static/app.js',
    '/serwist/sw.js',
    '/ingest',
    '/monitoring',
    '/robots.txt',
    '/.well-known/openid-configuration',
    '/acme/.well-known/workspace',
    '/login',
    '/logout',
    '/sign-up',
    '//evil.example/path',
    '/\\evil.example/path',
  ])('rejects the non-product auth continuation %s', (pathname) => {
    expect(isUserFacingAppPathname(pathname)).toBe(false);
  });

  it('keeps legacy long-form aliases separate from the project editor', () => {
    expect(APP_ROUTES.EDIT.ROOT).toBe('/edit');
    expect(APP_ROUTES.PUBLISHING.POSTS).toBe('/publishing/posts');
    expect(APP_ROUTES.STUDIO.EDITOR).toBe('/editor');
    expect(APP_ROUTES.STUDIO.TURBO).toBe('/turbo');
  });

  it('reclaims Publish Campaigns without moving Automate Programs', () => {
    expect(APP_ROUTES.PUBLISHING.CAMPAIGNS).toBe('/publishing/campaigns');
    expect(APP_ROUTES.PUBLISHING.CAMPAIGNS_NEW).toBe(
      '/publishing/campaigns/new',
    );
    expect(APP_ROUTES.AUTOMATION.CAMPAIGNS).toBe('/automation/campaigns');
    expect(APP_ROUTES.AUTOMATION.CAMPAIGNS_NEW).toBe(
      '/automation/campaigns/new',
    );
  });

  it('does not keep retired Autopilot or Strategies routes', () => {
    expect('STRATEGIES' in APP_ROUTES.AUTOMATION).toBe(false);
    expect('AUTOPILOT' in APP_ROUTES.AUTOMATION).toBe(false);
  });

  it('removes deprecated aliases from the public route contract', () => {
    for (const key of [
      'ANALYTICS',
      'CONFIGURATION',
      'HIRE',
      'LIBRARY',
      'NEW',
      'ORCHESTRATOR',
      'AUTOPILOT',
      'SKILLS',
      'OUTREACH_CAMPAIGNS',
      'OUTREACH_CAMPAIGNS_NEW',
      'REPLY_CAMPAIGNS',
      'REPLIES',
      'AUTHOR_REPLIES',
    ]) {
      expect(APP_ROUTES.AUTOMATION).not.toHaveProperty(key);
    }
    for (const key of ['ORGANIZATION_CREDENTIALS', 'POLICY']) {
      expect(APP_ROUTES.SETTINGS).not.toHaveProperty(key);
    }
    expect(APP_ROUTES.LIBRARY).not.toHaveProperty('INGREDIENTS');
    expect(APP_ROUTES).not.toHaveProperty('OVERVIEW');
    expect(APP_ROUTES.PUBLISHING).not.toHaveProperty('OUTREACH_CAMPAIGNS');
    expect(APP_ROUTES.PUBLISHING).not.toHaveProperty('OUTREACH_CAMPAIGNS_NEW');
  });

  it('lists everything on a schedule under Automation', () => {
    expect(APP_ROUTES.AUTOMATION.SCHEDULED).toBe('/automation/scheduled');
  });

  it('nests agent detail under the agents list', () => {
    expect(APP_ROUTES.AUTOMATION.AGENTS).toBe('/automation/agents');
    expect(APP_ROUTES.AUTOMATION).not.toHaveProperty('TEMPLATES');
    expect(APP_ROUTES.AUTOMATION.WORKFLOWS_TEMPLATES).toBe(
      '/automation/workflows/templates',
    );
  });

  it('does not expose retired Lab route constants', () => {
    expect(APP_ROUTES).not.toHaveProperty('LAB');
  });

  it('builds canonical Publishing editor paths without a kind query param', () => {
    // Kind lives on the entity (which table the id hits), not the URL.
    expect(createArtifactEditorRoute('article', 'article-1')).toBe(
      '/publishing/posts/article-1',
    );
    expect(createArtifactEditorRoute('newsletter', 'newsletter-1')).toBe(
      '/publishing/posts/newsletter-1',
    );
    expect(createArtifactEditorRoute('post', 'post-1')).toBe(
      '/publishing/posts/post-1',
    );
    expect(
      createBrandAppRoute(
        'genfeed-ai',
        'paperclip',
        createArtifactEditorRoute('post', 'post-1'),
      ),
    ).toBe('/genfeed-ai/paperclip/publishing/posts/post-1');
  });

  it('documents canonical settings route templates', () => {
    expect(APP_ROUTE_TEMPLATES.PERSONAL_SETTINGS).toBe('/settings/personal');
    expect(APP_ROUTE_TEMPLATES.ORGANIZATION_SETTINGS).toBe(
      '/:orgSlug/~/settings',
    );
    expect(APP_ROUTE_TEMPLATES.BRAND_PROFILE).toBe(
      '/:orgSlug/:brandSlug/settings/profile',
    );
    expect(APP_ROUTE_TEMPLATES.BRAND_SETTINGS).toBe(
      '/:orgSlug/:brandSlug/settings',
    );
    expect(APP_ROUTES.SETTINGS.GENERAL).toBe('/settings/general');
    expect(APP_ROUTES.SETTINGS.PERSONAL).toBe('/settings/personal');
  });

  it('keeps the current surface when switching organizations', () => {
    expect(getOrgSwitchHref('bravo', '/alpha/moonrise/library/assets')).toBe(
      '/bravo/~/library/assets',
    );
    expect(getOrgSwitchHref('bravo', '/alpha/~/agent/new')).toBe(
      '/bravo/~/agent/new',
    );
    expect(
      getOrgSwitchHref('bravo', '/alpha/moonrise/settings/publishing'),
    ).toBe('/bravo/~/settings/brands');
    expect(
      getOrgSwitchHref('bravo', '/alpha/moonrise/settings/knowledge'),
    ).toBe('/bravo/~/settings/brands');
    expect(APP_ROUTES.SETTINGS.KNOWLEDGE).toBe('/settings/knowledge');
    expect(APP_ROUTES.LIBRARY).not.toHaveProperty('KNOWLEDGE');
  });

  it('sends the brand Profile to the org brands hub, since it exists only under a brand', () => {
    expect(getOrgSwitchHref('bravo', '/alpha/moonrise/settings/profile')).toBe(
      '/bravo/~/settings/brands',
    );
    expect(
      createOrganizationAppRoute('alpha', APP_ROUTES.SETTINGS.PROFILE),
    ).toBe('/alpha/~/settings/brands');
    expect(
      createOrganizationAppRoute('alpha', APP_ROUTES.CONNECTORS.API_KEYS),
    ).toBe('/alpha/~/connectors/api-keys');
  });

  it('keeps personal settings children on the unscoped /settings shell', () => {
    expect(isPersonalSettingsPath('/settings')).toBe(true);
    expect(isPersonalSettingsPath('/settings/personal')).toBe(true);
    expect(isPersonalSettingsPath('/settings/notifications')).toBe(true);
    expect(isPersonalSettingsPath('/settings/progress')).toBe(true);
    expect(isPersonalSettingsPath('/settings/help')).toBe(true);
    expect(isPersonalSettingsPath('/settings/desktop')).toBe(true);
    expect(isPersonalSettingsPath('/settings/members')).toBe(false);
    expect(isPersonalSettingsPath('/settings/general')).toBe(false);
    expect(isPersonalSettingsPath('/genfeed/~/settings')).toBe(false);
  });

  it('builds brand platform home paths and platform query filters', () => {
    expect(APP_ROUTES.PLATFORMS.ROOT).toBe('/platforms');
    expect(APP_ROUTE_PREFIXES.PLATFORMS).toBe('/platforms');
    expect(createPlatformHomeRoute('instagram')).toBe('/platforms/instagram');
    expect(createPlatformHomeRoute('google_ads')).toBe('/platforms/google_ads');
    expect(
      withPlatformQuery(
        createPublishingPostsFilterRoute({ publicationState: 'not-posted' }),
        'instagram',
      ),
    ).toBe('/publishing/posts?publicationState=not-posted&platform=instagram');
    expect(
      withPlatformQuery(
        `${APP_ROUTES.PUBLISHING.POSTS}?status=draft`,
        'youtube',
      ),
    ).toBe('/publishing/posts?status=draft&platform=youtube');
  });

  it('keeps Tasks inside the Workspace route family', () => {
    expect(APP_ROUTES.WORKSPACE.TASKS).toBe('/workspace/tasks');
  });

  it('builds scoped brand and organization routes', () => {
    expect(APP_ROUTES.WORKSPACE.OVERVIEW).toBe('/workspace/overview');
    expect(APP_ROUTES.WORKSPACE.ROOT).toBe('/workspace');
    expect(
      createBrandAppRoute(
        'genfeed-ai',
        'paperclip',
        APP_ROUTES.WORKSPACE.OVERVIEW,
      ),
    ).toBe('/genfeed-ai/paperclip/workspace/overview');
    expect(createBrandAppRoute('genfeed-ai', 'paperclip', 'storyboard')).toBe(
      '/genfeed-ai/paperclip/storyboard',
    );
    expect(createBrandAppRoute('genfeed-ai', 'paperclip')).toBe(
      '/genfeed-ai/paperclip',
    );
    expect(
      createOrganizationAppRoute('genfeed-ai', APP_ROUTES.SETTINGS.ROOT),
    ).toBe('/genfeed-ai/~/settings');
    expect(
      createOrganizationAppRoute('genfeed-ai', APP_ROUTES.WORKSPACE.OVERVIEW),
    ).toBe('/genfeed-ai/~/workspace/overview');
    expect(createOrganizationAppRoute('genfeed-ai', 'billing')).toBe(
      '/genfeed-ai/~/billing',
    );
    expect(createOrganizationAppRoute('genfeed-ai')).toBe('/genfeed-ai/~');
  });

  it('parses org/brand scope from the URL when layout params are missing', () => {
    expect(parseScopedAppPath('/demo')).toEqual({
      brandSlug: '',
      orgSlug: 'demo',
    });
    expect(parseScopedAppPath('/demo/FUDNEWS/library/assets')).toEqual({
      brandSlug: 'FUDNEWS',
      orgSlug: 'demo',
    });
    expect(parseScopedAppPath('/demo/~/settings/credits')).toEqual({
      brandSlug: '',
      orgSlug: 'demo',
    });
    expect(parseScopedAppPath('/admin/customers/organizations')).toEqual({
      brandSlug: '',
      orgSlug: '',
    });
    expect(parseScopedAppPath('/library/assets')).toEqual({
      brandSlug: '',
      orgSlug: '',
    });
    expect(parseScopedAppPath('/library')).toEqual({
      brandSlug: '',
      orgSlug: '',
    });
    expect(parseScopedAppPath('/agent/new')).toEqual({
      brandSlug: '',
      orgSlug: '',
    });
    expect(parseScopedAppPath('/api/version')).toEqual({
      brandSlug: '',
      orgSlug: '',
    });
    expect(parseScopedAppPath('/api/werwer/workspace/inbox')).toEqual({
      brandSlug: '',
      orgSlug: '',
    });
  });

  it('maps brand-only organization paths to the brands directory', () => {
    expect(
      createOrganizationAppRoute('acme', APP_ROUTES.SETTINGS.PUBLISHING),
    ).toBe('/acme/~/settings/brands');
    expect(
      createOrganizationAppRoute('acme', APP_ROUTES.SETTINGS.BRAND_KIT_VOICE),
    ).toBe('/acme/~/settings/brands');
  });

  it('keeps organization connectors, assets, and posts on their own paths', () => {
    expect(
      createOrganizationAppRoute('acme', APP_ROUTES.CONNECTORS.PROVIDERS),
    ).toBe('/acme/~/connectors/providers');
    expect(createOrganizationAppRoute('acme', APP_ROUTES.LIBRARY.ASSETS)).toBe(
      '/acme/~/library/assets',
    );
    expect(
      createOrganizationAppRoute('acme', APP_ROUTES.LIBRARY.REFERENCES),
    ).toBe('/acme/~/library/references');
    expect(
      createOrganizationAppRoute('acme', APP_ROUTES.LIBRARY.IMPORTED),
    ).toBe('/acme/~/library/imported');
    expect(
      createOrganizationAppRoute('acme', APP_ROUTES.PUBLISHING.POSTS),
    ).toBe('/acme/~/publishing/posts');
  });

  it('keeps the brand socials and links pages on the brand path', () => {
    expect(
      createBrandAppRoute('acme', 'coffee', APP_ROUTES.CONNECTORS.SOCIALS),
    ).toBe('/acme/coffee/connectors/socials');
    expect(
      createBrandAppRoute('acme', 'coffee', APP_ROUTES.SETTINGS.LINKS),
    ).toBe('/acme/coffee/settings/links');
    expect(
      createOrganizationAppRoute('acme', APP_ROUTES.CONNECTORS.SOCIALS),
    ).toBe(createOrganizationAppRoute('acme', APP_ROUTES.SETTINGS.PUBLISHING));
  });

  it('keeps every other Connectors section at organization scope', () => {
    expect(isBrandOnlyConnectorsPath(APP_ROUTES.CONNECTORS.SOCIALS)).toBe(true);
    expect(isBrandOnlyConnectorsPath('/connectors/socials?connected=1')).toBe(
      true,
    );
    expect(isBrandOnlyConnectorsPath(APP_ROUTES.CONNECTORS.AGENTS)).toBe(false);
    expect(isBrandOnlyConnectorsPath(APP_ROUTES.CONNECTORS.ROOT)).toBe(false);
    expect(isBrandOnlyConnectorsPath('/settings/socials')).toBe(false);
    expect(
      createOrganizationAppRoute('acme', APP_ROUTES.CONNECTORS.AGENTS),
    ).toBe('/acme/~/connectors/agents');
  });

  it('keeps posting sets, RSS sources and readiness on the brand path', () => {
    expect(
      createBrandAppRoute('acme', 'coffee', APP_ROUTES.SETTINGS.POSTING_SETS),
    ).toBe('/acme/coffee/settings/posting-sets');
    expect(
      createBrandAppRoute('acme', 'coffee', APP_ROUTES.SETTINGS.RSS_SOURCES),
    ).toBe('/acme/coffee/settings/rss-sources');
    expect(
      createBrandAppRoute('acme', 'coffee', APP_ROUTES.SETTINGS.READINESS),
    ).toBe('/acme/coffee/settings/readiness');
    for (const route of [
      APP_ROUTES.SETTINGS.POSTING_SETS,
      APP_ROUTES.SETTINGS.RSS_SOURCES,
      APP_ROUTES.SETTINGS.READINESS,
    ]) {
      expect(createOrganizationAppRoute('acme', route)).toBe(
        createOrganizationAppRoute('acme', APP_ROUTES.SETTINGS.PUBLISHING),
      );
    }
  });

  it('keeps brand publishing and brand kit on the brand path', () => {
    expect(
      createBrandAppRoute('acme', 'coffee', APP_ROUTES.SETTINGS.PUBLISHING),
    ).toBe('/acme/coffee/settings/publishing');
    expect(
      createBrandAppRoute(
        'acme',
        'coffee',
        APP_ROUTES.SETTINGS.BRAND_KIT_VOICE,
      ),
    ).toBe('/acme/coffee/settings/brand-kit#voice');
  });

  describe('reserved app root segments', () => {
    it('reserves every top-level app route, including the former Studio apps', () => {
      for (const prefix of Object.values(APP_ROUTE_PREFIXES)) {
        const root = prefix.replace(/^\//, '').split('/')[0] ?? '';
        expect(isReservedAppRootSegment(root), root).toBe(true);
      }
      for (const app of [
        'clipper',
        'editor',
        'motion',
        'playground',
        'storyboard',
        'turbo',
      ]) {
        expect(RESERVED_APP_ROOT_SEGMENTS.has(app), app).toBe(true);
      }
    });

    it('reserves the Connectors root', () => {
      expect(isReservedAppRootSegment('connectors')).toBe(true);
    });

    it('reserves the creator support page root', () => {
      expect(isReservedAppRootSegment('support')).toBe(true);
    });

    it('matches regardless of case and surrounding whitespace', () => {
      expect(isReservedAppRootSegment(' Turbo ')).toBe(true);
    });

    it('leaves ordinary slugs alone', () => {
      expect(isReservedAppRootSegment('acme')).toBe(false);
      expect(isReservedAppRootSegment('turbo-2')).toBe(false);
      expect(isReservedAppRootSegment('')).toBe(false);
    });
  });
});
