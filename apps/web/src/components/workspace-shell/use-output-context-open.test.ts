// @vitest-environment jsdom

import type {
  ContextSidebarSelection,
  ContextSidebarSelectionOrigin,
} from '@props/ui/context-sidebar.props';
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useOutputContextOpen } from './use-output-context-open';

interface HookProps {
  readonly isAgentPage?: boolean;
  readonly isOpen?: boolean;
  readonly pathname?: string;
  readonly selection: ContextSidebarSelection | null;
}

const THREAD_PATH = '/agent/thread-1';

function outputs(threadId: string): ContextSidebarSelection {
  return {
    id: `thread-context:${threadId}:outputs`,
    isOpenByDefault: true,
    kind: 'thread',
    origin: 'automatic',
    title: 'Outputs',
  };
}

function record(
  origin: ContextSidebarSelectionOrigin,
): ContextSidebarSelection {
  return { id: 'record-1', kind: 'record', origin, title: 'Record' };
}

function renderContextOpen() {
  return renderHook(
    ({
      isAgentPage = true,
      isOpen = true,
      pathname = THREAD_PATH,
      selection,
    }: HookProps) =>
      useOutputContextOpen(
        pathname,
        Boolean(selection),
        isAgentPage ? { isMobileOpen: false, isOpen, selection } : null,
      ),
    { initialProps: { selection: null } as HookProps },
  );
}

function showOnePane() {
  vi.stubGlobal('matchMedia', (query: string) => ({
    addEventListener: () => undefined,
    matches: query === '(max-width: 1279px)',
    removeEventListener: () => undefined,
  }));
}

describe('useOutputContextOpen', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps the conversation in front where only one pane fits', () => {
    showOnePane();
    const view = renderContextOpen();
    view.rerender({ selection: outputs('thread-1') });
    expect(view.result.current[0]).toBe(false);

    act(() => view.result.current[1](true));
    expect(view.result.current[0]).toBe(true);
  });

  it('still opens a picked record where only one pane fits', () => {
    showOnePane();
    const view = renderContextOpen();
    view.rerender({ selection: record('user') });
    expect(view.result.current[0]).toBe(true);
  });

  it.each([
    { expected: true, name: 'a picked record', selection: record('user') },
    {
      expected: true,
      name: 'what the thread made',
      selection: outputs('thread-1'),
    },
    {
      expected: false,
      name: 'a record the page selected',
      selection: record('automatic'),
    },
    {
      expected: false,
      isOpen: false,
      name: 'a picked record in a collapsed sidebar',
      selection: record('user'),
    },
    {
      expected: false,
      isAgentPage: false,
      name: 'a picked record on another split page',
      selection: record('user'),
    },
  ])('is open: $expected for $name', ({ expected, name: _name, ...props }) => {
    const view = renderContextOpen();
    expect(view.result.current[0]).toBe(false);

    view.rerender(props);
    expect(view.result.current[0]).toBe(expected);
  });

  it('stays closed once closed, until there is something new to show', () => {
    const view = renderContextOpen();
    view.rerender({ selection: outputs('thread-1') });
    act(() => view.result.current[1](false));
    expect(view.result.current[0]).toBe(false);

    view.rerender({ selection: outputs('thread-1') });
    expect(view.result.current[0]).toBe(false);

    view.rerender({
      pathname: '/agent/thread-2',
      selection: outputs('thread-2'),
    });
    expect(view.result.current[0]).toBe(true);
  });

  it('is closed on the way back to a conversation that was left open', () => {
    const view = renderContextOpen();
    view.rerender({ selection: record('automatic') });
    act(() => view.result.current[1](true));
    expect(view.result.current[0]).toBe(true);

    view.rerender({
      pathname: '/agent/thread-2',
      selection: record('automatic'),
    });
    expect(view.result.current[0]).toBe(false);

    view.rerender({ selection: record('automatic') });
    expect(view.result.current[0]).toBe(false);
  });

  it('closes when the selection goes away', () => {
    const view = renderContextOpen();
    view.rerender({ selection: record('user') });
    view.rerender({ selection: null });
    expect(view.result.current[0]).toBe(false);

    view.rerender({ selection: record('automatic') });
    expect(view.result.current[0]).toBe(false);
  });
});
