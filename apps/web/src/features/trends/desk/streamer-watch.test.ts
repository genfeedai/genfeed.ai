import { STREAMER_CHANNELS } from '@genfeedai/contracts';
import { describe, expect, it } from 'vitest';
import { blenderBrief, quoteOptions, rankUploads } from './streamer-watch';

const now = Date.UTC(2026, 1, 1);
const upload = (hours: number, views: number) => ({
  externalId: String(hours).padStart(11, '0'),
  publishedAt: new Date(now - hours * 3600000).toISOString(),
  text: 'xQc builds Roblox\nDescription',
  metrics: { views },
  platform: 'youtube',
});
const channel = STREAMER_CHANNELS[0];
const video = rankUploads(channel, [upload(2, 500)], now)[0];
if (!video) throw new Error('Expected a ranked upload');
describe('streamer watch', () => {
  it('ignores future, old and duplicate clips and resists a viral baseline outlier', () => {
    const posts = [
      upload(2, 500),
      upload(2, 500),
      upload(900, 2000),
      upload(-1, 500),
      ...[90, 100, 100, 110, 999999].map((views, i) => upload(80 + i, views)),
    ];
    expect(rankUploads(channel, posts, now)).toMatchObject([
      { ratio: 5, title: 'xQc builds Roblox' },
    ]);
    expect(video.ratio).toBeNull();
  });
  it('only suggests fresh matching X links', () => {
    const post = {
      ...upload(1, 0),
      platform: 'twitter',
      sourceUrl: 'https://x.com/test/status/123',
    };
    const { suggestion, search } = quoteOptions(
      video,
      [
        { ...post, text: 'xQc unrelated' },
        { ...post, sourceUrl: 'https://example.com/status/123' },
        { ...post, publishedAt: upload(50, 0).publishedAt },
      ],
      now,
    );
    expect(suggestion).toBeUndefined();
    expect(decodeURIComponent(search)).toContain('xQc roblox');
    expect(quoteOptions(video, [post], now).suggestion?.url).toBe(
      'https://x.com/i/status/123',
    );
  });
  it('validates the approved range and exports only the normalized X setting', () => {
    expect(blenderBrief(video, 'bad', 0, 2)).toBeNull();
    expect(blenderBrief(video, '', 5, 4)).toBeNull();
    expect(
      blenderBrief(video, 'https://x.com/test/status/123', 3, 20),
    ).toMatchObject({
      source: { startSeconds: 3, endSeconds: 20 },
      x: { settings: { quotedPost: '123' } },
    });
  });
});
