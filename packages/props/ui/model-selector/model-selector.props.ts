import type {
  CostTier,
  ModelLifecycle,
  QualityTier,
} from '@genfeedai/contracts';
import type {
  GenerationChoiceId,
  ModelChoiceSelection,
} from '@genfeedai/contracts/constants/generation-choices.constant';
import type { IModel } from '@genfeedai/contracts/interfaces';
import type { IconType } from '@genfeedai/contracts/interfaces/ui/icon.interface';
import type { RefObject } from 'react';

export interface ModelSelectorOption {
  model: IModel;
  brandSlug: string;
  brandLabel: string;
  brandColor: string;
  brandIcon?: IconType;
  costTier?: CostTier;
  familyKey: string;
  familyLabel: string;
  variantLabel: string;
  isFavorite: boolean;
  isDeprecated: boolean;
  lifecycle: ModelLifecycle;
}

/**
 * One capability the row advertises with an icon and the spec panel spells out.
 * The icon carries the meaning on the row; `label` is its accessible name.
 */
export interface ModelSelectorCapability {
  id: string;
  label: string;
  icon: IconType;
}

export interface ModelSelectorModelItemProps {
  option: ModelSelectorOption;
  isSelected: boolean;
  onToggle: (modelKey: string) => void;
  onFavoriteToggle: (modelKey: string) => void;
  /** Credit lock — row is visible but not selectable. */
  isLocked?: boolean;
  lockReason?: string;
}

export interface ModelSelectorModelSpecProps {
  option: ModelSelectorOption;
  /** Rendered when the model is priced out of the current credit balance. */
  lockReason?: string;
}

export interface ModelSelectorTriggerProps {
  className?: string;
  /** Auto is a pseudo-option with no IModel row, so it carries its own icon. */
  isAutoSelected?: boolean;
  isOpen: boolean;
  /** What is selected, as a person reads it: a choice, a model or Auto. */
  label: string;
  /** The model that runs today. Its price shows on the control. */
  model?: IModel;
  shouldFlash?: boolean;
}

export interface ModelSelectorCostBadgeProps {
  costTier?: CostTier;
  /** Optional human-readable cost label exposed via title / aria-label. */
  costLabel?: string;
}

export interface ModelSelectorQualityBarProps {
  qualityTier?: QualityTier;
}

export interface ModelChoiceSelectionInput {
  choiceId?: string;
  /** An image goes in with the prompt, so the model must accept one. */
  hasImageInput?: boolean;
  /** The exact model in effect; empty on Auto. */
  modelKey: string;
  models: readonly IModel[];
  type: string;
}

export interface ModelChoiceOptionsProps {
  creditsAvailable?: number | null;
  favoriteModelKeys: string[];
  /** A start frame or reference picture is attached, so every model must take it. */
  hasImageInput?: boolean;
  isAutoAvailable: boolean;
  /** The models the workspace may use for this type. */
  models: readonly IModel[];
  onChange: (selection: ModelChoiceSelection) => void;
  onFavoriteToggle: (modelKey: string) => void;
  selection: ModelChoiceSelection;
  /** A type without choices still offers Auto and the exact models. */
  type: string;
}

export interface ModelChoiceDialogProps
  extends Omit<ModelChoiceOptionsProps, 'isAutoAvailable'> {
  /** The pick is kept on one conversation, so the modal says so. */
  isConversationScoped?: boolean;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  /** Goes back to the saved default. Pass it only when there is one to go back to. */
  onReset?: () => void;
}

/** One result on offer, with what it runs today and what that costs. */
export interface ModelChoiceRow {
  costLabel?: string;
  id: GenerationChoiceId;
  lockReason?: string;
  modelKey: string;
  modelLabel: string;
}

export interface ModelChoiceModelListProps {
  creditsAvailable?: number | null;
  favoriteModelKeys: string[];
  models: readonly IModel[];
  onFavoriteToggle: (modelKey: string) => void;
  onSelect: (modelKey: string) => void;
  selectedModelKey: string;
}

export interface ModelChoicePickerProps
  extends Omit<ModelChoiceDialogProps, 'isOpen' | 'onOpenChange'> {
  className?: string;
  isDisabled?: boolean;
  shouldFlash?: boolean;
  triggerRef?: RefObject<HTMLButtonElement | null>;
}
