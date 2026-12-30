import {
  type EventSlug,
  FILM_FORMATS,
  FILM_MAX_PETS,
  FILM_PET_SPECIES,
  type FilmFormat,
} from '@genfeedai/contracts/constants';
import type { FilmPetDraft } from './film-pet-fields';

/** One person in the film, as the buyer types them. */
export interface FilmPerson {
  id: string;
  name: string;
  age: string;
  role: string;
  /** What they look like, when there is no photo to draw them from. */
  looks: Record<string, string>;
}

/**
 * The answers of an unfinished questionnaire. Photos are never kept: a file
 * cannot be stored, and a face has no business sitting on the device.
 */
export interface FilmDraft {
  answers: Record<string, string>;
  /** The buyer picks who the film is for; otherwise the link named them. */
  asksRecipient: boolean;
  cast: FilmPerson[];
  email: string;
  extras: FilmPerson[];
  format: FilmFormat;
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
const VERSION = 3;
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_CAST = 2;
export const MAX_EXTRAS = 6;

/** FNV-1a: the order token is a private link, so only its hash is stored. */
function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/**
 * Each gift link keeps its own answers, so a buyer who opens the kids' film
 * after the partner's starts fresh, and each photos order adding a film keeps
 * its own.
 */
export function filmDraftKey(
  slug: EventSlug,
  recipient: string,
  photoOrderToken?: string,
): string {
  const key = `genfeed.${slug}-film`;
  return photoOrderToken
    ? `${key}.order-${hash(photoOrderToken)}`
    : `${key}.${recipient}`;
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
    ['id', 'name', 'age', 'role'].every((field) => isText(value[field])) &&
    isAnswers(value.looks)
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
    typeof value.asksRecipient === 'boolean' &&
    isList(value.cast, isPerson, MAX_CAST) &&
    value.cast.length > 0 &&
    isList(value.extras, isPerson, MAX_EXTRAS) &&
    isList(value.pets, isPet, FILM_MAX_PETS) &&
    FILM_FORMATS.some((format) => format === value.format) &&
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
    // A save from the future means a wrong clock: it cannot be aged, so drop it.
    const age = isObject(stored) ? now - Number(stored.savedAt) : Number.NaN;
    if (
      isObject(stored) &&
      stored.version === VERSION &&
      Number.isFinite(age) &&
      age >= 0 &&
      age < MAX_AGE_MS &&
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

/**
 * Forgets the answers once the preview is requested, unless another tab has
 * changed them since: those are a different film, still being written.
 */
export function clearFilmDraft(key: string, submitted: FilmDraft): void {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return;
    const stored: unknown = JSON.parse(raw);
    if (
      isObject(stored) &&
      JSON.stringify(stored.draft) !== JSON.stringify(submitted)
    )
      return;
    window.localStorage.removeItem(key);
  } catch {
    // Blocked storage held nothing to clear.
  }
}
