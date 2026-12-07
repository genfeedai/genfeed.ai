// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** A tiny history: `push` adds an entry, `replace` rewrites the current one. */
const history = vi.hoisted(() => ({
  entries: [] as string[],
}));

function currentUrl(): URL {
  return new URL(history.entries.at(-1) ?? '/', 'https://app.test');
}

const orgScope = vi.hoisted(() => ({ brandSlug: 'moonrise' }));

vi.mock('@genfeedai/hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    brandSlug: orgScope.brandSlug,
    orgHref: (path: string) => `/acme/~${path}`,
  }),
}));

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

import {
  useConnectorsModal,
  useConnectorsModalHref,
} from './use-connectors-modal';

const PAGE = '/acme/moonrise/agent/t1';

function startAt(url: string) {
  history.entries = [url];
}

describe('useConnectorsModal', () => {
  beforeEach(() => {
    startAt(PAGE);
  });

  it('is closed without the parameter and ignores an unknown section', () => {
    const { result } = renderHook(() => useConnectorsModal());
    expect(result.current.section).toBeNull();

    startAt(`${PAGE}?connectors=nope`);
    const unknown = renderHook(() => useConnectorsModal());
    expect(unknown.result.current.section).toBeNull();
  });

  it('opens over the current page with a new history entry and keeps its other query', () => {
    startAt(`${PAGE}?tab=drafts`);
    const { result, rerender } = renderHook(() => useConnectorsModal());

    act(() => result.current.open('socials'));
    rerender();

    expect(result.current.section).toBe('socials');
    expect(history.entries).toEqual([
      `${PAGE}?tab=drafts`,
      `${PAGE}?tab=drafts&connectors=socials`,
    ]);
  });

  it('switches section without adding history and drops the previous section parameters', () => {
    startAt(`${PAGE}?connectors=agents&client=cursor&tab=drafts`);
    const { result, rerender } = renderHook(() => useConnectorsModal());
    expect(result.current.section).toBe('agents');

    act(() => result.current.select('providers'));
    rerender();

    expect(result.current.section).toBe('providers');
    expect(history.entries).toEqual([
      `${PAGE}?connectors=providers&tab=drafts`,
    ]);
  });

  it('closes by removing only its own parameters', () => {
    startAt(`${PAGE}?connectors=agents&client=cursor&tab=drafts`);
    const { result, rerender } = renderHook(() => useConnectorsModal());

    act(() => result.current.close());
    rerender();

    expect(result.current.section).toBeNull();
    expect(history.entries).toEqual([`${PAGE}?tab=drafts`]);
  });

  it('closes to the bare path when nothing else is in the query', () => {
    startAt(`${PAGE}?connectors=socials`);
    const { result, rerender } = renderHook(() => useConnectorsModal());

    act(() => result.current.close());
    rerender();

    expect(result.current.section).toBeNull();
    expect(history.entries).toEqual([PAGE]);
  });
});

describe('useConnectorsModalHref', () => {
  beforeEach(() => {
    orgScope.brandSlug = 'moonrise';
    startAt(`${PAGE}?tab=drafts&client=cursor`);
  });

  it('opens the modal over the page the person is on, keeping its query', () => {
    const { result } = renderHook(() => useConnectorsModalHref());

    expect(result.current('providers')).toBe(
      `${PAGE}?tab=drafts&connectors=providers`,
    );
  });

  it('sends Socials to the brands hub when no brand is in scope', () => {
    orgScope.brandSlug = '';
    const { result } = renderHook(() => useConnectorsModalHref());

    expect(result.current('socials')).toBe('/acme/~/settings/brands');
    expect(result.current('agents')).toBe(
      `${PAGE}?tab=drafts&connectors=agents`,
    );
  });
});
