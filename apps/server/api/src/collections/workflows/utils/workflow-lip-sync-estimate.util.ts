import {
  estimateAvatarSpeechSeconds,
  readAvatarDurationSeconds,
} from '@api/collections/videos/services/avatar-video-duration.util';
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

/** A length known before the run. Neither field means it is unknown. */
export interface LipSyncLength {
  /** Estimated from the script, or requested from the step that makes it. */
  seconds?: number;
  /** Saved media of that length. */
  source?: unknown;
}

/** What a lip-sync step is priced on: the length of its voice, and its clip. */
export interface LipSyncEstimateBasis extends LipSyncLength {
  /** Present when the finished video can be as long as the source clip. */
  clip?: LipSyncLength;
  isVideo: boolean;
  model: string;
}

/**
 * Sync returns `max(voice, clip)` in `silence` mode. Every other mode trims,
 * loops or stretches the clip to the voice, so the voice is the most it bills.
 * https://sync.so/docs/developer-guides/sync-mode
 */
export function isClipLengthBilled(syncMode: unknown): boolean {
  return syncMode === 'silence';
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

/** The voice is usually recorded by an earlier step of the same run. */
function resolveVoiceLength(
  node: ExecutableNode,
  source: WorkflowAdmissionAvailableSourceV1,
  gatherInputs: GatherInputs,
): LipSyncLength | null {
  const voice = resolveUpcomingInput(node, 'audio', source, gatherInputs);
  if (voice.value !== undefined) return { source: voice.value };
  if (voice.producer?.type !== 'genfeedAction') return null;

  const speech = unwrapExecutableActionNode(voice.producer);
  if (speech.type === 'textToSpeech') {
    const text =
      resolveUpcomingInput(voice.producer, 'text', source, gatherInputs)
        .value ?? speech.config.text;
    return typeof text === 'string' && text.trim()
      ? { seconds: estimateAvatarSpeechSeconds(text) }
      : null;
  }
  if (speech.type === 'localizeSpeech') {
    const { value } = resolveUpcomingInput(
      voice.producer,
      'video',
      source,
      gatherInputs,
    );
    return value === undefined ? null : { source: value };
  }
  return null;
}

/** A clip an earlier step makes is as long as that step was told to make it. */
function resolveClipLength(
  node: ExecutableNode,
  source: WorkflowAdmissionAvailableSourceV1,
  gatherInputs: GatherInputs,
): LipSyncLength {
  const clip = resolveUpcomingInput(node, 'video', source, gatherInputs);
  if (clip.value !== undefined) return { source: clip.value };
  if (clip.producer?.type !== 'genfeedAction') return {};
  const step = unwrapExecutableActionNode(clip.producer);
  if (step.type === 'videoGen')
    return { seconds: readAvatarDurationSeconds(step.config.duration) };
  // Motion control keeps the length of the video it takes the movement from.
  if (step.type === 'motionControl')
    return {
      source: resolveUpcomingInput(clip.producer, 'video', source, gatherInputs)
        .value,
    };
  return {};
}

/**
 * What a lip-sync is billed on, before its voice or clip exists. Null when the
 * length of the voice is unknown.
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
    const voice = resolveVoiceLength(node, source, gatherInputs);
    return (
      voice && {
        ...voice,
        ...(isVideo && isClipLengthBilled(config.syncMode)
          ? { clip: resolveClipLength(node, source, gatherInputs) }
          : {}),
        isVideo,
        model,
      }
    );
  },
);
