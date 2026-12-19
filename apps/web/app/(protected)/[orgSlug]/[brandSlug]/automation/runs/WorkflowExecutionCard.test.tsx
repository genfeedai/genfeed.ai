import '@testing-library/jest-dom/vitest';
import {
  WorkflowExecutionStatus,
  WorkflowExecutionTrigger,
} from '@genfeedai/contracts';
import type { IWorkflowExecution } from '@genfeedai/contracts/interfaces';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import WorkflowExecutionCard from './WorkflowExecutionCard';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../../tests/next-intl.stub'
  );
  return { useTranslations: translateFromCatalog };
});

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/demo${path}` }),
}));

const execution: IWorkflowExecution = {
  createdAt: '2026-12-16T09:41:00.000Z',
  id: 'run-1',
  inputValues: {},
  nodeResults: [],
  organizationId: 'org-1',
  progress: 60,
  status: WorkflowExecutionStatus.RUNNING,
  trigger: WorkflowExecutionTrigger.MANUAL,
  updatedAt: '2026-12-16T09:42:00.000Z',
  userId: 'user-1',
  workflow: { id: 'workflow-1', label: 'Podcast clips' },
  workflowId: 'workflow-1',
};

describe('WorkflowExecutionCard', () => {
  it('says when the run waits for approval', () => {
    render(
      <WorkflowExecutionCard
        execution={{
          ...execution,
          metadata: { pendingApproval: { nodeId: 'finalCheck' } },
        }}
      />,
    );

    expect(screen.getByText('Waiting for approval')).toBeVisible();
    expect(screen.queryByText('Running')).toBeNull();
  });

  it('says when the run is working', () => {
    render(<WorkflowExecutionCard execution={execution} />);

    expect(screen.getByText('Running')).toBeVisible();
  });
});
