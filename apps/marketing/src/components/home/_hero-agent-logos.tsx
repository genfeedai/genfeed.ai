import { getHeroAgents } from '@data/hero-agents';
import { Text } from '@ui/typography/text';
import AgentLogoMark from '@web-components/content/AgentLogoMark';
import { getHomeCopy } from '@website-src/i18n/copy/home';
import {
  DEFAULT_MARKETING_LOCALE,
  type MarketingLocale,
} from '@website-src/i18n/locale-codes';
import { localizeHref } from '@website-src/i18n/marketing-locales';
import Link from 'next/link';

/** Under the call to action: the agents Genfeed works with, each linking to its own page. */
export default function HomeHeroAgentLogos({
  locale = DEFAULT_MARKETING_LOCALE,
}: {
  locale?: MarketingLocale;
}): React.ReactElement {
  const copy = getHomeCopy(locale);

  return (
    <div
      className="mt-12 flex flex-col items-center gap-4"
      data-testid="home-hero-agents"
    >
      <Text
        as="p"
        className="font-semibold uppercase tracking-label"
        color="muted"
        size="xs"
      >
        {copy.hero.agentsLabel}
      </Text>
      <ul className="mx-auto flex max-w-3xl flex-wrap items-center justify-center gap-x-8 gap-y-4">
        {getHeroAgents().map((agent) => (
          <li key={agent.slug}>
            <Link
              className="flex items-center gap-2.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
              href={localizeHref(`/${agent.slug}`, locale)}
            >
              <AgentLogoMark className="size-5 shrink-0" logo={agent.logo} />
              {agent.name}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
