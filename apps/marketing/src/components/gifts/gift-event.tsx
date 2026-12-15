import { upcomingDates } from '@data/gift-calendar';
import { type GiftPage, giftHub } from '@data/gift-pages';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import { Button } from '@ui/primitives/button';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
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
  const { hero } = page.sections;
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
  return (
    <figure className="rounded-3xl border border-border bg-card p-3 shadow-lg md:p-4">
      <div
        className={
          hero?.image
            ? 'relative aspect-video overflow-hidden rounded-2xl'
            : 'relative aspect-[40/21] overflow-hidden rounded-2xl'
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
      </div>
      {hero?.caption && (
        <figcaption className="px-1 pt-3 text-end font-serif text-sm italic text-muted-foreground">
          {hero.caption}
        </figcaption>
      )}
    </figure>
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
  const { deadline, example, links, locale, sections, subtitle, title } = page;
  const { addOns, cast, clips, faq, gallery, guarantee, hero } = sections;
  const { photoPack, recipientsHeading, steps, tiers } = sections;
  const labels = giftLabels[locale];
  return (
    <>
      <div className="container mx-auto grid items-center gap-10 px-6 pb-16 pt-4 md:pb-24 md:pt-12 lg:grid-cols-[1fr_1.1fr] lg:gap-16">
        <div className="order-2 min-w-0 lg:order-1">
          <GiftDates dates={upcomingDates(page.dates, now)} locale={locale} />
          <Heading
            as="h1"
            className="mt-4 font-serif font-normal"
            size="display"
          >
            {title}
          </Heading>
          <Text as="p" className="mt-6 max-w-xl" variant="lede">
            {subtitle}
          </Text>
          {deadline && Date.parse(deadline.at) > now && (
            <GiftDeadline
              at={deadline.at}
              label={deadline.label}
              units={unitNames(locale)}
            />
          )}
          {links.length > 0 && (
            <Button asChild className="mt-8" size={ButtonSize.PUBLIC}>
              <a href="#recipients">{labels.choosePerson}</a>
            </Button>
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
        <div className="container mx-auto max-w-4xl px-6 py-16 md:py-20">
          <GiftLetter label={labels.example} text={example} />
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
      {tiers && <GiftTiers tiers={tiers} />}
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
      {guarantee && <GiftGuarantee guarantee={guarantee} />}
      <div className="container mx-auto flex justify-center px-6 py-14">
        <Button
          asChild
          size={ButtonSize.PUBLIC}
          variant={ButtonVariant.SECONDARY}
        >
          <a href={giftHub(locale).path}>{labels.allGifts}</a>
        </Button>
      </div>
    </>
  );
}
