import {
  MODEL_KEYS,
  workflowModelShortKey,
} from '@genfeedai/contracts/constants/model-keys.constant';
import type {
  ClipChainIdentityIngredientIds,
  ClipChainIdentityReference,
} from '@genfeedai/contracts/interfaces';
import type { ExecutableEdge, ExecutableNode } from '../types';
import { createExecutableActionNode } from '../utils/action-node';
import { getNodeCreditCost } from '../utils/credit-calculator';
import type { WorkflowTemplate } from './workflow-template';

export const DEFAULT_CLIP_CHAIN_SEGMENT_COUNT = 3;
export const CLIP_CHAIN_VIDEO_TEMPLATE_ID = 'clip-chain-video';

const DEFAULT_IDENTITY_DIRECTIVE =
  'Keep the same character identity, wardrobe, lighting, and environment across every clip.';

const DEFAULT_SEGMENT_PROMPTS = [
  'Open on the character in the established setting and hold a clear establishing beat.',
  'Continue the action with a distinct motion or dialogue beat while identity stays locked.',
  'Close the sequence with a resolving beat that matches the previous last frame.',
];

export interface ClipChainTemplateMetadata {
  creditEstimate: number;
  createdAt: string;
  tags: string[];
  version: string;
}

export interface ClipChainWorkflowTemplate
  extends Omit<WorkflowTemplate, 'metadata'> {
  /**
   * Run-level identity ingredient ids, stored once at instantiation and
   * reused verbatim by every segment (#4653). Absent on the catalog original.
   */
  identity?: ClipChainIdentityIngredientIds;
  metadata: ClipChainTemplateMetadata;
}

export interface ClipChainTemplateParams {
  brandId?: string;
  identity?: ClipChainIdentityIngredientIds;
  identityDirective?: string;
  segmentCount?: number;
  segmentPrompts?: string[];
  videoConfig?: Partial<{
    aspectRatio: string;
    duration: number;
    model: string;
  }>;
}

export interface ClipChainWorkflowInstance extends ClipChainWorkflowTemplate {
  organizationId: string;
  userId: string;
}

export interface VideoExtensionTemplateParams {
  brandId: string;
  dispatchMode?: 'native' | 'fabricated';
  duration?: number;
  model: string;
  prompt: string;
  sourceVideoId: string;
}

/**
 * Prepends the shared identity directive to a per-segment prompt so motion
 * and dialogue can differ while identity persists across clips.
 */
export function composeClipChainSegmentPrompt(
  identityDirective: string,
  segmentPrompt: string,
): string {
  const identity = identityDirective.trim();
  const segment = segmentPrompt.trim();

  if (identity.length === 0) {
    return segment;
  }
  if (segment.length === 0) {
    return identity;
  }

  return `${identity}\n\n${segment}`;
}

function uniqueIds(ids: readonly string[] | undefined): string[] {
  return [
    ...new Set(
      (ids ?? []).map((id) => id.trim()).filter((id) => id.length > 0),
    ),
  ];
}

/**
 * Resolves the run's locked identity ids into the generation-brief identity
 * refs every segment sends. Character is required for the identity path;
 * product stills ride as `product`; environment / location sheets ride as an
 * extra `subject` still. A prompt-only identity sentence never substitutes
 * for these ids.
 */
export function buildClipChainIdentityReferences(
  identity: ClipChainIdentityIngredientIds,
): ClipChainIdentityReference[] {
  const characterIds = uniqueIds(identity.characterIngredientIds);
  if (characterIds.length === 0) {
    throw new Error(
      'Clip-chain identity lock requires at least one character ingredient id',
    );
  }

  const seen = new Set<string>(characterIds);
  const references: ClipChainIdentityReference[] = characterIds.map(
    (assetId) => ({ assetId, role: 'character' }),
  );
  for (const assetId of uniqueIds(identity.productIngredientIds)) {
    if (!seen.has(assetId)) {
      seen.add(assetId);
      references.push({ assetId, role: 'product' });
    }
  }
  for (const assetId of uniqueIds(identity.environmentIngredientIds)) {
    if (!seen.has(assetId)) {
      seen.add(assetId);
      references.push({ assetId, role: 'subject' });
    }
  }

  return references;
}

function freezeIdentity(
  identity: ClipChainIdentityIngredientIds,
): ClipChainIdentityIngredientIds {
  return Object.freeze({
    characterIngredientIds: Object.freeze(
      uniqueIds(identity.characterIngredientIds),
    ),
    ...(identity.productIngredientIds
      ? {
          productIngredientIds: Object.freeze(
            uniqueIds(identity.productIngredientIds),
          ),
        }
      : {}),
    ...(identity.environmentIngredientIds
      ? {
          environmentIngredientIds: Object.freeze(
            uniqueIds(identity.environmentIngredientIds),
          ),
        }
      : {}),
  });
}

/**
 * A clip chain charges its check, frame and stitch steps through the hold taken
 * when it is created. The same steps are free in any other workflow, so these
 * prices are not in the action catalog.
 */
export const CLIP_CHAIN_STEP_CREDIT_COSTS = {
  videoFrameExtract: 2,
  videoQa: 1,
  videoStitch: 1,
} as const;

/** Credit estimate: N * (videoGen + videoQa + videoFrameExtract) + 1 stitch. */
export function estimateClipChainCredits(segmentCount: number): number {
  const { videoFrameExtract, videoQa, videoStitch } =
    CLIP_CHAIN_STEP_CREDIT_COSTS;

  return (
    segmentCount *
      (getNodeCreditCost('videoGen') + videoQa + videoFrameExtract) +
    videoStitch
  );
}

function resolveSegmentPrompt(
  segmentPrompts: string[] | undefined,
  index: number,
): string {
  return (
    segmentPrompts?.[index] ??
    DEFAULT_SEGMENT_PROMPTS[index] ??
    `Segment ${index + 1} beat.`
  );
}

function buildClipChainQaParameters(
  identityReferences: readonly ClipChainIdentityReference[],
): Record<string, unknown> {
  const characterReferenceUrls = identityReferences
    .filter((reference) => reference.role === 'character')
    .map((reference) => reference.assetId);
  const productReferenceUrls = identityReferences
    .filter((reference) => reference.role === 'product')
    .map((reference) => reference.assetId);

  return {
    isContactSheetEnabled: true,
    isContinuityCharacterGateEnabled: characterReferenceUrls.length > 0,
    isContinuityQaEnabled: true,
    ...(characterReferenceUrls.length > 0
      ? { characterReferenceUrls: [...characterReferenceUrls] }
      : {}),
    ...(productReferenceUrls.length > 0
      ? { productReferenceUrls: [...productReferenceUrls] }
      : {}),
  };
}

function buildClipChainNodes(
  segmentCount: number,
  identityDirective: string,
  segmentPrompts: string[] | undefined,
  videoConfig: ClipChainTemplateParams['videoConfig'],
  identityReferences: readonly ClipChainIdentityReference[],
  brandId: string | undefined,
): ExecutableNode[] {
  const nodes: ExecutableNode[] = [];

  for (let index = 1; index <= segmentCount; index += 1) {
    const segmentPrompt = resolveSegmentPrompt(segmentPrompts, index - 1);
    const prompt = composeClipChainSegmentPrompt(
      identityDirective,
      segmentPrompt,
    );
    const inputs = index === 1 ? [] : [`frame-extract-${index - 1}`];

    nodes.push(
      createExecutableActionNode({
        actionId: 'videoGen',
        id: `video-gen-${index}`,
        inputs,
        label: `Segment ${index} Video`,
        parameters: {
          aspectRatio: videoConfig?.aspectRatio ?? '16:9',
          ...(brandId ? { brandId } : {}),
          duration: videoConfig?.duration ?? 8,
          // The same locked identity stills on every segment — including the
          // ones whose start frame is the previous segment's last-frame
          // extract. The extract stays a start-frame handoff on the `image`
          // handle; it is never promoted to a character ref (#4653).
          ...(identityReferences.length > 0
            ? {
                identityReferences: identityReferences.map((reference) => ({
                  ...reference,
                })),
              }
            : {}),
          model:
            videoConfig?.model ??
            workflowModelShortKey(MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1_FAST),
          // identityDirective + segmentPrompt are already folded into `prompt`
          // above; segmentIndex is template bookkeeping only. None are part
          // of the videoGen action's input contract, so they stay off the
          // action's parameters (closed input schema).
          prompt,
        },
      }),
    );

    nodes.push(
      createExecutableActionNode({
        actionId: 'videoQa',
        id: `video-qa-${index}`,
        inputs: [`video-gen-${index}`],
        label: `Segment ${index} Continuity QA`,
        parameters: buildClipChainQaParameters(identityReferences),
      }),
    );

    nodes.push(
      createExecutableActionNode({
        actionId: 'videoFrameExtract',
        id: `frame-extract-${index}`,
        inputs: [`video-qa-${index}`],
        label: `Segment ${index} Last Frame`,
        parameters: {
          selectionMode: 'last',
        },
      }),
    );
  }

  const qaIds = Array.from(
    { length: segmentCount },
    (_, index) => `video-qa-${index + 1}`,
  );

  nodes.push(
    createExecutableActionNode({
      actionId: 'videoStitch',
      id: 'video-stitch-1',
      inputs: qaIds,
      label: 'Concatenate Clips',
      parameters: {
        audioCodec: 'aac',
        ...(brandId ? { brandId } : {}),
        outputQuality: 'full',
        seamlessLoop: false,
        transitionDuration: 0,
        transitionType: 'cut',
      },
    }),
  );

  return nodes;
}

function buildClipChainEdges(segmentCount: number): ExecutableEdge[] {
  const edges: ExecutableEdge[] = [];

  for (let index = 1; index <= segmentCount; index += 1) {
    edges.push({
      id: `edge-video-qa-${index}`,
      source: `video-gen-${index}`,
      // videoGen's action output only ever carries a `videoUrl` key
      // (GENERATED_MEDIA_OUTPUT) — there is no `video` key to bind to.
      sourceHandle: 'videoUrl',
      target: `video-qa-${index}`,
      targetHandle: 'video',
    });
    edges.push({
      id: `edge-qa-extract-${index}`,
      source: `video-qa-${index}`,
      sourceHandle: 'video',
      target: `frame-extract-${index}`,
      targetHandle: 'video',
    });

    if (index < segmentCount) {
      edges.push({
        id: `edge-extract-start-${index}`,
        source: `frame-extract-${index}`,
        sourceHandle: 'last_frame',
        target: `video-gen-${index + 1}`,
        targetHandle: 'image',
      });
    }

    edges.push({
      id: `edge-qa-stitch-${index}`,
      source: `video-qa-${index}`,
      sourceHandle: 'video',
      target: 'video-stitch-1',
      // videoStitch's input contract is a closed schema with a single
      // `videos` array field — it has no dynamic video-N keys. The engine
      // merges multiple edges delivered to the same targetHandle into an
      // array (in edge push order, which follows segment order here), so
      // routing every passed QA output through the shared `videos` handle
      // both satisfies the contract and preserves stitch ordering. A blocked
      // QA node fails the run before stitch can concatenate a drifted prefix.
      targetHandle: 'videos',
    });
  }

  return edges;
}

/**
 * Clip-chain long-form video system workflow.
 *
 * Graph: for i in 1..N: videoGen_i → videoQa_i → frameExtract_i(last) →
 * videoGen_{i+1}.startFrame; all videoQa outputs → videoStitch. Identity-lock
 * runs enable the character continuity gate so a drifted clip cannot dispatch
 * the next generate or stitch.
 *
 * Immutable catalog original. Users inspect/duplicate and parameterize
 * segments; they cannot mutate this template in place.
 */
export function buildClipChainVideoTemplate(
  params: ClipChainTemplateParams = {},
): ClipChainWorkflowTemplate {
  const segmentCount = params.segmentCount ?? DEFAULT_CLIP_CHAIN_SEGMENT_COUNT;
  if (segmentCount < 2) {
    throw new Error('Clip-chain templates require at least 2 segments');
  }

  const identityDirective =
    params.identityDirective ?? DEFAULT_IDENTITY_DIRECTIVE;
  const identity = params.identity
    ? freezeIdentity(params.identity)
    : undefined;
  const identityReferences = identity
    ? buildClipChainIdentityReferences(identity)
    : [];

  return {
    category: 'video-generation',
    description:
      'Chain N video segments by extracting each last frame as the next start frame, then concatenate into one continuous video',
    edges: buildClipChainEdges(segmentCount),
    id: CLIP_CHAIN_VIDEO_TEMPLATE_ID,
    ...(identity ? { identity } : {}),
    metadata: {
      createdAt: '2026-08-24T00:00:00.000Z',
      creditEstimate: estimateClipChainCredits(segmentCount),
      tags: [
        'video',
        'clip-chain',
        'long-form',
        'last-frame',
        'start-frame',
        'ai-generation',
        ...(identity ? ['identity-lock'] : []),
      ],
      version: '1.1.0',
    },
    name: 'Clip-Chain Long-Form Video',
    nodes: buildClipChainNodes(
      segmentCount,
      identityDirective,
      params.segmentPrompts,
      params.videoConfig,
      identityReferences,
      params.brandId,
    ),
  };
}

export const CLIP_CHAIN_VIDEO_TEMPLATE: ClipChainWorkflowTemplate =
  buildClipChainVideoTemplate();

/**
 * Create a tenant-owned instance from the immutable catalog original.
 */
export const createClipChainWorkflowInstance = (config: {
  workflowId: string;
  organizationId: string;
  userId: string;
  brandId?: string;
  identity?: ClipChainIdentityIngredientIds;
  identityDirective?: string;
  segmentCount?: number;
  segmentPrompts?: string[];
  videoConfig?: ClipChainTemplateParams['videoConfig'];
}): ClipChainWorkflowInstance => {
  const template = buildClipChainVideoTemplate({
    brandId: config.brandId,
    identity: config.identity,
    identityDirective: config.identityDirective,
    segmentCount: config.segmentCount,
    segmentPrompts: config.segmentPrompts,
    videoConfig: config.videoConfig,
  });
  const { id: _templateId, ...templateWithoutId } = template;

  return {
    ...templateWithoutId,
    id: config.workflowId,
    organizationId: config.organizationId,
    userId: config.userId,
  };
};

/**
 * One-click extension graph built from the same last-frame handoff and stitch
 * primitives as the catalog clip-chain template. The source enters as an
 * immutable input and the stitched output records it as its parent.
 */
export function buildVideoExtensionTemplate(
  params: VideoExtensionTemplateParams,
): ClipChainWorkflowTemplate {
  if (params.dispatchMode === 'native') {
    return {
      category: 'video-generation',
      description:
        'Extend a completed video through the selected model native reference-video route',
      edges: [
        {
          id: 'edge-source-extension',
          source: 'source-video',
          sourceHandle: 'video',
          target: 'extension-video',
          targetHandle: 'videoReference',
        },
      ],
      id: 'video-extension',
      metadata: {
        createdAt: '2026-08-27T00:00:00.000Z',
        creditEstimate: getNodeCreditCost('videoGen'),
        tags: ['video', 'extend', 'native', 'reference-video'],
        version: '1.0.0',
      },
      name: 'Extend Video',
      nodes: [
        {
          config: {
            itemCategory: 'video',
            itemId: params.sourceVideoId,
            source: 'library',
          },
          id: 'source-video',
          inputs: [],
          label: 'Source Video',
          type: 'input-video',
        },
        createExecutableActionNode({
          actionId: 'videoGen',
          id: 'extension-video',
          inputs: ['source-video'],
          label: 'Extended Video',
          parameters: {
            actionVerb: 'extend',
            brandId: params.brandId,
            duration: params.duration ?? 8,
            model: params.model,
            parentIngredientId: params.sourceVideoId,
            prompt: params.prompt,
          },
        }),
      ],
    };
  }

  return {
    category: 'video-generation',
    description:
      'Extend a completed video from its last frame and concatenate the generated continuation',
    edges: [
      {
        id: 'edge-source-extract',
        source: 'source-video',
        sourceHandle: 'video',
        target: 'source-last-frame',
        targetHandle: 'video',
      },
      {
        id: 'edge-frame-extension',
        source: 'source-last-frame',
        sourceHandle: 'last_frame',
        target: 'extension-video',
        targetHandle: 'image',
      },
      {
        id: 'edge-source-stitch',
        source: 'source-video',
        sourceHandle: 'video',
        target: 'extended-video',
        // videoStitch's closed input contract has one `videos` array field,
        // not dynamic video-N keys — the engine merges same-handle edges
        // into an ordered array (source, then extension, per push order).
        targetHandle: 'videos',
      },
      {
        id: 'edge-extension-stitch',
        source: 'extension-video',
        // extension-video is a videoGen action node — its output only
        // carries `videoUrl` (GENERATED_MEDIA_OUTPUT), not `video`.
        sourceHandle: 'videoUrl',
        target: 'extended-video',
        targetHandle: 'videos',
      },
    ],
    id: 'video-extension',
    metadata: {
      createdAt: '2026-08-27T00:00:00.000Z',
      creditEstimate: getNodeCreditCost('videoGen'),
      tags: ['video', 'clip-chain', 'extend', 'last-frame'],
      version: '1.0.0',
    },
    name: 'Extend Video',
    nodes: [
      {
        config: {
          itemCategory: 'video',
          itemId: params.sourceVideoId,
          source: 'library',
        },
        id: 'source-video',
        inputs: [],
        label: 'Source Video',
        type: 'input-video',
      },
      createExecutableActionNode({
        actionId: 'videoFrameExtract',
        id: 'source-last-frame',
        inputs: ['source-video'],
        label: 'Source Last Frame',
        parameters: { selectionMode: 'last' },
      }),
      createExecutableActionNode({
        actionId: 'videoGen',
        id: 'extension-video',
        inputs: ['source-last-frame'],
        label: 'Generated Continuation',
        parameters: {
          brandId: params.brandId,
          duration: params.duration ?? 8,
          model: params.model,
          prompt: params.prompt,
        },
      }),
      createExecutableActionNode({
        actionId: 'videoStitch',
        id: 'extended-video',
        inputs: ['source-video', 'extension-video'],
        label: 'Extended Video',
        parameters: {
          audioCodec: 'aac',
          dispatchMode: 'fabricated',
          model: params.model,
          outputQuality: 'full',
          parentId: params.sourceVideoId,
          seamlessLoop: false,
          transitionDuration: 0,
          transitionType: 'cut',
        },
      }),
    ],
  };
}
