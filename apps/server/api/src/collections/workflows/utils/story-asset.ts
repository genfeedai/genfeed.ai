import { MetadataEntity } from '@api/collections/metadata/entities/metadata.entity';
import type { WorkflowEngineExecutorHelperService } from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import type {
  StoryAsset,
  StoryAssetOwner,
  StoryAssetWrite,
} from '@api/collections/workflows/utils/story-asset.types';
import { IngredientStatus } from '@genfeedai/contracts';
import { traced } from '@libs/tracing/traced';

/**
 * Keeps what a story step made as a finished Library asset of its brand. The
 * asset exists before its file does, so the file can carry the asset's id.
 */
export const saveStoryAsset = traced(
  'saveStoryAsset',
  async (
    helper: WorkflowEngineExecutorHelperService,
    { organizationId, userId }: StoryAssetOwner,
    { brandId, category, extension, label, sourceIds }: StoryAsset,
    write: StoryAssetWrite,
  ) => {
    const { ingredientId, metadataId } =
      await helper.createWorkflowOutputIngredient({
        brandId,
        category,
        extension,
        organizationId,
        references: [...new Set(sourceIds)],
        userId,
      });
    try {
      const { duration, height, s3Key, width } = await write(ingredientId);
      if (!s3Key) throw new Error('Story asset not stored');
      await helper.patchMetadata(
        metadataId,
        new MetadataEntity({ duration, height, label, width }),
      );
      await helper.completeOutput(ingredientId, organizationId, { s3Key });
      return { id: ingredientId, status: IngredientStatus.GENERATED };
    } catch (error) {
      await helper.failOutput(ingredientId, organizationId);
      throw error;
    }
  },
);
