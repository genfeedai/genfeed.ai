/**
 * Test double for a Prisma `findMany`: applies only the `platform` part of a
 * `where` (equals, `not`, `notIn`, and an `OR` of those) to in-memory rows, so a spec can
 * assert which rows an outside caller still gets rather than how the query is
 * spelled.
 */
interface PlatformRow {
  platform?: string | null;
}

type PlatformClause =
  | string
  | null
  | { not?: string; notIn?: string[]; equals?: string };

interface PlatformWhere {
  platform?: PlatformClause;
  OR?: PlatformWhere[];
}

function matchesClause(
  value: string | null | undefined,
  clause: PlatformClause,
): boolean {
  if (clause === null) return value == null;
  if (typeof clause === 'string') return value === clause;
  if (clause.equals !== undefined) return value === clause.equals;
  // SQL semantics: `platform <> x` is never true for a NULL platform.
  if (clause.not !== undefined) return value != null && value !== clause.not;
  if (clause.notIn !== undefined) {
    return value != null && !clause.notIn.includes(value);
  }
  return true;
}

export function rowsMatchingPlatformWhere<T extends PlatformRow>(
  rows: readonly T[],
  where: PlatformWhere | undefined,
): T[] {
  return rows.filter((row) => {
    if (where?.platform !== undefined) {
      if (!matchesClause(row.platform, where.platform)) return false;
    }
    if (where?.OR !== undefined) {
      return where.OR.some((branch) =>
        branch.platform === undefined
          ? true
          : matchesClause(row.platform, branch.platform),
      );
    }
    return true;
  });
}
