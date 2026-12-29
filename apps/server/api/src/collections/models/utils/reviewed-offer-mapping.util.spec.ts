import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  mapReviewedOfferInput,
  type ReviewedOfferMapping,
} from './reviewed-offer-mapping.util';

describe('mapReviewedOfferInput', () => {
  const mapping: ReviewedOfferMapping = {
    schema: z.strictObject({
      prompt: z.string().min(1),
      images: z.array(z.url()).min(1),
      safety: z.literal('strict'),
      format: z.enum(['jpeg', 'png']),
      sound: z.boolean(),
    }),
    rename: { source: 'images', moderation: 'safety', audio: 'sound' },
    convert: {
      moderation: (value) => (value === 'high' ? 'strict' : value),
      format: (value) => (value === 'jpg' ? 'jpeg' : value),
    },
    defaults: { format: 'png' },
    implied: { ratio: z.literal('adaptive') },
  };
  const native = {
    prompt: 'A lake',
    source: ['https://example.org/still.jpg'],
    moderation: 'high',
    audio: false,
    ratio: 'adaptive',
  };
  const mapped = {
    prompt: 'A lake',
    images: native.source,
    safety: 'strict',
    format: 'png',
    sound: false,
  };

  it('translates every field and fills the native default', () => {
    expect(mapReviewedOfferInput(mapping, native)).toEqual(mapped);
    expect(
      mapReviewedOfferInput(mapping, { ...native, format: undefined }),
    ).toEqual(mapped);
    expect(
      mapReviewedOfferInput(mapping, { ...native, format: 'jpg' }),
    ).toEqual({ ...mapped, format: 'jpeg' });
  });

  it.each([
    ['a weaker safety setting', { moderation: 'low' }],
    ['a missing safety setting', { moderation: undefined }],
    ['a value the endpoint lacks', { format: 'webp' }],
    ['an unknown field', { seed: 7 }],
    ['a value the endpoint does not imply', { ratio: '16:9' }],
    [
      'a field already using a renamed name',
      { images: ['https://example.org/b.jpg'] },
    ],
  ])('refuses %s', (_label, change) => {
    expect(mapReviewedOfferInput(mapping, { ...native, ...change })).toBeNull();
  });
});
