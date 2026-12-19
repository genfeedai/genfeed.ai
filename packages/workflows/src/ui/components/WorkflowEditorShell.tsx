'use client';

import type { WorkflowNode } from '@genfeedai/contracts/types';
import type { NodeTypes } from '@xyflow/react';
import type { ReactNode } from 'react';
import { WorkflowCanvas } from '../canvas/WorkflowCanvas';
import GeometryEditorHost from '../controls/GeometryEditorHost';
import { BottomBar } from '../toolbar/BottomBar';
import { SmallGraphViewportGuard } from './SmallGraphViewportGuard';
import { WorkflowMissingInputDialog } from './WorkflowMissingInputDialog';
import { WorkflowValidationAlert } from './WorkflowValidationAlert';

export interface WorkflowEditorShellProps {
  /** App controls that float over the top edge of the canvas. */
  canvasTools?: ReactNode;
  modalContent?: ReactNode;
  nodeTypes?: NodeTypes;
  onDownloadAsZip?: (nodes: WorkflowNode[]) => void;
  showBottomBar?: boolean;
  showSmallGraphViewportGuard?: boolean;
}

export function WorkflowEditorShell({
  canvasTools,
  modalContent,
  nodeTypes,
  onDownloadAsZip,
  showBottomBar = true,
  showSmallGraphViewportGuard = true,
}: WorkflowEditorShellProps) {
  return (
    <>
      <WorkflowValidationAlert />
      <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden bg-background">
        {showSmallGraphViewportGuard && <SmallGraphViewportGuard />}
        <WorkflowCanvas
          hasBottomBar={showBottomBar}
          hasCanvasTools={Boolean(canvasTools)}
          nodeTypes={nodeTypes}
          onDownloadAsZip={onDownloadAsZip}
        />
        {canvasTools ? (
          <div className="pointer-events-none absolute inset-x-4 top-4 z-10 flex items-center justify-between gap-2 *:pointer-events-auto">
            {canvasTools}
          </div>
        ) : null}
        {showBottomBar && <BottomBar />}
      </div>

      <WorkflowMissingInputDialog />
      <GeometryEditorHost />
      {modalContent}
    </>
  );
}
