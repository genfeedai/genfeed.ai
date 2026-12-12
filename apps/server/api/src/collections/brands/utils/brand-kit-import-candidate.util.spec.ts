import { readStoredFileName } from '@api/collections/brands/utils/brand-kit-import-candidate.util';
import { describe, expect, it } from 'vitest';

describe('readStoredFileName', () => {
  it('decodes an escaped file name', () => {
    expect(
      readStoredFileName(new URL('https://example.com/my%20logo.png'), false),
    ).toBe('my logo.png');
  });

  it('keeps the raw segment when its escape is malformed instead of throwing', () => {
    expect(
      readStoredFileName(new URL('https://example.com/image%ZZ'), false),
    ).toBe('image%ZZ');
  });
});
