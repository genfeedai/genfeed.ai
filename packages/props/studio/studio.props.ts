import type { AssetScope, ComponentSize } from '@genfeedai/contracts';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import type {
  IActionHandlers,
  ILoadingStates,
} from '@genfeedai/contracts/interfaces/ui/quick-actions.interface';

export interface StudioQuickActionsProps
  extends Omit<IActionHandlers, 'onRemixVideo'>,
    Omit<ILoadingStates, 'isCreatingStoryboard'> {
  selectedIngredient: IIngredient;
  onReprompt?: (ingredient: IIngredient) => void;
  /** Opens the asset in the full-size preview lightbox directly from a masonry tile. */
  onOpenFullSize?: (ingredient: IIngredient) => void;
  onRefresh?: () => void;
  onScopeChange?: (scope: AssetScope, updatedItem?: IIngredient) => void;
  size?: ComponentSize.SM | ComponentSize.MD | ComponentSize.LG;
  align?: 'start' | 'end';
  isMasonryCompact?: boolean;
  /** Renders flat inside a sidebar header: no floating shell, Publish labelled. */
  isHeaderEmbedded?: boolean;
}
