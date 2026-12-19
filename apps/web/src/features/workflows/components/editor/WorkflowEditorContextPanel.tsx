'use client';

import { ContextSidebarPanel } from '@contexts/ui/context-sidebar-context';
import { GeometryNodeInspector } from '@genfeedai/workflows/ui';
import { useUIStore, useWorkflowStore } from '@genfeedai/workflows/ui/stores';
import { useTranslations } from 'next-intl';
import { ExecutionPanel } from '@/features/workflows/components/ExecutionPanel';
import { CloudActionNodeInspector } from '@/features/workflows/components/editor/CloudActionNodeInspector';
import { WorkflowRunPanel } from '@/features/workflows/components/WorkflowRunPanel';
import type { WorkflowEditorContextPanelProps } from '@/features/workflows/props/workflow-editor-context-panel.props';
import { WorkflowRunContextPanel } from '@/features/workflows/workspace/WorkflowRunContextPanel';

/**
 * What the editor shows in the app's context sidebar. The sidebar holds one
 * selection at a time, so exactly one of these is mounted: the inputs a run
 * asks for, the open run, the selected node, else the workflow itself.
 */
export function WorkflowEditorContextPanel({
  execution,
  runInputs,
}: WorkflowEditorContextPanelProps) {
  const translate = useTranslations('pages.workflows.nodeControls');
  const selectedNodeId = useUIStore((state) => state.selectedNodeId);
  const selectNode = useUIStore((state) => state.selectNode);
  const selectedNodeType = useWorkflowStore((state) =>
    selectedNodeId
      ? String(state.nodes.find((node) => node.id === selectedNodeId)?.type)
      : null,
  );

  if (runInputs) {
    return <WorkflowRunPanel {...runInputs} />;
  }

  if (execution) {
    return <ExecutionPanel {...execution} />;
  }

  if (
    selectedNodeId &&
    (selectedNodeType === 'motionControl' || selectedNodeType === 'annotation')
  ) {
    const isMotion = selectedNodeType === 'motionControl';
    return (
      <ContextSidebarPanel
        onClose={() => selectNode(null)}
        selection={{
          id: selectedNodeId,
          kind: 'record',
          origin: 'user',
          subtitle: isMotion
            ? translate('motion.description')
            : translate('annotation.description'),
          title: isMotion
            ? translate('motion.title')
            : translate('annotation.title'),
        }}
      >
        <div className="p-4">
          <GeometryNodeInspector />
        </div>
      </ContextSidebarPanel>
    );
  }

  if (selectedNodeType === 'genfeedAction') {
    return <CloudActionNodeInspector />;
  }

  return <WorkflowRunContextPanel />;
}
