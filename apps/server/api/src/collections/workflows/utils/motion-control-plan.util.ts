import type { WorkflowEngineExecutorHelperService } from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import type {
  WorkflowMediaProviderPlanInput,
  WorkflowMotionControlProviderPlan,
} from '@api/collections/workflows/services/workflow-media-provider-plan.interface';
import {
  bindMotionControlReference,
  bindVideoEditSource,
  type MotionControlOrientation,
  type MotionControlQuoteEvidence,
  type MotionControlReferenceEvidence,
  measureMotionControlReference,
} from '@api/collections/workflows/utils/motion-control-reference.util';
import {
  readStrings,
  replaceReferenceTokens,
  workflowLibraryMediaUrl,
} from '@api/collections/workflows/utils/workflow-media-plan-values.util';
import { ValidationException } from '@api/exceptions/validation.exception';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import {
  runVideoGenerationBrief,
  toRedactedVideoGenerationBriefProviderData,
} from '@api/services/generation-brief';
import {
  getProviderVideoInputLimits,
  type ProviderVideoInputLimits,
} from '@api/services/generation-brief/provider-video-input-limits';
import { resolvePredictionTarget } from '@api/services/integrations/replicate/helpers/replicate-prediction-target.util';
import { IngredientCategory, MetadataExtension } from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { traced } from '@libs/tracing/traced';

const DEFAULT_OBJECTIVE =
  'Animate the character from the reference image with the movement of the reference video.';
/** The tags Kling 4 gives the source clip and the first reference image. */
const EDIT_OBJECTIVE =
  'Replace the person in @video_1 with the person in @image_1, including the outfit and anything they hold. Keep the movement, gestures, timing, framing and camera of @video_1.';
const IMAGE_CATEGORIES: readonly IngredientCategory[] = [
  IngredientCategory.IMAGE,
  IngredientCategory.AVATAR,
];

/** Kling v3 motion control: the image performs the movement of the video. */
interface TransferOptions {
  kind: 'transfer';
  characterOrientation: MotionControlOrientation;
  keepOriginalSound: boolean;
  qualityMode: 'pro' | 'std';
}

/** Kling 4: the video itself is edited, so its sound and orientation are not inputs. */
interface EditOptions {
  kind: 'edit';
  limits: ProviderVideoInputLimits;
  resolution?: '720p' | '1080p';
}

type MotionControlOptions = EditOptions | TransferOptions;

export interface MotionControlPlanDependencies {
  admitCharacters(args: {
    brandId: string;
    organizationId: string;
    values: readonly unknown[];
  }): Promise<{ personaId?: string | null }>;
  files(): Pick<
    FilesClientService,
    | 'fingerprintMedia'
    | 'getPresignedDownloadUrlForObjectKey'
    | 'probeMediaFromUrl'
  >;
  helper: WorkflowEngineExecutorHelperService;
  isDeliveryAuthorized: boolean;
}

/** Every option is checked before any asset is read, with the field to fix. */
function readOptions(
  model: string,
  params: Record<string, unknown>,
): MotionControlOptions {
  const limits = getProviderVideoInputLimits(model);
  if (!limits && model !== MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V3_MOTION_CONTROL)
    throw new ValidationException(
      `Motion control runs on ${MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4}, ${MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH} or ${MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V3_MOTION_CONTROL}. Choose one of those models.`,
      'model',
      model,
    );
  const isFlash = model === MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH;
  const quality = params.qualityMode ?? (isFlash ? 'std' : 'pro');
  if (quality !== 'std' && quality !== 'pro')
    throw new ValidationException(
      'Quality must be std (720p) or pro (1080p).',
      'qualityMode',
      quality,
    );
  if (isFlash && quality === 'pro')
    throw new ValidationException(
      'Kling 4.0 Flash only makes 720p video. Set the quality to std, or choose Kling 4.0 for 1080p.',
      'qualityMode',
      quality,
    );
  if (limits)
    return {
      kind: 'edit',
      limits,
      // Flash has one size and no resolution input.
      ...(isFlash ? {} : { resolution: quality === 'pro' ? '1080p' : '720p' }),
    };
  const orientation = params.characterOrientation ?? 'image';
  if (orientation !== 'image' && orientation !== 'video')
    throw new ValidationException(
      'Character orientation must be image or video.',
      'characterOrientation',
      orientation,
    );
  const keepOriginalSound = params.keepOriginalSound ?? true;
  if (typeof keepOriginalSound !== 'boolean')
    throw new ValidationException(
      'Keep original sound must be true or false.',
      'keepOriginalSound',
      keepOriginalSound,
    );
  return {
    characterOrientation: orientation,
    keepOriginalSound,
    kind: 'transfer',
    qualityMode: quality,
  };
}

/** Stands in for the image an earlier step makes; a priced plan is never sent. */
const PENDING_IMAGE = {
  category: IngredientCategory.IMAGE,
  id: 'pending-image',
  storageKey: 'pending-image',
  storageType: 'images',
} as const;

/** A stored Library asset of this organization and brand, or a field-level refusal. */
async function requireAsset(
  helper: WorkflowEngineExecutorHelperService,
  value: unknown,
  field: 'image' | 'video',
  categories: readonly IngredientCategory[],
  scope: { brandId: string; organizationId: string },
) {
  if (value === undefined || value === null || value === '')
    throw new ValidationException(
      field === 'image'
        ? 'Connect the character image.'
        : 'Connect the motion reference video.',
      field,
    );
  let asset: Awaited<ReturnType<typeof helper.requireMediaAsset>>;
  try {
    asset = await helper.requireMediaAsset(
      value,
      scope.organizationId,
      categories,
    );
  } catch {
    throw new ValidationException(
      field === 'image'
        ? 'Choose a finished image from this workspace Library.'
        : 'Choose a finished video from this workspace Library.',
      field,
    );
  }
  if (asset.brandId !== scope.brandId)
    throw new ValidationException(
      `The ${field} belongs to another brand. Choose one from the brand this workflow runs for.`,
      field,
    );
  return asset;
}

/** The provider request for one measured reference, and the quantities it is billed on. */
function compileRun(input: {
  evidence: MotionControlReferenceEvidence;
  imageId: string;
  model: string;
  options: MotionControlOptions;
  organizationId: string;
  prompt: string;
}): {
  compiled: ReturnType<typeof runVideoGenerationBrief>;
  providerOptions: Record<string, unknown>;
  referenceQuoteEvidence: MotionControlQuoteEvidence;
} {
  const { evidence, imageId, model, options, organizationId } = input;
  const prompt = input.prompt.trim();
  // No canvas: the output follows the reference, so no aspect ratio is sent.
  const shared = { height: 0, model, surface: 'workflow', width: 0 } as const;
  if (options.kind === 'edit') {
    const { quoteEvidence, source } = bindVideoEditSource({
      evidence,
      limits: options.limits,
      modelKey: model,
      organizationId,
    });
    return {
      compiled: runVideoGenerationBrief({
        ...shared,
        // The tags say what to replace; a prompt only adds direction.
        objective: prompt ? `${EDIT_OBJECTIVE} ${prompt}` : EDIT_OBJECTIVE,
        references: [{ assetId: imageId, role: 'character' }],
        resolution: options.resolution,
        sourceVideo: source,
      }),
      providerOptions: {},
      referenceQuoteEvidence: quoteEvidence,
    };
  }
  return {
    compiled: runVideoGenerationBrief({
      ...shared,
      actionVerb: 'reference_video',
      objective: prompt || DEFAULT_OBJECTIVE,
      referenceIds: [],
      references: [{ assetId: imageId, role: 'first_frame' }],
      resolution: options.qualityMode,
      videoReferenceIds: [evidence.assetId],
    }),
    providerOptions: {
      character_orientation: options.characterOrientation,
      keep_original_sound: options.keepOriginalSound,
    },
    referenceQuoteEvidence: bindMotionControlReference({
      evidence,
      modelKey: model,
      orientation: options.characterOrientation,
      organizationId,
    }),
  };
}

/**
 * Character image plus reference video, as a Kling 4 edit of the video or a
 * Kling v3 motion transfer. Options and both
 * sources are admitted, and the reference is measured, before any output or
 * provider dispatch exists, so a bad run fails without consuming credits.
 */
export const planMotionControl = traced(
  'planMotionControl',
  async (
    deps: MotionControlPlanDependencies,
    { model, params, context, isImagePending }: WorkflowMediaProviderPlanInput,
  ): Promise<WorkflowMotionControlProviderPlan> => {
    const { helper } = deps;
    const options = readOptions(model, params);
    const brandId = helper.requireBrandId(params.brandId, 'motionControl');
    const [imageValue] = readStrings(params.references);
    const [videoValue] = readStrings(params.videoReferences);
    const scope = { brandId, organizationId: context.organizationId };
    const isPriceOnly = Boolean(isImagePending) && !imageValue;
    const image = isPriceOnly
      ? PENDING_IMAGE
      : await requireAsset(
          helper,
          imageValue,
          'image',
          IMAGE_CATEGORIES,
          scope,
        );
    const video = await requireAsset(
      helper,
      videoValue,
      'video',
      [IngredientCategory.VIDEO],
      scope,
    );
    if (!video.objectKey)
      throw new ValidationException(
        'The motion reference video has no stored file. Choose another video.',
        'video',
      );
    const { personaId } = isPriceOnly
      ? { personaId: undefined }
      : await deps.admitCharacters({
          brandId,
          organizationId: context.organizationId,
          values: [imageValue],
        });
    const prompt = typeof params.prompt === 'string' ? params.prompt : '';
    const { compiled, providerOptions, referenceQuoteEvidence } = compileRun({
      evidence: await measureMotionControlReference(deps.files(), {
        assetId: video.id,
        organizationId: context.organizationId,
        sourceKey: video.objectKey,
      }),
      imageId: image.id,
      model,
      options,
      organizationId: context.organizationId,
      prompt,
    });
    if (!compiled.dispatch || compiled.evidence.status !== 'compiled')
      throw new Error(
        'Workflow motion control requires its compiled generation brief',
      );
    const dispatch = replaceReferenceTokens(
      compiled.dispatch,
      new Map([
        [
          image.id,
          workflowLibraryMediaUrl(helper, image, deps.isDeliveryAuthorized),
        ],
        [video.id, helper.buildVideoIngredientUrl(video.id)],
      ]),
    ) as Record<string, unknown>;
    return {
      actionId: 'motionControl',
      generationBriefEvidence: compiled.evidence,
      generationSource: compiled.generationSource,
      input: { ...dispatch, ...providerOptions },
      model,
      output: {
        brandId,
        category: IngredientCategory.VIDEO,
        extension: MetadataExtension.MP4,
        externalId: null,
        generationPrompt: prompt,
        generationSource: compiled.generationSource,
        model,
        organizationId: context.organizationId,
        personaId,
        providerData: toRedactedVideoGenerationBriefProviderData(
          compiled.evidence,
        ),
        references: [image.id, video.id],
        userId: context.userId,
      },
      preparationVersion: 1,
      provider: 'replicate',
      referenceQuoteEvidence,
      target: resolvePredictionTarget(model),
    };
  },
);
