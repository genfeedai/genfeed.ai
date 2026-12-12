import type {
  IIngredient,
  ILibraryAssetMoveTargetBrand,
  ILibraryAssetMoveTargetOrganization,
} from '@genfeedai/contracts/interfaces';

/** A brand picked as the destination of a Library move, with its organization. */
export interface LibraryBrandMoveTarget {
  brand: ILibraryAssetMoveTargetBrand;
  organization: ILibraryAssetMoveTargetOrganization;
}

export interface SelectionBrandMoveActionProps {
  onMoved?: () => void;
  selectedIngredients: readonly IIngredient[];
}
