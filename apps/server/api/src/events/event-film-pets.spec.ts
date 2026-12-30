import { FilmPreviewDto } from '@api/events/dto/event-film.dto';
import { filmInputs, filmScore } from '@api/events/event-film-catalog';
import type { FilmOrder } from '@api/events/event-film-media.service';
import { filmMotionPrompt } from '@api/events/event-film-pets';
import { filmQuote } from '@api/events/event-film-pricing';
import { CHRISTMAS_FILM } from '@genfeedai/contracts/constants';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';

const pets = [
  {
    name: 'Bruno',
    species: 'dog',
    appearance: 'brown and white beagle, one floppy ear',
  },
  {
    name: 'Kiwi',
    species: 'other',
    otherSpecies: 'rabbit',
    appearance: 'grey lop with a white nose',
  },
];
const order = (answers: Record<string, unknown>) =>
  ({
    slug: 'christmas',
    locale: 'en',
    film: {
      names: ['Noa', 'Mia'],
      filmType: 'couple',
      styleKey: 'story-film-style-animated',
      recipient: 'partner',
      tier: 'classic',
      answers: {
        answers: ['partner'],
        descriptions: ['red hair', 'blue eyes'],
        ...answers,
      },
    },
  }) as unknown as FilmOrder;

describe('film pets', () => {
  it('puts every pet into the cast, the story data and the drawing rules', () => {
    const inputs = filmInputs(order({ pets }));

    for (const prompt of [inputs.art.characters, inputs.answersJson]) {
      expect(prompt).toContain('Bruno');
      expect(prompt).toContain('brown and white beagle, one floppy ear');
      expect(prompt).toContain('"species":"dog"');
      expect(prompt).toContain('Kiwi');
      expect(prompt).toContain('"species":"rabbit"');
      expect(prompt).toContain('pet animal, not a person');
    }
    expect(inputs.art.style).toContain('Pets are animals');
    expect(inputs.sceneTemplate).toContain('Pets are animals');
    expect(inputs.names).toBe('Noa & Mia');
  });

  it('scores a film with pets from the same carol as one without', () => {
    const withPets = { ...order({ pets }), id: 'order-1' } as FilmOrder;
    const without = { ...order({}), id: 'order-1' } as FilmOrder;

    expect(filmScore(withPets)).toEqual(filmScore(without));
    expect(filmScore(withPets).url).toMatch(/^https:\/\//);
  });

  it('leaves an order without typed pets as it was', () => {
    const inputs = filmInputs(order({}));

    expect(inputs.art.style).not.toContain('Pets are animals');
    expect(inputs.sceneTemplate).not.toContain('Pets are animals');
  });

  it('charges each pet as one additional cast member', () => {
    const quote = filmQuote(
      CHRISTMAS_FILM,
      {
        names: ['Noa', 'Mia'],
        answers: { pets },
        addons: [],
        filmType: 'couple',
        phase: 'preview',
        tier: 'classic',
        letter: null,
      },
      { tier: 'classic', addons: [] },
      'eur',
      false,
    );

    expect(quote).toEqual({ amountCents: 4970, addons: ['extraPerson'] });
  });

  it('keeps the animal an animal in motion clips of a film with pets', () => {
    expect(filmMotionPrompt({ pets }, 'falling snow')).toMatch(
      /^falling snow Any animal .*never becomes a person/,
    );
    expect(filmMotionPrompt({ answers: [] }, 'falling snow')).toBe(
      'falling snow',
    );
  });

  it.each([
    ['no pets', undefined, true],
    ['two pets', pets, true],
    ['three pets', [...pets, pets[0]], false],
    ['an unknown species', [{ ...pets[0], species: 'horse' }], false],
    ['an unnamed other species', [{ ...pets[1], otherSpecies: ' ' }], false],
    ['no appearance', [{ name: 'Bruno', species: 'dog' }], false],
    ['a long appearance', [{ ...pets[0], appearance: 'a'.repeat(201) }], false],
    ['a non-object', ['Bruno'], false],
  ])('validates a preview with %s', async (_label, value, isValid) => {
    const dto = plainToInstance(FilmPreviewDto, { pets: value });
    const errors = await validate(dto);
    expect(errors.some((error) => error.property === 'pets')).toBe(!isValid);
  });
});
