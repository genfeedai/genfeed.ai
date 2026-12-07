// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const nav = vi.hoisted(() => ({
  pathname: '/acme/moonrise/agent/t1',
  push: vi.fn(),
  replace: vi.fn(),
  search: '',
}));

vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: nav.push, replace: nav.replace }),
  useSearchParams: () => new URLSearchParams(nav.search),
}));

import { useConnectorsModal } from './use-connectors-modal';

describe('useConnectorsModal', () => {
  beforeEach(() => {
    nav.pathname = '/acme/moonrise/agent/t1';
    nav.search = '';
    nav.push.mockReset();
    nav.replace.mockReset();
  });

  it('is closed without the parameter and ignores an unknown section', () => {
    const { result, rerender } = renderHook(() => useConnectorsModal());
    expect(result.current.section).toBeNull();

    nav.search = 'connectors=nope';
    rerender();
    expect(result.current.section).toBeNull();
  });

  it('reads the open section from the query', () => {
    nav.search = 'connectors=webhooks';
    const { result } = renderHook(() => useConnectorsModal());

    expect(result.current.section).toBe('webhooks');
  });

  it('opens over the current page with a new history entry and keeps its other query', () => {
    nav.search = 'tab=drafts';
    const { result } = renderHook(() => useConnectorsModal());

    act(() => result.current.open('socials'));

    expect(nav.push).toHaveBeenCalledWith(
      '/acme/moonrise/agent/t1?tab=drafts&connectors=socials',
      { scroll: false },
    );
  });

  it('switches section without history and drops the previous section parameters', () => {
    nav.search = 'connectors=agents&client=cursor&tab=drafts';
    const { result } = renderHook(() => useConnectorsModal());

    act(() => result.current.select('providers'));

    expect(nav.push).not.toHaveBeenCalled();
    expect(nav.replace).toHaveBeenCalledWith(
      '/acme/moonrise/agent/t1?connectors=providers&tab=drafts',
      { scroll: false },
    );
  });

  it('closes by removing only its own parameters', () => {
    nav.search = 'connectors=agents&client=cursor&tab=drafts';
    const { result } = renderHook(() => useConnectorsModal());

    act(() => result.current.close());

    expect(nav.replace).toHaveBeenCalledWith(
      '/acme/moonrise/agent/t1?tab=drafts',
      { scroll: false },
    );
  });

  it('closes to the bare path when nothing else is in the query', () => {
    nav.search = 'connectors=socials';
    const { result } = renderHook(() => useConnectorsModal());

    act(() => result.current.close());

    expect(nav.replace).toHaveBeenCalledWith('/acme/moonrise/agent/t1', {
      scroll: false,
    });
  });
});
