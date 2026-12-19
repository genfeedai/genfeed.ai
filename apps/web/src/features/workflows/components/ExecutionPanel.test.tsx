import '@testing-library/jest-dom/vitest';
import {
  ContextSidebarOutlet,
  ContextSidebarProvider,
} from '@contexts/ui/context-sidebar-context';
import { WorkflowExecutionStatus } from '@genfeedai/contracts';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ExecutionPanel } from './ExecutionPanel';

const getService = vi.hoisted(() => async () => ({
  getExecution: async (id: string) => ({
    id,
    nodeResults: [],
    progress: 42,
    status: 'COMPLETED',
  }),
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
});
