import { isDeepStrictEqual } from 'node:util';
import { uniqueViolation } from '@api/shared/testing/unique-violation.fixture';
import { Prisma } from '@genfeedai/prisma';

export type Row = Record<string, unknown>;

/** How rows of one table find rows of another. */
type Relation = {
  from: string;
  isMany?: true;
  /** Columns a row written with its parent takes from it. */
  shared?: readonly string[];
  table: string;
  to: string;
};

/** A unique index, with its name or the rows it covers when a spec needs them. */
type UniqueIndex = { columns: readonly string[]; index?: string; where?: Row };

export type InMemoryTablesOptions = {
  /** Columns a database trigger keeps, from the row they belong to, by table. */
  computed?: Record<string, (row: Row) => Row>;
  /** What the database fills in for a column left out of a new row, by table. */
  defaults?: Record<string, Row>;
  /** Relations by table, then by field. A table is named like its delegate. */
  relations?: Record<string, Record<string, Relation>>;
  /** Columns two rows of a table may not share, or a list of such indexes. */
  unique?: Record<
    string,
    readonly string[] | UniqueIndex | readonly UniqueIndex[]
  >;
};

type InMemoryPrismaOptions = {
  /**
   * Client methods such as `$queryRaw`; the fake has no SQL engine. Given as a
   * function, they get the client they belong to, so what they write through
   * it is part of its transaction.
   */
  methods?: Row | ((client: unknown) => Row);
  /**
   * Runs before each query, as `post.findFirst`, and says whether the query is
   * part of a transaction; throw to make it fail.
   */
  onQuery?: (
    statement: string,
    args: Row,
    isInTransaction: boolean,
  ) => void | Promise<void>;
};

/** What puts back the writes of one transaction, in the order they were made. */
type UndoLog = Array<() => void>;

const undoAll = (log: UndoLog): void => {
  for (const undo of log.reverse()) undo();
};

/** The columns that tie a row written with its parent to that parent. */
const parentColumns = ({ from, shared = [], to }: Relation, row: Row): Row => ({
  ...Object.fromEntries(shared.map((column) => [column, row[column]])),
  [to]: row[from],
});

const isRow = (value: unknown): value is Row =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  !(value instanceof Date);

const isNullMarker = (value: unknown): boolean =>
  value === Prisma.DbNull ||
  value === Prisma.JsonNull ||
  value === Prisma.AnyNull;

const isColumnList = (
  key: readonly string[] | readonly UniqueIndex[],
): key is readonly string[] => typeof key[0] === 'string';

/** What Prisma answers when the row of an update or delete is not there. */
const recordNotFound = (name: string): Error =>
  new Prisma.PrismaClientKnownRequestError(`No ${name} to update`, {
    clientVersion: 'in-memory',
    code: 'P2025',
  });

const comparable = (value: unknown): unknown =>
  value instanceof Date ? value.getTime() : value;

/** Whether a JSON value holds all of another one, as `@>` in Postgres. */
const jsonContains = (value: unknown, wanted: unknown): boolean => {
  if (Array.isArray(wanted))
    return (
      Array.isArray(value) &&
      wanted.every((part) => value.some((item) => jsonContains(item, part)))
    );
  if (isRow(wanted))
    return (
      isRow(value) &&
      Object.entries(wanted).every(([key, part]) =>
        jsonContains(value[key], part),
      )
    );
  return value === wanted;
};

const SCALAR_OPERATORS: ReadonlySet<string> = new Set([
  'array_contains',
  'contains',
  'endsWith',
  'gt',
  'gte',
  'has',
  'hasSome',
  'in',
  'isEmpty',
  'lt',
  'lte',
  'not',
  'notIn',
  'startsWith',
  'string_starts_with',
]);

/**
 * One operator of a Prisma scalar filter; an unknown one throws. As in SQL, an
 * empty value passes no filter but `equals: null`.
 */
function passes(value: unknown, operator: string, operand: unknown): boolean {
  const actual = comparable(value ?? null);
  const wanted = comparable(isNullMarker(operand) ? null : operand);
  if (operator === 'equals') return isDeepStrictEqual(actual, wanted);
  const operators = [
    operator,
    ...(operator === 'not' && isRow(wanted) ? Object.keys(wanted) : []),
  ];
  for (const name of operators)
    if (name !== 'equals' && !SCALAR_OPERATORS.has(name))
      throw new Error(`Unsupported filter operator ${name}`);
  if (actual === null) return false;
  switch (operator) {
    case 'not':
      return isRow(wanted)
        ? !Object.entries(wanted).every(([nested, nestedOperand]) =>
            passes(value, nested, nestedOperand),
          )
        : actual !== wanted;
    case 'array_contains':
      return jsonContains(value, operand);
    case 'contains':
      return String(actual).includes(String(wanted));
    case 'has':
      return (actual as unknown[]).includes(wanted);
    case 'hasSome':
      return (operand as unknown[]).some((wantedItem) =>
        (actual as unknown[]).includes(wantedItem),
      );
    case 'isEmpty':
      return ((actual as unknown[]).length === 0) === wanted;
    case 'in':
      return (operand as unknown[]).map(comparable).includes(actual);
    case 'notIn':
      return !(operand as unknown[]).map(comparable).includes(actual);
    case 'endsWith':
      return String(actual).endsWith(String(wanted));
    case 'startsWith':
    case 'string_starts_with':
      return String(actual).startsWith(String(wanted));
    case 'gt':
      return (actual as number) > (wanted as number);
    case 'gte':
      return (actual as number) >= (wanted as number);
    case 'lt':
      return (actual as number) < (wanted as number);
    case 'lte':
      return (actual as number) <= (wanted as number);
    default:
      throw new Error(`Unsupported filter operator ${operator}`);
  }
}

/**
 * In-memory tables for specs that run real services: they filter, select, join,
 * sort and keep unique keys like the database, so a spec asserts what is stored
 * instead of which query was sent.
 */
export function createInMemoryTables({
  computed = {},
  defaults = {},
  relations = {},
  unique = {},
}: InMemoryTablesOptions = {}) {
  const tables = new Map<string, Row[]>();
  const uniqueIndexes = (name: string): readonly UniqueIndex[] => {
    const { [name]: key = [] } = unique;
    if ('columns' in key) return [key];
    return isColumnList(key) ? [{ columns: key }] : key;
  };
  let created = 0;
  const table = (name: string): Row[] => {
    const known = tables.get(name);
    if (known) return known;
    const rows: Row[] = [];
    tables.set(name, rows);
    return rows;
  };

  const joined = (relation: Relation, row: Row): Row[] =>
    table(relation.table).filter(
      (other) =>
        row[relation.from] != null && other[relation.to] === row[relation.from],
    );

  const matchesRelation = (relation: Relation, row: Row, wanted: unknown) => {
    const others = joined(relation, row);
    const filter = isRow(wanted) && 'is' in wanted ? wanted.is : wanted;
    if (filter === null) return others.length === 0;
    for (const operator of ['every', 'isNot'])
      if (operator in (filter as Row))
        throw new Error(`Unsupported relation filter ${operator}`);
    const { none, some = filter } = filter as Row;
    const hasMatch = others.some((other) =>
      matches(relation.table, other, (none ?? some) as Row),
    );
    return none ? !hasMatch : hasMatch;
  };

  const matches = (name: string, row: Row, where: Row = {}): boolean =>
    Object.entries(where).every(([field, condition]) => {
      if (condition === undefined) return true;
      const wanted = isNullMarker(condition) ? null : condition;
      if (field === 'AND')
        return ([wanted].flat() as Row[]).every((part) =>
          matches(name, row, part),
        );
      if (field === 'OR')
        return (wanted as Row[]).some((part) => matches(name, row, part));
      if (field === 'NOT')
        return !([wanted].flat() as Row[]).some((part) =>
          matches(name, row, part),
        );
      if (
        uniqueIndexes(name).some(
          ({ columns }) => columns.length > 1 && field === columns.join('_'),
        )
      )
        return matches(name, row, wanted as Row);
      const relation = relations[name]?.[field];
      if (relation) return matchesRelation(relation, row, wanted);
      const value = row[field] ?? null;
      if (!isRow(wanted)) return comparable(value) === comparable(wanted);
      const { mode, path, ...operators } = wanted;
      const target = Array.isArray(path)
        ? (path as string[]).reduce<unknown>(
            (json, key) => (isRow(json) ? json[key] : undefined),
            value,
          )
        : value;
      const fold = (text: unknown) =>
        mode === 'insensitive' && typeof text === 'string'
          ? text.toLowerCase()
          : text;
      return Object.entries(operators).every(([operator, operand]) =>
        passes(fold(target), operator, fold(operand)),
      );
    });

  const compare = (name: string, order: Row, a: Row, b: Row): number => {
    const [field, direction] = Object.entries(order)[0];
    const relation = relations[name]?.[field];
    if (relation)
      return compare(
        relation.table,
        direction as Row,
        joined(relation, a)[0] ?? {},
        joined(relation, b)[0] ?? {},
      );
    const left = comparable(a[field] ?? null);
    const right = comparable(b[field] ?? null);
    if (left === right) return 0;
    const { nulls, sort } = isRow(direction)
      ? direction
      : { nulls: undefined, sort: direction };
    // Postgres puts empty values last going up and first going down.
    const isNullFirst = nulls ? nulls === 'first' : sort === 'desc';
    if (left === null || right === null)
      return (left === null) === isNullFirst ? -1 : 1;
    const isBefore = (left as string) < (right as string);
    return isBefore === (sort !== 'desc') ? -1 : 1;
  };

  const select = (name: string, source: Row[], args: Row): Row[] => {
    const orders = [args.orderBy ?? []].flat() as Row[];
    const found = source
      .filter((row) => matches(name, row, args.where as Row))
      .sort(
        (a, b) =>
          orders
            .map((order) => compare(name, order, a, b))
            .find((result) => result !== 0) ?? 0,
      );
    const distinct = args.distinct as string[] | undefined;
    const kept = distinct
      ? found.filter(
          (row, index) =>
            !found
              .slice(0, index)
              .some((earlier) =>
                distinct.every(
                  (field) =>
                    comparable(earlier[field]) === comparable(row[field]),
                ),
              ),
        )
      : found;
    const { cursor } = args;
    const start = cursor
      ? kept.findIndex((row) => matches(name, row, cursor as Row))
      : 0;
    // As in Prisma, a cursor that is not among the rows gives none.
    if (start < 0) return [];
    const { skip = 0, take = kept.length } = args as Record<string, number>;
    return kept.slice(start + skip, start + skip + take);
  };

  const countRelated = (name: string, row: Row, wanted: Row): Row =>
    Object.fromEntries(
      Object.entries(wanted).map(([field, choice]) => {
        const relation = relations[name][field];
        const args = isRow(choice) ? choice : {};
        return [
          field,
          select(relation.table, joined(relation, row), args).length,
        ];
      }),
    );

  /** The row as the database returns it: a copy of only what was asked for. */
  const project = (name: string, row: Row, args: Row): Row => {
    const result: Row = args.select ? {} : structuredClone(row);
    for (const [field, choice] of Object.entries(
      (args.select ?? args.include ?? {}) as Row,
    )) {
      if (!choice) continue;
      if (field === '_count') {
        result[field] = countRelated(name, row, (choice as Row).select as Row);
        continue;
      }
      const relation = relations[name]?.[field];
      if (!relation) {
        result[field] = structuredClone(row[field] ?? null);
        continue;
      }
      const nested = isRow(choice) ? choice : {};
      const found = select(relation.table, joined(relation, row), nested).map(
        (other) => project(relation.table, other, nested),
      );
      result[field] = relation.isMany ? found : (found[0] ?? null);
    }
    return result;
  };

  const writeComputed = (name: string, row: Row, log?: UndoLog): void => {
    const { [name]: compute } = computed;
    if (compute) write(row, compute(row), log);
  };
  const write = (row: Row, data: Row, log: UndoLog = []): Row => {
    for (const [field, value] of Object.entries(data)) {
      if (value === undefined) continue;
      const { [field]: before } = row;
      if (isNullMarker(value)) row[field] = null;
      else if (isRow(value) && 'increment' in value)
        row[field] = Number(row[field] ?? 0) + Number(value.increment);
      else row[field] = structuredClone(value);
      const { [field]: after } = row;
      log.push(() => {
        // Someone else's later write stays.
        if (row[field] === after) row[field] = before;
      });
    }
    return row;
  };

  /** The unique index this row breaks: another row holds the same columns. */
  const findBrokenIndex = (name: string, row: Row): UniqueIndex | undefined =>
    uniqueIndexes(name).find(
      ({ columns, where }) =>
        matches(name, row, where) &&
        table(name).some(
          (other) =>
            other !== row &&
            matches(name, other, where) &&
            columns.every(
              (field) =>
                row[field] != null &&
                comparable(other[field]) === comparable(row[field]),
            ),
        ),
    );

  const assertUnique = (name: string, row: Row): void => {
    const broken = findBrokenIndex(name, row);
    if (broken) throw uniqueViolation(broken.index);
  };

  /** The key of the one row a new row points to: a known one, or one added. */
  const relatedKey = (
    { table: name, to }: Relation,
    nested: Row,
    log: UndoLog,
  ): unknown => {
    if ('create' in nested) return insert(name, nested.create as Row, log)[to];
    const known = table(name).find((other) =>
      matches(name, other, nested.connect as Row),
    );
    if (!known) throw recordNotFound(name);
    return known[to];
  };

  const insert = (name: string, input: Row, log: UndoLog = []): Row => {
    const now = new Date();
    const data = { ...input };
    /** Rows of other tables written with this one, as `{ create: [...] }`. */
    const children: Array<{ relation: Relation; rows: Row[] }> = [];
    for (const [field, relation] of Object.entries(relations[name] ?? {})) {
      const { [field]: nested } = data;
      if (nested === undefined) continue;
      const isSupported =
        isRow(nested) &&
        ('create' in nested || (!relation.isMany && 'connect' in nested));
      if (!isSupported)
        throw new Error(`Unsupported nested write ${name}.${field}`);
      if (!relation.isMany) {
        data[relation.from] = relatedKey(relation, nested, log);
        delete data[field];
        continue;
      }
      children.push({ relation, rows: [nested.create].flat() as Row[] });
      delete data[field];
    }
    const row = write(
      {
        createdAt: now,
        id: `${name}-${created + 1}`,
        isDeleted: false,
        updatedAt: now,
        ...structuredClone(defaults[name]),
      },
      data,
    );
    writeComputed(name, row);
    assertUnique(name, row);
    created += 1;
    const rows = table(name);
    rows.push(row);
    log.push(() => {
      rows.splice(rows.indexOf(row), 1);
    });
    for (const { relation, rows: nested } of children)
      for (const child of nested)
        insert(
          relation.table,
          { ...child, ...parentColumns(relation, row) },
          log,
        );
    return row;
  };

  const remove = (name: string, row: Row, log: UndoLog): void => {
    const rows = table(name);
    const index = rows.indexOf(row);
    rows.splice(index, 1);
    log.push(() => {
      rows.splice(index, 0, row);
    });
  };

  /** Writes related rows with their parent: deletes, updates, upserts, inserts. */
  const writeRelated = (
    relation: Relation,
    row: Row,
    nested: Row,
    log: UndoLog,
  ): void => {
    const name = relation.table;
    const change = (other: Row, data: Row): void => {
      write(other, data, log);
      writeComputed(name, other, log);
      assertUnique(name, other);
    };
    if (!relation.isMany && isRow(nested.update)) {
      const [known] = joined(relation, row);
      if (!known) throw recordNotFound(name);
      change(known, nested.update);
      return;
    }
    const { createMany, deleteMany, updateMany, upsert, ...others } = nested;
    const [unsupported] = Object.keys(others);
    if (unsupported) throw new Error(`Unsupported nested write ${unsupported}`);
    const related = (where: unknown) =>
      joined(relation, row).filter((other) =>
        matches(name, other, where as Row),
      );
    for (const other of deleteMany ? related(deleteMany) : [])
      remove(name, other, log);
    for (const { data, where } of [updateMany ?? []].flat() as Row[])
      for (const other of related(where)) change(other, data as Row);
    for (const { create, update, where } of [upsert ?? []].flat() as Row[]) {
      const [known] = related(where);
      if (known) change(known, update as Row);
      else
        insert(
          name,
          { ...(create as Row), ...parentColumns(relation, row) },
          log,
        );
    }
    if (!isRow(createMany)) return;
    for (const child of createMany.data as Row[]) {
      const wanted: Row = { ...child, ...parentColumns(relation, row) };
      if (!(createMany.skipDuplicates && findBrokenIndex(name, wanted)))
        insert(name, wanted, log);
    }
  };

  /** One row per group with its count, sums and highest values, as `GROUP BY` gives them. */
  const groupBy = (name: string, args: Row): Row[] => {
    const { _count, _max, _sum, by, where, ...others } = args;
    const [unsupported] = Object.keys(others);
    if (unsupported) throw new Error(`Unsupported groupBy ${unsupported}`);
    const groups = new Map<string, Row[]>();
    for (const row of select(name, table(name), { where })) {
      const key = JSON.stringify(
        (by as string[]).map((field) => row[field] ?? null),
      );
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    return [...groups.values()].map((rows) => ({
      ...Object.fromEntries(
        (by as string[]).map((field) => [field, rows[0][field] ?? null]),
      ),
      ...(_count ? { _count: { _all: rows.length } } : {}),
      ...(_max
        ? {
            _max: Object.fromEntries(
              Object.keys(_max).map((field) => {
                const [highest] = select(name, rows, {
                  orderBy: { [field]: { nulls: 'last', sort: 'desc' } },
                });
                return [field, highest[field] ?? null];
              }),
            ),
          }
        : {}),
      ...(_sum
        ? {
            _sum: Object.fromEntries(
              Object.keys(_sum).map((field) => {
                const values = rows
                  .map((row) => row[field])
                  .filter((value) => value != null);
                // The sum of no values is empty, not zero.
                return [
                  field,
                  values.length > 0
                    ? values.reduce<number>(
                        (sum, value) => sum + Number(value),
                        0,
                      )
                    : null,
                ];
              }),
            ),
          }
        : {}),
    }));
  };

  /** The queries of one table; `log` collects how to undo what they write. */
  const model = (name: string, log: UndoLog = []) => {
    const find = (args: Row) => select(name, table(name), args);
    const findFirst = async (args: Row) => {
      const [row] = find(args);
      return row ? project(name, row, args) : null;
    };
    const findOrThrow = async (args: Row) => {
      const row = await findFirst(args);
      if (!row) throw new Error(`No ${name} found`);
      return row;
    };
    /** Writes every row or, when one breaks a unique key, none. */
    const update = (rows: Row[], data: Row) => {
      const written: UndoLog = [];
      const columns = { ...data };
      // As in Prisma, a write without a value leaves the row as it is.
      const stamp = Object.values(data).some((value) => value !== undefined)
        ? { updatedAt: new Date() }
        : {};
      const nested: Array<[Relation, Row]> = [];
      for (const [field, relation] of Object.entries(relations[name] ?? {})) {
        if (columns[field] === undefined) continue;
        nested.push([relation, columns[field] as Row]);
        delete columns[field];
      }
      try {
        for (const row of rows) {
          write(row, { ...stamp, ...columns }, written);
          for (const [relation, related] of nested)
            writeRelated(relation, row, related, written);
          writeComputed(name, row, written);
          assertUnique(name, row);
        }
      } catch (error: unknown) {
        undoAll(written);
        throw error;
      }
      log.push(...written);
    };
    /** Adds every row or, when one breaks a unique key, none. */
    const insertAll = ({ data, skipDuplicates }: Row): Row[] => {
      const written: UndoLog = [];
      const added: Row[] = [];
      try {
        for (const row of [data].flat() as Row[])
          if (!(skipDuplicates && findBrokenIndex(name, row)))
            added.push(insert(name, row, written));
      } catch (error: unknown) {
        undoAll(written);
        throw error;
      }
      log.push(...written);
      return added;
    };
    return {
      count: async (args: Row) => find(args).length,
      create: async (args: Row) =>
        project(name, insertAll({ data: args.data })[0], args),
      createMany: async (args: Row) => ({ count: insertAll(args).length }),
      // Newest first: the order of `RETURNING` is not part of its contract.
      createManyAndReturn: async (args: Row) =>
        insertAll(args)
          .map((row) => project(name, row, args))
          .reverse(),
      deleteMany: async (args: Row) => {
        const found = find(args);
        for (const row of found) remove(name, row, log);
        return { count: found.length };
      },
      findFirst,
      findFirstOrThrow: findOrThrow,
      findMany: async (args: Row) =>
        find(args).map((row) => project(name, row, args)),
      findUnique: findFirst,
      findUniqueOrThrow: findOrThrow,
      groupBy: async (args: Row) => groupBy(name, args),
      update: async (args: Row) => {
        const [row] = find(args);
        if (!row) throw recordNotFound(name);
        update([row], args.data as Row);
        return project(name, row, args);
      },
      updateMany: async (args: Row) => {
        const found = find(args);
        update(found, args.data as Row);
        return { count: found.length };
      },
      updateManyAndReturn: async (args: Row) => {
        const found = find(args);
        update(found, args.data as Row);
        return found.map((row) => project(name, row, args));
      },
      upsert: async (args: Row) => {
        const [known] = find({ where: args.where });
        if (known) update([known], args.update as Row);
        const row = known ?? insertAll({ data: args.create })[0];
        return project(name, row, args);
      },
    };
  };

  return { insert, model, table };
}

/**
 * A Prisma client on in-memory tables. Transactions run one after another. One
 * that throws takes back its own writes and leaves those of others.
 */
export function createInMemoryPrisma(
  tables: ReturnType<typeof createInMemoryTables>,
  { methods = {}, onQuery }: InMemoryPrismaOptions = {},
): unknown {
  const createClient = (ownMethods: Row, log?: UndoLog): unknown => {
    const delegates = new Map<string, unknown>();
    const delegate = (name: string) => {
      const known = delegates.get(name);
      if (known) return known;
      const created = Object.fromEntries(
        Object.entries(tables.model(name, log)).map(([method, query]) => [
          method,
          async (args: Row = {}) => {
            await onQuery?.(`${name}.${method}`, args, log !== undefined);
            return query(args);
          },
        ]),
      );
      delegates.set(name, created);
      return created;
    };
    const known: Row = { ...ownMethods };
    const client = new Proxy(known, {
      get: (_target, name) => {
        if (typeof name !== 'string' || name === 'then') return undefined;
        return name in known ? known[name] : delegate(name);
      },
    });
    Object.assign(
      known,
      typeof methods === 'function' ? methods(client) : methods,
    );
    return client;
  };

  let lastTransaction: Promise<unknown> = Promise.resolve();
  return createClient({
    $transaction: async (
      work: ((client: unknown) => Promise<unknown>) | Array<Promise<unknown>>,
    ) => {
      // Queries given as a list have started already; none is taken back.
      if (Array.isArray(work)) return Promise.all(work);
      const run = lastTransaction.then(async () => {
        const log: UndoLog = [];
        try {
          return await work(createClient({}, log));
        } catch (error: unknown) {
          undoAll(log);
          throw error;
        }
      });
      lastTransaction = run.catch(() => undefined);
      return run;
    },
  });
}
