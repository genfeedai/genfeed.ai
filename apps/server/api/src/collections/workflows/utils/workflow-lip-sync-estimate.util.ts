import { estimateAvatarSpeechSeconds } from '@api/collections/videos/services/avatar-video-duration.util';
import type { WorkflowAdmissionAvailableSourceV1 } from '@api/collections/workflows/workflow-generation-admission.interface';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import {
  type ExecutableNode,
  getExecutableNodeOperationId,
  unwrapExecutableActionNode,
} from '@genfeedai/workflows/engine';
import { traced } from '@libs/tracing/traced';

type GatherInputs = (node: ExecutableNode) => ReadonlyMap<string, unknown>;

interface UpcomingInput {
  /** The step that still has to make the value. */
  producer?: ExecutableNode;
  /** The value, when it exists before the run. */
  value?: unknown;
}

/** What a lip-sync step is priced on before its voice exists. */
export interface LipSyncEstimateBasis {
  isVideo: boolean;
  model: string;
  /** The spoken length estimated from the script. */
  seconds?: number;
  /** Saved media whose measured length is the length of the voice. */
  source?: unknown;
}

/** The lip-sync steps this run would still execute. */
export function listLipSyncSteps(
  source: WorkflowAdmissionAvailableSourceV1,
): ExecutableNode[] {
  return source.workflow.nodes.filter(
    (node) =>
      node.type === 'genfeedAction' &&
      getExecutableNodeOperationId(node) === 'lipSync' &&
      source.selectedNodeIds.includes(node.id) &&
      !source.initiallyCompletedNodeIds.includes(node.id),
  );
}

/** Follows an input up through the review gates, which pass it on unchanged. */
function resolveUpcomingInput(
  node: ExecutableNode,
  inputHandle: string,
  source: WorkflowAdmissionAvailableSourceV1,
  gatherInputs: GatherInputs,
): UpcomingInput {
  const { edges, nodes } = source.workflow;
  const seen = new Set<string>();
  let target = node;
  let handle = inputHandle;
  while (!seen.has(target.id)) {
    seen.add(target.id);
    const value = gatherInputs(target).get(handle);
    if (value !== undefined) return { value };
    const feeding = edges.filter(
      (edge) => edge.target === target.id && edge.targetHandle === handle,
    );
    const [edge] = feeding;
    const upstream =
      feeding.length === 1
        ? nodes.find(({ id }) => id === edge?.source)
        : undefined;
    if (!upstream) return {};
    if (upstream.type !== 'reviewGate') return { producer: upstream };
    target = upstream;
    handle = edge?.sourceHandle ?? 'media';
  }
  return {};
}

/**
 * The voice is what a lip-sync is billed on, and it is usually recorded by an
 * earlier step of the same run. Its length is then estimated from the script it
 * reads, or from the video it is dubbed over. Null when neither is known.
 */
export const resolveLipSyncEstimateBasis = traced(
  'resolveLipSyncEstimateBasis',
  (
    node: ExecutableNode,
    source: WorkflowAdmissionAvailableSourceV1,
    gatherInputs: GatherInputs,
  ): LipSyncEstimateBasis | null => {
    const { config } = unwrapExecutableActionNode(node);
    const isVideo = source.workflow.edges.some(
      (edge) => edge.target === node.id && edge.targetHandle === 'video',
    );
    const model =
      typeof config.model === 'string'
        ? config.model
        : isVideo
          ? 'sync/lipsync-2'
          : MODEL_KEYS.HEYGEN_AVATAR;
    const voice = resolveUpcomingInput(node, 'audio', source, gatherInputs);
    if (voice.value !== undefined)
      return { isVideo, model, source: voice.value };
    if (voice.producer?.type !== 'genfeedAction') return null;

    const speech = unwrapExecutableActionNode(voice.producer);
    if (speech.type === 'textToSpeech') {
      const text =
        resolveUpcomingInput(voice.producer, 'text', source, gatherInputs)
          .value ?? speech.config.text;
      return typeof text === 'string' && text.trim()
        ? { isVideo, model, seconds: estimateAvatarSpeechSeconds(text) }
        : null;
    }
    if (speech.type === 'localizeSpeech') {
      const { value } = resolveUpcomingInput(
        voice.producer,
        'video',
        source,
        gatherInputs,
      );
      return value === undefined ? null : { isVideo, model, source: value };
    }
    return null;
  },
);
