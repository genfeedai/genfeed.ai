#!/usr/bin/env node

import { execFile } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { loadTimings, weighFiles } from './test-timings.mjs';
import {
  allPackageTestTasks,
  buildWorkspaceTestMatrix,
} from './workspace-test-matrix.mjs';

const WEB_APP_PATH_PATTERN = /^apps\/web(?:\/|$)/;
const PACKAGES_PATH_PATTERN = /^packages\//;
const API_APP_PATH_PATTERN = /^apps\/server\/api(?:\/|$)/;
const MCP_AUTH_RUNTIME_PATH_PATTERN =
  /^(?:apps\/server\/|packages\/|apps\/web\/.*(?:oauth|consent)|scripts\/ci\/|\.github\/(?:workflows\/ci\.yml|actions\/setup-bun-env\/)|(?:package\.json|bun\.lock|turbo\.json|tsconfig[^/]*\.json|Dockerfile[^/]*|patches\/|apps\/server\/Dockerfile))/;

// Where a change cannot reach the server suites (API E2E Full and the proactive
// production turn acceptance): the other apps and documentation. Everything
// else runs them, so a new directory or root file is covered from the start.
const SERVER_SUITES_UNRELATED_PATTERN =
  /^(?:apps\/(?:desktop|docs|extension|marketing|mobile|web)\/|docs\/|\.(?:agents|claude|codex|cursor|grok)\/|[^/]+\.md$)/;

// The full tier's launch-path contracts read these files of other apps.
// pr-test-plan.test.mjs derives the list from that spec.
export const SERVER_SUITES_APP_FILES = [
  'apps/marketing/next.config.ts',
  'apps/web/next.config.ts',
  'apps/web/app/(protected)/[orgSlug]/[brandSlug]/automation/agents/[agentId]/AgentWorkflowBindCard.tsx',
  'apps/web/app/(protected)/[orgSlug]/[brandSlug]/automation/agents/agent-workflow-run-input.util.ts',
  'apps/web/app/(protected)/[orgSlug]/~/agent/AgentWorkspaceLayoutClient.tsx',
  'apps/web/src/features/workflows/hooks/useCloudNodeCatalog.ts',
  'apps/web/src/features/workflows/nodes/merged-node-types.ts',
];

export const APP_SUITE_ROOT = 'apps/web';
export const API_SUITE_ROOT = 'apps/server/api';

const REPOSITORY_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const ZERO_SHA = '0000000000000000000000000000000000000000';
const COMMAND_MAX_BUFFER = 50 * 1024 * 1024;
const execFileAsync = promisify(execFile);

const FORCE_FULL_PATTERNS = [
  /^bun\.lock$/,
  /^turbo\.json$/,
  /(^|\/)vitest\.(?:config|setup)\.[cm]?[jt]sx?$/,
  /^\.github\/actions\/setup-bun-env\//,
  /^scripts\/ci\/(?:pr-test-plan|test-shard-selection|test-timings|tests-gate)\.mjs$/,
  /^scripts\/ci\/workspace-test-matrix\.mjs$/,
];

// A queue checkout includes all proposed changes above its frozen base.
// Master/release validation still forces both surfaces on.
const CHANGE_RUN_EVENTS = new Set(['pull_request', 'merge_group']);

export function isChangeRunEvent(eventName) {
  return CHANGE_RUN_EVENTS.has(eventName);
}

const TURBO_TEST_GROUPS = {
  'browser-extension': ['--filter=@genfeedai/extension'],
  packages: ['--filter=./packages/*'],
  server: ['--filter=./apps/server/*', '--filter=!@genfeedai/api'],
  web: [
    '--filter=@genfeedai/marketing',
    '--filter=@genfeedai/docs',
    // Temporarily disabled while desktop is not an active delivery surface:
    '--filter=@genfeedai/mobile',
  ],
};

function matchesAny(files, patterns) {
  return files.some((file) => patterns.some((pattern) => pattern.test(file)));
}

export function classifyChangedFiles(changedFiles) {
  if (!Array.isArray(changedFiles)) {
    throw new TypeError('changedFiles must be an array');
  }

  const forceFull = matchesAny(changedFiles, FORCE_FULL_PATTERNS);
  if (forceFull) {
    return { api: true, app: true, forceFull: true };
  }

  const app = matchesAny(changedFiles, [
    WEB_APP_PATH_PATTERN,
    PACKAGES_PATH_PATTERN,
  ]);
  const api = matchesAny(changedFiles, [
    API_APP_PATH_PATTERN,
    PACKAGES_PATH_PATTERN,
  ]);

  return { api, app, forceFull: false };
}

export function appliesMcpAuthRuntime(
  changedFiles,
  forceAllSurfaces = false,
  runHeavy = false,
) {
  return (
    forceAllSurfaces ||
    runHeavy ||
    !Array.isArray(changedFiles) ||
    changedFiles.some((file) => MCP_AUTH_RUNTIME_PATH_PATTERN.test(file))
  );
}

/** Whether a change can break the server suites. Unsure means yes. */
export function appliesServerSuites(changedFiles) {
  return (
    !Array.isArray(changedFiles) ||
    changedFiles.some(
      (file) =>
        !SERVER_SUITES_UNRELATED_PATTERN.test(file) ||
        SERVER_SUITES_APP_FILES.includes(file),
    )
  );
}

export const FULL_SUITE_SHARDS = 4;
// The full tier's API suite is its longest job (median ~16 min per shard on
// four shards, #9840), so it gets twice as many shards as the app suite.
export const FULL_SUITE_API_SHARDS = 8;

// A shard's tests aim to take about this long. A shard also spends its setup
// and package build before its first test, so a shorter target buys runners,
// not speed.
export const TARGET_SHARD_SECONDS = 180;

/**
 * @param {number} testFileCount
 * @param {number} [estimatedSeconds] recorded seconds for all the files, when
 *   known: the shards then aim at TARGET_SHARD_SECONDS each, and the file
 *   count only decides whether there is anything to run
 */
export function selectShardCount(testFileCount, estimatedSeconds) {
  if (!Number.isSafeInteger(testFileCount) || testFileCount < 0) {
    throw new TypeError('testFileCount must be a non-negative integer');
  }
  if (testFileCount === 0) return 0;
  if (estimatedSeconds !== undefined) {
    const wanted = Math.ceil(estimatedSeconds / TARGET_SHARD_SECONDS);
    if (wanted <= 1) return 1;
    return wanted === 2 ? 2 : 4;
  }
  if (testFileCount <= 75) return 1;
  if (testFileCount <= 250) return 2;
  return 4;
}

export function createShardMatrix(shardCount) {
  if (![0, 1, 2, 4, 8].includes(shardCount)) {
    throw new RangeError('shardCount must be one of 0, 1, 2, 4, or 8');
  }

  return {
    include: Array.from({ length: shardCount }, (_, index) => ({
      shard: index + 1,
      total: shardCount,
    })),
  };
}

// A shard's file list travels through the job matrix. GitHub caps what one job
// can output and a job hands its list to the shell as one environment value,
// so a selection too large for either keeps its shards on Vitest's own
// selection instead.
const MAX_SHARD_LIST_BYTES = 100_000;
export const MAX_PLAN_SHARD_LIST_BYTES = 400_000;

const compareNames = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Splits the planned test files over the shards: every file lands in exactly
 * one shard. The heaviest file goes first, each to the shard with the least
 * work so far, so the shards end within one file's weight of each other. With
 * no weights every file weighs the same and sizes differ by at most one file.
 *
 * @param {readonly string[]} files
 * @param {number} shardCount
 * @param {ReadonlyMap<string, number>} [weights] seconds per file
 * @returns {string[][]}
 */
export function assignShardFiles(files, shardCount, weights = new Map()) {
  const shards = Array.from({ length: shardCount }, () => []);
  const loads = new Array(shardCount).fill(0);
  const weigh = (file) => weights.get(file) ?? 1;
  const ordered = [...new Set(files)].sort(
    (a, b) => weigh(b) - weigh(a) || compareNames(a, b),
  );
  for (const file of ordered) {
    const lightest = loads.indexOf(Math.min(...loads));
    shards[lightest].push(file);
    loads[lightest] += weigh(file);
  }
  return shards.map((shardFiles) => shardFiles.sort());
}

/**
 * The shard matrix with each shard's own test files, written relative to the
 * suite root. Returns the plain matrix when a list would be too large to
 * travel, so those shards select their files themselves.
 *
 * @param {readonly string[]} files repository-relative test files
 * @param {number} shardCount
 * @param {string} suiteRoot repository-relative directory the suite runs in
 * @param {ReadonlyMap<string, number>} [weights] seconds per file
 */
export function createShardFileMatrix(files, shardCount, suiteRoot, weights) {
  const matrix = createShardMatrix(shardCount);
  const lists = assignShardFiles(files, shardCount, weights).map((shardFiles) =>
    shardFiles.map((file) => path.posix.relative(suiteRoot, file)),
  );
  if (
    lists.some(
      (list) => Buffer.byteLength(list.join('\n')) > MAX_SHARD_LIST_BYTES,
    )
  ) {
    return matrix;
  }
  return {
    include: matrix.include.map((entry, index) => ({
      ...entry,
      count: lists[index].length,
      files: lists[index].join('\n'),
    })),
  };
}

function shardListBytes(matrix) {
  return matrix.include.reduce(
    (total, entry) => total + Buffer.byteLength(entry.files ?? ''),
    0,
  );
}

export function parseVitestList(rawOutput, repositoryRoot = REPOSITORY_ROOT) {
  let parsed;
  try {
    parsed = JSON.parse(rawOutput || '[]');
  } catch (error) {
    throw new Error(
      `Vitest list output was not valid JSON: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  if (!Array.isArray(parsed)) {
    throw new TypeError('Vitest list output must be an array');
  }

  const files = new Set();
  for (const entry of parsed) {
    if (
      typeof entry !== 'object' ||
      entry === null ||
      typeof entry.file !== 'string' ||
      !path.isAbsolute(entry.file)
    ) {
      throw new TypeError(
        'Vitest list entry must contain an absolute file path',
      );
    }

    const relativeFile = path.relative(repositoryRoot, entry.file);
    if (
      relativeFile === '' ||
      relativeFile === '..' ||
      relativeFile.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relativeFile)
    ) {
      throw new Error(
        `Vitest listed a file outside the repository: ${entry.file}`,
      );
    }
    files.add(relativeFile.split(path.sep).join('/'));
  }

  return [...files].sort();
}

export function parseTurboDryRun(rawOutput) {
  let parsed;
  try {
    parsed = JSON.parse(rawOutput);
  } catch (error) {
    throw new Error(
      `Turbo dry-run output was not valid JSON: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  if (!Array.isArray(parsed?.tasks)) {
    throw new TypeError('Turbo dry-run output must contain a tasks array');
  }

  const tasks = new Set();
  for (const task of parsed.tasks) {
    if (typeof task !== 'object' || task === null) continue;

    const taskId =
      typeof task.taskId === 'string'
        ? task.taskId
        : typeof task.package === 'string' && typeof task.task === 'string'
          ? `${task.package}#${task.task}`
          : '';
    const taskName =
      typeof task.task === 'string'
        ? task.task
        : taskId.slice(taskId.lastIndexOf('#') + 1);

    if (taskId && taskName === 'test') tasks.add(taskId);
  }

  return [...tasks].sort();
}

// What the plan expected of each shard, so a shard's measured time can be set
// against it: the estimate is seconds of test time per shard, empty when the
// shards were not filled by recorded time.
function describeTiming(files, shardCount, weights, isFilled) {
  if (!isFilled || !weights.isTimed) {
    return { isTimed: false, estimatedSeconds: 0, shardSeconds: [] };
  }
  return {
    isTimed: true,
    estimatedSeconds: round(weights.totalSeconds),
    shardSeconds: assignShardFiles(files, shardCount, weights.weights).map(
      (shardFiles) =>
        round(
          shardFiles.reduce((sum, file) => sum + weights.weights.get(file), 0),
        ),
    ),
  };
}

const round = (value) => Math.round(value * 10) / 10;

export function createPrTestPlan({
  base,
  changedFiles,
  appTests = [],
  apiTests = [],
  turboTasks = {},
  forceAllSurfaces = false,
  runHeavy = false,
  isCalledSuite = false,
  timings = {},
}) {
  const classification = classifyChangedFiles(changedFiles);
  const forceFull = runHeavy || classification.forceFull;
  const app = forceAllSurfaces || forceFull || classification.app;
  const api = forceAllSurfaces || forceFull || classification.api;
  // The full tier runs the whole app suite over four shards and the whole API
  // suite over eight; the affected tier sizes the shards to the exact changed
  // graph and never exceeds four.
  // Recorded seconds per file fill the shards and size them; a suite with no
  // usable record splits evenly by file count.
  const appWeights = weighFiles(appTests, timings.app);
  const apiWeights = weighFiles(apiTests, timings.api);
  const shardCountFor = (tests, weights) =>
    selectShardCount(
      tests.length,
      weights.isTimed ? weights.totalSeconds : undefined,
    );
  const appShardCount = forceFull
    ? FULL_SUITE_SHARDS * Number(app)
    : shardCountFor(appTests, appWeights);
  const apiShardCount = forceFull
    ? FULL_SUITE_API_SHARDS * Number(api)
    : shardCountFor(apiTests, apiWeights);

  // On a change run that is not escalated, the shards run the files this plan
  // lists: resolving the changed graph again in every shard costs each one 20
  // to 45 seconds and, once the packages are built, misses tests that reach a
  // changed source file through another package's build output (#10273).
  const assignsFiles = !forceFull && !forceAllSurfaces;
  let appMatrix = assignsFiles
    ? createShardFileMatrix(
        appTests,
        appShardCount,
        APP_SUITE_ROOT,
        appWeights.weights,
      )
    : createShardMatrix(appShardCount);
  let apiMatrix = assignsFiles
    ? createShardFileMatrix(
        apiTests,
        apiShardCount,
        API_SUITE_ROOT,
        apiWeights.weights,
      )
    : createShardMatrix(apiShardCount);
  if (
    shardListBytes(appMatrix) + shardListBytes(apiMatrix) >
    MAX_PLAN_SHARD_LIST_BYTES
  ) {
    appMatrix = createShardMatrix(appShardCount);
    apiMatrix = createShardMatrix(apiShardCount);
  }

  const normalizedTurboTasks = Object.fromEntries(
    Object.keys(TURBO_TEST_GROUPS).map((group) => [
      group,
      group === 'packages' && forceFull
        ? allPackageTestTasks(REPOSITORY_ROOT).sort()
        : Array.isArray(turboTasks[group])
          ? [...turboTasks[group]].sort()
          : [],
    ]),
  );

  const workspaceGroups = Object.fromEntries(
    Object.entries(normalizedTurboTasks).map(([group, tasks]) => [
      group,
      runHeavy ||
        classification.forceFull ||
        tasks.length > 0 ||
        (group === 'browser-extension' &&
          changedFiles.some((file) => file.startsWith('apps/extension/'))),
    ]),
  );

  return {
    version: 1,
    mcpAuthRuntime: appliesMcpAuthRuntime(
      changedFiles,
      forceAllSurfaces,
      forceFull,
    ),
    // Pull requests and merge groups only. The suites that call this workflow
    // own these jobs elsewhere, so they never plan them here.
    serverSuites:
      !forceAllSurfaces && !isCalledSuite && appliesServerSuites(changedFiles),
    base,
    changedFiles: [...changedFiles].sort(),
    forceFull,
    setupBenchmark: changedFiles.some(
      (file) => file === '.github/actions/setup-bun-env/action.yml',
    ),
    surfaces: { api, app },
    appTests: {
      applicable: app && (forceFull || appTests.length > 0),
      count: appTests.length,
      files: [...appTests],
      matrix: appMatrix,
      shards: appShardCount,
      timing: describeTiming(appTests, appShardCount, appWeights, assignsFiles),
    },
    apiTests: {
      applicable: api && (forceFull || apiTests.length > 0),
      count: apiTests.length,
      files: [...apiTests],
      matrix: apiMatrix,
      shards: apiShardCount,
      timing: describeTiming(apiTests, apiShardCount, apiWeights, assignsFiles),
    },
    turboTasks: normalizedTurboTasks,
    workspaceGroups,
    // Packages, web and the extension share balanced legs, the server group
    // keeps its own, and UI uses four distinct shards. The selected union is
    // preserved; only the number of runners changes.
    workspaceMatrix: {
      include: buildWorkspaceTestMatrix({
        packageTasks: workspaceGroups.packages
          ? normalizedTurboTasks.packages
          : [],
        serverFilters: workspaceGroups.server
          ? TURBO_TEST_GROUPS.server.join(' ')
          : '',
        webFilters: workspaceGroups.web ? TURBO_TEST_GROUPS.web.join(' ') : '',
        browserExtension: workspaceGroups['browser-extension'],
      }),
    },
  };
}

async function runCommand(command, args, options = {}) {
  try {
    const { stdout } = await execFileAsync(command, args, {
      cwd: options.cwd ?? REPOSITORY_ROOT,
      encoding: 'utf8',
      env: options.env ?? process.env,
      maxBuffer: COMMAND_MAX_BUFFER,
    });
    return stdout;
  } catch (error) {
    const detail = [error?.stderr, error?.stdout]
      .filter(Boolean)
      .join('\n')
      .trim()
      .slice(-4000);
    throw new Error(
      `${command} ${args.join(' ')} failed${
        Number.isInteger(error?.code) ? ` with exit ${error.code}` : ''
      }${error instanceof Error ? `: ${error.message}` : ''}${
        detail ? `\n${detail}` : ''
      }`,
    );
  }
}

function normalizeBase(base) {
  if (!base || base === ZERO_SHA) return 'HEAD~1';
  return base;
}

export async function readChangedFiles(base, commandRunner = runCommand) {
  const output = await commandRunner('git', [
    'diff',
    '--name-only',
    // A rename also lists the old path: moving a file out of a surface changes it.
    '--no-renames',
    '--diff-filter=ACDMR',
    '-z',
    base,
    'HEAD',
  ]);
  return output.split('\0').filter(Boolean);
}

async function listVitestFiles({ base, config, cwd }) {
  const output = await runCommand(
    'bunx',
    [
      'vitest',
      'list',
      '--config',
      config,
      '--filesOnly',
      '--changed',
      base,
      '--json',
      '--no-color',
      '--staticParse',
    ],
    {
      cwd,
      env: {
        ...process.env,
        BETTER_AUTH_SECRET:
          process.env.BETTER_AUTH_SECRET || 'test-better-auth-secret',
        CI: 'true',
        NODE_ENV: 'test',
      },
    },
  );
  return parseVitestList(output);
}

async function listTurboTasks(base, filters) {
  const output = await runCommand(
    'bunx',
    ['turbo', 'run', 'test', '--affected', ...filters, '--dry=json'],
    {
      env: {
        ...process.env,
        TURBO_SCM_BASE: base,
      },
    },
  );
  return parseTurboDryRun(output);
}

function parseArguments(argv) {
  const values = {
    base: '',
    event: '',
    isCalledSuite: false,
    runHeavy: false,
    timings: path.join(
      process.env.RUNNER_TEMP || REPOSITORY_ROOT,
      'test-timings',
      'test-timings.json',
    ),
  };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--base') {
      values.base = argv[index + 1] ?? '';
      index += 1;
    } else if (argument === '--event') {
      values.event = argv[index + 1] ?? '';
      index += 1;
    } else if (argument === '--timings') {
      values.timings = argv[index + 1] ?? '';
      index += 1;
    } else if (argument === '--run-heavy') {
      values.runHeavy = (argv[index + 1] ?? '') === 'true';
      index += 1;
    } else if (argument === '--called-suite') {
      values.isCalledSuite = (argv[index + 1] ?? '') === 'true';
      index += 1;
    } else {
      throw new Error(`Unknown argument: ${argument}`);
    }
  }

  if (!values.event) throw new Error('--event is required');
  return values;
}

/**
 * The plan's job outputs, one entry each. The Plan job publishes the same
 * values to the jobs that start beside it (scripts/ci/test-plan-handoff.mjs).
 */
export function createPlanOutputs(plan, manifestPath) {
  return {
    app: plan.surfaces.app,
    api: plan.surfaces.api,
    app_tests: plan.appTests.applicable,
    api_tests: plan.apiTests.applicable,
    mcp_auth_runtime: plan.mcpAuthRuntime,
    server_suites: plan.serverSuites,
    app_count: plan.appTests.count,
    api_count: plan.apiTests.count,
    app_matrix: JSON.stringify(plan.appTests.matrix),
    api_matrix: JSON.stringify(plan.apiTests.matrix),
    force_full: plan.forceFull,
    setup_benchmark: plan.setupBenchmark,
    workspace_tests: plan.workspaceMatrix.include.length > 0,
    workspace_matrix: JSON.stringify(plan.workspaceMatrix),
    manifest: manifestPath,
  };
}

function writeOutputs(plan, manifestPath) {
  const outputPath = process.env.GITHUB_OUTPUT;
  if (!outputPath) {
    throw new Error('GITHUB_OUTPUT is required');
  }

  const outputs = createPlanOutputs(plan, manifestPath);

  appendFileSync(
    outputPath,
    `${Object.entries(outputs)
      .map(([key, value]) => `${key}=${String(value)}`)
      .join('\n')}\n`,
  );
}

function expectedShardSeconds({ timing }) {
  return timing.isTimed
    ? timing.shardSeconds.join(', ')
    : 'no recorded timings, even split';
}

function writeSummary(plan) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) return;

  const rows = [
    [
      'App tests',
      plan.forceFull ? 'all' : plan.appTests.count,
      plan.appTests.shards,
      expectedShardSeconds(plan.appTests),
    ],
    [
      'API tests',
      plan.forceFull ? 'all' : plan.apiTests.count,
      plan.apiTests.shards,
      expectedShardSeconds(plan.apiTests),
    ],
  ];
  const groupRows = Object.entries(plan.workspaceGroups).map(
    ([group, applies]) => [group, applies ? 'run' : 'skip'],
  );
  const summary = [
    '# Pull-request test plan',
    '',
    `- Base: \`${plan.base}\``,
    `- Full-suite escalation: ${plan.forceFull ? 'yes' : 'no'}`,
    `- Server suites (API E2E Full, production turn acceptance): ${plan.serverSuites ? 'run' : 'skip'}`,
    '',
    '| Surface | Test files | Shards | Expected seconds per shard |',
    '| --- | ---: | ---: | --- |',
    ...rows.map(
      ([surface, count, shards, expected]) =>
        `| ${surface} | ${count} | ${shards} | ${expected} |`,
    ),
    '',
    '| Workspace group | Plan |',
    '| --- | --- |',
    ...groupRows.map(([group, disposition]) => `| ${group} | ${disposition} |`),
    '',
  ].join('\n');

  appendFileSync(summaryPath, `${summary}\n`);
}

async function runCli() {
  const args = parseArguments(process.argv.slice(2));
  const base = normalizeBase(args.base);
  const changedFiles = await readChangedFiles(base);
  const classification = classifyChangedFiles(changedFiles);
  const forceFull = args.runHeavy || classification.forceFull;
  const forceAllSurfaces = !isChangeRunEvent(args.event);

  const appTestsPromise =
    !forceFull && (forceAllSurfaces || classification.app)
      ? listVitestFiles({
          base,
          config: './vitest.config.mts',
          cwd: path.join(REPOSITORY_ROOT, APP_SUITE_ROOT),
        })
      : Promise.resolve([]);
  const apiTestsPromise =
    !forceFull && (forceAllSurfaces || classification.api)
      ? listVitestFiles({
          base,
          config: 'vitest.config.ts',
          cwd: path.join(REPOSITORY_ROOT, API_SUITE_ROOT),
        })
      : Promise.resolve([]);
  // Workspace groups are computed for every event, not just pull requests.
  // Non-pull-request runs are heavy, so they run every active group.
  const turboTaskEntriesPromise = Promise.all(
    Object.entries(TURBO_TEST_GROUPS).map(async ([group, filters]) => [
      group,
      !forceFull ? await listTurboTasks(base, filters) : [],
    ]),
  );
  const [appTests, apiTests, turboTaskEntries] = await Promise.all([
    appTestsPromise,
    apiTestsPromise,
    turboTaskEntriesPromise,
  ]);
  const turboTasks = Object.fromEntries(turboTaskEntries);

  const plan = createPrTestPlan({
    base,
    changedFiles,
    appTests,
    apiTests,
    turboTasks,
    forceAllSurfaces,
    runHeavy: args.runHeavy,
    isCalledSuite: args.isCalledSuite,
    timings: loadTimings(args.timings),
  });
  const manifestPath = path.join(
    process.env.RUNNER_TEMP || REPOSITORY_ROOT,
    'pr-test-plan.json',
  );

  writeFileSync(manifestPath, `${JSON.stringify(plan, null, 2)}\n`);
  writeOutputs(plan, manifestPath);
  writeSummary(plan);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
