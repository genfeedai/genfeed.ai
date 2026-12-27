import { describe, expect, it } from 'vitest';
import {
  getWorkspaceShellOverlayRegistration,
  PROTECTED_ROUTE_INVENTORY,
  resolveWorkspaceShellRoute,
  resolveWorkspaceShellSafeFallback,
} from './workspace-shell-registry';

const ROUTE_PARAM_FIXTURES: Readonly<Record<string, string>> = {
  agentId: 'agent-1',
  brandSlug: 'moonrise',
  filter: 'all',
  id: 'resource-1',
  orgSlug: 'acme',
  platform: 'instagram',
  runId: 'run-1',
  segment: 'post',
  slug: 'character-1',
  threadId: 'thread-1',
  type: 'image',
  view: 'all',
};

function materializeRoutePattern(pattern: string): string {
  return pattern.replace(
    /:([A-Za-z][A-Za-z0-9]*)/g,
    (_, key: string) => ROUTE_PARAM_FIXTURES[key] ?? `${key}-1`,
  );
}

describe('workspace shell trusted registry', () => {
  it('owns the complete accepted protected-route denominator', () => {
    expect(
      new Set(PROTECTED_ROUTE_INVENTORY.map((route) => route.canonicalUrl))
        .size,
    ).toBe(PROTECTED_ROUTE_INVENTORY.length);

    for (const route of PROTECTED_ROUTE_INVENTORY) {
      expect(route.accessPolicy).toMatch(
        /^(authenticated|brand-member|organization-member|platform-admin)$/,
      );
      expect(route.allowedShellModes).toEqual([route.mode]);
      expect(route.availability).toBe('conversation-shell');
      expect(route.canonicalUrl).toMatch(/^\//);
      expect(route.breadcrumb.rootLabel).not.toHaveLength(0);
      expect(route.breadcrumb.leafLabel).not.toHaveLength(0);
      expect(route.deployments).toEqual([
        'cloud-web',
        'self-hosted-web',
        'desktop',
      ]);
      expect(route.restoration).toEqual({
        history: 'canonical-url',
        invalidShellParams: 'replace',
        searchParams: 'preserve-opaque',
      });
      expect(route.launchTarget).toBe(
        route.mode === 'canvas'
          ? 'focused-canvas'
          : route.mode === 'conversation'
            ? 'inline'
            : 'dedicated-route',
      );
      expect(route.productClass).toMatch(
        /^(contextual-action|control-plane|removable|visual-data)$/,
      );
      expect(route.safeFallback).toMatch(/^\//);
      expect(route.surfaceKey).not.toHaveLength(0);
    }
  });

  it('resolves every canonical inventory pattern to its exact registration', () => {
    for (const registration of PROTECTED_ROUTE_INVENTORY) {
      const route = resolveWorkspaceShellRoute(
        materializeRoutePattern(registration.canonicalUrl),
      );

      expect(route?.key).toBe(registration.key);
      expect(route?.breadcrumb.rootLabel).not.toMatch(/:/);
      expect(route?.breadcrumb.leafLabel).not.toMatch(/:/);
    }
  });

  it.each([
    ['/acme/~/automation', 'Automation', 'Overview'],
    ['/acme/moonrise/discovery/feed', 'Discovery', 'For you'],
    ['/acme/moonrise/analytics/links', 'Analytics', 'Short links'],
    ['/acme/~/analytics/links', 'Analytics', 'Short links'],
    ['/acme/~/settings/agents', 'Settings', 'Agent policies'],
    ['/acme/moonrise/discovery/ads', 'Discovery', 'Ads'],
    ['/acme/moonrise/discovery/news', 'Discovery', 'News'],
    ['/acme/moonrise/platforms/instagram', 'Platforms', 'Instagram'],
    ['/acme/moonrise', 'Workspace', 'Overview'],
    ['/acme/moonrise/library', 'Library', 'Overview'],
    ['/acme/moonrise/library/imported', 'Library', 'Imported'],
    ['/acme/moonrise/library/assets?type=video', 'Library', 'Assets'],
    ['/acme/moonrise/library/voices', 'Library', 'Assets'],
    ['/acme/moonrise/playground', 'Playground', 'Canvas'],
    ['/acme/moonrise/motion', 'Motion', 'Projects'],
    ['/acme/moonrise/turbo', 'Turbo', 'Projects'],
    ['/acme/moonrise/clipper', 'Clipper', 'Projects'],
    ['/acme/moonrise/storyboard', 'Storyboard', 'Runs'],
    ['/acme/moonrise/editor', 'Editor', 'Projects'],
    ['/acme/~/editor', 'Editor', 'Projects'],
    ['/acme/~/apps', 'Apps', 'Apps'],
    ['/acme/moonrise/discovery/trends', 'Discovery', 'Trends'],
    ['/acme/moonrise/automation/workflows', 'Automation', 'Workflows'],
    ['/acme/moonrise/automation', 'Automation', 'Overview'],
    ['/acme/moonrise/automation/content-runs', 'Automation', 'Content Runs'],
    ['/acme/moonrise/automation/agents', 'Automation', 'Agents'],
    // /publishing/posts/:id has its own case below: it carries parent and root
    // hrefs that this flat {leafLabel, rootLabel} shape cannot express.
  ] as const)(
    'resolves canonical breadcrumb metadata for %s',
    (pathname, rootLabel, leafLabel) => {
      expect(resolveWorkspaceShellRoute(pathname)?.breadcrumb).toEqual({
        leafLabel,
        rootLabel,
      });
    },
  );

  it('resolves the same pathname to the same route every time', () => {
    const first = resolveWorkspaceShellRoute('/acme/moonrise/library/assets');

    expect(first?.key).toBe('route:/:orgSlug/:brandSlug/library/assets');
    expect(resolveWorkspaceShellRoute('/acme/moonrise/library/assets')).toBe(
      first,
    );
    expect(
      resolveWorkspaceShellRoute('/acme/moonrise/nope/nowhere'),
    ).toBeNull();
    expect(
      resolveWorkspaceShellRoute('/acme/moonrise/nope/nowhere'),
    ).toBeNull();
  });

  it('keeps resolving correctly after many distinct paths have been resolved', () => {
    for (let index = 0; index < 600; index += 1) {
      const route = resolveWorkspaceShellRoute(
        `/org-${index}/brand-${index}/motion/project-${index}`,
      );

      expect(route?.params).toEqual({
        brandSlug: `brand-${index}`,
        projectId: `project-${index}`,
        orgSlug: `org-${index}`,
      });
    }

    expect(
      resolveWorkspaceShellRoute('/acme/moonrise/motion/project-1')?.params,
    ).toEqual({
      brandSlug: 'moonrise',
      orgSlug: 'acme',
      projectId: 'project-1',
    });
  });

  it('no longer resolves the retired Playground job route', () => {
    expect(
      resolveWorkspaceShellRoute('/acme/moonrise/playground/job-1'),
    ).toBeNull();
  });

  it('nests agent detail under Team', () => {
    expect(
      resolveWorkspaceShellRoute('/acme/moonrise/automation/agents/agent-1')
        ?.breadcrumb,
    ).toEqual({
      leafLabel: 'Agent',
      parentHref: '/automation/agents',
      parentLabel: 'Team',
      rootLabel: 'Automation',
    });
  });

  it.each([
    ['/acme/moonrise/automation/workflows/new', 'New Workflow'],
    ['/acme/moonrise/automation/workflows/workflow-1', 'Workflow'],
  ])('links the editor at %s back to Workflows', (pathname, leafLabel) => {
    expect(resolveWorkspaceShellRoute(pathname)?.breadcrumb).toEqual({
      leafLabel,
      parentHref: '/automation/workflows',
      parentLabel: 'Workflows',
      rootHref: '/automation/overview',
      rootLabel: 'Automation',
    });
  });

  it('links a run back to Runs and Automation', () => {
    expect(
      resolveWorkspaceShellRoute('/acme/moonrise/automation/runs/run-1')
        ?.breadcrumb,
    ).toEqual({
      leafLabel: 'Run',
      parentHref: '/automation/runs',
      parentLabel: 'Runs',
      rootHref: '/automation/overview',
      rootLabel: 'Automation',
    });
  });

  it.each([
    [
      '/acme/moonrise/automation/campaigns/cmp-1',
      'Program',
      'Programs',
      '/automation/campaigns',
    ],
    [
      '/acme/moonrise/automation/content-runs/run-1',
      'Content Run',
      'Content Runs',
      '/automation/content-runs',
    ],
    [
      '/acme/moonrise/messages/outreach/seq-1',
      'Outreach sequence',
      'Outreach sequences',
      '/messages/outreach',
    ],
    [
      '/acme/moonrise/discovery/trends/trend-1',
      'Trend Detail',
      'Trends',
      '/discovery/trends',
    ],
    [
      '/acme/moonrise/discovery/news/feeds',
      'RSS feeds',
      'News',
      '/discovery/news',
    ],
    ['/acme/moonrise/storyboard/run-1', 'Run', 'Runs', '/storyboard'],
    [
      '/acme/moonrise/analytics/accounts/acc-1',
      'Account',
      'Accounts',
      '/analytics/accounts',
    ],
    [
      '/acme/~/analytics/accounts/acc-1',
      'Account',
      'Accounts',
      '/analytics/accounts',
    ],
    [
      '/acme/moonrise/workspace/tasks/GEN-1',
      'Task',
      'Tasks',
      '/workspace/tasks',
    ],
    ['/acme/~/workspace/tasks/GEN-1', 'Task', 'Tasks', '/workspace/tasks'],
    ['/acme/moonrise/editor/project-1', 'Project', 'Projects', '/editor'],
    ['/acme/moonrise/turbo/project-1', 'Project', 'Projects', '/turbo'],
    ['/acme/moonrise/clipper/project-1', 'Project', 'Projects', '/clipper'],
    ['/acme/moonrise/motion/project-1', 'Project', 'Projects', '/motion'],
    [
      '/acme/moonrise/analytics/brands/brand-1',
      'Brand Details',
      'Brands',
      '/analytics/brands',
    ],
    [
      '/acme/moonrise/analytics/brands/brand-1/platforms/youtube',
      'Youtube',
      'Brand Details',
      '/analytics/brands/brand-1',
    ],
    [
      '/admin/customers/brands/brand-1',
      'Brand Details',
      'Brands',
      '/admin/customers/brands',
    ],
    [
      '/admin/customers/brands/brand-1/platforms/youtube',
      'Youtube',
      'Brand Details',
      '/admin/customers/brands/brand-1',
    ],
    [
      '/admin/automation/models/model-1',
      'Model Details',
      'Models',
      '/admin/automation/models',
    ],
  ])('links %s (%s) back to %s', (path, leafLabel, parentLabel, parentHref) => {
    expect(resolveWorkspaceShellRoute(path)?.breadcrumb).toMatchObject({
      leafLabel,
      parentHref,
      parentLabel,
    });
  });

  it('links an automation library type back to the overview', () => {
    expect(
      resolveWorkspaceShellRoute('/acme/moonrise/automation/library/images')
        ?.breadcrumb,
    ).toEqual({
      leafLabel: 'Images',
      rootHref: '/automation/overview',
      rootLabel: 'Automation',
    });
  });

  it('keeps Publish Campaigns nested under Publishing', () => {
    expect(
      resolveWorkspaceShellRoute('/acme/moonrise/publishing/campaigns/cmp-1')
        ?.breadcrumb,
    ).toEqual({
      leafLabel: 'Campaign',
      parentHref: '/publishing/campaigns',
      parentLabel: 'Campaigns',
      rootLabel: 'Publishing',
    });
  });

  it('keeps the content desk breadcrumb nested under Posts for /acme/moonrise/publishing/posts/post-1', () => {
    expect(
      resolveWorkspaceShellRoute('/acme/moonrise/publishing/posts/post-1')
        ?.breadcrumb,
    ).toEqual({
      leafLabel: 'Content',
      parentHref: '/publishing/posts',
      parentLabel: 'Posts',
      rootHref: '/publishing/overview',
      rootLabel: 'Publishing',
    });
  });

  it.each([
    ['/:orgSlug/:brandSlug/library/assets', 'canvas'],
    ['/:orgSlug/:brandSlug/settings/skills', 'canvas'],
    ['/:orgSlug/:brandSlug/settings/knowledge', 'canvas'],
    ['/:orgSlug/:brandSlug/settings/agent/receipts', 'canvas'],
    ['/:orgSlug/:brandSlug/library/imported', 'canvas'],
    ['/:orgSlug/:brandSlug/library/references', 'canvas'],
    ['/:orgSlug/:brandSlug/turbo', 'canvas'],
    ['/:orgSlug/:brandSlug/clipper', 'canvas'],
    ['/:orgSlug/:brandSlug/settings/publishing', 'canvas'],
    ['/:orgSlug/:brandSlug/platforms/:platform', 'canvas'],
    ['/:orgSlug/~/settings/subscription', 'canvas'],
    ['/admin/customers/users', 'canvas'],
  ] as const)('classifies %s as %s', (pattern, mode) => {
    expect(
      resolveWorkspaceShellRoute(materializeRoutePattern(pattern))?.mode,
    ).toBe(mode);
  });

  it('registers bare /:org/:brand as a Workspace landing, not a 404', () => {
    expect(resolveWorkspaceShellRoute('/acme/moonrise')).toMatchObject({
      canonicalUrl: '/:orgSlug/:brandSlug',
      mode: 'canvas',
      productClass: 'control-plane',
      safeFallback: '/:orgSlug/:brandSlug/workspace',
      scope: 'brand',
      surfaceKey: 'workspace-overview',
    });
  });

  it('registers /acme/moonrise/publishing/posts/post-1 as the Publishing control-plane surface, not the artifact editor', () => {
    expect(
      resolveWorkspaceShellRoute('/acme/moonrise/publishing/posts/post-1'),
    ).toMatchObject({
      mode: 'canvas',
      productClass: 'control-plane',
      safeFallback: '/:orgSlug/:brandSlug/publishing/overview',
      surfaceKey: 'publishing',
    });
  });

  it('registers Brand Knowledge under brand settings, not the asset library', () => {
    expect(
      resolveWorkspaceShellRoute('/acme/moonrise/settings/knowledge'),
    ).toMatchObject({
      surfaceKey: 'brand-settings',
    });
    expect(
      resolveWorkspaceShellRoute('/acme/moonrise/library/knowledge'),
    ).toBeNull();
  });

  it('keeps current surfaces and removes deprecated aliases', () => {
    expect(
      resolveWorkspaceShellRoute('/acme/moonrise/automation/autopilot'),
    ).toBeNull();
    expect(
      resolveWorkspaceShellRoute('/acme/moonrise/automation/strategies'),
    ).toBeNull();
    expect(
      resolveWorkspaceShellRoute('/acme/moonrise/automation/configuration'),
    ).toBeNull();
    expect(
      resolveWorkspaceShellRoute('/acme/moonrise/automation/skills'),
    ).toBeNull();
  });

  it('activates the Studio adapter across production surfaces only', () => {
    for (const surface of [
      'clipper',
      'storyboard',
      'turbo',
      'turbo/project-1',
    ]) {
      expect(
        resolveWorkspaceShellRoute(`/acme/moonrise/${surface}`),
      ).toMatchObject({
        adapter: { key: 'studio-specialized', status: 'ready' },
        mode: 'canvas',
      });
    }

    for (const retired of ['image', 'video', 'avatar', 'music']) {
      expect(
        resolveWorkspaceShellRoute(`/acme/moonrise/studio/${retired}`),
      ).toBeNull();
      expect(
        resolveWorkspaceShellRoute(`/acme/moonrise/studio/${retired}/asset-1`),
      ).toBeNull();
    }
  });

  it('resolves the Editor surface in brand and organization scope', () => {
    expect(resolveWorkspaceShellRoute('/acme/moonrise/editor')).toMatchObject({
      mode: 'canvas',
      surfaceKey: 'studio-editor',
    });
    expect(
      resolveWorkspaceShellRoute('/acme/moonrise/editor/project-1'),
    ).toMatchObject({ mode: 'canvas', surfaceKey: 'studio-editor' });
    expect(resolveWorkspaceShellRoute('/acme/~/editor')).toMatchObject({
      scope: 'organization',
      surfaceKey: 'studio-editor',
    });
  });

  it('no longer resolves the Editor under the retired /studio prefix', () => {
    expect(
      resolveWorkspaceShellRoute('/acme/moonrise/studio/editor'),
    ).toBeNull();
    expect(
      resolveWorkspaceShellRoute('/acme/moonrise/studio/editor/new'),
    ).toBeNull();
    expect(resolveWorkspaceShellRoute('/acme/~/studio/editor')).toBeNull();
  });

  it('keeps contextual Remix as an action deep-link (Discovery + Publishing switcher)', () => {
    expect(
      resolveWorkspaceShellRoute('/acme/moonrise/publishing/remix'),
    ).toMatchObject({
      productClass: 'contextual-action',
      surfaceKey: 'publishing',
      switcherItems: ['discovery', 'publishing'],
    });
  });

  it('preserves visual-data and control-plane families from route retirement', () => {
    expect(
      resolveWorkspaceShellRoute('/acme/moonrise/discovery/ads'),
    ).toMatchObject({ productClass: 'visual-data' });
    expect(
      resolveWorkspaceShellRoute('/acme/moonrise/discovery/trends'),
    ).toMatchObject({ productClass: 'visual-data' });
    expect(
      resolveWorkspaceShellRoute('/acme/moonrise/analytics/trends'),
    ).toBeNull();
    expect(
      resolveWorkspaceShellRoute('/admin/overview/business'),
    ).toMatchObject({ productClass: 'visual-data' });

    for (const pathname of [
      '/acme/moonrise/library/assets?type=image',
      '/acme/moonrise/publishing/campaigns',
      '/acme/moonrise/publishing/posts',
      '/acme/~/publishing/posts',
      '/acme/moonrise/automation/runs/run-1',
      '/acme/moonrise/settings/publishing',
      '/acme/moonrise/settings/usage',
      '/acme/moonrise/settings/profile',
      '/acme/~/settings/usage',
      '/acme/~/settings/subscription',
      '/admin/overview',
      '/admin/overview/activities',
    ]) {
      expect(resolveWorkspaceShellRoute(pathname)).toMatchObject({
        productClass: 'control-plane',
      });
    }
  });

  it('keeps evidence-gated candidates out of the removable class', () => {
    expect(
      PROTECTED_ROUTE_INVENTORY.filter(
        (route) => route.productClass === 'removable',
      ),
    ).toEqual([]);
    expect(
      resolveWorkspaceShellRoute('/acme/moonrise/studio/image'),
    ).toBeNull();
    expect(
      resolveWorkspaceShellRoute('/acme/moonrise/automation/autopilot'),
    ).toBeNull();
    expect(
      resolveWorkspaceShellRoute('/acme/moonrise/automation/strategies'),
    ).toBeNull();
    expect(
      resolveWorkspaceShellRoute('/acme/moonrise/automation/configuration'),
    ).toBeNull();
    expect(resolveWorkspaceShellRoute('/acme/~/write')).toBeNull();
    expect(resolveWorkspaceShellRoute('/acme/~/compose')).toBeNull();
    expect(
      resolveWorkspaceShellRoute('/acme/moonrise/compose/article'),
    ).toBeNull();
    expect(
      PROTECTED_ROUTE_INVENTORY.some(
        (route) =>
          route.canonicalUrl === '/:orgSlug/:brandSlug/publishing/composer',
      ),
    ).toBe(false);
  });

  it('registers organization and brand Workspace overviews independently', () => {
    expect(
      resolveWorkspaceShellRoute('/acme/~/workspace/overview'),
    ).toMatchObject({
      adapter: {
        key: 'organization-workspace-overview',
        status: 'embedded',
      },
      safeFallback: '/:orgSlug/~/workspace/overview',
      scope: 'organization',
      surfaceKey: 'organization-overview',
    });
    expect(
      resolveWorkspaceShellRoute('/acme/~/workspace/overview'),
    ).toMatchObject({
      adapter: {
        key: 'organization-workspace-overview',
        status: 'embedded',
      },
      safeFallback: '/:orgSlug/~/workspace/overview',
      scope: 'organization',
      surfaceKey: 'organization-overview',
    });
    expect(
      resolveWorkspaceShellRoute('/acme/~/workspace/activity'),
    ).toMatchObject({
      scope: 'organization',
      surfaceKey: 'workspace',
    });
    expect(
      resolveWorkspaceShellRoute('/acme/moonrise/workspace'),
    ).toMatchObject({
      adapter: {
        key: 'brand-workspace-overview',
        status: 'embedded',
      },
      safeFallback: '/:orgSlug/:brandSlug/workspace',
      scope: 'brand',
      surfaceKey: 'workspace-overview',
    });
    expect(
      resolveWorkspaceShellRoute('/acme/~/analytics')?.adapter.status,
    ).toBe('placeholder');
    expect(
      resolveWorkspaceShellRoute('/acme/moonrise/workspace/inbox')?.adapter
        .status,
    ).toBe('placeholder');
  });

  it.each([
    '/acme/~/library/assets?shelf=approved',
    '/acme/~/publishing/posts/post-1',
  ])('registers the organization collection surface %s', (pathname) => {
    expect(resolveWorkspaceShellRoute(pathname)).toMatchObject({
      scope: 'organization',
    });
  });

  it('registers the creator support resolver and organization support page', () => {
    expect(resolveWorkspaceShellRoute('/support/ada')).toMatchObject({
      accessPolicy: 'authenticated',
      canonicalUrl: '/support/:handle',
      scope: 'personal',
      surfaceKey: 'creator-support-resolver',
    });
    expect(resolveWorkspaceShellRoute('/acme/~/support/ada')).toMatchObject({
      accessPolicy: 'organization-member',
      canonicalUrl: '/:orgSlug/~/support/:handle',
      scope: 'organization',
      surfaceKey: 'creator-support',
    });
  });

  it('has no Connectors pages: Connectors is a modal over the conversation', () => {
    expect(
      resolveWorkspaceShellRoute('/acme/moonrise/connectors/webhooks'),
    ).toBeNull();
    expect(
      resolveWorkspaceShellRoute('/acme/~/connectors/providers'),
    ).toBeNull();
  });

  it('registers the social account connect page', () => {
    expect(resolveWorkspaceShellRoute('/acme/~/connect/social')).toMatchObject({
      accessPolicy: 'organization-member',
      canonicalUrl: '/:orgSlug/~/connect/social',
      safeFallback: '/:orgSlug/~/connect/social',
      scope: 'organization',
      surfaceKey: 'connect-social',
    });
  });

  it('does not treat reserved application prefixes as scoped routes', () => {
    expect(resolveWorkspaceShellRoute('/settings/~/overview')).toBeNull();
    expect(
      resolveWorkspaceShellRoute('/settings/example/publishing'),
    ).toBeNull();
    expect(resolveWorkspaceShellRoute('/admin/~/overview')).toBeNull();
    expect(resolveWorkspaceShellRoute('/admin/example/publishing')).toBeNull();
  });

  it('interpolates a safe fallback without widening scope', () => {
    const route = resolveWorkspaceShellRoute(
      '/acme/moonrise/analytics/brands/brand-1',
    );

    expect(route).not.toBeNull();
    if (!route) {
      throw new Error('Expected analytics detail route to be registered.');
    }
    expect(resolveWorkspaceShellSafeFallback(route)).toBe(
      '/acme/moonrise/analytics',
    );
  });

  it('registers Messages as embedded with its canonical route as fallback', () => {
    const route = resolveWorkspaceShellRoute('/acme/moonrise/messages');

    expect(route).toMatchObject({
      adapter: { status: 'embedded' },
      canonicalUrl: '/:orgSlug/:brandSlug/messages',
      safeFallback: '/:orgSlug/:brandSlug/messages',
      surfaceKey: 'messages',
    });
    expect(route && resolveWorkspaceShellSafeFallback(route)).toBe(
      '/acme/moonrise/messages',
    );
  });

  it('registers organization-scoped Messages as an embedded surface', () => {
    const route = resolveWorkspaceShellRoute('/acme/~/messages');

    expect(route).toMatchObject({
      adapter: { key: 'messages', status: 'embedded' },
      canonicalUrl: '/:orgSlug/~/messages',
      safeFallback: '/:orgSlug/~/messages',
      scope: 'organization',
      surfaceKey: 'messages',
    });
    expect(route && resolveWorkspaceShellSafeFallback(route)).toBe(
      '/acme/~/messages',
    );
  });

  it('registers the journey as a management canvas', () => {
    expect(resolveWorkspaceShellRoute('/acme/~/agent/journey')).toMatchObject({
      mode: 'canvas',
      productClass: 'control-plane',
      surfaceKey: 'agent-journey',
      telemetryClass: 'management',
    });
  });

  it('does not publish brand-only Messages destinations at org scope', () => {
    expect(resolveWorkspaceShellRoute('/acme/~/messages/outreach')).toBeNull();
    expect(resolveWorkspaceShellRoute('/acme/~/messages/replies')).toBeNull();
    expect(
      resolveWorkspaceShellRoute('/acme/~/messages/reply-drip'),
    ).toBeNull();
    expect(
      resolveWorkspaceShellRoute('/acme/moonrise/messages/outreach'),
    ).not.toBeNull();
  });

  it('registers organization-scoped Discovery as an embedded surface', () => {
    const route = resolveWorkspaceShellRoute('/acme/~/discovery/feed');

    expect(route).toMatchObject({
      adapter: { key: 'discovery', status: 'embedded' },
      canonicalUrl: '/:orgSlug/~/discovery/feed',
      safeFallback: '/:orgSlug/~/discovery/feed',
      scope: 'organization',
      surfaceKey: 'discovery',
    });
    expect(route && resolveWorkspaceShellSafeFallback(route)).toBe(
      '/acme/~/discovery/feed',
    );
  });

  it('marks Analytics canvases ready for the product-owned adapter', () => {
    expect(
      resolveWorkspaceShellRoute('/acme/moonrise/analytics/posts')?.adapter,
    ).toEqual({ key: 'analytics', status: 'ready' });
  });

  it('registers Discovery as an embedded adapter with its canonical fallback', () => {
    const route = resolveWorkspaceShellRoute('/acme/moonrise/discovery/ads');

    expect(route).toMatchObject({
      adapter: { key: 'discovery', status: 'embedded' },
      mode: 'canvas',
      safeFallback: '/:orgSlug/:brandSlug/discovery/feed',
      surfaceKey: 'discovery',
    });
    expect(route && resolveWorkspaceShellSafeFallback(route)).toBe(
      '/acme/moonrise/discovery/feed',
    );
  });

  it('keeps notifications and trusted overlays explicit', () => {
    expect(
      getWorkspaceShellOverlayRegistration('library-picker'),
    ).toMatchObject({
      adapter: { key: 'library-picker', status: 'ready' },
      presentation: { title: 'Choose from Library' },
      telemetryClass: 'library_picker',
    });
    expect(getWorkspaceShellOverlayRegistration('notifications')).toMatchObject(
      {
        allowedShellModes: ['overlay'],
        canonicalUrl: null,
        kind: 'overlay',
        presentation: { title: 'Notifications' },
      },
    );
    expect(
      getWorkspaceShellOverlayRegistration('workflow-picker'),
    ).toMatchObject({
      presentation: { title: 'Choose a workflow' },
      telemetryClass: 'workflow_picker',
    });
  });

  it('is immutable and rejects untrusted registry keys', () => {
    expect(Object.isFrozen(PROTECTED_ROUTE_INVENTORY)).toBe(true);
    expect(Object.isFrozen(PROTECTED_ROUTE_INVENTORY[0])).toBe(true);
    expect(Object.isFrozen(PROTECTED_ROUTE_INVENTORY[0]?.adapter)).toBe(true);
    expect(Object.isFrozen(PROTECTED_ROUTE_INVENTORY[0]?.breadcrumb)).toBe(
      true,
    );
    expect(
      Reflect.set(PROTECTED_ROUTE_INVENTORY, 0, {
        key: 'model-produced-surface',
      }),
    ).toBe(false);
    expect(
      getWorkspaceShellOverlayRegistration('model-produced-surface'),
    ).toBeNull();
    expect(
      resolveWorkspaceShellRoute('https://untrusted.example/canvas'),
    ).toBeNull();
  });
});
