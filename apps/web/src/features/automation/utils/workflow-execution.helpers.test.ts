import type { IWorkflowExecution } from '@genfeedai/contracts/interfaces';
import { describe, expect, it } from 'vitest';
import {
  formatExecutionDuration,
  getExecutionCredits,
  getExecutionDurationMs,
} from './workflow-execution.helpers';

function makeExecution(
  overrides: Partial<IWorkflowExecution> = {},
): IWorkflowExecution {
  return {
    id: 'exec-1',
    status: 'COMPLETED',
    ...overrides,
  } as IWorkflowExecution;
}

describe('getExecutionCredits', () => {
  it('prefers actual credits from accounting', () => {
    expect(
      getExecutionCredits(
        makeExecution({
          accounting: {
            actualCredits: 12,
            estimatedCredits: 20,
            knownActualCredits: 0,
          } as IWorkflowExecution['accounting'],
          creditsUsed: 3,
        }),
      ),
    ).toEqual({ isEstimate: false, value: 12 });
  });

  it('falls back to creditsUsed without accounting', () => {
    expect(getExecutionCredits(makeExecution({ creditsUsed: 7 }))).toEqual({
      isEstimate: false,
      value: 7,
    });
  });

  it('treats a missing creditsUsed as zero instead of crashing the row', () => {
    // `creditsUsed` is optional on IWorkflowExecution, so this is a shape the
    // API can really return, not a cast-only branch.
    const credits = getExecutionCredits(
      makeExecution({ creditsUsed: undefined }),
    );

    expect(credits).toEqual({ isEstimate: false, value: 0 });
    expect(credits.value.toLocaleString()).toBe('0');
  });
});

describe('formatExecutionDuration', () => {
  it.each([
    [112, '112ms'],
    [65_000, '1m 5s'],
    [3_900_000, '1h 5m'],
    [3952 * 60_000, '2d 17h'],
  ])('formats %s ms as %s', (ms, expected) => {
    expect(formatExecutionDuration(ms)).toBe(expected);
  });
});

describe('getExecutionDurationMs', () => {
  it('starts at the first step when the stored start covers only the last continuation', () => {
    expect(
      getExecutionDurationMs(
        makeExecution({
          completedAt: '2026-08-19T09:10:00.112Z',
          durationMs: 112,
          nodeResults: [
            { startedAt: '2026-08-19T09:00:00.112Z' },
          ] as IWorkflowExecution['nodeResults'],
          startedAt: '2026-08-19T09:10:00.000Z',
        }),
      ),
    ).toBe(600_000);
  });

  it('keeps the stored duration when the run has no timestamps', () => {
    expect(getExecutionDurationMs(makeExecution({ durationMs: 4200 }))).toBe(
      4200,
    );
  });
});
