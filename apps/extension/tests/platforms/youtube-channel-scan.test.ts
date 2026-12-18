import { describe, expect, it } from 'vitest';
import {
  isChannelVideosPath,
  parseCompactViews,
  parseRelativeAge,
  readChannelVideos,
  scoreChannelVideos,
} from '~platforms/outlier/youtube-channel-scan';

const NOW = Date.UTC(2026, 11, 1, 12);
const DAY = 86_400_000;

function lockup(views: string, age: string): string {
  return `<yt-lockup-view-model>
    <yt-thumbnail-view-model></yt-thumbnail-view-model>
    <yt-content-metadata-view-model>
      <div><span>Channel title</span></div>
      <div><span>${views}</span><span>${age}</span></div>
    </yt-content-metadata-view-model>
  </yt-lockup-view-model>`;
}

describe('isChannelVideosPath', () => {
  it.each([
    ['/@mkbhd/videos', true],
    ['/@mkbhd/videos/', true],
    ['/channel/UC123/videos', true],
    ['/c/name/videos', true],
    ['/@mkbhd', false],
    ['/@mkbhd/shorts', false],
    ['/watch', false],
  ])('%s -> %s', (path, expected) => {
    expect(isChannelVideosPath(path)).toBe(expected);
  });
});

describe('parseCompactViews', () => {
  it.each([
    ['4.4M', 4_400_000],
    ['812K views', 812_000],
    ['1,234 views', 1234],
    ['1 view', 1],
    ['No views', 0],
    ['2.1B', 2_100_000_000],
  ])('%s -> %s', (text, expected) => {
    expect(parseCompactViews(text)).toBe(expected);
  });

  it.each(['', 'Streamed live', '3d ago', '4,4 Mio. Aufrufe'])(
    'rejects %j',
    (text) => {
      expect(parseCompactViews(text)).toBeNull();
    },
  );
});

describe('parseRelativeAge', () => {
  it.each([
    ['19 hr ago', NOW - 19 * 3_600_000],
    ['7 days ago', NOW - 7 * DAY],
    ['2 wk ago', NOW - 14 * DAY],
    ['3 weeks ago', NOW - 21 * DAY],
    ['1 month ago', NOW - 30 * DAY],
    ['3d ago', NOW - 3 * DAY],
    ['2w ago', NOW - 14 * DAY],
    ['1mo ago', NOW - 30 * DAY],
    ['5h ago', NOW - 5 * 3_600_000],
    ['1y ago', NOW - 365 * DAY],
  ])('%s', (text, expected) => {
    expect(parseRelativeAge(text, NOW)).toBe(expected);
  });

  it.each([
    '',
    '812K views',
    'Premiered 3d',
    'vor 3 Tagen',
    '3 days from now',
    '1.5 weeks ago',
    '2,5 days ago',
  ])('rejects %j', (text) => {
    expect(parseRelativeAge(text, NOW)).toBeNull();
  });
});

describe('readChannelVideos', () => {
  it('reads metadata with separators and nested labels', () => {
    document.body.innerHTML = lockup(
      '500 views',
      '<span>2 wk ago</span>',
    ).replace('500 views</span>', '500 views</span><span>•</span>');
    expect(readChannelVideos(document, NOW)).toMatchObject([
      { views: 500, publishedAtMs: NOW - 14 * DAY },
    ]);
  });
  it('reads a canonical video source from a tracked tile link', () => {
    document.body.innerHTML = lockup('100K', '3d ago').replace(
      '<yt-thumbnail-view-model>',
      '<h3><a href="/watch?v=abc_123&list=uploads">My title</a></h3><yt-thumbnail-view-model><img src="https://i.ytimg.com/preview.jpg">',
    );
    expect(readChannelVideos(document, NOW)[0]).toMatchObject({
      externalIdentity: 'abc_123',
      url: 'https://www.youtube.com/watch?v=abc_123',
      title: 'My title',
      thumbnailUrl: 'https://i.ytimg.com/preview.jpg',
    });
  });
  it('reads views and age, and skips a video whose numbers do not parse', () => {
    document.body.innerHTML = [
      lockup('1.2M views', '3d ago'),
      lockup('Scheduled', '2d ago'),
      lockup('500K views', '2w ago'),
    ].join('');

    const videos = readChannelVideos(document, NOW);

    expect(videos.map(({ views, ageText }) => [views, ageText])).toEqual([
      [1_200_000, '3d ago'],
      [500_000, '2w ago'],
    ]);
  });
});

describe('scoreChannelVideos', () => {
  function videosFor(rows: [string, string][]) {
    document.body.innerHTML = rows.map(([v, a]) => lockup(v, a)).join('');
    return readChannelVideos(document, NOW);
  }

  it('scores each video against the median of the matured ones', () => {
    const scores = scoreChannelVideos(
      videosFor([
        ['1M views', '5d ago'],
        ['100K views', '1w ago'],
        ['100K views', '2w ago'],
        ['100K views', '3w ago'],
        ['100K views', '4w ago'],
        ['100K views', '5w ago'],
      ]),
      'Channel',
      NOW,
    );

    expect(scores[0]).toMatchObject({
      baseline: { medianViews: 100_000, sampleSize: 6 },
      state: 'ready',
      tier: 'breakout',
    });
    expect(scores[1]).toMatchObject({ ratio: 1, state: 'ready' });
  });

  it('marks a video under 48 hours old as new', () => {
    const scores = scoreChannelVideos(
      videosFor([
        ['9K views', '5h ago'],
        ['100K views', '1w ago'],
        ['100K views', '2w ago'],
        ['100K views', '3w ago'],
        ['100K views', '4w ago'],
        ['100K views', '5w ago'],
      ]),
      'Channel',
      NOW,
    );

    expect(scores[0].state).toBe('new');
  });

  it('has no score when fewer than five matured videos are on the page', () => {
    const scores = scoreChannelVideos(
      videosFor([
        ['1M views', '5d ago'],
        ['100K views', '1w ago'],
      ]),
      'Channel',
      NOW,
    );

    expect(scores.map(({ state }) => state)).toEqual(['nodata', 'nodata']);
    expect(scores[0].baseline).toBeNull();
  });

  it('returns nothing for an empty page', () => {
    expect(scoreChannelVideos([], 'Channel', NOW)).toEqual([]);
  });
});
