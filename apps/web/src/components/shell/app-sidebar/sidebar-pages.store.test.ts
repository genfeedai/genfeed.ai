import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  setSidebarPageKept,
  setSidebarPageOrder,
  useSidebarKeptPages,
  useSidebarPageOrder,
} from './sidebar-pages.store';

const STORAGE_KEY = 'genfeed:sidebar:pages';

describe('sidebar pages', () => {
  beforeEach(() => window.localStorage.clear());

  it('keeps Approvals, Library, Calendar and Analytics, and not Messages, by default', () => {
    const { result } = renderHook(() => useSidebarKeptPages());
    expect(result.current).toEqual({
      analytics: true,
      approvals: true,
      library: true,
      publishing: true,
    });
  });

  it('remembers a choice for the next visit', () => {
    const first = renderHook(() => useSidebarKeptPages());
    act(() => setSidebarPageKept('messages', true));
    expect(first.result.current.messages).toBe(true);
    first.unmount();

    const next = renderHook(() => useSidebarKeptPages());
    expect(next.result.current.messages).toBe(true);
  });

  it('falls back to the defaults on damaged storage', () => {
    window.localStorage.setItem(STORAGE_KEY, '{oops');
    const { result } = renderHook(() => useSidebarKeptPages());
    expect(result.current.library).toBe(true);
  });

  it('follows a change made in another tab', () => {
    const { result } = renderHook(() => useSidebarKeptPages());
    act(() => {
      window.localStorage.setItem(STORAGE_KEY, '{"library":false}');
      window.dispatchEvent(new StorageEvent('storage', { key: STORAGE_KEY }));
    });
    expect(result.current.library).toBe(false);
  });

  it('keeps the order of pages that are not available right now', () => {
    const { result } = renderHook(() => useSidebarPageOrder());
    act(() => setSidebarPageOrder(['turbo', 'library', 'analytics']));
    act(() => setSidebarPageOrder(['analytics', 'library']));
    expect(result.current).toEqual(['analytics', 'library', 'turbo']);
  });

  it('ignores a damaged order', () => {
    window.localStorage.setItem('genfeed:sidebar:order', '{"library":1}');
    const { result } = renderHook(() => useSidebarPageOrder());
    expect(result.current).toEqual([]);
  });
});
