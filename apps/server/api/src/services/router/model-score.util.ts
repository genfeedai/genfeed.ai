import type { ModelDocument } from '@api/collections/models/schemas/model.schema';
import type {
  ModelSelectionOptions,
  PromptAnalysis,
} from '@api/services/router/interfaces/router.interfaces';
import { resolveModelStrengths } from '@api/services/router/model-strengths.util';
import type { OutcomeAdjustments } from '@api/services/router/routing-signals.service';
import { VideoLengthUnavailableException } from '@api/services/router/video-length-unavailable.exception';
import { ModelCategory } from '@genfeedai/contracts';
import {
  DEFAULT_AGENT_VIDEO_DURATION_SECONDS,
  getModelDurationLimits,
  getModelDurations,
  hasSpeech,
  narrowDurationsByResolution,
} from '@genfeedai/contracts/constants';
import type {
  AutoModelReason,
  GenerationAutoModelChoice,
} from '@genfeedai/contracts/interfaces';
import { getVideoResolutionsByModel } from '@genfeedai/helpers/media/video-resolution/video-resolution.helper';

/** The reasons that carry points; the rest describe how the ranking ended. */
type ScoredReason = Exclude<AutoModelReason, 'only_available' | 'tie'>;

interface ModelScore {
  total: number;
  parts: Partial<Record<ScoredReason, number>>;
}

export interface RankedModel {
  model: ModelDocument;
  score: ModelScore;
}

const MAX_REASONS = 3;
const MAX_STRENGTHS = 3;

const QUALITY_TIER_SCORES: Readonly<Record<string, number>> = {
  high: 10,
  standard: 5,
  ultra: 15,
};

const QUALITY_INDICATOR_SCORES: Readonly<Record<string, number>> = {
  high: 15,
  ultra: 25,
};

const STYLE_CAPABILITY_SCORES: Readonly<Record<string, number>> = {
  artistic: 15,
  creative: 15,
  stylized: 20,
};

/** Bonus when a prompt-fit classifier names a strength the model has. */
const FIT_STRENGTH_SCORE = 20;

/** Bonus when a keyword guess names a strength the model has. */
const KEYWORD_STRENGTH_SCORE = 10;

/** The first known positive price on a registry row. */
export function readNumericCost(model: ModelDocument): number | null {
  const candidates: unknown[] = [
    model.costPerUnit,
    model.minCost,
    model.providerCostUsd,
    model.cost,
  ];

  for (const value of candidates) {
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
      return value;
    }
    if (typeof value === 'string' && value.trim() !== '') {
      const parsed = Number(value);
      if (Number.isFinite(parsed) && parsed > 0) {
        return parsed;
      }
    }
  }

  return null;
}

/**
 * Cost priority: prefer low tiers, then fall back to numeric provider/list
 * cost so registries with null costTier (common before re-seed) still pick
 * the cheaper eligible Recommended row. Legacy models stay outside Auto.
 */
function scoreCostPriority(model: ModelDocument): number {
  if (model.costTier === 'low') {
    return 50;
  }
  if (model.costTier === 'medium') {
    return 25;
  }
  if (model.costTier === 'high') {
    return 5;
  }

  const unitCost = readNumericCost(model);
  if (unitCost === null) {
    return 0;
  }

  // Cheaper → higher. Map typical image prices ($0.001–$0.50) into ~55–10.
  // log10 keeps extremes from collapsing the rank table.
  const scaled = 55 - Math.log10(unitCost * 1000 + 1) * 18;
  return Math.max(0, Math.min(55, scaled));
}

function scorePriority(model: ModelDocument, prioritize: string): number {
  if (prioritize === 'speed' && model.speedTier === 'fast') {
    return 50;
  }
  if (prioritize === 'cost') {
    return scoreCostPriority(model);
  }
  if (prioritize === 'quality' && model.qualityTier === 'ultra') {
    return 50;
  }
  if (prioritize === 'quality' && model.qualityTier === 'high') {
    return 30;
  }
  return 0;
}

function scoreQualityTier(model: ModelDocument, prioritize: string): number {
  // Quality already scored ultra/high in scorePriority. Balanced is the
  // category default — quality labels must not override isDefault.
  if (
    prioritize === 'quality' ||
    prioritize === 'balanced' ||
    !model.qualityTier
  ) {
    return 0;
  }
  return QUALITY_TIER_SCORES[model.qualityTier] || 0;
}

function scoreAnalysisMatch(
  model: ModelDocument,
  analysis: PromptAnalysis,
): number {
  let score = 0;

  if (analysis.hasSpeedIndicators && model.speedTier === 'fast') {
    score += 25;
  }

  if (analysis.hasQualityIndicators && model.qualityTier) {
    score += QUALITY_INDICATOR_SCORES[model.qualityTier] || 0;
  }

  if (analysis.hasSpecificStyle && model.capabilities) {
    for (const capability of model.capabilities) {
      score += STYLE_CAPABILITY_SCORES[capability] || 0;
    }
  }

  return score;
}

function scoreComplexity(
  model: ModelDocument,
  analysis: PromptAnalysis,
): number {
  if (analysis.complexity === 'complex') {
    if (model.qualityTier === 'ultra' || model.qualityTier === 'high') {
      return 10;
    }
  }
  // A short prompt is not a request for a faster, weaker model.
  return 0;
}

/**
 * What the prompt asks for against what the model is strong at. A strength
 * the classifier named counts double a keyword guess: it read the whole
 * prompt rather than matching words in it.
 */
function scoreKeywordMatch(
  model: ModelDocument,
  analysis: PromptAnalysis,
): number {
  const strengths = resolveModelStrengths(model);
  const featureScore = analysis.fit
    ? FIT_STRENGTH_SCORE
    : KEYWORD_STRENGTH_SCORE;
  let score = 0;

  for (const feature of analysis.detectedFeatures) {
    if (strengths.includes(feature)) {
      score += featureScore;
    }
  }

  for (const keyword of analysis.keywords) {
    if (strengths.includes(keyword)) {
      score += 5;
    }
  }

  return score;
}

function scoreDimensions(
  model: ModelDocument,
  options: ModelSelectionOptions,
): number {
  if (!options.dimensions?.width || !model.maxDimensions) {
    return 0;
  }

  let score = 0;
  const requestedWidth = options.dimensions.width;
  const maxWidth = model.maxDimensions.width;

  if (requestedWidth <= maxWidth) {
    score += 5;
  } else {
    score -= 20; // Penalize if model can't handle requested dimensions
  }

  // Large dimension bonus
  if (requestedWidth > 2000 && maxWidth >= 4096) {
    score += 15;
  }

  return score;
}

export function canSpeak(model: ModelDocument): boolean {
  return model.hasSpeech ?? hasSpeech(model.key);
}

function scoreSpeech(
  model: ModelDocument,
  options: ModelSelectionOptions,
): number {
  if (!options.speech) {
    return 0;
  }
  return canSpeak(model) ? 100 : -1000;
}

function scoreModelFlags(
  model: ModelDocument,
  defaultModelKey: string | undefined,
): number {
  let score = 0;
  if (defaultModelKey ? model.key === defaultModelKey : model.isDefault) {
    score += 5;
  }
  if (model.isHighlighted) {
    score += 3;
  }
  return score;
}

function scoreParts(
  model: ModelDocument,
  analysis: PromptAnalysis,
  options: ModelSelectionOptions,
  outcomes: OutcomeAdjustments,
  defaultModelKey: string | undefined,
): ModelScore['parts'] {
  const { prioritize = 'balanced' } = options;
  const priority = scorePriority(model, prioritize);

  // Image Fastest/Lowest Cost must not be overturned by prompt, quality or
  // default bonuses. Keep the existing priority tiers and numeric cost fallback.
  if (
    options.category === ModelCategory.IMAGE &&
    (prioritize === 'speed' || prioritize === 'cost')
  ) {
    return { priority };
  }

  return {
    // Default/highlighted badges must not override Lowest Cost — those flags
    // currently mark quality-biased platform defaults (e.g. nano-banana), not
    // the cheapest row.
    default:
      prioritize === 'cost' ? 0 : scoreModelFlags(model, defaultModelKey),
    past_results: outcomes.get(String(model.key)) ?? 0,
    priority,
    prompt_strength: scoreKeywordMatch(model, analysis),
    prompt_style:
      scoreAnalysisMatch(model, analysis) + scoreComplexity(model, analysis),
    quality_tier: scoreQualityTier(model, prioritize),
    request_fit: scoreDimensions(model, options) + scoreSpeech(model, options),
  };
}

/** A model with no resolution table renders one size and takes no choice. */
export function hasResolution(
  model: ModelDocument,
  resolution: string,
): boolean {
  return getVideoResolutionsByModel(model.key).some(
    ({ value }) => value.toLowerCase() === resolution.toLowerCase(),
  );
}

export function getLongestDuration(
  model: ModelDocument,
  resolution: string | undefined,
): number | null {
  const durations = narrowDurationsByResolution(
    model.durations?.length ? model.durations : getModelDurations(model.key),
    getModelDurationLimits(model.key),
    resolution,
  );
  return durations.length > 0 ? Math.max(...durations) : null;
}

/**
 * The video models that can run the requested resolution and length together.
 * A resolution no model offers is ignored here and refused at pricing.
 *
 * A length none of them reaches is refused, so nobody pays for a clip shorter
 * than they asked for. Up to the length the agent fills in when nobody named
 * one, the models that get closest are offered instead: a request that left the
 * length open must still run in a workspace that only has short models.
 */
export function restrictToVideoSettings(
  models: ModelDocument[],
  options: ModelSelectionOptions,
): ModelDocument[] {
  const { category, duration, resolution } = options;
  if (category !== ModelCategory.VIDEO || models.length === 0) return models;

  const matching = resolution
    ? models.filter((model) => hasResolution(model, resolution))
    : models;
  const offered = matching.length > 0 ? matching : models;
  if (!duration) return offered;

  const longest = offered.map(
    (model) =>
      getLongestDuration(model, resolution) ?? Number.POSITIVE_INFINITY,
  );
  const reachable = Math.max(...longest);
  if (duration > reachable && duration > DEFAULT_AGENT_VIDEO_DURATION_SECONDS) {
    throw new VideoLengthUnavailableException(duration, reachable);
  }
  const required = Math.min(duration, reachable);
  return offered.filter((_, index) => longest[index] >= required);
}

/**
 * Every eligible model with its score, best first. `preferredDefaultKey` takes
 * the place of the catalogue's default when it is one of the models.
 */
export function rankModels(
  models: readonly ModelDocument[],
  analysis: PromptAnalysis,
  options: ModelSelectionOptions,
  outcomes: OutcomeAdjustments,
  preferredDefaultKey?: string,
): RankedModel[] {
  const defaultModelKey = models.find(
    ({ key }) => key === preferredDefaultKey,
  )?.key;
  return models
    .map((model) => {
      const parts = scoreParts(
        model,
        analysis,
        options,
        outcomes,
        defaultModelKey,
      );
      const total = Object.values(parts).reduce((sum, part) => sum + part, 0);
      return { model, score: { parts, total } };
    })
    .sort((a, b) => b.score.total - a.score.total);
}

/**
 * Why the first model won, read from the score itself: only the parts where it
 * beat the runner-up count, largest lead first.
 */
export function explainModelChoice(
  chosen: RankedModel,
  runnerUp: RankedModel | undefined,
  analysis: PromptAnalysis,
  options: ModelSelectionOptions,
): GenerationAutoModelChoice {
  const { prioritize = 'balanced' } = options;
  if (!runnerUp) {
    return { prioritize, reasons: ['only_available'] };
  }
  if (chosen.score.total === runnerUp.score.total) {
    return { prioritize, reasons: ['tie'] };
  }

  const leadOf = (reason: ScoredReason): number =>
    (chosen.score.parts[reason] ?? 0) - (runnerUp.score.parts[reason] ?? 0);
  const reasons = (Object.keys(chosen.score.parts) as ScoredReason[])
    .filter((reason) => leadOf(reason) > 0)
    .sort((a, b) => leadOf(b) - leadOf(a))
    .slice(0, MAX_REASONS);
  if (!reasons.includes('prompt_strength')) {
    return { prioritize, reasons };
  }

  const chosenStrengths = resolveModelStrengths(chosen.model);
  const runnerUpStrengths = resolveModelStrengths(runnerUp.model);
  const strengths = [
    ...new Set([...analysis.detectedFeatures, ...analysis.keywords]),
  ]
    .filter(
      (strength) =>
        chosenStrengths.includes(strength) &&
        !runnerUpStrengths.includes(strength),
    )
    .slice(0, MAX_STRENGTHS);
  return { prioritize, reasons, strengths };
}
