import type { TwitterTimelineResponse } from '@api/services/integrations/twitter/services/twitter-native-timeline.types';
import { mapTwitterTimeline } from '@api/services/integrations/twitter/services/twitter-native-timeline.util';
import { TwitterResponseMapper } from '@api/services/integrations/twitter/services/twitter-response.mapper';
import { describe, expect, it } from 'vitest';

const user = { id: 'author-a', username: 'author', followersCount: 10 };
const mapper = new TwitterResponseMapper();
const result: TwitterTimelineResponse = {
  data: [
    {
      id: 'text',
      text: 'Original',
      author_id: user.id,
      organic_metrics: { impression_count: 0 },
    },
    {
      id: 'image',
      text: 'Image',
      author_id: user.id,
      attachments: { media_keys: ['photo'] },
    },
    {
      id: 'unknown',
      text: 'Unknown',
      author_id: user.id,
      attachments: { media_keys: ['missing'] },
    },
    {
      id: 'fallback-author',
      text: 'No actual ID',
      organic_metrics: { impression_count: 1000 },
    },
  ],
  includes: { media: [{ media_key: 'photo', type: 'photo' }] },
};
describe('separate native X timeline evidence mapping', () => {
  it('names the thread, the post answered and the post quoted, apart from the account answered', () => {
    const [reply, plain] = mapTwitterTimeline(
      {
        data: [
          {
            author_id: user.id,
            conversation_id: 'root',
            id: 'reply',
            in_reply_to_user_id: 'account',
            referenced_tweets: [
              { id: 'answered', type: 'replied_to' },
              { id: 'cited', type: 'quoted' },
            ],
          },
          { author_id: user.id, id: 'plain' },
        ],
      },
      user,
      mapper,
      false,
    );
    expect(reply).toMatchObject({
      conversationId: 'root',
      inReplyToId: 'account',
      inReplyToPostId: 'answered',
      quotedPostId: 'cited',
    });
    expect(plain).not.toHaveProperty('inReplyToPostId');
    expect(plain).not.toHaveProperty('quotedPostId');
  });

  it('names the smallest mp4 of a video beside the one it plays', () => {
    const variant = (name: string, bit_rate?: number) => ({
      ...(bit_rate === undefined ? {} : { bit_rate }),
      content_type: name.endsWith('mp4')
        ? 'video/mp4'
        : 'application/x-mpegURL',
      url: `https://video.test/${name}`,
    });
    const [video, text] = mapTwitterTimeline(
      {
        data: [
          {
            attachments: { media_keys: ['clip'] },
            author_id: user.id,
            id: 'video',
          },
          { author_id: user.id, id: 'text' },
        ],
        includes: {
          media: [
            {
              media_key: 'clip',
              type: 'video',
              variants: [
                variant('list.m3u8'),
                variant('large.mp4', 2_176_000),
                variant('small.mp4', 632_000),
              ],
            },
          ],
        },
      },
      user,
      mapper,
      false,
    );
    expect(video).toMatchObject({
      compactVideoUrl: 'https://video.test/small.mp4',
      mediaUrls: ['https://video.test/large.mp4'],
    });
    expect(text).not.toHaveProperty('compactVideoUrl');
  });

  it('preserves zero, provider source, actual author proof and media identity', () => {
    const posts = mapTwitterTimeline(result, user, mapper, true);
    expect(posts[0]).toMatchObject({
      nativeFormat: 'text',
      nativeAuthorVerified: true,
      breakoutExposures: {
        impressions: {
          availability: 'observed',
          value: 0,
          scope: 'organic',
          source: 'twitter:post:organic_metrics.impression_count',
        },
      },
    });
    expect(posts[1].nativeFormat).toBe('image');
    expect(posts[1].attachmentMediaKeys).toEqual(['photo']);
    expect(posts[2].nativeFormat).toBeUndefined();
    expect(posts[3].authorId).toBe(user.id);
    expect(posts[3].nativeAuthorVerified).toBe(false);
  });
  it('carries the public impression count as views, zero included, and leaves it out when X sends none', () => {
    const posts = mapTwitterTimeline(
      {
        data: [
          {
            author_id: user.id,
            id: 'seen',
            public_metrics: { impression_count: 4200, like_count: 12 },
            text: 'Seen',
          },
          {
            author_id: user.id,
            id: 'unseen',
            public_metrics: { impression_count: 0, like_count: 0 },
            text: 'Unseen',
          },
          {
            author_id: user.id,
            id: 'uncounted',
            public_metrics: { like_count: 3 },
            text: 'Uncounted',
          },
        ],
      },
      user,
      mapper,
      false,
    );
    expect(posts[0].metrics).toMatchObject({ likes: 12, views: 4200 });
    expect(posts[1].metrics).toMatchObject({ views: 0 });
    // A count X left out is missing, never a zero.
    expect(posts[2].metrics).toEqual({ likes: 3 });
  });
  it('retains normal display fallback without adding breakout provenance to ordinary calls', () => {
    const posts = mapTwitterTimeline(result, user, mapper, false);
    expect(posts[3]).toMatchObject({
      id: 'fallback-author',
      authorId: user.id,
      authorUsername: user.username,
      text: 'No actual ID',
    });
    for (const post of posts) {
      expect(post).not.toHaveProperty('breakoutExposures');
      expect(post).not.toHaveProperty('nativeAuthorVerified');
      expect(post).not.toHaveProperty('nativeFormat');
    }
  });
});
