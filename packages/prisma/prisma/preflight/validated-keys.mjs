// Lists the rows that would make a pending `VALIDATE CONSTRAINT` fail, before
// `prisma migrate deploy` runs it.
//
// Why: a key added NOT VALID checks new writes only. A database that holds one
// old row breaking the key fails the migration that validates it, and Prisma then
// refuses every later deploy until the failed migration is resolved by hand. The
// self-hosted entrypoint runs this first, so the operator sees the rows and the
// repair steps (docs/deployment-data-upgrades.md) instead of a failed upgrade.
//
// Plain .mjs on purpose: the runtime image carries packages/prisma/prisma and `pg`,
// not the repository scripts.
//
// Exit codes: 0 no row breaks a pending key, 2 rows break at least one key,
// 1 the check could not run (the entrypoint then lets `migrate deploy` decide).
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const EXIT_CLEAN = 0;
export const EXIT_UNCHECKED = 1;
export const EXIT_VIOLATIONS = 2;

const SAMPLE_ROWS = 20;
const NAME = '(?:"((?:[^"]|"")+)"|([A-Za-z_][A-Za-z0-9_$]*))';
const STATEMENT_PATTERN = new RegExp(
  [
    // 1,2: table of the ALTER TABLE
    `ALTER\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?(?:ONLY\\s+)?(?:public\\.)?${NAME}`,
    // 3,4: constraint added; 5: referencing columns; 6,7: parent table; 8: parent columns
    `ADD\\s+CONSTRAINT\\s+${NAME}\\s+FOREIGN\\s+KEY\\s*\\(([^)]*)\\)\\s*REFERENCES\\s+(?:public\\.)?${NAME}\\s*\\(([^)]*)\\)`,
    // 9,10: constraint validated
    `VALIDATE\\s+CONSTRAINT\\s+${NAME}`,
  ].join('|'),
  'gi',
);

const identifier = (quoted, bare) =>
  quoted === undefined ? bare.toLowerCase() : quoted.replaceAll('""', '"');
const columnList = (list) =>
  [...list.matchAll(new RegExp(NAME, 'g'))].map((m) => identifier(m[1], m[2]));
const quote = (name) => `"${name.replaceAll('"', '""')}"`;

function withoutComments(sql) {
  return sql.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ');
}

export function readMigrations(directory) {
  return readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .map((name) => ({
      name,
      sql: readFileSync(join(directory, name, 'migration.sql'), 'utf8'),
    }));
}

// Foreign keys added by any migration, and the constraints each migration
// validates, in migration order. A later definition of a name replaces an earlier.
export function parseMigrations(migrations) {
  const keys = new Map();
  const validations = [];
  for (const { name: migration, sql } of migrations) {
    let table;
    for (const match of withoutComments(sql).matchAll(STATEMENT_PATTERN)) {
      if (match[1] !== undefined || match[2] !== undefined) {
        table = identifier(match[1], match[2]);
      } else if (match[3] !== undefined || match[4] !== undefined) {
        keys.set(identifier(match[3], match[4]), {
          columns: columnList(match[5]),
          migration,
          parentColumns: columnList(match[8]),
          parentTable: identifier(match[6], match[7]),
          table,
        });
      } else {
        validations.push({
          constraint: identifier(match[9], match[10]),
          migration,
          table,
        });
      }
    }
  }
  return { keys, validations };
}

// The validations of migrations the database has not finished applying.
export function pendingValidations(parsed, appliedMigrations) {
  const applied = new Set(appliedMigrations);
  return parsed.validations.filter(({ migration }) => !applied.has(migration));
}

// MATCH SIMPLE, like the key itself: a row with any null key column is never
// checked, so it never breaks the key.
export function violationQueries(key) {
  const join = key.columns
    .map(
      (column, i) =>
        `parent.${quote(key.parentColumns[i])} = child.${quote(column)}`,
    )
    .join(' AND ');
  const from =
    `FROM ${quote(key.table)} child WHERE ` +
    key.columns
      .map((column) => `child.${quote(column)} IS NOT NULL`)
      .join(' AND ') +
    ` AND NOT EXISTS (SELECT 1 FROM ${quote(key.parentTable)} parent WHERE ${join})`;
  const shown = [...new Set(['id', ...key.columns])];
  return {
    count: `SELECT count(*)::int AS count ${from}`,
    sample:
      `SELECT ${shown.map((column) => `child.${quote(column)}::text AS ${quote(column)}`).join(', ')} ` +
      `${from} ORDER BY 1 LIMIT ${SAMPLE_ROWS}`,
  };
}

async function existingColumns(client, tables) {
  const { rows } = await client.query(
    `SELECT table_name, column_name FROM information_schema.columns
     WHERE table_schema = current_schema() AND table_name = ANY($1)`,
    [tables],
  );
  const columns = new Map();
  for (const row of rows) {
    columns.set(row.table_name, [
      ...(columns.get(row.table_name) ?? []),
      row.column_name,
    ]);
  }
  return columns;
}

async function appliedMigrations(client) {
  const { rows: tables } = await client.query(
    `SELECT 1 FROM information_schema.tables
     WHERE table_schema = current_schema() AND table_name = '_prisma_migrations'`,
  );
  if (!tables.length) return [];
  const { rows } = await client.query(
    `SELECT migration_name FROM _prisma_migrations
     WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`,
  );
  return rows.map((row) => row.migration_name);
}

// Checks every pending validation against the live rows. Never writes.
export async function findViolations({ client, migrations }) {
  const parsed = parseMigrations(migrations);
  const pending = pendingValidations(parsed, await appliedMigrations(client));
  const results = [];
  const wanted = new Set();
  for (const { constraint } of pending) {
    const key = parsed.keys.get(constraint);
    if (key) {
      wanted.add(key.table);
      wanted.add(key.parentTable);
    }
  }
  const columns = await existingColumns(client, [...wanted]);
  for (const { constraint, migration } of pending) {
    const key = parsed.keys.get(constraint);
    if (!key) {
      results.push({ constraint, migration, status: 'unsupported' });
      continue;
    }
    const present = (table, wantedColumns) =>
      wantedColumns.every((column) => columns.get(table)?.includes(column));
    // A table or column a pending migration creates holds no old row to check.
    if (
      !present(key.table, key.columns) ||
      !present(key.parentTable, key.parentColumns)
    ) {
      results.push({ constraint, key, migration, status: 'not-yet-created' });
      continue;
    }
    const queries = violationQueries(key);
    const [{ count }] = (await client.query(queries.count)).rows;
    results.push({
      constraint,
      count,
      key,
      migration,
      query: queries.sample,
      rows: count ? (await client.query(queries.sample)).rows : [],
      status: count ? 'violations' : 'clean',
    });
  }
  return results;
}

export function report(results) {
  const broken = results.filter((result) => result.status === 'violations');
  const lines = [];
  for (const result of results.filter((r) => r.status === 'unsupported')) {
    lines.push(
      `[preflight] ${result.constraint} (${result.migration}): not a foreign key this check knows, not checked.`,
    );
  }
  if (!broken.length) {
    lines.push(
      `[preflight] No row breaks a key that a pending migration validates (${results.length} checked).`,
    );
    return lines.join('\n');
  }
  lines.push(
    `[preflight] ${broken.length} key(s) that a pending migration validates are broken by existing rows.`,
    '[preflight] The upgrade would fail and Prisma would refuse every later deploy until it is resolved by hand.',
  );
  for (const result of broken) {
    const { key } = result;
    lines.push(
      '',
      `${result.constraint} (validated by ${result.migration}): ${result.count} row(s) in "${key.table}" (${key.columns.join(', ')}) have no matching row in "${key.parentTable}" (${key.parentColumns.join(', ')}).`,
      `Rows (first ${SAMPLE_ROWS}): ${JSON.stringify(result.rows)}`,
      `Inspect them with: ${result.query}`,
    );
  }
  lines.push(
    '',
    '[preflight] Repair these rows, then start again. Steps: docs/deployment-data-upgrades.md, "A key that a migration validates".',
  );
  return lines.join('\n');
}

export async function main({
  connectionString = process.env.DATABASE_URL,
  directory = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations'),
  log = (line) => process.stdout.write(`${line}\n`),
} = {}) {
  if (!connectionString) {
    log('[preflight] DATABASE_URL is not set; key check skipped.');
    return EXIT_UNCHECKED;
  }
  const { default: pg } = await import('pg');
  const client = new pg.Client({ connectionString });
  try {
    await client.connect();
    const results = await findViolations({
      client,
      migrations: readMigrations(directory),
    });
    log(report(results));
    return results.some((result) => result.status === 'violations')
      ? EXIT_VIOLATIONS
      : EXIT_CLEAN;
  } catch (error) {
    log(`[preflight] Key check could not run: ${error.message}`);
    return EXIT_UNCHECKED;
  } finally {
    await client.end().catch(() => {});
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  process.exitCode = await main();
}
