import { readPostCoverUrl } from '@api/services/source-collector/source-post-cover';
import { describe, expect, it } from 'vitest';

describe('readPostCoverUrl', () => {
  it('reads the thumbnail of a video', () => {
    expect(
      readPostCoverUrl({
        contentType: 'video',
        mediaUrls: ['https://cdn.test/1.mp4'],
        thumbnailUrl: 'https://cdn.test/1.jpg',
      }),
    ).toBe('https://cdn.test/1.jpg');
  });

  it('reads the picture itself for a photo post with no thumbnail', () => {
    expect(
      readPostCoverUrl({
        contentType: 'post',
        mediaUrls: ['https://cdn.test/1.jpg'],
      }),
    ).toBe('https://cdn.test/1.jpg');
  });

  it.each([
    ['a video with no thumbnail', undefined, 'https://cdn.test/play/1'],
    [
      'a video file with a file name',
      'https://cdn.test/1.mp4?sig=a',
      'https://cdn.test/2',
    ],
    [
      'the same file given as the thumbnail',
      'https://cdn.test/play/1',
      'https://cdn.test/play/1',
    ],
  ])('never takes the footage for a cover: %s', (_, thumbnailUrl, media) => {
    expect(
      readPostCoverUrl({
        contentType: 'reel',
        mediaUrls: [media],
        thumbnailUrl,
      }),
    ).toBeNull();
  });

  it('has none for a text post', () => {
    expect(
      readPostCoverUrl({ contentType: 'tweet', mediaUrls: [] }),
    ).toBeNull();
  });
});
