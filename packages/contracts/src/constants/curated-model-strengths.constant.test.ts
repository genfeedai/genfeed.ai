import { describe, expect, it } from 'vitest';
import { ModelCategory } from '..';
import { CURATED_MODEL_STRENGTHS } from './curated-model-strengths.constant';
import { UNIFIED_MODEL_CATALOG } from './model-catalog.constant';
import { isModelStrength } from './model-strengths.constant';

const byKey = new Map(UNIFIED_MODEL_CATALOG.map((entry) => [entry.key, entry]));

describe('CURATED_MODEL_STRENGTHS', () => {
  it('names only strengths in the router vocabulary', () => {
    for (const strengths of Object.values(CURATED_MODEL_STRENGTHS)) {
      expect(strengths.length).toBeGreaterThan(0);
      expect(strengths.every(isModelStrength)).toBe(true);
    }
  });

  it('names only active curated image and video rows', () => {
    for (const key of Object.keys(CURATED_MODEL_STRENGTHS)) {
      const entry = byKey.get(key);

      expect(entry?.isActive, key).toBe(true);
      expect([ModelCategory.IMAGE, ModelCategory.VIDEO], key).toContain(
        entry?.category,
      );
    }
  });

  it('seeds each listed strength on its catalog row', () => {
    for (const [key, strengths] of Object.entries(CURATED_MODEL_STRENGTHS)) {
      expect(byKey.get(key)?.recommendedFor).toEqual(strengths);
    }
  });
});
