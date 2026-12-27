import { isRecord } from '@genfeedai/contracts/constants/type-guards.constant';
import { PRISMA_BRAND_COLUMNS, PRISMA_MODEL_METADATA } from '@genfeedai/prisma';
import { andWhere } from './brand-limit.args';
import { brandLimitNotFound } from './brand-limit.errors';
import {
  BRAND_LIMIT_EXEMPT_MODELS,
  brandScope,
  ownerColumn,
  relationsOf,
  type Where,
} from './brand-limit.schema';
import { isUseRelation } from './brand-limit.shared';

/** A lookup that must find nothing: a record the write names, outside the limit. */
export type OutsideCheck = {
  /** The link uses the record as it is, so one shared with the caller is fine. */
  isUse: boolean;
  model: string;
  where: Where;
};

type WriteMode = 'create' | 'update';

export type LimitedData = {
  data: unknown;
  /** Filters the written row must already satisfy. */
  rowClauses: Where[];
};

function outsideBrand(): never {
  throw brandLimitNotFound();
}

function each(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [value];
}

/** Keeps a list a list and a single item single. */
function mapEach(value: unknown, map: (item: unknown) => unknown): unknown {
  return Array.isArray(value) ? value.map(map) : map(value);
}

function isBrand(where: unknown, id: string): boolean {
  return isRecord(where) && where.id === id;
}

/** `{ a_b: { a, b } }` reads as `{ a, b }` outside a unique filter. */
function withoutCompoundSelectors(model: string, where: Where): Where {
  const meta = PRISMA_MODEL_METADATA[model];
  const flat: Where = {};
  for (const [key, value] of Object.entries(where)) {
    const isField =
      meta?.allFields.includes(key) || meta?.listFields.includes(key);
    if (!isField && key.includes('_') && isRecord(value)) {
      Object.assign(flat, value);
    } else {
      flat[key] = value;
    }
  }
  return flat;
}

/**
 * Holds what a write names to the limit: brand columns, records it links to by
 * key, and everything nested under it.
 */
export class BrandWriteLimit {
  readonly checks: OutsideCheck[] = [];

  constructor(private readonly brandIds: readonly string[]) {}

  data(model: string, data: unknown, mode: WriteMode): LimitedData {
    const rowClauses: Where[] = [];
    if (BRAND_LIMIT_EXEMPT_MODELS.has(model) || !isRecord(data)) {
      return { data, rowClauses };
    }
    this.brandColumns(model, data, mode, rowClauses);

    const next: Where = { ...data };
    for (const [field, [target, cardinality, key, reference]] of Object.entries(
      relationsOf(model),
    )) {
      // Brand links are held to the limit by their columns above.
      if (key && target !== 'Brand' && brandScope(target, this.brandIds)) {
        const value = this.scalar(data[key]);
        if (typeof value === 'string') {
          this.checks.push({
            isUse: isUseRelation(model, field),
            model: target,
            where: { [reference ?? 'id']: value },
          });
        }
      }
      if (!isRecord(data[field])) {
        continue;
      }
      const isOwnBrandLink =
        target === 'Brand' && key === ownerColumn(model)?.name;
      next[field] = this.relation(
        target,
        cardinality === 'list',
        data[field] as Where,
        isOwnBrandLink ? rowClauses : undefined,
        key,
        isUseRelation(model, field),
      );
    }
    return { data: next, rowClauses };
  }

  /** A row a create adds, on its own or nested under another write. */
  created(model: string, data: unknown): unknown {
    if (model === 'Brand') {
      // A new brand is by definition not one of the key's brands.
      return outsideBrand();
    }
    return this.data(model, data, 'create').data;
  }

  private scalar(value: unknown): unknown {
    return isRecord(value) && 'set' in value ? value.set : value;
  }

  private brandColumns(
    model: string,
    data: Where,
    mode: WriteMode,
    rowClauses: Where[],
  ): void {
    const owner = ownerColumn(model);
    const columns = new Set([
      ...Object.keys(PRISMA_BRAND_COLUMNS[model] ?? {}),
      ...(owner ? [owner.name] : []),
    ]);
    for (const column of columns) {
      const value = this.scalar(data[column]);
      if (value === undefined) {
        continue;
      }
      const isEmpty =
        value === null || (Array.isArray(value) && value.length === 0);
      if (isEmpty) {
        // Taking a row out of its brand is allowed only if it has none.
        if (mode === 'update' && column === owner?.name) {
          rowClauses.push({
            [column]: owner.kind === 'list' ? { isEmpty: true } : null,
          });
        }
        continue;
      }
      if (
        each(value).some(
          (id) => typeof id !== 'string' || !this.brandIds.includes(id),
        )
      ) {
        outsideBrand();
      }
    }
  }

  /** `where` names one record a nested write links to. */
  private linked(model: string, where: unknown, isUse: boolean): void {
    if (!isRecord(where)) {
      return;
    }
    if (model === 'Brand') {
      if (typeof where.id !== 'string' || !this.brandIds.includes(where.id)) {
        outsideBrand();
      }
      return;
    }
    if (brandScope(model, this.brandIds)) {
      this.checks.push({
        isUse,
        model,
        where: withoutCompoundSelectors(model, where),
      });
    }
  }

  private scoped(model: string, where: unknown): unknown {
    const scope = brandScope(model, this.brandIds);
    return andWhere(where, scope ? [scope] : []);
  }

  private updated(model: string, where: unknown, data: unknown) {
    const limited = this.data(model, data, 'update');
    return {
      data: limited.data,
      where: andWhere(this.scoped(model, where), limited.rowClauses),
    };
  }

  private relation(
    target: string,
    isList: boolean,
    operations: Where,
    ownRowClauses: Where[] | undefined,
    key: string | undefined,
    isUse: boolean,
  ): Where {
    const scope = brandScope(target, this.brandIds);
    const next: Where = { ...operations };
    for (const [operation, value] of Object.entries(operations)) {
      if (value === undefined) {
        continue;
      }
      switch (operation) {
        case 'connect':
        case 'set':
          for (const where of each(value)) this.linked(target, where, isUse);
          if (operation === 'set' && target === 'Brand') {
            // `set` drops every other brand, also the ones the caller cannot
            // see. Replace only the caller's own part of the list.
            delete next.set;
            next.connect = [...each(operations.connect ?? []), ...each(value)];
            next.disconnect = this.brandIds
              .filter((id) => !each(value).some((brand) => isBrand(brand, id)))
              .map((id) => ({ id }));
          }
          break;
        case 'create':
          next.create = mapEach(value, (item) => this.created(target, item));
          break;
        case 'createMany':
          if (isRecord(value)) {
            next.createMany = {
              ...value,
              data: mapEach(value.data, (item) => this.created(target, item)),
            };
          }
          break;
        case 'connectOrCreate':
          next.connectOrCreate = mapEach(value, (item) => {
            if (!isRecord(item)) return item;
            this.linked(target, item.where, isUse);
            return { ...item, create: this.created(target, item.create) };
          });
          break;
        case 'disconnect':
        case 'delete':
          if (value === false) break;
          if (ownRowClauses && key) {
            ownRowClauses.push({ [key]: null });
          } else if (scope) {
            next[operation] = isList
              ? mapEach(value, (where) => this.scoped(target, where))
              : andWhere(value === true ? {} : value, [scope]);
          }
          break;
        case 'deleteMany':
          next.deleteMany = mapEach(value, (where) =>
            this.scoped(target, where),
          );
          break;
        case 'update':
        case 'updateMany':
          next[operation] = mapEach(value, (item) => {
            if (!isRecord(item)) return item;
            const isWrapped =
              isList ||
              (isRecord(item.data) &&
                Object.keys(item).every(
                  (name) => name === 'data' || name === 'where',
                ));
            return isWrapped
              ? this.updated(target, item.where, item.data)
              : this.updated(target, {}, item);
          });
          break;
        case 'upsert':
          next.upsert = mapEach(value, (item) => {
            if (!isRecord(item)) return item;
            const update = this.data(target, item.update, 'update');
            return {
              ...item,
              create: this.created(target, item.create),
              update: update.data,
              where: andWhere(
                this.scoped(target, item.where),
                update.rowClauses,
              ),
            };
          });
          break;
      }
    }
    return next;
  }
}
