import {
  ButtonSize,
  ButtonVariant,
  CardPadding,
  CardVariant,
} from '@genfeedai/contracts';
import type { EventPageConfig } from '@genfeedai/contracts/constants';
import { cn } from '@genfeedai/helpers';
import { cdnAsset } from '@helpers/media/cdn/cdn.helper';
import Card from '@ui/card/Card';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import SectionHeader from '@web-components/marketing/SectionHeader';
import { countLabel, fillCopy } from '@website-src/i18n/copy/christmas';
import type { ChristmasCopy } from '@website-src/i18n/copy/christmas-types';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import { localizedPath } from '@website-src/i18n/locale-pages';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { ChristmasBackdrop } from './christmas-festive';
import { ChristmasFlowProvider } from './christmas-flow';
import { OpenChristmasFlowButton } from './christmas-flow-buttons';
import ChristmasFooter from './christmas-footer';
import {
  formatPrice,
  lookText,
  MOST_POPULAR_PACK_PHOTOS,
  packPrice,
  packsFor,
} from './christmas-format';
import {
  ChristmasGalleryProvider,
  ChristmasLookTile,
} from './christmas-gallery';
import { christmasMedia } from './christmas-media';
import { CHRISTMAS_PATH } from './christmas-page-data';
import ChristmasPageShell from './christmas-page-shell';
import ChristmasPageViewed from './christmas-page-viewed';
import ChristmasTile from './christmas-tile';
import { filmCopy } from './film-copy';

export interface ChristmasPhotoLandingProps {
  config: EventPageConfig;
  copy: ChristmasCopy;
  isStandalone?: boolean;
  locale: MarketingLocale;
}

/** The ordinary, natural "before" photo the Christmas looks are compared with. */
const BEFORE_PHOTO_URL = cdnAsset(christmasMedia.beforePhoto);

const SECTION = 'container mx-auto px-6 pb-16 md:pb-24';

/**
 * /christmas/photos: one photo in, Christmas looks out. The film stays on
 * /christmas; this page sells the photo packs alone.
 */
export default function ChristmasPhotoLanding({
  config,
  copy,
  isStandalone = false,
  locale,
}: ChristmasPhotoLandingProps): React.ReactElement {
  const photos = (count: number) => countLabel(copy, 'photos', count, locale);
  const [first, ...rest] = config.looks;
  const heroLooks = [first, rest[1], rest[2]].filter(
    (look): look is NonNullable<typeof look> => Boolean(look),
  );
  const galleryItems = config.looks.flatMap((look) =>
    look.coverUrl
      ? [
          {
            alt: lookText(copy, look).label,
            lookKey: look.key,
            src: look.coverUrl,
          },
        ]
      : [],
  );
  const filmHref = localizedPath(CHRISTMAS_PATH, locale);

  return (
    <ChristmasFlowProvider config={config} copy={copy} locale={locale}>
      <ChristmasGalleryProvider items={galleryItems}>
        <ChristmasPageShell
          isStandalone={isStandalone}
          logoHref={filmHref}
          primaryAction={
            <OpenChristmasFlowButton
              className="h-11 px-5 text-sm"
              size={ButtonSize.PUBLIC}
            >
              {copy.nav.cta}
            </OpenChristmasFlowButton>
          }
        >
          <ChristmasPageViewed surface="landing" />

          <div className="relative isolate overflow-hidden">
            <ChristmasBackdrop />
            <section
              className={cn(
                'container mx-auto grid items-center gap-10 px-6 pb-16 md:grid-cols-2 md:gap-14 md:pb-24',
                isStandalone ? 'pt-24 md:pt-32' : 'pt-10 md:pt-16',
              )}
            >
              <div className="min-w-0">
                <Text as="p" className="text-primary" variant="eyebrow">
                  {copy.hero.kicker}
                </Text>
                <Heading
                  as="h1"
                  className="mt-4 font-serif font-normal"
                  size="display"
                >
                  {copy.hero.title}
                </Heading>
                <Text as="p" className="mt-5 max-w-md" variant="lede">
                  {copy.hero.lead}
                </Text>
                <div className="mt-8 flex flex-col gap-3 sm:items-start">
                  <OpenChristmasFlowButton
                    className="w-full sm:w-auto"
                    data-landing-hero-cta
                    size={ButtonSize.PUBLIC}
                  >
                    {copy.hero.cta}
                  </OpenChristmasFlowButton>
                  <Text as="p" color="subtle-70" size="sm">
                    {fillCopy(copy.hero.priceNote, {
                      price: packPrice(config, 1, locale),
                    })}
                  </Text>
                </div>
              </div>
              <div className="grid min-w-0 grid-cols-2 gap-2.5">
                <div className="relative aspect-[4/5] overflow-hidden rounded-xl bg-card">
                  <ChristmasTile coverUrl={BEFORE_PHOTO_URL} />
                  <Badge
                    casing="normal"
                    className="absolute bottom-2.5 left-2.5"
                    shape="pill"
                    size="lg"
                    variant="overlay"
                  >
                    {copy.hero.yourPhoto}
                  </Badge>
                </div>
                {heroLooks.map((look) => (
                  <ChristmasTile
                    caption={lookText(copy, look).label}
                    coverUrl={look.coverUrl}
                    key={look.key}
                    lookKey={look.key}
                  />
                ))}
              </div>
            </section>
          </div>

          <section className={SECTION}>
            <SectionHeader
              className="mb-10 md:mb-14"
              description={copy.looks.sub}
              title={copy.looks.title}
            />
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {config.looks.map((look) => {
                const text = lookText(copy, look);
                return (
                  <li key={look.key}>
                    <ChristmasLookTile
                      coverUrl={look.coverUrl}
                      label={text.label}
                      lookKey={look.key}
                    />
                    <Text as="p" className="mt-2" size="sm" weight="medium">
                      {text.label}
                    </Text>
                    <Text as="p" color="muted" size="xs">
                      {text.description}
                    </Text>
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="container mx-auto grid gap-12 px-6 pb-16 md:pb-24 lg:grid-cols-2 lg:gap-16">
            <div className="min-w-0">
              <Heading as="h2" size="3xl">
                {copy.how.title}
              </Heading>
              <ol className="mt-8 space-y-6">
                {copy.how.steps.map((step, index) => (
                  <li className="flex gap-4" key={step.title}>
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground">
                      {index + 1}
                    </span>
                    <div>
                      <Heading as="h3" size="lg">
                        {step.title}
                      </Heading>
                      <Text as="p" className="mt-1" color="muted">
                        {step.body}
                      </Text>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
            <div className="min-w-0">
              <Heading as="h2" size="3xl">
                {copy.pricing.title}
              </Heading>
              <ul className="mt-8 grid gap-3 sm:grid-cols-3">
                {packsFor(config, locale).map((pack) => {
                  const isPopular = pack.photos === MOST_POPULAR_PACK_PHOTOS;
                  return (
                    <Card
                      as="li"
                      isSelected={isPopular}
                      key={pack.photos}
                      padding={CardPadding.MD}
                      variant={CardVariant.BORDERED}
                    >
                      {/* A row on phones (price, count, badge), a column from sm. */}
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 sm:block">
                        <p className="text-2xl font-semibold tabular-nums tracking-tight sm:text-3xl">
                          {formatPrice(pack.cents, locale)}
                        </p>
                        <Text
                          as="p"
                          className="sm:mt-1"
                          color="muted"
                          size="sm"
                        >
                          {photos(pack.photos)}
                        </Text>
                        {isPopular ? (
                          <div className="ml-auto sm:ml-0 sm:mt-2">
                            <Badge
                              casing="normal"
                              shape="pill"
                              size="sm"
                              variant="inverse"
                            >
                              {copy.looksStep.popular}
                            </Badge>
                          </div>
                        ) : null}
                      </div>
                    </Card>
                  );
                })}
              </ul>
              <Text as="p" className="mt-4" color="subtle-70" size="sm">
                {copy.pricing.note}
              </Text>
              <OpenChristmasFlowButton
                className="mt-8 w-full sm:w-auto"
                size={ButtonSize.PUBLIC}
              >
                {copy.hero.cta}
              </OpenChristmasFlowButton>
            </div>
          </section>

          <section className="container mx-auto flex justify-center px-6 pb-12">
            <Button asChild variant={ButtonVariant.LINK}>
              <Link href={filmHref}>
                <ArrowLeft aria-hidden="true" className="size-4" />
                {filmCopy(locale).t('title')}
              </Link>
            </Button>
          </section>

          <ChristmasFooter copy={copy} />
        </ChristmasPageShell>
      </ChristmasGalleryProvider>
    </ChristmasFlowProvider>
  );
}
