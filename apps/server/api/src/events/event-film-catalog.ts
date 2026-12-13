import { createHash } from 'node:crypto';
import { eventEmailLocale } from '@api/events/event-email.copy';
import type { FilmOrder } from '@api/events/event-film-media.service';
import {
  filmPets,
  PET_ART_RULE,
  PET_SCRIPT_RULE,
  petCast,
} from '@api/events/event-film-pets';
import { CHRISTMAS_FILM, filmTier } from '@genfeedai/contracts/constants';
import * as presets from '@genfeedai/contracts/constants/preset-catalog.generated';
import { readRecord } from '@genfeedai/utils/data/extract.util';
import { z } from 'zod';

const presetSchema = z.object({
  key: z.string(),
  prompt: z.string(),
  values: z.record(z.string(), z.unknown()),
});
function preset(key: string) {
  const group = key.startsWith('christmas-')
    ? presets.SEASONAL_FILM_PRESET_DATA
    : presets.STORY_FILM_PRESET_DATA;
  if (!Array.isArray(group)) throw new Error('Missing story catalog');
  return presetSchema.parse(group.find((entry) => entry.key === key));
}

/** The style a new film of this type is created with; the film keeps it for every later render. */
export function filmStyleKey(filmType: string) {
  return z.string().parse(preset(`christmas-film-${filmType}`).values.styleKey);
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
function storyAnswers(film: FilmOrder['film']): Record<string, string> {
  const seasonal = preset(`christmas-film-${film.filmType}`);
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

/** A pooled carol matching the film's chosen tone, stable for the order. */
export function filmScore({ film, id }: FilmOrder) {
  const tracks = scoreSchema.parse(preset('story-film-music').values.tracks);
  const tone = storyAnswers(film).tone;
  const fitting = tracks.filter((track) => track.mood === tone);
  const pool = fitting.length ? fitting : tracks;
  return pool[
    createHash('sha256').update(id).digest().readUInt32BE(0) % pool.length
  ];
}

export function filmInputs(
  { film, locale: language }: FilmOrder,
  referenceImage?: string,
) {
  const locale = eventEmailLocale(language);
  const seasonal = preset(`christmas-film-${film.filmType}`);
  const narrator = preset(`story-film-narrator-${locale}`);
  const style = preset(film.styleKey);
  const title = z.string().parse(readRecord(seasonal.values.title)[locale]);
  const data = readRecord(film.answers);
  const pets = filmPets(film.answers);
  const withPetRule = (prompt: string, rule: string) =>
    pets.length ? `${prompt} ${rule}` : prompt;
  const answers: Record<string, unknown> = {
    ...storyAnswers(film),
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
    title: title.replace('{{names}}', () => names),
    sceneCount: CHRISTMAS_FILM.tiers[filmTier(film.tier)].scenes,
    answersJson: JSON.stringify({
      ...answers,
      names: film.names,
      recipient: film.recipient,
    }),
    sceneTemplate: withPetRule(
      preset(String(seasonal.values.scenesKey)).prompt,
      PET_SCRIPT_RULE,
    ),
    occasion: seasonal.prompt,
    imagePrompt: seasonal.prompt,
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
