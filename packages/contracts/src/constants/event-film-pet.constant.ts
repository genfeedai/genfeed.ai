/**
 * Pets in the personalised film. They are cast members of their own: never part
 * of `names` (the people), each billed as one `extraPerson` add-on.
 */
import { z } from 'zod';

export const FILM_PET_SPECIES = ['dog', 'cat', 'other'] as const;
export type FilmPetSpecies = (typeof FILM_PET_SPECIES)[number];
export const FILM_MAX_PETS = 2;
export const FILM_PET_LIMITS = {
  name: 32,
  otherSpecies: 32,
  appearance: 200,
} as const;

const text = (max: number) => z.string().trim().min(1).max(max);

export const filmPetSchema = z
  .object({
    name: text(FILM_PET_LIMITS.name),
    species: z.enum(FILM_PET_SPECIES),
    otherSpecies: text(FILM_PET_LIMITS.otherSpecies).optional(),
    appearance: text(FILM_PET_LIMITS.appearance),
  })
  .refine((pet) => pet.species !== 'other' || Boolean(pet.otherSpecies), {
    message: 'Name the species',
    path: ['otherSpecies'],
  });
export type FilmPet = z.infer<typeof filmPetSchema>;

/** Orders made before pets existed carry none. */
export const filmPetsSchema = z
  .array(filmPetSchema)
  .max(FILM_MAX_PETS)
  .default([]);
