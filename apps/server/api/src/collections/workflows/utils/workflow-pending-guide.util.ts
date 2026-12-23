import type { SeedanceReferenceQuoteEvidence } from '@api/collections/videos/services/seedance-reference-evidence.util';
import { ORBIT_BLOCKOUT_DEFAULT_SECONDS } from '@api/collections/workflows/utils/orbit-blockout.constant';
import type { WorkflowAdmissionAvailableSourceV1 } from '@api/collections/workflows/workflow-generation-admission.interface';
import { quoteSnapshotHash } from '@api/helpers/utils/credits/quote-snapshot.util';
import {
  type ExecutableNode,
  unwrapExecutableActionNode,
} from '@genfeedai/workflows/engine';

/** Stands in for a guide video that does not exist yet. Pricing only: never sent. */
export const PENDING_GUIDE_ASSET_ID = 'pending-guide-video';
export const PENDING_GUIDE_URL = 'https://pending.invalid/guide.mp4';

/**
 * Seconds of the blockout guide an earlier step of this run still has to draw
 * for a video node. The step draws exactly the length it is configured with, so
 * the run can be priced before the guide exists; the dispatch measures the real
 * one. Review gates between the two steps pass the guide on unchanged.
 */
export function pendingGuideSeconds(
  node: ExecutableNode,
  source: WorkflowAdmissionAvailableSourceV1,
  inputs: ReadonlyMap<string, unknown>,
): number | undefined {
  if (
    node.type !== 'genfeedAction' ||
    unwrapExecutableActionNode(node).type !== 'videoGen' ||
    inputs.get('videoReference')
  )
    return undefined;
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
    if (
      !edge ||
      feeding.length !== 1 ||
      source.initiallyCompletedNodeIds.includes(edge.source)
    )
      return undefined;
    const upstream = nodes.find(({ id }) => id === edge.source);
    if (upstream?.type === 'reviewGate') {
      target = upstream.id;
      handle = 'media';
      continue;
    }
    if (upstream?.type !== 'genfeedAction') return undefined;
    const guide = unwrapExecutableActionNode(upstream);
    if (guide.type !== 'orbitBlockout') return undefined;
    const { duration } = guide.config;
    return typeof duration === 'number'
      ? duration
      : ORBIT_BLOCKOUT_DEFAULT_SECONDS;
  }
  return undefined;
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
