/**
 * Test double for a Prisma `findMany`: applies only the parts of a `where` that
 * decide whether a row is on YouTube (its platform, its channel, its post, and
 * `AND`/`OR` of those) to in-memory rows, so a spec can assert which rows an
 * outside caller still gets rather than how the query is spelled.
 */
interface PlatformRow {
  credential?: PlatformRow | null;
  credentialId?: string | null;
  platform?: string | null;
  post?: PlatformRow | null;
  postId?: string | null;
}

type PlatformClause =
  | string
  | null
  | { not?: string; notIn?: string[]; equals?: string };

interface PlatformWhere {
  AND?: PlatformWhere[];
  OR?: PlatformWhere[];
  credential?: { is: PlatformWhere };
  credentialId?: PlatformClause;
  platform?: PlatformClause;
  post?: { is: PlatformWhere };
  postId?: PlatformClause;
}

function matchesClause(
  value: string | null | undefined,
  clause: PlatformClause | undefined,
): boolean {
  if (clause === undefined) return true;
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

/** A row that leaves the id out says nothing about it; `null` is no relation. */
function matchesId(
  id: string | null | undefined,
  clause: PlatformClause | undefined,
): boolean {
  return id === undefined || matchesClause(id, clause);
}

function matchesRelation(
  row: PlatformRow | null | undefined,
  relation: { is: PlatformWhere } | undefined,
): boolean {
  if (!relation || row === undefined) return true;
  return row !== null && matchesWhere(row, relation.is);
}

function matchesWhere(row: PlatformRow, where: PlatformWhere): boolean {
  return (
    matchesClause(row.platform, where.platform) &&
    matchesId(row.credentialId, where.credentialId) &&
    matchesId(row.postId, where.postId) &&
    matchesRelation(row.credential, where.credential) &&
    matchesRelation(row.post, where.post) &&
    (where.AND ?? []).every((part) => matchesWhere(row, part)) &&
    (!where.OR || where.OR.some((part) => matchesWhere(row, part)))
  );
}

export function rowsMatchingPlatformWhere<T extends PlatformRow>(
  rows: readonly T[],
  where: PlatformWhere | undefined,
): T[] {
  return rows.filter((row) => matchesWhere(row, where ?? {}));
}
