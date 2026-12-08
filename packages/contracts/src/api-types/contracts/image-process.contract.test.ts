import { describe, expect, it } from 'vitest';
import { imageProcessRequestSchema } from './image-process.contract';

const base = {
  inputBase64: 'AAAA',
  outputs: [{ encode: { format: 'png' as const }, steps: [] }],
};

describe('image process request density', () => {
  it('accepts the density a 1024 px render of a small vector logo needs', () => {
    expect(
      imageProcessRequestSchema.safeParse({ ...base, density: 3_072 }).success,
    ).toBe(true);
  });

  it('still rejects a density that is not a sane resolution', () => {
    expect(
      imageProcessRequestSchema.safeParse({ ...base, density: 100_001 })
        .success,
    ).toBe(false);
    expect(
      imageProcessRequestSchema.safeParse({ ...base, density: 0 }).success,
    ).toBe(false);
  });
});
