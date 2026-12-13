import { describe, expect, it } from 'vitest';
import { filmPetsSchema } from './event-film-pet.contract';

const pet = { name: ' Bruno ', species: 'dog', appearance: 'brown beagle' };

describe('film pets', () => {
  it('parses orders without pets as none', () => {
    expect(filmPetsSchema.parse(undefined)).toEqual([]);
  });

  it('parses and trims a pet', () => {
    expect(filmPetsSchema.parse([pet])).toEqual([{ ...pet, name: 'Bruno' }]);
  });

  it('requires the species of an other pet', () => {
    const other = { ...pet, species: 'other' };
    expect(filmPetsSchema.safeParse([other]).success).toBe(false);
    expect(
      filmPetsSchema.safeParse([{ ...other, otherSpecies: 'rabbit' }]).success,
    ).toBe(true);
  });

  it('rejects a third pet, a blank name and a long appearance', () => {
    expect(filmPetsSchema.safeParse([pet, pet, pet]).success).toBe(false);
    expect(filmPetsSchema.safeParse([{ ...pet, name: ' ' }]).success).toBe(
      false,
    );
    expect(
      filmPetsSchema.safeParse([{ ...pet, appearance: 'a'.repeat(201) }])
        .success,
    ).toBe(false);
  });
});
