import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSettingsNavigation } from './use-settings-navigation';

const navigation = vi.hoisted(() => ({
  pathname: '/workspace',
  router: { push: vi.fn() },
}));
vi.mock('next/navigation', () => ({
  usePathname: () => navigation.pathname,
  useRouter: () => navigation.router,
}));

function mountAnchor(id: string) {
  const element = document.createElement('section');
  element.id = id;
  element.scrollIntoView = vi.fn();
  document.body.appendChild(element);
  return element;
}

function moveTo(pathname: string) {
  navigation.pathname = pathname;
  window.history.replaceState({}, '', pathname);
}

describe('useSettingsNavigation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    moveTo('/workspace');
  });
  afterEach(() => {
    cleanup();
    document.body.replaceChildren();
    vi.useRealTimers();
  });

  it.each(['appearance', 'language', 'features'])(
    'reveals delayed %s only on the committed destination',
    async (anchor) => {
      const source = mountAnchor(anchor);
      const { result, rerender } = renderHook(() => useSettingsNavigation());
      act(() => result.current(`/acme/~/agent#${anchor}`));
      expect(source.scrollIntoView).not.toHaveBeenCalled();
      source.remove();
      navigation.pathname = '/acme/~/agent';
      rerender();
      const premature = mountAnchor(anchor);
      await act(async () => {});
      expect(premature.scrollIntoView).not.toHaveBeenCalled();
      premature.remove();
      moveTo('/acme/~/agent');
      const target = mountAnchor(anchor);
      await act(async () => {});
      expect(target.scrollIntoView).toHaveBeenCalledExactlyOnceWith({
        behavior: 'auto',
        block: 'start',
      });
      mountAnchor('other');
      await act(async () => {});
      expect(target.scrollIntoView).toHaveBeenCalledTimes(1);
    },
  );

  it('waits when the browser reaches the destination before the React pathname', async () => {
    const { result, rerender } = renderHook(() => useSettingsNavigation());
    act(() => result.current('/acme/~/agent#appearance'));
    window.history.replaceState({}, '', '/acme/~/agent#appearance');
    const target = mountAnchor('appearance');
    await act(async () => {});
    expect(target.scrollIntoView).not.toHaveBeenCalled();
    navigation.pathname = '/acme/~/agent';
    rerender();
    expect(target.scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it('reveals an id added after mount and releases the observer and deadline on success', async () => {
    vi.useFakeTimers();
    moveTo('/acme/~/agent');
    const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect');
    const target = mountAnchor('pending-section');
    const { result } = renderHook(() => useSettingsNavigation());
    act(() => result.current('/acme/~/agent#features'));
    target.id = 'features';
    await act(async () => {});
    expect(target.scrollIntoView).toHaveBeenCalledTimes(1);
    expect(disconnect).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    disconnect.mockRestore();
  });

  it('restarts repeated selections on the same route', () => {
    moveTo('/acme/~/agent');
    const target = mountAnchor('appearance');
    const { result } = renderHook(() => useSettingsNavigation());
    act(() => result.current('/acme/~/agent#appearance'));
    act(() => result.current('/acme/~/agent#appearance'));
    expect(target.scrollIntoView).toHaveBeenCalledTimes(2);
    expect(navigation.router.push).toHaveBeenCalledWith(
      '/acme/~/agent#appearance',
      { scroll: false },
    );
  });

  it('replaces abandoned anchors and preserves ordinary router scrolling', async () => {
    moveTo('/acme/~/agent');
    const { result } = renderHook(() => useSettingsNavigation());
    act(() => result.current('/acme/~/agent#appearance'));
    act(() => result.current('/acme/~/agent#language'));
    const old = mountAnchor('appearance');
    const target = mountAnchor('language');
    await act(async () => {});
    expect(old.scrollIntoView).not.toHaveBeenCalled();
    expect(target.scrollIntoView).toHaveBeenCalledTimes(1);
    act(() => result.current('/acme/~/library'));
    expect(navigation.router.push).toHaveBeenLastCalledWith('/acme/~/library');
  });

  it.each([
    'popstate',
    'hashchange',
    'departure',
    'unmount',
    'timeout',
    'replacement',
  ])('cancels pending work on %s', async (reason) => {
    vi.useFakeTimers();
    moveTo('/acme/~/agent');
    const { result, rerender, unmount } = renderHook(() =>
      useSettingsNavigation(),
    );
    act(() => result.current('/acme/~/agent#appearance'));
    if (reason === 'departure') {
      moveTo('/acme/~/library');
      rerender();
      moveTo('/acme/~/agent');
      rerender();
    } else if (reason === 'unmount') unmount();
    else if (reason === 'timeout') act(() => vi.advanceTimersByTime(10_000));
    else if (reason === 'replacement')
      act(() => result.current('/acme/~/library'));
    else window.dispatchEvent(new Event(reason));
    const target = mountAnchor('appearance');
    await act(async () => {});
    expect(target.scrollIntoView).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
