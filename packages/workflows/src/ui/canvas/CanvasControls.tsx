'use client';

import { Badge } from '@genfeedai/ui/primitives/badge';
import { ControlButton, Controls, Panel } from '@xyflow/react';
import { Bug, LayoutGrid, Redo2, Undo2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useStore } from 'zustand';
import { usePaneActions } from '../hooks/usePaneActions';
import { useSettingsStore } from '../stores/settingsStore';
import { useWorkflowStore } from '../stores/workflow';

/** The canvas control stack: zoom and fit, then history and auto layout. */
export function CanvasControls() {
  const translate = useTranslations('pages.workflows.canvasControls');
  const { autoLayout } = usePaneActions();
  const isDebugMode = useSettingsStore((state) => state.debugMode);
  const canUndo = useStore(
    useWorkflowStore.temporal,
    (state) => state.pastStates.length > 0,
  );
  const canRedo = useStore(
    useWorkflowStore.temporal,
    (state) => state.futureStates.length > 0,
  );

  return (
    <>
      <Controls>
        <ControlButton
          aria-label={translate('undo')}
          disabled={!canUndo}
          onClick={() => useWorkflowStore.temporal.getState().undo()}
          title={translate('undoHint')}
        >
          <Undo2 />
        </ControlButton>
        <ControlButton
          aria-label={translate('redo')}
          disabled={!canRedo}
          onClick={() => useWorkflowStore.temporal.getState().redo()}
          title={translate('redoHint')}
        >
          <Redo2 />
        </ControlButton>
        <ControlButton
          aria-label={translate('autoLayout')}
          onClick={() => autoLayout('LR')}
          title={translate('autoLayout')}
        >
          <LayoutGrid />
        </ControlButton>
      </Controls>
      {isDebugMode ? (
        <Panel position="top-center">
          <Badge
            icon={<Bug className="size-3.5" />}
            title={translate('debugHint')}
            variant="warning"
          >
            {translate('debug')}
          </Badge>
        </Panel>
      ) : null}
    </>
  );
}
