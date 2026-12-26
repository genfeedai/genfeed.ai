import { Prisma } from '@genfeedai/prisma';
import {
  getBrandLimit,
  runHandledRawSql,
} from '@libs/prisma/brand-limit.context';
import { brandLimitSql } from '@libs/prisma/brand-limit.sql';
import type { PrismaService } from '@libs/prisma/prisma.service';
import { traced } from '@libs/tracing/traced';

export interface EvaluationIdFilter {
  contentId?: string;
  contentType?: string;
  ids?: readonly string[];
  isDeleted?: boolean;
  organizationId: string;
  updatedFrom?: Date;
  updatedTo?: Date;
}

/** Tables that can hold the content an evaluation is about. */
const CONTENT_TABLES = ['posts', 'articles', 'ingredients'] as const;

/**
 * An evaluation has no brand column. It belongs to the brand of the content it
 * is about, and its data names the brand it was made under.
 */
function insideBrandLimitSql(): Prisma.Sql {
  const brandIds = [...(getBrandLimit() ?? [])];
  const notOutside = CONTENT_TABLES.map(
    (table) => Prisma.sql`AND NOT EXISTS (
      SELECT 1 FROM ${Prisma.raw(`"${table}"`)} content
      WHERE content."id" = e."contentId"
        AND content."organizationId" = e."organizationId"
        AND content."brandId" <> ALL(${brandIds}::text[])
    )`,
  );
  return Prisma.sql`${brandLimitSql(`(e."data"->>'brandId')`)}
    ${Prisma.join(notOutside, '\n')}`;
}

function filterSql(filter: EvaluationIdFilter): Prisma.Sql {
  const conditions = [
    Prisma.sql`e."organizationId" = ${filter.organizationId}`,
    Prisma.sql`e."isDeleted" = ${filter.isDeleted ?? false}`,
  ];
  if (filter.contentType) {
    conditions.push(Prisma.sql`e."contentType" = ${filter.contentType}`);
  }
  if (filter.contentId) {
    conditions.push(Prisma.sql`e."contentId" = ${filter.contentId}`);
  }
  if (filter.ids) {
    conditions.push(Prisma.sql`e."id" = ANY(${[...filter.ids]}::text[])`);
  }
  if (filter.updatedFrom) {
    conditions.push(Prisma.sql`e."updatedAt" >= ${filter.updatedFrom}`);
  }
  if (filter.updatedTo) {
    conditions.push(Prisma.sql`e."updatedAt" <= ${filter.updatedTo}`);
  }
  return Prisma.sql`${Prisma.join(conditions, ' AND ')} ${insideBrandLimitSql()}`;
}

/** The evaluations inside the caller's brand limit. */
export const readEvaluationIdsInBrandLimit = traced(
  'readEvaluationIdsInBrandLimit',
  async (
    prisma: Pick<PrismaService, '$queryRaw'>,
    filter: EvaluationIdFilter,
  ): Promise<Set<string>> => {
    // sql-risk-audit: ignore raw-sql-review -- organizationId and isDeleted are always in the WHERE clause; evaluations have no relation to their content, so Prisma cannot filter on its brand.
    const rows = await runHandledRawSql('brand-filtered', () =>
      prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT e."id" FROM "evaluations" e WHERE ${filterSql(filter)}
      `),
    );
    return new Set(rows.map((row) => row.id));
  },
);

/** One page of them, newest first, with the number of all of them. */
export const readEvaluationPageInBrandLimit = traced(
  'readEvaluationPageInBrandLimit',
  async (
    prisma: Pick<PrismaService, '$queryRaw'>,
    filter: EvaluationIdFilter,
    page: { limit: number; offset: number },
  ): Promise<{ ids: string[]; total: number }> => {
    const where = filterSql(filter);
    // sql-risk-audit: ignore raw-sql-review -- organizationId and isDeleted are always in the WHERE clause; evaluations have no relation to their content, so Prisma cannot filter on its brand.
    const [rows, counts] = await runHandledRawSql('brand-filtered', () =>
      Promise.all([
        prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
          SELECT e."id" FROM "evaluations" e WHERE ${where}
          ORDER BY e."updatedAt" DESC, e."id" DESC
          LIMIT ${page.limit} OFFSET ${page.offset}
        `),
        // sql-risk-audit: ignore raw-sql-review -- the count of the same tenant-filtered rows; returns one number.
        prisma.$queryRaw<Array<{ total: number }>>(Prisma.sql`
          SELECT COUNT(*)::int AS "total" FROM "evaluations" e WHERE ${where}
        `),
      ]),
    );
    return { ids: rows.map((row) => row.id), total: counts[0]?.total ?? 0 };
  },
);
