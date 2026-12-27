import { isRecord } from '@genfeedai/contracts/constants/type-guards.constant';
import type { BrandLimit } from './brand-limit.context';
import {
  BRAND_REFERENCE_RELATIONS,
  relationsOf,
  type Where,
} from './brand-limit.schema';
import { relatedReadScope } from './brand-limit.shared';

/** ANDs filters onto a filter, leaving its own keys (unique ones too) in place. */
export function andWhere(where: unknown, clauses: readonly Where[]): unknown {
  if (clauses.length === 0) {
    return where;
  }
  const base = isRecord(where) ? where : {};
  const existing = base.AND === undefined ? [] : [base.AND].flat();
  return { ...base, AND: [...existing, ...clauses] };
}

export type LimitedSelection = {
  args: Where;
  /** Filters the selecting row must satisfy for what it selects to be kept. */
  requirements: Where[];
};

/**
 * Narrows every related record an `include` or `select` asks for. Lists and
 * optional relations are filtered where they are selected. Prisma cannot filter
 * a required relation there, so it becomes a filter on the row that selects it.
 */
export function limitSelection(
  model: string,
  args: Where,
  limit: BrandLimit,
): LimitedSelection {
  const limited: Where = { ...args };
  const requirements: Where[] = [];
  const relations = relationsOf(model);

  for (const key of ['include', 'select'] as const) {
    const selection = limited[key];
    if (!isRecord(selection)) {
      continue;
    }
    const next: Where = { ...selection };
    for (const [field, value] of Object.entries(selection)) {
      if (!value) {
        continue;
      }
      if (field === '_count') {
        next._count = limitCount(model, value, limit);
        continue;
      }
      const relation = relations[field];
      if (!relation) {
        continue;
      }
      const [target, cardinality] = relation;
      const scope = relatedReadScope(model, field, target, limit);
      if (BRAND_REFERENCE_RELATIONS.has(`${model}.${field}`) && scope) {
        if (cardinality === 'required') {
          delete next[field];
          continue;
        }
      }
      const nested = limitSelection(
        target,
        isRecord(value) ? value : {},
        limit,
      );
      const clauses = [...(scope ? [scope] : []), ...nested.requirements];
      if (cardinality === 'required') {
        if (clauses.length > 0) {
          requirements.push({ [field]: { is: andWhere({}, clauses) } });
        }
      } else if (clauses.length > 0) {
        nested.args.where = andWhere(nested.args.where, clauses);
      }
      next[field] = Object.keys(nested.args).length > 0 ? nested.args : true;
    }
    limited[key] = next;
  }

  return { args: limited, requirements };
}

function limitCount(model: string, value: unknown, limit: BrandLimit): unknown {
  const relations = relationsOf(model);
  const selected =
    isRecord(value) && isRecord(value.select)
      ? value.select
      : Object.fromEntries(
          Object.entries(relations)
            .filter(([, [, cardinality]]) => cardinality === 'list')
            .map(([field]) => [field, true]),
        );
  const select: Where = {};
  for (const [field, entry] of Object.entries(selected)) {
    const relation = relations[field];
    const scope =
      relation && relatedReadScope(model, field, relation[0], limit);
    if (!entry || !scope) {
      select[field] = entry;
      continue;
    }
    const where = isRecord(entry) ? entry.where : undefined;
    select[field] = { where: andWhere(where, [scope]) };
  }
  return { select };
}
