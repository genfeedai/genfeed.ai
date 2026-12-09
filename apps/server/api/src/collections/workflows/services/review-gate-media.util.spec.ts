import {
  extractReviewMediaPreview,
  extractReviewMediaUrls,
} from '@api/collections/workflows/services/review-gate-media.util';
import { describe, expect, it } from 'vitest';

describe('review gate media preview', () => {
  it('shows a single url, or the url of an object, as is', () => {
    expect(extractReviewMediaPreview('https://cdn.example/a.png')).toBe(
      'https://cdn.example/a.png',
    );
    expect(
      extractReviewMediaPreview({ videoUrl: 'https://cdn.example/a.mp4' }),
    ).toBe('https://cdn.example/a.mp4');
  });

  it('shows the first usable item of an ordered array and lists them all in order', () => {
    const items = [
      { imageUrl: 'https://cdn.example/1.png' },
      'https://cdn.example/2.png',
      { id: 'no url' },
      'https://cdn.example/3.png',
    ];

    expect(extractReviewMediaPreview(items)).toBe('https://cdn.example/1.png');
    expect(extractReviewMediaUrls(items)).toEqual([
      'https://cdn.example/1.png',
      'https://cdn.example/2.png',
      'https://cdn.example/3.png',
    ]);
  });

  it('has no preview and no list for nothing or an empty array', () => {
    expect(extractReviewMediaPreview(null)).toBeNull();
    expect(extractReviewMediaPreview([])).toBeNull();
    expect(extractReviewMediaUrls('https://cdn.example/a.png')).toEqual([]);
  });
});
