import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useInspectedIngredientUrl } from './use-inspected-ingredient-url';

const asset = (id: string) => ({ id }) as IIngredient;

type Inspected = { current: ReturnType<typeof useInspectedIngredientUrl> };

function resolve(
  result: Inspected,
  ...args: Parameters<Inspected['current']['resolve']>
) {
  let resolved: IIngredient | null = null;
  act(() => {
    resolved = result.current.resolve(...args);
  });
  return resolved;
}

describe('useInspectedIngredientUrl', () => {
  it('keeps the asset the address names until the grid has loaded it, then reopens it once', () => {
    window.history.replaceState(null, '', '/library?selected=b');
    const { result } = renderHook(() => useInspectedIngredientUrl());

    expect(resolve(result, [], null)).toBeNull();
    const loaded = [asset('a'), asset('b')];
    expect(resolve(result, loaded, null)).toBe(loaded[1]);
    expect(resolve(result, loaded, null)).toBeNull();
  });

  it('hands the open asset back refreshed when the grid reloads it', () => {
    const { result } = renderHook(() => useInspectedIngredientUrl());
    const open = asset('a');
    const reloaded = [asset('a')];

    expect(resolve(result, reloaded, open)).toBe(reloaded[0]);
    expect(resolve(result, [open], open)).toBeNull();
  });

  it('writes the opened asset to the address and drops a link that never loaded', () => {
    window.history.replaceState(null, '', '/library?selected=gone');
    const { result } = renderHook(() => useInspectedIngredientUrl());

    act(() => result.current.remember('a'));

    expect(window.location.search).toBe('?selected=a');
    expect(resolve(result, [asset('gone')], null)).toBeNull();
  });
});
