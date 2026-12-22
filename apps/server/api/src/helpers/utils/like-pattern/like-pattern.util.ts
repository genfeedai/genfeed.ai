const LIKE_WILDCARD_CHARS_PATTERN = /[\\%_]/g;

/**
 * The term with PostgreSQL `LIKE` wildcards escaped, so `%`, `_` and `\` match
 * themselves. Prisma's `contains`, `startsWith`, `endsWith`, `string_contains`
 * and case-insensitive `equals` pass the term into `LIKE` / `ILIKE` as-is
 * (verified on Prisma 7.10.1, #8846), so escape once here and nowhere else.
 */
export function escapeLikeWildcards(value: string): string {
  return value.replace(LIKE_WILDCARD_CHARS_PATTERN, '\\$&');
}

/**
 * Case-insensitive whole-value match for a Prisma `where`. Use it instead of a
 * bare `{ equals, mode: 'insensitive' }`, which reads `_` and `%` in the value
 * as wildcards. `in` with `mode: 'insensitive'` needs no escaping.
 */
export function equalsIgnoringCase(value: string): {
  equals: string;
  mode: 'insensitive';
} {
  return { equals: escapeLikeWildcards(value), mode: 'insensitive' };
}

/** Case-insensitive "contains" pattern for raw SQL, wildcards escaped. */
export function toContainsPattern(value: string): string {
  return `%${escapeLikeWildcards(value)}%`;
}
