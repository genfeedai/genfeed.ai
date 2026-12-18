import { getStandaloneRelatedLinks } from '@data/related-links.data';
import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardPadding,
} from '@genfeedai/contracts';
import { cdnAsset } from '@helpers/media/cdn/cdn.helper';
import Card from '@ui/card/Card';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import {
  GridFrame,
  GridFrameCell,
  GridFrameRow,
} from '@ui/primitives/grid-frame';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import AgentFirstActions from '@web-components/buttons/agent-first-actions/AgentFirstActions';
import RelatedLinks from '@web-components/content/RelatedLinks';
import { localizeOutputAssets } from '@web-components/home/_assets';
import MarketingEntrance from '@web-components/MarketingEntrance';
import PageLayout from '@web-components/PageLayout';
import AppProductScreenshot from '@web-components/products/AppProductScreenshot';
import { getFeaturesCopy } from '@website-src/i18n/copy/features';
import { getHomeCopy } from '@website-src/i18n/copy/home';
import {
  DEFAULT_MARKETING_LOCALE,
  type MarketingLocale,
} from '@website-src/i18n/locale-codes';
import { localizeHref } from '@website-src/i18n/locale-pages';
import { ArrowRight } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';

/** Where each of the four features leads, in the order of the copy. */
const FEATURE_LINKS = [
  { href: '/agent', number: '01' },
  { href: '/products/discovery', number: '02' },
  { href: '/products/publishing', number: '03' },
  { href: '/products/analytics', number: '04' },
] as const;

export default function FeaturesPage({
  locale = DEFAULT_MARKETING_LOCALE,
}: {
  locale?: MarketingLocale;
}): React.ReactElement {
  const copy = getFeaturesCopy(locale);
  const home = getHomeCopy(locale);
  const showcaseOutputs = localizeOutputAssets(home.outputs).slice(0, 3);
  const isEnglish = locale === DEFAULT_MARKETING_LOCALE;

  return (
    <MarketingEntrance>
      <PageLayout
        compact
        locale={locale}
        heroVisual={
          <AppProductScreenshot
            alt={copy.hero.alt}
            isPriority
            isWide
            src={cdnAsset('/assets/site/products/agent.webp')}
          />
        }
        isHeroVisualStacked
        title={copy.hero.title}
        description={copy.hero.description}
      >
        <section className="gsap-hero py-12 md:py-20">
          <div className="container mx-auto px-6">
            <ol className="gsap-grid divide-y divide-border border-y border-border">
              {copy.items.map((feature, index) => (
                <li
                  key={FEATURE_LINKS[index].number}
                  className="gsap-card group grid gap-4 py-10 md:grid-cols-[4rem_minmax(0,1fr)_minmax(0,1.4fr)_auto] md:items-baseline md:gap-8"
                >
                  <Text
                    className="tabular-nums"
                    color="muted"
                    size="sm"
                    weight="semibold"
                  >
                    {FEATURE_LINKS[index].number}
                  </Text>
                  <Heading as="h3" size="2xl">
                    {feature.title}
                  </Heading>
                  <Text as="p" className="leading-relaxed" color="muted">
                    {feature.description}
                  </Text>
                  <Link
                    className="flex items-center gap-2 text-sm font-semibold text-muted-foreground transition-[gap,color] duration-200 hover:gap-3 hover:text-foreground motion-reduce:transition-none"
                    href={localizeHref(FEATURE_LINKS[index].href, locale)}
                  >
                    {copy.learnMore} <ArrowRight className="size-4" />
                  </Link>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="gsap-section bg-gray-100 py-16 md:py-32">
          <div className="container mx-auto px-6">
            <div className="mb-14 flex max-w-3xl flex-col gap-5">
              <Text as="p" variant="eyebrow" color="gray-800">
                {copy.showcase.eyebrow}
              </Text>
              <Heading as="h2" size="section">
                {copy.showcase.title}
              </Heading>
              <Text className="max-w-2xl" variant="lede">
                {copy.showcase.body}
              </Text>
            </div>
            <div className="grid gap-3 md:grid-cols-3">
              {showcaseOutputs.map((output) => (
                <figure className="relative m-0 aspect-[4/5]" key={output.alt}>
                  <Card
                    bodyClassName="absolute inset-0"
                    className="absolute inset-0 overflow-hidden"
                    gap={CardGap.NONE}
                    padding={CardPadding.NONE}
                  >
                    <Image
                      alt={output.alt}
                      fill
                      sizes="(max-width: 768px) 100vw, 33vw"
                      src={output.poster}
                      className="object-cover outline-media"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />
                  </Card>
                  {/* ui-guard-allow:metric-hand-built -- caption over a poster, not a stat */}
                  <figcaption className="absolute inset-x-0 bottom-0 z-20 flex flex-col items-start gap-2 p-6">
                    <Badge variant="overlay">{output.label}</Badge>
                    <Text
                      as="p"
                      className={
                        'text-white' /* design-system-allow-content-color -- caption over a poster */
                      }
                      size="xl"
                      weight="semibold"
                    >
                      {output.title}
                    </Text>
                  </figcaption>
                </figure>
              ))}
            </div>
            <div className="mt-12 flex flex-wrap items-center justify-end gap-6 border-t border-border pt-8">
              <Button
                asChild
                variant={ButtonVariant.SECONDARY}
                size={ButtonSize.PUBLIC}
              >
                <Link href={localizeHref('/models', locale)}>
                  {copy.showcase.viewModels}
                </Link>
              </Button>
            </div>
          </div>
        </section>

        <section className="py-20 md:py-40">
          <div className="container mx-auto px-6">
            <GridFrame className="mx-auto max-w-5xl">
              <GridFrameRow>
                <GridFrameCell
                  className="px-6 py-12 text-center sm:px-12 md:py-20"
                  padding="none"
                >
                  <div className="mx-auto flex max-w-3xl flex-col items-center gap-8">
                    <Heading as="h2" size="section">
                      {copy.cta.title}
                    </Heading>
                    <Text as="p" variant="lede">
                      {copy.cta.body}
                    </Text>
                    <div className="flex flex-col items-center justify-center gap-4 sm:flex-row">
                      <AgentFirstActions
                        {...(isEnglish
                          ? {}
                          : {
                              connectAgentLabel: home.hero.connectAgent,
                              signUpLabel: home.hero.signUp,
                            })}
                        trackingName="features_cta_click"
                      />
                      <Button
                        asChild
                        variant={ButtonVariant.GHOST}
                        size={ButtonSize.PUBLIC}
                      >
                        <Link href={localizeHref('/pricing', locale)}>
                          {copy.cta.plans}
                        </Link>
                      </Button>
                    </div>
                  </div>
                </GridFrameCell>
              </GridFrameRow>
            </GridFrame>
          </div>
        </section>
        {isEnglish ? (
          <RelatedLinks
            links={getStandaloneRelatedLinks('/features')}
            title="Keep exploring"
          />
        ) : null}
      </PageLayout>
    </MarketingEntrance>
  );
}
