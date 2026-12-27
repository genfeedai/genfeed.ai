import { describe, expect, it } from 'vitest';
import {
  rankNichePosts,
  summarizeCaptionOpenings,
} from './outlier-caption-openings';

const cutoff = new Date('2026-12-20T00:00:00Z');
const old = new Date('2026-12-04T00:00:00Z');
function post(
  id: string,
  creator: string,
  multiple: number,
  caption: string,
  date = cutoff,
) {
  return {
    captionExcerpt: caption,
    countsReadAt: date,
    creator: { handle: creator, id: creator, nicheTags: ['food', 'ai'] },
    hashtags: [] as string[],
    id,
    outlierRatio: multiple,
    url: `https://example.test/${id}`,
  };
}

describe('niche ranking and caption openings', () => {
  const rows = [
    post('off', 'four', 250, 'Why offer free help?'),
    post('stale', 'one', 120, 'Why use AI?', old),
    post('first', 'two', 11, 'Which AI tool?'),
    post('again', 'two', 7, 'How does AI work?'),
    { ...post('tag', 'three', 4, 'What changed?'), hashtags: ['aitools'] },
    post('short', 'five', 3, '', old),
  ];
  it('keeps creator matches behind post evidence, then prefers fresh counts including day seven', () => {
    const ranked = rankNichePosts(rows, ['ai'], cutoff);
    expect(ranked.map(({ row }) => row.id)).toEqual([
      'first',
      'again',
      'tag',
      'stale',
      'off',
      'short',
    ]);
    expect(ranked[0]).toMatchObject({ matchedNiche: 'ai', nicheMatch: 'post' });
    expect(ranked[4]).toMatchObject({
      matchedNiche: 'ai',
      nicheMatch: 'creator',
    });
  });

  it('reports the uncapped median, full read range and one linked example per creator', () => {
    const groups = summarizeCaptionOpenings(
      rankNichePosts(rows, ['ai'], cutoff),
    );
    expect(groups).toMatchObject([
      {
        creatorCount: 3,
        examples: [
          { creator: 'two', url: 'https://example.test/first' },
          { creator: 'three', url: 'https://example.test/tag' },
          { creator: 'one', url: 'https://example.test/stale' },
        ],
        formula: 'How do you [task]?',
        medianMultiple: 9,
        newestCountsReadAt: cutoff.toISOString(),
        oldestCountsReadAt: old.toISOString(),
        type: 'question',
      },
    ]);
  });

  it('does not count a repeat creator or an unrelated caption towards the minimum', () => {
    expect(
      summarizeCaptionOpenings(
        rankNichePosts(rows.slice(0, 4), ['ai'], cutoff),
      ),
    ).toEqual([]);
  });
});
