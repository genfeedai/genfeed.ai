import {
  type FilmPet,
  filmPetsSchema,
} from '@genfeedai/contracts/api-types/contracts/event-film-pet.contract';
import type { EventFilm } from '@genfeedai/prisma';
import { readRecord } from '@genfeedai/utils/data/extract.util';

/*
 * Pet details are buyer text and stay in the untrusted data blocks. These rules
 * hold no buyer text, so they can sit with the trusted instructions.
 */
export const PET_SCRIPT_RULE =
  'Pets are animals, never people: give each pet in the data a part, repeat its species, colours and markings in every imagePrompt it appears in, never let it talk or turn into a person, and let the narration use its name.';
export const PET_ART_RULE =
  'Pets are animals: draw every entry of the cast pets list as that animal, with the same species, colours and markings in every picture, never as a person and never with a human face or body. Draw a pet the supplied picture does not show from its cast description.';
const PET_MOTION_RULE =
  'Any animal in the frame stays the same animal with the same colours and markings, never talks and never becomes a person.';

export function filmPets(answers: unknown): FilmPet[] {
  return filmPetsSchema.parse(readRecord(answers).pets);
}

/** Every cast member billed as the `extraPerson` add-on: people beyond two, and every pet. */
export function filmExtras(film: Pick<EventFilm, 'names' | 'answers'>) {
  return Math.max(0, film.names.length - 2) + filmPets(film.answers).length;
}

export function petCast(pets: readonly FilmPet[]) {
  return pets.map((pet) => ({
    name: pet.name,
    species: pet.species === 'other' ? pet.otherSpecies : pet.species,
    role: 'pet animal, not a person',
    appearance: pet.appearance,
  }));
}

export function filmMotionPrompt(answers: unknown, prompt: string) {
  return filmPets(answers).length ? `${prompt} ${PET_MOTION_RULE}` : prompt;
}
