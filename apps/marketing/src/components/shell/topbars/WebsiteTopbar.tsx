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

  // The bar keeps the agent action on every width, so the menu only adds
  // the way back in for a returning visitor.
  const accountLink = isSignedIn ? (
    <a href={EnvironmentService.apps.app}>{copy.openGenfeed}</a>
  ) : (
    <a href={getAppLoginUrl()}>{copy.logIn}</a>
  );
  const mobileActions = (
    <div className="flex items-center justify-between gap-4">
      <ButtonTracked
        asChild
        size={ButtonSize.PUBLIC}
        variant={ButtonVariant.LINK}
        className="px-0 text-sm uppercase"
        trackingData={{
          action: isSignedIn ? 'open_app_mobile_menu' : 'log_in_mobile_menu',
        }}
        trackingName="topbar_cta_click"
      >
        {accountLink}
      </ButtonTracked>
      <PageLanguageSwitcher variant="inline" />
    </div>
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
        <div className="flex items-center gap-3 xl:gap-6">
          {!isSignedIn ? (
            // A plain link beside the menu button until the full nav shows.
            // It stays put while the hero is on screen: it is quiet enough
            // not to compete with the hero button, and holding it back left
            // the menu button floating mid-bar.
            <ConnectAgentButton
              label={copy.connectAgent}
              variant={ButtonVariant.LINK}
              className="whitespace-nowrap px-0 text-sm uppercase xl:hidden"
              trackingAction="connect_agent_topbar"
              trackingName="topbar_cta_click"
            />
          ) : null}
          {!isSignedIn ? (
            <div
              data-testid="topbar-actions"
              className={cn(
                'hidden items-center gap-6 transition-[opacity,visibility] duration-200 xl:flex',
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
              <a
                href={getAppSignUpUrl()}
                className="hidden whitespace-nowrap text-xs font-semibold uppercase tracking-label text-foreground/60 transition-colors hover:text-foreground 2xl:block"
              >
                {copy.startCreating}
              </a>
              <ConnectAgentButton
                hasAgentLogos
                label={copy.connectAgent}
                className="hidden h-9 whitespace-nowrap px-4 text-sm uppercase xl:inline-flex"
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
