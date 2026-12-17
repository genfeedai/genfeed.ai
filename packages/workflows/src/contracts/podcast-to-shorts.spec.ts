import { describe, expect, it } from 'vitest';
import { planPodcastRecap, podcastSettings } from './podcast-to-shorts';

describe('podcast to Shorts', () => {
  it('requires an explicit preset tag', () => {
    expect(podcastSettings('My podcast')).toEqual({});
    expect(podcastSettings('[podcast] Ep 1')).toEqual({
      mode: 'raw-cut',
      preset: 'podcast',
    });
  });
  it('orders excerpts by source time and keeps a qualification without repeating overlapping speech', () => {
    const first = {
      id: 'a',
      start_time: 1,
      end_time: 12,
      title: 'Cost',
      summary: 'Free only for students.',
      script: 'Only for students.',
    };
    const second = {
      ...first,
      id: 'b',
      start_time: 23,
      end_time: 30,
      title: 'Dates',
      summary: 'Opens in April.',
    };
    const recap = planPodcastRecap([
      second,
      { ...first, id: 'overlap', start_time: 7, end_time: 16 },
      first,
    ]);
    expect(recap.durationSeconds).toBe(18);
    expect(recap.chapters).toMatchObject([
      { highlightId: 'a', recapStart: 0, transcript: 'Only for students.' },
      { highlightId: 'b', recapStart: 11 },
    ]);
    expect(recap.draft).toBe(
      'Cost\nFree only for students.\n\nDates\nOpens in April.',
    );
  });
});
