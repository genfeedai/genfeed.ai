#!/usr/bin/env node

/**
 * A bug fix's tests must fail without the fix.
 *
 * For a `fix` pull request that changes both source and unit tests, this puts
 * each changed source file back to the base on its own (deleting it when the
 * PR added it), runs the changed and added Vitest files, and expects at least
 * one of them to fail. A file whose revert leaves every test green is a part of
 * the fix no test covers: if it regressed, nothing would catch the bug again.
 * A file whose diff only declares types, fields, imports or comments is not
 * checked, since Vitest does not type-check. Every file is restored afterwards,
 * whatever happens.
 *
 * Replayed from the instruction ablation (scripts/agent-ablation): 3 of 9
 * agent fixes for #11752 shipped a test that drove the scan-context helpers by
 * hand and passed with the runner change put back, and 9 of 9 fixes for #12112
 * tested the target operations alone, so the service could stop passing the
 * published-caption flag without a test failing. The merged fixes, #12082 and
 * #12121, pass.
 *
 * Opt out when no unit test can reach the fix (a migration, a config change):
 * add a commit trailer `Fix-Tests: none - <reason>` to any commit in the PR.
 *
 *   node scripts/ci/fix-tests-fail-without-fix.mjs --base <sha> [--title <pr title>]
 */

import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPOSITORY_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const COMMAND_MAX_BUFFER = 100 * 1024 * 1024;
const VITEST_TIMEOUT_MS = 5 * 60 * 1000;
// Each file costs one Vitest run; a fix that changes more is checked on the first ones.
const MAX_SOURCE_FILES = 12;

const WORKSPACE_PATTERN = /^(?:apps|packages)\//;
const TEST_FILE_PATTERN = /\.(?:spec|test)\.[cm]?[jt]sx?$/;
const SOURCE_FILE_PATTERN = /\.[cm]?[jt]sx?$/;
const NOT_SOURCE_PATTERN =
  /(?:(?:^|\/)(?:__tests__|__mocks__|__fixtures__|fixtures|test|tests|e2e|node_modules|dist|generated)\/|\.d\.ts$|\.config\.[cm]?[jt]s$|\.stories\.[cm]?[jt]sx?$|\.(?:fixture|testing|mock)\.[cm]?[jt]sx?$)/;
const NOT_UNIT_TEST_PATTERN =
  /(?:\.e2e-spec\.|\.e2e\.(?:spec|test)\.|\.integration\.(?:spec|test)\.|\.postgres\.spec\.|\.db\.spec\.|(?:^|\/)(?:e2e|integration)\/)/;
const FIX_TITLE_PATTERN = /^fix(?:\([^)]*\))?!?:/;
const OPT_OUT_PATTERN = /^Fix-Tests:\s*none\b\s*[-:–—]?\s*\S/im;
// A changed line that only declares a type, an interface member (Biome ends
// those with `;`, object literal properties with `,`), an optional parameter
// (`name?: Type,`: an object literal never has `?:`), an import or a comment.
// Vitest does not type-check, so putting such a file back cannot fail a test.
const DECLARATION_LINE_PATTERN =
  /^\s*(?:$|\/\/|\/\*|\*|import\b|export\s+(?:type|interface)\b|(?:type|interface)\s|[}{\])[(,;]+$|(?:readonly\s+)?['"]?[\w$]+['"]?\??:\s*[^=]+?;$|[\w$]+\?:\s*[^=]+?,$)/;
const VITEST_CONFIG_NAMES = [
  'vitest.config.ts',
  'vitest.config.mts',
  'vitest.config.js',
  'vitest.config.mjs',
];

// Another Vitest config in a package root, such as vitest.cron.config.ts: a
// spec its default config leaves out may run only under one of these.
const ALTERNATE_VITEST_CONFIG_PATTERN =
  /^vitest\.(?:.+\.)?config(?:\..+)?\.[cm]?[jt]s$/;

/** @typedef {{ status: string, file: string }} ChangedFile */

/** `git diff --name-status` lines, renames split into a delete and an add. */
export function parseNameStatus(output) {
  /** @type {ChangedFile[]} */
  const files = [];
  for (const line of output.split('\n')) {
    if (!line.trim()) continue;
    const [status, ...paths] = line.split('\t');
    const code = status?.[0];
    if (!code) continue;
    if (code === 'R' || code === 'C') {
      if (code === 'R' && paths[0]) files.push({ file: paths[0], status: 'D' });
      if (paths[1]) files.push({ file: paths[1], status: 'A' });
      continue;
    }
    if (paths[0]) files.push({ file: paths[0], status: code });
  }
  return files;
}

export function isUnitTestFile(file) {
  return (
    WORKSPACE_PATTERN.test(file) &&
    TEST_FILE_PATTERN.test(file) &&
    !NOT_UNIT_TEST_PATTERN.test(file)
  );
}

export function isSourceFile(file) {
  return (
    WORKSPACE_PATTERN.test(file) &&
    SOURCE_FILE_PATTERN.test(file) &&
    !TEST_FILE_PATTERN.test(file) &&
    !NOT_SOURCE_PATTERN.test(file)
  );
}

export function isFixTitle(title) {
  return FIX_TITLE_PATTERN.test(title.trim());
}

export function hasOptOut(commitMessages) {
  return OPT_OUT_PATTERN.test(commitMessages);
}

/** True when every changed line of a file's diff only declares types, fields, imports or comments. */
export function isDeclarationOnlyDiff(diff) {
  const changed = diff
    .split('\n')
    .filter(
      (line) =>
        (line.startsWith('+') || line.startsWith('-')) &&
        !line.startsWith('+++') &&
        !line.startsWith('---'),
    )
    .map((line) => line.slice(1));
  return (
    changed.length > 0 &&
    changed.every((line) => DECLARATION_LINE_PATTERN.test(line))
  );
}

/** The changed tests to run and the source files to put back. */
export function planRevert(changed) {
  const tests = changed
    .filter((entry) => entry.status !== 'D' && isUnitTestFile(entry.file))
    .map((entry) => entry.file);
  const sources = changed.filter((entry) => isSourceFile(entry.file));
  return { sources, tests };
}

/** Tests grouped by the nearest directory that holds a Vitest config. */
export function groupByVitestRoot(tests, hasConfig) {
  /** @type {Map<string, string[]>} */
  const groups = new Map();
  for (const test of tests) {
    let directory = path.posix.dirname(test);
    while (directory !== '.' && directory !== '/') {
      if (
        VITEST_CONFIG_NAMES.some((name) => hasConfig(`${directory}/${name}`))
      ) {
        break;
      }
      directory = path.posix.dirname(directory);
    }
    if (directory === '.' || directory === '/') continue;
    const relative = path.posix.relative(directory, test);
    groups.set(directory, [...(groups.get(directory) ?? []), relative]);
  }
  return groups;
}

/** The package root's Vitest configs other than its default one, sorted. */
export function alternateVitestConfigs(fileNames) {
  return fileNames
    .filter(
      (name) =>
        ALTERNATE_VITEST_CONFIG_PATTERN.test(name) &&
        !VITEST_CONFIG_NAMES.includes(name),
    )
    .sort();
}

/** Files of `files` (relative to `rootAbsolute`) a Vitest JSON report did not run. */
export function filesNotRun(rootAbsolute, files, report) {
  const ran = new Set(
    (report?.testResults ?? []).map((result) => path.resolve(result.name)),
  );
  return files.filter((file) => !ran.has(path.resolve(rootAbsolute, file)));
}

function git(args) {
  return execFileSync('git', args, {
    cwd: REPOSITORY_ROOT,
    encoding: 'utf8',
    maxBuffer: COMMAND_MAX_BUFFER,
  });
}

function runVitest(root, files, config) {
  const outputFile = path.join(
    mkdtempSync(path.join(tmpdir(), 'fix-tests-')),
    'report.json',
  );
  const result = spawnSync(
    'bunx',
    [
      'vitest',
      'run',
      ...files,
      ...(config ? ['--config', config] : []),
      '--reporter=json',
      `--outputFile=${outputFile}`,
    ],
    {
      cwd: path.join(REPOSITORY_ROOT, root),
      encoding: 'utf8',
      maxBuffer: COMMAND_MAX_BUFFER,
      timeout: VITEST_TIMEOUT_MS,
    },
  );
  if (!existsSync(outputFile)) {
    return { failed: result.status !== 0, report: null, result };
  }
  const report = JSON.parse(readFileSync(outputFile, 'utf8'));
  const failed =
    (report.numFailedTests ?? 0) > 0 || (report.numFailedTestSuites ?? 0) > 0;
  return { failed, report, result };
}

/**
 * Whether a test of the group fails. A spec the default config leaves out
 * (the workers' cron specs run under vitest.cron.config.ts) would otherwise
 * count as passing, since Vitest runs nothing and reports no failure.
 */
function groupFails(root, files) {
  const rootAbsolute = path.join(REPOSITORY_ROOT, root);
  const first = runVitest(root, files);
  if (first.failed) return true;
  let pending = filesNotRun(rootAbsolute, files, first.report);
  for (const config of alternateVitestConfigs(readdirSync(rootAbsolute))) {
    if (pending.length === 0) break;
    const run = runVitest(root, pending, config);
    // Without a report the exit code may only mean no file matched the config.
    if (run.report && run.failed) return true;
    pending = filesNotRun(rootAbsolute, pending, run.report);
  }
  return false;
}

/**
 * Writes a file the fix deleted, with any folder that went with it. Returns the
 * undo, which takes those folders away again.
 */
export function putBackDeletedFile(absolute, content) {
  const createdFolder = mkdirSync(path.dirname(absolute), { recursive: true });
  writeFileSync(absolute, content);
  return () =>
    rmSync(createdFolder ?? absolute, { force: true, recursive: true });
}

function readArguments(argv) {
  const options = { base: '', title: process.env.PR_TITLE ?? '' };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--base') options.base = argv[index + 1] ?? '';
    if (argv[index] === '--title') options.title = argv[index + 1] ?? '';
  }
  return options;
}

export function main(argv = process.argv.slice(2)) {
  const { base, title } = readArguments(argv);
  if (!base) {
    console.error('Usage: fix-tests-fail-without-fix.mjs --base <sha>');
    return 2;
  }
  if (title && !isFixTitle(title)) {
    console.log(`Not a fix pull request (${title}); nothing to check.`);
    return 0;
  }
  if (hasOptOut(git(['log', '--format=%B', `${base}..HEAD`]))) {
    console.log('Fix-Tests: none trailer found; skipped.');
    return 0;
  }

  const { sources, tests } = planRevert(
    parseNameStatus(git(['diff', '--name-status', '-M', base])),
  );
  if (sources.length === 0 || tests.length === 0) {
    console.log(
      'The fix changes no workspace source or no unit test; nothing to check.',
    );
    return 0;
  }

  const groups = groupByVitestRoot(tests, (file) =>
    existsSync(path.join(REPOSITORY_ROOT, file)),
  );
  const uncovered = [];

  if (sources.length > MAX_SOURCE_FILES) {
    console.log(
      `The fix changes ${sources.length} source files; checking the first ${MAX_SOURCE_FILES}.`,
    );
  }
  for (const entry of sources.slice(0, MAX_SOURCE_FILES)) {
    if (
      entry.status === 'M' &&
      isDeclarationOnlyDiff(git(['diff', '-U0', base, '--', entry.file]))
    ) {
      console.log(`${entry.file}: declarations only; not checked.`);
      continue;
    }
    const absolute = path.join(REPOSITORY_ROOT, entry.file);
    const saved = entry.status === 'D' ? undefined : readFileSync(absolute);
    let failed = false;
    let removePutBackFile = () => {};
    try {
      if (entry.status === 'A') {
        rmSync(absolute, { force: true });
      } else {
        const original = git(['show', `${base}:${entry.file}`]);
        if (entry.status === 'D') {
          removePutBackFile = putBackDeletedFile(absolute, original);
        } else {
          writeFileSync(absolute, original);
        }
      }
      for (const [root, files] of groups) {
        if (groupFails(root, files)) {
          failed = true;
          break;
        }
      }
    } finally {
      if (saved === undefined) removePutBackFile();
      else writeFileSync(absolute, saved);
    }
    console.log(
      `${entry.file}: changed tests ${failed ? 'fail' : 'still pass'} with this file put back.`,
    );
    if (!failed) uncovered.push(entry.file);
  }

  if (uncovered.length === 0) return 0;

  console.error(
    [
      "Every changed unit test still passes with one of the fix's source files put back, so no test covers that part of the fix:",
      ...uncovered.map((file) => `  ${file}`),
      `Tests run: ${tests.join(', ')}`,
      'Make a test reach the code the fix changed (call the service or handler the issue names, not a helper by hand).',
      'If no unit test can reach it, add a commit trailer `Fix-Tests: none - <reason>`.',
    ].join('\n'),
  );
  return 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exit(main());
}
