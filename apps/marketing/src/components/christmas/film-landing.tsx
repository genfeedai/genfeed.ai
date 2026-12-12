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
  getEventCurrency,
} from '@genfeedai/contracts/constants';
import { cn } from '@genfeedai/helpers';
import Card from '@ui/card/Card';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { Heading } from '@ui/typography/heading';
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
  Sparkles,
  UserPlus,
} from 'lucide-react';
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

const FACTS: { icon: LucideIcon; key: FilmPhrase }[] = [
  { icon: Gift, key: 'factFree' },
  { icon: PenLine, key: 'factReview' },
  { icon: Clock, key: 'factFast' },
  { icon: ShieldCheck, key: 'factRefund' },
];

const STEPS: { body: FilmPhrase; icon: LucideIcon; title: FilmPhrase }[] = [
  { body: 'step1Body', icon: PenLine, title: 'step1Title' },
  { body: 'step2Body', icon: Mail, title: 'step2Title' },
  { body: 'step3Body', icon: Sparkles, title: 'step3Title' },
];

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
  { answer: 'editA', question: 'editQ' },
  { answer: 'timeA', question: 'timeQ' },
  { answer: 'deliverA', question: 'deliverQ' },
  { answer: 'guarantee', question: 'refundQ' },
];

const MOST_CHOSEN_TIER = 'keepsake';

function isBeforeCutoff(): boolean {
  return Date.now() <= Date.parse(CHRISTMAS_FILM.cutoff);
}

function PaperWinter() {
  return (
    <svg viewBox="0 0 480 530" className="w-full" aria-hidden="true">
      <defs>
        <linearGradient id="twilight" x1="0" x2="0.7" y1="0" y2="1">
          <stop stopColor="#111935" />
          <stop offset="1" stopColor="#495c81" />
        </linearGradient>
        <clipPath id="arch">
          <path d="M22 509V235a218 218 0 0 1 436 0v274Z" />
        </clipPath>
        <path
          id="pine"
          d="M0 0l-22 64 10-4-22 46 12-4-23 42H45l-23-42 12 4-22-46 10 4Z"
        />
        <path id="star" d="M0-12 3-3 10 0 3 3 0 12-3 3-10 0-3-3Z" />
      </defs>
      <g clipPath="url(#arch)">
        <rect width="480" height="530" fill="url(#twilight)" />
        <circle cx="286" cy="158" r="67" fill="#ffefc1" />
        <circle cx="286" cy="158" r="83" fill="#ffefc1" opacity=".09" />
        <g fill="#fbe09b">
          {Array.from({ length: 48 }, (_, i) => i).map((i) => (
            <use
              key={`snow-${i * 37}`}
              href="#star"
              transform={`translate(${(i * 173) % 470},${(i * 73) % 385}) scale(${((i % 5) + 1) * 0.1})`}
            />
          ))}
        </g>
        <path
          fill="#8ca6c3"
          d="M0 300 84 212l80 95 59-66 37 40 122-119 110 128v241H0Z"
        />
        <path
          fill="#efeee9"
          d="m306 236 76-74 74 79-47-29-8 30-28-38-25 34-4-17Z"
        />
        <path fill="#dbe4ed" d="M0 347Q100 357 215 322T480 347V530H0Z" />
        <g fill="#26465a">
          <use href="#pine" transform="translate(103,173) scale(1.3)" />
          <use href="#pine" transform="translate(374,238)" />
          <use href="#pine" transform="translate(415,214)" />
        </g>
        <path fill="#b14739" d="M181 374v-76l45-47 46 47v76Z" />
        <path fill="#73373c" d="M272 298h59v76h-59Z" />
        <path fill="#34405c" d="m226 251 63 1 52 50h-69Z" />
        <path
          fill="none"
          stroke="#fff4dd"
          strokeWidth="13"
          strokeLinejoin="round"
          d="m173 307 53-56 55 54m-55-54h68l46 46"
        />
        <g fill="#ffda85">
          <path d="M215 320h22v48h-22zm74-5h25v24h-25zm-72-25h17v16h-17Z" />
          <use href="#star" x="226" y="215" />
        </g>
        <path fill="#f9f0e2" d="M0 364Q90 331 222 365T480 350V530H0Z" />
        <path
          fill="#b6cade"
          d="M220 363Q340 399 218 436T214 520H388Q215 473 290 439T228 363Z"
        />
        <g fill="#122d42">
          <use href="#pine" transform="translate(35,137) scale(2.4)" />
          <use href="#pine" transform="translate(112,300) scale(1.7)" />
          <use href="#pine" transform="translate(439,200) scale(2.2)" />
          <use href="#pine" transform="translate(365,337) scale(1.2)" />
        </g>
      </g>
      <path
        fill="none"
        stroke="#edcd86"
        strokeWidth="2"
        d="M12 519V235a228 228 0 0 1 456 0v284Z"
      />
    </svg>
  );
}

/** The film's sample, or until there is one, an example poster. */
function FilmPoster({ locale }: { locale: MarketingLocale }) {
  const { t } = filmCopy(locale);
  if (CHRISTMAS_FILM.sampleUrl) {
    return (
      <video
        className="mx-auto max-h-[70vh] w-full max-w-sm rounded-3xl"
        controls
        playsInline
        preload="metadata"
        src={CHRISTMAS_FILM.sampleUrl}
      >
        <track kind="captions" />
      </video>
    );
  }
  return (
    <figure className="relative mx-auto w-full max-w-sm rounded-3xl border border-border bg-card p-5 sm:p-6">
      <Badge
        casing="normal"
        className="absolute left-4 top-4 z-10"
        shape="pill"
        size="lg"
        variant="overlay"
      >
        {t('posterExample')}
      </Badge>
      <PaperWinter />
      <figcaption className="mt-5 text-center">
        <span className="block font-serif text-2xl sm:text-3xl">
          {t('posterTitle')}
        </span>
        <span
          className={cn('mt-2 block text-xs tracking-label uppercase', GOLD)}
        >
          {t('posterCredit')}
        </span>
      </figcaption>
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
    <>
      <section
        className={cn(
          'container mx-auto grid items-center gap-12 px-6 pb-14 md:grid-cols-[1.2fr_1fr] md:gap-16 md:pb-20',
          isStandalone ? 'pt-32 md:pt-40' : 'pt-12 md:pt-20',
        )}
      >
        <div className="min-w-0">
          <Text as="p" className={GOLD} variant="eyebrow">
            {t('preview')}
          </Text>
          <Heading
            as="h1"
            className="mt-4 font-serif font-normal"
            size="display"
          >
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
            <span>
              {t('from')} {fromPrice} ·{' '}
              {t(isBeforeCutoff() ? 'deadline' : 'late')}
            </span>
          </Text>
        </div>
        <FilmPoster locale={locale} />
      </section>

      <div className="container mx-auto px-6">
        <ul className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-border bg-border md:grid-cols-4">
          {FACTS.map(({ icon: Icon, key }) => (
            <li
              className="flex items-center gap-3 bg-background px-4 py-4 text-sm sm:px-5"
              key={key}
            >
              <Icon
                aria-hidden="true"
                className={cn('size-5 shrink-0', GOLD)}
              />
              <span>{t(key)}</span>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}

/** The film offer below the hero: steps, recipients, versions and extras. */
export function FilmOffer({ locale, recipient }: FilmLandingProps) {
  const { t, gift, example } = filmCopy(locale);
  const currency = getEventCurrency(locale);
  return (
    <>
      <section className={SECTION}>
        <SectionHeader className="mb-10 md:mb-14" title={t('how')} />
        <ol className="grid gap-4 md:grid-cols-3">
          {STEPS.map(({ body, icon: Icon, title }, index) => (
            <Card
              as="li"
              key={title}
              padding={CardPadding.XL}
              variant={CardVariant.BORDERED}
            >
              <div className="flex items-center justify-between">
                <span
                  className={cn(
                    'flex size-9 items-center justify-center rounded-full text-sm font-semibold',
                    RED_STEP,
                  )}
                >
                  {index + 1}
                </span>
                <Icon
                  aria-hidden="true"
                  className="size-5 text-muted-foreground"
                />
              </div>
              <Heading as="h3" className="mt-6" size="xl">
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
            </Card>
          ))}
        </ol>
      </section>

      <section className={SECTION}>
        <SectionHeader className="mb-10 md:mb-14" title={t('who')} />
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {FILM_RECIPIENTS.map((r) => (
            <li key={r}>
              <Link
                aria-current={r === recipient ? 'page' : undefined}
                className="block h-full"
                href={localizedPath(`/christmas/${r}`, locale)}
              >
                <Card
                  className="h-full"
                  isInteractive
                  isSelected={r === recipient}
                  padding={CardPadding.LG}
                  variant={CardVariant.BORDERED}
                >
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
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      </section>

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
                isSelected={isMostChosen}
                key={k}
                padding={CardPadding.XL}
                variant={CardVariant.BORDERED}
              >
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

      <section className={SECTION}>
        <SectionHeader
          className="mb-10 md:mb-14"
          description={t('extrasLede')}
          title={t('extras')}
        />
        <ul className="mx-auto max-w-2xl divide-y divide-border rounded-2xl border border-border">
          {FILM_ADDONS.map((k) => {
            const Icon = ADDON_ICONS[k];
            return (
              <li className="flex items-center gap-4 px-5 py-4" key={k}>
                <Icon
                  aria-hidden="true"
                  className={cn('size-5 shrink-0', GOLD)}
                />
                <Text
                  as="span"
                  className="min-w-0 flex-1"
                  size="sm"
                  weight="medium"
                >
                  {t(k)}
                </Text>
                <Text
                  as="span"
                  className="tabular-nums"
                  color="muted"
                  size="sm"
                >
                  {formatPrice(CHRISTMAS_FILM.addons[k][currency], locale)}
                </Text>
              </li>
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
        <div className="mx-auto flex max-w-3xl flex-col items-center rounded-3xl border border-border bg-card px-6 py-12 text-center md:px-12 md:py-16">
          <ShieldCheck aria-hidden="true" className={cn('size-10', GOLD)} />
          <Heading
            as="h2"
            className="mt-6 font-serif font-normal"
            size="section"
          >
            {t('guaranteeTitle')}
          </Heading>
          <Text as="p" className="mt-4 max-w-xl" variant="lede">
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
      </section>
    </>
  );
}
