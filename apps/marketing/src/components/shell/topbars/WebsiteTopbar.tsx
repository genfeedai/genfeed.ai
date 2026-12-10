'use client';

import { getAppLoginUrl, getAppSignUpUrl } from '@data/app-links';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { EnvironmentService } from '@genfeedai/services/core/environment.service';
import ConnectAgentButton from '@web-components/buttons/connect-agent/ConnectAgentButton';
import ButtonTracked from '@web-components/buttons/tracked/ButtonTracked';
import PageLanguageSwitcher from '@web-components/language/PageLanguageSwitcher';
import TopbarPublic from '@web-components/topbars/public/TopbarPublic';
import {
  HERO_CTA_PENDING_CLASS,
  useHeroCtaRevealed,
} from '@web-components/topbars/public/useHeroCtaRevealed';
import { useDeferredIsSignedIn } from '@web-hooks/auth/use-deferred-is-signed-in/use-deferred-is-signed-in';
import type {
  TopbarCopy,
  TopbarGroupKey,
  TopbarItemKey,
} from '@website-src/i18n/copy/chrome-types';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import {
  useChromeCopy,
  useMarketingLocale,
} from '@website-src/i18n/locale-context';
import { localizeHref } from '@website-src/i18n/locale-pages';
import {
  Bot,
  Braces,
  Building2,
  ChartColumn,
  Clapperboard,
  Code,
  Compass,
  Cpu,
  Film,
  HeartHandshake,
  Layers,
  LayoutTemplate,
  Library,
  type LucideIcon,
  Megaphone,
  MessageSquare,
  MonitorDown,
  Plug,
  Puzzle,
  Rocket,
  Scissors,
  Send,
  ShoppingBag,
  Sparkles,
  SquareTerminal,
  Terminal,
  UserRound,
  Users,
  Video,
  Workflow,
  Zap,
} from 'lucide-react';

interface TopbarLinkDefinition {
  group: TopbarGroupKey;
  href: string;
  icon: LucideIcon;
  key: TopbarItemKey;
}

/**
 * Who it is for. First in the bar: the question people arrive with is whether
 * this is built for someone like them, and they leave if nothing answers it.
 */
const USE_CASE_LINKS: TopbarLinkDefinition[] = [
  {
    group: 'solo',
    href: '/use-cases/creators',
    icon: Clapperboard,
    key: 'creators',
  },
  { group: 'solo', href: '/use-cases/founders', icon: Rocket, key: 'founders' },
  {
    group: 'solo',
    href: '/use-cases/ai-influencers',
    icon: UserRound,
    key: 'aiInfluencers',
  },
  {
    group: 'teams',
    href: '/use-cases/agencies',
    icon: Building2,
    key: 'agencies',
  },
  {
    group: 'teams',
    href: '/use-cases/marketers',
    icon: Megaphone,
    key: 'marketers',
  },
  {
    group: 'commerce',
    href: '/use-cases/ecommerce',
    icon: ShoppingBag,
    key: 'ecommerce',
  },
];

/**
 * Where the work starts: the agent the visitor already has open. First in the
 * bar, because the homepage leads with "Connect Agent" and the menu under
 * it should not sell the app instead.
 */
const AGENT_LINKS: TopbarLinkDefinition[] = [
  { group: 'connectAnAgent', href: '/claude', icon: Bot, key: 'claude' },
  {
    group: 'connectAnAgent',
    href: '/chatgpt',
    icon: MessageSquare,
    key: 'chatgpt',
  },
  {
    group: 'connectAnAgent',
    href: '/codex',
    icon: SquareTerminal,
    key: 'codex',
  },
  { group: 'connectAnAgent', href: '/cursor', icon: Code, key: 'cursor' },
  { group: 'buildOnIt', href: '/agent', icon: Plug, key: 'allAgents' },
  { group: 'buildOnIt', href: '/developers', icon: Braces, key: 'developers' },
  { group: 'buildOnIt', href: '/mcp', icon: Terminal, key: 'mcpServer' },
  { group: 'buildOnIt', href: '/skills', icon: Puzzle, key: 'agentSkills' },
];

/** Real examples of each preset. Linked only once a preset has an example to show. */
const PRESETS_LINK: TopbarLinkDefinition = {
  group: 'create',
  href: '/presets',
  icon: LayoutTemplate,
  key: 'presets',
};

/**
 * What the platform is: one entry per app surface, in the order the app's rail
 * and Apps page group them. Every surface has a page at /products/<slug>.
 */
const PRODUCT_LINKS: TopbarLinkDefinition[] = [
  {
    group: 'publishMeasure',
    href: '/products/publishing',
    icon: Send,
    key: 'publishing',
  },
  {
    group: 'publishMeasure',
    href: '/products/analytics',
    icon: ChartColumn,
    key: 'analytics',
  },
  {
    group: 'publishMeasure',
    href: '/products/discovery',
    icon: Compass,
    key: 'discovery',
  },
  {
    group: 'publishMeasure',
    href: '/products/messages',
    icon: MessageSquare,
    key: 'messages',
  },
  {
    group: 'operate',
    href: '/products/library',
    icon: Library,
    key: 'library',
  },
  { group: 'operate', href: '/products/agent', icon: Bot, key: 'agent' },
  {
    group: 'operate',
    href: '/products/automation',
    icon: Workflow,
    key: 'automation',
  },
  { group: 'operate', href: '/models', icon: Cpu, key: 'models' },
  { group: 'operate', href: '/desktop', icon: MonitorDown, key: 'desktop' },
  { group: 'operate', href: '/features', icon: Layers, key: 'features' },
  {
    group: 'create',
    href: '/products/playground',
    icon: Sparkles,
    key: 'playground',
  },
  {
    group: 'create',
    href: '/products/storyboard',
    icon: Clapperboard,
    key: 'storyboard',
  },
  {
    group: 'create',
    href: '/products/clipper',
    icon: Scissors,
    key: 'clipper',
  },
  { group: 'create', href: '/products/motion', icon: Film, key: 'motion' },
  { group: 'create', href: '/products/turbo', icon: Zap, key: 'turbo' },
  { group: 'create', href: '/products/editor', icon: Video, key: 'editor' },
];

/**
 * How you buy it. Complementary to Product rather than a second copy of it:
 * these are the delivery shapes, from a shared workspace to us running it.
 */
const SOLUTIONS_LINKS: TopbarLinkDefinition[] = [
  { group: 'selfServe', href: '/cloud', icon: Users, key: 'teams' },
  { group: 'automated', href: '/hire-agents', icon: Bot, key: 'hireAgents' },
  {
    group: 'managed',
    href: '/done-with-you',
    icon: HeartHandshake,
    key: 'doneWithYou',
  },
];

function localizeLinks(
  links: readonly TopbarLinkDefinition[],
  copy: TopbarCopy,
  locale: MarketingLocale,
) {
  return links.map(({ group, href, icon, key }) => ({
    description: copy.items[key].description,
    group: copy.groups[group],
    href: localizeHref(href, locale),
    icon,
    label: copy.items[key].label,
  }));
}

export default function WebsiteTopbar({
  hasPresets = false,
}: {
  hasPresets?: boolean;
}) {
  const copy = useChromeCopy().topbar;
  const locale = useMarketingLocale();
  const isSignedIn = useDeferredIsSignedIn();
  const isHeroCtaRevealed = useHeroCtaRevealed();

  // The desktop bar hides Log in and the agent action to fit, so on a phone they
  // live in the menu. Without them a returning visitor had no way to sign in.
  const accountActions = isSignedIn ? (
    <ButtonTracked
      asChild
      size={ButtonSize.PUBLIC}
      className="h-12 w-full text-sm uppercase"
      trackingData={{ action: 'open_app_mobile_menu' }}
      trackingName="topbar_cta_click"
    >
      <a href={EnvironmentService.apps.app}>{copy.openGenfeed}</a>
    </ButtonTracked>
  ) : (
    // Stacked, not side by side: the agent label is too wide for half a phone row.
    <div className="flex flex-col gap-3">
      <ConnectAgentButton
        hasAgentLogos
        label={copy.connectAgent}
        className="h-12 w-full whitespace-nowrap text-sm uppercase"
        trackingAction="connect_agent_mobile_menu"
        trackingName="topbar_cta_click"
      />
      <ButtonTracked
        asChild
        size={ButtonSize.PUBLIC}
        variant={ButtonVariant.SECONDARY}
        className="h-12 w-full whitespace-nowrap text-sm uppercase"
        trackingData={{ action: 'log_in_mobile_menu' }}
        trackingName="topbar_cta_click"
      >
        <a href={getAppLoginUrl()}>{copy.logIn}</a>
      </ButtonTracked>
    </div>
  );
  const mobileActions = (
    <>
      {accountActions}
      <PageLanguageSwitcher className="mt-4" variant="inline" />
    </>
  );

  return (
    <TopbarPublic
      logoHref={localizeHref('/', locale)}
      mobileActions={mobileActions}
      dropdowns={[
        {
          footer: {
            ...copy.footers.agents,
            href: localizeHref('/agent', locale),
          },
          items: localizeLinks(AGENT_LINKS, copy, locale),
          label: copy.menus.agents,
        },
        {
          footer: {
            ...copy.footers.useCases,
            href: localizeHref('/use-cases', locale),
          },
          items: localizeLinks(USE_CASE_LINKS, copy, locale),
          label: copy.menus.useCases,
        },
        {
          footer: {
            ...copy.footers.product,
            href: localizeHref('/products', locale),
          },
          items: localizeLinks(
            hasPresets ? [...PRODUCT_LINKS, PRESETS_LINK] : PRODUCT_LINKS,
            copy,
            locale,
          ),
          label: copy.menus.product,
        },
        {
          footer: {
            ...copy.footers.solutions,
            href: localizeHref('/pricing', locale),
          },
          items: localizeLinks(SOLUTIONS_LINKS, copy, locale),
          label: copy.menus.solutions,
        },
      ]}
      navLinks={[
        { href: localizeHref('/pricing', locale), label: copy.nav.pricing },
        { href: localizeHref('/tools', locale), label: copy.nav.freeTools },
        { href: localizeHref('/blog', locale), label: copy.nav.blog },
      ]}
      rightContent={
        <div className="flex items-center gap-3 lg:gap-6">
          {!isSignedIn ? (
            <div
              data-testid="topbar-actions"
              className={cn(
                'flex items-center gap-3 transition-[opacity,visibility] duration-200 lg:gap-6',
                !isHeroCtaRevealed && HERO_CTA_PENDING_CLASS,
              )}
            >
              <a
                href={getAppLoginUrl()}
                className="hidden whitespace-nowrap text-xs font-semibold uppercase tracking-label text-foreground/60 transition-colors hover:text-foreground xl:block"
              >
                {copy.logIn}
              </a>
              {/* Agents first: the bar's primary action is the one the
                  homepage sells, with the agents it works in shown inside it.
                  Creating in the app is the quieter second path, on wide
                  screens only. */}
              <ButtonTracked
                asChild
                size={ButtonSize.PUBLIC}
                variant={ButtonVariant.SECONDARY}
                className="hidden h-9 px-5 text-sm uppercase 2xl:inline-flex"
                trackingData={{ action: 'start_free_topbar' }}
                trackingName="topbar_cta_click"
              >
                <a href={getAppSignUpUrl()}>{copy.startCreating}</a>
              </ButtonTracked>
              <ConnectAgentButton
                hasAgentLogos
                label={copy.connectAgent}
                className="h-11 whitespace-nowrap px-4 text-sm uppercase xl:h-9"
                logosClassName="hidden sm:flex"
                trackingAction="connect_agent_topbar"
                trackingName="topbar_cta_click"
              />
            </div>
          ) : (
            <a
              href={EnvironmentService.apps.app}
              className="text-xs font-semibold uppercase tracking-label text-foreground/60 transition-colors hover:text-foreground"
            >
              {copy.app}
            </a>
          )}
          <PageLanguageSwitcher className="hidden xl:block" />
        </div>
      }
    />
  );
}
