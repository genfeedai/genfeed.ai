import { isFalDestination } from '@api/collections/models/utils/model-key.util';
import {
  type SeedanceReferenceQuoteEvidence,
  seedanceVideoReferenceLimit,
} from '@api/collections/videos/services/seedance-reference-evidence.util';
import { ORBIT_BLOCKOUT_DEFAULT_SECONDS } from '@api/collections/workflows/utils/orbit-blockout.constant';
import type { WorkflowAdmissionAvailableSourceV1 } from '@api/collections/workflows/workflow-generation-admission.interface';
import { quoteSnapshotHash } from '@api/helpers/utils/credits/quote-snapshot.util';
import {
  type ExecutableNode,
  unwrapExecutableActionNode,
} from '@genfeedai/workflows/engine';

/** Stands in for a guide video that does not exist yet. Pricing only: never sent. */
const PENDING_GUIDE_ASSET_ID = 'pending-guide-video';
const PENDING_GUIDE_URL = 'https://pending.invalid/guide.mp4';

/**
 * What a video node gets through the review gates in front of it, which have
 * not run when the run is priced. A clip that already exists is handed on as the
 * node's own reference and priced from its file. A blockout guide an earlier
 * step still has to draw is priced from the length that step is configured with;
 * the dispatch measures the real one. A gate passes its media on unchanged.
 */
export function resolveUpcomingGuide(
  node: ExecutableNode,
  source: WorkflowAdmissionAvailableSourceV1,
  inputs: ReadonlyMap<string, unknown>,
  gatherInputs: (gate: ExecutableNode) => ReadonlyMap<string, unknown>,
): { inputs: ReadonlyMap<string, unknown>; pendingGuideSeconds?: number } {
  if (
    node.type !== 'genfeedAction' ||
    unwrapExecutableActionNode(node).type !== 'videoGen' ||
    inputs.get('videoReference')
  )
    return { inputs };
  const { edges, nodes } = source.workflow;
  const seen = new Set<string>();
  let target = node.id;
  let handle = 'videoReference';
  while (!seen.has(target)) {
    seen.add(target);
    const feeding = edges.filter(
      (edge) => edge.target === target && edge.targetHandle === handle,
    );
    const [edge] = feeding;
    const upstream =
      feeding.length === 1
        ? nodes.find(({ id }) => id === edge?.source)
        : undefined;
    if (!upstream || source.initiallyCompletedNodeIds.includes(upstream.id))
      return { inputs };
    if (upstream.type === 'reviewGate') {
      const media = gatherInputs(upstream).get('media');
      if (media)
        return { inputs: new Map(inputs).set('videoReference', media) };
      target = upstream.id;
      handle = 'media';
      continue;
    }
    if (upstream.type !== 'genfeedAction') return { inputs };
    const guide = unwrapExecutableActionNode(upstream);
    if (guide.type !== 'orbitBlockout') return { inputs };
    const { duration } = guide.config;
    return {
      inputs,
      pendingGuideSeconds:
        typeof duration === 'number'
          ? duration
          : ORBIT_BLOCKOUT_DEFAULT_SECONDS,
    };
  }
  return { inputs };
}

/**
 * Puts a placeholder where the pending guide goes and returns its seconds. Only
 * Seedance on fal is priced on the length of its reference clip; for any other
 * model, or when a real clip is present, nothing is pending.
 */
export function standInForPendingGuide(args: {
  model: string;
  referenceReplacements: Map<string, string>;
  seconds: number | undefined;
  videoReferenceAssetIds: string[];
}): number | undefined {
  if (
    args.seconds === undefined ||
    args.videoReferenceAssetIds.length > 0 ||
    !isFalDestination(args.model) ||
    seedanceVideoReferenceLimit(args.model.slice('fal/'.length)) === null
  )
    return undefined;
  args.videoReferenceAssetIds.push(PENDING_GUIDE_ASSET_ID);
  args.referenceReplacements.set(PENDING_GUIDE_ASSET_ID, PENDING_GUIDE_URL);
  return args.seconds;
}

/**
 * Reference evidence for a guide that is not drawn yet. It names the run, the
 * node and the length, so a dispatch can recognize it only for the same node of
 * the same run and a guide of exactly that length.
 */
export function pendingGuideEvidence(args: {
  endpoint: string;
  executionId: string | undefined;
  nodeId: string;
  organizationId: string;
  seconds: number;
}): SeedanceReferenceQuoteEvidence {
  return {
    inputDuration: args.seconds,
    referenceEvidenceHash: quoteSnapshotHash({
      endpoint: args.endpoint,
      executionId: args.executionId ?? null,
      kind: 'pending-guide',
      nodeId: args.nodeId,
      organizationId: args.organizationId,
      seconds: args.seconds,
    }),
  };
}
