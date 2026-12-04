import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Declarative structural rules (ast-grep): `sgconfig.yml`, one rule per file in
 * `rules/ast-grep`, one snapshot test per rule in `rules/ast-grep-tests`.
 *
 * A rule starts clean or with a baseline of the hits that already exist
 * (`ast-grep.baseline.json`: rule id to file to count), the same shape as the
 * type-assertion baseline. The check fails when
 * - a file has more hits than its baseline (or a new file has any),
 * - a baselined count is higher than what is there now: the baseline can only
 *   shrink, so lower it with `--update`.
 * `check:ratchet-growth` refuses a pull request that raises a baseline count.
 *
 *   bun run check:ast-grep                 # snapshot tests, then scan everything
 *   bun run check:ast-grep --files a.ts b.ts   # staged files only (lint-staged)
 *   bun run check:ast-grep --update        # write the current counts
 */

export type AstGrepBaseline = Record<string, Record<string, number>>;

export interface AstGrepHit {
  file: string;
  ruleId: string;
}

export interface AstGrepViolation {
  kind: 'grown' | 'stale';
  message: string;
}

const BASELINE_PATH = 'scripts/architecture/ast-grep.baseline.json';
const ROOT = path.resolve(import.meta.dirname, '../..');
const AST_GREP = path.join(ROOT, 'node_modules/.bin/ast-grep');

export function countHits(hits: readonly AstGrepHit[]): AstGrepBaseline {
  const counts: AstGrepBaseline = {};

  for (const { file, ruleId } of hits) {
    const perFile = counts[ruleId] ?? {};
    perFile[file] = (perFile[file] ?? 0) + 1;
    counts[ruleId] = perFile;
  }

  return counts;
}

/**
 * Compare hits with the baseline. `onlyFiles` limits the comparison to those
 * files (staged mode); stale entries are only judged on a full scan.
 */
export function compareToBaseline(
  hits: readonly AstGrepHit[],
  baseline: AstGrepBaseline,
  onlyFiles?: ReadonlySet<string>,
): AstGrepViolation[] {
  const current = countHits(hits);
  const violations: AstGrepViolation[] = [];

  for (const [ruleId, files] of Object.entries(current)) {
    for (const [file, count] of Object.entries(files)) {
      const allowed = baseline[ruleId]?.[file] ?? 0;
      if (count > allowed) {
        violations.push({
          kind: 'grown',
          message: `${file}: ${count - allowed} new ${ruleId} hit(s) (${count} found, ${allowed} baselined). Run \`bun run ast-grep scan --filter ${ruleId}\` for the lines and fix them; see rules/ast-grep/${ruleId}.yml.`,
        });
      }
    }
  }

  if (!onlyFiles) {
    for (const [ruleId, files] of Object.entries(baseline)) {
      for (const [file, allowed] of Object.entries(files)) {
        const count = current[ruleId]?.[file] ?? 0;
        if (count < allowed) {
          violations.push({
            kind: 'stale',
            message: `${file}: baseline allows ${allowed} ${ruleId} hit(s) but ${count} remain. Lock in the fix with \`bun run check:ast-grep --update\`.`,
          });
        }
      }
    }
  }

  return violations;
}

function run(args: readonly string[]): { stdout: string; status: number } {
  const result = spawnSync(AST_GREP, args, {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });

  if (result.error) {
    throw result.error;
  }

  return { status: result.status ?? 1, stdout: result.stdout };
}

function scan(files: readonly string[]): AstGrepHit[] {
  const { stdout } = run(['scan', '--json=stream', ...files]);

  return stdout
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { file: string; ruleId: string })
    .map(({ file, ruleId }) => ({ file, ruleId }));
}

function sorted(baseline: AstGrepBaseline): AstGrepBaseline {
  return Object.fromEntries(
    Object.keys(baseline)
      .sort()
      .map((ruleId) => [
        ruleId,
        Object.fromEntries(
          Object.entries(baseline[ruleId] ?? {}).sort(([a], [b]) =>
            a.localeCompare(b),
          ),
        ),
      ]),
  );
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const filesFlag = args.indexOf('--files');
  const files = filesFlag === -1 ? [] : args.slice(filesFlag + 1);
  const baselineFile = path.join(ROOT, BASELINE_PATH);
  const baseline = JSON.parse(
    readFileSync(baselineFile, 'utf8'),
  ) as AstGrepBaseline;

  if (filesFlag !== -1 && files.length === 0) {
    process.exit(0);
  }

  if (filesFlag === -1) {
    const tests = run(['test']);
    if (tests.status !== 0) {
      console.error(tests.stdout);
      console.error('ast-grep rule tests failed (rules/ast-grep-tests).');
      process.exit(1);
    }
  }

  const hits = scan(files);

  if (args.includes('--update')) {
    writeFileSync(
      baselineFile,
      `${JSON.stringify(sorted(countHits(hits)), null, 2)}\n`,
    );
    console.log(`Wrote ${BASELINE_PATH}.`);
    process.exit(0);
  }

  const violations = compareToBaseline(
    hits,
    baseline,
    files.length > 0 ? new Set(files) : undefined,
  );

  if (violations.length > 0) {
    for (const violation of violations) {
      console.error(`- ${violation.message}`);
    }
    process.exit(1);
  }

  console.log(
    `ast-grep rules passed (${hits.length} baselined hit(s), can only shrink).`,
  );
}
