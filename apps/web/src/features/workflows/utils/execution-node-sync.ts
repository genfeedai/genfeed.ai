import {
  ReviewGateStatus,
  WORKFLOW_NODE_RESULT_SKIPPED,
  WorkflowExecutionStatus,
  type WorkflowNodeResultStatus,
  WorkflowNodeStatus,
} from '@genfeedai/contracts';
import type {
  ExecutionNodeResult,
  ExecutionResult,
} from '@/features/workflows/services/workflow-api';

const VIDEO_INGREDIENT_PATH_PATTERN = /\/videos\/[^/]+$/u;
const IMAGE_INGREDIENT_PATH_PATTERN = /\/images\/[^/]+$/u;
const AUDIO_EXTENSION_PATTERN = /\.(wav|mp3|m4a|aac|flac|ogg|opus)$/u;
const AUDIO_INGREDIENT_PATH_PATTERN = /\/(musics|audios)\/[^/]+$/u;
const VIDEO_EXTENSION_PATTERN = /\.(mp4|mov|webm|m4v)$/u;
const IMAGE_EXTENSION_PATTERN = /\.(png|jpe?g|gif|webp|avif|svg)$/u;

export interface ExecutionNodePatch {
  nodeId: string;
  patch: Record<string, unknown>;
}

/**
 * Node results arrive as `WorkflowNodeResultStatus`: Prisma-backed
 * SCREAMING_SNAKE `WorkflowExecutionStatus` labels, plus `SKIPPED` for a node
 * the run reached but did not execute. A skipped node is finished, so it reads
 * as complete, never idle.
 *
 * @see apps/server/api/src/collections/workflows/services/workflow-execution-graph.service.ts
 * @see packages/contracts/__tests__/enums/prisma-parity.enum.test.ts
 */
function mapExecutionStatusToNodeStatus(
  status: WorkflowNodeResultStatus,
): WorkflowNodeStatus {
  switch (status) {
    case WORKFLOW_NODE_RESULT_SKIPPED:
    case WorkflowExecutionStatus.COMPLETED:
      return WorkflowNodeStatus.COMPLETE;
    case WorkflowExecutionStatus.FAILED:
      return WorkflowNodeStatus.ERROR;
    case WorkflowExecutionStatus.RUNNING:
      return WorkflowNodeStatus.PROCESSING;
    default:
      return WorkflowNodeStatus.IDLE;
  }
}

function coerceReviewGateStatus(value: unknown): ReviewGateStatus | null {
  switch (value) {
    case ReviewGateStatus.APPROVED:
      return ReviewGateStatus.APPROVED;
    case ReviewGateStatus.REJECTED:
      return ReviewGateStatus.REJECTED;
    case ReviewGateStatus.TIMEOUT:
      return ReviewGateStatus.TIMEOUT;
    case ReviewGateStatus.PENDING:
      return ReviewGateStatus.PENDING;
    default:
      return null;
  }
}

function inferReviewMediaType(
  inputMedia: string | null,
  explicitType?: unknown,
): 'image' | 'video' | 'audio' | 'text' | null {
  if (
    explicitType === 'audio' ||
    explicitType === 'image' ||
    explicitType === 'video' ||
    explicitType === 'text'
  )
    return explicitType;
  if (!inputMedia) {
    return null;
  }

  const normalized = inputMedia.split('?')[0]?.toLowerCase() ?? inputMedia;
  if (
    AUDIO_EXTENSION_PATTERN.test(normalized) ||
    AUDIO_INGREDIENT_PATH_PATTERN.test(normalized)
  )
    return 'audio';

  if (
    VIDEO_EXTENSION_PATTERN.test(normalized) ||
    VIDEO_INGREDIENT_PATH_PATTERN.test(normalized)
  ) {
    return 'video';
  }

  if (
    IMAGE_EXTENSION_PATTERN.test(normalized) ||
    IMAGE_INGREDIENT_PATH_PATTERN.test(normalized)
  ) {
    return 'image';
  }

  return null;
}

export function buildExecutionNodePatch(
  nodeResult: ExecutionNodeResult,
): ExecutionNodePatch | null {
  const patch: Record<string, unknown> = {
    error: nodeResult.error,
    status: mapExecutionStatusToNodeStatus(nodeResult.status),
  };

  if (
    nodeResult.nodeType === 'reviewGate' &&
    nodeResult.output &&
    typeof nodeResult.output === 'object'
  ) {
    const output = nodeResult.output as Record<string, unknown>;
    const approvalStatus =
      coerceReviewGateStatus(output.approvalStatus) ?? ReviewGateStatus.PENDING;
    const inputMedia =
      typeof output.inputMedia === 'string' ? output.inputMedia : null;
    const inputCaption =
      typeof output.inputCaption === 'string' ? output.inputCaption : null;
    const outputMedia =
      typeof output.outputMedia === 'string' ? output.outputMedia : inputMedia;
    const outputCaption =
      typeof output.outputCaption === 'string'
        ? output.outputCaption
        : inputCaption;
    const rejectionReason =
      typeof output.rejectionReason === 'string'
        ? output.rejectionReason
        : undefined;

    patch.approvalId =
      typeof output.approvalId === 'string' ? output.approvalId : null;
    patch.approvalStatus = approvalStatus;
    patch.approvedAt =
      typeof output.approvedAt === 'string' ? output.approvedAt : undefined;
    patch.approvedBy =
      typeof output.approvedBy === 'string' ? output.approvedBy : undefined;
    patch.inputCaption = inputCaption;
    patch.inputMedia = inputMedia;
    patch.inputMediaUrls = Array.isArray(output.inputMediaUrls)
      ? output.inputMediaUrls.filter((url) => typeof url === 'string')
      : [];
    patch.inputType = inferReviewMediaType(
      inputMedia,
      output.inputType ?? output.mediaType,
    );
    patch.outputCaption =
      approvalStatus === ReviewGateStatus.APPROVED ? outputCaption : null;
    patch.outputMedia =
      approvalStatus === ReviewGateStatus.APPROVED ? outputMedia : null;
    patch.rejectionReason = rejectionReason;
    patch.status =
      approvalStatus === ReviewGateStatus.PENDING
        ? WorkflowNodeStatus.PROCESSING
        : approvalStatus === ReviewGateStatus.REJECTED
          ? WorkflowNodeStatus.ERROR
          : WorkflowNodeStatus.COMPLETE;
    patch.error = nodeResult.error ?? rejectionReason;
  }

  return {
    nodeId: nodeResult.nodeId,
    patch,
  };
}

export function buildExecutionNodePatches(
  execution: Pick<ExecutionResult, 'nodeResults'>,
): ExecutionNodePatch[] {
  return execution.nodeResults.reduce<ExecutionNodePatch[]>(
    (patches, nodeResult) => {
      const patch = buildExecutionNodePatch(nodeResult);
      if (patch) {
        patches.push(patch);
      }
      return patches;
    },
    [],
  );
}
