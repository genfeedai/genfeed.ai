import { uniqueViolationIndex } from '@api/shared/utils/unique-violation.util';

const NUMBERED_SLUG_PATTERN = /^(.*?)-(\d+)$/;

/**
 * Shared helpers for global-unique slug allocation with race-safe retries.
 * Used by brand and organization provisioning paths (#2178).
 */

export const MAX_SLUG_ALLOCATION_ATTEMPTS = 16;

const SLUG_INDEXES: ReadonlySet<string> = new Set([
  'brands_slug_key',
  'organizations_slug_key',
]);

export function isPrismaUniqueConstraintError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  return (error as { code?: unknown }).code === 'P2002';
}

/**
 * True when the write lost the race for a brand or organization slug. A
 * violation that names no index counts too, so the caller still retries
 * rather than leak a 500.
 */
export function isSlugUniqueConstraintError(error: unknown): boolean {
  if (!isPrismaUniqueConstraintError(error)) {
    return false;
  }
  const index = uniqueViolationIndex(error);
  return index === undefined || SLUG_INDEXES.has(index);
}

/**
 * Deterministic next candidate after a collision. Continue from an existing
 * allocator suffix instead of restarting at `-2`.
 * `acme`, attempt 1 → `acme-2`; `acme-17`, attempt 1 → `acme-18`.
 */
export function nextSlugCandidate(
  preferredSlug: string,
  attempt: number,
): string {
  const trimmed = preferredSlug.trim();
  if (attempt <= 0) {
    return trimmed;
  }
  const match = trimmed.match(NUMBERED_SLUG_PATTERN);
  if (match) {
    const [, prefix, suffix] = match;
    const numericSuffix = Number(suffix);
    if (prefix && numericSuffix >= 2) {
      return `${prefix}-${numericSuffix + attempt}`;
    }
  }
  return `${trimmed}-${attempt + 1}`;
}

/**
 * Strip a trailing numeric suffix so retries share one base
 * (`acme-3` → `acme`, `acme` → `acme`).
 */
export function slugAllocationBase(slug: string): string {
  const trimmed = slug.trim();
  const match = trimmed.match(NUMBERED_SLUG_PATTERN);
  if (!match) {
    return trimmed;
  }
  const [, prefix, suffix] = match;
  // Only peel when the suffix looks like our allocator counter (2+).
  if (!prefix || Number(suffix) < 2) {
    return trimmed;
  }
  return prefix;
}
