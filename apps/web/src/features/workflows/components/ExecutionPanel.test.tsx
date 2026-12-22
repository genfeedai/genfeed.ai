import '@testing-library/jest-dom/vitest';
import {
  ContextSidebarOutlet,
  ContextSidebarProvider,
} from '@contexts/ui/context-sidebar-context';
import { WorkflowExecutionStatus } from '@genfeedai/contracts';
import { act, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ExecutionPanel } from './ExecutionPanel';

const server = vi.hoisted(() => ({ reads: 0, status: 'COMPLETED' }));
const getService = vi.hoisted(() => async () => ({
  getExecution: async (id: string) => {
    server.reads += 1;
    return { id, nodeResults: [], progress: 42, status: server.status };
  },
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => getService,
}));

describe('ExecutionPanel', () => {
  it('shows run progress in the context sidebar and reports the finished run', async () => {
    const finished: unknown[] = [];
    const reportFinished = (execution: unknown) => finished.push(execution);

    render(
      <ContextSidebarProvider>
        <ContextSidebarOutlet testId="context-sidebar" />
        <ExecutionPanel
          onClose={vi.fn()}
          onTerminalExecution={reportFinished}
          runId="run-1"
          workflowId="workflow-1"
        />
      </ContextSidebarProvider>,
    );

    expect(
      await within(screen.getByTestId('context-sidebar')).findByText('42%'),
    ).toBeInTheDocument();
    expect(finished).toEqual([
      { id: 'run-1', status: WorkflowExecutionStatus.COMPLETED },
    ]);
  });

  it('stops asking about an unfinished run while the tab is hidden', async () => {
    vi.useFakeTimers();
    const visibility = vi
      .spyOn(document, 'visibilityState', 'get')
      .mockReturnValue('visible');
    server.reads = 0;
    server.status = 'RUNNING';

    render(
      <ContextSidebarProvider>
        <ExecutionPanel
          onClose={vi.fn()}
          runId="run-2"
          workflowId="workflow-1"
        />
      </ContextSidebarProvider>,
    );
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(server.reads).toBe(1);

    visibility.mockReturnValue('hidden');
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(server.reads).toBe(1);

    visibility.mockReturnValue('visible');
    await act(() => vi.advanceTimersByTimeAsync(2_500));
    expect(server.reads).toBe(2);

    visibility.mockRestore();
    vi.useRealTimers();
    server.status = 'COMPLETED';
  });
});
