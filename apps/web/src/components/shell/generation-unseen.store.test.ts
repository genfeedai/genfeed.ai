import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  addUnseenGenerations,
  clearUnseenGenerations,
  useUnseenGenerationCount,
} from './generation-unseen.store';

beforeEach(() => clearUnseenGenerations());

describe('unseen generations', () => {
  it('counts results until they are looked at', () => {
    const { result } = renderHook(() => useUnseenGenerationCount());
    expect(result.current).toBe(0);
    act(() => addUnseenGenerations(1));
    act(() => addUnseenGenerations(2));
    expect(result.current).toBe(3);
    act(() => clearUnseenGenerations());
    expect(result.current).toBe(0);
  });

  it('ignores an empty add', () => {
    const { result } = renderHook(() => useUnseenGenerationCount());
    act(() => addUnseenGenerations(0));
    expect(result.current).toBe(0);
  });
});
