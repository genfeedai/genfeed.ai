'use client';
import { type ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import {
  CHRISTMAS_FILM,
  FILM_RECIPIENTS,
  FILM_TYPES,
  type FilmRecipient,
  type FilmType,
  getEventCurrency,
} from '@genfeedai/contracts/constants';
import { cn } from '@genfeedai/helpers';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@ui/primitives/dialog';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
import { Textarea } from '@ui/primitives/textarea';
import { MetaLine } from '@ui/typography/meta-line';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import { localizedPath } from '@website-src/i18n/locale-pages';
import dynamic from 'next/dynamic';
import { useState } from 'react';
import { EventApiError, previewFilm, uploadEventPhoto } from './christmas-api';
import { readEventAttribution } from './christmas-attribution';
import {
  EMAIL_PATTERN,
  formatPrice,
  PHOTO_MAX_BYTES,
  PHOTO_TYPES,
} from './christmas-format';
import { trackChristmas, WEBSITE_ANALYTICS_EVENTS } from './christmas-track';
import { filmCopy } from './film-copy';
import {
  type FilmPetDraft,
  FilmPetFields,
  filmPet,
  isFilmPetComplete,
} from './film-pet-fields';
import { narrators, questions } from './film-questions';
import { useEventTurnstile } from './use-event-turnstile';

// Only the last step shows the voices, so the sample player loads with it.
const FilmNarratorField = dynamic(() => import('./film-narrator-field'), {
  ssr: false,
});

interface Person {
  id: string;
  name: string;
  age: string;
  role: string;
  description: string;
}
const person = (id: string): Person => ({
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

export function FilmStart({
  locale,
  recipient = 'partner',
  photoOrderToken,
  className,
  size,
}: {
  locale: MarketingLocale;
  recipient?: FilmRecipient;
  photoOrderToken?: string;
  /** Layout of the button that opens the questionnaire. */
  className?: string;
  size?: ButtonSize;
}) {
  const { t, gift } = filmCopy(locale);
  const turnstile = useEventTurnstile();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({
    recipient,
    filmType: suggest(recipient),
  });
  const type = FILM_TYPES.find((key) => key === answers.filmType) ?? 'couple';
  const [cast, setCast] = useState<Person[]>([person('lead')]);
  const [extras, setExtras] = useState<Person[]>([]);
  const [pets, setPets] = useState<FilmPetDraft[]>([]);
  const [narrator, setNarrator] = useState<string>(
    () => narrators(locale)[0].id,
  );
  const [photos, setPhotos] = useState<Record<number, File>>({});
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const all = questions(type);
  const visible = all.filter(
    (q) =>
      !(photoOrderToken && (q.key === 'photoMode' || q.when)) &&
      (!q.when || answers[q.when.key] === q.when.equals),
  );
  const current = visible[step];
  const key = current?.key;
  const value = answers[key] ?? '';
  const people = [...cast, ...extras];
  const who =
    FILM_RECIPIENTS.find((r) => r === answers.recipient) ?? 'everything';
  const section = key === 'people' ? cast : extras;
  const update = key === 'people' ? setCast : setExtras;
  const subjects = key === 'groupPhoto' ? [cast[0]] : people;
  const currency = getEventCurrency(locale);
  function edit(i: number, field: keyof Person, next: string) {
    const change = (p: Person) => ({ ...p, [field]: next });
    if (i < cast.length) setCast(cast.map((p, j) => (j === i ? change(p) : p)));
    else
      setExtras(extras.map((p, j) => (j + cast.length === i ? change(p) : p)));
  }
  function answer(next: string) {
    if (key === 'photoMode') setPhotos({});
    setAnswers({
      ...answers,
      [key]: next,
      ...(key === 'recipient'
        ? {
            filmType: suggest(
              FILM_RECIPIENTS.find((r) => r === next) ?? 'everything',
            ),
          }
        : {}),
    });
  }
  function valid() {
    if (!current)
      return Boolean(photoOrderToken) || EMAIL_PATTERN.test(email.trim());
    if (current.type === 'people')
      return section.every(
        (p) => p.name.trim() && p.role.trim() && p.age.trim(),
      );
    if (current.type === 'descriptions')
      return people.every((p) => p.description.trim());
    if (current.type === 'photos') return subjects.every((_, i) => photos[i]);
    if (current.type === 'pets') return pets.every(isFilmPetComplete);
    return !current.required || !!value.trim();
  }
  async function next() {
    if (!valid() || busy) return;
    setError('');
    if (current) {
      setStep(step + 1);
      return;
    }
    setBusy(true);
    try {
      const uploadIds: string[] = [];
      if (!photoOrderToken && answers.photoMode !== 'describe') {
        const count = answers.photoMode === 'together' ? 1 : people.length;
        for (let i = 0; i < count; i++)
          uploadIds.push(
            (await uploadEventPhoto(photos[i], await turnstile())).uploadId,
          );
        trackChristmas(WEBSITE_ANALYTICS_EVENTS.EVENT_PHOTO_UPLOADED, {
          product: 'film',
          photos: count,
          surface: 'flow',
        });
      }
      const details = (group: Person[]) =>
        group.map((p) => [p.name, p.age, p.role].join(', ')).join(' / ');
      const fields = {
        ...answers,
        people: details(cast),
        extraPeople: details(extras),
        letter: '',
      } as Record<string, string>;
      const { token } = await previewFilm({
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
        attribution: photoOrderToken
          ? undefined
          : readEventAttribution(window.location),
        turnstileToken: await turnstile(),
      });
      window.location.assign(localizedPath(`/christmas/film/${token}`, locale));
    } catch (e) {
      setError(
        t(e instanceof EventApiError && e.status === 429 ? 'limit' : 'error'),
      );
      setBusy(false);
    }
  }
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button
        type="button"
        className={cn(
          'h-auto min-h-12 whitespace-normal text-center',
          className,
        )}
        onClick={() => setOpen(true)}
        size={size}
      >
        {t(photoOrderToken ? 'upsell' : 'start')}
      </Button>
      <DialogContent className="max-h-[94dvh] overflow-y-auto sm:max-w-lg">
        <DialogBody className="space-y-5 px-6 py-6">
          <div className="flex items-center gap-4 text-sm">
            <progress
              className="w-full"
              value={step + 1}
              max={visible.length + 1}
            />
            <span>
              {step + 1}/{visible.length + 1}
            </span>
          </div>
          <DialogTitle className="text-2xl">
            {current
              ? current.label[locale]
              : t(photoOrderToken ? 'preview' : 'email')}
          </DialogTitle>
          <DialogDescription>
            {!current
              ? t('notice')
              : current.type === 'people'
                ? t('photoA')
                : !current.required
                  ? t('optional')
                  : t('preview')}
          </DialogDescription>
          {current?.type === 'choice' && (
            <OptionTileGroup
              ariaLabel={current.label[locale]}
              columns={1}
              value={value}
              onValueChange={answer}
            >
              {(key === 'recipient'
                ? FILM_RECIPIENTS.map((r) => ({ value: r, text: gift(r) }))
                : current.options?.map((o) => ({
                    value: o.value,
                    text: o.label[locale],
                  }))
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
                    formatPrice(
                      CHRISTMAS_FILM.addons.extraPerson[currency],
                      locale,
                    ),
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
                        maxLength={
                          field === 'age' ? 4 : field === 'name' ? 32 : 22
                        }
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
                          } else setError(t('error'));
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
            <FilmPetFields locale={locale} pets={pets} onChange={setPets} />
          )}
          {current?.type === 'text' && (
            <>
              {key === 'letter' && (
                <MetaLine
                  as="p"
                  isInline
                  items={[
                    t('letter'),
                    formatPrice(CHRISTMAS_FILM.addons.letter[currency], locale),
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
              onChange={setNarrator}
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
              onChange={(e) => setEmail(e.target.value)}
            />
          )}
          {error && <InlineMessage tone="error">{error}</InlineMessage>}
        </DialogBody>
        <DialogFooter className="flex-row justify-between p-5">
          <Button
            type="button"
            variant={ButtonVariant.GHOST}
            disabled={busy || !step}
            onClick={() => {
              setError('');
              setStep(step - 1);
            }}
          >
            {t('back')}
          </Button>
          <Button type="button" disabled={busy || !valid()} onClick={next}>
            {busy ? t('busy') : current ? t('next') : t('start')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
