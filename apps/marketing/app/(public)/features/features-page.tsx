import { getStandaloneRelatedLinks } from '@data/related-links.data';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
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
            src="/products/agent.webp"
          />
        }
        isHeroVisualStacked
        title={<>{copy.hero.title}</>}
        description={copy.hero.description}
      >
        <section className="gsap-hero py-12 md:py-20">
          <div className="container mx-auto px-6">
            <ol className="gsap-grid divide-y divide-foreground/10 border-y border-foreground/10">
              {copy.items.map((feature, index) => (
                <li
                  key={FEATURE_LINKS[index].number}
                  className="gsap-card group grid gap-4 py-10 md:grid-cols-[4rem_minmax(0,1fr)_minmax(0,1.4fr)_auto] md:items-baseline md:gap-8"
                >
                  <span className="text-sm font-semibold tabular-nums text-foreground/50">
                    {FEATURE_LINKS[index].number}
                  </span>
                  <h3 className="text-2xl font-semibold tracking-[-0.01em]">
                    {feature.title}
                  </h3>
                  <p className="text-base leading-relaxed text-foreground/70">
                    {feature.description}
                  </p>
                  <Link
                    className="flex items-center gap-2 text-sm font-semibold text-foreground/70 transition-[gap,color] duration-200 hover:gap-3 hover:text-foreground motion-reduce:transition-none"
                    href={localizeHref(FEATURE_LINKS[index].href, locale)}
                  >
                    {copy.learnMore} <ArrowRight className="size-4" />
                  </Link>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="gsap-section bg-foreground/5 py-16 md:py-32">
          <div className="container mx-auto px-6">
            <div className="mb-14 max-w-3xl">
              <p className="text-xs font-semibold uppercase tracking-label text-foreground/50">
                {copy.showcase.eyebrow}
              </p>
              <h2 className="mt-5 text-4xl font-semibold tracking-[-0.02em] sm:text-5xl">
                {copy.showcase.title}
              </h2>
              <p className="mt-5 max-w-2xl text-base leading-7 text-foreground/60">
                {copy.showcase.body}
              </p>
            </div>
            <div className="grid gap-3 md:grid-cols-3">
              {showcaseOutputs.map((output) => (
                <figure
                  className="relative aspect-[4/5] overflow-hidden rounded-xl bg-card"
                  key={output.alt}
                >
                  <Image
                    alt={output.alt}
                    fill
                    sizes="(max-width: 768px) 100vw, 33vw"
                    src={output.poster}
                    className="object-cover"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />
                  {/* ui-guard-allow:metric-hand-built -- caption over a poster, not a stat */}
                  <figcaption className="absolute inset-x-0 bottom-0 p-6">
                    <p
                      className={
                        'text-2xs font-semibold uppercase tracking-label text-white/60' /* design-system-allow-content-color -- caption over a poster */
                      }
                    >
                      {output.label}
                    </p>
                    <p
                      className={
                        'mt-2 text-xl font-semibold text-white' /* design-system-allow-content-color -- caption over a poster */
                      }
                    >
                      {output.title}
                    </p>
                  </figcaption>
                </figure>
              ))}
            </div>
            <div className="mt-12 flex flex-wrap items-center justify-end gap-6 border-t border-foreground/10 pt-8">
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
            <div className="text-center max-w-3xl mx-auto">
              <h2 className="text-6xl font-semibold mb-10">{copy.cta.title}</h2>
              <p className="text-foreground/70 text-xl mb-12 font-medium">
                {copy.cta.body}
              </p>
              <div className="flex flex-col sm:flex-row items-center justify-center gap-4">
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
