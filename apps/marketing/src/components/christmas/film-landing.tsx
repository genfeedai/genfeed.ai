import {
  CHRISTMAS_FILM,
  FILM_ADDONS,
  FILM_RECIPIENTS,
  FILM_TIERS,
  type FilmRecipient,
  type FilmTier,
  getEventCurrency,
} from '@genfeedai/contracts/constants';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import { localizedPath } from '@website-src/i18n/locale-pages';
import Link from 'next/link';
import { formatPrice } from './christmas-format';
import { filmCopy } from './film-copy';
import { FilmStart } from './film-start';

function PaperWinter() {
  return (
    <svg
      viewBox="0 0 480 530"
      className="mx-auto w-full max-w-sm drop-shadow-2xl"
      aria-hidden="true"
    >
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
export function filmDuration(key: FilmTier) {
  const seconds = CHRISTMAS_FILM.tiers[key].seconds;
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
export function FilmLanding({
  locale,
  recipient,
}: {
  locale: MarketingLocale;
  recipient?: FilmRecipient;
}) {
  const { t, gift, example } = filmCopy(locale);
  const currency = getEventCurrency(locale);
  return (
    <section className="container mx-auto space-y-14 px-6 pb-12 pt-28">
      <div className="grid items-center gap-8 md:grid-cols-[1.3fr_1fr]">
        <div className="space-y-5">
          <p className="text-sm font-semibold tracking-wide">{t('preview')}</p>
          <h1 className="text-balance font-serif text-5xl leading-tight tracking-tight md:text-7xl">
            {recipient ? gift(recipient) : t('title')}
          </h1>
          <p className="max-w-xl text-lg leading-relaxed text-foreground/80">
            {recipient ? example(recipient) : t('intro')}
          </p>
          <FilmStart locale={locale} recipient={recipient} />
          <p className="text-sm">
            {t(
              Date.now() <= Date.parse(CHRISTMAS_FILM.cutoff)
                ? 'deadline'
                : 'late',
            )}
            <br />
            {t('guarantee')}
          </p>
        </div>
        {CHRISTMAS_FILM.sampleUrl ? (
          <video
            controls
            playsInline
            preload="metadata"
            className="mx-auto max-h-[60vh] rounded-3xl"
            src={CHRISTMAS_FILM.sampleUrl}
          >
            <track kind="captions" />
          </video>
        ) : (
          <PaperWinter />
        )}
      </div>
      <div className="grid gap-8 md:grid-cols-2">
        <div>
          <h2 className="font-serif text-3xl">{t('how')}</h2>
          <p className="mt-4 leading-relaxed text-foreground/80">
            {t('steps')}
          </p>
        </div>
        <div>
          <h2 className="font-serif text-3xl">{t('who')}</h2>
          <div className="mt-4 grid gap-2">
            {FILM_RECIPIENTS.map((r) => (
              <Link
                className="underline underline-offset-4"
                key={r}
                href={localizedPath(`/christmas/${r}`, locale)}
              >
                {gift(r)}
              </Link>
            ))}
          </div>
        </div>
      </div>
      <div>
        <h2 className="font-serif text-3xl">{t('versions')}</h2>
        <div className="mt-6 grid gap-4 md:grid-cols-3">
          {FILM_TIERS.map((k) => (
            <div
              key={k}
              className={`relative rounded-2xl border p-6 ${k === 'keepsake' ? 'border-foreground bg-foreground/10' : 'border-border bg-card'}`}
            >
              {k === 'keepsake' && (
                <span className="absolute right-4 top-4 text-xs font-semibold">
                  {t('popular')}
                </span>
              )}
              <strong className="text-3xl">{filmDuration(k)}</strong>
              <p>
                {CHRISTMAS_FILM.tiers[k].scenes} {t('scenes')} ·{' '}
                {formatPrice(CHRISTMAS_FILM.tiers[k].prices[currency], locale)}
              </p>
            </div>
          ))}
        </div>
      </div>
      <div className="grid gap-10 md:grid-cols-2">
        <div>
          <h2 className="mb-4 font-serif text-3xl">{t('extras')}</h2>
          {FILM_ADDONS.map((k) => (
            <p
              key={k}
              className="flex justify-between gap-3 border-b border-border py-3"
            >
              <span>{t(k)}</span>
              <strong>
                {formatPrice(CHRISTMAS_FILM.addons[k][currency], locale)}
              </strong>
            </p>
          ))}
        </div>
        <div>
          <h2 className="mb-4 font-serif text-3xl">{t('faq')}</h2>
          {(['photo', 'time'] as const).map((k) => (
            <details key={k} className="border-b border-border py-3">
              <summary className="cursor-pointer font-semibold">
                {t(`${k}Q`)}
              </summary>
              <p className="py-2">{t(`${k}A`)}</p>
            </details>
          ))}
          <div className="mt-6">
            <FilmStart locale={locale} recipient={recipient} />
          </div>
        </div>
      </div>
    </section>
  );
}
