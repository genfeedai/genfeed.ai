import type { ActivityDocument } from '@api/collections/activities/schemas/activity.schema';
import {
  ActivityKey,
  ActivitySource,
  CreditTransactionCategory,
} from '@genfeedai/contracts';

export type Row = Record<string, unknown>;

const AT = new Date('2026-12-16T10:00:00Z');
export const at = (minutes: number) =>
  new Date(AT.getTime() + minutes * 60_000);

const isObject = (value: unknown): value is Row =>
  typeof value === 'object' && value !== null && !(value instanceof Date);

/** JSONB containment, as Postgres' `@>` does it. */
function contains(actual: unknown, wanted: unknown): boolean {
  if (Array.isArray(wanted))
    return (
      Array.isArray(actual) &&
      wanted.every((item) => actual.some((other) => contains(other, item)))
    );
  if (isObject(wanted))
    return (
      isObject(actual) &&
      Object.entries(wanted).every(([key, value]) =>
        contains(actual[key], value),
      )
    );
  return actual === wanted;
}

/** `Prisma.AnyNull`: a JSON null, a SQL null or a missing key. */
const isAnyNull = (value: unknown): boolean =>
  isObject(value) && value.__prismaNull === 'AnyNull';

function matchesField(actual: unknown, filter: unknown): boolean {
  if (!isObject(filter)) return (actual ?? null) === filter;
  if (isAnyNull(filter.equals) && !filter.path) return actual == null;
  if (Array.isArray(filter.path)) {
    const value = filter.path.reduce<unknown>(
      (node, key) => (isObject(node) ? node[key] : undefined),
      actual,
    );
    if (isAnyNull(filter.equals)) return value == null;
    if ('equals' in filter) return value === filter.equals;
    if (typeof filter.string_contains === 'string')
      return (
        typeof value === 'string' && value.includes(filter.string_contains)
      );
    return contains(value, filter.array_contains);
  }
  if (typeof filter.contains === 'string')
    return (
      typeof actual === 'string' &&
      actual.toLowerCase().includes(filter.contains.toLowerCase())
    );
  const operators: Record<string, (bound: unknown) => boolean> = {
    gt: (bound) => comparable(actual) > comparable(bound),
    gte: (bound) => comparable(actual) >= comparable(bound),
    in: (values) => Array.isArray(values) && values.includes(actual),
    lte: (bound) => comparable(actual) <= comparable(bound),
    not: (value) => (actual ?? null) !== value,
    notIn: (values) => Array.isArray(values) && !values.includes(actual),
  };
  if (Object.keys(filter).every((key) => key in operators))
    return Object.entries(filter).every(([key, bound]) =>
      operators[key]?.(bound),
    );
  return isObject(actual) && matches(actual, filter);
}

/** `rows` is the row's own table, which its `foldedInto` relation stays in. */
function matches(row: Row, where: Row, rows: Row[] = []): boolean {
  const every = (other: Row, part: unknown) =>
    matches(other, part as Row, rows);
  return Object.entries(where).every(([key, filter]) => {
    if (key === 'AND') return [filter].flat().every((part) => every(row, part));
    if (key === 'OR') return (filter as Row[]).some((part) => every(row, part));
    if (key === 'foldedInto')
      return rows.some(
        (other) =>
          other.id === row.foldedIntoId && every(other, (filter as Row).is),
      );
    if (key === 'foldedRows')
      return rows.some(
        (other) =>
          other.foldedIntoId === row.id && every(other, (filter as Row).some),
      );
    return matchesField(row[key], filter);
  });
}

type Direction = 'asc' | 'desc';
type OrderBy = Record<string, Direction> | Record<string, Direction>[];

const comparable = (value: unknown) =>
  value instanceof Date ? value.getTime() : (value as number | string);

function compareRows(a: Row, b: Row, orderBy: OrderBy): number {
  for (const [key, direction] of [orderBy].flat().flatMap(Object.entries)) {
    const left = comparable(a[key]);
    const right = comparable(b[key]);
    if (left === right) continue;
    return left < right === (direction === 'asc') ? -1 : 1;
  }
  return 0;
}

interface FindManyArgs {
  orderBy?: OrderBy;
  skip?: number;
  take?: number;
  where?: Row;
}

/** One Prisma model over `rows`, which `update` changes in place. */
export function table(rows: Row[]) {
  const listed = (where: Row = {}) =>
    rows.filter((row) => matches(row, where, rows));
  const findMany = async ({ orderBy, skip = 0, take, where }: FindManyArgs) =>
    listed(where)
      .sort((a, b) => (orderBy ? compareRows(a, b, orderBy) : 0))
      .slice(skip, take === undefined ? undefined : skip + take)
      .map((row) => ({ ...row }));
  return {
    count: async ({ where }: { where?: Row }) => listed(where).length,
    create: async ({ data }: { data: Row }) => {
      const row: Row = {
        createdAt: AT,
        foldedIntoId: null,
        id: `row-${rows.length}`,
        isDeleted: false,
        updatedAt: AT,
        ...data,
      };
      rows.push(row);
      return { ...row };
    },
    findFirst: async (args: FindManyArgs): Promise<Row | null> =>
      (await findMany(args))[0] ?? null,
    findMany,
    groupBy: async ({ by, where }: { by: string[]; where?: Row }) => {
      const groups = new Map<string, Row & { _count: { _all: number } }>();
      for (const row of listed(where)) {
        const values = by.map((key) => [key, row[key]]);
        const id = JSON.stringify(values);
        const group = groups.get(id) ?? {
          ...Object.fromEntries(values),
          _count: { _all: 0 },
        };
        group._count._all += 1;
        groups.set(id, group);
      }
      return [...groups.values()];
    },
    update: async ({ data, where }: { data: Row; where: Row }) => {
      const [row] = listed(where);
      if (!row) throw new Error('Record to update not found');
      return { ...Object.assign(row, data) };
    },
    updateMany: async ({ data, where }: { data: Row; where: Row }) => {
      const updated = listed(where);
      for (const row of updated) Object.assign(row, data);
      return { count: updated.length };
    },
  };
}

export const video = (id: string, extra: Row = {}) => ({
  brandId: 'brand-1',
  category: 'VIDEO',
  createdAt: AT,
  id,
  isDeleted: false,
  organizationId: 'org-1',
  sourceActionId: null,
  status: 'GENERATED',
  updatedAt: at(1),
  ...extra,
});

export const charge = (id: string, amount: number, extra: Row = {}) => ({
  amount,
  brandId: 'brand-1',
  category: CreditTransactionCategory.DEDUCT,
  createdAt: at(1),
  id,
  isDeleted: false,
  metadata: {},
  organizationId: 'org-1',
  referenceId: null,
  referenceType: null,
  reservation: null,
  source: ActivitySource.VIDEO_GENERATION,
  ...extra,
});

export function activity(
  id: string,
  key: string,
  entity: Row,
  extra: Row = {},
) {
  return {
    action: key,
    brandId: 'brand-1',
    createdAt: at(2),
    data: {},
    foldedIntoId: null,
    id,
    isDeleted: false,
    isRead: false,
    key,
    organizationId: 'org-1',
    updatedAt: at(2),
    value: null,
    ...entity,
    ...extra,
  } as unknown as ActivityDocument;
}

export const generationRow = (
  asset: Row,
  extra: Row = {},
  key: string = ActivityKey.VIDEO_COMPLETED,
) =>
  activity(
    `generation-${asset.id}`,
    key,
    { entityId: asset.id, entityModel: 'Ingredient', ingredient: asset },
    extra,
  );

export const chargeRow = (id: string, extra: Row = {}) =>
  activity(
    `charge-${id}`,
    ActivityKey.CREDITS_REMOVE,
    { entityId: id, entityModel: 'CreditTransaction' },
    extra,
  );

export const paidFor = (assetId: string) => ({ metadata: { assetId } });
