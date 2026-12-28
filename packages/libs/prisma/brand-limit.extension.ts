import { isRecord } from '@genfeedai/contracts/constants/type-guards.constant';
import { PRISMA_MODEL_METADATA, Prisma } from '@genfeedai/prisma';
import { ForbiddenException } from '@nestjs/common';
import { andWhere, limitSelection } from './brand-limit.args';
import {
  type BrandLimit,
  getFullBrandLimit,
  isRawSqlHandled,
} from './brand-limit.context';
import { brandLimitNotFound } from './brand-limit.errors';
import {
  brandOwnedTablePattern,
  brandScope,
  type Where,
} from './brand-limit.schema';
import { readScope } from './brand-limit.shared';
import { isRowLock } from './brand-limit.sql';
import { BrandWriteLimit, type OutsideCheck } from './brand-limit.writes';
import { getTenantContext } from './tenant-context';

const READ_OPERATIONS: ReadonlySet<string> = new Set([
  'aggregate',
  'count',
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'findUnique',
  'findUniqueOrThrow',
  'groupBy',
]);

const FILTERED_OPERATIONS: ReadonlySet<string> = new Set([
  ...READ_OPERATIONS,
  'delete',
  'deleteMany',
  'update',
  'updateMany',
  'updateManyAndReturn',
  'upsert',
]);

export type BrandLimitPlan = {
  args: Where;
  checks: OutsideCheck[];
};

/** Rewrites one model query so it stays within the brands. */
export function planBrandLimit(
  model: string,
  operation: string,
  args: unknown,
  limit: BrandLimit,
): BrandLimitPlan {
  const writes = new BrandWriteLimit(limit.brandIds);
  const selection = limitSelection(model, isRecord(args) ? args : {}, limit);
  const next = selection.args;
  const clauses = [...selection.requirements];

  if (FILTERED_OPERATIONS.has(operation)) {
    const scope = READ_OPERATIONS.has(operation)
      ? readScope(model, limit)
      : brandScope(model, limit.brandIds);
    if (scope) {
      clauses.unshift(scope);
    }
  }

  if (operation === 'create') {
    next.data = writes.created(model, next.data);
  } else if (
    operation === 'createMany' ||
    operation === 'createManyAndReturn'
  ) {
    next.data = [next.data].flat().map((row) => writes.created(model, row));
  } else if (operation === 'upsert') {
    next.create = writes.created(model, next.create);
    // An upsert by id must collide, not add a second row, when the id it names
    // is outside the limit.
    if (
      isRecord(next.where) &&
      typeof next.where.id === 'string' &&
      isRecord(next.create) &&
      next.create.id === undefined
    ) {
      next.create = { ...next.create, id: next.where.id };
    }
    const update = writes.data(model, next.update, 'update');
    next.update = update.data;
    clauses.push(...update.rowClauses);
  } else if (operation.startsWith('update')) {
    const update = writes.data(model, next.data, 'update');
    next.data = update.data;
    clauses.push(...update.rowClauses);
  }

  if (FILTERED_OPERATIONS.has(operation) && clauses.length > 0) {
    next.where = andWhere(next.where, clauses);
  }

  return { args: next, checks: writes.checks };
}

/** The statement a raw query runs, without its bound values. */
export function rawSqlText(args: unknown): string {
  if (typeof args === 'string') {
    return args;
  }
  if (Array.isArray(args)) {
    return args.map(rawSqlText).join(' ');
  }
  if (!isRecord(args)) {
    return '';
  }
  // `Prisma.Sql` carries the statement in `strings`, fragments already merged.
  return Array.isArray(args.strings)
    ? args.strings.join(' ')
    : Object.values(args).map(rawSqlText).join(' ');
}

type LookupClient = Record<
  string,
  { findFirst: (args: Where) => Promise<unknown> }
>;

async function assertNoneOutside(
  client: object,
  { isUse, model, where }: OutsideCheck,
  limit: BrandLimit,
): Promise<void> {
  const scope = isUse
    ? readScope(model, limit)
    : brandScope(model, limit.brandIds);
  if (!scope) {
    return;
  }
  const organizationId = getTenantContext()?.organizationId;
  const delegate = (client as LookupClient)[
    model.charAt(0).toLowerCase() + model.slice(1)
  ];
  const found = await delegate?.findFirst({
    where: {
      AND: [
        where,
        { NOT: scope },
        ...(organizationId &&
        PRISMA_MODEL_METADATA[model]?.allFields.includes('organizationId')
          ? [{ organizationId }]
          : []),
      ],
    },
  });
  if (found) {
    throw brandLimitNotFound();
  }
}

/**
 * Holds every query of a brand-limited execution to its brands. It only adds
 * filters and refusals, after the tenant guard has checked the query, and does
 * nothing at all for anybody else.
 */
export function createBrandLimitExtension() {
  return Prisma.defineExtension((client) =>
    client.$extends({
      name: 'brandLimit',
      query: {
        async $allOperations({ args, model, operation, query }) {
          const limit = getFullBrandLimit();
          if (!limit) {
            return query(args);
          }
          if (!model) {
            const statement = rawSqlText(args);
            if (
              !isRawSqlHandled() &&
              !isRowLock(statement) &&
              brandOwnedTablePattern().test(statement)
            ) {
              throw new ForbiddenException(
                'This action covers every brand and is not available with access to some brands.',
              );
            }
            return query(args);
          }

          const plan = planBrandLimit(model, operation, args, limit);
          for (const check of plan.checks) {
            await assertNoneOutside(client, check, limit);
          }
          try {
            return await query(plan.args as typeof args);
          } catch (error: unknown) {
            // The filtered update found no row, so the upsert tried to create
            // one that exists outside the limit.
            if (
              operation === 'upsert' &&
              isRecord(error) &&
              error.code === 'P2002'
            ) {
              throw brandLimitNotFound();
            }
            throw error;
          }
        },
      },
    }),
  );
}
