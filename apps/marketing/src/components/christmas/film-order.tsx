'use client';
import {
  ButtonVariant,
  CardGap,
  CardPadding,
  CardVariant,
} from '@genfeedai/contracts';
import {
  EVENT_PAGES,
  type EventFilmView,
  type EventSlug,
  FILM_ADDONS,
  FILM_ASPECT_RATIOS,
  FILM_TIERS,
  type FilmAddon,
  type FilmTier,
  filmAddonAllowed,
  filmAddonOpen,
  filmAddonPrice,
  filmPrice,
  otherFilmFormat,
} from '@genfeedai/contracts/constants';
import Card from '@ui/card/Card';
import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import Loading from '@ui/loading/default/Loading';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Label } from '@ui/primitives/label';
import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
import { Textarea } from '@ui/primitives/textarea';
import { MetaLine } from '@ui/typography/meta-line';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import Image from 'next/image';
import { useMemo, useState, useSyncExternalStore } from 'react';
import {
  EventApiError,
  filmCheckout,
  getFilm,
  updateFilm,
} from './christmas-api';
import { filmDuration, formatPrice } from './christmas-format';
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
import { filmFailure, trackOrderFailure } from './film-analytics';
import { filmCopy } from './film-copy';
import { flowCopy } from './film-flow-copy';
import { FilmProgress, type FilmStage } from './film-progress';
import { progressCopy } from './film-progress-copy';
import { sample } from './film-questions';

interface Props {
  token: string;
  slug: EventSlug;
  locale: MarketingLocale;
}
interface OrderProps extends Props {
  data: EventFilmView;
  refresh: () => void;
}
function FilmTracked({
  data,
  locale,
}: {
  data: EventFilmView;
  locale: MarketingLocale;
}) {
  const { paid, tier, currency, addons } = data;
  const [store] = useState(() =>
    createOnceStore(() => {
      const props = {
        slug: data.slug,
        product: 'film' as const,
        tier,
        addons,
        currency,
        locale,
      };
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
/** The film and its extras, or the other format once the film is finished. */
function Offer({ data, token, locale }: OrderProps) {
  const { t } = filmCopy(locale, data.slug);
  const config = EVENT_PAGES[data.slug].film;
  const { paid, filmType, hasLetter, currency, phase } = data;
  const isFinished = phase === 'ready';
  const pets = data.pets ?? [];
  // Pets are billed as the same add-on as each person beyond two.
  const extras = data.extraPeople + pets.length;
  const [tier, setTier] = useState(data.tier);
  const [selected, setSelected] = useState<FilmAddon[]>(
    isFinished ? ['format'] : !paid && hasLetter ? ['letter'] : [],
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const options = FILM_ADDONS.filter(
    (k) =>
      k !== 'extraPerson' &&
      filmAddonAllowed(k, filmType) &&
      filmAddonOpen(k, phase) &&
      (k !== 'letter' || hasLetter) &&
      !data.addons.includes(k),
  );
  const addons: FilmAddon[] =
    !paid && extras ? [...selected, 'extraPerson'] : selected;
  const total = filmPrice(
    config,
    currency,
    { isPaid: paid, tier },
    addons,
    extras,
  );
  if (paid && !options.length) return null;
  async function pay() {
    setBusy(true);
    setError(false);
    try {
      const { url } = await filmCheckout(token, tier, addons);
      trackChristmas(WEBSITE_ANALYTICS_EVENTS.EVENT_CHECKOUT_STARTED, {
        locale,
        slug: data.slug,
        product: 'film',
        tier,
        addons,
        value: total / 100,
        currency,
      });
      window.location.assign(url);
    } catch (e) {
      trackOrderFailure({
        action: 'submit_failed',
        locale,
        product: 'film',
        reason: filmFailure(e),
        stage: 'checkout',
        step: 1,
      });
      setBusy(false);
      setError(true);
    }
  }
  return (
    <Card
      variant={CardVariant.BORDERED}
      padding={CardPadding.LG}
      gap={CardGap.LG}
    >
      {!paid && (
        <fieldset className="grid gap-3">
          <legend className="mb-3 text-xl font-semibold">
            {t('versions')}
          </legend>
          <OptionTileGroup<FilmTier>
            ariaLabel={t('versions')}
            columns={1}
            onValueChange={setTier}
            value={tier}
          >
            {FILM_TIERS.map((k) => (
              <OptionTile
                key={k}
                value={k}
                title={`${filmDuration(k)} · ${config.tiers[k].scenes} ${t('scenes')}`}
                trailing={
                  <strong>
                    {formatPrice(config.tiers[k].prices[currency], locale)}
                  </strong>
                }
              />
            ))}
          </OptionTileGroup>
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
              {sample(data.slug, filmType, locale, data.names)}
            </p>
          </figcaption>
        </figure>
      )}
      {isFinished && (
        <div className="space-y-2">
          <h2 className="text-xl font-semibold">
            {t(data.format === 'portrait' ? 'addLandscape' : 'addPortrait')}
          </h2>
          <p className="text-foreground/70">{t('addFormatBody')}</p>
        </div>
      )}
      {!isFinished && (
        <fieldset>
          <legend className="text-xl font-semibold">{t('extras')}</legend>
          {!paid && extras > 0 && (
            <MetaLine
              as="p"
              className="my-3"
              isInline
              items={[
                <>
                  {extras}
                  {' × '}
                  {t('extraPerson')}
                </>,
                pets.join(', '),
                formatPrice(
                  config.addons.extraPerson[currency] * extras,
                  locale,
                ),
              ]}
            />
          )}
          <OptionTileGroup<FilmAddon>
            ariaLabel={t('extras')}
            columns={1}
            type="multiple"
            value={selected}
            onValueChange={setSelected}
          >
            {options.map((k) => (
              <OptionTile
                key={k}
                value={k}
                title={t(k)}
                trailing={
                  <span>
                    {formatPrice(
                      filmAddonPrice(config, currency, tier, k),
                      locale,
                    )}
                  </span>
                }
              />
            ))}
          </OptionTileGroup>
        </fieldset>
      )}
      {!paid && config.cutoff && Date.now() > Date.parse(config.cutoff) && (
        <InlineMessage tone="muted">{t('notGuaranteed')}</InlineMessage>
      )}
      {error && <InlineMessage tone="error">{t('error')}</InlineMessage>}
      <Button
        type="button"
        className="h-auto min-h-12 w-full whitespace-normal"
        disabled={busy || !total}
        onClick={pay}
      >
        <MetaLine
          isInline
          items={[
            busy
              ? t('busy')
              : t(isFinished ? 'buyFormat' : paid ? 'more' : 'buy'),
            formatPrice(total, locale),
          ]}
        />
      </Button>
      <p className="text-sm text-foreground/70">{t('guarantee')}</p>
    </Card>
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
  const { t } = filmCopy(locale, data.slug);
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
        <MetaLine
          as="p"
          isInline
          items={[
            t('until'),
            new Date(data.reviewUntil).toLocaleString(locale),
          ]}
        />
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
            {...(data.format === 'landscape'
              ? { width: 320, height: 180 }
              : { width: 180, height: 320 })}
          />
          <div className="grid gap-3">
            <Label>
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
            </Label>
            <Button
              type="button"
              variant={ButtonVariant.SECONDARY}
              className="h-auto min-h-10 whitespace-normal"
              disabled={busy || data.regenerations >= 3}
              onClick={() => submit(i)}
            >
              <MetaLine
                isInline
                items={[t('redo'), <>{3 - data.regenerations}/3</>]}
              />
            </Button>
          </div>
        </div>
      ))}
      {error && <InlineMessage tone="error">{t('error')}</InlineMessage>}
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
/** The wait to show, or null when the buyer has something to do or to watch. */
function filmStage({ paid, phase }: EventFilmView): FilmStage | null {
  if (!paid) {
    // Back from Stripe before the payment has reached us. Showing the offer
    // again here would ask the buyer to pay twice.
    return phase === 'preview' && hasSession() ? 'confirm' : null;
  }
  switch (phase) {
    case 'review':
    case 'ready':
      return null;
    case 'scenes':
    case 'render':
    case 'failed':
      return phase;
    default:
      return 'script';
  }
}
/** Back from paying for the other format, before the payment has reached us. */
function isConfirmingFormat({ phase, purchase }: EventFilmView) {
  return phase === 'ready' && !purchase && hasSession();
}
function hasSession() {
  return new URLSearchParams(window.location.search).has('session_id');
}
export function FilmOrderPage({ token, locale, slug }: Props) {
  const { t } = filmCopy(locale, slug);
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
          (['ready', 'failed'].includes(d.phase) && !isConfirmingFormat(d)) ||
          (d.phase === 'preview' && !hasSession()),
      }),
    [token],
  );
  const { data, status } = usePollSnapshot(store);
  const [draft, setDraft] = useState<string[] | null>(null);
  const [failed, setFailed] = useState(false);
  if (status === 'gone' || status === 'error')
    return (
      <InlineMessage className="mx-auto max-w-lg p-12" tone="error">
        {status === 'gone' ? t('failed') : progressCopy(locale)('offline')}
      </InlineMessage>
    );
  if (!data) return <Loading className="min-h-[60vh]" message={t('busy')} />;
  const props = { token, locale, slug, data, refresh: store.refresh };
  const { phase, files } = data;
  const stage = filmStage(data);
  const { videoUrl, otherVideoUrl, format } = data;
  const isConfirming = isConfirmingFormat(data);
  const f = flowCopy(locale);
  const p = progressCopy(locale);
  return (
    <div className="mx-auto max-w-2xl space-y-8 px-5 py-16">
      <h1 className="text-center font-serif text-4xl">{t('title')}</h1>
      {stage !== 'confirm' && (phase === 'preview' || data.paid) && (
        <FilmTracked
          key={String(!!data.purchase)}
          data={data}
          locale={locale}
        />
      )}
      {stage && !videoUrl ? (
        <FilmProgress
          locale={locale}
          posterUrl={data.posterUrl}
          stage={stage}
        />
      ) : videoUrl ? (
        [videoUrl, otherVideoUrl].map(
          (src) =>
            src && (
              <VideoPlayer
                key={src === videoUrl ? 'film' : 'other'}
                src={src}
                mediaProps={
                  // The poster is upright and would sit between bars in a wide film.
                  (src === videoUrl) === (format === 'portrait')
                    ? { poster: data.posterUrl }
                    : { preload: 'metadata' }
                }
                className="mx-auto h-auto max-h-[72vh] rounded-2xl"
                mediaClassName="h-auto max-h-[calc(72vh-3rem)]"
              />
            ),
        )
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
      {!data.paid && phase === 'failed' && (
        <InlineMessage tone="error">
          {t(data.failureKind === 'photo' ? 'refused' : 'failed')}
        </InlineMessage>
      )}
      {!data.paid && phase === 'poster' && (
        <InlineMessage tone="muted">{t('poster')}</InlineMessage>
      )}
      <div className="flex flex-wrap gap-3">
        {videoUrl && (
          <FileLink
            url={videoUrl}
            label={`${t('download')} · ${otherVideoUrl ? f(`${format}Note`) : 'MP4'}`}
            name="film.mp4"
          />
        )}
        {otherVideoUrl && (
          <FileLink
            url={otherVideoUrl}
            label={`${t('download')} · ${f(`${otherFilmFormat(format)}Note`)}`}
            name={`film-${FILM_ASPECT_RATIOS[otherFilmFormat(format)].replace(':', 'x')}.mp4`}
          />
        )}
        {(['book', 'radio', 'song', 'print'] as const).map(
          (k) =>
            files[k] && (
              <FileLink
                key={k}
                label={t(k)}
                name={`${k}.${{ book: 'pdf', song: 'mp3', radio: 'mp3', print: 'jpg' }[k]}`}
                url={files[k]}
              />
            ),
        )}
      </div>
      {data.musicCredit && (
        <InlineMessage tone="muted">{data.musicCredit}</InlineMessage>
      )}
      {videoUrl && stage === 'failed' && (
        <InlineMessage tone="error">{p('stoppedBody')}</InlineMessage>
      )}
      {isConfirming ? (
        <InlineMessage tone="muted">
          {p('confirmTitle')}. {p('confirmBody')}
        </InlineMessage>
      ) : (
        videoUrl &&
        stage === 'render' && (
          <InlineMessage tone="muted">{t('makingFormat')}</InlineMessage>
        )
      )}
      {phase === 'review' && (
        <Review {...props} draft={draft} setDraft={setDraft} />
      )}
      {stage !== 'confirm' &&
        !isConfirming &&
        ['preview', 'script', 'scenes', 'review', 'ready'].includes(phase) && (
          <Offer key={`${data.paid}-${phase === 'ready'}`} {...props} />
        )}
      {!data.paid && stage !== 'confirm' && (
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
          {failed && <InlineMessage tone="error">{t('error')}</InlineMessage>}
        </div>
      )}
    </div>
  );
}
