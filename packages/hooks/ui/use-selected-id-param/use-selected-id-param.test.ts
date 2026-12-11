import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  readSelectedIdParam,
  useSelectedIdParam,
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

  it('follows Back and Forward', () => {
    window.history.replaceState(null, '', '/library?selected=a');
    const { result } = renderHook(() => useSelectedIdParam());
    expect(result.current[0]).toBe('a');

    act(() => {
      window.history.replaceState(null, '', '/library');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(result.current[0]).toBeNull();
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
