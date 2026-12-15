import { upcomingDates } from '@data/gift-calendar';
import { type GiftPage, giftHub } from '@data/gift-pages';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { EVENT_PAGES } from '@genfeedai/contracts/constants';
import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import { Button } from '@ui/primitives/button';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import { filmFromPrice } from '@web-components/christmas/christmas-format';
import { AccentTitle, FilmCard } from '@web-components/christmas/film-card';
import { filmCopy } from '@web-components/christmas/film-copy';
import { FilmStart } from '@web-components/christmas/film-start';
import FaqGrid from '@web-components/content/FaqGrid';
import type { CountdownParts } from '@web-components/events/event-countdown';
import SectionHeader from '@web-components/marketing/SectionHeader';
import { Check } from 'lucide-react';
import { GiftDates } from './gift-dates';
import { GiftDeadline } from './gift-deadline';
import { giftLabels } from './gift-labels';
import {
  GiftAddOns,
  GiftCast,
  GiftClips,
  GiftGallery,
  GiftGuarantee,
  GiftLetter,
  GiftPhotoPack,
  GiftRecipients,
  GiftSteps,
  GiftTiers,
} from './gift-sections';
import { GiftStartBar } from './gift-start-bar';
import { GiftMedallion, GiftPicture, giftMedia } from './gift-visual';

const UNITS: [keyof CountdownParts, string][] = [
  ['days', 'day'],
  ['hours', 'hour'],
  ['minutes', 'minute'],
  ['seconds', 'second'],
];

/** The plural unit names of a language, as a countdown labels its figures. */
function unitNames(locale: string): [keyof CountdownParts, string][] {
  return UNITS.map(([part, unit]) => {
    const words = new Intl.NumberFormat(locale, {
      style: 'unit',
      unit,
      unitDisplay: 'long',
    }).formatToParts(10);
    return [part, words.find(({ type }) => type === 'unit')?.value ?? unit];
  });
}

function HeroMedia({ page }: { page: GiftPage }) {
  const { cast, hero } = page.sections;
  const { order } = page;
  const image = hero?.image ?? page.ogImage;
  if (!image) {
    return (
      <div className="mx-auto aspect-square w-full max-w-72 md:max-w-sm lg:max-w-lg">
        <GiftMedallion
          className="bg-transparent bg-none p-0"
          slug={page.slug}
        />
      </div>
    );
  }
  const person = cast?.items[0];
  return (
    <FilmCard
      caption={hero?.caption}
      cast={
        person && {
          character: giftMedia(person.character),
          photo: giftMedia(person.photo),
        }
      }
      stamp={
        order && {
          className: 'bg-primary text-primary-foreground',
          label: filmCopy(order.locale, order.slug).t('from'),
          price: filmFromPrice(EVENT_PAGES[order.slug].film, order.locale),
        }
      }
    >
      {hero?.video ? (
        <VideoPlayer
          mediaClassName="object-cover"
          mediaProps={{ poster: giftMedia(image), preload: 'metadata' }}
          src={giftMedia(hero.video)}
        />
      ) : (
        <GiftPicture
          isPriority
          sizes="(max-width: 1024px) 100vw, 55vw"
          src={image}
        />
      )}
    </FilmCard>
  );
}

export interface GiftEventProps {
  now: number;
  page: GiftPage;
}

/**
 * The page of any event, in the order of a sales page. Every part but the
 * opening shows only with its content, so an event grows by adding copy.
 */
export function GiftEvent({ now, page }: GiftEventProps) {
  const { deadline, example, links, locale, order, sections } = page;
  const { subtitle, title } = page;
  const { addOns, cast, clips, faq, gallery, guarantee, hero } = sections;
  const { photoPack, recipientsHeading, steps, tiers } = sections;
  const labels = giftLabels[locale];
  const film = order && filmCopy(order.locale, order.slug).t;
  const isLate = Boolean(deadline && Date.parse(deadline.at) <= now);
  return (
    <>
      <div className="container mx-auto grid items-center gap-10 px-6 pb-16 pt-4 md:pb-24 md:pt-12 lg:grid-cols-[1fr_1.1fr] lg:gap-16">
        <div className="order-2 min-w-0 lg:order-1">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {hero?.title && (
              <Text as="p" variant="eyebrow">
                {title}
              </Text>
            )}
            <GiftDates dates={upcomingDates(page.dates, now)} locale={locale} />
          </div>
          <Heading
            as="h1"
            className="mt-4 font-serif font-normal"
            size="display"
          >
            <AccentTitle
              accent={hero?.titleAccent}
              title={hero?.title ?? title}
            />
          </Heading>
          <Text as="p" className="mt-6 max-w-xl" variant="lede">
            {subtitle}
          </Text>
          {deadline && !isLate && (
            <GiftDeadline
              at={deadline.at}
              label={deadline.label}
              units={unitNames(locale)}
            />
          )}
          <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
            {order && <FilmStart {...order} size={ButtonSize.PUBLIC} />}
            {links.length > 0 && (
              <Button
                asChild
                size={ButtonSize.PUBLIC}
                variant={order ? ButtonVariant.GHOST : ButtonVariant.DEFAULT}
              >
                <a href="#recipients">{labels.choosePerson}</a>
              </Button>
            )}
          </div>
          {film && (
            <Text as="p" className="mt-4" color="muted" size="sm">
              {film(isLate ? 'notGuaranteed' : 'preview')}
            </Text>
          )}
          {hero?.highlights && (
            <ul className="mt-7 flex flex-col gap-2.5 text-sm sm:flex-row sm:flex-wrap sm:gap-x-6">
              {hero.highlights.map((highlight) => (
                <li className="flex items-start gap-2" key={highlight}>
                  <Check
                    aria-hidden="true"
                    className="mt-0.5 size-4 shrink-0 text-primary"
                  />
                  {highlight}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="order-1 min-w-0 lg:order-2">
          <HeroMedia page={page} />
        </div>
      </div>
      {gallery && <GiftGallery gallery={gallery} />}
      {clips && <GiftClips clips={clips} />}
      {cast && <GiftCast cast={cast} dragLabel={labels.compare} />}
      {example && (
        <div className="container mx-auto px-6 py-16 md:py-24">
          <GiftLetter
            image={page.exampleImage}
            label={labels.example}
            slug={page.slug}
            text={example}
          />
        </div>
      )}
      {steps && <GiftSteps steps={steps} />}
      {links.length > 0 && (
        <GiftRecipients
          description={recipientsHeading?.description}
          links={links}
          title={recipientsHeading?.title ?? labels.whoFor}
        />
      )}
      {tiers && (
        <GiftTiers frames={gallery?.items} order={order} tiers={tiers} />
      )}
      {addOns && <GiftAddOns addOns={addOns} />}
      {photoPack && <GiftPhotoPack photoPack={photoPack} />}
      {faq && (
        <section className="container mx-auto px-6 py-16 md:py-24">
          <SectionHeader
            className="mb-10 md:mb-14"
            description={faq.description}
            title={faq.title}
          />
          <FaqGrid items={faq.items} />
        </section>
      )}
      {guarantee && <GiftGuarantee guarantee={guarantee} order={order} />}
      <div className="container mx-auto flex justify-center px-6 py-14">
        <Button
          asChild
          size={ButtonSize.PUBLIC}
          variant={ButtonVariant.SECONDARY}
        >
          <a href={giftHub(locale).path}>{labels.allGifts}</a>
        </Button>
      </div>
      {order && <GiftStartBar {...order} />}
    </>
  );
}
