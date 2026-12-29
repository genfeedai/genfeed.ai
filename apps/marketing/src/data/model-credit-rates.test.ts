import { describe, expect, it } from 'vitest';
import { creditRateLines, creditRateRange } from './model-credit-rates';

function print(creditsPerUnit: number, unit: string, when = {}) {
  const [line] = creditRateLines([{ creditsPerUnit, unit, when }]);
  return `${line.setting}: ${line.credits}/${line.unit}`;
}

describe('creditRateLines', () => {
  it('rounds one output up to what the job is charged', () => {
    expect(print(7.2, 'output', { resolution: '1k' })).toBe(
      '1k: 8 credits/output',
    );
    expect(print(0.3, 'output')).toBe('Standard: 2 credits/output');
  });

  it('keeps the fraction of a price per second, because the total is rounded', () => {
    expect(print(10.5, 'second', { audio: true, resolution: '720p' })).toBe(
      'audio: true · resolution: 720p: 10.5 credits/second',
    );
  });

  it('states a character price per 1,000', () => {
    expect(print(0.006, 'character')).toBe(
      'Standard: 6 credits/1,000 characters',
    );
  });
});

describe('creditRateRange', () => {
  it('compares only prices in the first unit', () => {
    const range = creditRateRange(
      creditRateLines([
        { creditsPerUnit: 12, unit: 'second', when: { resolution: '720p' } },
        { creditsPerUnit: 30, unit: 'second', when: { resolution: '1080p' } },
        { creditsPerUnit: 1, unit: 'output', when: {} },
      ]),
    );

    expect(range?.lowest.credits).toBe('12 credits');
    expect(range?.highest.credits).toBe('30 credits');
  });

  it('has no range without prices', () => {
    expect(creditRateRange([])).toBeNull();
  });
});
