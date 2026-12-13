import { z } from 'zod';
import {
  FILM_MAX_PETS,
  FILM_PET_LIMITS,
  FILM_PET_SPECIES,
} from '../../constants/event-film-pet.constant';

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
