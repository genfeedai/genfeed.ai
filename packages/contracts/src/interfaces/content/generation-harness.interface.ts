import type {
  CanonicalStructuredPrompt,
  StructuredPromptSlotProvenance,
} from '../../api-types/contracts/structured-asset-prompt.contract';
import type { LearningGenerationReceipt } from '../analytics/content-learning.interface';
import type { KnowledgeReceipt } from '../knowledge-base/knowledge-retrieval.interface';
import type { GenerationAutoModelChoice } from './auto-model-choice.interface';
import type { ProductionVocabularyReceiptEntry } from './production-vocabulary.interface';

export interface GenerationHarnessSettings {
  organizationEnabled: boolean | null;
  brandEnabled: boolean | null;
  brandId?: string;
  isEnabled: boolean;
  source: 'default' | 'organization' | 'brand';
}

export interface UpdateGenerationHarnessSettings {
  scope: 'organization' | 'brand';
  brandId?: string;
  isEnabled: boolean | null;
}

/**
 * How a media generation treated the brand. `raw` means the prompt reached the
 * provider as typed and no brand identity was applied (explicit opt-out or
 * enhancement switched off); the two branded modes name the pinned revision.
 */
export type GenerationBrandMode =
  | 'approved_brand'
  | 'provisional_brand'
  | 'raw';

/**
 * Who wrote the prompt a generation started from (#7341), so the harness
 * A/B (#4927) can compare agent and human prompts: `agent` is an agent
 * proposal sent unchanged, `agent_edited` one the member changed first.
 * Absent means the member wrote the prompt.
 */
export type GenerationPromptAuthor = 'agent' | 'agent_edited';

export const GENERATION_PROMPT_AUTHORS = [
  'agent',
  'agent_edited',
] as const satisfies readonly GenerationPromptAuthor[];

export interface GenerationHarnessReceipt {
  brandedGenerationReceiptId?: string;
  learningReceipt?: LearningGenerationReceipt;
  composedPrompt?: string;
  originalPrompt: string;
  enhancedPrompt: string;
  /** Canonical per-asset structured prompt slots behind `enhancedPrompt` (human view & evals). */
  structuredPrompt?: CanonicalStructuredPrompt;
  /** Which layer supplied each structured slot (`user`, `brand`, or `enhanced`). */
  slotProvenance?: StructuredPromptSlotProvenance;
  /** Professional image and video terms in the submitted prompt, explained to the user. */
  vocabulary?: ProductionVocabularyReceiptEntry[];
  /** Music only: the description of the brand's sound sent with the prompt. */
  brandSound?: string;
  /** Exclusions the enhancer asked for; dispatched only to models with a native negative prompt. */
  negativePrompt?: string;
  /** The media brand brief the enhancer was given, verbatim; absent when the brief had nothing visual. */
  enhancerBrief?: string;
  /**
   * Whether the enhancer rewrote the prompt (`rewritten`) or the caller's
   * wording was kept with reference-role lines and brand constraints appended
   * (`kept`). Absent on receipts written before the mode existed.
   */
  wordingMode?: 'kept' | 'rewritten';
  /**
   * The attached-media facts the enhancer received (`references`,
   * `startFrame`, `endFrame`, `referenceVideos`, `duration`, `aspectRatio`).
   * Absent when none were passed.
   */
  enhancerContext?: string[];
  /**
   * A receipt is either `applied` or `skipped`: enhancement off, an explicit
   * `raw` opt-out, or a failed enhancement that fell back to the prompt as
   * typed (`isEnhancementFailed`).
   */
  status: 'applied' | 'skipped';
  /** Enhancement was on but failed, so the prompt, and any skill or Knowledge pick, was not applied. */
  isEnhancementFailed?: boolean;
  /** Absent on receipts written before brand modes existed. */
  brandMode?: GenerationBrandMode;
  /**
   * Why Auto picked the model. Absent when the model was chosen by name or by a
   * saved default, and on receipts written before the reason was kept.
   */
  autoModel?: GenerationAutoModelChoice;
  /** Absent when the member wrote the prompt. */
  promptAuthor?: GenerationPromptAuthor;
  /** The brand revision the enhancement was pinned to; never set in `raw` mode. */
  brandRevisionId?: string;
  brandRevisionVersion?: number;
  source: 'default' | 'organization' | 'brand' | 'request';
  brandId: string;
  appliedPacks: Array<{ id: string; version: string }>;
  /** Exact Knowledge source versions folded into the enhanced prompt. */
  knowledgeReceipts?: KnowledgeReceipt[];
  /**
   * Brand references attached because the caller attached none. Absent when
   * the caller chose the references, branding was off, or the brand has none.
   */
  brandReferences?: GenerationBrandReferencesReceipt;
  /**
   * The approved palette measured on the final output once it completed.
   * Absent while the output is still being checked, for a raw generation, and
   * when the brand has no palette.
   */
  brandPalette?: GenerationBrandPaletteReceipt;
  /**
   * The spoken dialogue of an ad preset output checked against its script
   * (#7927). Absent unless the generation locked an audio reference and the
   * check was not turned off for the request.
   */
  adDialogue?: GenerationAdDialogueReceipt;
  /** The end frame the request asked the clip to land on, kept so the output can be compared with it. */
  requestedEndFrameId?: string;
  /** The shape and length the request named, kept so the output can be compared with them. */
  requestedMedia?: GenerationRequestedMedia;
  /**
   * The checks run on a finished image, voice or clip (#12701): it opens, it is
   * not blank, black, silent or frozen, its shape and length are the ones asked
   * for, and a voice says its script. Advisory: nothing is made again.
   */
  judge?: GenerationJudgeVerdict;
  /**
   * The real logo and exact headline the request asked code to lay over the
   * finished still (#11033). Absent when the request asked for neither.
   */
  brandLayer?: GenerationBrandLayerReceipt;
}

/** What a still-image request asks code to lay over the finished picture. */
export interface GenerationBrandLayerRequest {
  /** Place the brand's own logo file. */
  logo?: boolean;
  /** Exact text to set in the brand's font. */
  headline?: string;
}

/**
 * The brand layer of a still. The clean picture keeps its own receipt with the
 * copy's id; the copy's receipt names the picture it was made from.
 */
export interface GenerationBrandLayerReceipt
  extends GenerationBrandLayerRequest {
  version: 1;
  /**
   * `pending` until the clean picture is delivered, `applying` while one
   * process renders the copy, then `applied` or `failed`. A failure never
   * touches the clean picture.
   */
  status: 'pending' | 'applying' | 'applied' | 'failed';
  /** On the clean picture: the Library copy that carries the layer. */
  ingredientId?: string;
  /** On the copy: the clean picture it was made from. */
  sourceIngredientId?: string;
  /** On the copy: SHA-256 of exactly what was laid over the picture. */
  layerHash?: string;
  reason?: 'no_brand_logo' | 'render_failed';
}

export interface GenerationRequestedMedia {
  durationSeconds?: number;
  height?: number;
  width?: number;
}

export type GenerationJudgeCheckCode =
  | 'decode'
  | 'black_frames'
  | 'blank'
  | 'freeze'
  | 'borders'
  | 'loudness'
  | 'end_frame'
  | 'shape'
  | 'duration'
  | 'silence'
  | 'words'
  | 'shots'
  | 'sound'
  | 'captions';

export interface GenerationJudgeCheck {
  code: GenerationJudgeCheckCode;
  /** null means the check could not be assessed. */
  passed: boolean | null;
  /** What was found, in a sentence a person can act on. */
  message: string;
  /** Where in the clip, in seconds, when the check points at a moment. */
  timestamp?: number;
  /** A measured score the check compared with its threshold, such as end-frame similarity. */
  score?: number;
  threshold?: number;
}

export interface GenerationJudgeVerdict {
  version: 1;
  /**
   * `unavailable` when the checks could not run, which never fails the
   * generation; `skipped` when the organization switched them off.
   */
  state: 'passed' | 'failed' | 'skipped' | 'unavailable';
  /**
   * The file is plainly unusable: it does not open, is blank, black, silent or
   * frozen from start to end, or a voice misses words of its script. A finished
   * video is also unusable without one of its shots, its sound or its captions.
   */
  isBroken?: true;
  checks: GenerationJudgeCheck[];
  checkedAt: string;
}

/**
 * Evidence, not a gate: a take that does not match the script is held for
 * review, never regenerated, and a check that could not run never fails the
 * generation.
 */
export type GenerationAdDialogueReceipt =
  | {
      status: 'pending';
      /** The script as submitted, kept so the take can be compared once it completes. */
      script: string;
    }
  | {
      status: 'matched' | 'needs_review';
      script: string;
      checkedAt: string;
      /** Share of script words the speech differs on, 0 to 1. */
      wordErrorRate: number;
      /** The most the take may differ before it is held for review. */
      maxWordErrorRate: number;
      expectedWordCount: number;
      /** Spoken words the script does not have. */
      added: string[];
      /** Script words that were not spoken. */
      removed: string[];
      /** Script words replaced by another spoken word. */
      changed: Array<{ expected: string; actual: string }>;
    }
  | {
      status: 'not_checked';
      script: string;
      /** Why the speech could not be compared, for example `transcription_unavailable`. */
      reasonCode: string;
    };

export interface GenerationBrandPaletteColor {
  id: string;
  hex: string;
  /** Where the brand uses the colour, in the brand's words. */
  usage?: string;
  isRequired: boolean;
  /** Share of the output's opaque pixels close to this colour, 0 to 1. */
  coverage: number;
  result: 'found' | 'absent';
}

/** A palette result is evidence on the receipt: a miss never stops a generation. */
export type GenerationBrandPaletteReceipt =
  | { status: 'measured'; colors: GenerationBrandPaletteColor[] }
  | {
      status: 'not_measured';
      /** Why the pixels could not be measured, for example `visual_composite_unproven`. */
      reasonCode: string;
    };

export interface GenerationBrandReferencesReceipt {
  attachedAssetIds: string[];
  /** The brand had references but the model accepts none. */
  skippedReason?: 'model_accepts_no_references';
}

/** Safe projection from persisted receipt JSON, including historical receipts. */
export function isGenerationEnhancementFailed(receipt: unknown): boolean {
  return (
    typeof receipt === 'object' &&
    receipt !== null &&
    'isEnhancementFailed' in receipt &&
    receipt.isEnhancementFailed === true
  );
}

/** Generation results retain this signal even when prompt details are withheld. */
export interface GenerationEnhancementStatus {
  isEnhancementFailed?: boolean;
}
