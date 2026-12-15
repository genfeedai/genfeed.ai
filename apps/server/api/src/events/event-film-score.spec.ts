import { filmScore, filmScoreCredit } from '@api/events/event-film-catalog';
import type { FilmOrder } from '@api/events/event-film-media.service';
import { describe, expect, it } from 'vitest';

const order = (id: string, tone: string) =>
  ({
    id,
    slug: 'christmas',
    locale: 'en',
    film: {
      names: ['Noa'],
      filmType: 'kids',
      answers: {
        answers: Array.from({ length: 20 }, (_, index) =>
          index === 12 ? tone : '',
        ),
      },
    },
  }) as unknown as FilmOrder;

// The pinned story-film-music preset; catalog keys never change. The api
// suite runs unisolated, so the generated catalog cannot be mocked per file.
const POOL = {
  tender: ['midnight-clear', 'oh-christmas-tree', 'star-of-bethlehem'],
  playful: ['sugar-plum-fairy', 'deck-the-halls', 'a-christmas-ball'],
  adventurous: ['jul', 'o-holy-night'],
  quiet: ['silent-night-piano', 'music-box'],
};
const ids = Array.from({ length: 40 }, (_, index) => `order-${index}`);

describe('film score', () => {
  it('reads the tone answer from the kids questionnaire position', () => {
    expect(POOL.quiet).toContain(filmScore(order('a', 'quiet')).key);
  });

  it('picks only carols that match the chosen tone', () => {
    for (const [tone, keys] of Object.entries(POOL)) {
      for (const id of ids) {
        expect(keys).toContain(filmScore(order(id, tone)).key);
      }
    }
  });

  it('carries the attribution a licence asks for, and none otherwise', () => {
    const picks = ids.map((id) => filmScore(order(id, 'playful')));
    const credited = picks.filter((pick) => pick.key !== 'a-christmas-ball');
    const publicDomain = picks.filter(
      (pick) => pick.key === 'a-christmas-ball',
    );
    expect(credited.length).toBeGreaterThan(0);
    expect(publicDomain.length).toBeGreaterThan(0);
    for (const pick of credited) {
      expect(pick.credit).toMatch(/^Music: .*Kevin MacLeod.*CC BY/);
    }
    for (const pick of publicDomain) {
      expect(pick.credit).toBeUndefined();
    }
  });

  it('falls back to the whole pool when no carol fits the tone', () => {
    const keys = new Set(
      ids.map((id) => filmScore(order(id, 'unknown-tone')).key),
    );
    expect(keys.size).toBeGreaterThan(3);
    for (const key of keys) {
      expect(Object.values(POOL).flat()).toContain(key);
    }
  });

  it('keeps the same carol for the same order', () => {
    expect(filmScore(order('order-7', 'tender'))).toEqual(
      filmScore(order('order-7', 'tender')),
    );
  });
  it('credits the recording stored with the film, not a fresh pick', () => {
    const film = (narration: string | null) =>
      ({
        items: [
          { kind: 'speech', narration: 'Once upon a time' },
          { kind: 'music', narration },
        ],
      }) as unknown as FilmOrder['film'];
    expect(filmScoreCredit(film('Music: Jul, CC BY 4.0'))).toBe(
      'Music: Jul, CC BY 4.0',
    );
    // A score recorded before the pool shipped is the synthesized music box.
    expect(filmScoreCredit(film(null))).toBeUndefined();
    expect(
      filmScoreCredit({ items: [] } as unknown as FilmOrder['film']),
    ).toBeUndefined();
  });
});
