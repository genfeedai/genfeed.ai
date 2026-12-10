import { describe, expect, it } from 'vitest';
import {
  HEYGEN_POLL_DELAY_MS,
  HEYGEN_POLL_MAX_ATTEMPTS,
} from './heygen-poll-job.interface';
import {
  HIGGSFIELD_POLL_DELAY_MS,
  HIGGSFIELD_POLL_MAX_ATTEMPTS,
} from './higgsfield-poll-job.interface';
import {
  computeTotalPollWindowMs,
  getProgressivePollDelayMs,
  PROGRESSIVE_POLL_DELAY_CURVE_MS,
} from './progressive-poll-delay';
import { PROVIDER_MODEL_FETCH_TASK } from './provider-model-fetch-job.interface';
import {
  REPLICATE_POLL_DELAY_MS,
  REPLICATE_POLL_MAX_ATTEMPTS,
} from './replicate-poll-job.interface';

describe('job-data constants', () => {
  it('keeps the provider model fetch task name, which the API and workers share over Redis', () => {
    expect(PROVIDER_MODEL_FETCH_TASK).toBe('provider-model-fetch');
  });

  it('steps polling delays from fast initial probes to the 15s steady-state cadence', () => {
    expect(PROGRESSIVE_POLL_DELAY_CURVE_MS).toEqual([
      3_000, 5_000, 10_000, 15_000,
    ]);
    expect(getProgressivePollDelayMs(1)).toBe(3_000);
    expect(getProgressivePollDelayMs(2)).toBe(5_000);
    expect(getProgressivePollDelayMs(3)).toBe(10_000);
    expect(getProgressivePollDelayMs(4)).toBe(15_000);
    expect(getProgressivePollDelayMs(20)).toBe(15_000);
    expect(getProgressivePollDelayMs(0)).toBe(3_000);
  });

  it('preserves polling ceilings for heygen (10m) and replicate (20m) under the progressive curve', () => {
    expect(HEYGEN_POLL_DELAY_MS).toBe(15_000);
    expect(REPLICATE_POLL_DELAY_MS).toBe(15_000);
    expect(
      computeTotalPollWindowMs(HEYGEN_POLL_MAX_ATTEMPTS),
    ).toBeGreaterThanOrEqual(600_000);
    expect(
      computeTotalPollWindowMs(REPLICATE_POLL_MAX_ATTEMPTS),
    ).toBeGreaterThanOrEqual(1_200_000);
  });

  it('preserves the 15-minute higgsfield-poll ceiling under the progressive curve', () => {
    expect(HIGGSFIELD_POLL_DELAY_MS).toBe(15_000);
    expect(
      computeTotalPollWindowMs(HIGGSFIELD_POLL_MAX_ATTEMPTS),
    ).toBeGreaterThanOrEqual(900_000);
  });
});
