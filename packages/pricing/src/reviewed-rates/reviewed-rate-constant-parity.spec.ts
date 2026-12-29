import { CURATED_MEDIA_MODELS } from '@genfeedai/contracts/constants';
import { describe, expect, it } from 'vitest';
import { findReviewedRateSheetEntry, UNPRICED_MODELS } from './index';

interface CuratedRateRow {
  endpoint?: string;
  key: string;
  provider: string;
  providerCostUsd?: number;
}

/**
 * Rows whose configured `providerCostUsd` sits below every reviewed rate for
 * the same unit. Each is a pricing decision, not a refactor: the constant is
 * not changed here, and the row leaves this list when the constant is deleted
 * or the rate is deliberately updated (#7991).
 */
const KNOWN_BELOW_REVIEWED_RATES: Readonly<Record<string, string>> = {
  'google/nano-banana-2':
    'Configured $0.039 is below the reviewed $0.067-$0.151 per output.',
  'google/nano-banana-pro':
    'Configured $0.134 is below the reviewed $0.15-$0.30 per output.',
};

/** Voice rows are configured per call but the reviewed rate is per character. */
const PER_CHARACTER_UNIT = 'character';

/**
 * Token-billed video: tokens are width x height x seconds x fps / 1024. Curated
 * rows are configured per second, so a token rate is compared as the price of
 * one 16:9 second at its resolution.
 */
const VIDEO_TOKEN_UNIT = 'video-token';
const PIXELS_16_9: Readonly<Record<string, number>> = {
  '480p': 864 * 496,
  '720p': 1280 * 720,
  '1080p': 1920 * 1080,
  '4k': 3840 * 2160,
};

function comparablePriceUsd(rate: {
  unit: string;
  unitPriceUsd: number;
  when?: Readonly<Record<string, unknown>>;
}): number {
  if (rate.unit !== VIDEO_TOKEN_UNIT) return rate.unitPriceUsd;
  const pixels = PIXELS_16_9[String(rate.when?.resolution)];
  const framesPerSecond = Number(rate.when?.framesPerSecond);
  if (!pixels || !framesPerSecond)
    throw new Error('A token rate needs a known resolution and frame rate');
  return (rate.unitPriceUsd * pixels * framesPerSecond) / 1024;
}

const rows = (CURATED_MEDIA_MODELS as readonly CuratedRateRow[]).filter(
  (row) => typeof row.providerCostUsd === 'number',
);

describe('curated provider rates against the reviewed rate sheet (#7991)', () => {
  it('prices every curated rate row from the sheet or lists it as unpriced', () => {
    const missing: string[] = [];
    for (const row of rows) {
      const endpoint = row.endpoint ?? row.key;
      if (findReviewedRateSheetEntry(row.provider, endpoint)) continue;
      // Replicate endpoints can carry a version hash after the model name.
      if (UNPRICED_MODELS[endpoint.split(':')[0]]) continue;
      missing.push(`${row.provider}:${endpoint}`);
    }
    expect(missing).toEqual([]);
  });

  it('keeps each configured rate inside the reviewed range for the same unit', () => {
    const outside: string[] = [];
    for (const row of rows) {
      const endpoint = row.endpoint ?? row.key;
      const entry = findReviewedRateSheetEntry(row.provider, endpoint);
      if (!entry || row.providerCostUsd === undefined) continue;
      const comparable = entry.rates.filter(
        (rate) => rate.unit !== PER_CHARACTER_UNIT,
      );
      if (comparable.length === 0) continue;
      const prices = comparable.map(comparablePriceUsd);
      const isInRange =
        row.providerCostUsd >= Math.min(...prices) - 1e-9 &&
        row.providerCostUsd <= Math.max(...prices) + 1e-9;
      if (!isInRange && !KNOWN_BELOW_REVIEWED_RATES[endpoint])
        outside.push(`${row.provider}:${endpoint} ${row.providerCostUsd}`);
    }
    expect(outside).toEqual([]);
  });

  it('shows Seedream 5.5 at the price of the size fal makes by default', () => {
    const endpoint = 'bytedance/seedream/v5.5/text-to-image';
    const row = rows.find((candidate) => candidate.endpoint === endpoint);
    const rate = findReviewedRateSheetEntry('fal', endpoint)?.rates.find(
      ({ when }) => when.resolution === '2K',
    );

    expect(rate?.unitPriceUsd).toBeGreaterThan(0);
    expect(row?.providerCostUsd).toBe(rate?.unitPriceUsd);
  });

  it('removes a known divergence from the list once the rate is back in range', () => {
    for (const endpoint of Object.keys(KNOWN_BELOW_REVIEWED_RATES)) {
      const row = rows.find(
        (candidate) => (candidate.endpoint ?? candidate.key) === endpoint,
      );
      const entry = findReviewedRateSheetEntry('replicate', endpoint);
      if (!row || !entry || row.providerCostUsd === undefined)
        throw new Error(`stale divergence entry ${endpoint}`);
      expect(row.providerCostUsd).toBeLessThan(
        Math.min(...entry.rates.map((rate) => rate.unitPriceUsd)),
      );
    }
  });
});
