import { withGenerationCompletedAt } from '@api/collections/ingredients/utils/generation-completion-stamp.util';
import { IngredientStatus } from '@genfeedai/contracts';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-29T12:00:00.000Z');
const STATUSES = Object.values(IngredientStatus);

describe('withGenerationCompletedAt', () => {
  it('stamps exactly the edges out of PROCESSING into a usable result', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...STATUSES),
        fc.constantFrom(...STATUSES),
        (from, to) => {
          const stamped = withGenerationCompletedAt({ status: to }, from, NOW);
          const isEdge =
            from === IngredientStatus.PROCESSING &&
            (to === IngredientStatus.GENERATED ||
              to === IngredientStatus.UPLOADED);

          expect(Object.hasOwn(stamped, 'generationCompletedAt')).toBe(isEdge);
        },
      ),
    );
  });

  it('keeps a time the caller supplied and never mutates its input', () => {
    const supplied = new Date('2026-11-29T11:00:00.000Z');
    const data = {
      generationCompletedAt: supplied,
      status: IngredientStatus.GENERATED,
    };

    expect(
      withGenerationCompletedAt(data, IngredientStatus.PROCESSING, NOW),
    ).toBe(data);

    const plain = { status: IngredientStatus.GENERATED };
    withGenerationCompletedAt(plain, IngredientStatus.PROCESSING, NOW);
    expect(plain).toEqual({ status: IngredientStatus.GENERATED });
  });

  it('leaves a write with no status alone', () => {
    const data = { label: 'x' };

    expect(
      withGenerationCompletedAt(data, IngredientStatus.PROCESSING, NOW),
    ).toBe(data);
  });
});
