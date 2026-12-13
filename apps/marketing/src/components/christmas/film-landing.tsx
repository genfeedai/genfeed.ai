import {
  ButtonSize,
  ButtonVariant,
  CardPadding,
  CardVariant,
} from '@genfeedai/contracts';
import {
  CHRISTMAS_FILM,
  FILM_ADDONS,
  FILM_RECIPIENTS,
  FILM_TIERS,
  type FilmAddon,
  type FilmRecipient,
  type FilmTier,
  getEventCurrency,
} from '@genfeedai/contracts/constants';
import { cn } from '@genfeedai/helpers';
import { cdnAsset } from '@helpers/media/cdn/cdn.helper';
import Card from '@ui/card/Card';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { Heading } from '@ui/typography/heading';
import { MetaLine } from '@ui/typography/meta-line';
import { Text } from '@ui/typography/text';
import FaqGrid from '@web-components/content/FaqGrid';
import SectionHeader from '@web-components/marketing/SectionHeader';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import { localizedPath } from '@website-src/i18n/locale-pages';
import {
  ArrowRight,
  BookOpen,
  CalendarCheck,
  Check,
  Clock,
  Gift,
  type LucideIcon,
  Mail,
  Music,
  PenLine,
  Radio,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { filmDuration, formatPrice } from './christmas-format';
import { filmCopy } from './film-copy';
import { FilmStart } from './film-start';

export interface FilmLandingProps {
  locale: MarketingLocale;
  recipient?: FilmRecipient;
}

export interface FilmHeroProps extends FilmLandingProps {
  /** The standalone top bar floats over the hero, so the hero clears it. */
  isStandalone?: boolean;
}

type FilmPhrase = Parameters<ReturnType<typeof filmCopy>['t']>[0];

/** Anchor of the film versions, for the hero's second button. */
const VERSIONS_ID = 'film-versions';

const SECTION = 'container mx-auto px-6 py-16 md:py-24';

const GOLD =
  'text-[#f4b942]'; /* design-system-allow-content-color -- Christmas gold */

const RED_STEP =
  'bg-[#c8102e] text-white'; /* design-system-allow-content-color -- Christmas red */

/** Frames from example films, drawn with the template and style of a paid film. */
const film = (path: string) =>
  cdnAsset(`/assets/events/christmas/film/${path}`);

type Scene =
  | 'couple-market'
  | 'couple-window'
  | 'family-morning'
  | 'grand-kitchen'
  | 'grand-ornament'
  | 'hero-tv'
  | 'kid-forest'
  | 'kid-moon';

const scene = (key: Scene) => film(`scenes/${key}.webp`);

/** The gallery leads with one large frame, then four smaller ones. */
const GALLERY: Scene[] = [
  'grand-ornament',
  'couple-market',
  'kid-moon',
  'family-morning',
  'grand-kitchen',
];

/** Short animated moments; each poster is the clip's first frame. */
const CLIPS = ['couple-window', 'kid-forest'] as const;

/** An example photo beside the character drawn from it. */
const CAST = ['couple', 'grandparents', 'family'] as const;

const FACTS: { icon: LucideIcon; key: FilmPhrase }[] = [
  { icon: Gift, key: 'factFree' },
  { icon: PenLine, key: 'factReview' },
  { icon: Clock, key: 'factFast' },
  { icon: ShieldCheck, key: 'factRefund' },
];

const STEPS: { body: FilmPhrase; image: string; title: FilmPhrase }[] = [
  { body: 'step1Body', image: film('photos/family.webp'), title: 'step1Title' },
  {
    body: 'step2Body',
    image: film('posters/cp-market.webp'),
    title: 'step2Title',
  },
  { body: 'step3Body', image: scene('grand-kitchen'), title: 'step3Title' },
  { body: 'step4Body', image: scene('family-morning'), title: 'step4Title' },
];

const RECIPIENT_SCENES: Record<FilmRecipient, Scene> = {
  everything: 'couple-window',
  grandparents: 'grand-ornament',
  kids: 'kid-moon',
  mum: 'grand-kitchen',
  parents: 'family-morning',
  partner: 'couple-market',
};

/** A longer film has more scenes, so its strip shows more frames. */
const TIER_FRAMES: Record<FilmTier, Scene[]> = {
  classic: ['couple-market', 'couple-window', 'kid-moon'],
  extended: ['couple-market', 'couple-window', 'kid-moon', 'family-morning'],
  keepsake: [
    'couple-market',
    'couple-window',
    'kid-moon',
    'family-morning',
    'grand-ornament',
  ],
};

/** What every film length includes; the lengths differ in scenes only. */
const INCLUDED: FilmPhrase[] = [
  'incNarration',
  'incAnimated',
  'incReview',
  'incMp4',
];

const ADDON_ICONS: Record<FilmAddon, LucideIcon> = {
  book: BookOpen,
  extraPerson: UserPlus,
  letter: Mail,
  radio: Radio,
  song: Music,
};

const FAQ: { answer: FilmPhrase; question: FilmPhrase }[] = [
  { answer: 'freeA', question: 'freeQ' },
  { answer: 'photoA', question: 'photoQ' },
  { answer: 'petA', question: 'petQ' },
  { answer: 'editA', question: 'editQ' },
  { answer: 'timeA', question: 'timeQ' },
  { answer: 'deliverA', question: 'deliverQ' },
  { answer: 'guarantee', question: 'refundQ' },
];

const MOST_CHOSEN_TIER: FilmTier = 'keepsake';

function isBeforeCutoff(): boolean {
  return Date.now() <= Date.parse(CHRISTMAS_FILM.cutoff);
}

function ExampleBadge({ label }: { label: string }) {
  return (
    <Badge
      casing="normal"
      className="absolute left-3 top-3 z-10"
      shape="pill"
      size="lg"
      variant="overlay"
    >
      {label}
    </Badge>
  );
}

/** The film's sample once there is one; until then an example frame. */
function FilmShowcase({ locale }: { locale: MarketingLocale }) {
  const { t } = filmCopy(locale);
  return (
    <figure className="relative aspect-[16/10] w-full overflow-hidden rounded-3xl border border-border bg-card">
      {CHRISTMAS_FILM.sampleUrl ? (
        <video
          className="size-full object-cover"
          controls
          playsInline
          poster={scene('hero-tv')}
          preload="metadata"
          src={CHRISTMAS_FILM.sampleUrl}
        >
          <track kind="captions" />
        </video>
      ) : (
        <Image
          alt=""
          className="object-cover"
          fill
          priority
          sizes="(max-width: 1024px) 100vw, 55vw"
          src={scene('hero-tv')}
        />
      )}
      <ExampleBadge label={t('example')} />
    </figure>
  );
}

/** The film offer above the fold: promise, free poster, price and deadline. */
export function FilmHero({
  isStandalone = false,
  locale,
  recipient,
}: FilmHeroProps) {
  const { t, gift, example } = filmCopy(locale);
  const currency = getEventCurrency(locale);
  const fromPrice = formatPrice(
    Math.min(
      ...FILM_TIERS.map((k) => CHRISTMAS_FILM.tiers[k].prices[currency]),
    ),
    locale,
  );
  return (
    <section
      className={cn(
        'container mx-auto grid items-center gap-10 px-6 pb-14 md:pb-20 lg:grid-cols-[1fr_1.15fr] lg:gap-14',
        isStandalone ? 'pt-28 md:pt-36' : 'pt-10 md:pt-16',
      )}
    >
      <div className="min-w-0">
        <Text as="p" className={GOLD} variant="eyebrow">
          {t('preview')}
        </Text>
        <Heading as="h1" className="mt-4 font-serif font-normal" size="display">
          {recipient ? gift(recipient) : t('title')}
        </Heading>
        <Text as="p" className="mt-6 max-w-xl" variant="lede">
          {recipient ? example(recipient) : t('intro')}
        </Text>
        <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
          <FilmStart
            className="w-full sm:w-auto"
            locale={locale}
            recipient={recipient}
            size={ButtonSize.PUBLIC}
          />
          <Button
            asChild
            className="w-full sm:w-auto"
            size={ButtonSize.PUBLIC}
            variant={ButtonVariant.SECONDARY}
          >
            <a href={`#${VERSIONS_ID}`}>{t('seePrices')}</a>
          </Button>
        </div>
        <Text
          as="p"
          className="mt-5 flex items-center gap-2"
          color="subtle-70"
          size="sm"
        >
          <CalendarCheck
            aria-hidden="true"
            className={cn('size-4 shrink-0', GOLD)}
          />
          <MetaLine
            isInline
            items={[
              <>
                {t('from')} {fromPrice}
              </>,
              t(isBeforeCutoff() ? 'deadline' : 'late'),
            ]}
          />
        </Text>
        <ul className="mt-6 grid gap-x-6 gap-y-2.5 text-sm sm:grid-cols-2">
          {FACTS.map(({ icon: Icon, key }) => (
            <li className="flex items-center gap-2.5" key={key}>
              <Icon
                aria-hidden="true"
                className={cn('size-4 shrink-0', GOLD)}
              />
              <span>{t(key)}</span>
            </li>
          ))}
        </ul>
      </div>
      <FilmShowcase locale={locale} />
    </section>
  );
}

/** Frames from example films, then two moments in motion. */
function FilmScenes({ locale }: { locale: MarketingLocale }) {
  const { t } = filmCopy(locale);
  return (
    <section className={SECTION}>
      <SectionHeader
        className="mb-10 md:mb-14"
        description={t('scenesLede')}
        title={t('scenesTitle')}
      />
      <ul className="grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-4">
        {GALLERY.map((key, index) => (
          <li
            className={cn(
              'relative aspect-[16/10] overflow-hidden rounded-2xl bg-card',
              index === 0 &&
                'col-span-2 md:row-span-2 md:aspect-auto md:rounded-3xl',
            )}
            key={key}
          >
            <Image
              alt=""
              className="object-cover"
              fill
              sizes={
                index === 0
                  ? '(max-width: 768px) 100vw, 50vw'
                  : '(max-width: 768px) 50vw, 25vw'
              }
              src={scene(key)}
            />
          </li>
        ))}
      </ul>

      <div className="mt-16 md:mt-24">
        <SectionHeader
          className="mb-10 md:mb-14"
          description={t('motionLede')}
          title={t('motionTitle')}
        />
        <ul className="grid gap-4 md:grid-cols-2">
          {CLIPS.map((clip) => (
            <li
              className="relative aspect-video overflow-hidden rounded-3xl border border-border bg-card"
              key={clip}
            >
              <video
                autoPlay
                className="size-full object-cover"
                data-film-clip={clip}
                loop
                muted
                playsInline
                poster={film(`clips/${clip}.webp`)}
                preload="metadata"
                src={film(`clips/${clip}.mp4`)}
              />
              <ExampleBadge label={t('example')} />
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/** Where the photo comes in: an example photo beside the character drawn from it. */
function FilmCast({ locale }: { locale: MarketingLocale }) {
  const { t } = filmCopy(locale);
  return (
    <div className="border-y border-border bg-card/40">
      <section className={SECTION}>
        <SectionHeader
          className="mb-10 md:mb-14"
          description={t('photoLede')}
          title={t('photoTitle')}
        />
        <ul className="grid gap-6 md:grid-cols-3 md:gap-4">
          {CAST.map((who) => (
            <li className="grid grid-cols-2 gap-2" key={who}>
              {[
                { label: t('yourPhoto'), src: film(`photos/${who}.webp`) },
                { label: t('inFilm'), src: film(`characters/${who}.webp`) },
              ].map(({ label, src }) => (
                <figure
                  className="relative aspect-[4/5] overflow-hidden rounded-2xl bg-card"
                  key={src}
                >
                  <Image
                    alt=""
                    className="object-cover"
                    fill
                    sizes="(max-width: 768px) 50vw, 16vw"
                    src={src}
                  />
                  <Badge
                    casing="normal"
                    className="absolute bottom-2.5 left-2.5"
                    shape="pill"
                    size="lg"
                    variant="overlay"
                  >
                    {label}
                  </Badge>
                </figure>
              ))}
            </li>
          ))}
        </ul>
        <Text as="p" className="mt-6 text-center" color="subtle-70" size="sm">
          {t('photoNote')}
        </Text>
      </section>
    </div>
  );
}

/** The film offer below the hero: scenes, photos, steps, recipients, versions and extras. */
export function FilmOffer({ locale, recipient }: FilmLandingProps) {
  const { t, gift, example } = filmCopy(locale);
  const currency = getEventCurrency(locale);
  return (
    <>
      <FilmScenes locale={locale} />

      <FilmCast locale={locale} />

      <section className={SECTION}>
        <SectionHeader className="mb-10 md:mb-14" title={t('how')} />
        <ol className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map(({ body, image, title }, index) => (
            <Card
              as="li"
              className="overflow-hidden"
              key={title}
              padding={CardPadding.NONE}
              variant={CardVariant.BORDERED}
            >
              <div className="relative aspect-[4/3] bg-card">
                <Image
                  alt=""
                  className="object-cover object-top"
                  fill
                  sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 25vw"
                  src={image}
                />
                <span
                  className={cn(
                    'absolute left-3 top-3 flex size-9 items-center justify-center rounded-full text-sm font-semibold',
                    RED_STEP,
                  )}
                >
                  {index + 1}
                </span>
              </div>
              <div className="p-6">
                <Heading as="h3" size="xl">
                  {t(title)}
                </Heading>
                <Text
                  as="p"
                  className="mt-2 leading-relaxed"
                  color="muted"
                  size="sm"
                >
                  {t(body)}
                </Text>
              </div>
            </Card>
          ))}
        </ol>
      </section>

      <section className={cn(SECTION, 'pt-0 md:pt-0')}>
        <SectionHeader className="mb-10 md:mb-14" title={t('who')} />
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FILM_RECIPIENTS.map((r) => (
            <li key={r}>
              <Link
                aria-current={r === recipient ? 'page' : undefined}
                className="block h-full"
                href={localizedPath(`/christmas/${r}`, locale)}
              >
                <Card
                  className="h-full overflow-hidden"
                  isInteractive
                  isSelected={r === recipient}
                  padding={CardPadding.NONE}
                  variant={CardVariant.BORDERED}
                >
                  <div className="relative aspect-video bg-card">
                    <Image
                      alt=""
                      className="object-cover"
                      fill
                      sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                      src={scene(RECIPIENT_SCENES[r])}
                    />
                  </div>
                  <div className="p-6">
                    <span className="flex items-start justify-between gap-4">
                      <Heading
                        as="h3"
                        className="font-serif font-normal"
                        size="xl"
                      >
                        {gift(r)}
                      </Heading>
                      <ArrowRight
                        aria-hidden="true"
                        className="mt-1 size-4 shrink-0 text-muted-foreground"
                      />
                    </span>
                    <Text
                      as="p"
                      className="mt-3 leading-relaxed"
                      color="muted"
                      size="sm"
                    >
                      {example(r)}
                    </Text>
                  </div>
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <div className="border-y border-border bg-card/40">
        <section className={cn(SECTION, 'scroll-mt-20')} id={VERSIONS_ID}>
          <SectionHeader
            className="mb-10 md:mb-14"
            description={t('versionsLede')}
            title={t('versions')}
          />
          <ul className="grid gap-4 md:grid-cols-3">
            {FILM_TIERS.map((k) => {
              const isMostChosen = k === MOST_CHOSEN_TIER;
              return (
                <Card
                  as="li"
                  className="overflow-hidden"
                  isSelected={isMostChosen}
                  key={k}
                  padding={CardPadding.NONE}
                  variant={CardVariant.BORDERED}
                >
                  <div aria-hidden="true" className="flex h-28 gap-1 p-2">
                    {TIER_FRAMES[k].map((frame) => (
                      <div
                        className="relative flex-1 overflow-hidden rounded-lg bg-card"
                        key={frame}
                      >
                        <Image
                          alt=""
                          className="object-cover"
                          fill
                          sizes="(max-width: 768px) 20vw, 7vw"
                          src={scene(frame)}
                        />
                      </div>
                    ))}
                  </div>
                  <div className="px-6 pb-6 pt-4 md:px-8 md:pb-8">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-4xl font-semibold tabular-nums">
                        {filmDuration(k)}
                      </span>
                      {isMostChosen ? (
                        <Badge
                          casing="normal"
                          shape="pill"
                          size="lg"
                          variant="inverse"
                        >
                          {t('popular')}
                        </Badge>
                      ) : null}
                    </div>
                    <Text as="p" className="mt-1" color="muted" size="sm">
                      {CHRISTMAS_FILM.tiers[k].scenes} {t('scenes')}
                    </Text>
                    <p className="mt-6 text-3xl font-semibold tabular-nums">
                      {formatPrice(
                        CHRISTMAS_FILM.tiers[k].prices[currency],
                        locale,
                      )}
                    </p>
                    <ul className="mt-6 space-y-3 border-t border-border pt-6 text-sm">
                      {INCLUDED.map((key) => (
                        <li className="flex items-start gap-2.5" key={key}>
                          <Check
                            aria-hidden="true"
                            className={cn('mt-0.5 size-4 shrink-0', GOLD)}
                          />
                          <span>{t(key)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </Card>
              );
            })}
          </ul>
          <div className="mt-10 flex flex-col items-center gap-3 text-center">
            <FilmStart
              className="w-full sm:w-auto"
              locale={locale}
              recipient={recipient}
              size={ButtonSize.PUBLIC}
            />
            <Text as="p" color="subtle-70" size="sm">
              {t('preview')}
            </Text>
          </div>
        </section>
      </div>

      <section className={SECTION}>
        <SectionHeader
          className="mb-10 md:mb-14"
          description={t('extrasLede')}
          title={t('extras')}
        />
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {FILM_ADDONS.map((k) => {
            const Icon = ADDON_ICONS[k];
            return (
              <Card
                as="li"
                className="flex flex-col"
                key={k}
                padding={CardPadding.LG}
                variant={CardVariant.BORDERED}
              >
                <Icon aria-hidden="true" className={cn('size-6', GOLD)} />
                <Text as="p" className="mt-4 flex-1" weight="medium">
                  {t(k)}
                </Text>
                <Text
                  as="p"
                  className="mt-3 tabular-nums"
                  color="muted"
                  size="sm"
                >
                  {formatPrice(CHRISTMAS_FILM.addons[k][currency], locale)}
                </Text>
              </Card>
            );
          })}
        </ul>
      </section>
    </>
  );
}

/** Answers and the money-back promise, closing the film offer. */
export function FilmClose({ locale, recipient }: FilmLandingProps) {
  const { t } = filmCopy(locale);
  return (
    <>
      <section className={SECTION}>
        <SectionHeader className="mb-10 md:mb-14" title={t('faq')} />
        <FaqGrid
          items={FAQ.map(({ answer, question }) => ({
            answer: t(answer),
            question: t(question),
          }))}
        />
      </section>

      <section className="container mx-auto px-6 pb-16 md:pb-24">
        <div className="relative isolate overflow-hidden rounded-3xl border border-border">
          <Image
            alt=""
            className="-z-10 object-cover"
            fill
            sizes="(max-width: 1280px) 100vw, 1280px"
            src={scene('couple-window')}
          />
          <div className="absolute inset-0 -z-10 bg-background/70" />
          <div className="mx-auto flex max-w-3xl flex-col items-center px-6 py-16 text-center md:px-12 md:py-28">
            <ShieldCheck aria-hidden="true" className={cn('size-12', GOLD)} />
            <Heading
              as="h2"
              className="mt-6 font-serif font-normal"
              size="section"
            >
              {t('guaranteeTitle')}
            </Heading>
            <Text as="p" className="mt-5 max-w-xl" variant="lede">
              {t('guarantee')}
            </Text>
            <FilmStart
              className="mt-8 w-full sm:w-auto"
              locale={locale}
              recipient={recipient}
              size={ButtonSize.PUBLIC}
            />
            <Text as="p" className="mt-4" color="subtle-70" size="sm">
              {t(isBeforeCutoff() ? 'deadline' : 'late')}
            </Text>
          </div>
        </div>
      </section>
    </>
  );
}
