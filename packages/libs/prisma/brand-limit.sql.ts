import { Prisma } from '@genfeedai/prisma';
import { getBrandLimit } from './brand-limit.context';

/**
 * The limit as a raw SQL condition on a brand column, for a statement that
 * filters for itself. Empty when the execution has no limit.
 */
export function brandLimitSql(column: string): Prisma.Sql {
  const brandIds = getBrandLimit();
  if (!brandIds) {
    return Prisma.empty;
  }
  const name = Prisma.raw(column);
  return Prisma.sql`AND (${name} IS NULL OR ${name} = ANY(${[...brandIds]}::text[]))`;
}

const ROW_LOCK =
  /^\s*SELECT\s+(?:"?\w+"?\.)?"?id"?\s+FROM\b(?![\s\S]*(?:\bSELECT\b|\bUNION\b|\bWITH\b|;))[\s\S]*\bFOR\s+(?:(?:NO\s+KEY\s+)?UPDATE|(?:KEY\s+)?SHARE)\b[\s\w]*$/i;

/**
 * A statement that only locks rows and hands back their ids. It reads no brand
 * data and changes none; whatever reads or writes the rows next is held to the
 * limit itself.
 */
export function isRowLock(statement: string): boolean {
  return ROW_LOCK.test(statement);
}
