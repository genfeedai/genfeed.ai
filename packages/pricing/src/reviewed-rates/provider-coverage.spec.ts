import { readFileSync } from 'node:fs';
import {
  MODEL_PROVIDER_ASSOCIATIONS,
  UNIFIED_MODEL_CATALOG,
} from '@genfeedai/contracts/constants';
import { describe, expect, it } from 'vitest';
import { findReviewedRateSheetEntry } from './index';

const matrix = readFileSync(
  new URL('./provider-coverage.md', import.meta.url),
  'utf8',
);
const rows = matrix
  .split('\n')
  .filter((line) => line.startsWith('| `'))
  .map((line) => {
    const [, key, primary, alternatives, decision] = line
      .split('|')
      .map((cell) => cell.trim());
    return {
      key: key.slice(1, -1),
      primary,
      alternatives,
      routes: Array.from(decision.matchAll(/`([^`]+)`/g), (match) => match[1]),
      reason: decision.replace(/`[^`]+`/g, '').trim(),
    };
  });
const source = /\[[^\]]+ \$[\d.]+[^\]]*\]\(https:\/\/[^)]+\)/;
const active = UNIFIED_MODEL_CATALOG.filter((model) => model.isActive);

describe('active model provider coverage (offline)', () => {
  it('requires an explicit review for every activation, including single sellers', () => {
    expect(rows.map((row) => row.key).sort()).toEqual(
      active.map((model) => model.key).sort(),
    );
  });
  it.each(rows)(
    'preserves the reviewed routes or a written exclusion for $key',
    (row) => {
      const model = active.find((model) => model.key === row.key);
      expect(row.primary.startsWith(`[${model?.provider} `)).toBe(true);
      expect(row.primary).toMatch(
        /\[[^\]]+ (?:\$[\d.]+|variable by selected model)[^\]]*\]\(https:\/\/[^)]+\)/,
      );
      expect(row.reason).toMatch(/[A-Za-z]+(?:\s+\S+){4}/);
      if (row.alternatives !== '—' || row.routes.length)
        expect(row.alternatives).toMatch(source);
      const offers = MODEL_PROVIDER_ASSOCIATIONS.filter(
        (offer) => offer.modelKey === row.key,
      );
      expect(row.routes.sort()).toEqual(
        offers.map((offer) => offer.executionModelKey).sort(),
      );
      for (const offer of offers) {
        expect(offer.provider).not.toBe(model?.provider);
        expect(
          findReviewedRateSheetEntry(offer.provider, offer.endpoint)?.sourceUrl,
        ).toMatch(/^https:\/\//);
      }
    },
  );
});
