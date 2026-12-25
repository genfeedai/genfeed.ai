import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Type-aware promise rules over the server apps and the shared packages:
 *
 * - `nursery/noFloatingPromises`: a promise nobody awaits, returns, or gives a
 *   rejection handler. It must stay at zero; a new one fails the check.
 * - `nursery/noMisusedPromises`: a promise where a condition or a void callback
 *   is expected. Biome also reports a nullable promise (`Promise<T> | undefined`
 *   from a `Map.get`, the in-flight dedupe pattern) and a `ReactNode` (which
 *   React 19 types as possibly a promise), so the hits that exist today sit in
 *   `promise-lint.baseline.json`.
 *
 * Both rules run through Biome's own type inference, so no second TypeScript
 * program is built. They are not turned on in `biome.json` because Biome
 * reports every hit at one severity and the baselined hits would fail
 * `bun run lint`. Test files are skipped, the same paths `biome.json` already
 * relaxes: `fc.assert` is typed as possibly async and every property test
 * would be reported.
 *
 * The baseline (rule to file to count) can only shrink:
 * - a file with more hits than its baseline (or a new file) fails,
 * - a baselined count above what is there now fails, so lower it with
 *   `--update`. `check:ratchet-growth` refuses a pull request that raises one.
 *
 *   bun run check:promise-lint                  # scan everything
 *   bun run check:promise-lint --files a.ts b.ts   # staged files (lint-staged)
 *   bun run check:promise-lint --update         # write the current counts
 */

export type PromiseLintBaseline = Record<string, Record<string, number>>;

export interface PromiseLintHit {
  file: string;
  ruleId: string;
}

export interface PromiseLintViolation {
  kind: 'grown' | 'stale';
  message: string;
}

interface BiomeDiagnostic {
  category?: string;
  location?: { path?: { file?: string } | string };
}

interface BiomeReport {
  diagnostics?: BiomeDiagnostic[];
}

export const PROMISE_RULES = [
  'noFloatingPromises',
  'noMisusedPromises',
] as const;

const SCAN_ROOTS = ['apps/server', 'packages'] as const;
const BASELINE_PATH = 'scripts/architecture/promise-lint.baseline.json';
const ROOT = path.resolve(import.meta.dirname, '../..');
const BIOME = path.join(ROOT, 'node_modules/.bin/biome');

// The paths `biome.json` relaxes for tests, fixtures and stories.
const TEST_PATH =
  /(\.(spec|test|stories|fixture)\.[cm]?[jt]sx?$)|(\/(__tests__|__mocks__|e2e|test|tests|fixtures|mocks|testing)\/)/;

export function isTestPath(file: string): boolean {
  return TEST_PATH.test(file);
}

export function isInScope(file: string): boolean {
  return (
    SCAN_ROOTS.some((root) => file.startsWith(`${root}/`)) && !isTestPath(file)
  );
}

export function hitsFromReport(report: BiomeReport): PromiseLintHit[] {
  const hits: PromiseLintHit[] = [];

  for (const diagnostic of report.diagnostics ?? []) {
    const ruleId = PROMISE_RULES.find(
      (rule) => diagnostic.category === `lint/nursery/${rule}`,
    );
    const location = diagnostic.location?.path;
    const file = typeof location === 'string' ? location : location?.file;

    if (ruleId && file && isInScope(file)) {
      hits.push({ file, ruleId });
    }
  }

  return hits;
}

export function countHits(
  hits: readonly PromiseLintHit[],
): PromiseLintBaseline {
  const counts: PromiseLintBaseline = {};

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
  hits: readonly PromiseLintHit[],
  baseline: PromiseLintBaseline,
  onlyFiles?: ReadonlySet<string>,
): PromiseLintViolation[] {
  const current = countHits(hits);
  const violations: PromiseLintViolation[] = [];

  for (const [ruleId, files] of Object.entries(current)) {
    for (const [file, count] of Object.entries(files)) {
      const allowed = baseline[ruleId]?.[file] ?? 0;
      if (count > allowed) {
        violations.push({
          kind: 'grown',
          message: `${file}: ${count - allowed} new ${ruleId} hit(s) (${count} found, ${allowed} baselined). Await it, return it, or give it a rejection handler; \`void\` is for a call that cannot reject. Run \`bun run biome lint --only=nursery/${ruleId} ${file}\` for the lines.`,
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
            message: `${file}: baseline allows ${allowed} ${ruleId} hit(s) but ${count} remain. Lock in the fix with \`bun run check:promise-lint --update\`.`,
          });
        }
      }
    }
  }

  return violations;
}

function scan(files: readonly string[]): PromiseLintHit[] {
  const result = spawnSync(
    BIOME,
    [
      'lint',
      ...PROMISE_RULES.map((rule) => `--only=nursery/${rule}`),
      '--max-diagnostics=none',
      '--reporter=json',
      ...(files.length > 0 ? files : SCAN_ROOTS),
    ],
    { cwd: ROOT, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 },
  );

  if (result.error) {
    throw result.error;
  }

  try {
    return hitsFromReport(JSON.parse(result.stdout) as BiomeReport);
  } catch {
    console.error(result.stdout.slice(0, 2000));
    console.error(result.stderr.slice(0, 2000));
    throw new Error('biome did not return a JSON report for the promise rules');
  }
}

function sorted(baseline: PromiseLintBaseline): PromiseLintBaseline {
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
  const files =
    filesFlag === -1 ? [] : args.slice(filesFlag + 1).filter(isInScope);
  const baselineFile = path.join(ROOT, BASELINE_PATH);
  const baseline = JSON.parse(
    readFileSync(baselineFile, 'utf8'),
  ) as PromiseLintBaseline;

  if (filesFlag !== -1 && files.length === 0) {
    process.exit(0);
  }

  const hits = scan(files);

  if (args.includes('--update')) {
    const next = countHits(hits);
    const grown = compareToBaseline(
      hits,
      baseline,
      new Set(hits.map((h) => h.file)),
    );

    if (grown.length > 0) {
      for (const violation of grown) {
        console.error(`- ${violation.message}`);
      }
      console.error('--update only lowers the baseline; fix these first.');
      process.exit(1);
    }

    writeFileSync(baselineFile, `${JSON.stringify(sorted(next), null, 2)}\n`);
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
    `Promise rules passed (${hits.length} baselined noMisusedPromises hit(s), can only shrink).`,
  );
}
