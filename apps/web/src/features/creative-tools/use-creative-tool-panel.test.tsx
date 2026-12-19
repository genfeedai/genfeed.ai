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
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ activeHref: (path: string) => `/acme/moonrise${path}` }),
}));

import { useConversationContextPane } from './use-conversation-context-pane';
import { useCreativeToolPanel } from './use-creative-tool-panel';

const CONVERSATION = '/acme/moonrise/agent/t1';

describe('useCreativeToolPanel', () => {
  beforeEach(() => {
    history.entries = [CONVERSATION];
  });

  it('opens with a new history entry and closes by replacing it', () => {
    const { result, rerender } = renderHook(() => useCreativeToolPanel());
    expect(result.current.project).toBeNull();

    act(() => result.current.open('clipper', 'p1'));
    rerender();
    expect(history.entries).toEqual([
      CONVERSATION,
      `${CONVERSATION}?tool=clipper%3Ap1`,
    ]);
    expect(result.current.project).toEqual({
      projectId: 'p1',
      tool: 'clipper',
    });

    act(() => result.current.close());
    expect(history.entries).toEqual([CONVERSATION, CONVERSATION]);
  });

  it('closes an open result, so it does not cover the tool', () => {
    history.entries = [`${CONVERSATION}?keep=1&result=media%3Aa`];
    const { result } = renderHook(() => useCreativeToolPanel());

    act(() => result.current.open('clipper', 'p1'));

    expect(history.entries.at(-1)).toBe(
      `${CONVERSATION}?keep=1&tool=clipper%3Ap1`,
    );
  });

  it('goes to the tool page away from a conversation', () => {
    history.entries = ['/acme/moonrise/posts'];
    const { result } = renderHook(() => useCreativeToolPanel());

    act(() => result.current.open('editor', 'p1'));

    expect(history.entries.at(-1)).toBe('/acme/moonrise/editor/p1');
  });

  it('ignores the parameter on any other page', () => {
    history.entries = ['/acme/moonrise/editor/p1?tool=editor:p2'];
    const { result } = renderHook(() => useCreativeToolPanel());

    expect(result.current.project).toBeNull();
  });
});

describe('useConversationContextPane', () => {
  it('shows an open tool in the pane and closes it when the pane is hidden', () => {
    history.entries = [`${CONVERSATION}?tool=clipper%3Ap1`];
    const { result, rerender } = renderHook(() =>
      useConversationContextPane(CONVERSATION, false, null),
    );
    expect(result.current.isCreativeToolOpen).toBe(true);
    expect(result.current.isOutputContextOpen).toBe(true);

    act(() => result.current.setIsOutputContextOpen(false));
    rerender();

    expect(history.entries).toEqual([CONVERSATION]);
    expect(result.current.isOutputContextOpen).toBe(false);
  });
});
