import { createHash } from 'node:crypto';
import { eventEmailLocale } from '@api/events/event-email.copy';
import { filmConfig } from '@api/events/event-film-config';
import type { FilmOrder } from '@api/events/event-film-media.service';
import {
  filmPets,
  PET_ART_RULE,
  PET_SCRIPT_RULE,
  petCast,
} from '@api/events/event-film-pets';
import { filmSceneCount } from '@genfeedai/contracts/constants';
import * as presets from '@genfeedai/contracts/constants/generated/preset-catalog';
import { readRecord } from '@genfeedai/utils/data/extract.util';
import { z } from 'zod';

/** The poster is the first picture drawn, and every scene copies its characters. */
const POSTER_CAST_RULE =
  'This picture is the film poster and the model for the characters of every later scene. One moment in one place, never two pictures stacked or side by side. Show every cast member together, each with the whole face clearly visible from the front or in three-quarter view, and with hair, build and clothing easy to see. Keep the lowest quarter calm, for a title.';

const presetSchema = z.object({
  key: z.string(),
  prompt: z.string(),
  values: z.record(z.string(), z.unknown()),
});
function find(group: unknown, key: string) {
  if (!Array.isArray(group)) throw new Error('Missing story catalog');
  return presetSchema.parse(group.find((entry) => entry.key === key));
}
const preset = (key: string) => find(presets.STORY_FILM_PRESET_DATA, key);

/** The event's own film of this type: its story, look and music. */
const eventPreset = (slug: string, filmType: string) =>
  find(
    presets.SEASONAL_FILM_PRESET_DATA,
    `${filmConfig(slug).presetPrefix}-${filmType}`,
  );

/** The style a new film of this type is created with; the film keeps it for every later render. */
export function filmStyleKey(slug: string, filmType: string) {
  return z.string().parse(eventPreset(slug, filmType).values.styleKey);
}

const voicesSchema = z.tuple(
  [z.object({ id: z.string().min(1) })],
  z.object({ id: z.string().min(1) }),
);

/** The buyer's narrator if this language offers it, else the first voice listed. */
function narratorVoiceId(voices: unknown, chosen: unknown) {
  const list = voicesSchema.parse(voices);
  return (list.find((voice) => voice.id === chosen) ?? list[0]).id;
}

/** Story answers by question key, without the photo and letter fields. */
function storyAnswers({ film, slug }: FilmOrder): Record<string, string> {
  const seasonal = eventPreset(slug, film.filmType);
  const questions = z
    .array(z.object({ key: z.string() }))
    .parse(preset(String(seasonal.values.questionsKey)).values.questions);
  const answers = z.array(z.string()).parse(readRecord(film.answers).answers);
  return Object.fromEntries(
    questions.flatMap((q, i) =>
      [
        'letter',
        'groupPhoto',
        'portraits',
        'descriptions',
        'photoMode',
      ].includes(q.key)
        ? []
        : [[q.key, answers[i] ?? '']],
    ),
  );
}

const scoreSchema = z
  .array(
    z.object({
      key: z.string(),
      mood: z.string(),
      title: z.string(),
      url: z.string().url(),
      // Attribution licences (CC BY) name the track in the end credits.
      credit: z.string().min(1).optional(),
    }),
  )
  .min(1);

/** The credit stored with the film's score recording; recordings made before the pool carry none. */
export function filmScoreCredit(film: FilmOrder['film']) {
  return (
    film.items.find((item) => item.kind === 'music')?.narration ?? undefined
  );
}

/** A track from the event's pool matching the film's chosen tone, stable for the order. */
export function filmScore(order: FilmOrder) {
  const { musicKey } = eventPreset(order.slug, order.film.filmType).values;
  const tracks = scoreSchema.parse(
    preset(z.string().parse(musicKey)).values.tracks,
  );
  const { tone } = storyAnswers(order);
  const fitting = tracks.filter((track) => track.mood === tone);
  const pool = fitting.length ? fitting : tracks;
  return pool[
    createHash('sha256').update(order.id).digest().readUInt32BE(0) % pool.length
  ];
}

/**
 * An order paid with a full discount is one of our own tests: only we issue
 * those codes. It runs every step on the cheapest models that can do the work,
 * for one scene: one clip for phones and one for TV.
 */
export const isTestOrder = (order: FilmOrder) =>
  Boolean(order.paidAt) && order.amountCents === 0;

export const orderSceneCount = (order: FilmOrder) =>
  isTestOrder(order) ? 1 : filmSceneCount(order.film.tier);

export function filmPosterTitle(
  { film, locale, slug }: FilmOrder,
  seasonal = eventPreset(slug, film.filmType),
) {
  const title = z
    .string()
    .parse(readRecord(seasonal.values.title)[eventEmailLocale(locale)]);
  return title.replace('{{names}}', () => film.names.join(' & '));
}

export function filmInputs(order: FilmOrder, referenceImage?: string) {
  const { film, locale: language } = order;
  const locale = eventEmailLocale(language);
  const seasonal = eventPreset(order.slug, film.filmType);
  const narrator = preset(`story-film-narrator-${locale}`);
  const style = preset(film.styleKey);
  const data = readRecord(film.answers);
  const pets = filmPets(film.answers);
  const withPetRule = (prompt: string, rule: string) =>
    pets.length ? `${prompt} ${rule}` : prompt;
  const answers: Record<string, unknown> = {
    ...storyAnswers(order),
    // Typed pets are the answer to the catalog's `pets` question; older orders keep their text.
    ...(pets.length ? { pets: petCast(pets) } : {}),
  };
  const names = film.names.join(' & ');
  const cast = JSON.stringify({
    names: film.names,
    descriptions: data.descriptions,
    people: answers.people,
    extraPeople: answers.extraPeople,
    pets: answers.pets,
  });
  return {
    brandId: 'event',
    locale,
    names,
    filmType: film.filmType,
    title: filmPosterTitle(order, seasonal),
    sceneCount: orderSceneCount(order),
    answersJson: JSON.stringify({
      ...answers,
      // Without them the writer invents looks that contradict the pictures.
      looks: data.descriptions,
      names: film.names,
      recipient: film.recipient,
    }),
    sceneTemplate: withPetRule(
      preset(String(seasonal.values.scenesKey)).prompt,
      PET_SCRIPT_RULE,
    ),
    occasion: seasonal.prompt,
    imagePrompt: `${POSTER_CAST_RULE} ${seasonal.prompt}`,
    art: {
      brandId: 'event',
      style: withPetRule(style.prompt, PET_ART_RULE),
      characters: cast,
      ...(referenceImage ? { referenceImage } : {}),
    },
    voice: {
      brandId: 'event',
      voiceId: narratorVoiceId(narrator.values.voices, data.narrator),
      language: locale,
      speed: narrator.values.speed,
      settings: narrator.values.settings,
    },
  };
}
