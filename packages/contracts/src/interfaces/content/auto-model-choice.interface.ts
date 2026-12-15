/**
 * Why Auto ranked one model above the next best one. Each code names a part of
 * the score where the chosen model was ahead, so a reason never claims an
 * advantage that did not decide the pick.
 */
export const AUTO_MODEL_REASONS = [
  /** The chosen speed, quality or cost priority. */
  'priority',
  /** Strengths the prompt asks for that the next best model lacks. */
  'prompt_strength',
  /** Speed, quality, style or detail the prompt wording calls for. */
  'prompt_style',
  'quality_tier',
  /** Requested size, length or speech. */
  'request_fit',
  /** How recent outputs of the model turned out, across the platform. */
  'past_results',
  /** The platform default or a highlighted model. */
  'default',
  /** No other model could run the request. */
  'only_available',
  /** The next best model scored the same. */
  'tie',
] as const;

export type AutoModelReason = (typeof AUTO_MODEL_REASONS)[number];

export type AutoModelPriority = 'balanced' | 'quality' | 'speed' | 'cost';

/** What decided an Auto pick, strongest reason first. */
export interface GenerationAutoModelChoice {
  prioritize: AutoModelPriority;
  reasons: AutoModelReason[];
  /** Set with `prompt_strength`: what the chosen model is strong at. */
  strengths?: string[];
}

const PRIORITY_TEXT: Readonly<Record<AutoModelPriority, string>> = {
  balanced: 'best fit for a balanced result',
  cost: 'best fit for lowest cost',
  quality: 'best fit for highest quality',
  speed: 'best fit for fastest speed',
};

const REASON_TEXT: Readonly<
  Record<Exclude<AutoModelReason, 'priority' | 'prompt_strength'>, string>
> = {
  default: 'recommended by default',
  only_available: 'the only model available for this request',
  past_results: 'better recent results',
  prompt_style: 'suits the style and detail of the prompt',
  quality_tier: 'higher quality tier',
  request_fit: 'fits the requested size, length or speech',
  tie: 'level with the next best model',
};

/** The choice in plain English, for API and text-only clients. */
export function describeAutoModelChoice(
  choice: GenerationAutoModelChoice,
): string {
  return choice.reasons
    .map((reason) => {
      if (reason === 'priority') return PRIORITY_TEXT[choice.prioritize];
      if (reason === 'prompt_strength') {
        return choice.strengths?.length
          ? `strong at ${choice.strengths.join(', ')}`
          : 'strong at what the prompt asks for';
      }
      return REASON_TEXT[reason];
    })
    .join('; ');
}

const PRIORITIES: ReadonlySet<unknown> = new Set(Object.keys(PRIORITY_TEXT));
const REASONS: ReadonlySet<unknown> = new Set(AUTO_MODEL_REASONS);

/** Reads a choice back from stored receipt JSON; unknown reasons are dropped. */
export function readAutoModelChoice(
  value: unknown,
): GenerationAutoModelChoice | undefined {
  if (
    typeof value !== 'object' ||
    value === null ||
    !('prioritize' in value) ||
    !PRIORITIES.has(value.prioritize) ||
    !('reasons' in value) ||
    !Array.isArray(value.reasons)
  ) {
    return undefined;
  }
  const reasons = value.reasons.filter((reason): reason is AutoModelReason =>
    REASONS.has(reason),
  );
  if (reasons.length === 0) return undefined;
  const strengths =
    'strengths' in value && Array.isArray(value.strengths)
      ? value.strengths.filter(
          (strength): strength is string => typeof strength === 'string',
        )
      : [];
  return {
    prioritize: value.prioritize as AutoModelPriority,
    reasons,
    ...(strengths.length > 0 ? { strengths } : {}),
  };
}
