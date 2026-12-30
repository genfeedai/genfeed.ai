'use client';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import {
  EVENT_PAGES,
  type EventSlug,
  type FilmRecipient,
  type FilmType,
  filmTypeFor,
  getEventCurrency,
} from '@genfeedai/contracts/constants';
import { cn } from '@genfeedai/helpers';
import { cdnAsset } from '@helpers/media/cdn/cdn.helper';
import { Button } from '@ui/primitives/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@ui/primitives/collapsible';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
import { Progress } from '@ui/primitives/progress';
import { Textarea } from '@ui/primitives/textarea';
import { MetaLine } from '@ui/typography/meta-line';
import type { FilmFunnelProperties } from '@website-src/analytics/film-funnel';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import { localizedPath } from '@website-src/i18n/locale-pages';
import dynamic from 'next/dynamic';
import Image from 'next/image';
import { useSearchParams } from 'next/navigation';
import { useState, useSyncExternalStore } from 'react';
import { EventApiError, previewFilm, uploadEventPhoto } from './christmas-api';
import { readEventAttribution } from './christmas-attribution';
import { EMAIL_PATTERN, filmFromPrice, formatPrice } from './christmas-format';
import { christmasMedia, type Scene, scenePath } from './christmas-media';
import { trackChristmas, WEBSITE_ANALYTICS_EVENTS } from './christmas-track';
import { filmFailure, useFilmAnalytics } from './film-analytics';
import { FilmChoiceField } from './film-choice-field';
import { filmCopy } from './film-copy';
import {
  clearFilmDraft,
  type FilmDraft,
  filmDraftKey,
  MAX_CAST,
  readFilmDraft,
  saveFilmDraft,
} from './film-draft';
import {
  drawnLooks,
  type FilmStep,
  filmPeople,
  filmSteps,
  hasLooks,
  storyAnswers,
  suggestionOf,
} from './film-flow';
import { flowCopy } from './film-flow-copy';
import { deviceFilmFormat, FilmFormatField } from './film-format-field';
import { FilmLooksField } from './film-looks-field';
import { FilmNamesField, filmPerson } from './film-names-field';
import { FilmPetFields, filmPet, isFilmPetComplete } from './film-pet-fields';
import { type FilmPhoto, FilmPhotoField } from './film-photo-field';
import { narrators, questions, sample } from './film-questions';
import {
  backFilmStep,
  pushFilmStep,
  readFilmStep,
  subscribeFilmStep,
  withoutFilmStep,
} from './film-step';
import { useEventTurnstile } from './use-event-turnstile';

// Few buyers change the voice, so the sample player loads when they open it.
const FilmNarratorField = dynamic(() => import('./film-narrator-field'), {
  ssr: false,
});

/** The key of the one photo that shows everyone. */
const TOGETHER = 'together';

const readNoStep = () => null;

/** A film scene for each Christmas gift; other occasions have no pictures. */
const RECIPIENT_SCENES: Partial<Record<FilmRecipient, Scene>> =
  christmasMedia.recipientScenes;

/** Decorative: the tile's title already names the gift. */
function RecipientThumbnail({ recipient }: { recipient: FilmRecipient }) {
  const scene = RECIPIENT_SCENES[recipient];
  return scene ? (
    <Image
      alt=""
      className="-my-1 size-11 shrink-0 rounded-lg object-cover"
      height={44}
      src={cdnAsset(scenePath(scene))}
      width={44}
    />
  ) : null;
}

/** Films for two open with a row for each; a kids' film has one hero. */
const castFor = (type: FilmType, cast: FilmDraft['cast'] = []) => {
  const named = cast.filter((p, i) => i === 0 || p.name.trim());
  const size = type === 'kids' ? 1 : MAX_CAST;
  while (named.length < size) named.push(filmPerson());
  return named;
};

/**
 * The answers saved on this device, or a fresh questionnaire for the gift
 * the landing page named. Runs in the browser only: the page renders the
 * questionnaire on the client, so there is nothing to hydrate against.
 */
function startingDraft(
  locale: MarketingLocale,
  recipient: FilmRecipient | undefined,
  type: FilmType,
  key: string,
): FilmDraft {
  const voices = narrators(locale);
  const saved = readFilmDraft(key);
  if (saved) {
    // A voice belongs to a language, and the buyer may have switched.
    return voices.some((voice) => voice.id === saved.narrator)
      ? saved
      : { ...saved, narrator: voices[0].id };
  }
  return {
    answers: recipient ? { recipient } : {},
    asksRecipient: !recipient,
    cast: castFor(type),
    email: '',
    extras: [],
    format: deviceFilmFormat(),
    narrator: voices[0].id,
    pets: [],
    step: 0,
  };
}

/**
 * The film questionnaire, one question per step and most of them one tap. The
 * step is in the address and the answers are saved on the device, so Back, a
 * reload or a return from the ad a day later all keep them.
 */
export default function FilmQuestionnaire({
  isStandalone,
  locale,
  photoOrderToken,
  slug,
}: {
  /** English pages have the slim see-through top bar to clear. */
  isStandalone: boolean;
  locale: MarketingLocale;
  photoOrderToken?: string;
  slug: EventSlug;
}) {
  const { t, recipient } = filmCopy(locale, slug);
  const f = flowCopy(locale);
  const config = EVENT_PAGES[slug].film;
  const turnstile = useEventTurnstile();
  const params = useSearchParams();
  const recipientOf = (value: string | null | undefined) =>
    config.recipients.find((r) => r === value);
  const typeOf = (value: FilmRecipient) =>
    config.types.find((k) => k === filmTypeFor(value)) ?? config.types[0];
  // The gift in the link the buyer came from; their answers may change it.
  // From the router: on a click from the landing page, the address bar still
  // shows the landing page while this first renders.
  const [linkRecipient] = useState(() => recipientOf(params.get('recipient')));
  const draftKey = filmDraftKey(slug, linkRecipient ?? 'any', photoOrderToken);
  const [draft, setDraft] = useState(() =>
    startingDraft(
      locale,
      linkRecipient,
      typeOf(linkRecipient ?? config.recipients[0]),
      draftKey,
    ),
  );
  const {
    answers,
    asksRecipient,
    cast,
    extras,
    format,
    pets,
    narrator,
    email,
  } = draft;
  const [photos, setPhotos] = useState<Record<string, FilmPhoto>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const urlStep = useSyncExternalStore(
    subscribeFilmStep,
    readFilmStep,
    readNoStep,
  );
  const who = recipientOf(answers.recipient) ?? config.recipients[0];
  const type = typeOf(who);
  const all = questions(type);
  const photoMode = answers.photoMode ?? TOGETHER;
  const isDescribed = photoMode === 'describe';
  const steps = filmSteps({
    asksRecipient,
    hasPhotoOrder: photoOrderToken !== undefined,
    isDescribed,
    type,
  });
  const last = steps.length - 1;
  // A row left blank is nobody.
  const isNamed = (p: FilmDraft['cast'][number]) => Boolean(p.name.trim());
  const people = [...cast, ...extras].filter(isNamed);
  const names = people.map((p) => p.name.trim());
  const subjects =
    photoMode === 'separate'
      ? people.map((p) => ({ key: p.id, name: p.name.trim() }))
      : [{ key: TOGETHER, name: names.join(' & ') }];

  function isComplete(s: FilmStep): boolean {
    switch (s.kind) {
      case 'recipient':
        return recipientOf(answers.recipient) !== undefined;
      case 'choice':
        // An empty answer is the buyer leaving it to us.
        return answers[s.key] === ''
          ? s.isOpen === true
          : Boolean(answers[s.key]?.trim());
      case 'names':
        return isNamed(cast[0]);
      case 'photo':
        return isDescribed || subjects.every(({ key }) => photos[key]);
      case 'looks':
        return people.every(hasLooks);
      case 'email':
        return (
          pets.every(isFilmPetComplete) &&
          (photoOrderToken !== undefined || EMAIL_PATTERN.test(email.trim()))
        );
    }
  }

  // A step is only reachable once every step before it is answered: photos
  // are never saved, so a reload past the photo step goes back to it.
  const firstOpen = steps.findIndex((s, i) => i === last || !isComplete(s));
  // While the preview is on its way, the phone's Back cannot reopen a question:
  // a photo or answer changed then would not be in the film.
  const step = busy ? last : Math.min(urlStep ?? draft.step, firstOpen);
  const current = steps[step];
  const question =
    current.kind === 'choice'
      ? all.find((q) => q.key === current.key)
      : undefined;
  const isValid = isComplete(current);
  const currency = getEventCurrency(locale);
  const { track, observe } = useFilmAnalytics(
    locale,
    step + 1,
    photoOrderToken !== undefined,
  );

  function blockedBy(): FilmFunnelProperties['reason'] {
    switch (current.kind) {
      case 'recipient':
        return 'choice';
      case 'choice':
        return answers[current.key] &&
          !suggestionOf(current, answers[current.key])
          ? 'text'
          : 'choice';
      case 'names':
        return 'people';
      case 'photo':
        return 'photos';
      case 'looks':
        return 'descriptions';
      case 'email':
        return pets.every(isFilmPetComplete) ? 'email' : 'pets';
    }
  }
  // Every answer and every move is saved as it happens, so a reload or a
  // return from the ad picks up where the buyer left off.
  function change(next: Partial<FilmDraft>) {
    // The preview is on its way with these answers; a late edit would be lost.
    if (busy) return;
    const saved = { ...draft, step, ...next };
    setDraft(saved);
    saveFilmDraft(draftKey, saved);
  }
  function withAnswer(key: string, value: string | undefined) {
    const { [key]: _, ...others } = answers;
    return value === undefined ? others : { ...others, [key]: value };
  }
  /** Another kind of film asks other questions, so its answers start over. */
  function withRecipient(value: string): Partial<FilmDraft> {
    const next = recipientOf(value) ?? who;
    const nextType = typeOf(next);
    if (nextType === type) return { answers: { ...answers, recipient: next } };
    return {
      answers: {
        recipient: next,
        ...(answers.photoMode ? { photoMode: answers.photoMode } : {}),
      },
      cast: castFor(nextType, cast),
    };
  }
  function advance(next: Partial<FilmDraft> = {}) {
    if (busy) return;
    setError('');
    track('step_completed');
    change({ ...next, step: step + 1 });
    pushFilmStep(step + 1);
    window.scrollTo({ top: 0 });
  }
  function back() {
    setError('');
    change({ step: step - 1 });
    backFilmStep(step);
    window.scrollTo({ top: 0 });
  }
  async function submit() {
    if (!isValid || busy) return;
    setError('');
    // These exact answers are cleared once the preview exists.
    const submitted = { ...draft, step };
    saveFilmDraft(draftKey, submitted);
    track('submit_started');
    let stage: NonNullable<FilmFunnelProperties['stage']> = 'turnstile';
    setBusy(true);
    let token: string;
    try {
      const uploadIds: string[] = [];
      if (!photoOrderToken && !isDescribed) {
        for (const { key } of subjects) {
          stage = 'turnstile';
          const proof = await turnstile();
          stage = 'upload';
          track('upload_requested');
          uploadIds.push(
            (await uploadEventPhoto(photos[key].file, proof)).uploadId,
          );
        }
        trackChristmas(WEBSITE_ANALYTICS_EVENTS.EVENT_PHOTO_UPLOADED, {
          slug,
          locale,
          product: 'film',
          photos: subjects.length,
          surface: 'flow',
        });
      }
      const fields = {
        ...storyAnswers(type, answers, locale),
        recipient: who,
        filmType: type,
        photoMode: photoOrderToken ? '' : photoMode,
        people: filmPeople(cast.filter(isNamed)),
        extraPeople: filmPeople(extras.filter(isNamed)),
        letter: '',
      } as Record<string, string>;
      stage = 'turnstile';
      const turnstileToken = await turnstile();
      stage = 'preview';
      track('preview_requested');
      ({ token } = await previewFilm({
        slug,
        locale,
        recipient: who,
        filmType: type,
        // The shortest film: the "from" price a buyer came for. The order page offers the longer ones.
        tier: 'classic',
        format,
        names,
        pets: pets.length ? pets.map(filmPet) : undefined,
        narrator,
        answers: all.map((q) => fields[q.key] ?? ''),
        letter: (type !== 'kids' && answers.letter?.trim()) || undefined,
        email: photoOrderToken ? undefined : email.trim(),
        photoOrderToken,
        uploadIds: uploadIds.length ? uploadIds : undefined,
        descriptions:
          !photoOrderToken && isDescribed ? people.map(drawnLooks) : undefined,
        // The landing page's ad tags came along in the address; the step did not.
        attribution: photoOrderToken
          ? undefined
          : readEventAttribution(withoutFilmStep(window.location)),
        turnstileToken,
      }));
    } catch (e) {
      track('submit_failed', filmFailure(e), stage);
      setError(
        t(e instanceof EventApiError && e.status === 429 ? 'limit' : 'error'),
      );
      setBusy(false);
      return;
    }
    track('submit_succeeded');
    clearFilmDraft(draftKey, submitted);
    window.location.assign(localizedPath(`/${slug}/film/${token}`, locale));
  }
  const total = steps.length;
  const tale = sample(slug, type, locale, names);
  const asked = new Set(steps.map((s) => (s.kind === 'choice' ? s.key : '')));
  const details = all.filter(
    (q) => q.type === 'text' && q.key !== 'letter' && !asked.has(q.key),
  );
  const letter =
    type === 'kids' ? undefined : all.find((q) => q.key === 'letter');
  const writing = (q: (typeof all)[number]) => (
    <Textarea
      aria-label={q.label[locale]}
      disabled={busy}
      maxLength={q.maxLength ?? 400}
      value={answers[q.key] ?? ''}
      onChange={(e) =>
        change({ answers: withAnswer(q.key, e.target.value || undefined) })
      }
    />
  );
  const formatField = (
    <FilmFormatField
      isDisabled={busy}
      locale={locale}
      value={format}
      onChange={(next) => change({ format: next })}
    />
  );
  const [title, help] = {
    recipient: () => [
      all.find((q) => q.key === 'recipient')?.label[locale] ?? '',
      f('tapHelp'),
    ],
    choice: () => [question?.label[locale] ?? '', f('tapHelp')],
    names: () => [f('names'), f('namesHelp')],
    photo: () => [f('photo'), f('photoHelp')],
    looks: () => [f('looks'), f('looksHelp')],
    email: () =>
      photoOrderToken ? [f('ready'), t('notice')] : [t('email'), f('free')],
  }[current.kind]();
  return (
    <div
      ref={(node) => {
        if (node && !busy) return observe(isValid ? undefined : blockedBy());
      }}
      className={cn(
        'mx-auto w-full max-w-lg space-y-3 px-6 pb-36 md:space-y-5',
        isStandalone ? 'pt-20 md:pt-32' : 'pt-4 md:pt-16',
      )}
    >
      <div className="flex items-center gap-4 text-sm">
        <Progress
          aria-label={`${step + 1}/${total}`}
          className="flex-1"
          value={((step + 1) / total) * 100}
        />
        {/* The price stays in view from the first question to the last. */}
        <span className="text-foreground/70">
          {t('from')} {filmFromPrice(config, locale)}
        </span>
        <span>
          {step + 1}/{total}
        </span>
      </div>
      {step === 0 && !asksRecipient && (
        <div className="flex items-center justify-between gap-4">
          <p className="font-medium">{recipient(who)}</p>
          <Button
            size={ButtonSize.SM}
            type="button"
            variant={ButtonVariant.GHOST}
            onClick={() => change({ asksRecipient: true, step: 0 })}
          >
            {f('change')}
          </Button>
        </div>
      )}
      {current.kind === 'email' && tale && (
        <figure className="rounded-xl border border-border p-5">
          <figcaption className="text-sm text-foreground/70">
            {t('sample')}
          </figcaption>
          <p className="mt-2 font-serif text-lg italic">{tale}</p>
        </figure>
      )}
      <h1 className="text-2xl font-semibold leading-tight tracking-tight md:text-3xl">
        {title}
      </h1>
      <p className="text-foreground/70">{help}</p>
      {current.kind === 'recipient' && (
        <OptionTileGroup
          ariaLabel={title}
          columns={1}
          value={answers.recipient}
          onValueChange={(value) => change(withRecipient(value))}
          onValueTap={(value) => advance(withRecipient(value))}
        >
          {config.recipients.map((r) => (
            <OptionTile
              icon={
                slug === 'christmas' ? (
                  <RecipientThumbnail recipient={r} />
                ) : undefined
              }
              key={r}
              size="lg"
              title={recipient(r)}
              value={r}
            />
          ))}
        </OptionTileGroup>
      )}
      {current.kind === 'choice' && question && (
        <FilmChoiceField
          answer={answers[current.key]}
          key={current.key}
          locale={locale}
          question={question}
          step={current}
          onChange={(value) =>
            change({ answers: withAnswer(current.key, value) })
          }
          onTap={(value) =>
            advance({ answers: withAnswer(current.key, value) })
          }
        />
      )}
      {current.kind === 'names' && (
        <FilmNamesField
          cast={cast}
          extraPrice={formatPrice(config.addons.extraPerson[currency], locale)}
          extras={extras}
          hasAges={type === 'kids'}
          locale={locale}
          onChange={change}
        />
      )}
      {current.kind === 'photo' && (
        <>
          {subjects.map(({ key, name }) => (
            <FilmPhotoField
              key={key}
              locale={locale}
              name={name}
              photo={photos[key]}
              onChange={(photo) => {
                setError('');
                setPhotos((current) => ({ ...current, [key]: photo }));
                if (isDescribed)
                  change({ answers: withAnswer('photoMode', TOGETHER) });
              }}
              onPreparing={() => {
                setPhotos(({ [key]: _, ...others }) => others);
                // A photo was picked, so "no photo" no longer opens the next step.
                if (isDescribed)
                  change({ answers: withAnswer('photoMode', TOGETHER) });
              }}
              onReject={(reason) => {
                track('validation_blocked', reason);
                setError(f('photoProblem'));
              }}
            />
          ))}
          {formatField}
          <div className="flex flex-col gap-2">
            {people.length > 1 && (
              <Button
                className="min-h-11"
                size={ButtonSize.LG}
                type="button"
                textTransform="none"
                variant={ButtonVariant.GHOST}
                onClick={() =>
                  change({
                    answers: withAnswer(
                      'photoMode',
                      photoMode === 'separate' ? TOGETHER : 'separate',
                    ),
                  })
                }
              >
                {f(photoMode === 'separate' ? 'together' : 'separate')}
              </Button>
            )}
            <Button
              className="min-h-11"
              size={ButtonSize.LG}
              type="button"
              textTransform="none"
              variant={ButtonVariant.GHOST}
              onClick={() =>
                advance({ answers: withAnswer('photoMode', 'describe') })
              }
            >
              {f('noPhoto')}
            </Button>
          </div>
        </>
      )}
      {current.kind === 'looks' &&
        people.map((p) => (
          <FilmLooksField
            key={p.id}
            locale={locale}
            person={p}
            onChange={(looks) => {
              const set = (other: typeof p) =>
                other.id === p.id ? { ...other, looks } : other;
              change({ cast: cast.map(set), extras: extras.map(set) });
            }}
          />
        ))}
      {current.kind === 'email' && (
        <>
          {/* A photos order has no photo step to choose the format on. */}
          {photoOrderToken && formatField}
          {!photoOrderToken && (
            <>
              <Input
                type="email"
                autoComplete="email"
                size="touch"
                aria-label={t('email')}
                placeholder="name@example.com"
                value={email}
                disabled={busy}
                onChange={(e) => change({ email: e.target.value })}
              />
              <p className="text-sm text-foreground/70">{t('notice')}</p>
            </>
          )}
          <Collapsible className="border-y border-border">
            <CollapsibleTrigger className="min-h-11 text-left">
              {f('more')}
            </CollapsibleTrigger>
            <CollapsibleContent>
              <div className="space-y-5">
                <FilmNarratorField
                  locale={locale}
                  value={narrator}
                  onChange={(next) => change({ narrator: next })}
                />
                <FilmPetFields
                  locale={locale}
                  pets={pets}
                  onChange={(next) => change({ pets: next })}
                />
                {details.map((q) => (
                  <div className="space-y-2" key={q.key}>
                    <p className="font-medium">{q.label[locale]}</p>
                    {writing(q)}
                  </div>
                ))}
                {letter && (
                  <div className="space-y-2">
                    <p className="font-medium">{letter.label[locale]}</p>
                    <MetaLine
                      as="p"
                      isInline
                      items={[
                        t('letter'),
                        formatPrice(config.addons.letter[currency], locale),
                      ]}
                    />
                    {writing(letter)}
                  </div>
                )}
              </div>
            </CollapsibleContent>
          </Collapsible>
        </>
      )}
      {error && <InlineMessage tone="error">{error}</InlineMessage>}
      <div
        data-film-navigation={photoOrderToken ? undefined : true}
        className="fixed inset-x-0 bottom-0 z-10 border-t border-border bg-background"
      >
        <div className="mx-auto flex max-w-lg items-center justify-between gap-2.5 px-6 pb-4 pt-3">
          <Button
            type="button"
            variant={ButtonVariant.GHOST}
            disabled={busy || !step}
            onClick={back}
            className="min-h-12"
            size={ButtonSize.LG}
            textTransform="none"
          >
            {t('back')}
          </Button>
          <Button
            type="button"
            className="h-auto min-h-12 min-w-0 flex-1 whitespace-normal text-center sm:flex-none"
            disabled={busy || !isValid}
            onClick={() => (step === last ? void submit() : advance())}
            size={ButtonSize.LG}
            textTransform="none"
          >
            {busy ? t('busy') : step === last ? t('start') : t('next')}
          </Button>
        </div>
      </div>
    </div>
  );
}
