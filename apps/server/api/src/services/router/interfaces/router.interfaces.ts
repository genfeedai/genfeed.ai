import { ModelCategory } from '@genfeedai/contracts';
import type { GenerationAutoModelChoice } from '@genfeedai/contracts/interfaces';

/** What a generation prompt mostly asks for, as decided by the prompt-fit classifier. */
export interface PromptFit {
  confidence: number;
  /** A model strength, or `general` when none stands out. */
  label: string;
}

export interface PromptFitRequest {
  category: ModelCategory;
  /** What the keyword table made of the prompt; recorded for agreement checks. */
  deterministicLabel?: string;
  organizationId?: string;
  prompt: string;
}

export interface PromptAnalysis {
  /** Set when the classifier answered with enough confidence; it then owns `detectedFeatures`. */
  fit?: PromptFit;
  complexity: 'simple' | 'medium' | 'complex';
  keywords: string[];
  hasSpecificStyle: boolean;
  hasQualityIndicators: boolean;
  hasSpeedIndicators: boolean;
  estimatedLength: number;
  detectedFeatures: string[];
}

export interface ModelSelectionOptions {
  /** Admission restricts ranking and alternatives to compatible models. Empty means none. */
  eligibleModelKeys?: readonly string[];
  /** Models the caller already found unusable (for example unpriceable) and routing must skip. */
  excludedModelKeys?: readonly string[];
  category: ModelCategory;
  prompt: string;
  prioritize?: 'quality' | 'speed' | 'cost' | 'balanced';
  dimensions?: {
    width?: number;
    height?: number;
  };
  duration?: number;
  /** Restricts video routing to models that offer this resolution, at a length they can run there. */
  resolution?: string;
  speech?: string;
  outputs?: number;
  /**
   * Whether the request starts from an image: not every model takes one, and
   * some cannot run without one. Left out when the caller does not know.
   */
  hasImageInput?: boolean;
  /** Restricts video routing to models that accept an end frame. */
  requiresEndFrame?: boolean;
  /** Restricts video routing to models with a native clip-continuation endpoint (e.g. Muse Video 2, Seedance 2.5). */
  requiresNativeExtend?: boolean;
  /** Restricts video routing to models with a reviewed source-video edit endpoint (e.g. Muse Video 2, Kling 4.0). */
  requiresSourceVideoEdit?: boolean;
  /**
   * Video workflow task: `'extend'` prefers native-extend models and falls back
   * to image-referenced models for fabricated extend; `'edit'` restricts to
   * source-video edit models.
   */
  task?: 'generate' | 'extend' | 'edit';
  /**
   * Makes org-private registry rows (customer trainings, BYO models) eligible
   * for selection. Omitted, only platform rows are considered.
   */
  organizationId?: string;
}

/**
 * Where a resolved key came from. `fallback-constant` means the registry held
 * no usable row and the last-resort constant was used — a broken install, not
 * a normal outcome.
 */
type ModelResolutionSource =
  | 'candidate'
  | 'fallback-constant'
  | 'registry-best'
  | 'registry-default';

export interface ModelResolutionRequest {
  /** Optional read-only admission boundary; preserves registry default/rank within this eligible set. */
  eligibleModelKeys?: readonly string[];
  category: ModelCategory;
  /**
   * Preferred keys in precedence order — typically the explicit request, then
   * the brand default, then the organization default. Each is honoured only if
   * the registry carries it as an active, non-legacy row for the category. A
   * saved result such as HD counts as the model Genfeed recommends for it today.
   */
  candidates?: Array<string | null | undefined>;
  /** The request starts from an image, which not every model takes. */
  hasImageInput?: boolean;
  /** Same scoping rule as `ModelSelectionOptions.organizationId`. */
  organizationId?: string;
}

export interface GenerationChoiceRequest {
  /** Models that can run this request. Leaves the choice to the rest of them. */
  eligibleModelKeys?: readonly string[];
  /** The request starts from an image, which not every model takes. */
  hasImageInput?: boolean;
  organizationId?: string;
}

export interface ModelResolution {
  /** The preferred value that won, as it was saved. Set for a `candidate`. */
  candidate?: string;
  key: string;
  source: ModelResolutionSource;
}

/** What a balanced Auto video starts from, by how long it is. */
export interface AutoVideoDefault {
  /** Seconds, inclusive. */
  maxDuration: number;
  modelKey: string;
  /** Used when the request names none. Absent: the model's own default. */
  resolution?: string;
}

export interface ModelRecommendation {
  selectedModel: string;
  /**
   * The resolution Auto chose because the request named none. Callers must
   * quote and generate at it. Absent: the model's own default applies.
   */
  resolution?: string;
  /** What put the model ahead of the next best one. */
  autoModel: GenerationAutoModelChoice;
  /** `autoModel` in plain English. */
  reason: string;
  modelDetails: {
    id: string;
    key: string;
    provider: string;
    category: ModelCategory;
    cost?: number;
  };
  alternatives: Array<{
    model: string;
    reason: string;
    score: number;
  }>;
  analysis: PromptAnalysis;
}

export interface DefaultGenerationAffordabilityInput {
  organizationId: string;
  /** Authoritative wallet balance, already read by the caller. */
  balance: number;
  /** The organization's own default image model setting, when it has one. */
  organizationDefaultImageModel?: string | null;
}
