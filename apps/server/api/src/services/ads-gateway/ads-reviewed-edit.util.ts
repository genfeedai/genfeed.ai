import type {
  AdsReviewedValues,
  AdsUpdateResult,
  UpdateAdSetInput,
} from '@genfeedai/contracts/interfaces';
import { ConflictException } from '@nestjs/common';

const REVIEWED_FIELDS = [
  'name',
  'dailyBudget',
  'lifetimeBudget',
  'endTime',
] as const satisfies readonly (keyof AdsReviewedValues)[];

type ReviewedField = (typeof REVIEWED_FIELDS)[number];

/** Platforms write one date in several ways, and budgets as whole small units. */
function comparable(
  field: ReviewedField,
  value: string | number | null | undefined,
): string | number | null {
  if (value === undefined || value === null) return null;
  if (field === 'endTime') return new Date(value).getTime();
  return typeof value === 'number' ? Math.round(value * 1_000_000) : value;
}

/**
 * Compares an edit with what the ad platform holds now. True when every edited
 * value is already there, so an earlier save whose answer was lost needs no
 * second write. Throws when a field is neither as reviewed nor as edited.
 */
export function isReviewedEditSaved(
  current: AdsReviewedValues,
  input: UpdateAdSetInput,
): boolean {
  const { expected } = input;
  if (!expected) return false;
  const pending = REVIEWED_FIELDS.filter(
    (field) =>
      input[field] !== undefined &&
      comparable(field, current[field]) !== comparable(field, input[field]),
  );
  const changed = pending.filter(
    (field) =>
      expected[field] !== undefined &&
      comparable(field, current[field]) !== comparable(field, expected[field]),
  );
  if (changed.length > 0)
    throw new ConflictException(
      `Changed on the ad platform since you reviewed it: ${changed.join(', ')}. Nothing was saved. Check the current value, then save again.`,
    );
  return pending.length === 0 && input.status === undefined;
}

export function savedUpdate<TEntity, TChanges>(
  id: string,
  applied: TChanges,
  record: TEntity | null,
): AdsUpdateResult<TEntity, TChanges> {
  return { id, applied, record };
}
