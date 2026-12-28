import type { IIngredient } from '@genfeedai/contracts/interfaces';

export interface AssetGridProps {
  /** Accessible name of the list of tiles. */
  readonly ariaLabel: string;
  readonly assets: readonly IIngredient[];
}
