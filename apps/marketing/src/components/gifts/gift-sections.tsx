import type { GiftSection } from '@data/gift-manifest';
import type { GiftLink } from '@data/gift-pages';
import { CardPadding, CardVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import Card from '@ui/card/Card';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import { FilmCastCompare } from '@web-components/christmas/film-cast-compare';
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
/** Cards about people read best three to a row. */
const RECIPIENT_COLUMNS = (count: number) =>
  count < 4 ? COLUMNS[count] : 'sm:grid-cols-2 lg:grid-cols-3';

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
 * Stills that always close into a rectangle: an odd number gives its first
 * picture the room of several.
 */
const GALLERY: Record<number, { grid: string; lead?: string }> = {
  2: { grid: 'md:grid-cols-2' },
  3: { grid: 'md:grid-cols-3', lead: 'md:row-span-2 md:aspect-auto' },
  4: { grid: 'md:grid-cols-2' },
  5: { grid: 'md:grid-cols-4', lead: 'md:row-span-2 md:aspect-auto' },
  6: { grid: 'md:grid-cols-3' },
  7: { grid: 'md:grid-cols-3', lead: 'md:col-span-3 md:aspect-[21/9]' },
  8: { grid: 'md:grid-cols-4' },
  9: { grid: 'md:grid-cols-4', lead: 'md:row-span-2 md:aspect-auto' },
};

export function GiftGallery({ gallery }: { gallery: GiftSection<'gallery'> }) {
  const { grid, lead } = GALLERY[gallery.items.length] ?? GALLERY[2];
  return (
    <Section description={gallery.description} title={gallery.title}>
      <ul className={cn('grid grid-cols-2 gap-3 md:gap-4', grid)}>
        {gallery.items.map(({ alt, image }, index) => (
          <li
            className={cn(
              'relative aspect-[16/10] overflow-hidden rounded-2xl bg-card',
              lead && index === 0 && `col-span-2 md:rounded-3xl ${lead}`,
            )}
            key={image}
          >
            <GiftPicture
              alt={alt}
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

/** The example, set like the letter it stands for. */
export function GiftLetter({ label, text }: { label: string; text: string }) {
  return (
    <figure className="relative rounded-3xl bg-foreground p-8 text-background shadow-lg md:p-14">
      <figcaption className="text-sm font-medium">{label}</figcaption>
      <blockquote className="mt-5 whitespace-pre-line font-serif text-2xl leading-snug md:text-3xl">
        {text}
      </blockquote>
    </figure>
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
            className="overflow-hidden text-start"
            key={title}
            padding={CardPadding.NONE}
            variant={CardVariant.BORDERED}
          >
            {hasImages && image && (
              <div className="relative aspect-[4/3]">
                <GiftPicture
                  sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                  src={image}
                />
              </div>
            )}
            <div className="p-6">
              <span className="flex size-9 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground">
                {index + 1}
              </span>
              <Heading as="h3" className="mt-5" size="lg">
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
  return (
    <Section description={description} id="recipients" isBand title={title}>
      <ul className={cn('grid gap-4', RECIPIENT_COLUMNS(links.length))}>
        {links.map((link) => (
          <li key={link.path}>
            <a
              className="block h-full rounded-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              href={link.path}
            >
              <Card
                className="h-full overflow-hidden text-start"
                isInteractive
                padding={CardPadding.NONE}
                variant={CardVariant.BORDERED}
              >
                {hasImages && (
                  <div className="relative aspect-video">
                    {link.image ? (
                      <GiftPicture
                        sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                        src={link.image}
                      />
                    ) : (
                      <GiftMedallion slug={link.slug} subject={link.subject} />
                    )}
                  </div>
                )}
                <div className="p-6">
                  <Heading
                    as="h3"
                    className="flex items-start justify-between gap-4 font-serif font-normal"
                    size="xl"
                  >
                    {link.title}
                    <ArrowRight
                      aria-hidden="true"
                      className="mt-1.5 size-4 shrink-0 text-primary rtl:-scale-x-100"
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
export function GiftTiers({ tiers }: { tiers: GiftSection<'tiers'> }) {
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
        {tiers.items.map(({ description, features, name, price }) => (
          <Card
            as="li"
            className="text-start"
            key={name}
            padding={CardPadding.LG}
            variant={CardVariant.BORDERED}
          >
            <Heading as="h3" size="xl">
              {name}
            </Heading>
            {description && (
              <Text as="p" className="mt-2" color="muted" size="sm">
                {description}
              </Text>
            )}
            <Price>{price}</Price>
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
            className="overflow-hidden text-start"
            key={name}
            padding={CardPadding.NONE}
            variant={CardVariant.BORDERED}
          >
            {hasImages && image && (
              <div className="relative aspect-square">
                <GiftPicture
                  sizes="(max-width: 640px) 100vw, 33vw"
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
      <Card
        className="text-start"
        padding={CardPadding.LG}
        variant={CardVariant.BORDERED}
      >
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
}: {
  guarantee: GiftSection<'guarantee'>;
}) {
  const { description, image, title } = guarantee;
  return (
    <section className="container mx-auto px-6 pb-16 md:pb-24">
      <div className="relative isolate overflow-hidden rounded-3xl border border-border bg-card px-6 py-14 text-center md:px-16 md:py-20">
        {image && (
          <>
            <GiftPicture className="-z-10" sizes="100vw" src={image} />
            <div className="absolute inset-0 -z-10 bg-background/80" />
          </>
        )}
        <ShieldCheck
          aria-hidden="true"
          className="mx-auto mb-5 size-5 text-primary"
        />
        <Heading as="h2" className="font-serif font-normal" size="3xl">
          {title}
        </Heading>
        <Text as="p" className="mx-auto mt-4 max-w-2xl" variant="lede">
          {description}
        </Text>
      </div>
    </section>
  );
}
