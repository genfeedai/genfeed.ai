import { describe, expect, it } from 'vitest';
import { resolveQueryLoading } from './query-loading';

describe('resolveQueryLoading', () => {
  it.each([
    {
      expected: true,
      isHeld: false,
      name: 'a read in flight',
      query: { isLoading: true, isPending: true },
    },
    {
      expected: true,
      isHeld: true,
      name: 'a held read with nothing cached',
      query: { isLoading: false, isPending: true },
    },
    {
      expected: false,
      isHeld: false,
      name: 'a read that is deliberately off',
      query: { isLoading: false, isPending: true },
    },
    {
      expected: false,
      isHeld: true,
      name: 'a held read that already has cached data',
      query: { isLoading: false, isPending: false },
    },
    {
      expected: false,
      isHeld: false,
      name: 'a settled read',
      query: { isLoading: false, isPending: false },
    },
  ])('is $expected for $name', ({ expected, isHeld, query }) => {
    expect(resolveQueryLoading(query, isHeld)).toBe(expected);
  });
});
