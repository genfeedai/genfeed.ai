'use client';
import { ButtonVariant } from '@genfeedai/contracts';
import {
  CHRISTMAS_FILM,
  type EventFilmView,
  FILM_ADDONS,
  FILM_TIERS,
  type FilmAddon,
  filmAddonAllowed,
  filmPrice,
} from '@genfeedai/contracts/constants';
import { Button } from '@ui/primitives/button';
import { Textarea } from '@ui/primitives/textarea';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import Image from 'next/image';
import { useMemo, useState, useSyncExternalStore } from 'react';
import {
  EventApiError,
  filmCheckout,
  getFilm,
  updateFilm,
} from './christmas-api';
import { formatPrice } from './christmas-format';
import {
  createOnceStore,
  createPollStore,
  usePollSnapshot,
} from './christmas-poll-store';
import {
  trackChristmas,
  trackChristmasPurchase,
  WEBSITE_ANALYTICS_EVENTS,
} from './christmas-track';
import { filmCopy } from './film-copy';
import { sample } from './film-questions';

interface Props {
  token: string;
  locale: MarketingLocale;
}
interface OrderProps extends Props {
  data: EventFilmView;
  refresh: () => void;
}
function FilmTracked({ data }: { data: EventFilmView }) {
  const { paid, tier, currency, addons } = data;
  const [store] = useState(() =>
    createOnceStore(() => {
      const props = { product: 'film' as const, tier, addons, currency };
      if (!paid) {
        trackChristmas(WEBSITE_ANALYTICS_EVENTS.EVENT_PREVIEW_VIEWED, props);
        return;
      }
      const url = new URL(window.location.href);
      if (!data.purchase) return;
      trackChristmasPurchase({
        ...props,
        addons: data.purchase.addons,
        value: data.purchase.amountCents / 100,
      });
      url.searchParams.delete('session_id');
      window.history.replaceState(window.history.state, '', url);
    }),
  );
  useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  return null;
}
function Offer({ data, token, locale }: OrderProps) {
  const { t } = filmCopy(locale);
  const { paid, filmType, hasLetter, extraPeople, currency } = data;
  const [tier, setTier] = useState(data.tier);
  const [selected, setSelected] = useState<FilmAddon[]>(
    !paid && hasLetter ? ['letter'] : [],
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const options = FILM_ADDONS.filter(
    (k) =>
      k !== 'extraPerson' &&
      filmAddonAllowed(k, filmType) &&
      (k !== 'letter' || hasLetter) &&
      !data.addons.includes(k),
  );
  const addons: FilmAddon[] =
    !paid && extraPeople ? [...selected, 'extraPerson'] : selected;
  const total = filmPrice(
    CHRISTMAS_FILM,
    currency,
    paid ? null : tier,
    addons,
    extraPeople,
  );
  if (paid && !options.length) return null;
  async function pay() {
    setBusy(true);
    setError(false);
    try {
      const { url } = await filmCheckout(token, tier, addons);
      trackChristmas(WEBSITE_ANALYTICS_EVENTS.EVENT_CHECKOUT_STARTED, {
        product: 'film',
        tier,
        addons,
        value: total / 100,
        currency,
      });
      window.location.assign(url);
    } catch {
      setBusy(false);
      setError(true);
    }
  }
  return (
    <div className="space-y-6 rounded-2xl border border-border bg-card p-5">
      {!paid && (
        <fieldset className="grid gap-3">
          <legend className="mb-3 text-xl font-semibold">
            {t('versions')}
          </legend>
          {FILM_TIERS.map((k) => {
            const { seconds, prices, scenes } = CHRISTMAS_FILM.tiers[k];
            return (
              <label
                key={k}
                className="flex cursor-pointer items-center gap-3 rounded-xl border border-border p-3 has-checked:border-foreground"
              >
                <input
                  type="radio"
                  name="tier"
                  checked={k === tier}
                  onChange={() => setTier(k)}
                />
                <span>
                  {Math.floor(seconds / 60)}:
                  {String(seconds % 60).padStart(2, '0')} · {scenes}{' '}
                  {t('scenes')}
                  {k === 'keepsake' && (
                    <small className="block font-semibold">
                      {t('popular')}
                    </small>
                  )}
                </span>
                <strong className="ml-auto">
                  {formatPrice(prices[currency], locale)}
                </strong>
              </label>
            );
          })}
        </fieldset>
      )}
      {options.includes('book') && data.posterUrl && (
        <figure className="grid grid-cols-2 items-center overflow-hidden rounded-xl border border-border">
          <Image
            unoptimized
            src={data.posterUrl}
            alt={t('sample')}
            width={360}
            height={640}
            className="w-full"
          />
          <figcaption className="p-3">
            <small>{t('sample')}</small>
            <p className="mt-4 font-serif text-lg italic">
              {sample(filmType, locale, data.names)}
            </p>
          </figcaption>
        </figure>
      )}
      <fieldset>
        <legend className="text-xl font-semibold">{t('extras')}</legend>
        {!paid && extraPeople > 0 && (
          <p className="my-3">
            {extraPeople} × {t('extraPerson')} ·{' '}
            {formatPrice(
              CHRISTMAS_FILM.addons.extraPerson[currency] * extraPeople,
              locale,
            )}
          </p>
        )}
        {options.map((k) => (
          <label
            key={k}
            className="flex cursor-pointer items-center gap-3 border-b border-border py-4"
          >
            <input
              type="checkbox"
              checked={selected.includes(k)}
              onChange={(e) =>
                setSelected(
                  e.target.checked
                    ? [...selected, k]
                    : selected.filter((o) => o !== k),
                )
              }
            />
            {t(k)}
            <span className="ml-auto">
              {formatPrice(CHRISTMAS_FILM.addons[k][currency], locale)}
            </span>
          </label>
        ))}
      </fieldset>
      {error && <p role="alert">{t('error')}</p>}
      <Button
        type="button"
        className="h-auto min-h-12 w-full whitespace-normal"
        disabled={busy || !total}
        onClick={pay}
      >
        {busy ? t('busy') : t(paid ? 'more' : 'buy')} ·{' '}
        {formatPrice(total, locale)}
      </Button>
      <p className="text-sm text-foreground/75">{t('guarantee')}</p>
    </div>
  );
}
function Review({
  token,
  locale,
  data,
  refresh,
  draft,
  setDraft,
}: OrderProps & {
  draft: string[] | null;
  setDraft: (value: string[]) => void;
}) {
  const { t } = filmCopy(locale);
  const lines = draft ?? data.scenes?.map((s) => s.narration) ?? [];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  async function submit(position?: number) {
    setBusy(true);
    setError(false);
    try {
      await updateFilm(
        token,
        position === undefined ? { lines } : { position },
      );
      refresh();
    } catch {
      setError(true);
      setBusy(false);
      refresh();
    }
  }
  return (
    <section className="space-y-5">
      <h2 className="text-2xl font-semibold">{t('review')}</h2>
      {data.reviewUntil && (
        <p>
          {t('until')} · {new Date(data.reviewUntil).toLocaleString(locale)}
        </p>
      )}
      {data.scenes?.map((s, i) => (
        <div
          key={s.id}
          className="grid grid-cols-[1fr_2fr] items-center gap-4 rounded-xl border border-border p-3"
        >
          <Image
            unoptimized
            className="rounded-lg"
            src={s.url}
            alt={String(i + 1)}
            width={180}
            height={320}
          />
          <div className="grid gap-3">
            <label>
              {i + 1}
              <Textarea
                value={lines[i] ?? s.narration}
                maxLength={140}
                rows={5}
                onChange={(e) =>
                  setDraft(
                    lines.map((line, j) => (i === j ? e.target.value : line)),
                  )
                }
              />
            </label>
            <Button
              type="button"
              variant={ButtonVariant.SECONDARY}
              className="h-auto min-h-10 whitespace-normal"
              disabled={busy || data.regenerations >= 3}
              onClick={() => submit(i)}
            >
              {t('redo')} · {3 - data.regenerations}/3
            </Button>
          </div>
        </div>
      ))}
      {error && <p role="alert">{t('error')}</p>}
      <Button
        className="w-full"
        disabled={busy || lines.some((line) => !line.trim())}
        onClick={() => submit()}
        type="button"
      >
        {t('approve')}
      </Button>
    </section>
  );
}
function FileLink({
  url,
  name,
  label,
}: {
  url: string;
  name: string;
  label: string;
}) {
  async function save() {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error('Download unavailable');
      const href = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = href;
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(href), 60000);
    } catch {
      window.location.assign(url);
    }
  }
  return (
    <Button type="button" variant={ButtonVariant.SECONDARY} onClick={save}>
      {label}
    </Button>
  );
}
export function FilmOrderPage({ token, locale }: Props) {
  const { t } = filmCopy(locale);
  const store = useMemo(
    () =>
      createPollStore({
        fetch: () =>
          getFilm(
            token,
            new URLSearchParams(window.location.search).get('session_id'),
          ),
        intervalMs: 6500,
        maxPolls: 7200,
        isGone: (e) => e instanceof EventApiError && e.status === 404,
        isDone: (d) =>
          ['ready', 'failed'].includes(d.phase) ||
          (d.phase === 'preview' &&
            !window.location.search.includes('session_id')),
      }),
    [token],
  );
  const { data, status } = usePollSnapshot(store);
  const [draft, setDraft] = useState<string[] | null>(null);
  const [failed, setFailed] = useState(false);
  if (status === 'gone' || status === 'error')
    return (
      <p role="alert" className="mx-auto max-w-lg p-12">
        {t('failed')}
      </p>
    );
  if (!data)
    return (
      <p role="status" className="p-16 text-center">
        {t('busy')}
      </p>
    );
  const props = { token, locale, data, refresh: store.refresh };
  const { phase, files } = data;
  return (
    <main className="mx-auto max-w-2xl space-y-8 px-5 py-16">
      <h1 className="text-center font-serif text-4xl">{t('title')}</h1>
      {(phase === 'preview' || data.paid) && (
        <FilmTracked key={String(!!data.purchase)} data={data} />
      )}
      {data.videoUrl ? (
        <video
          src={data.videoUrl}
          playsInline
          controls
          className="mx-auto max-h-[72vh] rounded-2xl"
          poster={data.posterUrl}
        >
          <track kind="captions" />
        </video>
      ) : (
        data.posterUrl &&
        phase !== 'review' && (
          <Image
            unoptimized
            src={data.posterUrl}
            width={405}
            height={720}
            className="mx-auto max-h-[60vh] w-auto rounded-2xl"
            alt={t('preview')}
          />
        )
      )}
      {phase === 'failed' ? (
        <p role="alert">
          {t(data.failureKind === 'photo' ? 'refused' : 'failed')}
        </p>
      ) : (
        !['preview', 'review', 'ready'].includes(phase) && (
          <p role="status">
            {t(
              phase === 'poster'
                ? 'poster'
                : phase === 'render'
                  ? 'render'
                  : 'writing',
            )}
          </p>
        )
      )}
      <div className="flex flex-wrap gap-3">
        {data.videoUrl && (
          <FileLink
            url={data.videoUrl}
            label={`${t('download')} · MP4`}
            name="film.mp4"
          />
        )}
        {(['tv', 'book', 'radio', 'song', 'print'] as const).map(
          (k) =>
            files[k] && (
              <FileLink
                key={k}
                label={k === 'tv' ? 'TV · MP4' : t(k)}
                name={`${k}.${{ book: 'pdf', tv: 'mp4', song: 'mp3', radio: 'mp3', print: 'jpg' }[k]}`}
                url={files[k]}
              />
            ),
        )}
      </div>
      {phase === 'review' && (
        <Review {...props} draft={draft} setDraft={setDraft} />
      )}
      {['preview', 'script', 'scenes', 'review'].includes(phase) && (
        <Offer key={String(data.paid)} {...props} />
      )}
      {!data.paid && (
        <div id="unsubscribe">
          <Button
            type="button"
            variant={ButtonVariant.GHOST}
            disabled={data.unsubscribed}
            onClick={async () => {
              try {
                await updateFilm(token, 'unsubscribe');
                store.refresh();
              } catch {
                setFailed(true);
              }
            }}
          >
            {t(data.unsubscribed ? 'stopped' : 'unsubscribe')}
          </Button>
          {failed && <p role="alert">{t('error')}</p>}
        </div>
      )}
    </main>
  );
}
