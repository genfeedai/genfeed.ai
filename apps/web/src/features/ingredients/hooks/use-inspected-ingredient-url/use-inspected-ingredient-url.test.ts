import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useInspectedIngredientUrl } from './use-inspected-ingredient-url';

const asset = (id: string) => ({ id }) as IIngredient;

describe('useInspectedIngredientUrl', () => {
  it('keeps the asset the address names until the grid has loaded it, then reopens it once', () => {
    window.history.replaceState(null, '', '/library?selected=b');
    const { result } = renderHook(() => useInspectedIngredientUrl());

    expect(result.current.resolve([], null)).toBeNull();
    const loaded = [asset('a'), asset('b')];
    expect(result.current.resolve(loaded, null)).toBe(loaded[1]);
    expect(result.current.resolve(loaded, null)).toBeNull();
  });

  it('hands the open asset back refreshed when the grid reloads it', () => {
    const { result } = renderHook(() => useInspectedIngredientUrl());
    const open = asset('a');
    const reloaded = [asset('a')];

    expect(result.current.resolve(reloaded, open)).toBe(reloaded[0]);
    expect(result.current.resolve([open], open)).toBeNull();
  });

  it('writes the opened asset to the address and drops a link that never loaded', () => {
    window.history.replaceState(null, '', '/library?selected=gone');
    const { result } = renderHook(() => useInspectedIngredientUrl());

    result.current.remember('a');

    expect(window.location.search).toBe('?selected=a');
    expect(result.current.resolve([asset('gone')], null)).toBeNull();
  });
});
