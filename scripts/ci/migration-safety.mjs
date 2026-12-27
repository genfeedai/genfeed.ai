import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const CONTRACT_AFTER_DIRECTIVE_PATTERN =
  /^--\s*genfeed-contract-after:\s*(\S+)\s*$/;
const BLOCK_COMMENTS_PATTERN = /\/\*[\s\S]*?\*\//g;
const LINE_COMMENTS_PATTERN = /\/\/[^\n]*/g;
const VALIDATE_AFTER_DIRECTIVE_PATTERN =
  /^--\s*genfeed-validate-after:\s*(\S+)\s*$/;
const PRISMA_MODEL_BLOCKS_PATTERN = /^\s*model\s+(\w+)\s*\{([\s\S]*?)^\s*\}/gm;
const PRISMA_IGNORE_MODEL_PATTERN = /@@ignore\b/;
const PRISMA_MAP_TABLE_PATTERN = /@@map\("([^"]+)"\)/;
const PRISMA_FIELD_LINES_PATTERN = /^\s*(\w+)\s+(\w+)(\?|\[\])?([^\n]*)/gm;
const PRISMA_IGNORED_OR_RELATION_FIELD_PATTERN = /@ignore\b|@relation\b/;
const PRISMA_MAP_COLUMN_PATTERN = /@map\("([^"]+)"\)/;
const PRISMA_ENUM_BLOCKS_PATTERN = /^\s*enum\s+(\w+)\s*\{([\s\S]*?)^\s*\}/gm;
const GIT_SHA_PATTERN = /^[0-9a-f]{40}$/;

const MIGRATIONS = 'packages/prisma/prisma/migrations/';
const SCHEMA = 'packages/prisma/prisma/schema.prisma';
const RELEASE = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

// Tokenize rather than regex-matching raw SQL: comments/literals cannot hide
// operations or invent them, and PostgreSQL identifiers may be quoted.
const WHITESPACE = /\s/y;
const DOLLAR_TAG = /\$(?:[A-Za-z_][\w]*)?\$/y;
const WORD = /[A-Za-z_][A-Za-z0-9_$]*/y;

// Sticky match at `index`: no substring is copied per character.
function matchAt(pattern, sql, index) {
  pattern.lastIndex = index;
  return pattern.exec(sql)?.[0];
}

// `isBodyOpaque` keeps a dollar-quoted body as one literal, for callers that read
// top-level statements: a PL/pgSQL BEGIN opens a block, not a transaction.
export function sqlTokens(sql, { isBodyOpaque = false } = {}) {
  const tokens = [];
  const comments = [];
  for (let i = 0; i < sql.length; ) {
    const char = sql[i];
    if (matchAt(WHITESPACE, sql, i)) {
      i++;
      continue;
    }
    if (sql.startsWith('--', i)) {
      const end = sql.indexOf('\n', i);
      comments.push(sql.slice(i, end < 0 ? sql.length : end));
      i = end < 0 ? sql.length : end;
      continue;
    }
    if (sql.startsWith('/*', i)) {
      let depth = 1;
      i += 2;
      while (depth && i < sql.length) {
        if (sql.startsWith('/*', i)) {
          depth++;
          i += 2;
        } else if (sql.startsWith('*/', i)) {
          depth--;
          i += 2;
        } else i++;
      }
      if (depth) throw new Error('Unterminated SQL comment');
      continue;
    }
    const dollar = matchAt(DOLLAR_TAG, sql, i);
    if (dollar) {
      const end = sql.indexOf(dollar, i + dollar.length);
      if (end < 0) throw new Error('Unterminated dollar-quoted SQL');
      const body = sql.slice(i + dollar.length, end);
      if (isBodyOpaque) tokens.push({ value: body, kind: 'literal' });
      // PL/pgSQL can execute static DDL in a DO body.
      else tokens.push(...sqlTokens(body).tokens);
      i = end + dollar.length;
      continue;
    }
    if (char === "'" || char === '"') {
      const quote = char;
      let value = '';
      let closed = false;
      i++;
      while (i < sql.length) {
        if (sql[i] === quote) {
          if (sql[i + 1] === quote) {
            value += quote;
            i += 2;
            continue;
          }
          i++;
          closed = true;
          break;
        }
        if (quote === "'" && sql[i] === '\\') {
          value += sql.slice(i, i + 2);
          i += 2;
        } else value += sql[i++];
      }
      if (!closed) throw new Error('Unterminated SQL quote');
      tokens.push({ value, kind: quote === '"' ? 'identifier' : 'literal' });
      continue;
    }
    const word = matchAt(WORD, sql, i);
    tokens.push({ value: word ?? char, kind: word ? 'word' : 'symbol' });
    i += word?.length ?? 1;
  }
  return { tokens, comments };
}

export function destructiveOperations(sql) {
  const { tokens, comments } = sqlTokens(sql);
  const keyword = (i, value) =>
    tokens[i]?.kind === 'word' && tokens[i].value.toUpperCase() === value;
  const identifier = (i) => {
    const token = tokens[i];
    if (!token || !['word', 'identifier'].includes(token.kind))
      throw new Error('Unsupported destructive SQL identifier');
    return token.kind === 'word' ? token.value.toLowerCase() : token.value;
  };
  const tableAt = (index) => {
    let table = identifier(index++);
    if (tokens[index]?.value === '.') {
      if (table !== 'public')
        throw new Error('Contract guard supports only the public schema');
      table = identifier(++index);
      index++;
    }
    return { table, index };
  };
  const operations = [];
  // `EXECUTE FUNCTION` / `EXECUTE PROCEDURE` is CREATE TRIGGER syntax naming a
  // static function, not dynamic SQL.
  if (
    tokens.some(
      (token, i) =>
        token.kind === 'word' &&
        token.value.toUpperCase() === 'EXECUTE' &&
        !['FUNCTION', 'PROCEDURE'].includes(
          tokens[i + 1]?.kind === 'word'
            ? tokens[i + 1].value.toUpperCase()
            : '',
        ),
    )
  ) {
    // Dynamic SQL can concatenate identifiers/keywords. Require a static
    // contract migration that this guard and reviewers can prove safe.
    throw new Error(
      'Dynamic EXECUTE migrations require static SQL for compatibility review',
    );
  }
  for (let i = 0; i < tokens.length; i++) {
    if (keyword(i, 'DROP') && keyword(i + 1, 'TABLE')) {
      let index = i + 2;
      if (keyword(index, 'IF') && keyword(index + 1, 'EXISTS')) index += 2;
      do {
        const parsed = tableAt(index);
        operations.push({ type: 'drop-table', table: parsed.table });
        index = parsed.index;
        if (tokens[index]?.value !== ',') break;
        index++;
      } while (index < tokens.length);
    }
    if (keyword(i, 'ALTER') && keyword(i + 1, 'TYPE')) {
      // Renaming a type retires its old name for every client built before it
      // (Prisma casts enum parameters by type name). RENAME VALUE/ATTRIBUTE
      // and ADD VALUE are not classified.
      const parsed = tableAt(i + 2);
      if (keyword(parsed.index, 'RENAME') && keyword(parsed.index + 1, 'TO')) {
        operations.push({ type: 'rename-enum', enumName: parsed.table });
      }
      continue;
    }
    if (!keyword(i, 'ALTER') || !keyword(i + 1, 'TABLE')) continue;
    let index = i + 2;
    if (keyword(index, 'IF') && keyword(index + 1, 'EXISTS')) index += 2;
    if (keyword(index, 'ONLY')) index++;
    const parsed = tableAt(index);
    const table = parsed.table;
    const start = parsed.index + (tokens[parsed.index]?.value === '*' ? 1 : 0);
    for (
      let j = start;
      j < tokens.length &&
      !(tokens[j].kind === 'symbol' && tokens[j].value === ';');
      j++
    ) {
      const isAction =
        j === start ||
        (tokens[j - 1]?.kind === 'symbol' && tokens[j - 1]?.value === ',');
      if (
        isAction &&
        keyword(j, 'DROP') &&
        !['CONSTRAINT', 'IDENTITY', 'EXPRESSION'].some((word) =>
          keyword(j + 1, word),
        )
      ) {
        let column = j + 1;
        if (keyword(column, 'COLUMN')) column++;
        if (keyword(column, 'IF') && keyword(column + 1, 'EXISTS')) column += 2;
        operations.push({
          type: 'drop-column',
          table,
          column: identifier(column),
        });
      }
      if (isAction && keyword(j, 'RENAME') && !keyword(j + 1, 'CONSTRAINT')) {
        // A rename retires the old name for every client built before it.
        if (keyword(j + 1, 'TO')) {
          operations.push({ type: 'rename-table', table });
        } else {
          let column = j + 1;
          if (keyword(column, 'COLUMN')) column++;
          operations.push({
            type: 'rename-column',
            table,
            column: identifier(column),
          });
        }
      }
      if (isAction && keyword(j, 'ALTER')) {
        let column = j + 1;
        if (keyword(column, 'COLUMN')) column++;
        if (
          keyword(column + 1, 'SET') &&
          keyword(column + 2, 'NOT') &&
          keyword(column + 3, 'NULL')
        ) {
          operations.push({
            type: 'not-null',
            table,
            column: identifier(column),
          });
        }
      }
    }
  }
  const markers = comments.flatMap((comment) => {
    const match = comment.match(CONTRACT_AFTER_DIRECTIVE_PATTERN);
    return match ? [match[1]] : [];
  });
  return { operations, markers };
}

// A key added NOT VALID checks new writes only; `VALIDATE CONSTRAINT` then fails on
// any old row that breaks it. A database that holds one cannot finish the upgrade,
// and Prisma refuses every later deploy until it is resolved by hand. So the
// validation ships in a later release than the key, after the key has been
// enforcing writes in a published release (self-hosted upgrades list the rows first:
// packages/prisma/prisma/preflight/validated-keys.mjs).
export function constraintActions(sql) {
  const { tokens, comments } = sqlTokens(sql);
  const keyword = (i, value) =>
    tokens[i]?.kind === 'word' && tokens[i].value.toUpperCase() === value;
  const name = (i) => {
    const token = tokens[i];
    if (!token || !['word', 'identifier'].includes(token.kind))
      throw new Error('Unsupported constraint SQL identifier');
    return token.kind === 'word' ? token.value.toLowerCase() : token.value;
  };
  const validated = [];
  const notValid = [];
  for (let i = 0; i < tokens.length; i++) {
    if (!keyword(i, 'ALTER') || !keyword(i + 1, 'TABLE')) continue;
    let index = i + 2;
    if (keyword(index, 'IF') && keyword(index + 1, 'EXISTS')) index += 2;
    if (keyword(index, 'ONLY')) index++;
    let table = name(index++);
    if (tokens[index]?.value === '.') {
      if (table !== 'public')
        throw new Error('Contract guard supports only the public schema');
      table = name(++index);
      index++;
    }
    let depth = 0;
    let action = index;
    for (let j = index; j <= tokens.length; j++) {
      const token = tokens[j];
      const isEnd =
        !token ||
        (depth === 0 && token.kind === 'symbol' && token.value === ';');
      const isSplit =
        depth === 0 && token?.kind === 'symbol' && token.value === ',';
      if (token?.kind === 'symbol' && token.value === '(') depth++;
      if (token?.kind === 'symbol' && token.value === ')') depth--;
      if (!isEnd && !isSplit) continue;
      if (keyword(action, 'VALIDATE') && keyword(action + 1, 'CONSTRAINT')) {
        validated.push({ table, constraint: name(action + 2) });
      }
      if (keyword(action, 'ADD') && keyword(action + 1, 'CONSTRAINT')) {
        for (let k = action + 2; k < j; k++) {
          if (keyword(k, 'NOT') && keyword(k + 1, 'VALID')) {
            notValid.push({ table, constraint: name(action + 2) });
            break;
          }
        }
      }
      action = j + 1;
      if (isEnd) break;
    }
  }
  const markers = comments.flatMap((comment) => {
    const match = comment.match(VALIDATE_AFTER_DIRECTIVE_PATTERN);
    return match ? [match[1]] : [];
  });
  return { validated, notValid, markers };
}

// `releaseNotValid` is the list a published release added NOT VALID; omit it to
// check the marker alone.
export function validateValidation(sql, releaseNotValid) {
  const { validated, markers } = constraintActions(sql);
  if (!validated.length) return null;
  if (markers.length !== 1 || !RELEASE.test(markers[0])) {
    throw new Error(
      'VALIDATE CONSTRAINT requires exactly one -- genfeed-validate-after: vX.Y.Z marker naming the release that already holds the NOT VALID key',
    );
  }
  if (releaseNotValid !== undefined) {
    const held = new Set(
      releaseNotValid.map(({ table, constraint }) => `${table}.${constraint}`),
    );
    for (const { table, constraint } of validated) {
      if (!held.has(`${table}.${constraint}`)) {
        throw new Error(
          `${markers[0]} does not add ${table}.${constraint} NOT VALID; validate a key in a later release than the one that adds it`,
        );
      }
    }
  }
  return markers[0];
}

const SET_LOCAL_HELP = `Prisma runs each statement on its own, and PostgreSQL ignores SET LOCAL outside a transaction. Put it in one with the statements it covers:

  BEGIN;
  SET LOCAL lock_timeout = '5s';
  ALTER TABLE "examples" ADD COLUMN "note" TEXT;
  COMMIT;
`;

const CONCURRENT_INDEX_HELP = `PostgreSQL cannot run it inside a transaction. Move it to its own migration, without BEGIN and COMMIT:

  CREATE INDEX CONCURRENTLY IF NOT EXISTS "examples_note_idx" ON "examples" ("note");
`;

// SET LOCAL needs a transaction that commits in the same file; CREATE INDEX
// CONCURRENTLY must stay out of one.
export function validateTransactions(sql) {
  const { tokens } = sqlTokens(sql, { isBodyOpaque: true });
  const statements = [[]];
  for (const { kind, value } of tokens) {
    if (kind === 'symbol' && value === ';') statements.push([]);
    // Quoted text can never read as a keyword.
    else statements.at(-1).push(kind === 'word' ? value.toUpperCase() : '');
  }
  const refuseSetLocal = (setting) => {
    throw new Error(
      `SET LOCAL ${setting} is outside BEGIN … COMMIT. ${SET_LOCAL_HELP}`,
    );
  };
  let isOpen = false;
  // First SET LOCAL of the open transaction, until its COMMIT is found.
  let pendingSetting = null;
  for (const words of statements) {
    const [first, second, third] = words;
    if (first === 'BEGIN' || (first === 'START' && second === 'TRANSACTION')) {
      isOpen = true;
    } else if (first === 'COMMIT' || first === 'END') {
      isOpen = words.some(
        (word, i) => word === 'CHAIN' && words[i - 1] === 'AND',
      );
      pendingSetting = null;
    } else if (
      first === 'ABORT' ||
      (first === 'ROLLBACK' && !words.includes('TO'))
    ) {
      if (pendingSetting !== null) refuseSetLocal(pendingSetting);
      isOpen = false;
    } else if (first === 'SET' && second === 'LOCAL') {
      const setting = (third ?? '').toLowerCase();
      if (!isOpen) refuseSetLocal(setting);
      pendingSetting ??= setting;
    } else if (
      isOpen &&
      first === 'CREATE' &&
      words[second === 'UNIQUE' ? 2 : 1] === 'INDEX' &&
      words[second === 'UNIQUE' ? 3 : 2] === 'CONCURRENTLY'
    ) {
      throw new Error(
        `CREATE INDEX CONCURRENTLY is inside BEGIN … COMMIT. ${CONCURRENT_INDEX_HELP}`,
      );
    }
  }
  if (pendingSetting !== null) refuseSetLocal(pendingSetting);
}

export function prismaTables(schema) {
  const tables = new Map();
  const clean = schema
    .replace(BLOCK_COMMENTS_PATTERN, '')
    .replace(LINE_COMMENTS_PATTERN, '');
  for (const model of clean.matchAll(PRISMA_MODEL_BLOCKS_PATTERN)) {
    const body = model[2];
    if (PRISMA_IGNORE_MODEL_PATTERN.test(body)) continue;
    const table = body.match(PRISMA_MAP_TABLE_PATTERN)?.[1] ?? model[1];
    const fields = new Map();
    for (const field of body.matchAll(PRISMA_FIELD_LINES_PATTERN)) {
      if (PRISMA_IGNORED_OR_RELATION_FIELD_PATTERN.test(field[4])) continue;
      fields.set(field[4].match(PRISMA_MAP_COLUMN_PATTERN)?.[1] ?? field[1], {
        isOptional: field[3] === '?',
      });
    }
    tables.set(table, fields);
  }
  if (!tables.size)
    throw new Error(
      'Cannot prove generated client schema: no parsed Prisma models',
    );
  return tables;
}

// Database type names of Prisma enums: `@@map` overrides the enum name.
export function prismaEnums(schema) {
  const enums = new Set();
  const clean = schema
    .replace(BLOCK_COMMENTS_PATTERN, '')
    .replace(LINE_COMMENTS_PATTERN, '');
  for (const block of clean.matchAll(PRISMA_ENUM_BLOCKS_PATTERN)) {
    enums.add(block[2].match(PRISMA_MAP_TABLE_PATTERN)?.[1] ?? block[1]);
  }
  return enums;
}

export function validateContract(sql, releaseSchema) {
  const { operations, markers } = destructiveOperations(sql);
  if (!operations.length) return null;
  if (markers.length !== 1 || !RELEASE.test(markers[0])) {
    throw new Error(
      'Destructive SQL requires exactly one -- genfeed-contract-after: vX.Y.Z marker',
    );
  }
  if (releaseSchema !== undefined) {
    const tables = prismaTables(releaseSchema);
    const enums = prismaEnums(releaseSchema);
    for (const operation of operations) {
      if (operation.type === 'rename-enum') {
        if (enums.has(operation.enumName)) {
          throw new Error(
            `${markers[0]} Prisma client is incompatible with ${operation.type} ${operation.enumName}`,
          );
        }
        continue;
      }
      const fields = tables.get(operation.table);
      const label = `${operation.table}${operation.column ? `.${operation.column}` : ''}`;
      if (
        operation.type === 'drop-table' || operation.type === 'rename-table'
          ? fields
          : operation.type === 'drop-column' ||
              operation.type === 'rename-column'
            ? fields?.has(operation.column)
            : fields &&
              (!fields.has(operation.column) ||
                fields.get(operation.column).isOptional)
      ) {
        throw new Error(
          `${markers[0]} Prisma client is incompatible with ${operation.type} ${label}`,
        );
      }
    }
  }
  return markers[0];
}

export function checkMigrations({
  base,
  cwd = process.cwd(),
  git = execFileSync,
  read = readFileSync,
  release = execFileSync,
  repository = 'genfeedai/genfeed.ai',
}) {
  const runGit = (args) => git('git', args, { cwd, encoding: 'utf8' }).trim();
  const baseSha = runGit(['rev-parse', '--verify', `${base}^{commit}`]);
  if (!GIT_SHA_PATTERN.test(baseSha))
    throw new Error('Invalid migration diff base');
  const changed = runGit([
    'diff',
    '--name-status',
    '--no-renames',
    baseSha,
    'HEAD',
    '--',
    MIGRATIONS,
  ]);
  const verified = new Map();
  const published = new Set();
  const assertPublished = (tag) => {
    if (published.has(tag)) return;
    const release_ = JSON.parse(
      release('gh', ['api', `repos/${repository}/releases/tags/${tag}`], {
        cwd,
        encoding: 'utf8',
      }),
    );
    if (
      release_.draft ||
      release_.prerelease ||
      release_.tag_name !== tag ||
      !release_.published_at
    )
      throw new Error(`${tag} must be a published stable release`);
    runGit([
      'merge-base',
      '--is-ancestor',
      `refs/tags/${tag}^{commit}`,
      baseSha,
    ]);
    published.add(tag);
  };
  // Constraints a published release added NOT VALID, read from its migrations.
  const releaseNotValid = new Map();
  const notValidIn = (tag) => {
    if (releaseNotValid.has(tag)) return releaseNotValid.get(tag);
    let files = '';
    try {
      files = runGit([
        'grep',
        '--files-with-matches',
        '--ignore-case',
        '--fixed-strings',
        'not valid',
        `refs/tags/${tag}`,
        '--',
        MIGRATIONS,
      ]);
    } catch (error) {
      // git grep exits 1 when nothing matches: the release added no such key.
      if (error.status !== 1) throw error;
    }
    const held = files
      .split('\n')
      .filter((entry) => entry.endsWith('/migration.sql'))
      .flatMap((entry) => constraintActions(runGit(['show', entry])).notValid);
    releaseNotValid.set(tag, held);
    return held;
  };
  for (const row of changed.split('\n').filter(Boolean)) {
    const [status, file] = row.split('\t');
    if (!file?.endsWith('/migration.sql')) continue;
    if (status !== 'A')
      throw new Error(`Applied migration SQL is immutable: ${file}`);
    const sql = read(`${cwd}/${file}`, 'utf8');
    const validateTag = validateValidation(sql);
    if (validateTag) {
      assertPublished(validateTag);
      validateValidation(sql, notValidIn(validateTag));
    }
    const tag = validateContract(sql);
    if (!tag) continue;
    assertPublished(tag);
    if (!verified.has(tag))
      verified.set(tag, runGit(['show', `refs/tags/${tag}:${SCHEMA}`]));
    validateContract(sql, verified.get(tag));
  }
  return changed.split('\n').filter(Boolean).length;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const { values } = parseArgs({ options: { base: { type: 'string' } } });
  try {
    if (!values.base)
      throw new Error(
        '--base is required; never retroactively rewrite migration history',
      );
    const count = checkMigrations({ base: values.base });
    process.stdout.write(
      `Migration safety verified (${count} changed files).\n`,
    );
  } catch (error) {
    process.stderr.write(`Migration safety: ${error.message}\n`);
    process.exitCode = 1;
  }
}
