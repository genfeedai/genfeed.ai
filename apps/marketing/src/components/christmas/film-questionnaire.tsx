'use client';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import {
  EVENT_PAGES,
  type EventFilmConfig,
  type EventSlug,
  type FilmRecipient,
  type FilmType,
  getEventCurrency,
} from '@genfeedai/contracts/constants';
import { cn } from '@genfeedai/helpers';
import { Button } from '@ui/primitives/button';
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
import { useState, useSyncExternalStore } from 'react';
import { EventApiError, previewFilm, uploadEventPhoto } from './christmas-api';
import { readEventAttribution } from './christmas-attribution';
import {
  EMAIL_PATTERN,
  formatPrice,
  PHOTO_MAX_BYTES,
  PHOTO_TYPES,
} from './christmas-format';
import { trackChristmas, WEBSITE_ANALYTICS_EVENTS } from './christmas-track';
import { filmFailure, useFilmAnalytics } from './film-analytics';
import { filmCopy } from './film-copy';
import {
  clearFilmDraft,
  type FilmDraft,
  type FilmPerson,
  filmDraftKey,
  readFilmDraft,
  saveFilmDraft,
} from './film-draft';
import { FilmPetFields, filmPet, isFilmPetComplete } from './film-pet-fields';
import { type FilmQuestion, narrators, questions } from './film-questions';
import {
  backFilmStep,
  pushFilmStep,
  readFilmStep,
  subscribeFilmStep,
  withoutFilmStep,
} from './film-step';
import { useEventTurnstile } from './use-event-turnstile';

// Only the last step shows the voices, so the sample player loads with it.
const FilmNarratorField = dynamic(() => import('./film-narrator-field'), {
  ssr: false,
});

const person = (id: string): FilmPerson => ({
  id,
  name: '',
  age: '',
  role: '',
  description: '',
});
const suggest = (recipient: FilmRecipient): FilmType =>
  recipient === 'partner'
    ? 'couple'
    : recipient === 'kids'
      ? 'kids'
      : 'two-adults';
/** The event's recipient this value names, or the first it offers. */
const recipientOf = (
  { recipients }: EventFilmConfig,
  value: string | null | undefined,
): FilmRecipient => recipients.find((r) => r === value) ?? recipients[0];
const readNoStep = () => null;

/**
 * The answers saved on this device, or a fresh questionnaire for the gift
 * the landing page named. Runs in the browser only: the page renders the
 * questionnaire on the client, so there is nothing to hydrate against.
 */
function startingDraft(
  locale: MarketingLocale,
  recipient: FilmRecipient,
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
    answers: { recipient, filmType: suggest(recipient) },
    cast: [person('lead')],
    email: '',
    extras: [],
    narrator: voices[0].id,
    pets: [],
    step: 0,
  };
}

/**
 * The film questionnaire, one question per step. The step is in the address
 * and the answers are saved on the device, so Back, a reload or a return
 * from the ad a day later all keep them.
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
  const config = EVENT_PAGES[slug].film;
  const turnstile = useEventTurnstile();
  // The gift in the link the buyer came from; their answers may change it.
  const [linkRecipient] = useState(() =>
    recipientOf(
      config,
      new URLSearchParams(window.location.search).get('recipient'),
    ),
  );
  const draftKey = filmDraftKey(slug, linkRecipient, photoOrderToken);
  const [draft, setDraft] = useState(() =>
    startingDraft(locale, linkRecipient, draftKey),
  );
  const { answers, cast, extras, pets, narrator, email } = draft;
  const [photos, setPhotos] = useState<Record<number, File>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const urlStep = useSyncExternalStore(
    subscribeFilmStep,
    readFilmStep,
    readNoStep,
  );
  const type = config.types.find((k) => k === answers.filmType) ?? 'couple';
  const all = questions(type);
  const visible = all.filter(
    (q) =>
      !(photoOrderToken && (q.key === 'photoMode' || q.when)) &&
      (!q.when || answers[q.when.key] === q.when.equals),
  );
  const people = [...cast, ...extras];

  function isComplete(q: FilmQuestion): boolean {
    if (q.type === 'people')
      return (q.key === 'people' ? cast : extras).every(
        (p) => p.name.trim() && p.role.trim() && p.age.trim(),
      );
    if (q.type === 'descriptions')
      return people.every((p) => p.description.trim());
    if (q.type === 'photos')
      return (q.key === 'groupPhoto' ? [cast[0]] : people).every(
        (_, i) => photos[i],
      );
    if (q.type === 'pets') return pets.every(isFilmPetComplete);
    return !q.required || Boolean(answers[q.key]?.trim());
  }

  // A step is only reachable once every step before it is answered: photos
  // are never saved, so a reload past the photo step goes back to it.
  const firstOpen = visible.findIndex((q) => !isComplete(q));
  // While the preview is on its way, the phone's Back cannot reopen a question:
  // a photo or answer changed then would not be in the film.
  const step = busy
    ? visible.length
    : Math.min(
        urlStep ?? draft.step,
        firstOpen === -1 ? visible.length : firstOpen,
      );
  // Every answer and every move is saved as it happens, so a reload or a
  // return from the ad picks up where the buyer left off.
  function change(next: Partial<FilmDraft>) {
    // The preview is on its way with these answers; a late edit would be lost.
    if (busy) return;
    const saved = { ...draft, step, ...next };
    setDraft(saved);
    saveFilmDraft(draftKey, saved);
  }

  const current = visible[step];
  const key = current?.key;
  const value = answers[key] ?? '';
  const who = recipientOf(config, answers.recipient);
  const section = key === 'people' ? cast : extras;
  const update = (next: FilmPerson[]) =>
    change(key === 'people' ? { cast: next } : { extras: next });
  const subjects = key === 'groupPhoto' ? [cast[0]] : people;
  const currency = getEventCurrency(locale);
  const isValid = current
    ? isComplete(current)
    : Boolean(photoOrderToken) || EMAIL_PATTERN.test(email.trim());
  const { track, observe } = useFilmAnalytics(
    locale,
    step + 1,
    photoOrderToken !== undefined,
  );
  function edit(i: number, field: keyof FilmPerson, next: string) {
    const set = (p: FilmPerson) => ({ ...p, [field]: next });
    if (i < cast.length)
      change({ cast: cast.map((p, j) => (j === i ? set(p) : p)) });
    else
      change({
        extras: extras.map((p, j) => (j + cast.length === i ? set(p) : p)),
      });
  }
  function answer(next: string) {
    if (key === 'photoMode') setPhotos({});
    change({
      answers: {
        ...answers,
        [key]: next,
        ...(key === 'recipient'
          ? {
              filmType: suggest(recipientOf(config, next)),
            }
          : {}),
      },
    });
  }
  function back() {
    setError('');
    change({ step: step - 1 });
    backFilmStep(step);
    window.scrollTo({ top: 0 });
  }
  async function next() {
    if (!isValid || busy) return;
    setError('');
    if (current) {
      track('step_completed');
      change({ step: step + 1 });
      pushFilmStep(step + 1);
      window.scrollTo({ top: 0 });
      return;
    }
    // These exact answers are cleared once the preview exists.
    const submitted = { ...draft, step };
    saveFilmDraft(draftKey, submitted);
    track('submit_started');
    let stage: NonNullable<FilmFunnelProperties['stage']> = 'turnstile';
    setBusy(true);
    let token: string;
    try {
      const uploadIds: string[] = [];
      if (!photoOrderToken && answers.photoMode !== 'describe') {
        const count = answers.photoMode === 'together' ? 1 : people.length;
        for (let i = 0; i < count; i++) {
          stage = 'turnstile';
          const proof = await turnstile();
          stage = 'upload';
          track('upload_requested');
          uploadIds.push((await uploadEventPhoto(photos[i], proof)).uploadId);
        }
        trackChristmas(WEBSITE_ANALYTICS_EVENTS.EVENT_PHOTO_UPLOADED, {
          slug,
          locale,
          product: 'film',
          photos: count,
          surface: 'flow',
        });
      }
      const details = (group: FilmPerson[]) =>
        group.map((p) => [p.name, p.age, p.role].join(', ')).join(' / ');
      const fields = {
        ...answers,
        people: details(cast),
        extraPeople: details(extras),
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
        tier: 'keepsake',
        names: people.map((p) => p.name.trim()),
        pets: pets.length ? pets.map(filmPet) : undefined,
        narrator,
        answers: all.map((q) => fields[q.key] ?? ''),
        letter: (type !== 'kids' && answers.letter?.trim()) || undefined,
        email: photoOrderToken ? undefined : email.trim(),
        photoOrderToken,
        uploadIds: uploadIds.length ? uploadIds : undefined,
        descriptions:
          !photoOrderToken && answers.photoMode === 'describe'
            ? people.map((p) => p.description.trim())
            : undefined,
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
  const total = visible.length + 1;
  return (
    <div
      ref={(node) => {
        if (node && !busy)
          observe(isValid ? undefined : (current?.type ?? 'email'));
      }}
      className={cn(
        'mx-auto w-full max-w-lg space-y-5 px-6 pb-36',
        isStandalone ? 'pt-24 md:pt-32' : 'pt-10 md:pt-16',
      )}
    >
      <div className="flex items-center gap-4 text-sm">
        <Progress
          aria-label={`${step + 1}/${total}`}
          className="flex-1"
          value={((step + 1) / total) * 100}
        />
        <span>
          {step + 1}/{total}
        </span>
      </div>
      <h1 className="text-3xl font-semibold leading-tight tracking-tight">
        {current
          ? current.label[locale]
          : t(photoOrderToken ? 'preview' : 'email')}
      </h1>
      <p className="text-foreground/70">
        {!current
          ? t('notice')
          : current.type === 'people'
            ? t('photoA')
            : !current.required
              ? t('optional')
              : t('preview')}
      </p>
      {current?.type === 'choice' && (
        <OptionTileGroup
          ariaLabel={current.label[locale]}
          columns={1}
          value={value}
          onValueChange={answer}
        >
          {(key === 'recipient'
            ? config.recipients.map((r) => ({
                value: r,
                text: recipient(r),
              }))
            : current.options
                ?.filter(
                  (o) =>
                    key !== 'filmType' ||
                    config.types.some((k) => k === o.value),
                )
                .map((o) => ({ value: o.value, text: o.label[locale] }))
          )?.map((o) => (
            <OptionTile key={o.value} value={o.value} title={o.text} />
          ))}
        </OptionTileGroup>
      )}
      {current?.type === 'people' && (
        <>
          {key === 'extraPeople' && (
            <MetaLine
              as="p"
              isInline
              items={[
                t('extraPerson'),
                formatPrice(config.addons.extraPerson[currency], locale),
              ]}
            />
          )}
          {section.map((p, i) => (
            <fieldset
              key={p.id}
              className="grid gap-2 rounded-xl border border-border p-3"
            >
              <legend>{i + 1}</legend>
              {(['name', 'age', 'role'] as const).map((field) => (
                <label key={field}>
                  {t(field)}
                  <Input
                    maxLength={field === 'age' ? 4 : field === 'name' ? 32 : 22}
                    value={p[field]}
                    onChange={(e) =>
                      edit(
                        (key === 'people' ? 0 : cast.length) + i,
                        field,
                        e.target.value,
                      )
                    }
                  />
                </label>
              ))}
              {(i > 0 || key === 'extraPeople') && (
                <Button
                  type="button"
                  variant={ButtonVariant.GHOST}
                  onClick={() => {
                    update(section.filter((_, j) => i !== j));
                    setPhotos({});
                  }}
                >
                  {t('remove')}
                </Button>
              )}
            </fieldset>
          ))}
          {section.length < (key === 'people' ? 2 : 6) && (
            <Button
              type="button"
              variant={ButtonVariant.SECONDARY}
              onClick={() => {
                update([...section, person(crypto.randomUUID())]);
                setPhotos({});
              }}
            >
              {t('add')}
            </Button>
          )}
        </>
      )}
      {current?.type === 'photos' &&
        subjects.map((p, i) => (
          <label className="block" key={p.id}>
            <MetaLine
              isInline
              items={[
                key === 'groupPhoto'
                  ? people.map((x) => x.name).join(' & ')
                  : p.name,
                'JPG, PNG, WebP',
                <>
                  10 MB
                  <Input
                    type="file"
                    accept={PHOTO_TYPES.join(',')}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      const next = { ...photos };
                      delete next[i];
                      if (
                        file &&
                        file.size <= PHOTO_MAX_BYTES &&
                        PHOTO_TYPES.some((x) => x === file.type)
                      ) {
                        next[i] = file;
                        setError('');
                      } else {
                        if (file)
                          track(
                            'validation_blocked',
                            file.size > PHOTO_MAX_BYTES
                              ? 'file_size'
                              : 'file_type',
                          );
                        setError(t('error'));
                      }
                      setPhotos(next);
                    }}
                  />
                  {photos[i]?.name}
                </>,
              ]}
            />
          </label>
        ))}
      {current?.type === 'descriptions' &&
        people.map((p, i) => (
          <label className="block" key={p.id}>
            {p.name}
            <Textarea
              maxLength={250}
              value={p.description}
              onChange={(e) => edit(i, 'description', e.target.value)}
            />
          </label>
        ))}
      {current?.type === 'pets' && (
        <FilmPetFields
          locale={locale}
          pets={pets}
          onChange={(next) => change({ pets: next })}
        />
      )}
      {current?.type === 'text' && (
        <>
          {key === 'letter' && (
            <MetaLine
              as="p"
              isInline
              items={[
                t('letter'),
                formatPrice(config.addons.letter[currency], locale),
              ]}
            />
          )}
          <Textarea
            aria-label={current.label[locale]}
            value={value}
            onChange={(e) => answer(e.target.value)}
            maxLength={current.maxLength ?? 400}
          />
        </>
      )}
      {!current && (
        <FilmNarratorField
          locale={locale}
          value={narrator}
          onChange={(next) => change({ narrator: next })}
        />
      )}
      {!current && !photoOrderToken && (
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
      )}
      {error && <InlineMessage tone="error">{error}</InlineMessage>}
      <div
        data-film-navigation={photoOrderToken ? undefined : true}
        className="fixed inset-x-0 bottom-0 z-10 border-t border-border bg-background"
      >
        <div className="mx-auto flex max-w-lg justify-between gap-2.5 px-6 pb-4 pt-3">
          <Button
            type="button"
            variant={ButtonVariant.GHOST}
            disabled={busy || !step}
            onClick={back}
            size={ButtonSize.PUBLIC}
          >
            {t('back')}
          </Button>
          <Button
            type="button"
            className="flex-1 sm:flex-none"
            disabled={busy || !isValid}
            onClick={next}
            size={ButtonSize.PUBLIC}
          >
            {busy ? t('busy') : current ? t('next') : t('start')}
          </Button>
        </div>
      </div>
    </div>
  );
}
