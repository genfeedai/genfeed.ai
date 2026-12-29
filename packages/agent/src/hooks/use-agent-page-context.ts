import {
  PLAN_TODAYS_TWEETS_LABEL,
  PLAN_TODAYS_TWEETS_PROMPT,
} from '@genfeedai/agent/constants/agent-quick-prompts.constant';
import type { SuggestedAction } from '@genfeedai/agent/models/agent-suggested-action.model';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import { createLibraryDockSuggestions } from '@genfeedai/agent/utils/agent-dock-suggestions.util';
import { resolveBrandSurfaceSuggestions } from '@genfeedai/agent/utils/agent-surface-suggestions.util';
import { filterActionsByRole } from '@genfeedai/agent/utils/filter-actions-by-role';
import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import type { MemberRole } from '@genfeedai/contracts';
import {
  APP_ROUTE_PREFIXES,
  APP_ROUTES,
  STUDIO_APP_ROUTE_PREFIXES,
} from '@genfeedai/contracts/constants';
import { starterThumbnail } from '@genfeedai/helpers/media/starter/starter-thumbnail.helper';
import type { PageHelpContent } from '@genfeedai/props/ui/layout/page-help.props';
import {
  Calendar,
  ChartColumn,
  CircleHelp,
  ClipboardCheck,
  FileText,
  Film,
  FolderOpen,
  Image,
  Paintbrush,
  Pause,
  Rocket,
  Search,
  Send,
  Settings,
  Sparkles,
  SquarePen,
  Trophy,
  Users,
  Wrench,
} from 'lucide-react';
import { usePathname, useSearchParams } from 'next/navigation';
import { createElement, useEffect, useMemo } from 'react';

interface PageContextConfig {
  suggestedActions: SuggestedAction[];
  dockSuggestedActions?: SuggestedAction[];
  placeholder: string;
}

/** What a route offers by default. The type makes a cover mandatory. */
interface RouteContextConfig extends PageContextConfig {
  suggestedActions: (SuggestedAction & { thumbnailUrl: string })[];
}

// Pinned so a brand with personalized suggestions still gets the one-click
// "plan today" shortcut on the surfaces where it is offered.
function createPlanTodaysTweetsAction(iconClassName: string) {
  return {
    icon: createElement(Send, { className: iconClassName }),
    isPinned: true,
    label: PLAN_TODAYS_TWEETS_LABEL,
    prompt: PLAN_TODAYS_TWEETS_PROMPT,
    thumbnailUrl: starterThumbnail('agent', 'ideas'),
  } satisfies SuggestedAction;
}

// "About this page" lives in the agent, not the topbar: the route's help copy
// grounds the prompt, and the agent (which also sees the route and visible
// page context) explains the page and proposes next steps instead of
// reciting a static blurb.
function createPageHelpAction(help: PageHelpContent): SuggestedAction {
  return {
    icon: createElement(CircleHelp, { className: 'size-5 text-foreground/50' }),
    id: 'page-help',
    isPinned: true,
    label: 'About this page',
    prompt: `Explain this page to me: "${help.title}". ${help.body} Tell me what I can do here and suggest the single best next step for my brand, then offer to do it.`,
    thumbnailUrl: starterThumbnail('agent', 'page-help'),
  };
}

// Every former Studio app (`/turbo`, `/storyboard`, ...) shares one context.
const STUDIO_PAGE_CONTEXT: RouteContextConfig = {
  placeholder: 'Ask about this asset...',
  suggestedActions: [
    {
      icon: createElement(Sparkles, {
        className: 'size-5 text-foreground/50',
      }),
      label: 'Next step',
      prompt:
        'Summarize the best next step for the asset I am viewing right now.',
      thumbnailUrl: starterThumbnail('agent', 'next-step'),
    },
    {
      icon: createElement(Paintbrush, {
        className: 'size-5 text-foreground/50',
      }),
      label: 'Variations',
      prompt: 'Suggest variations or remixes I should try for this asset.',
      thumbnailUrl: starterThumbnail('agent', 'variations'),
    },
  ],
};

const ROUTE_CONTEXT_MAP: Record<string, RouteContextConfig> = {
  [APP_ROUTES.ANALYTICS.ROOT]: {
    placeholder: 'Ask about your analytics...',
    suggestedActions: [
      {
        icon: createElement(ChartColumn, {
          className: 'size-5 text-foreground/50',
        }),
        label: 'Compare',
        prompt: 'Compare my content performance across platforms',
        thumbnailUrl: starterThumbnail('agent', 'compare'),
      },
      {
        icon: createElement(Trophy, { className: 'size-5 text-foreground/50' }),
        label: 'Top posts',
        prompt: 'What was my best performing content this month?',
        thumbnailUrl: starterThumbnail('agent', 'top-posts'),
      },
      {
        icon: createElement(Rocket, { className: 'size-5 text-foreground/50' }),
        label: 'Growth',
        prompt: 'Give me growth tips based on my analytics data',
        thumbnailUrl: starterThumbnail('agent', 'growth'),
      },
    ],
  },
  [APP_ROUTES.ANALYTICS.INSIGHTS]: {
    placeholder: 'Ask about your AI insights...',
    suggestedActions: [
      {
        icon: createElement(ChartColumn, {
          className: 'size-5 text-foreground/50',
        }),
        label: 'Summarize',
        prompt:
          'Summarize my AI insights and tell me the highest-priority next step.',
        thumbnailUrl: starterThumbnail('agent', 'summary'),
      },
      {
        icon: createElement(Rocket, { className: 'size-5 text-foreground/50' }),
        label: 'Repeat',
        prompt:
          'Based on my current insight suggestions, what should I repeat or remix next?',
        thumbnailUrl: starterThumbnail('agent', 'remix'),
      },
    ],
  },
  [APP_ROUTES.ANALYTICS.PERFORMANCE_LAB]: {
    placeholder: 'Ask about winning patterns...',
    suggestedActions: [
      {
        icon: createElement(Sparkles, {
          className: 'size-5 text-foreground/50',
        }),
        label: 'Patterns',
        prompt:
          'Show me the strongest creative patterns and explain how I should reuse them.',
        thumbnailUrl: starterThumbnail('agent', 'patterns'),
      },
      {
        icon: createElement(SquarePen, {
          className: 'size-5 text-foreground/50',
        }),
        label: 'Remix',
        prompt:
          'Take the best-performing pattern here and suggest a fresh remix for my next asset.',
        thumbnailUrl: starterThumbnail('agent', 'remix'),
      },
    ],
  },
  '/articles': {
    placeholder: 'Ask about your articles...',
    suggestedActions: [
      {
        icon: createElement(FileText, {
          className: 'size-5 text-foreground/50',
        }),
        label: 'Write',
        prompt: 'Help me write a new long-form article',
        thumbnailUrl: starterThumbnail('agent', 'write'),
      },
      {
        icon: createElement(SquarePen, {
          className: 'size-5 text-foreground/50',
        }),
        label: 'Edit',
        prompt: 'Help me edit and polish my latest article draft',
        thumbnailUrl: starterThumbnail('agent', 'edit'),
      },
    ],
  },
  [APP_ROUTES.AUTOMATION.ROOT]: {
    placeholder: 'Ask about automations...',
    suggestedActions: [
      {
        icon: createElement(Wrench, { className: 'size-5 text-foreground/50' }),
        label: 'Create',
        prompt: 'Help me create a new automation workflow',
        thumbnailUrl: starterThumbnail('agent', 'workflow'),
      },
      {
        icon: createElement(Pause, { className: 'size-5 text-foreground/50' }),
        label: 'Pause',
        prompt: 'Pause my current running programs',
        thumbnailUrl: starterThumbnail('agent', 'pause'),
      },
      {
        icon: createElement(Sparkles, {
          className: 'size-5 text-foreground/50',
        }),
        label: 'Status',
        prompt: 'Show me the status of all my automated bots',
        thumbnailUrl: starterThumbnail('agent', 'status'),
      },
    ],
  },
  [APP_ROUTES.PUBLISHING.CALENDAR]: {
    placeholder: 'Ask about your calendar...',
    suggestedActions: [
      createPlanTodaysTweetsAction('size-5 text-foreground/50'),
      {
        icon: createElement(Calendar, {
          className: 'size-5 text-foreground/50',
        }),
        label: 'Fill gaps',
        prompt:
          'Find gaps in my content schedule and suggest posts to fill them',
        thumbnailUrl: starterThumbnail('agent', 'fill-gaps'),
      },
      {
        icon: createElement(Calendar, {
          className: 'size-5 text-foreground/50',
        }),
        label: 'Plan',
        prompt: 'Plan my content schedule for next week',
        thumbnailUrl: starterThumbnail('agent', 'plan-week'),
      },
      {
        icon: createElement(Calendar, {
          className: 'size-5 text-foreground/50',
        }),
        label: 'Reschedule',
        prompt: 'Help me reorganize my posting schedule for better engagement',
        thumbnailUrl: starterThumbnail('agent', 'reschedule'),
      },
    ],
  },
  [APP_ROUTES.AGENT.ROOT]: {
    placeholder: 'Ask me anything...',
    suggestedActions: [
      {
        icon: createElement(Calendar, { className: 'size-5 text-info' }),
        label: 'Generate posts for this week',
        prompt: 'Generate 20 posts for this week across my connected platforms',
        thumbnailUrl: starterThumbnail('agent', 'create-posts'),
      },
      createPlanTodaysTweetsAction('size-5 text-info'),
      {
        icon: createElement(ClipboardCheck, {
          className: 'size-5 text-primary',
        }),
        label: 'Review pending content',
        prompt: "Show me what's waiting for review",
        thumbnailUrl: starterThumbnail('agent', 'review'),
      },
      {
        icon: createElement(ChartColumn, {
          className: 'size-5 text-success',
        }),
        label: "Check this week's analytics",
        prompt: 'How did my content perform this week? Show me the analytics',
        thumbnailUrl: starterThumbnail('agent', 'growth'),
      },
      {
        icon: createElement(Image, { className: 'size-5 text-foreground/50' }),
        label: 'Create',
        prompt: 'Generate a professional lifestyle photo for Instagram',
        thumbnailUrl: starterThumbnail('agent', 'image'),
        visibleTo: ['owner', 'admin', 'creator'] as MemberRole[],
      },
      {
        icon: createElement(Film, { className: 'size-5 text-foreground/50' }),
        label: 'Video',
        prompt: 'Help me plan and generate a short brand video.',
        thumbnailUrl: starterThumbnail('agent', 'video'),
        visibleTo: ['owner', 'admin', 'creator'] as MemberRole[],
      },
      {
        icon: createElement(Settings, {
          className: 'size-5 text-foreground/50',
        }),
        label: 'Agents',
        prompt:
          'Help me hire an agent to create recurring content for this brand',
        thumbnailUrl: starterThumbnail('agent', 'hire-agent'),
        visibleTo: ['owner', 'admin'] as MemberRole[],
      },
      {
        icon: createElement(Users, { className: 'size-5 text-foreground/50' }),
        label: 'Team',
        prompt: 'Help me manage team members and permissions',
        thumbnailUrl: starterThumbnail('agent', 'team'),
        visibleTo: ['owner', 'admin'] as MemberRole[],
      },
    ],
  },
  [APP_ROUTES.EDIT.ROOT]: {
    placeholder: 'Ask the co-pilot to improve this draft...',
    suggestedActions: [
      {
        icon: createElement(SquarePen, {
          className: 'size-5 text-foreground/50',
        }),
        label: 'Improve',
        prompt: 'Review the current draft and suggest concrete improvements.',
        thumbnailUrl: starterThumbnail('agent', 'edit'),
      },
      {
        icon: createElement(Sparkles, {
          className: 'size-5 text-foreground/50',
        }),
        label: 'Rewrite',
        prompt: 'Rewrite this draft in a sharper brand voice.',
        thumbnailUrl: starterThumbnail('agent', 'write'),
      },
      {
        icon: createElement(ClipboardCheck, {
          className: 'size-5 text-foreground/50',
        }),
        label: 'Ready?',
        prompt: 'Check whether this draft is ready to publish.',
        thumbnailUrl: starterThumbnail('agent', 'ready-check'),
      },
    ],
  },
  [APP_ROUTE_PREFIXES.LIBRARY]: {
    placeholder: 'Ask about your library...',
    suggestedActions: [
      {
        icon: createElement(Search, { className: 'size-5 text-foreground/50' }),
        label: 'Search',
        prompt: 'Help me find images in my library for a new post',
        thumbnailUrl: starterThumbnail('agent', 'search'),
      },
      {
        icon: createElement(Paintbrush, {
          className: 'size-5 text-foreground/50',
        }),
        label: 'Variations',
        prompt: 'Create variations of my recent images',
        thumbnailUrl: starterThumbnail('agent', 'variations'),
      },
      {
        icon: createElement(FolderOpen, {
          className: 'size-5 text-foreground/50',
        }),
        label: 'Organize',
        prompt: 'Help me organize my media library',
        thumbnailUrl: starterThumbnail('agent', 'organize'),
      },
    ],
  },
  [APP_ROUTES.LIBRARY.IMAGES]: {
    placeholder: 'Ask about your images...',
    suggestedActions: [
      {
        icon: createElement(Image, { className: 'size-5 text-foreground/50' }),
        label: 'Generate',
        prompt: 'Generate a professional lifestyle photo for Instagram',
        thumbnailUrl: starterThumbnail('agent', 'image'),
      },
      {
        icon: createElement(Paintbrush, {
          className: 'size-5 text-foreground/50',
        }),
        label: 'Variations',
        prompt: 'Create variations of my recent images',
        thumbnailUrl: starterThumbnail('agent', 'variations'),
      },
      {
        icon: createElement(Search, { className: 'size-5 text-foreground/50' }),
        label: 'Search',
        prompt: 'Help me find images in my library for a new post',
        thumbnailUrl: starterThumbnail('agent', 'search'),
      },
    ],
  },
  [APP_ROUTES.LIBRARY.VIDEOS]: {
    placeholder: 'Ask about your videos...',
    suggestedActions: [
      {
        icon: createElement(Film, { className: 'size-5 text-foreground/50' }),
        label: 'Create',
        prompt: 'Help me create a new video from my images',
        thumbnailUrl: starterThumbnail('agent', 'video'),
      },
      {
        icon: createElement(Search, { className: 'size-5 text-foreground/50' }),
        label: 'Search',
        prompt: 'Help me find videos in my library',
        thumbnailUrl: starterThumbnail('agent', 'search'),
      },
    ],
  },
  [APP_ROUTES.WORKSPACE.OVERVIEW]: {
    placeholder: 'What would you like to do?',
    suggestedActions: [
      {
        icon: createElement(Calendar, {
          className: 'size-5 text-foreground/50',
        }),
        label: 'Generate',
        prompt: 'Generate 20 posts for this week across my connected platforms',
        thumbnailUrl: starterThumbnail('agent', 'create-posts'),
      },
      {
        icon: createElement(ClipboardCheck, {
          className: 'size-5 text-foreground/50',
        }),
        label: 'Review',
        prompt: "Show me what's waiting for review",
        thumbnailUrl: starterThumbnail('agent', 'review'),
      },
      {
        icon: createElement(ChartColumn, {
          className: 'size-5 text-foreground/50',
        }),
        label: 'Analytics',
        prompt: 'How did my content perform this week? Show me the analytics',
        thumbnailUrl: starterThumbnail('agent', 'growth'),
      },
    ],
  },
  [APP_ROUTES.WORKSPACE.ROOT]: {
    placeholder: 'What would you like to do?',
    suggestedActions: [
      {
        icon: createElement(Calendar, {
          className: 'size-5 text-foreground/50',
        }),
        label: 'Generate',
        prompt: 'Generate 20 posts for this week across my connected platforms',
        thumbnailUrl: starterThumbnail('agent', 'create-posts'),
      },
      {
        icon: createElement(ClipboardCheck, {
          className: 'size-5 text-foreground/50',
        }),
        label: 'Review',
        prompt: "Show me what's waiting for review",
        thumbnailUrl: starterThumbnail('agent', 'review'),
      },
      {
        icon: createElement(ChartColumn, {
          className: 'size-5 text-foreground/50',
        }),
        label: 'Analytics',
        prompt: 'How did my content perform this week? Show me the analytics',
        thumbnailUrl: starterThumbnail('agent', 'growth'),
      },
    ],
  },
  [APP_ROUTES.WORKSPACE.ACTIVITY]: {
    placeholder: 'Ask about recent activity...',
    suggestedActions: [
      {
        icon: createElement(ChartColumn, {
          className: 'size-5 text-foreground/50',
        }),
        label: 'Summary',
        prompt: 'Give me a summary of recent content activity',
        thumbnailUrl: starterThumbnail('agent', 'summary'),
      },
      {
        icon: createElement(Search, { className: 'size-5 text-foreground/50' }),
        label: 'Engage',
        prompt: 'Search for posts I should engage with',
        thumbnailUrl: starterThumbnail('agent', 'engage'),
      },
    ],
  },
  [APP_ROUTES.PUBLISHING.ROOT]: {
    placeholder: 'Ask about your posts...',
    suggestedActions: [
      createPlanTodaysTweetsAction('size-5 text-foreground/50'),
      {
        icon: createElement(Calendar, {
          className: 'size-5 text-foreground/50',
        }),
        label: 'Schedule',
        prompt: 'Help me schedule my pending posts for this week',
        thumbnailUrl: starterThumbnail('agent', 'reschedule'),
      },
      {
        icon: createElement(ClipboardCheck, {
          className: 'size-5 text-foreground/50',
        }),
        label: 'Review',
        prompt: 'Show me all posts in the review queue',
        thumbnailUrl: starterThumbnail('agent', 'review'),
      },
      {
        icon: createElement(SquarePen, {
          className: 'size-5 text-foreground/50',
        }),
        label: 'Captions',
        prompt: 'Write engaging captions for my latest posts',
        thumbnailUrl: starterThumbnail('agent', 'write'),
      },
    ],
  },
  [`${APP_ROUTES.PUBLISHING.ROOT}/`]: {
    placeholder: 'Ask about this post...',
    suggestedActions: [
      createPlanTodaysTweetsAction('size-5 text-foreground/50'),
      {
        icon: createElement(ChartColumn, {
          className: 'size-5 text-foreground/50',
        }),
        label: 'Performance',
        prompt:
          'Review this post and tell me whether I should analyze, remix, or leave it alone.',
        thumbnailUrl: starterThumbnail('agent', 'growth'),
      },
      {
        icon: createElement(SquarePen, {
          className: 'size-5 text-foreground/50',
        }),
        label: 'Remix',
        prompt:
          'Suggest a remix direction for this post based on what usually performs best.',
        thumbnailUrl: starterThumbnail('agent', 'remix'),
      },
    ],
  },
  [APP_ROUTES.PUBLISHING.APPROVALS]: {
    placeholder: 'Ask about content review...',
    suggestedActions: [
      {
        icon: createElement(ClipboardCheck, {
          className: 'size-5 text-foreground/50',
        }),
        label: 'Queue',
        prompt: 'Show me all content waiting for review',
        thumbnailUrl: starterThumbnail('agent', 'review'),
      },
      {
        icon: createElement(Sparkles, {
          className: 'size-5 text-foreground/50',
        }),
        label: 'Approve',
        prompt: 'Review and approve all posts that are ready to publish',
        thumbnailUrl: starterThumbnail('agent', 'ready-check'),
      },
      {
        icon: createElement(SquarePen, {
          className: 'size-5 text-foreground/50',
        }),
        label: 'Captions',
        prompt: 'Improve the captions on my pending review posts',
        thumbnailUrl: starterThumbnail('agent', 'write'),
      },
    ],
  },
  [APP_ROUTES.DISCOVERY.ROOT]: {
    placeholder: 'Ask about trends...',
    suggestedActions: [
      {
        icon: createElement(Rocket, { className: 'size-5 text-foreground/50' }),
        label: 'Trending',
        prompt: 'What topics are trending in my niche right now?',
        thumbnailUrl: starterThumbnail('agent', 'trends'),
      },
      {
        icon: createElement(Sparkles, {
          className: 'size-5 text-foreground/50',
        }),
        label: 'Ideas',
        prompt: 'Suggest content ideas based on current trends',
        thumbnailUrl: starterThumbnail('agent', 'ideas'),
      },
    ],
  },
  [APP_ROUTES.DISCOVERY.ADS]: {
    placeholder: 'Ask about winning ads in your niche...',
    suggestedActions: [
      {
        icon: createElement(Sparkles, {
          className: 'size-5 text-foreground/50',
        }),
        label: 'Top ads',
        prompt:
          'List the best-performing ads in my niche and explain why they work.',
        thumbnailUrl: starterThumbnail('agent', 'ads'),
      },
      {
        icon: createElement(ChartColumn, {
          className: 'size-5 text-foreground/50',
        }),
        label: 'Compare',
        prompt:
          'Compare Meta Ads versus Google Ads winners for my current niche.',
        thumbnailUrl: starterThumbnail('agent', 'compare'),
      },
      {
        icon: createElement(Wrench, { className: 'size-5 text-foreground/50' }),
        label: 'Workflow',
        prompt:
          'Create an ad remix workflow from the strongest winner on this page.',
        thumbnailUrl: starterThumbnail('agent', 'workflow'),
      },
    ],
  },
  ...Object.fromEntries(
    STUDIO_APP_ROUTE_PREFIXES.map((prefix) => [prefix, STUDIO_PAGE_CONTEXT]),
  ),
};

const DEFAULT_CONTEXT: RouteContextConfig = {
  placeholder: 'Ask me anything...',
  suggestedActions: [
    {
      icon: createElement(Calendar, { className: 'size-5 text-info' }),
      label: 'Generate posts for this week',
      prompt: 'Generate 20 posts for this week across my connected platforms',
      thumbnailUrl: starterThumbnail('agent', 'create-posts'),
    },
    createPlanTodaysTweetsAction('size-5 text-info'),
    {
      icon: createElement(ClipboardCheck, {
        className: 'size-5 text-primary',
      }),
      label: 'Review pending content',
      prompt: "Show me what's waiting for review",
      thumbnailUrl: starterThumbnail('agent', 'review'),
    },
    {
      icon: createElement(ChartColumn, {
        className: 'size-5 text-success',
      }),
      label: "Check this week's analytics",
      prompt: 'How did my content perform this week? Show me the analytics',
      thumbnailUrl: starterThumbnail('agent', 'growth'),
    },
  ],
};

// Sort route keys by descending length so /library/assets matches before /library
const SORTED_ROUTE_KEYS = Object.keys(ROUTE_CONTEXT_MAP)
  .filter((route) => !route.includes('?'))
  .sort((a, b) => b.length - a.length);

// Routes that are a filter on a page (`/library/assets?type=image`).
const FILTERED_ROUTE_KEYS = Object.keys(ROUTE_CONTEXT_MAP).filter((route) =>
  route.includes('?'),
);

function matchesFilteredRoute(
  route: string,
  pathname: string,
  search: string,
): boolean {
  const [routePath, routeSearch = ''] = route.split('?');
  if (routePath !== pathname) {
    return false;
  }

  const params = new URLSearchParams(search);
  return Array.from(new URLSearchParams(routeSearch)).every(
    ([key, value]) => params.get(key) === value,
  );
}

function getContextForRoute(pathname: string, search = ''): RouteContextConfig {
  const filteredRoute = FILTERED_ROUTE_KEYS.find((route) =>
    matchesFilteredRoute(route, pathname, search),
  );
  if (filteredRoute) {
    return ROUTE_CONTEXT_MAP[filteredRoute];
  }

  // Exact match first
  if (ROUTE_CONTEXT_MAP[pathname]) {
    return ROUTE_CONTEXT_MAP[pathname];
  }
  // Prefix match — longest route first
  for (const route of SORTED_ROUTE_KEYS) {
    if (pathname.startsWith(route)) {
      return ROUTE_CONTEXT_MAP[route];
    }
  }
  return DEFAULT_CONTEXT;
}

function normalizeAgentContextPathname(rawPathname: string): string {
  const parts = rawPathname.split('/').filter(Boolean);

  if (parts.length >= 3) {
    return parts[1] === '~'
      ? `/${parts.slice(2).join('/')}`
      : `/${parts.slice(2).join('/')}`;
  }

  return rawPathname;
}

/**
 * Reads the current pathname and syncs contextual suggested actions
 * and placeholder text into the agent chat store.
 * Optionally filters actions by user role. When the host resolves route help
 * copy, an "About this page" action leads the suggestions.
 */
export function useAgentPageContext(
  role?: MemberRole,
  pageHelp?: PageHelpContent | null,
): PageContextConfig {
  const pathname = usePathname();
  const search = useSearchParams()?.toString() ?? '';
  const { selectedBrand } = useBrand();
  const setPageContext = useAgentChatStore((s) => s.setPageContext);
  const contextPathname = useMemo(
    () => normalizeAgentContextPathname(pathname),
    [pathname],
  );

  const config = useMemo(() => {
    const base = getContextForRoute(contextPathname, search);
    const personalized = resolveBrandSurfaceSuggestions(
      contextPathname,
      selectedBrand?.agentConfig,
    ).map((suggestion) => ({
      icon:
        suggestion.intent === 'create'
          ? createElement(Sparkles, { className: 'size-5 text-foreground/50' })
          : suggestion.intent === 'plan'
            ? createElement(Calendar, {
                className: 'size-5 text-foreground/50',
              })
            : createElement(ChartColumn, {
                className: 'size-5 text-foreground/50',
              }),
      label: suggestion.label,
      prompt: suggestion.prompt,
    }));
    const routeActions = filterActionsByRole(base.suggestedActions, role);
    const pinned = routeActions.filter((action) => action.isPinned);
    const routeSuggestions = (
      personalized.length > 0 ? [...pinned, ...personalized] : routeActions
    ).slice(0, 3);
    return {
      ...base,
      dockSuggestedActions: contextPathname.startsWith(
        APP_ROUTE_PREFIXES.LIBRARY,
      )
        ? filterActionsByRole(createLibraryDockSuggestions(), role)
        : routeActions,
      suggestedActions: pageHelp
        ? [createPageHelpAction(pageHelp), ...routeSuggestions]
        : routeSuggestions,
    };
  }, [contextPathname, pageHelp, role, search, selectedBrand?.agentConfig]);

  // use-effect-audit: ignore writes the page context into the agent store
  useEffect(() => {
    const currentContext = useAgentChatStore.getState().pageContext;
    if (currentContext?.route === pathname && currentContext.draftType) {
      if (currentContext.memberRole !== role) {
        setPageContext({ ...currentContext, memberRole: role });
      }
      return;
    }

    setPageContext({
      ...(currentContext?.route === pathname ? currentContext : {}),
      placeholder: config.placeholder,
      dockSuggestedActions: config.dockSuggestedActions,
      memberRole: role,
      route: pathname,
      suggestedActions: config.suggestedActions,
    });

    return () => {
      const latestContext = useAgentChatStore.getState().pageContext;
      if (latestContext?.route === pathname) {
        setPageContext(null);
      }
    };
  }, [pathname, config, role, setPageContext]);

  return config;
}
