import type {
  IngredientCategory,
  MetadataExtension,
} from '@genfeedai/contracts';
import type { IFileMetadata } from '@genfeedai/contracts/interfaces';

/** Who a story step runs for. */
export interface StoryAssetOwner {
  organizationId: string;
  userId: string;
}

/** What a story step made, as the Library files it. */
export interface StoryAsset {
  brandId: string;
  category: IngredientCategory;
  extension: MetadataExtension;
  label?: string;
  /** The Library assets it was made from. */
  sourceIds: readonly string[];
}

/** Stores the file of an asset and says where it is. */
export type StoryAssetWrite = (
  ingredientId: string,
) => Promise<Pick<IFileMetadata, 'duration' | 'height' | 's3Key' | 'width'>>;
