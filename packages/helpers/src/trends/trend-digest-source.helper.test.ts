import { describe, expect, it } from 'vitest';

import {
  assembleTrendDigest,
  buildTrendDigestItems,
  type RawTrendHashtag,
  type RawTrendSound,
  type RawTrendVideo,
  trendDigestItemKey,
} from './trend-digest-source.helper';

const video: RawTrendVideo = {
  platform: 'tiktok',
  title: 'Cat does a backflip',
  videoUrl: 'https://tiktok.com/@a/video/1',
  viewCount: 1_500_000,
  viralScore: 92,
};

const hashtag: RawTrendHashtag = {
  hashtag: 'trendingnow',
  platform: 'instagram',
  postCount: 23_400,
  viralityScore: 81,
};

const sound: RawTrendSound = {
  playUrl: 'https://tiktok.com/music/1',
  soundName: 'Catchy hook',
  usageCount: 14,
  viralityScore: 88,
};

describe('buildTrendDigestItems brand digest', () => {
  it('breaks a tie on views when every score is saturated at 100', () => {
    const items = buildTrendDigestItems(
      {
        hashtags: [],
        sounds: [],
        videos: [
          { ...video, title: 'Fewer views', viewCount: 10, viralScore: 100 },
          { ...video, title: 'More views', viewCount: 900, viralScore: 100 },
        ],
      },
      { minViralScore: 70 },
    );

    expect(items.map((item) => item.topic)).toEqual([
      'More views',
      'Fewer views',
    ]);
  });

  it('keeps the niche terms a video matched', () => {
    const [item] = buildTrendDigestItems(
      {
        hashtags: [],
        sounds: [],
        videos: [{ ...video, matchedTerms: ['ai video', 'ugc'] }],
      },
      { minViralScore: 70 },
    );

    expect(item.matchedTerms).toEqual(['ai video', 'ugc']);
  });
});

describe('buildTrendDigestItems', () => {
  it('maps the stored document fields the ingest actually writes', () => {
    const [item] = buildTrendDigestItems(
      { hashtags: [], sounds: [], videos: [video] },
      { minViralScore: 70 },
    );

    expect(item).toEqual({
      platform: 'tiktok',
      topic: 'Cat does a backflip',
      type: 'video',
      url: 'https://tiktok.com/@a/video/1',
      usageCount: 1_500_000,
      viralScore: 92,
    });
  });

  it('drops entries with no usable topic instead of emitting a placeholder', () => {
    const items = buildTrendDigestItems(
      {
        hashtags: [{ ...hashtag, hashtag: undefined }],
        sounds: [{ ...sound, soundName: undefined }],
        videos: [{ ...video, description: undefined, title: undefined }],
      },
      { minViralScore: 70 },
    );

    expect(items).toEqual([]);
  });

  it('falls back to the video description when there is no title', () => {
    const [item] = buildTrendDigestItems(
      {
        hashtags: [],
        sounds: [],
        videos: [{ ...video, description: 'A caption', title: undefined }],
      },
      { minViralScore: 70 },
    );

    expect(item?.topic).toBe('A caption');
  });

  it('keeps sounds that clear the score gate', () => {
    const items = buildTrendDigestItems(
      { hashtags: [], sounds: [sound], videos: [] },
      { minViralScore: 70 },
    );

    expect(items).toEqual([
      {
        platform: 'tiktok',
        topic: 'Catchy hook',
        type: 'sound',
        url: 'https://tiktok.com/music/1',
        usageCount: 14,
        viralScore: 88,
      },
    ]);
  });

  it('applies one score gate across every trend type', () => {
    const items = buildTrendDigestItems(
      {
        hashtags: [{ ...hashtag, viralityScore: 40 }],
        sounds: [{ ...sound, viralityScore: 40 }],
        videos: [{ ...video, viralScore: 40 }],
      },
      { minViralScore: 70 },
    );

    expect(items).toEqual([]);
  });

  it('never invents a score for an unscored entry', () => {
    const items = buildTrendDigestItems(
      {
        hashtags: [],
        sounds: [{ ...sound, viralityScore: undefined }],
        videos: [],
      },
      { minViralScore: 70 },
    );

    expect(items).toEqual([]);
  });

  it('drops unscored entries even when the threshold is zero', () => {
    const items = buildTrendDigestItems(
      {
        hashtags: [{ ...hashtag, viralityScore: undefined }],
        sounds: [{ ...sound, viralityScore: undefined }],
        videos: [{ ...video, viralScore: undefined }],
      },
      { minViralScore: 0 },
    );

    expect(items).toEqual([]);
  });

  it('keeps a genuinely zero-scored entry when the threshold is zero', () => {
    const items = buildTrendDigestItems(
      { hashtags: [], sounds: [], videos: [{ ...video, viralScore: 0 }] },
      { minViralScore: 0 },
    );

    expect(items.map((item) => item.viralScore)).toEqual([0]);
  });

  it('rejects non-viral trends and strictly ranks calibrated scores', () => {
    const items = buildTrendDigestItems(
      {
        hashtags: [{ ...hashtag, viralityScore: 82 }],
        sounds: [{ ...sound, viralityScore: 68 }],
        videos: [
          { ...video, title: 'Strong', viralScore: 70 },
          { ...video, title: 'Breakout', viralScore: 83 },
          { ...video, title: 'Weak', viralScore: 46 },
        ],
      },
      { minViralScore: 70 },
    );

    expect(items.map((item) => item.viralScore)).toEqual([83, 82, 70]);
    expect(items.map((item) => item.topic)).toEqual([
      'Breakout',
      '#trendingnow',
      'Strong',
    ]);
  });

  it('honours the limit after ranking', () => {
    const items = buildTrendDigestItems(
      {
        hashtags: [hashtag],
        sounds: [sound],
        videos: [video],
      },
      { limit: 2, minViralScore: 70 },
    );

    expect(items.map((item) => item.viralScore)).toEqual([92, 88]);
  });

  it('restricts to the requested platforms when given', () => {
    const items = buildTrendDigestItems(
      { hashtags: [hashtag], sounds: [], videos: [video] },
      { minViralScore: 70, platforms: ['tiktok'] },
    );

    expect(items.map((item) => item.platform)).toEqual(['tiktok']);
  });

  it('keeps topic-corpus rows get_trends would list when they clear the threshold', () => {
    const items = buildTrendDigestItems(
      {
        hashtags: [],
        sounds: [],
        topics: [
          { name: 'Named hook', platform: 'tiktok', score: 91 },
          {
            data: { score: 84, topic: 'Nested topic' },
            platform: 'youtube',
          },
          { platform: 'instagram', topic: 'Column score', viralityScore: 77 },
        ],
        videos: [],
      },
      { minViralScore: 70, platforms: ['tiktok', 'instagram', 'youtube'] },
    );

    expect(items).toEqual([
      {
        platform: 'tiktok',
        topic: 'Named hook',
        type: 'topic',
        viralScore: 91,
      },
      {
        platform: 'youtube',
        topic: 'Nested topic',
        type: 'topic',
        viralScore: 84,
      },
      {
        platform: 'instagram',
        topic: 'Column score',
        type: 'topic',
        viralScore: 77,
      },
    ]);
  });

  it('reads a video score stored as viralityScore instead of viralScore', () => {
    const [item] = buildTrendDigestItems(
      {
        hashtags: [],
        sounds: [],
        videos: [{ ...video, viralScore: undefined, viralityScore: 86 }],
      },
      { minViralScore: 70 },
    );

    expect(item?.viralScore).toBe(86);
    expect(item?.topic).toBe('Cat does a backflip');
  });

  it('counts named topics that miss the viral and platform gates', () => {
    const assembly = assembleTrendDigest(
      {
        hashtags: [],
        sounds: [],
        topics: [
          { platform: 'linkedin', topic: 'Quiet week', viralityScore: 40 },
          { platform: 'reddit', topic: 'Off platform', viralityScore: 95 },
        ],
        videos: [{ ...video, title: 'Below the line', viralScore: 12 }],
      },
      {
        minViralScore: 70,
        platforms: ['tiktok', 'instagram', 'youtube', 'twitter'],
      },
    );

    expect(assembly.items).toEqual([]);
    expect(assembly.sourceTopicCount).toBe(3);
  });

  it('reports a true empty corpus as zero source topics', () => {
    const assembly = assembleTrendDigest(
      {
        hashtags: [{ ...hashtag, hashtag: '   ' }],
        sounds: [],
        topics: [{ name: '  ', score: 99 }],
        videos: [],
      },
      { minViralScore: 70 },
    );

    expect(assembly.items).toEqual([]);
    expect(assembly.sourceTopicCount).toBe(0);
  });
});

describe('assembleTrendDigest sent history', () => {
  const second: RawTrendVideo = {
    ...video,
    title: 'Dog learns to skateboard',
    videoUrl: 'https://tiktok.com/@b/video/2',
    viewCount: 900_000,
    viralScore: 92,
  };

  it('leads with the next clip once the top one was already sent', () => {
    const sent = new Set([
      trendDigestItemKey({
        platform: 'tiktok',
        topic: video.title ?? '',
        url: video.videoUrl,
      }),
    ]);

    const assembly = assembleTrendDigest(
      { hashtags: [], sounds: [], videos: [video, second] },
      { excludeKeys: sent, minViralScore: 70 },
    );

    expect(assembly.items.map((item) => item.topic)).toEqual([
      'Dog learns to skateboard',
    ]);
    expect(assembly.alreadySentCount).toBe(1);
  });

  it('returns nothing, and says why, when every clip was already sent', () => {
    const sent = new Set(
      [video, second].map((raw) =>
        trendDigestItemKey({
          platform: 'tiktok',
          topic: raw.title ?? '',
          url: raw.videoUrl,
        }),
      ),
    );

    const assembly = assembleTrendDigest(
      { hashtags: [], sounds: [], videos: [video, second] },
      { excludeKeys: sent, minViralScore: 70 },
    );

    expect(assembly.items).toEqual([]);
    expect(assembly.alreadySentCount).toBe(2);
    expect(assembly.sourceTopicCount).toBe(2);
  });

  it('keys a row without a link by its topic, ignoring case', () => {
    expect(
      trendDigestItemKey({ platform: 'TikTok', topic: ' Launch Thread ' }),
    ).toBe('tiktok:launch thread');
  });
});
