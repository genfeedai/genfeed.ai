import {
  ButtonSize,
  ButtonVariant,
  CardPadding,
  CardVariant,
} from '@genfeedai/contracts';
import type {
  ChristmasRecipient,
  EventPageConfig,
} from '@genfeedai/contracts/constants';
import Card from '@ui/card/Card';
import { Button } from '@ui/primitives/button';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import { fillCopy } from '@website-src/i18n/copy/christmas';
import type { ChristmasCopy } from '@website-src/i18n/copy/christmas-types';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import { localizedPath } from '@website-src/i18n/locale-pages';
import { ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { ChristmasBackdrop } from './christmas-festive';
import { ChristmasFlowProvider } from './christmas-flow';
import ChristmasFooter from './christmas-footer';
import { packPrice } from './christmas-format';
import { CHRISTMAS_PHOTOS_PATH } from './christmas-page-data';
import ChristmasPageShell from './christmas-page-shell';
import ChristmasPageViewed from './christmas-page-viewed';
import ChristmasTile from './christmas-tile';
import { filmCopy } from './film-copy';
import { FilmClose, FilmHero, FilmOffer } from './film-landing';
import { FilmStart } from './film-start';

export interface ChristmasLandingProps {
  recipient?: ChristmasRecipient;
  config: EventPageConfig;
  copy: ChristmasCopy;
  /**
   * English /christmas brings its own slim top bar. A translated page sits
   * inside the language layout, which already has the site's.
   */
  isStandalone?: boolean;
  locale: MarketingLocale;
}

/**
 * /christmas: the personalized film, and only the film. The photo packs have
 * their own page, offered once in a small card before the answers.
 */
export default function ChristmasLanding({
  config,
  copy,
  recipient,
  isStandalone = false,
  locale,
}: ChristmasLandingProps): React.ReactElement {
  const { t } = filmCopy(locale);
  const looks = config.looks.filter((look) => look.coverUrl).slice(0, 3);

  return (
    <ChristmasFlowProvider config={config} copy={copy} locale={locale}>
      <ChristmasPageShell
        filmEntry
        isStandalone={isStandalone}
        locale={locale}
        primaryAction={
          <FilmStart
            className="h-11 px-5 text-sm max-md:h-auto max-md:px-3 max-md:text-xs max-md:tracking-label"
            locale={locale}
            recipient={recipient}
            size={ButtonSize.PUBLIC}
          />
        }
      >
        <ChristmasPageViewed surface="landing" />

        <div className="relative isolate overflow-hidden">
          <ChristmasBackdrop />
          <FilmHero
            isStandalone={isStandalone}
            locale={locale}
            recipient={recipient}
          />
        </div>

        <FilmOffer locale={locale} recipient={recipient} />

        <section className="container mx-auto px-6 pb-16 md:pb-24">
          <Card padding={CardPadding.LG} variant={CardVariant.BORDERED}>
            <div className="grid items-center gap-8 md:grid-cols-[1fr_1.4fr] md:gap-12">
              <div aria-hidden="true" className="grid grid-cols-3 gap-2">
                {looks.map((look) => (
                  <ChristmasTile
                    coverUrl={look.coverUrl}
                    key={look.key}
                    lookKey={look.key}
                  />
                ))}
              </div>
              <div className="min-w-0">
                <Text as="p" className="text-primary" variant="eyebrow">
                  {copy.hero.kicker}
                </Text>
                <Heading as="h2" className="mt-3" size="3xl">
                  {copy.hero.title}
                </Heading>
                <Text as="p" className="mt-3" color="muted">
                  {copy.hero.lead}
                </Text>
                <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-5">
                  <Button
                    asChild
                    className="w-full sm:w-auto"
                    variant={ButtonVariant.SECONDARY}
                  >
                    <Link href={localizedPath(CHRISTMAS_PHOTOS_PATH, locale)}>
                      {t('photosCta')}
                      <ArrowRight aria-hidden="true" className="size-4" />
                    </Link>
                  </Button>
                  <Text as="p" color="subtle-70" size="sm">
                    {fillCopy(copy.hero.priceNote, {
                      price: packPrice(config, 1, locale),
                    })}
                  </Text>
                </div>
              </div>
            </div>
          </Card>
        </section>

        <FilmClose locale={locale} recipient={recipient} />

        <ChristmasFooter copy={copy} />
      </ChristmasPageShell>
    </ChristmasFlowProvider>
  );
}
