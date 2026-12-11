import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  readSelectedIdParam,
  useSelectedIdParam,
  useUrlSelection,
  writeSelectedIdParam,
} from './use-selected-id-param';

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

describe('selected id in the URL', () => {
  it('writes and clears the id without touching other params or the hash', () => {
    window.history.replaceState(null, '', '/analytics?range=7d#top');

    writeSelectedIdParam('post-1');
    expect(window.location.search).toBe('?range=7d&selected=post-1');
    expect(window.location.hash).toBe('#top');
    expect(readSelectedIdParam()).toBe('post-1');

    writeSelectedIdParam(null);
    expect(window.location.search).toBe('?range=7d');
    expect(readSelectedIdParam()).toBeNull();
  });

  it('uses another param name when asked', () => {
    writeSelectedIdParam('skill-1', 'skill');
    expect(window.location.search).toBe('?skill=skill-1');
    expect(readSelectedIdParam()).toBeNull();
    expect(readSelectedIdParam('skill')).toBe('skill-1');
  });

  it('restores the id from the address after mount', () => {
    window.history.replaceState(null, '', '/library?selected=asset-9');

    const { result } = renderHook(() => useSelectedIdParam());

    expect(result.current[0]).toBe('asset-9');
  });

  it('keeps the id in the address when it changes and when it closes', () => {
    const { result } = renderHook(() => useSelectedIdParam());
    expect(result.current[0]).toBeNull();

    act(() => result.current[1]('post-2'));
    expect(result.current[0]).toBe('post-2');
    expect(window.location.search).toBe('?selected=post-2');

    act(() => result.current[1](null));
    expect(result.current[0]).toBeNull();
    expect(window.location.search).toBe('');
  });
});

describe('a selection held elsewhere, kept in the URL', () => {
  it('reopens the record the address names once it has loaded, and keeps the link meanwhile', () => {
    window.history.replaceState(null, '', '/library?selected=asset-3');
    const onRestore = vi.fn();

    const { rerender } = renderHook(
      ({ ids }) => useUrlSelection({ ids, onRestore, selectedId: null }),
      { initialProps: { ids: [] as string[] } },
    );
    expect(onRestore).not.toHaveBeenCalled();
    expect(window.location.search).toBe('?selected=asset-3');

    rerender({ ids: ['asset-1', 'asset-3'] });
    expect(onRestore).toHaveBeenCalledExactlyOnceWith('asset-3');
  });

  it('writes the selection and clears it on close', () => {
    const onRestore = vi.fn();
    const { rerender } = renderHook(
      ({ selectedId }) =>
        useUrlSelection({ ids: ['a', 'b'], onRestore, selectedId }),
      { initialProps: { selectedId: null as string | null } },
    );

    rerender({ selectedId: 'b' });
    expect(window.location.search).toBe('?selected=b');

    rerender({ selectedId: null });
    expect(window.location.search).toBe('');
    expect(onRestore).not.toHaveBeenCalled();
  });

  it('lets a new selection replace a link whose record never loads', () => {
    window.history.replaceState(null, '', '/library?selected=gone');
    const onRestore = vi.fn();
    const { rerender } = renderHook(
      ({ selectedId }) =>
        useUrlSelection({ ids: ['a'], onRestore, selectedId }),
      { initialProps: { selectedId: null as string | null } },
    );
    expect(window.location.search).toBe('?selected=gone');

    rerender({ selectedId: 'a' });
    expect(window.location.search).toBe('?selected=a');
  });
});
