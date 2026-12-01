import type { WorkflowNode } from '@genfeedai/contracts/types';
import type { FitViewOptions, NodeChange } from '@xyflow/react';
import { useReactFlow } from '@xyflow/react';
import { useCallback, useRef } from 'react';

/**
 * The first fit frames the nodes at the size they had when they were first
 * measured. Some grow once their data arrives (a review gate shows its preview
 * and its Approve and Reject buttons when the execution loads), and a node that
 * grows downward ends under the floating run bar (#11901). Until the user
 * touches the canvas, the view fits again after a node changes size; from the
 * first pan, zoom or pointer press on, the view is theirs.
 */
export function useFitUntilTouched(fitViewOptions?: FitViewOptions) {
  const reactFlow = useReactFlow();
  const isTouchedRef = useRef(false);

  const markTouched = useCallback(() => {
    isTouchedRef.current = true;
  }, []);

  // React Flow passes the event for a user pan or zoom, null for its own moves.
  const markTouchedOnUserMove = useCallback(
    (event: MouseEvent | TouchEvent | null) => {
      if (event) {
        isTouchedRef.current = true;
      }
    },
    [],
  );

  const refitAfterResize = useCallback(
    (changes: NodeChange<WorkflowNode>[]) => {
      if (
        isTouchedRef.current ||
        !changes.some((change) => change.type === 'dimensions')
      ) {
        return;
      }
      // Fit once the new size is in the store.
      window.requestAnimationFrame(() => {
        if (!isTouchedRef.current) {
          void reactFlow.fitView(fitViewOptions);
        }
      });
    },
    [fitViewOptions, reactFlow],
  );

  return { markTouched, markTouchedOnUserMove, refitAfterResize };
}
