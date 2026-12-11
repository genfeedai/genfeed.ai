import { readRefreshableKeyFromPresignedUrl } from '@files/services/s3/presigned-url-key.util';
import { describe, expect, it } from 'vitest';

const SIGNED = 'X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=abc';

describe('readRefreshableKeyFromPresignedUrl', () => {
  it('reads a thumbnail key from a virtual-hosted URL', () => {
    expect(
      readRefreshableKeyFromPresignedUrl(
        `https://media-bucket.s3.us-west-1.amazonaws.com/thumbnails/abc.jpg?${SIGNED}`,
        'media-bucket',
      ),
    ).toBe('thumbnails/abc.jpg');
  });

  it('reads a thumbnail key from a path-style URL for a dotted bucket', () => {
    expect(
      readRefreshableKeyFromPresignedUrl(
        `https://s3.us-west-1.amazonaws.com/cdn.example.test/thumbnails/abc.jpg?${SIGNED}`,
        'cdn.example.test',
      ),
    ).toBe('thumbnails/abc.jpg');
  });

  it.each([
    [
      'an unsigned URL',
      'https://media-bucket.s3.us-west-1.amazonaws.com/thumbnails/a.jpg',
    ],
    [
      'another bucket',
      `https://other.s3.us-west-1.amazonaws.com/thumbnails/a.jpg?${SIGNED}`,
    ],
    ['a foreign host', `https://example.com/thumbnails/a.jpg?${SIGNED}`],
    [
      'a key outside the refreshable prefixes',
      `https://media-bucket.s3.us-west-1.amazonaws.com/ingredients/a.jpg?${SIGNED}`,
    ],
    [
      'plain http',
      `http://media-bucket.s3.us-west-1.amazonaws.com/thumbnails/a.jpg?${SIGNED}`,
    ],
    ['text that is not a URL', 'thumbnails/a.jpg'],
  ])('returns nothing for %s', (_label, value) => {
    expect(
      readRefreshableKeyFromPresignedUrl(value, 'media-bucket'),
    ).toBeUndefined();
  });
});
