'use client';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import { Input } from '@ui/primitives/input';
import { MetaLine } from '@ui/typography/meta-line';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import { filmCopy } from './film-copy';
import {
  type FilmDraft,
  type FilmPerson,
  MAX_CAST,
  MAX_EXTRAS,
} from './film-draft';

const MAX_LENGTH = { name: 32, age: 4, role: 22 } as const;

export const filmPerson = (): FilmPerson => ({
  id: crypto.randomUUID(),
  name: '',
  age: '',
  role: '',
  looks: {},
});

export interface FilmNamesFieldProps {
  cast: FilmPerson[];
  extras: FilmPerson[];
  /** A child's age sets how the film draws and speaks to them. */
  hasAges: boolean;
  locale: MarketingLocale;
  /** What each person beyond the included two costs. */
  extraPrice: string;
  onChange: (next: Pick<FilmDraft, 'cast' | 'extras'>) => void;
}

/** Everyone in the film: the included two first, then anyone added to them. */
export function FilmNamesField({
  cast,
  extras,
  hasAges,
  locale,
  extraPrice,
  onChange,
}: FilmNamesFieldProps) {
  const { t } = filmCopy(locale);
  const people = [...cast, ...extras];
  const isCastFull = cast.length >= MAX_CAST;
  const save = (next: FilmPerson[]) =>
    onChange({
      cast: next.slice(0, MAX_CAST),
      extras: next.slice(MAX_CAST),
    });
  const row = (person: FilmPerson, i: number) => {
    const fields = [
      'name',
      ...(hasAges ? (['age'] as const) : []),
      ...(i >= MAX_CAST ? (['role'] as const) : []),
    ] as const;
    return (
      <fieldset className="flex items-end gap-2" key={person.id}>
        <legend className="sr-only">{i + 1}</legend>
        {fields.map((field) => (
          <label
            className={
              field === 'age' ? 'w-20 text-sm' : 'min-w-0 flex-1 text-sm'
            }
            key={field}
          >
            {t(field)}
            <Input
              autoComplete="off"
              inputMode={field === 'age' ? 'numeric' : undefined}
              maxLength={MAX_LENGTH[field]}
              size="touch"
              value={person[field]}
              onChange={(e) =>
                save(
                  people.map((p) =>
                    p.id === person.id ? { ...p, [field]: e.target.value } : p,
                  ),
                )
              }
            />
          </label>
        ))}
        {i > 0 && (
          <Button
            ariaLabel={`${t('remove')} ${person.name || i + 1}`}
            className="tracking-normal"
            size={ButtonSize.PUBLIC}
            textTransform="none"
            type="button"
            variant={ButtonVariant.GHOST}
            onClick={() => save(people.filter((p) => p.id !== person.id))}
          >
            {t('remove')}
          </Button>
        )}
      </fieldset>
    );
  };
  return (
    <>
      {people.map(row)}
      {isCastFull && (
        <MetaLine as="p" isInline items={[t('extraPerson'), extraPrice]} />
      )}
      {people.length < MAX_CAST + MAX_EXTRAS && (
        <Button
          className="tracking-normal"
          size={ButtonSize.PUBLIC}
          textTransform="none"
          type="button"
          variant={ButtonVariant.SECONDARY}
          onClick={() => save([...people, filmPerson()])}
        >
          {t('add')}
        </Button>
      )}
    </>
  );
}
