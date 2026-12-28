import type {
  CanonicalStructuredPrompt,
  StructuredPromptSlotProvenance,
} from '@genfeedai/contracts/api-types/contracts/structured-asset-prompt.contract';
import type { GenerationAutoModelChoice } from '@genfeedai/contracts/interfaces/content/auto-model-choice.interface';
import type {
  GenerationBrandMode,
  GenerationBrandPaletteReceipt,
  GenerationBrandReferencesReceipt,
  GenerationHarnessReceipt,
  GenerationHarnessSettings,
  GenerationJudgeVerdict,
  UpdateGenerationHarnessSettings,
} from '@genfeedai/contracts/interfaces/content/generation-harness.interface';
import type { ProductionVocabularyReceiptEntry } from '@genfeedai/contracts/interfaces/content/production-vocabulary.interface';
import type { ReactNode } from 'react';

export interface GenerationHarnessSettingsCardProps {
  showTitle?: boolean;
  className?: string;
  brandId?: string;
  error: string | null;
  isLoading: boolean;
  isSaving: boolean;
  /** Members see the workspace value; only owners and admins change it. */
  isOrganizationReadOnly?: boolean;
  onRefresh: () => void;
  onSave: (
    scope: UpdateGenerationHarnessSettings['scope'],
    isEnabled: boolean | null,
  ) => Promise<void>;
  settings: GenerationHarnessSettings | null;
}

export interface GenerationHarnessReceiptProps {
  receipt: GenerationHarnessReceipt;
  /** Optional Studio action that opens slot editing/variation for this generation. */
  onEditSlots?: () => void;
}

export interface StructuredPromptBlocksProps {
  structuredPrompt: CanonicalStructuredPrompt;
  slotProvenance?: StructuredPromptSlotProvenance;
  /** Exact header-free wire prompt dispatched to the generation model (shown collapsed). */
  wirePrompt?: string;
  /** Optional action to edit slots and regenerate. */
  onEditSlots?: () => void;
  className?: string;
}

export interface ProductionVocabularyListProps {
  vocabulary: readonly ProductionVocabularyReceiptEntry[];
  className?: string;
}

export interface StructuredPromptDiffProps {
  before: CanonicalStructuredPrompt;
  after: CanonicalStructuredPrompt;
  /** Optional label describing what is being compared (e.g. previous run). */
  label?: string;
  className?: string;
}

export interface GenerationBrandPaletteProofProps {
  palette: GenerationBrandPaletteReceipt;
}

export interface GenerationFileCheckProps {
  verdict: GenerationJudgeVerdict;
}

export interface AutoModelNoteProps {
  choice: GenerationAutoModelChoice;
}

export interface GenerationBrandReferencesNoteProps {
  references: GenerationBrandReferencesReceipt;
}

export interface BrandModeBadgeProps {
  /** Receipts written before brand modes existed carry none; nothing renders. */
  brandMode?: GenerationBrandMode;
  className?: string;
}

/** One value of the Inherit / On / Off control: `null` is Inherit. */
export type GenerationTriStateValue = boolean | null;

export interface GenerationTriStateControlProps {
  ariaLabel: string;
  /** Show the Default (inherit) segment; the organization row has nothing to inherit from. */
  hasInherit?: boolean;
  isDisabled?: boolean;
  onChange: (value: GenerationTriStateValue) => void;
  /** What the setting resolves to now; outlined on the segment while Inherit is selected. */
  resolvedValue: boolean;
  value: GenerationTriStateValue;
}

export interface GenerationToggleRowProps {
  children: ReactNode;
  /** One muted line under the label saying what the row controls. */
  description?: ReactNode;
  /** Optional provenance icon rendered before the label. */
  leading?: ReactNode;
  label: ReactNode;
}
