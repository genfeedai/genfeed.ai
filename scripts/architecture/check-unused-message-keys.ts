/**
 * Unused message keys (#11701).
 *
 * `apps/web/messages/en` holds every string the product shows. A key that no
 * source file reads is carried through the catalog, the translation gate and
 * every review for nothing. This check fails when a key has no static
 * reference anywhere in the source.
 *
 * A key counts as read when any string literal or word in `apps` or `packages`
 * (specs included: a catalog test that reads a group keeps it):
 *
 * - is the key's last segment (`t('back')` under `useTranslations('loginForm')`),
 * - ends with the key's last two segments (`t('loginForm.back')`), or
 * - is a template literal whose fixed start or end fits the key
 *   (`` t(`status.${state}`) ``), so a key built at run time is never reported.
 *
 * The match is deliberately generous: a short word such as `title` is read
 * somewhere, so the check reports a lower bound, never a key that is in use.
 * A key that is only read through a name this check cannot see goes in
 * `unused-message-keys.baseline.json`, which can only shrink.
 *
 *   bun run check:unused-message-keys
 *   bun run check:unused-message-keys --delete   # remove the unused keys
 */

import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');
const MESSAGES_DIR = path.join(ROOT, 'apps/web/messages/en');
const BASELINE_PATH = path.join(
  ROOT,
  'scripts/architecture/unused-message-keys.baseline.json',
);

const SOURCE_FILE = /\.(?:[cm]?[jt]sx?)$/u;
const NOT_SOURCE = /(?:\.d\.ts$|(?:^|\/)(?:node_modules|dist)\/)/u;
const STRING_LITERAL = /(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/gu;
/**
 * A bare word or dotted path. Quote pairing cannot be trusted across a whole
 * file (an apostrophe in a comment or in JSX text shifts every pair after it),
 * so a key is also read when its name stands as a token anywhere in the file.
 */
const TOKEN = /[\w$-]+(?:\.[\w$-]+)*/gu;
/** A template piece shorter than this fits too many keys to prove anything. */
const MIN_TEMPLATE_PIECE = 3;

export type MessageKey = {
  /** Path of the message file under `apps/web/messages/en`. */
  file: string;
  /** Dotted path of the leaf inside that file. */
  key: string;
};

export type SourceUsage = {
  /** Every string literal, whole. */
  literals: ReadonlySet<string>;
  /** The last two dot-separated segments of every literal that has two. */
  lastTwo: ReadonlySet<string>;
  /** Fixed starts of template literals that have a hole. */
  templateStarts: ReadonlySet<string>;
  /** Fixed ends of template literals that have a hole. */
  templateEnds: ReadonlySet<string>;
};

export type UnusedKeyViolation = {
  entry: string;
  message: string;
  type: 'new' | 'stale';
};

export function entryOf({ file, key }: MessageKey): string {
  return `${file}|${key}`;
}

function collectLeaves(
  value: unknown,
  trail: readonly string[],
  into: string[],
): void {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    for (const [name, child] of Object.entries(value)) {
      collectLeaves(child, [...trail, name], into);
    }
    return;
  }

  into.push(trail.join('.'));
}

export function messageFiles(): string[] {
  return [
    'agent.json',
    'common.json',
    'ui.json',
    ...readdirSync(path.join(MESSAGES_DIR, 'pages'))
      .filter((name) => name.endsWith('.json'))
      .sort()
      .map((name) => `pages/${name}`),
  ];
}

export function readMessageKeys(): MessageKey[] {
  return messageFiles().flatMap((file) => {
    const leaves: string[] = [];
    collectLeaves(
      JSON.parse(readFileSync(path.join(MESSAGES_DIR, file), 'utf8')),
      [],
      leaves,
    );
    return leaves.map((key) => ({ file, key }));
  });
}

export function scanSource(sources: Iterable<string>): SourceUsage {
  const literals = new Set<string>();
  const lastTwo = new Set<string>();
  const templateStarts = new Set<string>();
  const templateEnds = new Set<string>();

  for (const source of sources) {
    for (const match of source.matchAll(TOKEN)) {
      const token = match[0];
      literals.add(token);
      const parts = token.split('.');
      if (parts.length >= 2) lastTwo.add(parts.slice(-2).join('.'));
    }

    for (const match of source.matchAll(STRING_LITERAL)) {
      const quote = match[1];
      const value = match[2] ?? '';
      literals.add(value);

      const segments = value.split('.');
      if (segments.length >= 2) {
        lastTwo.add(segments.slice(-2).join('.'));
      }

      if (quote === '`' && value.includes('${')) {
        const start = value.slice(0, value.indexOf('${'));
        const end = value.slice(value.lastIndexOf('}') + 1);
        if (start.length >= MIN_TEMPLATE_PIECE) templateStarts.add(start);
        if (end.length >= MIN_TEMPLATE_PIECE) templateEnds.add(end);
      }
    }
  }

  return { lastTwo, literals, templateEnds, templateStarts };
}

export function isKeyRead(key: string, usage: SourceUsage): boolean {
  const segments = key.split('.');
  const last = segments[segments.length - 1] ?? key;

  if (usage.literals.has(last)) return true;
  if (segments.length >= 2 && usage.lastTwo.has(segments.slice(-2).join('.'))) {
    return true;
  }

  for (const start of usage.templateStarts) {
    if (key.startsWith(start) || `.${key}`.includes(`.${start}`)) return true;
  }
  for (const end of usage.templateEnds) {
    if (key.endsWith(end)) return true;
  }

  return false;
}

export function findUnusedKeys(
  keys: readonly MessageKey[],
  usage: SourceUsage,
): MessageKey[] {
  return keys.filter(({ key }) => !isKeyRead(key, usage));
}

export function evaluateUnusedKeys(
  allowed: readonly string[],
  unused: readonly MessageKey[],
  existing: ReadonlySet<string>,
): UnusedKeyViolation[] {
  const allowedSet = new Set(allowed);
  const unusedEntries = new Set(unused.map(entryOf));
  const violations: UnusedKeyViolation[] = [];

  for (const entry of unusedEntries) {
    if (!allowedSet.has(entry)) {
      violations.push({
        entry,
        message: `${entry}: no source file reads this message key. Delete it from apps/web/messages/en (bun run check:unused-message-keys --delete), or read it.`,
        type: 'new',
      });
    }
  }

  for (const entry of allowed) {
    if (!existing.has(entry) || !unusedEntries.has(entry)) {
      violations.push({
        entry,
        message: `${entry}: allowed as unused but it is read or gone. Remove it from unused-message-keys.baseline.json.`,
        type: 'stale',
      });
    }
  }

  return violations;
}

function readSources(): string[] {
  const tracked = execFileSync(
    'git',
    ['ls-files', '-z', '--', 'apps', 'packages'],
    {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    },
  )
    .split('\0')
    .filter((file) => SOURCE_FILE.test(file) && !NOT_SOURCE.test(file));

  return tracked.map((file) => readFileSync(path.join(ROOT, file), 'utf8'));
}

export function readAllowance(): string[] {
  const parsed = JSON.parse(readFileSync(BASELINE_PATH, 'utf8')) as {
    keys?: string[];
  };
  return parsed.keys ?? [];
}

function deleteKeys(unused: readonly MessageKey[]): void {
  const byFile = new Map<string, string[]>();
  for (const { file, key } of unused) {
    byFile.set(file, [...(byFile.get(file) ?? []), key]);
  }

  for (const [file, keys] of byFile) {
    const target = path.join(MESSAGES_DIR, file);
    const catalog = JSON.parse(readFileSync(target, 'utf8')) as Record<
      string,
      unknown
    >;

    for (const key of keys) {
      const segments = key.split('.');
      const parents: Array<Record<string, unknown>> = [catalog];
      for (const segment of segments.slice(0, -1)) {
        parents.push(
          (parents[parents.length - 1] as Record<string, unknown>)[
            segment
          ] as Record<string, unknown>,
        );
      }
      delete parents[parents.length - 1]?.[segments[segments.length - 1] ?? ''];

      // A group left empty by the deletion goes with its last key.
      for (let depth = segments.length - 1; depth > 0; depth -= 1) {
        const group = parents[depth];
        if (group && Object.keys(group).length === 0) {
          delete parents[depth - 1]?.[segments[depth - 1] ?? ''];
        }
      }
    }

    writeFileSync(target, `${JSON.stringify(catalog, null, 2)}\n`);
  }
}

function main(): void {
  const keys = readMessageKeys();
  const unused = findUnusedKeys(keys, scanSource(readSources()));

  if (process.argv.includes('--delete')) {
    deleteKeys(unused);
    process.stdout.write(`Deleted ${unused.length} unused message key(s).\n`);
    return;
  }

  const violations = evaluateUnusedKeys(
    readAllowance(),
    unused,
    new Set(keys.map(entryOf)),
  );

  process.stdout.write(
    `Unused message keys: ${unused.length} of ${keys.length} key(s), ${readAllowance().length} allowed.\n`,
  );

  if (violations.length > 0) {
    for (const violation of violations) {
      process.stdout.write(
        `  [${violation.type.toUpperCase()}] ${violation.message}\n`,
      );
    }
    process.exit(1);
  }
}

const isMain =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(import.meta.filename);

if (isMain) {
  main();
}
