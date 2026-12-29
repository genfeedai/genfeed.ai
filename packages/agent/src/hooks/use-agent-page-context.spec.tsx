import {
  PLAN_TODAYS_TWEETS_LABEL,
  PLAN_TODAYS_TWEETS_PROMPT,
} from '@genfeedai/agent/constants/agent-quick-prompts.constant';
import { useAgentPageContext } from '@genfeedai/agent/hooks/use-agent-page-context';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import { MemberRole } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { PageHelpContent } from '@genfeedai/props/ui/layout/page-help.props';
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const pathnameRef = { current: '/' };
const searchParamsRef = { current: new URLSearchParams() };
const brandRef: { current: { agentConfig?: unknown } | null } = {
  current: null,
};

vi.mock('next/navigation', () => ({
  usePathname: () => pathnameRef.current,
  useSearchParams: () => searchParamsRef.current,
}));

vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ selectedBrand: brandRef.current }),
}));

function renderAt(
  href: string,
  role?: MemberRole,
  pageHelp?: PageHelpContent | null,
) {
  const [pathname = '/', query = ''] = href.split('?');
  pathnameRef.current = pathname;
  searchParamsRef.current = new URLSearchParams(query);
  return renderHook(() => useAgentPageContext(role, pageHelp));
}

describe('useAgentPageContext', () => {
  beforeEach(() => {
    brandRef.current = null;
    useAgentChatStore.setState({ pageContext: null });
  });

  it.each([
    ['/acme/main/library/assets?type=image', 'Ask about your images...'],
    [
      '/acme/main/library/assets?type=video&folder=f1',
      'Ask about your videos...',
    ],
  ])('reads the Library type filter on %s', (href, placeholder) => {
    const { result } = renderAt(href);

    expect(result.current.placeholder).toBe(placeholder);
  });

  it.each([
    '/acme/main/analytics',
    '/acme/main/library/assets?type=image',
    '/acme/main/studio/clipper',
    '/org/brand/definitely-not-a-route',
  ])('gives every suggestion on %s a cover', (href) => {
    const { result } = renderAt(href);

    expect(result.current.suggestedActions.length).toBeGreaterThan(0);
    for (const action of result.current.suggestedActions) {
      expect(action.thumbnailUrl).toMatch(
        /\/assets\/starters\/agent\/[a-z-]+\.webp$/,
      );
    }
  });

  it('falls back to the default context for an unmapped route', () => {
    const { result } = renderAt('/org/brand/definitely-not-a-route');

    expect(result.current.placeholder).toBe('Ask me anything...');
    expect(result.current.suggestedActions).toHaveLength(3);
  });

  it('publishes separate icon-backed Library actions for the sidebar', () => {
    renderAt('/acme/main/library/assets', MemberRole.CREATOR);
    const context = useAgentChatStore.getState().pageContext;
    expect(
      context?.dockSuggestedActions?.map((action) => action.label),
    ).toEqual([
      'Find an asset',
      'Organize library',
      'Draft a post',
      'Review recent assets',
    ]);
    expect(context?.dockSuggestedActions?.every((action) => action.icon)).toBe(
      true,
    );
  });

  it('filters sidebar Library creation commands for a read-only member', () => {
    renderAt('/acme/main/library/assets', MemberRole.USER);
    const context = useAgentChatStore.getState().pageContext;
    expect(context?.memberRole).toBe(MemberRole.USER);
    expect(
      context?.dockSuggestedActions?.map((action) => action.label),
    ).toEqual(['Find an asset', 'Review recent assets']);
  });

  describe('page help', () => {
    const help: PageHelpContent = {
      body: 'Browse and organize every image and video you have made.',
      title: 'Library',
    };

    it('leads the suggestions with a pinned "About this page" action grounded in the route help', () => {
      const route = `/acme/main${APP_ROUTES.LIBRARY.IMAGES}`;
      const withoutHelp = renderAt(route).result.current.suggestedActions;
      const { result } = renderAt(route, undefined, help);

      const [first, ...rest] = result.current.suggestedActions;
      expect(first?.label).toBe('About this page');
      expect(first?.isPinned).toBe(true);
      expect(first?.prompt).toContain('"Library"');
      expect(first?.prompt).toContain(help.body);
      expect(rest).toEqual(withoutHelp);
      expect(withoutHelp.length).toBeGreaterThan(0);
    });

    it('publishes the help action into the chat store with the route suggestions', () => {
      renderAt(`/acme/main${APP_ROUTES.LIBRARY.IMAGES}`, undefined, help);

      expect(
        useAgentChatStore.getState().pageContext?.suggestedActions[0]?.label,
      ).toBe('About this page');
    });

    it('adds no help action when the route has no help copy', () => {
      const { result } = renderAt(
        `/acme/main${APP_ROUTES.LIBRARY.IMAGES}`,
        undefined,
        null,
      );

      expect(
        result.current.suggestedActions.map((action) => action.label),
      ).not.toContain('About this page');
      expect(result.current.suggestedActions).toHaveLength(3);
    });
  });

  it('resolves a mapped route after stripping the org and brand segments', () => {
    const { result } = renderAt(`/acme/main${APP_ROUTES.ANALYTICS.ROOT}`);

    expect(result.current.placeholder).toBe('Ask about your analytics...');
  });

  it('resolves a tilde personal-scope path the same way', () => {
    const { result } = renderAt(`/acme/~${APP_ROUTES.ANALYTICS.ROOT}`);

    expect(result.current.placeholder).toBe('Ask about your analytics...');
  });

  it('leaves short paths unnormalized', () => {
    const { result } = renderAt(APP_ROUTES.ANALYTICS.ROOT);

    expect(result.current.placeholder).toBe('Ask about your analytics...');
  });

  it('prefers the longest matching route prefix', () => {
    const insights = renderAt(`/acme/main${APP_ROUTES.ANALYTICS.INSIGHTS}`);

    expect(insights.result.current.placeholder).toBe(
      'Ask about your AI insights...',
    );
  });

  it('matches by prefix for nested detail routes', () => {
    const { result } = renderAt(
      `/acme/main${APP_ROUTES.ANALYTICS.ROOT}/some-detail-page`,
    );

    expect(result.current.placeholder).toBe('Ask about your analytics...');
  });

  it('publishes the context into the chat store keyed by the raw pathname', () => {
    const pathname = `/acme/main${APP_ROUTES.ANALYTICS.ROOT}`;
    const { result } = renderAt(pathname);

    const stored = useAgentChatStore.getState().pageContext;

    expect(stored?.route).toBe(pathname);
    expect(stored?.placeholder).toBe(result.current.placeholder);
    expect(stored?.suggestedActions).toEqual(result.current.suggestedActions);
  });

  it('clears its own context from the store on unmount', () => {
    const { unmount } = renderAt(`/acme/main${APP_ROUTES.ANALYTICS.ROOT}`);

    expect(useAgentChatStore.getState().pageContext).not.toBeNull();

    unmount();

    expect(useAgentChatStore.getState().pageContext).toBeNull();
  });

  it('leaves a foreign route context in the store untouched on unmount', () => {
    const { unmount } = renderAt(`/acme/main${APP_ROUTES.ANALYTICS.ROOT}`);

    useAgentChatStore.setState({
      pageContext: { route: '/somewhere/else', suggestedActions: [] },
    });
    unmount();

    expect(useAgentChatStore.getState().pageContext?.route).toBe(
      '/somewhere/else',
    );
  });

  it('does not overwrite an existing context that carries a draft type', () => {
    const pathname = `/acme/main${APP_ROUTES.ANALYTICS.ROOT}`;
    pathnameRef.current = pathname;
    useAgentChatStore.setState({
      pageContext: {
        draftType: 'post',
        placeholder: 'Keep me',
        route: pathname,
        suggestedActions: [],
      },
    });

    renderHook(() => useAgentPageContext(MemberRole.CREATOR));

    expect(useAgentChatStore.getState().pageContext?.memberRole).toBe(
      MemberRole.CREATOR,
    );
    expect(useAgentChatStore.getState().pageContext?.placeholder).toBe(
      'Keep me',
    );
  });

  it('caps role-filtered fallback actions at three', () => {
    const { result } = renderAt(
      `/acme/main${APP_ROUTES.ANALYTICS.ROOT}`,
      MemberRole.USER,
    );

    expect(result.current.suggestedActions.length).toBeLessThanOrEqual(3);
  });

  it('prefers brand-personalized suggestions over the route defaults', () => {
    brandRef.current = {
      agentConfig: {
        strategy: { topics: ['launch week', 'pricing'] },
        voice: { audience: ['founders'], tone: 'direct' },
      },
    };

    const { result } = renderAt(`/acme/main${APP_ROUTES.ANALYTICS.ROOT}`);
    const labels = result.current.suggestedActions.map((a) => a.label);

    expect(labels).toEqual([
      'Analyze launch week',
      'Grow pricing',
      'Remix launch week',
    ]);
    // The placeholder still comes from the route map.
    expect(result.current.placeholder).toBe('Ask about your analytics...');
  });

  it('falls back to route defaults when the brand config yields no topics', () => {
    brandRef.current = { agentConfig: { voice: { tone: 'direct' } } };

    const { result } = renderAt(`/acme/main${APP_ROUTES.ANALYTICS.ROOT}`);
    const labels = result.current.suggestedActions.map((a) => a.label);

    expect(labels).toContain('Compare');
  });

  it('keeps the plain Posts desk off the calendar context', () => {
    const { result } = renderAt(`/acme/main${APP_ROUTES.PUBLISHING.POSTS}`);

    expect(result.current.placeholder).not.toBe('Ask about your calendar...');
  });

  it('resolves the publishing calendar route to the calendar context', () => {
    const { result } = renderAt(`/acme/main${APP_ROUTES.PUBLISHING.CALENDAR}`);

    expect(result.current.placeholder).toBe('Ask about your calendar...');
    expect(result.current.suggestedActions.map((a) => a.label)).toEqual([
      PLAN_TODAYS_TWEETS_LABEL,
      'Fill gaps',
      'Plan',
    ]);
  });

  it.each([
    ['the default context', '/acme/main/definitely-not-a-route'],
    ['the agent page', `/acme/main${APP_ROUTES.AGENT.ROOT}`],
    ['publishing', `/acme/main${APP_ROUTES.PUBLISHING.ROOT}`],
    ['the post editor', `/acme/main${APP_ROUTES.PUBLISHING.POSTS}/post-1`],
    ['the calendar', `/acme/main${APP_ROUTES.PUBLISHING.CALENDAR}`],
  ])('offers the plan-today chip on %s', (_surface, pathname) => {
    const { result } = renderAt(pathname);

    expect(result.current.suggestedActions).toContainEqual(
      expect.objectContaining({
        label: PLAN_TODAYS_TWEETS_LABEL,
        prompt: PLAN_TODAYS_TWEETS_PROMPT,
      }),
    );
  });

  it('keeps the pinned plan-today chip ahead of brand-personalized suggestions', () => {
    brandRef.current = {
      agentConfig: {
        strategy: { topics: ['launch week', 'pricing'] },
        voice: { audience: ['founders'], tone: 'direct' },
      },
    };

    const { result } = renderAt(
      `/acme/main${APP_ROUTES.PUBLISHING.POSTS}/post-1`,
    );
    const labels = result.current.suggestedActions.map((a) => a.label);

    expect(labels).toHaveLength(3);
    expect(labels[0]).toBe(PLAN_TODAYS_TWEETS_LABEL);
    expect(labels.slice(1)).toEqual([
      'Review brand fit',
      'Improve launch week',
    ]);
  });
});
