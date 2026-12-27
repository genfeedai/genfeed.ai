import assert from 'node:assert/strict';
import test from 'node:test';
import {
  changedMigrationFiles,
  checkMigrationFiles,
} from './check-migration-safety.mjs';

const dir = 'packages/prisma/prisma/migrations';
const check = (sqlByFile) =>
  checkMigrationFiles({
    files: Object.keys(sqlByFile),
    read: (file) => sqlByFile[file],
  });

test('fails a migration with dynamic EXECUTE, naming the file and operation', () => {
  const file = `${dir}/20260101_dyn/migration.sql`;
  const failures = check({
    [file]: 'DO $$ BEGIN EXECUTE \'DROP TABLE "examples"\'; END $$;',
  });
  assert.equal(failures.length, 1);
  assert.equal(failures[0].file, file);
  assert.match(failures[0].message, /Dynamic EXECUTE/);
});

test('passes CREATE TRIGGER ... EXECUTE FUNCTION', () => {
  const failures = check({
    [`${dir}/20260101_trg/migration.sql`]:
      'CREATE TRIGGER "t" BEFORE INSERT ON "x" FOR EACH ROW EXECUTE FUNCTION "f"();',
  });
  assert.deepEqual(failures, []);
});

test('fails destructive SQL without a contract marker', () => {
  const failures = check({
    [`${dir}/20260101_drop/migration.sql`]: 'DROP TABLE "examples";',
  });
  assert.equal(failures.length, 1);
  assert.match(failures[0].message, /genfeed-contract-after/);
});

const messages = (sql) =>
  check({ [`${dir}/20260101_tx/migration.sql`]: sql }).map(
    ({ message }) => message,
  );

for (const [name, sql] of [
  ['with no transaction', "SET LOCAL lock_timeout = '5s'; SELECT 1;"],
  ['before BEGIN', "SET LOCAL lock_timeout = '5s'; BEGIN; SELECT 1; COMMIT;"],
  ['after COMMIT', "BEGIN; SELECT 1; COMMIT; SET LOCAL lock_timeout = '5s';"],
  ['without a COMMIT', "BEGIN; SET LOCAL lock_timeout = '5s'; SELECT 1;"],
  [
    'in a rolled back transaction',
    "BEGIN; SET LOCAL lock_timeout = '5s'; ROLLBACK;",
  ],
  [
    'between two transactions',
    "BEGIN; SELECT 1; COMMIT; SET LOCAL lock_timeout = '5s'; BEGIN; SELECT 2; COMMIT;",
  ],
  [
    'after a DO block, whose BEGIN opens no transaction',
    "DO $$ BEGIN PERFORM 1; END $$; set local lock_timeout = '5s';",
  ],
  [
    'after a commented out BEGIN',
    "-- BEGIN;\n/* BEGIN; */ SET LOCAL lock_timeout = '5s'; COMMIT;",
  ],
]) {
  test(`refuses SET LOCAL ${name} and shows what to write`, () => {
    const found = messages(sql);
    assert.equal(found.length, 1);
    assert.match(found[0], /SET LOCAL lock_timeout is outside BEGIN … COMMIT/);
    assert.match(found[0], /BEGIN;\n\s+SET LOCAL [^\n]+\n[^\n]+\n\s+COMMIT;/);
  });
}

for (const [name, sql] of [
  [
    'inside BEGIN and COMMIT',
    "BEGIN; SET LOCAL lock_timeout = '5s'; SELECT 1; COMMIT;",
  ],
  [
    'inside START TRANSACTION and END',
    "start transaction; set local lock_timeout = '5s'; SELECT 1; end;",
  ],
  [
    'inside every one of several transactions',
    "BEGIN; SET LOCAL lock_timeout = '5s'; COMMIT; SELECT 1; BEGIN; SET LOCAL lock_timeout = '1s'; COMMIT;",
  ],
  [
    'after ROLLBACK TO SAVEPOINT, which keeps the transaction open',
    "BEGIN; SAVEPOINT a; ROLLBACK TO SAVEPOINT a; SET LOCAL lock_timeout = '5s'; COMMIT;",
  ],
  [
    'after a DO block in the transaction',
    "BEGIN; DO $$ BEGIN PERFORM 1; END; $$; SET LOCAL lock_timeout = '5s'; COMMIT;",
  ],
  [
    'only in comments and strings',
    '-- SET LOCAL a = 1;\n/* SET LOCAL b = 1; */ SELECT \'; SET LOCAL c = 1;\', "SET LOCAL", $$; SET LOCAL d = 1;$$;',
  ],
]) {
  test(`accepts SET LOCAL ${name}`, () => {
    assert.deepEqual(messages(sql), []);
  });
}

test('refuses CREATE INDEX CONCURRENTLY inside a transaction and shows what to write', () => {
  for (const kind of ['INDEX', 'UNIQUE INDEX']) {
    const found = messages(
      `BEGIN; SELECT 1; COMMIT; BEGIN; CREATE ${kind} CONCURRENTLY "i" ON "x" ("a"); COMMIT;`,
    );
    assert.equal(found.length, 1);
    assert.match(
      found[0],
      /CREATE INDEX CONCURRENTLY is inside BEGIN … COMMIT/,
    );
    assert.match(found[0], /\n\s+CREATE INDEX CONCURRENTLY IF NOT EXISTS/);
  }
});

test('accepts concurrent index builds outside and plain ones inside a transaction', () => {
  assert.deepEqual(
    messages(
      'BEGIN; CREATE INDEX "i" ON "x" ("a"); -- CREATE INDEX CONCURRENTLY\nCOMMIT; CREATE INDEX CONCURRENTLY "j" ON "x" ("b");',
    ),
    [],
  );
});

test('scans only migrations changed against the base', () => {
  const calls = [];
  const git = (args) => {
    calls.push(args);
    if (args[0] === 'rev-parse') return 'abc';
    return [
      `${dir}/20260102_new/migration.sql`,
      `${dir}/migration_lock.toml`,
    ].join('\n');
  };
  const files = changedMigrationFiles({ base: 'origin/master', git });
  assert.deepEqual(files, [`${dir}/20260102_new/migration.sql`]);
  const diff = calls.find((args) => args[0] === 'diff');
  assert.ok(diff.includes('origin/master...HEAD'));
});

test('fails closed when the base cannot be resolved', () => {
  const git = () => {
    throw new Error('bad revision');
  };
  assert.throws(
    () => changedMigrationFiles({ base: 'deadbeef', env: {}, git }),
    /Cannot resolve migration diff base/,
  );
});

test('fails closed when the diff fails (no merge base)', () => {
  const git = (args) => {
    if (args[0] === 'diff') throw new Error('no merge base');
    return 'abc';
  };
  assert.throws(
    () => changedMigrationFiles({ base: 'abc', env: {}, git }),
    /git diff abc\.\.\.HEAD failed/,
  );
});

test('a multi-commit range scans every changed migration', () => {
  const git = (args) =>
    args[0] === 'diff'
      ? [
          `${dir}/20260101_a/migration.sql`,
          `${dir}/20260102_b/migration.sql`,
        ].join('\n')
      : 'abc';
  assert.deepEqual(changedMigrationFiles({ base: 'abc', env: {}, git }), [
    `${dir}/20260101_a/migration.sql`,
    `${dir}/20260102_b/migration.sql`,
  ]);
});

test('no requested base is an explicit skip, not a verified pass', () => {
  assert.equal(changedMigrationFiles({ env: {}, git: () => '' }), null);
});

test('CI_BASE_SHA is used when no --base is given', () => {
  const calls = [];
  const git = (args) => {
    calls.push(args);
    return '';
  };
  changedMigrationFiles({ env: { CI_BASE_SHA: 'cafe' }, git });
  assert.ok(calls.some((args) => args.includes('cafe...HEAD')));
});
