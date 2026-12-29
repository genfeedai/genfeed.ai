import { Prisma } from '@genfeedai/prisma';
import { describe, expect, it } from 'vitest';
import {
  getBrandLimit,
  runAcrossBrands,
  runWithBrandLimit,
} from './brand-limit.context';
import { brandLimitSql, isRowLock } from './brand-limit.sql';

describe('brandLimitSql', () => {
  it('adds nothing to a statement of an execution with no limit', () => {
    expect(brandLimitSql('"brandId"')).toBe(Prisma.empty);
  });

  it('keeps a column to the brands of the limit, or to no brand', () => {
    const condition = runWithBrandLimit(['brand-a'], () =>
      brandLimitSql('p."brandId"'),
    );

    expect(condition.sql).toBe(
      'AND (p."brandId" IS NULL OR p."brandId" = ANY(?::text[]))',
    );
    expect(condition.values).toEqual([['brand-a']]);
  });
});

describe('runAcrossBrands', () => {
  it('lifts the limit for that work only', async () => {
    await runWithBrandLimit(['brand-a'], async () => {
      await expect(runAcrossBrands(async () => getBrandLimit())).resolves.toBe(
        undefined,
      );
      expect(getBrandLimit()).toEqual(['brand-a']);
    });
  });
});

describe('isRowLock', () => {
  it.each([
    'SELECT "id" FROM "posts" WHERE "id" =  FOR UPDATE',
    'SELECT id FROM posts WHERE id =  FOR NO KEY UPDATE',
    '  SELECT p."id" FROM "posts" p WHERE p."id" IN () ORDER BY p."id" FOR SHARE',
    'SELECT "id" FROM "posts" WHERE "organizationId" =  FOR UPDATE SKIP LOCKED',
    'SELECT id FROM brands WHERE id= AND "organizationId"=  FOR KEY SHARE',
  ])('accepts a statement that only locks rows: %s', (statement) => {
    expect(isRowLock(statement)).toBe(true);
  });

  it.each([
    'SELECT "id" FROM "posts" WHERE "id" = ',
    'SELECT * FROM "posts" FOR UPDATE',
    'SELECT "id", "description" FROM "posts" FOR UPDATE',
    'SELECT "id" FROM "posts" WHERE "id" IN (SELECT "id" FROM "brands") FOR UPDATE',
    'SELECT "id" FROM "posts" UNION SELECT "label" FROM "brands" FOR UPDATE',
    'SELECT "id" FROM "posts" FOR UPDATE; DELETE FROM "posts"',
    'WITH x AS (DELETE FROM "posts" RETURNING "id") SELECT "id" FROM x FOR UPDATE',
    'UPDATE "posts" SET "label" = ',
  ])('refuses anything that reads or changes more: %s', (statement) => {
    expect(isRowLock(statement)).toBe(false);
  });
});
