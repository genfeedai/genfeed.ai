import { refreshReviewMediaUrls } from '@api/collections/workflows/services/review-gate-media-refresh.util';
import { describe, expect, it, vi } from 'vitest';

const OLD =
  'https://bucket.s3.amazonaws.com/thumbnails/a.jpg?X-Amz-Signature=old';
const NEW =
  'https://bucket.s3.amazonaws.com/thumbnails/a.jpg?X-Amz-Signature=new';

describe('refreshReviewMediaUrls', () => {
  it('re-signs presigned URLs in a media array and keeps the rest', async () => {
    const refresh = vi.fn(async (urls: string[]) => urls.map(() => NEW));

    const result = await refreshReviewMediaUrls(
      [OLD, { id: 'x', imageUrl: OLD }, 'https://cdn.example.test/plain.jpg'],
      refresh,
    );

    expect(result).toEqual([
      NEW,
      { id: 'x', imageUrl: NEW },
      'https://cdn.example.test/plain.jpg',
    ]);
    expect(refresh).toHaveBeenCalledExactlyOnceWith([OLD]);
  });

  it('does not call the signer when nothing is presigned', async () => {
    const refresh = vi.fn(async (urls: string[]) => urls);

    await expect(
      refreshReviewMediaUrls('https://cdn.example.test/plain.jpg', refresh),
    ).resolves.toBe('https://cdn.example.test/plain.jpg');
    expect(refresh).not.toHaveBeenCalled();
  });
});
