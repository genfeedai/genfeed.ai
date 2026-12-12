import { filmScore } from '@api/events/event-film-catalog';
import type { FilmOrder } from '@api/events/event-film-media.service';
import { describe, expect, it, vi } from 'vitest';

vi.mock(
  '@genfeedai/contracts/constants/preset-catalog.generated',
  async (importOriginal) => {
    const original =
      await importOriginal<
        typeof import('@genfeedai/contracts/constants/preset-catalog.generated')
      >();
    const track = (key: string, mood: string) => ({
      key,
      mood,
      title: key,
      url: `https://cdn.genfeed.ai/assets/music/${key}.mp3`,
    });
    return {
      ...original,
      STORY_FILM_PRESET_DATA: [
        ...original.STORY_FILM_PRESET_DATA,
        {
          key: 'story-film-music',
          prompt: 'Pooled carols',
          values: {
            tracks: [
              track('silent-night', 'tender'),
              track('away-in-a-manger', 'tender'),
              track('jingle-bells', 'playful'),
            ],
          },
        },
      ],
    };
  },
);

const order = (id: string, tone: string) =>
  ({
    id,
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

describe('film score', () => {
  it('reads the tone answer from the kids questionnaire position', () => {
    expect(filmScore(order('a', 'playful')).key).toBe('jingle-bells');
  });

  it('picks only carols that match the chosen tone', () => {
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) {
      expect(['silent-night', 'away-in-a-manger']).toContain(
        filmScore(order(id, 'tender')).key,
      );
    }
  });

  it('falls back to the whole pool when no carol fits the tone', () => {
    const keys = new Set(
      Array.from(
        { length: 30 },
        (_, index) => filmScore(order(`order-${index}`, 'adventurous')).key,
      ),
    );
    expect(keys.size).toBe(3);
  });

  it('keeps the same carol for the same order', () => {
    expect(filmScore(order('order-7', 'tender'))).toEqual(
      filmScore(order('order-7', 'tender')),
    );
  });
});
