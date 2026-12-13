import {
  FILM_MAX_PETS,
  FILM_PET_SPECIES,
} from '@genfeedai/contracts/constants';
import type { FilmPetDraft } from './film-pet-fields';

/** One person in the film, as the buyer types them. */
export interface FilmPerson {
  id: string;
  name: string;
  age: string;
  role: string;
  description: string;
}

/**
 * The answers of an unfinished questionnaire. Photos are never kept: a file
 * cannot be stored, and a face has no business sitting on the device.
 */
export interface FilmDraft {
  answers: Record<string, string>;
  cast: FilmPerson[];
  email: string;
  extras: FilmPerson[];
  narrator: string;
  pets: FilmPetDraft[];
  /** The step the buyer last saw, from 0. */
  step: number;
}

/**
 * localStorage, not sessionStorage: an ad opens the page in Instagram's or
 * Facebook's browser, which drops the session when it closes, and a buyer who
 * comes back from the ad a day later should find their answers.
 */
const KEY = 'genfeed.christmas-film';
/** A photos order adds a film from its own page, so it keeps its own answers. */
const UPSELL_KEY = 'genfeed.christmas-film.upsell';
const VERSION = 1;
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_CAST = 2;
const MAX_EXTRAS = 6;

export function filmDraftKey(isUpsell: boolean): string {
  return isUpsell ? UPSELL_KEY : KEY;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === 'string';
}

function isAnswers(value: unknown): value is Record<string, string> {
  return isObject(value) && Object.values(value).every(isText);
}

function isPerson(value: unknown): value is FilmPerson {
  return (
    isObject(value) &&
    ['id', 'name', 'age', 'role', 'description'].every((field) =>
      isText(value[field]),
    )
  );
}

function isSpecies(value: unknown): value is FilmPetDraft['species'] {
  return FILM_PET_SPECIES.some((species) => species === value);
}

function isPet(value: unknown): value is FilmPetDraft {
  return (
    isObject(value) &&
    isText(value.id) &&
    isText(value.name) &&
    isText(value.appearance) &&
    isSpecies(value.species) &&
    (value.otherSpecies === undefined || isText(value.otherSpecies))
  );
}

function isList<T>(
  value: unknown,
  isItem: (item: unknown) => item is T,
  max: number,
): value is T[] {
  return Array.isArray(value) && value.length <= max && value.every(isItem);
}

function isDraft(value: unknown): value is FilmDraft {
  return (
    isObject(value) &&
    isAnswers(value.answers) &&
    isList(value.cast, isPerson, MAX_CAST) &&
    value.cast.length > 0 &&
    isList(value.extras, isPerson, MAX_EXTRAS) &&
    isList(value.pets, isPet, FILM_MAX_PETS) &&
    isText(value.narrator) &&
    isText(value.email) &&
    Number.isInteger(value.step) &&
    Number(value.step) >= 0
  );
}

/** The answers saved on this device, or null when there are none to resume. */
export function readFilmDraft(key: string, now = Date.now()): FilmDraft | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return null;
    const stored: unknown = JSON.parse(raw);
    if (
      isObject(stored) &&
      stored.version === VERSION &&
      typeof stored.savedAt === 'number' &&
      now - stored.savedAt < MAX_AGE_MS &&
      isDraft(stored.draft)
    ) {
      return stored.draft;
    }
    window.localStorage.removeItem(key);
    return null;
  } catch {
    return null;
  }
}

/** Keeps the answers. Storage can be blocked; the questionnaire works without it. */
export function saveFilmDraft(key: string, draft: FilmDraft): void {
  try {
    window.localStorage.setItem(
      key,
      JSON.stringify({ draft, savedAt: Date.now(), version: VERSION }),
    );
  } catch {
    // A private window or a full storage: the answers simply are not kept.
  }
}

/** Forgets the answers once the poster is requested. */
export function clearFilmDraft(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Blocked storage held nothing to clear.
  }
}
