// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const history = vi.hoisted(() => ({ entries: [] as string[] }));

function currentUrl(): URL {
  return new URL(history.entries.at(-1) ?? '/', 'https://app.test');
}

vi.mock('next/navigation', () => ({
  usePathname: () => currentUrl().pathname,
  useRouter: () => ({
    push: (target: string) => {
      history.entries.push(target);
    },
    replace: (target: string) => {
      history.entries[history.entries.length - 1] = target;
    },
  }),
  useSearchParams: () => currentUrl().searchParams,
}));

import { useSettingsModal } from './use-settings-modal';

describe('useSettingsModal', () => {
  beforeEach(() => {
    history.entries = ['/acme/moonrise/agent/t1'];
  });

  it('is closed without the parameter', () => {
    const { result } = renderHook(() => useSettingsModal());

    expect(result.current.pageId).toBeNull();
  });

  it('opens on a page with a new history entry and closes by replacing it', () => {
    const { result, rerender } = renderHook(() => useSettingsModal());

    act(() => result.current.open('brand/profile'));
    rerender();
    expect(history.entries).toEqual([
      '/acme/moonrise/agent/t1',
      '/acme/moonrise/agent/t1?settings=brand%2Fprofile',
    ]);
    expect(result.current.pageId).toBe('brand/profile');

    act(() => result.current.close());
    expect(history.entries.at(-1)).toBe('/acme/moonrise/agent/t1');
  });

  it('switches page in place and closes Connectors when it opens', () => {
    history.entries = ['/x?connectors=agents&keep=1'];
    const { result, rerender } = renderHook(() => useSettingsModal());

    act(() => result.current.open('organization/general'));
    rerender();
    expect(currentUrl().searchParams.get('connectors')).toBeNull();
    expect(currentUrl().searchParams.get('keep')).toBe('1');

    act(() => result.current.select('organization/members'));
    expect(history.entries).toHaveLength(2);
    expect(currentUrl().searchParams.get('settings')).toBe(
      'organization/members',
    );
  });
});
