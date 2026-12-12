import {
  ButtonSize,
  ButtonVariant,
  CardPadding,
  CardVariant,
} from '@genfeedai/contracts';
import type {
  EventPageConfig,
  FilmRecipient,
} from '@genfeedai/contracts/constants';
import { cdnAsset } from '@helpers/media/cdn/cdn.helper';
import Card from '@ui/card/Card';
import { Badge } from '@ui/primitives/badge';
import PublicShell from '@ui/shell/PublicShell';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import SectionHeader from '@web-components/marketing/SectionHeader';
import LandingTopbar from '@web-components/shell/topbars/LandingTopbar';
import { countLabel, fillCopy } from '@website-src/i18n/copy/christmas';
import type { ChristmasCopy } from '@website-src/i18n/copy/christmas-types';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import ChristmasDiscoverLink from './christmas-discover-link';
import { ChristmasBackdrop, ChristmasLights } from './christmas-festive';
import { ChristmasFlowProvider } from './christmas-flow';
import {
  OpenChristmasFlowButton,
  OpenChristmasResendButton,
} from './christmas-flow-buttons';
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
import ChristmasLegalLinks from './christmas-legal-links';
import ChristmasPageViewed from './christmas-page-viewed';
import ChristmasTile from './christmas-tile';
import { FilmClose, FilmHero, FilmOffer } from './film-landing';

export interface ChristmasLandingProps {
  recipient?: FilmRecipient;
  config: EventPageConfig;
  copy: ChristmasCopy;
  /**
   * English /christmas brings its own slim top bar. A translated page sits
   * inside the language layout, which already has the site's.
   */
  isStandalone?: boolean;
  locale: MarketingLocale;
}

/** Christmas photo behind the closing call to action. */
const BAND_BACKGROUND_URL = cdnAsset('/assets/events/christmas-band.webp');
/** The ordinary, natural "before" photo the Christmas looks are compared with. */
const BEFORE_PHOTO_URL = cdnAsset('/assets/events/christmas-before.webp');
const BAND_GRADIENT =
  'linear-gradient(135deg, #6e0b1a, #c8102e 55%, #e9b949)'; /* design-system-allow-content-color -- Christmas campaign band */

const SECTION = 'container mx-auto px-6 pb-16 md:pb-24';

const GOLD =
  'text-[#f4b942]'; /* design-system-allow-content-color -- Christmas gold */

/**
 * /christmas: the personalized film leads, the photo packs follow as the
 * smaller gift. Mobile first, each offer's call to action repeated.
 */
export default function ChristmasLanding({
  config,
  copy,
  recipient,
  isStandalone = false,
  locale,
}: ChristmasLandingProps): React.ReactElement {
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

  const content = (
    <>
      <ChristmasPageViewed surface="landing" />

      <div className="relative isolate overflow-hidden">
        <ChristmasBackdrop />
        <ChristmasLights className="absolute inset-x-0 top-0" />
        <FilmHero
          isStandalone={isStandalone}
          locale={locale}
          recipient={recipient}
        />
      </div>

      <FilmOffer locale={locale} recipient={recipient} />

      <div className="border-y border-border bg-card/40">
        <section className="container mx-auto grid items-center gap-10 px-6 py-16 md:grid-cols-2 md:gap-14 md:py-24">
          <div className="min-w-0">
            <Text as="p" className={GOLD} variant="eyebrow">
              {copy.hero.kicker}
            </Text>
            <Heading as="h2" className="mt-4" size="section">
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
                  <span
                    className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[#c8102e] text-sm font-semibold text-white" /* design-system-allow-content-color -- Christmas red */
                  >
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
            <ul className="mt-8 grid grid-cols-3 gap-2 sm:gap-3">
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
                    <p className="text-2xl font-semibold tabular-nums tracking-tight sm:text-3xl">
                      {formatPrice(pack.cents, locale)}
                    </p>
                    <Text as="p" className="mt-1" color="muted" size="sm">
                      {photos(pack.photos)}
                    </Text>
                    {isPopular ? (
                      <Badge
                        casing="normal"
                        className="mt-2"
                        shape="pill"
                        size="sm"
                        variant="inverse"
                      >
                        {copy.looksStep.popular}
                      </Badge>
                    ) : null}
                  </Card>
                );
              })}
            </ul>
            <Text as="p" className="mt-4" color="subtle-70" size="sm">
              {copy.pricing.note}
            </Text>
          </div>
        </section>
      </div>

      <FilmClose locale={locale} recipient={recipient} />

      <section className="container mx-auto px-6 pb-16">
        <div
          className="rounded-3xl bg-cover bg-center px-6 py-12 text-center text-white md:py-20" /* design-system-allow-content-color -- Christmas campaign band */
          style={{
            // The photo sits over the red and gold gradient, which stays while it loads.
            backgroundImage: `url(${BAND_BACKGROUND_URL}), ${BAND_GRADIENT}`,
          }}
        >
          <p className="font-serif text-3xl leading-tight tracking-tight sm:text-5xl">
            {copy.band.titleLines[0]}
            <br />
            {copy.band.titleLines[1]}
          </p>
          <OpenChristmasFlowButton
            className="mt-8 w-full bg-white text-black hover:bg-white/90 sm:w-auto" /* design-system-allow-content-color -- Christmas campaign band */
            size={ButtonSize.PUBLIC}
          >
            {copy.band.cta}
          </OpenChristmasFlowButton>
        </div>
      </section>

      <footer className="container mx-auto flex flex-col items-center gap-3 px-6 pb-12 text-center text-sm text-foreground/70">
        <OpenChristmasResendButton
          className="h-11 normal-case sm:h-8"
          size={ButtonSize.SM}
          variant={ButtonVariant.LINK}
        >
          {copy.footer.resend}
        </OpenChristmasResendButton>
        <div className="flex items-center gap-1.5 text-xs text-foreground/50">
          {copy.genfeed.kicker}
          <ChristmasDiscoverLink
            size={ButtonSize.INLINE}
            surface="landing"
            textTransform="none"
            variant={ButtonVariant.LINK}
          >
            {copy.genfeed.cta}
          </ChristmasDiscoverLink>
        </div>
        <ChristmasLegalLinks copy={copy} />
      </footer>
    </>
  );

  return (
    <ChristmasFlowProvider config={config} copy={copy} locale={locale}>
      <ChristmasGalleryProvider items={galleryItems}>
        {isStandalone ? (
          <PublicShell
            mainClassName="pt-0"
            topbar={
              <LandingTopbar
                ctaHref="/"
                ctaLabel={copy.nav.cta}
                hideActionWhileVisible="[data-landing-hero-cta]"
                isTransparentAtTop
                primaryAction={
                  <OpenChristmasFlowButton
                    className="h-11 px-5 text-sm"
                    size={ButtonSize.PUBLIC}
                  >
                    {copy.nav.cta}
                  </OpenChristmasFlowButton>
                }
              />
            }
          >
            {content}
          </PublicShell>
        ) : (
          content
        )}
      </ChristmasGalleryProvider>
    </ChristmasFlowProvider>
  );
}
