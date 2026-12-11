import {
  computeOutcomeAdjustments,
  type ModelOutcomeTally,
  OUTCOME_MAX_BONUS,
  OUTCOME_MAX_PENALTY,
} from '@api/services/router/model-outcome-feedback.util';

function tally(overrides: Partial<ModelOutcomeTally>): ModelOutcomeTally {
  return { failed: 0, favorited: 0, rejected: 0, settled: 100, ...overrides };
}

describe('computeOutcomeAdjustments', () => {
  it('penalises a model that fails far more than its peers', () => {
    const adjustments = computeOutcomeAdjustments(
      new Map([
        ['steady-a', tally({ failed: 2 })],
        ['steady-b', tally({ failed: 3 })],
        ['flaky', tally({ failed: 40 })],
      ]),
    );

    expect(adjustments.get('flaky')).toBeLessThan(0);
    expect(adjustments.get('steady-a') ?? 0).toBeGreaterThanOrEqual(0);
  });

  it('counts a rejected output against a model', () => {
    const adjustments = computeOutcomeAdjustments(
      new Map([
        ['kept', tally({ rejected: 2 })],
        ['binned', tally({ rejected: 35 })],
      ]),
    );

    expect(adjustments.get('binned')).toBeLessThan(0);
  });

  it('rewards favorites, but less than it punishes failure', () => {
    const adjustments = computeOutcomeAdjustments(
      new Map([
        ['loved', tally({ favorited: 60 })],
        ['plain', tally({ favorited: 2 })],
        ['broken', tally({ failed: 90 })],
      ]),
    );

    expect(adjustments.get('loved')).toBeGreaterThan(0);
    expect(Math.abs(adjustments.get('broken') ?? 0)).toBeGreaterThan(
      adjustments.get('loved') ?? 0,
    );
  });

  it('keeps every adjustment inside the nudge bounds', () => {
    const adjustments = computeOutcomeAdjustments(
      new Map([
        ['dead', tally({ failed: 100 })],
        ['great', tally({ favorited: 100 })],
        ['fine', tally({})],
      ]),
    );

    for (const value of adjustments.values()) {
      expect(value).toBeGreaterThanOrEqual(-OUTCOME_MAX_PENALTY);
      expect(value).toBeLessThanOrEqual(OUTCOME_MAX_BONUS);
    }
  });

  it('ignores a model with too few settled runs', () => {
    const adjustments = computeOutcomeAdjustments(
      new Map([
        ['new-and-failing', tally({ failed: 9, settled: 10 })],
        ['steady-a', tally({})],
        ['steady-b', tally({})],
      ]),
    );

    expect(adjustments.has('new-and-failing')).toBe(false);
  });

  it('has nothing to compare with when fewer than two models have enough runs', () => {
    expect(
      computeOutcomeAdjustments(new Map([['only', tally({ failed: 50 })]])),
    ).toEqual(new Map());
    expect(computeOutcomeAdjustments(new Map())).toEqual(new Map());
  });

  it('pulls a small sample toward the average', () => {
    const small = computeOutcomeAdjustments(
      new Map([
        ['a', tally({ failed: 10, settled: 20 })],
        ['b', tally({ failed: 1 })],
        ['c', tally({ failed: 1 })],
      ]),
    ).get('a');
    const large = computeOutcomeAdjustments(
      new Map([
        ['a', tally({ failed: 50, settled: 100 })],
        ['b', tally({ failed: 1 })],
        ['c', tally({ failed: 1 })],
      ]),
    ).get('a');

    expect(Math.abs(small ?? 0)).toBeLessThan(Math.abs(large ?? 0));
  });
});
