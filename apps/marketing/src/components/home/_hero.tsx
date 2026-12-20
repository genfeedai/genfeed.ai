import { GENFEED_PUBLIC_MCP_URL } from '@data/agent-clients.data';
import { FIRST_PAYMENT_PRICE } from '@data/first-payment';
import { getHeroAgents } from '@data/hero-agents';
import { buildConnectOnboardingPrompt } from '@genfeedai/helpers/integrations/connect-genfeed.helper';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import {
  HOME_HERO_VIDEO,
  localizeOutputAssets,
} from '@web-components/home/_assets';
import HomeCopyPromptAction from '@web-components/home/_copy-prompt-action';
import HomeHeroAgentLogos from '@web-components/home/_hero-agent-logos';
import HomeHeroAgentTitle from '@web-components/home/_hero-agent-title';
import HomeHeroVideo from '@web-components/home/_hero-video';
import HomeOutputCard from '@web-components/home/_output-card';
import HomePriceLine from '@web-components/home/_price-line';
import HomeStartAction from '@web-components/home/_start-action';
import MarqueeRail from '@web-components/layout/marquee-rail/MarqueeRail';
import { getHomeCopy } from '@website-src/i18n/copy/home';
import {
  DEFAULT_MARKETING_LOCALE,
  type MarketingLocale,
} from '@website-src/i18n/locale-codes';

export default function HomeHero({
  locale = DEFAULT_MARKETING_LOCALE,
}: {
  locale?: MarketingLocale;
}): React.ReactElement {
  const copy = getHomeCopy(locale);

  const outputAssets = localizeOutputAssets(copy.outputs);

  return (
    /*
      The shell clears the fixed top bar with `pt-20` on <main>, which leaves
      the strip behind the bar as bare page background — so a transparent bar
      has nothing to be transparent over. Pulling the section back up by exactly
      that clearance, and paying it back as padding, runs the footage under the
      bar without moving a single word on the page.
    */
    <section className="relative -mt-20 overflow-hidden border-b border-border bg-background pb-28 pt-40 sm:pb-36 sm:pt-48 lg:pb-44 lg:pt-56">
      <HomeHeroVideo
        alt={copy.hero.videoAlt}
        mp4Src={HOME_HERO_VIDEO.mp4}
        posterSrc={HOME_HERO_VIDEO.poster}
        webmSrc={HOME_HERO_VIDEO.webm}
      />

      <div className="container relative mx-auto px-6 text-center">
        <Heading
          as="h1"
          className="animate-gen-stagger-rise mx-auto max-w-5xl [--gen-stagger-delay:90ms]"
          size="display"
        >
          <HomeHeroAgentTitle
            agents={getHeroAgents()}
            lead={copy.hero.titleLead}
            title={copy.hero.title}
          />
        </Heading>
        <Text
          as="p"
          className="animate-gen-stagger-in mx-auto mt-7 max-w-2xl [--gen-stagger-delay:180ms]"
          variant="lede"
        >
          {copy.hero.body}
        </Text>

        <div
          className="animate-gen-stagger-in mt-9 [--gen-stagger-delay:270ms]"
          data-hero-cta
          data-testid="home-hero-actions"
        >
          <div className="flex flex-wrap items-center justify-center gap-3">
            <HomeStartAction
              label={copy.hero.start(FIRST_PAYMENT_PRICE)}
              trackingName="home_hero_click"
            />
            <HomeCopyPromptAction
              copy={copy.hero.copyPrompt}
              prompt={buildConnectOnboardingPrompt(GENFEED_PUBLIC_MCP_URL)}
              trackingName="home_hero_copy_prompt"
            />
          </div>
          <HomePriceLine locale={locale} />
        </div>
        <HomeHeroAgentLogos locale={locale} />
      </div>

      {/*
        The rail moves on its own and never stops, so it reads as output in
        flight rather than a control to operate. It breaks the container to both
        edges: the row continues past the viewport, which is the point.
      */}
      <div
        className="animate-gen-rise relative mt-24 w-screen [--gen-stagger-delay:360ms] sm:mt-32 lg:mt-36"
        data-testid="home-hero-output-carousel"
      >
        <MarqueeRail>
          {outputAssets.map((asset, index) => (
            <HomeOutputCard
              asset={asset}
              isPreloaded={index === 0}
              key={asset.format}
            />
          ))}
        </MarqueeRail>
      </div>
    </section>
  );
}
