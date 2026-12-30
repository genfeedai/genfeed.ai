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
  EVENT_PAGES,
  EVENT_SLUGS,
  type EventFilmConfig,
  FILM_TIERS,
} from '@genfeedai/contracts/constants';
import { describe, expect, it } from 'vitest';

const occasions = EVENT_SLUGS.filter(
  (slug) => slug !== 'christmas' && slug !== 'valentines-day',
);
const films = occasions.flatMap((slug) =>
  EVENT_PAGES[slug].film.types.map((filmType) => ({ filmType, slug })),
);
const film = (filmType: string) => ({
  addons: [],
  answers: { answers: [], descriptions: ['red hair', 'blue eyes'] },
  filmType,
  letter: null,
  names: ['Noa', 'Mia'],
  phase: 'preview',
  tier: 'classic',
});

describe('occasion films', () => {
  it('covers every event beside Christmas and Valentine’s Day', () => {
    expect(occasions).toHaveLength(15);
  });

  it.each(films)(
    'makes a $filmType film for $slug without another event in it',
    ({ filmType, slug }) => {
      const styleKey = filmStyleKey(slug, filmType);
      expect(styleKey).toBeTruthy();
      const order = {
        film: {
          ...film(filmType),
          recipient: EVENT_PAGES[slug].film.recipients[0],
          styleKey,
        },
        id: 'order-1',
        locale: 'en',
        slug,
      } as unknown as FilmOrder;
      expect(JSON.stringify(filmInputs(order))).not.toMatch(
        /christmas|santa|carol|valentine/i,
      );
      expect(filmScore(order).url).toMatch(/\.mp3$/);
      expect(filmScore(order).url).not.toContain('/music/christmas/');
    },
  );

  it.each(films)('charges the Christmas price for $slug $filmType', (item) => {
    for (const tier of FILM_TIERS) {
      const quote = (config: EventFilmConfig) =>
        filmQuote(
          config,
          film(item.filmType),
          { addons: [], tier },
          'eur',
          false,
        );
      expect(quote(EVENT_PAGES[item.slug].film)).toEqual(quote(CHRISTMAS_FILM));
    }
  });

  it.each(occasions)('never treats a %s order as late', (slug) => {
    const now = new Date('2027-12-25T10:00:00.000Z');
    expect(filmReviewUntil(slug, now, now)).toEqual(
      new Date('2027-12-25T22:00:00.000Z'),
    );
    expect(nextFilmReminder(slug, now, 0)).toEqual(
      new Date('2027-12-26T10:00:00.000Z'),
    );
    expect(nextFilmReminder(slug, now, 3)).toBeNull();
  });
});
