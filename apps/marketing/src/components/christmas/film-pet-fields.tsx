'use client';
import { ButtonVariant } from '@genfeedai/contracts';
import type { FilmPet } from '@genfeedai/contracts/api-types/contracts/event-film-pet.contract';
import {
  CHRISTMAS_FILM,
  FILM_MAX_PETS,
  FILM_PET_LIMITS,
  FILM_PET_SPECIES,
  getEventCurrency,
} from '@genfeedai/contracts/constants';
import { Button } from '@ui/primitives/button';
import { Input } from '@ui/primitives/input';
import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
import { Textarea } from '@ui/primitives/textarea';
import { MetaLine } from '@ui/typography/meta-line';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import { formatPrice } from './christmas-format';
import { filmCopy } from './film-copy';

/** A pet as the buyer types it; `id` keys its fields. */
export type FilmPetDraft = FilmPet & { id: string };

export interface FilmPetFieldsProps {
  locale: MarketingLocale;
  pets: FilmPetDraft[];
  onChange: (pets: FilmPetDraft[]) => void;
}

/** The request form of a draft: only an `other` animal names its species. */
export function filmPet({ id, otherSpecies, ...pet }: FilmPetDraft): FilmPet {
  return pet.species === 'other' ? { ...pet, otherSpecies } : pet;
}

/** Lengths are capped by the fields, and the API validates and trims. */
export function isFilmPetComplete(pet: FilmPetDraft): boolean {
  return Boolean(
    pet.name.trim() &&
      pet.appearance.trim() &&
      (pet.species !== 'other' || pet.otherSpecies?.trim()),
  );
}

export function FilmPetFields({ locale, pets, onChange }: FilmPetFieldsProps) {
  const { t } = filmCopy(locale);
  const edit = (id: string, change: Partial<FilmPet>) =>
    onChange(pets.map((p) => (p.id === id ? { ...p, ...change } : p)));
  return (
    <>
      <MetaLine
        as="p"
        isInline
        items={[
          t('extraPerson'),
          formatPrice(
            CHRISTMAS_FILM.addons.extraPerson[getEventCurrency(locale)],
            locale,
          ),
        ]}
      />
      {pets.map((pet, i) => (
        <fieldset
          key={pet.id}
          className="grid gap-2 rounded-xl border border-border p-3"
        >
          <legend>
            {t('pet')} {i + 1}
          </legend>
          <label>
            {t('petName')}
            <Input
              maxLength={FILM_PET_LIMITS.name}
              value={pet.name}
              onChange={(e) => edit(pet.id, { name: e.target.value })}
            />
          </label>
          <OptionTileGroup
            ariaLabel={t('species')}
            columns={3}
            value={pet.species}
            onValueChange={(species) => edit(pet.id, { species })}
          >
            {FILM_PET_SPECIES.map((species) => (
              <OptionTile key={species} value={species} title={t(species)} />
            ))}
          </OptionTileGroup>
          {pet.species === 'other' && (
            <label>
              {t('otherSpecies')}
              <Input
                maxLength={FILM_PET_LIMITS.otherSpecies}
                value={pet.otherSpecies ?? ''}
                onChange={(e) => edit(pet.id, { otherSpecies: e.target.value })}
              />
            </label>
          )}
          <label>
            {t('appearance')}
            <Textarea
              maxLength={FILM_PET_LIMITS.appearance}
              value={pet.appearance}
              onChange={(e) => edit(pet.id, { appearance: e.target.value })}
            />
          </label>
          <Button
            type="button"
            variant={ButtonVariant.GHOST}
            onClick={() => onChange(pets.filter((p) => p.id !== pet.id))}
          >
            {t('remove')}
          </Button>
        </fieldset>
      ))}
      {pets.length < FILM_MAX_PETS && (
        <Button
          type="button"
          variant={ButtonVariant.SECONDARY}
          onClick={() =>
            onChange([
              ...pets,
              {
                id: crypto.randomUUID(),
                name: '',
                species: 'dog',
                appearance: '',
              },
            ])
          }
        >
          {t('addPet')}
        </Button>
      )}
    </>
  );
}
