import { FilmPreviewDto } from '@api/events/dto/event-film.dto';
import { filmInputs, filmScore } from '@api/events/event-film-catalog';
import type { FilmOrder } from '@api/events/event-film-media.service';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';

const HELMUT = 'dFA3XRddYScy6ylAYTIO';
const STEFAN = 'iMHt6G42evkXunaDU065';
const GEORGE = 'JBFqnCBsd6RMkjVDRZzb';

const order = (narrator?: string) =>
  ({
    slug: 'christmas',
    locale: 'de',
    film: {
      names: ['Noa', 'Mia'],
      filmType: 'couple',
      styleKey: 'story-film-style-animated',
      recipient: 'partner',
      tier: 'classic',
      answers: { answers: ['partner'], narrator },
    },
  }) as unknown as FilmOrder;

describe('film narrator', () => {
  it('reads the film in the voice the buyer picked', () => {
    expect(filmInputs(order(STEFAN)).voice.voiceId).toBe(STEFAN);
  });

  it.each([
    ['no voice was picked', undefined],
    ['the voice is unknown', 'not-a-voice'],
    ['the voice belongs to another language', GEORGE],
  ])('falls back to the first voice of the language when %s', (_, chosen) => {
    expect(filmInputs(order(chosen)).voice.voiceId).toBe(HELMUT);
  });

  it('keeps the picked narrator, the pets and the carol apart in one film', () => {
    const pets = [{ name: 'Bruno', species: 'dog', appearance: 'brown' }];
    const both = order(STEFAN);
    both.film.answers = { ...(both.film.answers as object), pets };
    const inputs = filmInputs(both);

    expect(inputs.voice.voiceId).toBe(STEFAN);
    expect(inputs.art.characters).toContain('Bruno');
    expect(filmScore({ ...both, id: 'order-1' })).toEqual(
      filmScore({ ...order(), id: 'order-1' }),
    );
  });

  it('accepts a preview request with or without a narrator', async () => {
    const errors = async (narrator: unknown) =>
      (await validate(plainToInstance(FilmPreviewDto, { narrator })))
        .map((error) => error.property)
        .includes('narrator');

    expect(await errors(STEFAN)).toBe(false);
    expect(await errors(undefined)).toBe(false);
    expect(await errors(42)).toBe(true);
    expect(await errors('x'.repeat(65))).toBe(true);
  });
});
