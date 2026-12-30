import type { WorkflowEngineExecutorHelperService } from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import {
  readStrings,
  resolveWorkflowImageReferences,
  resolveWorkflowMediaReference,
  type WorkflowReferenceScope,
} from '@api/collections/workflows/utils/workflow-media-plan-values.util';
import { needsNamedVideoSource } from '@api/collections/workflows/utils/workflow-named-video-source.util';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { IngredientCategory } from '@genfeedai/contracts';
import { traced } from '@libs/tracing/traced';

interface WorkflowVideoReferenceDependencies {
  files?: Pick<FilesClientService, 'getPresignedDownloadUrl'>;
  helper: WorkflowEngineExecutorHelperService;
  /** Rejects a video the organization may not have signed. */
  requireVideoGrant: (assetId: string) => Promise<void>;
}

interface WorkflowVideoReferenceInputs {
  endFrameId?: string;
  referenceAssetIds?: string[];
  referenceReplacements: Map<string, string>;
  videoReferenceAssetIds: string[];
}

/** The provider URL of a reference video of the organization, by asset id. */
async function resolveVideoUrl(
  { files, helper, requireVideoGrant }: WorkflowVideoReferenceDependencies,
  model: string,
  assetId: string,
  { isDeliveryAuthorized, organizationId }: WorkflowReferenceScope,
): Promise<string | undefined> {
  if (isDeliveryAuthorized) {
    // Ownership is proven now; the prepared input keeps the stable canonical
    // URL because it is hashed between quote and dispatch.
    // `authorizeProviderInput` mints the grant at dispatch.
    await requireVideoGrant(assetId);
    return helper.buildVideoIngredientUrl(assetId);
  }
  // `authorizeProviderInput` names the file at dispatch.
  if (needsNamedVideoSource(model))
    return helper.buildVideoIngredientUrl(assetId);
  if (!files) return undefined;
  const storedUrl = await helper.buildStoredVideoUrl(assetId, organizationId);
  return files.getPresignedDownloadUrl(
    helper.extractIngredientId(storedUrl) ?? assetId,
    'videos',
  );
}

/**
 * Maps the executor's reference inputs (start frame, last frame, reference
 * videos) to brief asset ids and the provider URL each id resolves to. A link
 * names the stored file, so its asset is looked up in the organization.
 */
export const resolveWorkflowVideoReferenceInputs = traced(
  'resolveWorkflowVideoReferenceInputs',
  async (
    dependencies: WorkflowVideoReferenceDependencies,
    model: string,
    params: Record<string, unknown>,
    scope: WorkflowReferenceScope,
  ): Promise<WorkflowVideoReferenceInputs> => {
    const { helper } = dependencies;
    const findAssetId = async (
      reference: string,
    ): Promise<string | undefined> => {
      const name = helper.extractIngredientId(reference);
      return name && helper.resolveMediaAssetId(name, scope.organizationId);
    };
    const references = await resolveWorkflowImageReferences(
      helper,
      scope,
      params.references,
    );
    const lastFrame =
      typeof params.lastFrame === 'string' && params.lastFrame
        ? await resolveWorkflowMediaReference(
            helper,
            scope,
            params.lastFrame,
            IngredientCategory.IMAGE,
          )
        : undefined;
    const referenceReplacements = new Map<string, string>();
    const referenceAssetIds =
      references &&
      (await Promise.all(
        references.map(async (reference, index) => {
          const assetId =
            (await findAssetId(reference)) ??
            `workflow-image-reference-${index + 1}`;
          referenceReplacements.set(assetId, reference);
          return assetId;
        }),
      ));
    const endFrameId = lastFrame
      ? ((await findAssetId(lastFrame)) ?? 'workflow-last-frame-reference')
      : undefined;
    if (endFrameId && lastFrame) {
      referenceReplacements.set(endFrameId, lastFrame);
    }
    const videoReferenceAssetIds = await Promise.all(
      readStrings(params.videoReferences).map(async (value, index) => {
        const reference = await resolveWorkflowMediaReference(
          helper,
          scope,
          value,
          IngredientCategory.VIDEO,
        );
        const libraryId = await findAssetId(reference);
        const providerUrl =
          libraryId &&
          (await resolveVideoUrl(dependencies, model, libraryId, scope));
        const assetId = libraryId ?? `workflow-video-reference-${index + 1}`;
        referenceReplacements.set(assetId, providerUrl || reference);
        return assetId;
      }),
    );

    return {
      endFrameId,
      referenceAssetIds,
      referenceReplacements,
      videoReferenceAssetIds,
    };
  },
);
