import type { VideoStitchRequest } from '@api/services/video-stitch/video-stitch.types';
import type { VideoStitchProcessorParams } from '@genfeedai/workflows/engine';

/** Maps a workflow videoStitch step onto the stitch service. */
export function toWorkflowStitchRequest(
  params: VideoStitchProcessorParams,
  brandId: string,
  clipIds: string[],
): VideoStitchRequest {
  return {
    brandId,
    callerKind: 'workflow',
    clipIds,
    idempotencyKey: `workflow:${params.runId}:${params.nodeId}`,
    organizationId: params.organizationId,
    ...(params.parentId ? { parentId: params.parentId } : {}),
    ...(params.providerData ? { providerData: params.providerData } : {}),
    ...(params.executionId ? { workflowExecutionId: params.executionId } : {}),
    settings: {
      ...(params.easeToHold
        ? { easeToHold: true, isMuteVideoAudio: true }
        : {}),
      ...(params.isEndCardEnabled === false ? { isEndCardEnabled: false } : {}),
      transition: params.transition,
      ...(params.transitionDuration !== undefined
        ? { transitionDuration: params.transitionDuration }
        : {}),
    },
    userId: params.userId,
  };
}
