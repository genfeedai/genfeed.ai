import '@testing-library/jest-dom/vitest';
import {
  ContextSidebarOutlet,
  ContextSidebarProvider,
  useContextSidebar,
} from '@contexts/ui/context-sidebar-context';
import { useUIStore, useWorkflowStore } from '@genfeedai/workflows/ui/stores';
import { act, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkflowEditorContextPanelProps } from '@/features/workflows/props/workflow-editor-context-panel.props';
import { WorkflowEditorContextPanel } from './WorkflowEditorContextPanel';

vi.mock('next/navigation', () => ({
  usePathname: () => '/acme/moonrise/automation/workflows/workflow-1',
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@/features/workflows/workspace/WorkflowSurfaceInspector', () => ({
  WorkflowSurfaceInspector: () => <p>Workflow summary</p>,
}));

const RUN_INPUTS: WorkflowEditorContextPanelProps['runInputs'] = {
  inputVariables: [{ key: 'script', label: 'Script', type: 'text' }],
  isRunning: false,
  onClose: () => undefined,
  onRun: () => undefined,
};

function SidebarTitle() {
  return (
    <p data-testid="sidebar-title">{useContextSidebar()?.selection?.title}</p>
  );
}

function renderPanel(runInputs: WorkflowEditorContextPanelProps['runInputs']) {
  render(
    <ContextSidebarProvider>
      <SidebarTitle />
      <ContextSidebarOutlet testId="context-sidebar" />
      <WorkflowEditorContextPanel execution={null} runInputs={runInputs} />
    </ContextSidebarProvider>,
  );
}

function selectMotionNode() {
  act(() => {
    const id = useWorkflowStore
      .getState()
      .addNode('motionControl', { x: 0, y: 0 });
    useUIStore.getState().selectNode(id);
  });
}

describe('WorkflowEditorContextPanel', () => {
  afterEach(() => {
    act(() => {
      useUIStore.getState().selectNode(null);
      useWorkflowStore.getState().clearWorkflow();
    });
  });

  it('swaps the workflow summary for the settings of the selected node', () => {
    renderPanel(null);
    const sidebar = screen.getByTestId('context-sidebar');
    expect(sidebar).toHaveTextContent('Workflow summary');

    selectMotionNode();

    expect(screen.getByTestId('sidebar-title')).toHaveTextContent(
      'Motion Control',
    );
    expect(sidebar).not.toHaveTextContent('Workflow summary');
    expect(sidebar).not.toBeEmptyDOMElement();
    // The sidebar already frames and titles the settings.
    expect(within(sidebar).queryByRole('complementary')).toBeNull();
  });

  it('shows only the run inputs while a run waits for them', () => {
    selectMotionNode();
    renderPanel(RUN_INPUTS);

    const sidebar = screen.getByTestId('context-sidebar');
    expect(within(sidebar).getByLabelText('Script')).toBeInTheDocument();
    expect(screen.getByTestId('sidebar-title')).toHaveTextContent(
      'Run workflow',
    );
    expect(sidebar.childElementCount).toBe(1);
  });
});
