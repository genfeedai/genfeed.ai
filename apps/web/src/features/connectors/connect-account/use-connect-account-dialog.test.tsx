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

import { useConnectAccountDialog } from './use-connect-account-dialog';

const PAGE = '/acme/~/agent';

describe('useConnectAccountDialog', () => {
  beforeEach(() => {
    history.entries = [PAGE];
  });

  it('is closed without the parameter', () => {
    const { result } = renderHook(() => useConnectAccountDialog());

    expect(result.current.isOpen).toBe(false);
  });

  it('is open with the parameter and not the Connectors modal', () => {
    history.entries = [`${PAGE}?connect-account=1`];
    const { result } = renderHook(() => useConnectAccountDialog());

    expect(result.current.isOpen).toBe(true);
  });

  it('closes by dropping only its own parameter, without a new history entry', () => {
    history.entries = [`${PAGE}?view=full&connect-account=1`];
    const { result, rerender } = renderHook(() => useConnectAccountDialog());

    act(() => result.current.close());
    rerender();

    expect(history.entries).toEqual([`${PAGE}?view=full`]);
    expect(result.current.isOpen).toBe(false);
  });
});
