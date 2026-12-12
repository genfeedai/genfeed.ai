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
import { FilmLanding } from './film-landing';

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

/**
 * /christmas: one photo in, Christmas looks out. Mobile first, one call to
 * action repeated, and every section that is not the flow points a visitor
 * toward Genfeed itself.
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
        <FilmLanding locale={locale} recipient={recipient} />
        <section
          className={`container mx-auto flex flex-col gap-10 px-6 pb-16 md:flex-row md:items-center md:gap-14 md:pb-24 ${
            // The standalone bar floats over the hero, so the hero clears it.
            isStandalone ? 'pt-32 md:pt-28' : 'pt-12 md:pt-16'
          }`}
        >
          <div className="min-w-0 md:flex-1">
            <p
              className="text-xs font-semibold uppercase tracking-label text-[#f4b942]" /* design-system-allow-content-color -- Christmas gold */
            >
              {copy.hero.kicker}
            </p>
            <h2 className="mt-3 text-5xl font-semibold leading-none tracking-tight sm:text-6xl md:text-7xl">
              {copy.hero.title}
            </h2>
            <p className="mt-5 max-w-md text-lg text-foreground/70">
              {copy.hero.lead}
            </p>
            <div className="mt-7 flex flex-col items-start gap-3">
              <OpenChristmasFlowButton
                className="w-full sm:w-auto"
                data-landing-hero-cta
                size={ButtonSize.PUBLIC}
              >
                {copy.hero.cta}
              </OpenChristmasFlowButton>
              <p className="text-sm text-foreground/70">
                {fillCopy(copy.hero.priceNote, {
                  price: packPrice(config, 1, locale),
                })}
              </p>
            </div>
          </div>
          <div className="grid min-w-0 grid-cols-2 gap-2.5 md:flex-1">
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
        <h2 className="text-3xl font-semibold tracking-[-0.02em] sm:text-4xl">
          {copy.looks.title}
        </h2>
        <p className="mt-2 text-base text-foreground/70">{copy.looks.sub}</p>
        <ul className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {config.looks.map((look) => {
            const text = lookText(copy, look);
            return (
              <li key={look.key}>
                <ChristmasLookTile
                  coverUrl={look.coverUrl}
                  label={text.label}
                  lookKey={look.key}
                />
                <p className="mt-2 text-sm font-semibold">{text.label}</p>
                <p className="text-xs text-foreground/60">{text.description}</p>
              </li>
            );
          })}
        </ul>
      </section>

      <section className={SECTION}>
        <h2 className="text-3xl font-semibold tracking-[-0.02em] sm:text-4xl">
          {copy.how.title}
        </h2>
        <ol className="mt-6 grid gap-3 md:grid-cols-3">
          {copy.how.steps.map((step, index) => (
            <Card
              as="li"
              key={step.title}
              padding={CardPadding.XL}
              variant={CardVariant.BORDERED}
            >
              <span
                className="flex size-9 items-center justify-center rounded-full bg-[#c8102e] text-sm font-semibold text-white" /* design-system-allow-content-color -- Christmas red */
              >
                {index + 1}
              </span>
              <h3 className="mt-4 text-xl font-semibold">{step.title}</h3>
              <p className="mt-1.5 text-foreground/70">{step.body}</p>
            </Card>
          ))}
        </ol>
      </section>

      <section className={SECTION}>
        <h2 className="text-3xl font-semibold tracking-[-0.02em] sm:text-4xl">
          {copy.pricing.title}
        </h2>
        <ul className="mt-6 grid grid-cols-3 gap-2 sm:gap-3">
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
                <p className="text-2xl font-semibold tracking-[-0.02em] sm:text-3xl">
                  {formatPrice(pack.cents, locale)}
                </p>
                <p className="mt-1 text-sm text-foreground/70">
                  {photos(pack.photos)}
                </p>
                {isPopular ? (
                  <Badge
                    casing="normal"
                    className="mt-2"
                    shape="pill"
                    size="sm"
                    variant="overlay"
                  >
                    {copy.looksStep.popular}
                  </Badge>
                ) : null}
              </Card>
            );
          })}
        </ul>
        <p className="mt-4 text-sm text-foreground/70">{copy.pricing.note}</p>
      </section>

      <section className="container mx-auto px-6 pb-16">
        <div
          className="rounded-3xl bg-cover bg-center px-6 py-12 text-center text-white md:py-16" /* design-system-allow-content-color -- Christmas campaign band */
          style={{
            // The photo sits over the red and gold gradient, which stays while it loads.
            backgroundImage: `url(${BAND_BACKGROUND_URL}), ${BAND_GRADIENT}`,
          }}
        >
          <p className="text-3xl font-semibold leading-tight tracking-tight sm:text-5xl">
            {copy.band.titleLines[0]}
            <br />
            {copy.band.titleLines[1]}
          </p>
          <OpenChristmasFlowButton
            className="mt-6 w-full bg-white text-black hover:bg-white/90 sm:w-auto" /* design-system-allow-content-color -- Christmas campaign band */
            size={ButtonSize.PUBLIC}
          >
            {copy.band.cta}
          </OpenChristmasFlowButton>
        </div>
      </section>

      <footer className="container mx-auto flex flex-col items-center gap-3 px-6 pb-12 text-center text-sm text-foreground/70">
        <OpenChristmasResendButton
          className="normal-case"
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
