import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useStudioGalleryLayout } from '@/features/studio/playground/hooks/useStudioGalleryLayout';

describe('useStudioGalleryLayout', () => {
  const originalObserver = globalThis.ResizeObserver;
  let notifyResize: () => void = () => undefined;

  beforeEach(() => {
    globalThis.ResizeObserver = class {
      constructor(callback: () => void) {
        notifyResize = callback;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  });

  afterEach(() => {
    globalThis.ResizeObserver = originalObserver;
    vi.restoreAllMocks();
  });

  it('measures the composer dock so the last card scrolls clear of it', () => {
    const { result } = renderHook(() => useStudioGalleryLayout());
    expect(result.current.composerHeight).toBeNull();

    const dock = document.createElement('div');
    Object.defineProperty(dock, 'offsetHeight', { value: 188 });
    act(() => {
      result.current.composerDockRef(dock);
    });
    act(() => {
      notifyResize();
    });

    expect(result.current.composerHeight).toBe(188);
  });
});
