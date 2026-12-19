'use client';

import { useWorkflowStore } from '@genfeedai/workflows/ui/stores';
import { Badge } from '@ui/primitives/badge';
import { useMemo } from 'react';
import { AddNodeMenu } from '@/features/workflows/components/editor/AddNodeMenu';
import { CloudCreditsIndicator } from '@/features/workflows/components/editor/CloudCreditsIndicator';
import {
  formatWorkflowEstimateLabel,
  selectWorkflowEstimateTopologyKey,
} from '@/features/workflows/utils/workflow-estimate';

/**
 * Add a node on the left of the canvas; what a run takes and costs on the
 * right. Subscribes to the topology only, so dragging nodes never re-renders it.
 */
export function WorkflowCanvasTools() {
  const topologyKey = useWorkflowStore(selectWorkflowEstimateTopologyKey);
  const estimateLabel = useMemo(() => {
    void topologyKey;
    return formatWorkflowEstimateLabel(useWorkflowStore.getState());
  }, [topologyKey]);

  return (
    <>
      <AddNodeMenu />
      <div className="flex items-center gap-2">
        {estimateLabel ? (
          <Badge className="whitespace-nowrap" variant="secondary">
            {estimateLabel}
          </Badge>
        ) : null}
        <CloudCreditsIndicator />
      </div>
    </>
  );
}
