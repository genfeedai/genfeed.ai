import { Prisma } from '@genfeedai/prisma';

export type Row = Record<string, unknown>;

/** How rows of one table find rows of another. */
type Relation = { from: string; isMany?: true; table: string; to: string };

type InMemoryTablesOptions = {
  /** Relations by table, then by field. A table is named like its delegate. */
  relations?: Record<string, Record<string, Relation>>;
  /** Columns two rows of a table may not share. */
  unique?: Record<string, string[]>;
};

type InMemoryPrismaOptions = {
  /** Client methods such as `$queryRaw`; the fake has no SQL engine. */
  methods?: Row;
  /** Runs before each query, as `post.findFirst`; throw to make it fail. */
  onQuery?: (statement: string, args: Row) => void | Promise<void>;
};

const isRow = (value: unknown): value is Row =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  !(value instanceof Date);

const isNullMarker = (value: unknown): boolean =>
  value === Prisma.DbNull ||
  value === Prisma.JsonNull ||
  value === Prisma.AnyNull;

const comparable = (value: unknown): unknown =>
  value instanceof Date ? value.getTime() : value;

/** One operator of a Prisma scalar filter; an unknown one throws. */
function passes(value: unknown, operator: string, operand: unknown): boolean {
  const actual = comparable(value);
  const wanted = comparable(isNullMarker(operand) ? null : operand);
  const isOrdered = actual !== null && actual !== undefined;
  switch (operator) {
    case 'equals':
      return actual === wanted;
    case 'not':
      return actual !== wanted;
    case 'in':
      return (operand as unknown[]).includes(value);
    case 'notIn':
      return value !== null && !(operand as unknown[]).includes(value);
    case 'gt':
      return isOrdered && (actual as number) > (wanted as number);
    case 'gte':
      return isOrdered && (actual as number) >= (wanted as number);
    case 'lt':
      return isOrdered && (actual as number) < (wanted as number);
    case 'lte':
      return isOrdered && (actual as number) <= (wanted as number);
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
  relations = {},
  unique = {},
}: InMemoryTablesOptions = {}) {
  const tables = new Map<string, Row[]>();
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

  const matches = (name: string, row: Row, where: Row = {}): boolean =>
    Object.entries(where).every(([field, wanted]) => {
      if (wanted === undefined) return true;
      if (field === 'AND')
        return ([wanted].flat() as Row[]).every((part) =>
          matches(name, row, part),
        );
      if (field === 'OR')
        return (wanted as Row[]).some((part) => matches(name, row, part));
      if (field === unique[name]?.join('_'))
        return matches(name, row, wanted as Row);
      const relation = relations[name]?.[field];
      if (relation && isRow(wanted)) {
        const filter = (wanted.is ?? wanted.some ?? wanted) as Row;
        return joined(relation, row).some((other) =>
          matches(relation.table, other, filter),
        );
      }
      const value = row[field] ?? null;
      if (!isRow(wanted)) return comparable(value) === comparable(wanted);
      const { path, ...operators } = wanted;
      const target = Array.isArray(path)
        ? (path as string[]).reduce<unknown>(
            (json, key) => (isRow(json) ? json[key] : undefined),
            value,
          )
        : value;
      return Object.entries(operators).every(([operator, operand]) =>
        passes(target, operator, operand),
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
    const [left, right] = [comparable(a[field]), comparable(b[field])];
    if (left === right) return 0;
    const isBefore = (left as string) < (right as string);
    return isBefore === (direction !== 'desc') ? -1 : 1;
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
    return found.slice(0, (args.take as number | undefined) ?? found.length);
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

  const write = (row: Row, data: Row): Row => {
    for (const [field, value] of Object.entries(data)) {
      if (value === undefined) continue;
      if (isNullMarker(value)) row[field] = null;
      else if (isRow(value) && 'increment' in value)
        row[field] = Number(row[field] ?? 0) + Number(value.increment);
      else row[field] = structuredClone(value);
    }
    return row;
  };

  const insert = (name: string, data: Row): Row => {
    const isTaken = table(name).some((row) =>
      unique[name]?.every(
        (field) => data[field] != null && row[field] === data[field],
      ),
    );
    if (isTaken)
      throw Object.assign(new Error('Unique constraint failed'), {
        code: 'P2002',
      });
    created += 1;
    const now = new Date();
    const row = write(
      {
        createdAt: now,
        id: `${name}-${created}`,
        isDeleted: false,
        updatedAt: now,
      },
      data,
    );
    table(name).push(row);
    return row;
  };

  const model = (name: string) => {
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
    const update = (row: Row, data: Row) =>
      write(row, { updatedAt: new Date(), ...data });
    return {
      count: async (args: Row) => find(args).length,
      create: async (args: Row) =>
        project(name, insert(name, args.data as Row), args),
      findFirst,
      findFirstOrThrow: findOrThrow,
      findMany: async (args: Row) =>
        find(args).map((row) => project(name, row, args)),
      findUnique: findFirst,
      findUniqueOrThrow: findOrThrow,
      update: async (args: Row) => {
        const [row] = find(args);
        if (!row) throw new Error(`No ${name} to update`);
        return project(name, update(row, args.data as Row), args);
      },
      updateMany: async (args: Row) => {
        const found = find(args);
        for (const row of found) update(row, args.data as Row);
        return { count: found.length };
      },
    };
  };

  /** Puts every table back to how it is now. */
  const snapshot = () => {
    const saved = [...tables].map(([name, rows]) => ({
      name,
      rows: rows.map((row) => ({ copy: structuredClone(row), row })),
    }));
    return () => {
      for (const rows of tables.values()) rows.length = 0;
      for (const { name, rows } of saved)
        for (const { copy, row } of rows) {
          for (const field of Object.keys(row)) delete row[field];
          table(name).push(Object.assign(row, copy));
        }
    };
  };

  return { insert, model, snapshot, table };
}

/**
 * A Prisma client on in-memory tables. Transactions run one after another, and
 * one that throws leaves nothing behind.
 */
export function createInMemoryPrisma(
  tables: ReturnType<typeof createInMemoryTables>,
  { methods = {}, onQuery }: InMemoryPrismaOptions = {},
): unknown {
  const delegates = new Map<string, unknown>();
  const delegate = (name: string) => {
    const known = delegates.get(name);
    if (known) return known;
    const created = Object.fromEntries(
      Object.entries(tables.model(name)).map(([method, query]) => [
        method,
        async (args: Row = {}) => {
          await onQuery?.(`${name}.${method}`, args);
          return query(args);
        },
      ]),
    );
    delegates.set(name, created);
    return created;
  };

  let lastTransaction: Promise<unknown> = Promise.resolve();
  const clientMethods: Row = {
    $transaction: async (work: (client: unknown) => Promise<unknown>) => {
      const run = lastTransaction.then(async () => {
        const restore = tables.snapshot();
        try {
          return await work(client);
        } catch (error: unknown) {
          restore();
          throw error;
        }
      });
      lastTransaction = run.catch(() => undefined);
      return run;
    },
    ...methods,
  };
  const client: unknown = new Proxy(clientMethods, {
    get: (known, name) => {
      if (typeof name !== 'string' || name === 'then') return undefined;
      return name in known ? known[name] : delegate(name);
    },
  });
  return client;
}
