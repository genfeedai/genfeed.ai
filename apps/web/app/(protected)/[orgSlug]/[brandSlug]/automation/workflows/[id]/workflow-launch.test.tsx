import { NotificationsService } from '@services/core/notifications.service';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import WorkflowDetailPageClient from './WorkflowDetailPageClient';

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('@genfeedai/workflows/ui', () => ({
  GeometryNodeInspector: () => null,
  useGeometryRunGuard: () => () => true,
}));
vi.mock(
  '@/features/workflows/components/editor/WorkflowEditorSectionTopbar',
  () => ({
    WorkflowEditorSectionTopbar: ({ onRun }: { onRun: () => void }) => (
      <button type="button" onClick={onRun}>
        Run
      </button>
    ),
  }),
);
vi.mock('@/features/workflows/components/editor/WorkflowAgentLayout', () => ({
  WorkflowAgentLayout: () => null,
}));
vi.mock('@/features/workflows/hooks/useCloudWorkflow', () => ({
  useCloudWorkflow: () => ({ inputVariables: [] }),
}));
vi.mock('@/features/workflows/hooks/useWorkflowActionDefaults', () => ({
  useWorkflowActionDefaults: () => ({}),
}));
vi.mock('@/features/workflows/stores/cloud-workflow-store', () => ({
  useCloudWorkflowStore: { getState: () => ({ saveToCloud: async () => {} }) },
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({
    execute: async () => {
      throw new Error('The conversation brand changed');
    },
  }),
}));

vi.mock('@/features/workflows/nodes/merged-node-types', () => ({
  cloudNodeTypes: {},
}));
vi.mock(
  '@/features/workflows/components/editor/CloudActionNodeInspector',
  () => ({ CloudActionNodeInspector: () => null }),
);
vi.mock('@/features/workflows/components/editor/CloudWorkflowToolbar', () => ({
  CloudWorkflowToolbar: () => null,
}));
vi.mock('@/features/workflows/components/editor/AddNodeMenu', () => ({
  AddNodeMenu: () => null,
}));
vi.mock('@/features/workflows/components/editor/CloudCreditsIndicator', () => ({
  CloudCreditsIndicator: () => null,
}));

it('reports a refused workflow launch to the operator', async () => {
  const messages: string[] = [];
  const notification = vi
    .spyOn(NotificationsService.getInstance(), 'error')
    .mockImplementation((message) => {
      messages.push(message);
    });
  try {
    render(<WorkflowDetailPageClient workflowId="workflow-1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Run' }));
    await waitFor(() =>
      expect(messages).toContain('The conversation brand changed'),
    );
  } finally {
    notification.mockRestore();
  }
});
