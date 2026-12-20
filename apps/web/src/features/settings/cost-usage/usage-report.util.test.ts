import { describe, expect, it } from 'vitest';
import {
  buildUsageRowsCsv,
  usageDailySeries,
  usageModelLabel,
  usageSharePercent,
} from './usage-report.util';

describe('usage report presentation', () => {
  it('removes routing namespaces from model labels', () => {
    expect(usageModelLabel('replicate/black-forest-labs/flux-schnell')).toBe(
      'flux-schnell',
    );
    expect(usageModelLabel(null)).toBe('—');
  });
  it('fills missing days and shows each day as a share of the period', () => {
    const day = (
      date: string,
      creditsUsed: number,
      generationCount: number,
    ) => ({
      byokCount: 0,
      creditsUsed,
      date,
      generationCount,
      providerCostMicros: 500000,
      providerCostUsd: 0.5,
    });

    expect(
      usageDailySeries(
        [day('2026-09-02', 3, 2), day('2026-09-03', 1, 1)],
        '2026-09-01T12:00:00Z',
        '2026-09-03T12:00:00Z',
      ),
    ).toEqual([
      { date: '2026-09-01', generationCount: 0, usageShare: 0 },
      { date: '2026-09-02', generationCount: 2, usageShare: 75 },
      { date: '2026-09-03', generationCount: 1, usageShare: 25 },
    ]);
  });
  it('rounds a share to one decimal and reads no usage as zero', () => {
    expect(usageSharePercent(1, 3)).toBe(33.3);
    expect(usageSharePercent(0, 0)).toBe(0);
  });
  it('escapes exported text while preserving numeric credits', () => {
    expect(
      buildUsageRowsCsv([
        [' =SUM(1,1)', -2.5],
        ['quoted "label"', 0],
      ]),
    ).toBe('"\' =SUM(1,1)","-2.5"\r\n"quoted ""label""","0"');
  });
});
