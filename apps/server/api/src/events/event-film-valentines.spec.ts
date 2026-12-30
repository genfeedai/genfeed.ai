import { FilmPreviewDto } from '@api/events/dto/event-film.dto';
import {
  filmInputs,
  filmScore,
  filmStyleKey,
} from '@api/events/event-film-catalog';
import type { FilmOrder } from '@api/events/event-film-media.service';
import { filmQuote } from '@api/events/event-film-pricing';
import { nextFilmReminder } from '@api/events/event-film-reminders.service';
import { filmReviewUntil } from '@api/events/event-film-review-window';
import {
  CHRISTMAS_FILM,
  type EventFilmConfig,
  FILM_TIERS,
  VALENTINES_FILM,
} from '@genfeedai/contracts/constants';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';

const film = {
  names: ['Noa', 'Mia'],
  answers: {},
  filmType: 'couple',
  addons: [],
  phase: 'preview',
  tier: 'classic',
  letter: null,
};
const order = (id: string, filmType = 'couple') =>
  ({
    id,
    slug: 'valentines-day',
    locale: 'en',
    film: {
      ...film,
      filmType,
      styleKey: filmStyleKey('valentines-day', filmType),
      recipient: filmType === 'couple' ? 'partner' : 'friends',
      answers: { answers: [], descriptions: ['red hair', 'blue eyes'] },
    },
  }) as unknown as FilmOrder;

describe("Valentine's film", () => {
  it.each(FILM_TIERS)('costs the same as the Christmas %s film', (tier) => {
    const quote = (config: EventFilmConfig) =>
      filmQuote(config, film, { tier, addons: [] }, 'eur', false);
    expect(quote(VALENTINES_FILM)).toEqual(quote(CHRISTMAS_FILM));
  });

  it('does not sell a kids film', () => {
    expect(() =>
      filmQuote(
        VALENTINES_FILM,
        { ...film, filmType: 'kids' },
        { tier: 'classic', addons: [] },
        'eur',
        false,
      ),
    ).toThrow();
  });

  it.each(['couple', 'two-adults'])(
    'never puts Christmas into the story, the art or the music of a %s film',
    (filmType) => {
      expect(JSON.stringify(filmInputs(order('a', filmType)))).not.toMatch(
        /christmas|santa|carol/i,
      );
      for (let i = 0; i < 40; i++) {
        expect(filmScore(order(`order-${i}`, filmType)).url).toContain(
          '/music/valentines/',
        );
      }
    },
  );

  it('keeps taking orders and giving full review time during Christmas', () => {
    const paid = new Date('2026-12-24T10:30:00.000Z');
    expect(filmReviewUntil('valentines-day', paid, paid)).toEqual(
      new Date('2026-12-24T22:30:00.000Z'),
    );
  });

  it('still produces an order paid after Valentine’s Day', () => {
    const paid = new Date('2027-02-20T10:00:00.000Z');
    expect(filmReviewUntil('valentines-day', paid, paid)).toEqual(
      new Date('2027-02-20T12:00:00.000Z'),
    );
  });

  it('reminds up to its own deadline, not the Christmas one', () => {
    const sent = new Date('2027-01-10T10:00:00.000Z');
    expect(nextFilmReminder('christmas', sent, 0)).toBeNull();
    expect(nextFilmReminder('valentines-day', sent, 0)).toEqual(
      new Date('2027-01-11T10:00:00.000Z'),
    );
  });

  it('treats a preview without an event as Christmas and refuses unknown ones', async () => {
    expect(plainToInstance(FilmPreviewDto, {}).slug).toBe('christmas');
    const invalid = async (slug: string) =>
      (await validate(plainToInstance(FilmPreviewDto, { slug }))).some(
        (error) => error.property === 'slug',
      );
    expect(await invalid('valentines-day')).toBe(false);
    expect(await invalid('halloween')).toBe(true);
  });
});
