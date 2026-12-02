import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  type PageCommand,
  PageCommandsContext,
  type PageCommandsValue,
  usePageCommands,
} from './page-commands.context';

function setup() {
  const registered: PageCommand[][] = [];
  const unregister = vi.fn();
  const value: PageCommandsValue = {
    register: (commands) => {
      registered.push(commands);
      return unregister;
    },
  };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <PageCommandsContext.Provider value={value}>
      {children}
    </PageCommandsContext.Provider>
  );

  return { registered, unregister, wrapper };
}

describe('usePageCommands', () => {
  it('registers the commands while mounted and takes them back on unmount', () => {
    const { registered, unregister, wrapper } = setup();
    const { unmount } = renderHook(
      () => usePageCommands([{ id: 'upload', label: 'Upload', run: vi.fn() }]),
      { wrapper },
    );

    expect(registered).toHaveLength(1);
    expect(registered[0]?.map((command) => command.label)).toEqual(['Upload']);

    unmount();

    expect(unregister).toHaveBeenCalledTimes(1);
  });

  it('runs the latest handler without registering again', () => {
    const { registered, wrapper } = setup();
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = renderHook(
      ({ run }: { run: () => void }) =>
        usePageCommands([{ id: 'upload', label: 'Upload', run }]),
      { initialProps: { run: first }, wrapper },
    );

    rerender({ run: second });
    registered[0]?.[0]?.run?.();

    expect(registered).toHaveLength(1);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('registers again when a label changes, and drops the old commands', () => {
    const { registered, unregister, wrapper } = setup();
    const { rerender } = renderHook(
      ({ label }: { label: string }) =>
        usePageCommands([{ id: 'read', label, run: vi.fn() }]),
      { initialProps: { label: 'Mark all read' }, wrapper },
    );

    rerender({ label: 'Mark 3 read' });

    expect(registered.map((batch) => batch[0]?.label)).toEqual([
      'Mark all read',
      'Mark 3 read',
    ]);
    expect(unregister).toHaveBeenCalledTimes(1);
  });

  it('keeps the same ids apart between two mounted callers', () => {
    const { registered, wrapper } = setup();
    renderHook(
      () => {
        usePageCommands([{ id: 'upload', label: 'Upload', run: vi.fn() }]);
        usePageCommands([{ id: 'upload', label: 'Upload', run: vi.fn() }]);
      },
      { wrapper },
    );

    expect(new Set(registered.flat().map((command) => command.id)).size).toBe(
      2,
    );
  });

  it('registers nothing when there are no commands', () => {
    const { registered, wrapper } = setup();
    renderHook(() => usePageCommands([]), { wrapper });

    expect(registered).toHaveLength(0);
  });

  it('does nothing in a shell without a command palette', () => {
    expect(() =>
      renderHook(() =>
        usePageCommands([{ id: 'upload', label: 'Upload', run: vi.fn() }]),
      ),
    ).not.toThrow();
  });
});
