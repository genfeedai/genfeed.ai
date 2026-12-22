import {
  type BrandColumnKind,
  PRISMA_BRAND_COLUMNS,
  PRISMA_RELATION_METADATA,
  PRISMA_TABLE_NAMES,
  type RelationFieldMeta,
} from '@genfeedai/prisma';

export type Where = Record<string, unknown>;

/**
 * The billing ledger belongs to the organization, not to a brand: balance and
 * budget arithmetic has to see every row. Its routes refuse limited keys.
 */
export const BRAND_LIMIT_EXEMPT_MODELS: ReadonlySet<string> = new Set([
  'CreditBalance',
  'CreditReservation',
  'CreditTransaction',
  'LlmVendorCost',
  'MediaVendorCost',
]);

/** Relations that remember a choice. They don't make the row that brand's. */
export const BRAND_REFERENCE_RELATIONS: ReadonlySet<string> = new Set([
  'ApiKey.defaultBrand',
  'Member.currentBrand',
]);

/** Models whose brand is held by a column other than `brandId`. */
const OWNER_COLUMNS: Readonly<Record<string, string>> = {
  Asset: 'parentBrandId',
  Invitation: 'brandIds',
};

export type OwnerColumn = { kind: BrandColumnKind; name: string };

export function ownerColumn(model: string): OwnerColumn | undefined {
  const columns = PRISMA_BRAND_COLUMNS[model];
  const name = OWNER_COLUMNS[model] ?? 'brandId';
  const kind = columns?.[name];
  return kind ? { kind, name } : undefined;
}

export function relationsOf(
  model: string,
): Readonly<Record<string, RelationFieldMeta>> {
  return PRISMA_RELATION_METADATA[model] ?? {};
}

function ownerClause(column: OwnerColumn, brandIds: readonly string[]): Where {
  const ids = [...brandIds];
  if (column.kind === 'required') {
    return { [column.name]: { in: ids } };
  }
  if (column.kind === 'list') {
    return {
      OR: [
        { [column.name]: { hasSome: ids } },
        { [column.name]: { isEmpty: true } },
      ],
    };
  }
  return { OR: [{ [column.name]: { in: ids } }, { [column.name]: null }] };
}

/**
 * The filter that keeps a model's rows to the given brands, or to no brand.
 * A model with no brand column of its own follows the records it belongs to.
 * `undefined` when nothing ties the model to a brand.
 */
export function brandScope(
  model: string,
  brandIds: readonly string[],
  path: ReadonlySet<string> = new Set(),
): Where | undefined {
  if (BRAND_LIMIT_EXEMPT_MODELS.has(model)) {
    return undefined;
  }
  if (model === 'Brand') {
    return { id: { in: [...brandIds] } };
  }
  const column = ownerColumn(model);
  if (column) {
    return ownerClause(column, brandIds);
  }

  const visited = new Set([...path, model]);
  const clauses: Where[] = [];
  for (const [field, [target, cardinality, key]] of Object.entries(
    relationsOf(model),
  )) {
    if (
      !key ||
      visited.has(target) ||
      BRAND_REFERENCE_RELATIONS.has(`${model}.${field}`)
    ) {
      continue;
    }
    const scope = brandScope(target, brandIds, visited);
    if (!scope) {
      continue;
    }
    clauses.push(
      cardinality === 'required'
        ? { [field]: { is: scope } }
        : // "No related record" is read from the key column: with a compound
          // key, `is: null` never matches while its other column is set.
          { OR: [{ [key]: null }, { [field]: { is: scope } }] },
    );
  }
  if (clauses.length === 0) {
    return undefined;
  }
  return clauses.length === 1 ? clauses[0] : { AND: clauses };
}

let brandOwnedTables: RegExp | undefined;

/** Matches any table whose rows a brand limit narrows, anywhere in a statement. */
export function brandOwnedTablePattern(): RegExp {
  brandOwnedTables ??= new RegExp(
    `\\b(${Object.entries(PRISMA_TABLE_NAMES)
      .filter(([model]) => brandScope(model, []) !== undefined)
      .map(([, table]) => table)
      .join('|')})\\b`,
    'i',
  );
  return brandOwnedTables;
}
