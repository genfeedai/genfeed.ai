/** One model's settled runs over the feedback window. */
export interface ModelOutcomeTally {
  /** Kept as a favorite. */
  favorited: number;
  /** The provider run failed. */
  failed: number;
  /** The user rejected the output. */
  rejected: number;
  /** Runs that ended in an output or a failure. */
  settled: number;
}

/** A model needs this many settled runs before its outcomes move a score. */
const OUTCOME_MIN_SETTLED_RUNS = 20;

/**
 * How many runs of the category average a model's own rate is pulled toward.
 * A model with few runs stays near the average, whatever its luck so far.
 */
const OUTCOME_PRIOR_RUNS = 20;

/** Score points per full unit of difference from the category average. */
const OUTCOME_SUCCESS_WEIGHT = 80;
const OUTCOME_FAVORITE_WEIGHT = 20;

/**
 * A nudge, never a ban: a failing model loses at most this much and a model
 * that keeps delivering gains less, so quality, price and prompt fit still
 * decide the pick.
 */
export const OUTCOME_MAX_PENALTY = 20;
export const OUTCOME_MAX_BONUS = 8;

/** Rounded to this step so a handful of runs does not flip a close call. */
const OUTCOME_STEP = 2;

function isEligible(tally: ModelOutcomeTally): boolean {
  return tally.settled >= OUTCOME_MIN_SETTLED_RUNS;
}

/** Share of settled runs that delivered an output nobody rejected. */
function successRate(tally: ModelOutcomeTally): number {
  return tally.settled === 0
    ? 0
    : (tally.settled - tally.failed - tally.rejected) / tally.settled;
}

function delivered(tally: ModelOutcomeTally): number {
  return Math.max(0, tally.settled - tally.failed - tally.rejected);
}

function favoriteRate(tally: ModelOutcomeTally): number {
  const count = delivered(tally);
  return count === 0 ? 0 : Math.min(1, tally.favorited / count);
}

function pooledRate(
  tallies: readonly ModelOutcomeTally[],
  rate: (tally: ModelOutcomeTally) => number,
  weight: (tally: ModelOutcomeTally) => number,
): number {
  const total = tallies.reduce((sum, tally) => sum + weight(tally), 0);
  return total === 0
    ? 0
    : tallies.reduce((sum, tally) => sum + rate(tally) * weight(tally), 0) /
        total;
}

function smooth(value: number, runs: number, prior: number): number {
  return (
    (value * runs + prior * OUTCOME_PRIOR_RUNS) / (runs + OUTCOME_PRIOR_RUNS)
  );
}

/**
 * Score adjustment per model key from its outcomes, relative to the other
 * models of the category. Models under the run floor get none, and an empty
 * or one-model category gets none either: there is nothing to compare to.
 */
export function computeOutcomeAdjustments(
  tallies: ReadonlyMap<string, ModelOutcomeTally>,
): Map<string, number> {
  const adjustments = new Map<string, number>();
  const eligible = [...tallies.entries()].filter(([, tally]) =>
    isEligible(tally),
  );
  if (eligible.length < 2) {
    return adjustments;
  }

  const all = [...tallies.values()];
  const averageSuccess = pooledRate(all, successRate, (tally) => tally.settled);
  const averageFavorite = pooledRate(all, favoriteRate, delivered);

  for (const [key, tally] of eligible) {
    const success = smooth(successRate(tally), tally.settled, averageSuccess);
    const favorite = smooth(
      favoriteRate(tally),
      delivered(tally),
      averageFavorite,
    );
    const raw =
      (success - averageSuccess) * OUTCOME_SUCCESS_WEIGHT +
      (favorite - averageFavorite) * OUTCOME_FAVORITE_WEIGHT;
    const stepped = Math.round(raw / OUTCOME_STEP) * OUTCOME_STEP;
    const bounded = Math.max(
      -OUTCOME_MAX_PENALTY,
      Math.min(OUTCOME_MAX_BONUS, stepped),
    );
    if (bounded !== 0) {
      adjustments.set(key, bounded);
    }
  }
  return adjustments;
}
