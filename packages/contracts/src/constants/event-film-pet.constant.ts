/**
 * Pets in the personalised film. They are cast members of their own: never part
 * of `names` (the people), each billed as one `extraPerson` add-on.
 *
 * The marketing client ships these, so keep this file free of zod; the schemas
 * live in `api-types/contracts/event-film-pet.contract`.
 */
export const FILM_PET_SPECIES = ['dog', 'cat', 'other'] as const;
export type FilmPetSpecies = (typeof FILM_PET_SPECIES)[number];
export const FILM_MAX_PETS = 2;
export const FILM_PET_LIMITS = {
  name: 32,
  otherSpecies: 32,
  appearance: 200,
} as const;
