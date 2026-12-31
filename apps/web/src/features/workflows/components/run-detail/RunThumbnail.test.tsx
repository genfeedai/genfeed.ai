// @vitest-environment jsdom
import {
  IngredientCategory,
  WorkflowExecutionStatus,
  WorkflowExecutionTrigger,
} from '@genfeedai/contracts';
import type { IWorkflowExecution } from '@genfeedai/contracts/interfaces';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import RunThumbnail from '@/features/workflows/components/run-detail/RunThumbnail';

const run: IWorkflowExecution = {
  createdAt: '2026-12-31T08:00:00.000Z',
  id: 'run-1',
  inputValues: {},
  nodeResults: [],
  organizationId: 'org-1',
  progress: 100,
  status: WorkflowExecutionStatus.COMPLETED,
  trigger: WorkflowExecutionTrigger.MANUAL,
  updatedAt: '2026-12-31T08:01:00.000Z',
  userId: 'user-1',
  workflowId: 'workflow-1',
};

describe('RunThumbnail', () => {
  it.each([
    [IngredientCategory.DOCUMENT, 'lucide-file-text'],
    [IngredientCategory.MUSIC, 'lucide-audio-lines'],
  ])('shows what a run that made a %s made', (category, icon) => {
    const { container } = render(
      <RunThumbnail
        execution={{ ...run, outputPreview: { category, id: 'asset-1' } }}
      />,
    );

    expect(container.querySelector(`.${icon}`)).not.toBeNull();
  });
});
