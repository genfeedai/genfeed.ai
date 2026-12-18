import type { GiftSection } from '@data/gift-manifest';
import type { GiftLink } from '@data/gift-pages';
import type { GiftSlug } from '@data/gift-palette';
import type { GiftOrder } from '@data/gift-paths';
import { ButtonSize, CardPadding, CardVariant } from '@genfeedai/contracts';
import {
  EVENT_PAGES,
  FILM_TIERS,
  filmSceneCount,
  getEventCurrency,
} from '@genfeedai/contracts/constants';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import Card from '@ui/card/Card';
import { focusRingClassName } from '@ui/primitives/focus-ring';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import { formatPrice } from '@web-components/christmas/christmas-format';
import { FilmCastCompare } from '@web-components/christmas/film-cast-compare';
import { filmCopy } from '@web-components/christmas/film-copy';
import { FilmStart } from '@web-components/christmas/film-start';
import SectionHeader from '@web-components/marketing/SectionHeader';
import { ArrowRight, Check, ShieldCheck } from 'lucide-react';
import type { ReactNode } from 'react';
import { GiftMedallion, GiftPicture, giftMedia } from './gift-visual';

/** Grid columns by number of items, so a row never ends with a hole. */
const COLUMNS: Record<number, string> = {
  1: 'mx-auto max-w-4xl',
  2: 'md:grid-cols-2',
  3: 'md:grid-cols-3',
  4: 'sm:grid-cols-2 lg:grid-cols-4',
  5: 'sm:grid-cols-2 lg:grid-cols-5',
};
/**
 * Cards about people: up to three fill one row. More wrap, three or four to a
 * row so no card ends up alone, and a shorter last row sits in the middle.
 */
const recipientLayout = (count: number) => {
  if (count < 4)
    return {
      list: cn('grid', COLUMNS[count]),
      sizes: '(max-width: 768px) 100vw, 33vw',
    };
  const isFourToRow = count % 4 === 0 || count % 3 === 1;
  return {
    item: cn(
      'w-[calc(50%-0.5rem)]',
      isFourToRow
        ? 'lg:w-[calc(25%-0.75rem)]'
        : 'lg:w-[calc(33.333%-0.667rem)]',
    ),
    list: 'flex flex-wrap justify-center',
    sizes: '(max-width: 1024px) 50vw, 33vw',
  };
};

function Section({
  children,
  description,
  id,
  isBand,
  title,
}: {
  children: ReactNode;
  description?: string;
  id?: string;
  /** On a tinted band, to set it apart from its neighbours. */
  isBand?: boolean;
  title: string;
}) {
  return (
    <section
      className={cn(
        'scroll-mt-6',
        isBand && 'border-y border-border bg-card/40',
      )}
      id={id}
    >
      <div className="container mx-auto px-6 py-16 md:py-24">
        <SectionHeader
          className="mb-10 md:mb-14"
          description={description}
          title={title}
        />
        {children}
      </div>
    </section>
  );
}

/**
 * Stills that always close into a rectangle: where the count leaves room, the
 * first picture takes the place of several.
 */
const GALLERY: Record<number, { grid: string; lead?: string }> = {
  2: { grid: 'md:grid-cols-2' },
  3: { grid: 'md:grid-cols-3', lead: 'md:row-span-2 md:aspect-auto' },
  4: { grid: 'md:grid-cols-2' },
  5: { grid: 'md:grid-cols-4', lead: 'md:row-span-2 md:aspect-auto' },
  6: {
    grid: 'md:grid-cols-3',
    lead: 'md:row-span-2 md:aspect-auto',
  },
  7: { grid: 'md:grid-cols-3', lead: 'md:col-span-3 md:aspect-[21/9]' },
  8: { grid: 'md:grid-cols-4' },
  9: { grid: 'md:grid-cols-4', lead: 'md:row-span-2 md:aspect-auto' },
};

export function GiftGallery({ gallery }: { gallery: GiftSection<'gallery'> }) {
  const { grid, lead } = GALLERY[gallery.items.length] ?? GALLERY[2];
  // Two columns on a phone: whatever is left over takes the last row.
  const isUneven = (gallery.items.length + (lead ? 1 : 0)) % 2 === 1;
  return (
    <Section description={gallery.description} title={gallery.title}>
      <ul className={cn('grid grid-cols-2 gap-3 md:gap-4', grid)}>
        {gallery.items.map(({ alt, image }, index) => (
          <li
            className={cn(
              'group relative aspect-[16/10] overflow-hidden rounded-2xl bg-card shadow-lg',
              lead && index === 0 && `col-span-2 md:rounded-3xl ${lead}`,
              isUneven &&
                index === gallery.items.length - 1 &&
                'max-md:col-span-2',
            )}
            key={image}
          >
            <GiftPicture
              alt={alt}
              className="transition-transform duration-700 ease-out group-hover:scale-105 motion-reduce:transform-none"
              sizes="(max-width: 768px) 100vw, 50vw"
              src={image}
            />
          </li>
        ))}
      </ul>
    </Section>
  );
}

export function GiftClips({ clips }: { clips: GiftSection<'clips'> }) {
  const { items } = clips;
  return (
    <Section description={clips.description} title={clips.title}>
      <ul
        className={cn(
          'grid gap-4',
          items.length === 4 ? 'md:grid-cols-2' : COLUMNS[items.length],
        )}
      >
        {items.map(({ caption, poster, video }) => (
          <li key={`${video} ${poster}`}>
            <figure>
              <div className="aspect-video overflow-hidden rounded-3xl border border-border bg-card">
                <video
                  autoPlay
                  className="size-full object-cover"
                  loop
                  muted
                  playsInline
                  poster={giftMedia(poster)}
                  preload="metadata"
                  src={giftMedia(video)}
                />
              </div>
              {caption && (
                <figcaption className="px-2 pt-3 text-sm text-muted-foreground">
                  {caption}
                </figcaption>
              )}
            </figure>
          </li>
        ))}
      </ul>
    </Section>
  );
}

export function GiftCast({
  cast,
  dragLabel,
}: {
  cast: GiftSection<'cast'>;
  dragLabel: string;
}) {
  const { items } = cast;
  return (
    <Section description={cast.description} isBand title={cast.title}>
      <ul
        className={cn(
          'grid gap-8 md:gap-5',
          items.length === 1 ? 'mx-auto max-w-md' : COLUMNS[items.length],
          items.length === 2 && 'mx-auto max-w-4xl',
        )}
      >
        {items.map(({ character, name, photo }) => (
          <li key={`${name} ${photo}`}>
            {/* The divider runs from left to right in every language. */}
            <div dir="ltr">
              <FilmCastCompare
                characterSrc={giftMedia(character)}
                dragLabel={`${name}: ${dragLabel}`}
                inFilmLabel={cast.characterLabel}
                photoSrc={giftMedia(photo)}
                yourPhotoLabel={cast.photoLabel}
              />
            </div>
            <Text as="p" className="mt-4 text-center" weight="medium">
              {name}
            </Text>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** The example, set like the letter it stands for, beside the scene it became. */
export function GiftLetter({
  image,
  label,
  slug,
  text,
}: {
  image?: string;
  label: string;
  slug: GiftSlug;
  text: string;
}) {
  return (
    <div
      className={cn(
        'mx-auto grid items-center',
        image ? 'max-w-6xl lg:grid-cols-12' : 'max-w-4xl',
      )}
    >
      {image && (
        <div className="relative aspect-[16/10] rotate-1 overflow-hidden rounded-3xl border border-border shadow-lg lg:col-span-8 lg:col-start-5 lg:row-start-1">
          <GiftPicture sizes="(max-width: 1024px) 100vw, 60vw" src={image} />
        </div>
      )}
      <figure
        className={cn(
          'relative -rotate-1 rounded-2xl bg-foreground p-8 text-background shadow-lg md:p-12',
          image &&
            'mx-3 -mt-12 lg:col-span-6 lg:col-start-1 lg:row-start-1 lg:m-0',
        )}
      >
        <GiftMedallion
          className="absolute -top-8 end-6 size-20 rounded-full border border-border p-2 shadow-lg"
          slug={slug}
        />
        <figcaption className="text-sm font-medium">{label}</figcaption>
        <blockquote className="mt-5 whitespace-pre-line font-serif text-2xl leading-snug md:text-3xl">
          {text}
        </blockquote>
      </figure>
    </div>
  );
}

export function GiftSteps({ steps }: { steps: GiftSection<'steps'> }) {
  const { items } = steps;
  const hasImages = items.every(({ image }) => image);
  return (
    <Section description={steps.description} title={steps.title}>
      <ol className={cn('grid gap-4', COLUMNS[items.length])}>
        {items.map(({ description, image, title }, index) => (
          <Card
            as="li"
            className="relative overflow-hidden"
            key={title}
            padding={CardPadding.NONE}
            variant={CardVariant.BORDERED}
          >
            {hasImages && image && (
              <div className="relative aspect-[4/3]">
                <GiftPicture
                  className={index < 2 ? 'object-[50%_25%]' : undefined}
                  sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 25vw"
                  src={image}
                />
              </div>
            )}
            <div className="p-6">
              <span
                className={cn(
                  'flex size-9 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground',
                  hasImages ? 'absolute start-3 top-3 shadow-lg' : 'mb-5',
                )}
              >
                {index + 1}
              </span>
              <Heading as="h3" size="lg">
                {title}
              </Heading>
              <Text
                as="p"
                className="mt-2 leading-relaxed"
                color="muted"
                size="sm"
              >
                {description}
              </Text>
            </div>
          </Card>
        ))}
      </ol>
    </Section>
  );
}

export function GiftRecipients({
  description,
  links,
  title,
}: {
  description?: string;
  links: GiftLink[];
  title: string;
}) {
  // One picture among plain cards looks like a fault: the others then show
  // the event's illustration.
  const hasImages = links.some(({ image }) => image);
  const { item, list, sizes } = recipientLayout(links.length);
  return (
    <Section description={description} id="recipients" isBand title={title}>
      <ul className={cn('gap-4', list)}>
        {links.map((link) => (
          <li className={item} key={link.path}>
            <a
              className={cn('block h-full rounded-card', focusRingClassName)}
              href={link.path}
            >
              <Card
                className="h-full overflow-hidden"
                isInteractive
                padding={CardPadding.NONE}
                variant={CardVariant.BORDERED}
              >
                {hasImages && (
                  <div className="relative aspect-square">
                    {link.image ? (
                      <GiftPicture sizes={sizes} src={link.image} />
                    ) : (
                      <GiftMedallion slug={link.slug} subject={link.subject} />
                    )}
                  </div>
                )}
                <div className="p-4 sm:p-6">
                  <Heading
                    as="h3"
                    className="flex items-start justify-between gap-4 font-serif text-lg font-normal sm:text-xl"
                    size="xl"
                  >
                    {link.title}
                    <ArrowRight
                      aria-hidden="true"
                      className="mt-1.5 hidden size-4 shrink-0 text-primary sm:block rtl:-scale-x-100"
                    />
                  </Heading>
                  <Text
                    as="p"
                    className="mt-2 leading-relaxed"
                    color="muted"
                    size="sm"
                  >
                    {link.description}
                  </Text>
                </div>
              </Card>
            </a>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function Price({ children }: { children: string }) {
  return (
    <p className="mt-4 text-3xl font-semibold tabular-nums" dir="auto">
      {children}
    </p>
  );
}

/** Prices reach a page only once its event can be ordered (gift-pages.ts). */
const stillCount = (tier: (typeof FILM_TIERS)[number]) =>
  filmSceneCount(tier) / 4;

export function GiftTiers({
  frames = [],
  order,
  tiers,
}: {
  /** One still per four scenes, so a longer film shows a longer strip. */
  frames?: GiftSection<'gallery'>['items'];
  order?: GiftOrder;
  tiers: GiftSection<'tiers'>;
}) {
  const film =
    order && tiers.items.length === FILM_TIERS.length
      ? EVENT_PAGES[order.slug].film
      : undefined;
  const hasStrips =
    film && frames.length >= Math.max(...FILM_TIERS.map(stillCount));
  return (
    <Section description={tiers.description} title={tiers.title}>
      <ul
        className={cn(
          'grid gap-4',
          tiers.items.length === 1
            ? 'mx-auto max-w-md'
            : COLUMNS[tiers.items.length],
        )}
      >
        {tiers.items.map(({ description, features, name, price }, index) => (
          <Card
            as="li"
            className="flex flex-col"
            key={name}
            padding={CardPadding.LG}
            variant={CardVariant.BORDERED}
          >
            {hasStrips && (
              <div aria-hidden="true" className="mb-6 flex h-28 gap-1">
                {frames
                  .slice(0, stillCount(FILM_TIERS[index]))
                  .map(({ image }) => (
                    <div
                      className="relative flex-1 overflow-hidden rounded-lg bg-card"
                      key={image}
                    >
                      <GiftPicture
                        sizes="(max-width: 768px) 20vw, 7vw"
                        src={image}
                      />
                    </div>
                  ))}
              </div>
            )}
            <Heading as="h3" size="xl">
              {name}
            </Heading>
            {description && (
              <Text as="p" className="mt-2" color="muted" size="sm">
                {description}
              </Text>
            )}
            <Price>
              {order && film
                ? formatPrice(
                    film.tiers[FILM_TIERS[index]].prices[
                      getEventCurrency(order.locale)
                    ],
                    order.locale,
                  )
                : price}
            </Price>
            <ul className="mt-6 space-y-3 border-t border-border pt-6 text-sm">
              {features.map((feature) => (
                <li className="flex gap-3" key={feature}>
                  <Check
                    aria-hidden="true"
                    className="mt-0.5 size-4 shrink-0 text-primary"
                  />
                  {feature}
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </ul>
      {order && (
        <div className="mt-10 flex flex-col items-center gap-4 text-center">
          <FilmStart {...order} size={ButtonSize.PUBLIC} />
          <Text as="p" color="muted" size="sm">
            {filmCopy(order.locale, order.slug).t('preview')}
          </Text>
        </div>
      )}
    </Section>
  );
}

export function GiftAddOns({ addOns }: { addOns: GiftSection<'addOns'> }) {
  const { items } = addOns;
  const hasImages = items.every(({ image }) => image);
  return (
    <Section description={addOns.description} title={addOns.title}>
      <ul
        className={cn(
          'grid gap-3',
          items.length === 1 ? 'mx-auto max-w-md' : COLUMNS[items.length],
        )}
      >
        {items.map(({ description, image, name, price }) => (
          <Card
            as="li"
            className="overflow-hidden"
            key={name}
            padding={CardPadding.NONE}
            variant={CardVariant.BORDERED}
          >
            {hasImages && image && (
              <div className="relative aspect-[4/3]">
                <GiftPicture
                  sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 25vw"
                  src={image}
                />
              </div>
            )}
            <div className="p-5">
              <Heading as="h3" size="md">
                {name}
              </Heading>
              {description && (
                <Text as="p" className="mt-1" color="muted" size="sm">
                  {description}
                </Text>
              )}
              <p className="mt-3 font-semibold tabular-nums" dir="auto">
                {price}
              </p>
            </div>
          </Card>
        ))}
      </ul>
    </Section>
  );
}

export function GiftPhotoPack({
  photoPack,
}: {
  photoPack: GiftSection<'photoPack'>;
}) {
  const { description, images, title } = photoPack;
  return (
    <section className="container mx-auto px-6 py-16 md:py-24">
      <Card padding={CardPadding.LG} variant={CardVariant.BORDERED}>
        <div className="grid items-center gap-8 md:grid-cols-2 md:gap-12">
          <ul className="flex gap-3">
            {images.map((image) => (
              <li
                className="relative aspect-[3/4] flex-1 overflow-hidden rounded-2xl bg-muted"
                key={image}
              >
                <GiftPicture
                  sizes="(max-width: 768px) 50vw, 25vw"
                  src={image}
                />
              </li>
            ))}
          </ul>
          <div>
            <Heading as="h2" className="font-serif font-normal" size="3xl">
              {title}
            </Heading>
            <Text as="p" className="mt-4" variant="lede">
              {description}
            </Text>
          </div>
        </div>
      </Card>
    </section>
  );
}

export function GiftGuarantee({
  guarantee,
  order,
}: {
  guarantee: GiftSection<'guarantee'>;
  order?: GiftOrder;
}) {
  const { description, image, title } = guarantee;
  return (
    <section className="container mx-auto px-6 pb-16 md:pb-24">
      <Card
        className="isolate overflow-hidden"
        padding={CardPadding.NONE}
        variant={CardVariant.BORDERED}
      >
        {image && (
          <>
            <GiftPicture className="-z-10" sizes="100vw" src={image} />
            <div className="absolute inset-0 -z-10 bg-background/80" />
          </>
        )}
        <div className="flex flex-col items-center px-6 py-16 text-center md:px-16 md:py-28">
          <ShieldCheck
            aria-hidden="true"
            className="mb-6 size-12 text-primary"
          />
          <Heading as="h2" className="font-serif font-normal" size="section">
            {title}
          </Heading>
          <Text as="p" className="mt-5 max-w-2xl" variant="lede">
            {description}
          </Text>
          {order && (
            <FilmStart {...order} className="mt-8" size={ButtonSize.PUBLIC} />
          )}
        </div>
      </Card>
    </section>
  );
}
