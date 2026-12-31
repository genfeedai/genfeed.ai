import { describe, expect, it } from 'vitest';
import { normalizeOutlierContentType } from './outlier-content-type.helper';

describe('normalizeOutlierContentType', () => {
  it.each([
    ['TEXT', 'caption'],
    ['tweet', 'caption'],
    ['text', 'caption'],
    ['post', 'caption'],
    ['reel', 'video'],
    ['short', 'video'],
    ['photo', 'image'],
    ['story', 'image'],
    ['article', 'article'],
    ['document', 'document'],
  ])('canonicalizes %s', (input, output) =>
    expect(normalizeOutlierContentType(input)).toBe(output),
  );
});
