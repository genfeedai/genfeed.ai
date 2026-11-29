// @vitest-environment jsdom
import { CommandPaletteProvider } from '@genfeedai/contexts/features/command-palette.provider';
import { CommandPaletteService } from '@genfeedai/services/core/command-palette.service';
import { renderHook } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  type UseAgentThreadCommandsOptions,
  useAgentThreadCommands,
} from './use-agent-thread-commands';

type Threads = UseAgentThreadCommandsOptions['threads'];

function Wrapper({ children }: { children: ReactNode }): ReactElement {
  return <CommandPaletteProvider>{children}</CommandPaletteProvider>;
}

function renderThreadCommands(threads: Threads, onNavigate = vi.fn()) {
  return renderHook(
    ({ threads: current }: { threads: Threads }) =>
      useAgentThreadCommands({ onNavigate, threads: current }),
    { initialProps: { threads }, wrapper: Wrapper },
  );
}

function commandLabels(): Record<string, string> {
  return Object.fromEntries(
    CommandPaletteService.getAllCommands().map((command) => [
      command.id,
      command.label,
    ]),
  );
}

describe('useAgentThreadCommands', () => {
  beforeEach(() => {
    CommandPaletteService.clearCommands();
  });

  afterEach(() => {
    CommandPaletteService.clearCommands();
  });

  it('registers a command for each thread on first render', () => {
    renderThreadCommands([{ id: 'thread-1', title: 'First thread' }]);

    expect(commandLabels()).toEqual({
      'agent-thread-thread-1': 'First thread',
    });
  });

  it('registers a hydrated thread list in one batch', () => {
    const onRegistryChange = vi.fn();
    const unsubscribe =
      CommandPaletteService.subscribeRegistry(onRegistryChange);

    renderThreadCommands([
      { id: 'thread-1', title: 'First thread' },
      { id: 'thread-2', title: 'Second thread' },
      { id: 'thread-3', title: 'Third thread' },
    ]);
    unsubscribe();

    expect(Object.keys(commandLabels())).toHaveLength(3);
    expect(onRegistryChange).toHaveBeenCalledTimes(1);
  });

  it('navigates to the thread when its command runs', async () => {
    const onNavigate = vi.fn();
    renderThreadCommands(
      [{ id: 'thread-1', title: 'First thread' }],
      onNavigate,
    );

    await CommandPaletteService.executeCommand('agent-thread-thread-1');

    expect(onNavigate).toHaveBeenCalledWith('/agent/thread-1');
  });

  it('does not register commands for malformed thread ids', () => {
    renderThreadCommands([
      { id: undefined as unknown as string, title: 'Missing id' },
      { id: 'undefined', title: 'Undefined id' },
      { id: 'thread-1', title: 'First thread' },
    ]);

    expect(Object.keys(commandLabels())).toEqual(['agent-thread-thread-1']);
  });

  it('does not churn commands when the thread ids and labels are unchanged', () => {
    const { rerender } = renderThreadCommands([
      { id: 'thread-1', title: 'First thread' },
    ]);
    const onRegistryChange = vi.fn();
    const unsubscribe =
      CommandPaletteService.subscribeRegistry(onRegistryChange);

    rerender({ threads: [{ id: 'thread-1', title: 'First thread' }] });
    unsubscribe();

    expect(onRegistryChange).not.toHaveBeenCalled();
    expect(commandLabels()).toEqual({
      'agent-thread-thread-1': 'First thread',
    });
  });

  it('updates only the changed thread command', () => {
    const { rerender } = renderThreadCommands([
      { id: 'thread-1', title: 'First thread' },
      { id: 'thread-2', title: 'Second thread' },
    ]);

    rerender({
      threads: [
        { id: 'thread-1', title: 'Renamed thread' },
        { id: 'thread-2', title: 'Second thread' },
      ],
    });

    expect(commandLabels()).toEqual({
      'agent-thread-thread-1': 'Renamed thread',
      'agent-thread-thread-2': 'Second thread',
    });
  });

  it('unregisters only removed threads', () => {
    const { rerender } = renderThreadCommands([
      { id: 'thread-1', title: 'First thread' },
      { id: 'thread-2', title: 'Second thread' },
    ]);

    rerender({ threads: [{ id: 'thread-2', title: 'Second thread' }] });

    expect(commandLabels()).toEqual({
      'agent-thread-thread-2': 'Second thread',
    });
  });

  it('removes its commands on unmount and leaves other commands alone', () => {
    CommandPaletteService.registerCommands([
      {
        action: () => undefined,
        category: 'navigation',
        id: 'someone-elses-command',
        label: 'Someone else',
      },
    ]);
    const { unmount } = renderThreadCommands([
      { id: 'thread-1', title: 'First thread' },
    ]);

    unmount();

    expect(commandLabels()).toEqual({
      'someone-elses-command': 'Someone else',
    });
  });
});
