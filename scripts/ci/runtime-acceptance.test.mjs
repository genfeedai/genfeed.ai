import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

import {
  AGENT_PRODUCTION_FILES,
  AGENT_PRODUCTION_TITLES,
  BASELINE_SOURCE_CONTRACT,
  BRAND_PATH,
  BRAND_SOURCE_CONTRACT,
  buildEvidence,
  buildLearningRedisReceipt,
  CRUN_SOURCE_CONTRACT,
  captureCommand,
  cleanupFinalCrunResources,
  cleanupFinalOwnedDatabase,
  collectConnectedEvidence,
  collectIsolationEvidence,
  createFinalCrunDatabaseAllocator,
  createFinalOwnedDatabase,
  createState,
  DATASET_TYPECHECK_HEAP_MB,
  DEDICATED_BUDGETS,
  DELEGATED_API_FILES,
  databaseUrl,
  datasetChildEnvironment,
  dedicatedChildEnvironment,
  ENVELOPE_LIMIT,
  execution,
  FINAL_LEARNING_BUDGET,
  failureSummary,
  hasFinalCrunTerminationProof,
  hasFinalLearningTerminationProof,
  LEARNING_DELEGATED_API_FILES,
  LEARNING_SOURCE_CONTRACT,
  learningChildEnvironment,
  learningCiIdentity,
  learningRedisRunId,
  loadState,
  PG_TITLES,
  PUBLISHER_CONTRACTS,
  parseArguments,
  parseDatasetRecords,
  parseProtocolTotals,
  performDedicatedCleanup,
  persistVisualJournal,
  postgresClientInvocation,
  privateVitestReporterArguments,
  RAW_LIMIT,
  REQUIRED,
  readPostgresCredentials,
  redactBytes,
  removeValidatedVisualRenderers,
  rendererContainerNames,
  requireLearningRedisBlank,
  requireLearningSourceContract,
  runBounded,
  runFinalCrunBounded,
  runFinalLearningBounded,
  STORAGE_PATHS,
  STORAGE_SOURCE_CONTRACT,
  safeFile,
  sealState,
  selectFinalCrunCleanupResult,
  startDedicatedControlProcess,
  startRegisteredDedicatedProcess,
  startVisualProcess,
  stopVisualGroups,
  superviseDedicatedAcceptance,
  superviseVisualCase,
  superviseVisualCases,
  VISUAL_CASES,
  VISUAL_LIBRARY_CONTRACT,
  VISUAL_LIBRARY_LIMITS,
  VISUAL_RENDERLESS_TITLES,
  validateBrandOwnerContract,
  validateCrunManifest,
  validateOutcome,
  validateOwnerContract,
  validateReport,
  validateSha,
  validateSharedApiFullPartition,
  validateTiming,
  validateUrl,
  validateVisualScenarioEvidence,
  validateVisualSelection,
  verifyBaselineSources,
  verifyDedicatedSources,
  verifyFinalLearningCleanup,
  verifyFrozenSources,
  verifyVisualRuntimeProbe,
  verifyVisualScenarioSources,
  visualProtocolFiles,
  visualSelection,
  waitForPostgres,
  workBudget,
} from './runtime-acceptance.mjs';

const SHA = 'a'.repeat(40);
const CONTROL = 'b'.repeat(40);
const identity = {
  version: 1,
  candidateSHA: SHA,
  controlSHA: CONTROL,
  group: 'dataset-diagnostic',
};
const child = { exitCode: 0, signal: null, timedOut: false };
const report = (assertions, name = '/fixture/sample.spec.ts') => ({
  success: true,
  testResults: [{ name, assertionResults: assertions }],
});
const assertion = (fullName, status = 'passed') => ({ fullName, status });
const ownerContract = () => ({
  version: 1,
  brand: {
    path: BRAND_PATH,
    sha256: 'c'.repeat(64),
    passedTitles: ['brand race'],
  },
  storage: STORAGE_PATHS.map((file, index) => ({
    path: file,
    sha256: 'd'.repeat(64),
    passedTitles: [`storage ${index}`],
  })),
});
async function fixture(t) {
  const directory = await mkdtemp(
    path.join(tmpdir(), 'runtime-acceptance-test-'),
  );
  t.after(() => rm(directory, { recursive: true, force: true }));
  return realpath(directory);
}
function datasetRecord(kind, size, run, diagnostic = false) {
  return {
    datasetBenchmark: !diagnostic,
    ...(diagnostic ? { datasetDiagnostic: true } : {}),
    samplePurpose: diagnostic
      ? 'diagnostic-only-not-matrix-acceptance'
      : run === 0
        ? 'matrix-warmup'
        : 'matrix-measurement',
    kind,
    size,
    run,
    elapsedMs: 100,
    transactionElapsedMs: 90,
    queries: 1,
    candidatePages: 1,
    graphBatches: 1,
    secondaryGraphBatches: 1,
    decisionLockBatches: 1,
    maxBindParameters: 100,
    selectedRows: size + (kind === 'mixed' ? 1 : 0),
    graphNodesMaxPass: kind === 'owned' ? 0 : 7 * size + 36,
    graphEdgesMaxPass: kind === 'owned' ? 0 : 12 * size + 210,
  };
}
const matrix = () =>
  [1000, 10000, 100000]
    .flatMap((size) =>
      ['owned', 'consented'].flatMap((kind) =>
        [0, 1, 2, 3].map((run) => datasetRecord(kind, size, run)),
      ),
    )
    .concat(datasetRecord('mixed', 10000, 1));
const lines = (records) =>
  records
    .map((record) => `stdout | fixture\n${JSON.stringify(record)}`)
    .join('\n');

test('rejects arbitrary runner commands, arguments and nonexact SHAs', () => {
  assert.equal(validateSha(SHA), SHA);
  for (const value of [
    'master',
    SHA.toUpperCase(),
    'a'.repeat(39),
    `${SHA};echo unsafe`,
  ])
    assert.throws(() => validateSha(value));
  const base = [
    'final',
    '--repo',
    '/fixture',
    '--state',
    '/state',
    '--candidate-sha',
    SHA,
    '--control-sha',
    CONTROL,
  ];
  assert.equal(parseArguments(base).command, 'final');
  for (const args of [
    ['shell', ...base.slice(1)],
    [...base, '--command', 'echo'],
    [...base, '--group', 'final'],
    [...base, '--repo', '/again'],
    [...base.slice(0, -1)],
    ['preflight', ...base.slice(1), '--group', 'unknown'],
  ])
    assert.throws(() => parseArguments(args));
});

function fixtureCredentials() {
  return { username: 'genfeed', password: randomBytes(24).toString('hex') };
}
function credentialEnv(credentials = fixtureCredentials()) {
  return {
    RUNTIME_ACCEPTANCE_POSTGRES_USER: credentials.username,
    RUNTIME_ACCEPTANCE_POSTGRES_PASSWORD: credentials.password,
  };
}
function postgresFixtureUrl(credentials, mutate = () => {}) {
  const url = new URL(databaseUrl('owned_test', credentials));
  mutate(url);
  return url.href;
}
test('requires loopback dedicated PostgreSQL and explicit Redis DB without host overrides', () => {
  const credentials = fixtureCredentials();
  validateUrl(
    postgresFixtureUrl(credentials),
    'postgres',
    'owned_test',
    credentials,
  );
  validateUrl('redis://localhost:6379/11', 'redis');
  for (const mutate of [
    (url) => {
      url.hostname = 'prod';
    },
    (url) => {
      url.port = '';
    },
    (url) => {
      url.pathname = '/production';
    },
    (url) => {
      url.searchParams.set('HOSTADDR', 'prod');
    },
  ])
    assert.throws(() =>
      validateUrl(
        postgresFixtureUrl(credentials, mutate),
        'postgres',
        'owned_test',
        credentials,
      ),
    );
  for (const value of [
    'redis://localhost:6379',
    'redis://localhost:6379/foo',
    'redis://user@localhost:6379/1',
    'redis://localhost/1',
    'redis://localhost:6379/1?service=prod',
  ])
    assert.throws(() => validateUrl(value, 'redis'));
});

test('owner contract fixes all seven paths, hashes and nonempty unique title sets', () => {
  assert.deepEqual(
    validateOwnerContract(JSON.stringify(ownerContract())),
    ownerContract(),
  );
  const mutations = [
    (value) => {
      value.version = 2;
    },
    (value) => {
      value.extra = true;
    },
    (value) => {
      value.brand.path = 'elsewhere.spec.ts';
    },
    (value) => {
      value.brand.sha256 = 'unknown';
    },
    (value) => {
      value.brand.passedTitles = [];
    },
    (value) => {
      value.storage.pop();
    },
    (value) => {
      value.storage[1] = value.storage[0];
    },
    (value) => {
      value.storage[0].passedTitles = ['brand race'];
    },
    (value) => {
      value.storage[0].passedTitles = ['one', 'one'];
    },
  ];
  for (const mutate of mutations) {
    const value = ownerContract();
    mutate(value);
    assert.throws(() => validateOwnerContract(value));
  }
  assert.throws(() => validateOwnerContract(''));
});

test('requires actual successful original exit, exact cases, and only permitted skips', () => {
  const contracts = [
    {
      file: 'sample.spec.ts',
      count: 1,
      titles: ['actual case'],
      skipped: ['intentional performance'],
    },
  ];
  const valid = report([
    assertion('actual case'),
    assertion('intentional performance', 'pending'),
  ]);
  assert.equal(validateReport(valid, contracts, child)[0].passed, 1);
  for (const result of [
    { ...child, exitCode: 1 },
    { ...child, signal: 'SIGTERM' },
    { ...child, timedOut: true },
  ])
    assert.throws(() => validateReport(valid, contracts, result));
  for (const value of [
    undefined,
    {},
    report([]),
    report([assertion('actual case', 'pending')]),
    report([assertion('actual case', 'failed')]),
    report([assertion('actual case', 'todo')]),
    report([
      assertion('different'),
      assertion('intentional performance', 'pending'),
    ]),
    report([assertion('actual case'), assertion('unexpected', 'pending')]),
    report([assertion('actual case'), assertion('actual case')]),
    { ...valid, success: false },
  ])
    assert.throws(() => validateReport(value, contracts, child));
  assert.throws(() =>
    validateReport(
      valid,
      [...contracts, { file: 'missing.spec.ts', count: 1 }],
      child,
    ),
  );
  assert.throws(() =>
    validateReport(
      report([assertion('actual case')], '/fixture/elsewhere.spec.ts'),
      contracts,
      child,
    ),
  );
});

test('dataset diagnostic cannot satisfy weekly matrix and matrix coverage is exact', () => {
  const diagnostic = [
    datasetRecord('consented', 10000, 1, true),
    datasetRecord('consented', 100000, 1, true),
  ];
  assert.equal(parseDatasetRecords(lines(diagnostic), 'diagnostic').length, 2);
  assert.equal(parseDatasetRecords(lines(matrix()), 'matrix').length, 25);
  assert.throws(() => parseDatasetRecords(lines(diagnostic), 'matrix'));
  assert.throws(() => parseDatasetRecords(lines(matrix()), 'diagnostic'));
  assert.throws(() => parseDatasetRecords(lines(matrix().slice(1)), 'matrix'));
  const duplicate = matrix();
  duplicate[1] = duplicate[0];
  assert.throws(() => parseDatasetRecords(lines(duplicate), 'matrix'));
  assert.throws(() =>
    parseDatasetRecords(
      `${lines(matrix())}\n{"datasetBenchmark":true,broken`,
      'matrix',
    ),
  );
  assert.throws(() =>
    parseDatasetRecords(
      `${lines(matrix())}\ndatasetDiagnostic malformed`,
      'matrix',
    ),
  );
});

test('deployment requires exact 10k smoke evidence and never accepts the weekly matrix', () => {
  const smoke = ['owned', 'consented', 'mixed'].map((kind) => ({
    ...datasetRecord(kind, 10000, 1),
    datasetBenchmark: false,
    datasetSmoke: true,
    samplePurpose: 'deployment-smoke',
  }));
  assert.equal(parseDatasetRecords(lines(smoke), 'smoke').length, 3);
  assert.throws(() => parseDatasetRecords(lines(matrix()), 'smoke'));
  assert.throws(() => parseDatasetRecords(lines(smoke), 'matrix'));
  assert.throws(() => parseDatasetRecords(lines(smoke.slice(1)), 'smoke'));
  for (const field of ['size', 'run', 'samplePurpose', 'datasetSmoke']) {
    const wrong = structuredClone(smoke);
    wrong[1][field] = {
      size: 100000,
      run: 0,
      samplePurpose: 'matrix-measurement',
      datasetSmoke: false,
    }[field];
    assert.throws(() => parseDatasetRecords(lines(wrong), 'smoke'));
  }
  const duplicated = structuredClone(smoke);
  duplicated[1] = duplicated[0];
  assert.throws(() => parseDatasetRecords(lines(duplicated), 'smoke'));
  assert.throws(() =>
    parseDatasetRecords(
      `${lines(smoke)}\n{"datasetSmoke":true,broken`,
      'smoke',
    ),
  );
  const obsoleteGraph = structuredClone(smoke);
  obsoleteGraph[1].graphNodesMaxPass = 4 * 10000 + 21;
  obsoleteGraph[1].graphEdgesMaxPass = 6 * 10000 + 200;
  assert.throws(() => parseDatasetRecords(lines(obsoleteGraph), 'smoke'));
  const tooSlow = structuredClone(smoke);
  tooSlow[1].elapsedMs = 60001;
  assert.throws(() => parseDatasetRecords(lines(tooSlow), 'smoke'));
});

const DATASET_WORKFLOW = new URL(
  '../../.github/workflows/_dataset-acceptance.yml',
  import.meta.url,
);

function datasetExpression(value, context) {
  return value.replace(/\$\{\{ (.+?) \}\}/g, (_match, expression) =>
    runInNewContext(expression, context),
  );
}

test('dataset entrypoints route smoke, profile and weekly scale to one bounded job', async () => {
  const shared = await readFile(DATASET_WORKFLOW, 'utf8');
  assert.match(shared, /^on:\n {2}workflow_call:/m);
  assert.doesNotMatch(shared, /workflow_dispatch:|schedule:|secrets:|: write/);
  assert.deepEqual(
    [...shared.split('permissions:')[0].matchAll(/^ {6}(\w+):$/gm)].map(
      (match) => match[1],
    ),
    ['group', 'candidate_sha'],
  );
  for (const [file, job, mode, candidate, group, lane, minutes, name] of [
    [
      'dataset-diagnostic.yml',
      'diagnostic',
      'smoke',
      SHA,
      'dataset-smoke',
      'dataset-diagnostic',
      20,
      'Bounded Dataset Diagnostic',
    ],
    [
      'dataset-diagnostic.yml',
      'diagnostic',
      'profile',
      SHA,
      'dataset-diagnostic',
      'dataset-diagnostic',
      20,
      'Bounded Dataset Diagnostic',
    ],
    [
      'dataset-scale.yml',
      'scale',
      undefined,
      SHA,
      'dataset-scale',
      'dataset-scale',
      40,
      'Weekly 100k Dataset Scale',
    ],
    [
      'dataset-scale.yml',
      'scale',
      undefined,
      '',
      'dataset-scale',
      'dataset-scale',
      40,
      'Weekly 100k Dataset Scale',
    ],
  ]) {
    const entry = await readFile(
      new URL(`../../.github/workflows/${file}`, import.meta.url),
      'utf8',
    );
    assert.match(entry, new RegExp(`^jobs:\\n {2}${job}:`, 'm'));
    const scale = job === 'scale';
    assert.ok(
      entry.startsWith(`name: Dataset ${scale ? 'Scale' : 'Diagnostic'}\n`),
    );
    assert.ok(entry.includes(`group: dataset-${job}-\${{ github.ref }}`));
    assert.match(entry, /cancel-in-progress: false/);
    assert.match(entry, /permissions:\n {6}contents: read/);
    if (!scale) assert.match(entry, /required: true/);
    assert.equal((entry.match(/uses:/g) ?? []).length, 1);
    assert.match(
      entry,
      /uses: \.\/\.github\/workflows\/_dataset-acceptance.yml/,
    );
    assert.doesNotMatch(entry, /steps:|services:|runs-on:|secrets:/);
    const context = {
      inputs: { mode, candidate_sha: candidate },
      github: { sha: CONTROL },
    };
    const routed = Object.fromEntries(
      ['group', 'candidate_sha'].map((key) => [
        key,
        datasetExpression(
          entry.match(new RegExp(`^ {6}${key}: (.+)$`, 'm'))?.[1] ?? '',
          context,
        ),
      ]),
    );
    assert.deepEqual(routed, {
      group,
      candidate_sha: scale ? CONTROL : candidate || CONTROL,
    });
    const sharedContext = { inputs: routed };
    assert.equal(
      datasetExpression(
        shared.match(/^ {4}timeout-minutes: (.+)$/m)[1],
        sharedContext,
      ),
      String(minutes),
    );
    assert.equal(
      datasetExpression(shared.match(/^ {4}name: (.+)$/m)[1], sharedContext),
      name,
    );
    assert.equal(
      datasetExpression(
        shared.match(/^ {6}DATASET_LANE: (.+)$/m)[1],
        sharedContext,
      ),
      lane,
    );
    const evidenceContext = {
      ...sharedContext,
      env: { DATASET_LANE: lane },
      runner: { temp: '/runner-temp' },
    };
    const upload = shared.split('- name: Retain dataset evidence\n')[1];
    assert.equal(
      datasetExpression(upload.match(/^ {10}name: (.+)$/m)[1], evidenceContext),
      `${lane}-${routed.candidate_sha}`,
    );
    assert.deepEqual(
      [...upload.matchAll(/^ {12}(\$\{\{ runner.temp \}\}.+)$/gm)].map(
        (match) => datasetExpression(match[1], evidenceContext),
      ),
      [
        `/runner-temp/${lane}/public/receipt.json`,
        `/runner-temp/${lane}/public/evidence.json`,
      ],
    );
    assert.match(shared, /CANDIDATE_SHA: \$\{\{ inputs.candidate_sha \}\}/);
    assert.match(shared, /DATASET_GROUP: \$\{\{ inputs.group \}\}/);
    for (const invalid of ['', 'master', 'A'.repeat(40), `${SHA};true`]) {
      assert.throws(() =>
        parseArguments([
          'preflight',
          '--repo',
          '/repo',
          '--state',
          '/state',
          '--candidate-sha',
          invalid,
          '--control-sha',
          CONTROL,
          '--group',
          group,
        ]),
      );
    }
  }
});

const IMPORT_SPECIFIER_PATTERN =
  /(?:\b(?:import|export)\b[^;'"`]*?\bfrom\s*|\bimport\s*\(?\s*)(['"])([^'"\n]+)\1/g;

async function importClosure(entry) {
  const files = new Set();
  const bare = new Set();
  const pending = [entry];
  while (pending.length) {
    const file = pending.pop();
    if (files.has(file)) continue;
    files.add(file);
    const source = await readFile(file, 'utf8');
    for (const [, , specifier] of source.matchAll(IMPORT_SPECIFIER_PATTERN)) {
      if (specifier.startsWith('.'))
        pending.push(path.resolve(path.dirname(file), specifier));
      else if (!specifier.startsWith('node:')) bare.add(specifier);
    }
  }
  return { files: [...files], bare: [...bare] };
}

test('dataset frozen controller carries every file it imports and runs from an empty directory', async (t) => {
  const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
  const shared = await readFile(DATASET_WORKFLOW, 'utf8');
  const freeze = shared
    .split('- name: Validate control identity and freeze controller\n')[1]
    .split('\n      - name:')[0]
    .split('        run: |\n')[1]
    .replace(/^ {10}/gm, '')
    .split('\n')
    .filter(
      (line) => !line.startsWith('node scripts/ci/runtime-acceptance.mjs'),
    )
    .join('\n');
  const runnerTemp = await fixture(t);
  const controlDir = path.join(runnerTemp, 'runtime-acceptance-control');
  const frozen = spawnSync('bash', ['-c', freeze], {
    encoding: 'utf8',
    cwd: repoRoot,
    env: {
      ...process.env,
      CONTROL_DIR: controlDir,
      RUNNER_TEMP: runnerTemp,
    },
  });
  assert.equal(frozen.status, 0, frozen.stderr);

  const controller = fileURLToPath(CLI_PATH);
  const relativeController = path.relative(repoRoot, controller);
  const closure = await importClosure(controller);
  assert.deepEqual(closure.bare, []);
  assert.ok(
    closure.files.some((file) => file.endsWith('visual-code/protocol.mjs')),
  );
  for (const file of closure.files) {
    const relative = path.relative(repoRoot, file);
    assert.deepEqual(
      await readFile(path.join(controlDir, relative)),
      await readFile(file),
      `${relative} is imported by the controller but not frozen with it`,
    );
  }
  assert.ok(
    shared.includes(
      `CONTROL_RUNNER=$RUNNER_TEMP/runtime-acceptance-control/${relativeController}`,
    ),
  );
  const loaded = spawnSync(
    process.execPath,
    [path.join(controlDir, relativeController), 'unsupported'],
    { encoding: 'utf8', cwd: await fixture(t) },
  );
  assert.equal(loaded.stderr, 'runtime-acceptance INVALID_COMMAND\n');
  assert.equal(loaded.status, 1);
});

test('dataset group boundary accepts only three groups before creating deadline or state metadata', async (t) => {
  const shared = await readFile(DATASET_WORKFLOW, 'utf8');
  const anchor = shared
    .split('- name: Anchor acceptance job deadline\n')[1]
    ?.split('\n      - name:')[0];
  assert.ok(anchor);
  const script = anchor.split('        run: |\n')[1].replace(/^ {10}/gm, '');
  for (const group of [
    'dataset-smoke',
    'dataset-diagnostic',
    'dataset-scale',
    '',
    'final',
    'dataset-scale\nfinal',
    '../dataset-scale',
    'dataset-scale; touch unexpected',
  ]) {
    const root = await fixture(t);
    const output = path.join(root, 'github-env');
    const result = spawnSync('bash', ['-c', script], {
      encoding: 'utf8',
      cwd: root,
      env: {
        ...process.env,
        DATASET_GROUP: group,
        DATASET_LANE:
          group === 'dataset-scale' ? 'dataset-scale' : 'dataset-diagnostic',
        RUNNER_TEMP: root,
        GITHUB_ENV: output,
      },
    });
    if (
      ['dataset-smoke', 'dataset-diagnostic', 'dataset-scale'].includes(group)
    ) {
      assert.equal(result.status, 0, result.stderr);
      const metadata = await readFile(output, 'utf8');
      assert.match(metadata, /^RUNTIME_ACCEPTANCE_JOB_STARTED_MS=/m);
      assert.ok(
        metadata.includes(
          `ACCEPTANCE_STATE=${root}/${group === 'dataset-scale' ? 'dataset-scale' : 'dataset-diagnostic'}\n`,
        ),
      );
      assert.ok(
        metadata.includes(
          `CONTROL_RUNNER=${root}/runtime-acceptance-control/scripts/ci/runtime-acceptance.mjs\n`,
        ),
      );
    } else {
      assert.notEqual(result.status, 0, group);
      await assert.rejects(lstat(output));
    }
    await assert.rejects(lstat(path.join(root, 'unexpected')));
  }
});

test('shared dataset job keeps control, candidate and guarded evidence boundaries in order', async () => {
  const shared = await readFile(DATASET_WORKFLOW, 'utf8');
  assert.deepEqual(
    [...shared.matchAll(/^ {6}- name: (.+)$/gm)].map((match) => match[1]),
    [
      'Anchor acceptance job deadline',
      'Checkout inspected control source',
      'Setup preflight Node.js 26.x',
      'Validate control identity and freeze controller',
      'Checkout exact dataset candidate',
      'Require exact candidate checkout',
      'Restore inspected setup action',
      'Setup Bun environment',
      'Build packages',
      'Run bounded dataset acceptance with frozen controller',
      'Seal available dataset evidence',
      'Retain dataset evidence',
    ],
  );
  const step = (name) =>
    shared.split(`- name: ${name}\n`)[1].split('\n      - name:')[0];
  for (const [name, ref] of [
    ['Checkout inspected control source', 'github.sha'],
    ['Checkout exact dataset candidate', 'inputs.candidate_sha'],
  ]) {
    assert.ok(step(name).includes(`ref: \${{ ${ref} }}`));
    assert.match(step(name), /persist-credentials: false/);
    assert.match(
      step(name),
      /uses: actions\/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1/,
    );
  }
  assert.match(shared, /CONTROL_SHA: \$\{\{ github.sha \}\}/);
  assert.match(step('Setup preflight Node.js 26.x'), /node-version: '26.x'/);
  const preflight = step('Validate control identity and freeze controller');
  assert.match(preflight, /id: preflight/);
  assert.match(
    preflight,
    /preflight --repo "\$ACCEPTANCE_REPO" --state "\$ACCEPTANCE_STATE" --candidate-sha "\$CANDIDATE_SHA" --control-sha "\$CONTROL_SHA" --group "\$DATASET_GROUP"\n {10}test ! -e "\$CONTROL_DIR"\n {10}umask 077\n(?: {10}.+\n)+? {10}cp -R \.github\/actions\/setup-bun-env "\$RUNNER_TEMP\/setup-bun-env-control"/,
  );
  assert.match(
    step('Build packages'),
    /run: bunx turbo run build --filter="\.\/packages\/\*"/,
  );
  assert.match(
    step('Run bounded dataset acceptance with frozen controller'),
    /RUNTIME_ACCEPTANCE_POSTGRES_ID: \$\{\{ job.services.postgres.id \}\}/,
  );
  const invocation =
    '--repo "$ACCEPTANCE_REPO" --state "$ACCEPTANCE_STATE" --candidate-sha "$CANDIDATE_SHA" --control-sha "$CONTROL_SHA"';
  assert.ok(
    step('Run bounded dataset acceptance with frozen controller').includes(
      `run: node "$CONTROL_RUNNER" "$DATASET_GROUP" ${invocation}`,
    ),
  );
  const seal = step('Seal available dataset evidence');
  assert.ok(seal.includes(`run: node "$CONTROL_RUNNER" seal ${invocation}`));
  assert.match(
    seal,
    /if: always\(\) && steps.preflight.outputs.prepared == 'true'/,
  );
  const upload = step('Retain dataset evidence');
  assert.match(
    upload,
    /if: always\(\) && steps.preflight.outputs.prepared == 'true' && steps.seal.outcome != 'skipped'/,
  );
  assert.match(
    upload,
    /uses: actions\/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9/,
  );
  assert.match(upload, /retention-days: 7\n {10}if-no-files-found: error/);
  assert.match(shared, /image: pgvector\/pgvector:pg17/);
  assert.match(
    shared,
    /POSTGRES_DB: test\n {10}POSTGRES_USER: genfeed\n {10}POSTGRES_PASSWORD: genfeed_local/,
  );
  assert.match(shared, /- 5432:5432/);
  assert.match(
    shared,
    /--health-cmd "pg_isready -U genfeed -d test"\n {10}--health-interval 5s\n {10}--health-timeout 5s\n {10}--health-retries 10/,
  );
  assert.doesNotMatch(
    shared,
    /continue-on-error|secrets:|: write|persist-credentials: true/,
  );
});

test('shared dataset candidate check rejects mismatched HEAD and each absent or symlink fixture', async (t) => {
  const shared = await readFile(DATASET_WORKFLOW, 'utf8');
  const check = shared
    .split('- name: Require exact candidate checkout\n')[1]
    .split('\n      - name:')[0];
  const script = check.split('        run: |\n')[1].replace(/^ {10}/gm, '');
  const { repo, options } = await preflightFixture(t);
  const directory = path.join(
    repo,
    'apps/server/api/src/collections/content-learning/services',
  );
  await mkdir(directory, { recursive: true });
  const files = [
    'learning-dataset.service.ts',
    'learning-dataset-graph.service.ts',
    'learning-dataset.service.spec.ts',
    'learning-dataset.postgres.spec.ts',
    'learning-dataset-publication.fixture.ts',
    'learning-dataset-scale.fixture.ts',
  ];
  for (const file of files)
    await writeFile(path.join(directory, file), 'synthetic fixture');
  const run = (candidate = options['candidate-sha']) =>
    spawnSync('bash', ['-c', script], {
      cwd: repo,
      env: { ...process.env, CANDIDATE_SHA: candidate },
      encoding: 'utf8',
    });
  assert.equal(run().status, 0);
  assert.notEqual(run(SHA).status, 0);
  for (const file of files) {
    const location = path.join(directory, file);
    await rm(location);
    assert.notEqual(run().status, 0, `missing ${file}`);
    await symlink(path.join(repo, 'fixture'), location);
    assert.notEqual(run().status, 0, `symlink ${file}`);
    await rm(location);
    await writeFile(location, 'synthetic fixture');
  }
  assert.equal(run().status, 0);
});

test('100k scale workflow is weekly-only and separate from deployment acceptance', async () => {
  const workflow = await readFile(
    new URL('../../.github/workflows/dataset-scale.yml', import.meta.url),
    'utf8',
  );
  assert.match(workflow, /schedule:\s*- cron: '0 3 \* \* 0'/);
  assert.doesNotMatch(
    workflow,
    /workflow_dispatch:|workflow_call:|workflow_run:|push:/,
  );
  const shared = await readFile(DATASET_WORKFLOW, 'utf8');
  assert.match(shared, /inputs.group == 'dataset-scale' && 40 \|\| 20/);
  assert.match(workflow, /^ {6}group: dataset-scale$/m);
  assert.match(shared, /--group "\$DATASET_GROUP"/);
  assert.match(shared, /node "\$CONTROL_RUNNER" "\$DATASET_GROUP"/);
  assert.match(workflow, /candidate_sha: \$\{\{ github.sha \}\}/);
  assert.match(shared, /if-no-files-found: error/);
  const controller = await readFile(CLI_PATH, 'utf8');
  assert.match(
    controller,
    /final: \[\s*'learning-runtime',\s*'dataset-correctness',\s*'dataset-typecheck',\s*'dataset-smoke'/,
  );
  assert.match(
    controller,
    /'dataset-scale': \[\s*'dataset-correctness',\s*'dataset-typecheck',\s*'dataset-matrix'/,
  );
});

test('retains unchanged dataset latency, SQL, bind and graph bounds', () => {
  for (const [field, value] of [
    ['elapsedMs', 30001],
    ['transactionElapsedMs', 30001],
    ['queries', 100000],
    ['maxBindParameters', 32768],
    ['selectedRows', 999],
    ['graphNodesMaxPass', 1],
    ['graphEdgesMaxPass', 1],
    ['elapsedMs', -1],
  ]) {
    const records = matrix();
    records[0][field] = value;
    assert.throws(() => parseDatasetRecords(lines(records), 'matrix'));
  }
  const records = matrix();
  records[4].elapsedMs = 75001;
  assert.throws(() => parseDatasetRecords(lines(records), 'matrix'));
});

test('plaintext evidence carries both SHAs and the payload verbatim', () => {
  const payload = {
    outcome: { error: 'readable error', prompt: 'readable prompt' },
    files: [{ path: 'source.ts', bytes: 'media' }],
  };
  const document = JSON.parse(buildEvidence(payload, identity, {}));
  assert.deepEqual(document, {
    version: 1,
    candidateSHA: SHA,
    controlSHA: CONTROL,
    group: 'dataset-diagnostic',
    ...payload,
  });
});

test('evidence redacts environment values whose names look secret and nothing else', () => {
  const env = {
    GITHUB_TOKEN: 'ghs_token_value_123',
    SOME_API_KEY: 'key-value-456',
    DB_PASSWORD: 'pass/word"789',
    CLIENT_SECRET: 'secret-value-000',
    SHORT_TOKEN: 'abc',
    CI_JOB: 'plain-public-value',
  };
  const payload = {
    outcome: {
      error: `boom ${env.GITHUB_TOKEN} ${env.DB_PASSWORD} ${env.CI_JOB} ${env.SHORT_TOKEN}`,
    },
    files: [
      {
        path: 'raw/log.stdout',
        bytes: redactBytes(
          Buffer.from(`leak ${env.SOME_API_KEY} and ${env.CLIENT_SECRET}`),
          env,
        ).toString('base64'),
      },
    ],
  };
  const serialized = buildEvidence(payload, identity, env);
  for (const value of [
    env.GITHUB_TOKEN,
    env.SOME_API_KEY,
    env.DB_PASSWORD,
    JSON.stringify(env.DB_PASSWORD).slice(1, -1),
    env.CLIENT_SECRET,
  ])
    assert.ok(!serialized.includes(value), value);
  const document = JSON.parse(serialized);
  assert.match(document.outcome.error, /\[REDACTED\]/);
  assert.ok(document.outcome.error.includes(env.CI_JOB));
  assert.ok(document.outcome.error.includes(env.SHORT_TOKEN));
  assert.equal(
    Buffer.from(document.files[0].bytes, 'base64').toString(),
    'leak [REDACTED] and [REDACTED]',
  );
  const binary = Buffer.from([0, 1, 2, ...Buffer.from(env.SOME_API_KEY)]);
  assert.equal(redactBytes(binary, env), binary);
});

test('evidence redacts credential values by shape and by connection-style env names', () => {
  const env = {
    DATABASE_URL: 'internal-db-host.example:5432/appdb',
    REDIS_URL: 'cache-host-internal:6379',
    SERVICE_DSN: 'dsn-opaque-value-1',
    UPSTREAM_CONNECTION: 'conn-opaque-value-2',
    PUBLIC_LABEL: 'plain-public-value',
  };
  const leaks = {
    userinfo: 'hunter2-userinfo-pass',
    dsn: 'dsn-user:dsn-pass-secret',
    bearer: 'bearerTokenValue1234567890',
    authHeader: 'basicHeaderCredential9876',
    sig: 'amzSignatureValue42',
    cred: 'AKIAEXAMPLEKEY/20261004/us-east-1/s3/aws4_request',
    plainSignature: 'plainSignatureValue77',
    queryToken: 'queryTokenValue88',
    tabbed: 'tabbedSecretToken123',
    apos: "p'ass123456",
  };
  const text = [
    `fetch https://deploy:${leaks.userinfo}@registry.example.com/path failed`,
    `postgresql://${leaks.dsn}@db.internal:5432/app?sslmode=require`,
    `redis://:redispass@cache.internal:6379/0`,
    `request -H "Authorization: Bearer ${leaks.bearer}"`,
    `{"headers":{"Authorization":"Basic ${leaks.authHeader}"}}`,
    `Bearer ${leaks.bearer}`,
    `Authorization: Bearer\t${leaks.tabbed}`,
    `postgresql://svc:${leaks.apos}@db.example/app`,
    `https://bucket.s3.amazonaws.com/o?X-Amz-Credential=${encodeURIComponent(leaks.cred)}&X-Amz-Signature=${leaks.sig}&X-Amz-Expires=60`,
    `https://x.example/f?Signature=${leaks.plainSignature}&token=${leaks.queryToken}&keep=visible`,
    `connect ${env.DATABASE_URL} ${env.REDIS_URL} ${env.SERVICE_DSN} ${env.UPSTREAM_CONNECTION} ${env.PUBLIC_LABEL}`,
  ].join('\n');
  const serialized = buildEvidence({ outcome: { error: text } }, identity, env);
  for (const value of [
    ...Object.values(leaks),
    encodeURIComponent(leaks.cred),
    'redispass',
    env.DATABASE_URL,
    env.REDIS_URL,
    env.SERVICE_DSN,
    env.UPSTREAM_CONNECTION,
  ])
    assert.ok(!serialized.includes(value), value);
  const redactedError = JSON.parse(serialized).outcome.error;
  assert.ok(redactedError.includes(env.PUBLIC_LABEL));
  assert.ok(redactedError.includes('keep=visible'));
  assert.ok(redactedError.includes('registry.example.com/path'));
  assert.ok(redactedError.includes('X-Amz-Expires=60'));
  const bytes = redactBytes(Buffer.from(text), env).toString();
  assert.ok(!bytes.includes(leaks.sig) && !bytes.includes(leaks.bearer));
});

test('size policy rejects oversized raw evidence rather than truncating it', () => {
  assert.equal(RAW_LIMIT, 50 * 1024 * 1024);
  assert.equal(ENVELOPE_LIMIT, 100 * 1024 * 1024);
  assert.throws(() =>
    buildEvidence(
      { bytes: 'x'.repeat(Math.ceil(RAW_LIMIT * 1.4 + 65537)) },
      identity,
      {},
    ),
  );
});

test('evidence reader refuses traversal, symlinks and nonprivate modes', async (t) => {
  const root = await fixture(t);
  await writeFile(path.join(root, 'safe'), 'private', { mode: 0o600 });
  assert.equal((await safeFile(root, 'safe')).toString(), 'private');
  await assert.rejects(safeFile(root, '../safe'));
  await assert.rejects(safeFile(root, '/safe'));
  await symlink(path.join(root, 'safe'), path.join(root, 'link'));
  await assert.rejects(safeFile(root, 'link'));
  await chmod(path.join(root, 'safe'), 0o644);
  await assert.rejects(safeFile(root, 'safe'));
  await chmod(path.join(root, 'safe'), 0o600);
  await assert.rejects(safeFile(root, 'safe', 1));
});

test('Crun manifest accepts owner atomic replacement content but refuses broad cleanup keys', () => {
  const directory = '/tmp/crun-owned-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  const manifest = {
    version: 1,
    schema: `crun_flow_${'a'.repeat(32)}`,
    ownedDirectory: directory,
    redisKeys: [
      `crun:requests:${'b'.repeat(64)}`,
      `crun:quote:${'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa:'.repeat(2)}aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa:consumed`,
    ],
  };
  assert.deepEqual(validateCrunManifest(manifest, directory), manifest);
  for (const value of [
    { ...manifest, ownedDirectory: '/tmp/other' },
    { ...manifest, schema: 'public' },
    { ...manifest, redisKeys: ['*'] },
    { ...manifest, redisKeys: [...manifest.redisKeys, manifest.redisKeys[0]] },
    { ...manifest, redisKeys: Array(1025).fill('key') },
    { ...manifest, unknown: true },
  ])
    assert.throws(() => validateCrunManifest(value, directory));
});

test('Crun video cache cleanup remains bound to the exact owned schema and physical keys', () => {
  const schema = `crun_flow_${'a'.repeat(32)}`;
  const directory = '/tmp/crun-owned-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  const prefix = `crun:video:cache:${schema}:`;
  const uuid = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  const manifest = {
    version: 1,
    schema,
    ownedDirectory: directory,
    redisKeys: [
      `${prefix}tag:videos`,
      `${prefix}probe:${uuid}`,
      `${prefix}probe:${uuid}:control`,
      `${prefix}crun:requests:${'b'.repeat(64)}`,
      `${prefix}crun:video:quote:${uuid}:${uuid}:${uuid}`,
      `${prefix}crun:video:quote:${uuid}:${uuid}:${uuid}:consumed`,
    ],
  };
  assert.deepEqual(validateCrunManifest(manifest, directory), manifest);
  for (const key of [
    'tag:videos',
    `${prefix}*`,
    `${prefix}tag:other`,
    `${prefix}probe:other`,
    `${prefix}crun:video:quote:${uuid}:${uuid}:other`,
    `crun:video:cache:crun_flow_${'b'.repeat(32)}:tag:videos`,
  ])
    assert.throws(() =>
      validateCrunManifest({ ...manifest, redisKeys: [key] }, directory),
    );
  assert.throws(() =>
    validateCrunManifest({ ...manifest, schema: null }, directory),
  );
});

test('a failed outcome or incomplete coverage can never produce a successful receipt', () => {
  const outcome = {
    ...identity,
    status: 'passed',
    completed: [
      'dataset-correctness',
      'dataset-typecheck',
      'dataset-diagnostic',
    ].map((stage) => ({ stage })),
    failures: [],
    cleanup: { passed: true },
  };
  assert.equal(validateOutcome(outcome, outcome, identity), 'passed');
  assert.throws(() => validateOutcome(outcome, undefined, identity));
  assert.throws(() =>
    validateOutcome(
      { ...outcome, completed: [] },
      { ...outcome, completed: [] },
      identity,
    ),
  );
  assert.throws(() =>
    validateOutcome({ ...outcome, candidateSHA: CONTROL }, outcome, identity),
  );
  const failed = { ...outcome, status: 'failed' };
  assert.equal(validateOutcome(failed, undefined, identity), 'failed');
  assert.throws(() => validateOutcome(failed, outcome, identity));
});

async function stateFixture(t) {
  const root = await fixture(t);
  const state = path.join(root, 'state');
  await mkdir(state, { mode: 0o700 });
  const metadata = await lstat(state);
  await mkdir(path.join(state, 'raw'), { mode: 0o700 });
  const value = {
    ...identity,
    ...validateTiming('dataset-diagnostic', Date.now()),
    state,
    repo: root,
    phase: 'prepared',
    device: metadata.dev,
    inode: metadata.ino,
    evidence: [],
    resources: { databases: [], containers: [] },
  };
  await writeFile(path.join(state, 'identity.json'), JSON.stringify(value), {
    mode: 0o600,
  });
  return {
    value,
    options: {
      repo: root,
      state,
      'candidate-sha': SHA,
      'control-sha': CONTROL,
    },
    env: {},
  };
}

test('state reuse requires matching identity and private directory', async (t) => {
  const { value, options } = await stateFixture(t);
  assert.deepEqual(await loadState(options), value);
  await assert.rejects(loadState({ ...options, 'candidate-sha': CONTROL }));
  await chmod(value.state, 0o755);
  await assert.rejects(loadState(options));
});

test('failure summary names stage, code, first failing case and a bounded readable message without secrets', async (t) => {
  const { value } = await stateFixture(t);
  const env = { RUNTIME_ACCEPTANCE_POSTGRES_PASSWORD: 'swordfish-0123456789' };
  const message = [
    `AssertionError: connect postgresql://genfeed:${env.RUNTIME_ACCEPTANCE_POSTGRES_PASSWORD}@127.0.0.1/test`,
    ...Array.from({ length: 40 }, (_, index) => `    at frame ${index}`),
  ].join('\n');
  await writeFile(
    path.join(value.state, 'raw/api-spec.report.json'),
    JSON.stringify({
      testResults: [
        {
          name: '/repo/api.spec.ts',
          assertionResults: [
            { fullName: 'suite passes', status: 'passed' },
            {
              fullName: 'suite first failing case',
              status: 'failed',
              failureMessages: [message],
            },
            {
              fullName: 'suite second failing case',
              status: 'failed',
              failureMessages: ['later'],
            },
          ],
        },
      ],
    }),
    { mode: 0o600 },
  );
  value.evidence.push('raw/api-spec.report.json');
  const outcome = {
    failures: [
      { stage: 'api-spec', code: 'CHILD_FAILED' },
      { stage: 'cleanup', code: 'CLEANUP_FAILED' },
    ],
    commands: [{ stage: 'api-spec', exitCode: 1, signal: null }],
  };
  const text = await failureSummary(value, outcome, env);
  const lines = text.trimEnd().split('\n');
  assert.equal(
    lines[0],
    `runtime-acceptance failed ${SHA} stage=api-spec code=CHILD_FAILED exit=1 case=suite first failing case`,
  );
  assert.match(
    lines[1],
    /AssertionError: connect postgresql:\/\/genfeed:\[REDACTED\]@/,
  );
  assert.ok(lines.length <= 1 + 20 + 1);
  assert.match(lines.at(-1), /^ {2}also failed: cleanup\/CLEANUP_FAILED$/);
  assert.ok(!text.includes(env.RUNTIME_ACCEPTANCE_POSTGRES_PASSWORD));
  assert.ok(!text.includes('later'));
});

test('failure summary falls back to the failed child log tail when no report case exists', async (t) => {
  const { value } = await stateFixture(t);
  await writeFile(
    path.join(value.state, 'raw/migrate-0.stderr'),
    `${Array.from({ length: 50 }, (_, index) => `line ${index}`).join('\n')}\n`,
    { mode: 0o600 },
  );
  value.evidence.push('raw/migrate-0.stderr');
  const text = await failureSummary(
    value,
    {
      failures: [{ stage: 'migrate', code: 'CHILD_FAILED' }],
      commands: [{ stage: 'migrate', exitCode: null, signal: 'SIGKILL' }],
    },
    {},
  );
  const lines = text.trimEnd().split('\n');
  assert.equal(
    lines[0],
    `runtime-acceptance failed ${SHA} stage=migrate code=CHILD_FAILED exit=SIGKILL`,
  );
  assert.equal(lines.length, 21);
  assert.equal(lines.at(-1), '  line 49');
});

test('failure summary reads the failed command of a stage that runs commands under other names', async (t) => {
  const { value } = await stateFixture(t);
  await writeFile(
    path.join(value.state, 'raw/publisher.report.json'),
    JSON.stringify({
      testResults: [
        { name: '/repo/passes.spec.ts', status: 'passed', message: '' },
        { name: '/repo/broken.spec.ts', status: 'failed', message: '' },
      ],
    }),
    { mode: 0o600 },
  );
  await writeFile(
    path.join(value.state, 'raw/publisher-1.stderr'),
    "Error: Nest can't resolve dependencies of PostGroupsService\n",
    { mode: 0o600 },
  );
  value.evidence.push('raw/publisher.report.json', 'raw/publisher-1.stderr');
  const text = await failureSummary(
    value,
    {
      failures: [{ stage: 'agent', code: 'CHILD_FAILED' }],
      commands: [
        { stage: 'agent', exitCode: 0, signal: null },
        { stage: 'publisher', exitCode: 1, signal: null },
      ],
    },
    {},
  );
  assert.equal(
    text.trimEnd().split('\n')[0],
    `runtime-acceptance failed ${SHA} stage=agent code=CHILD_FAILED command=publisher exit=1`,
  );
  assert.match(text, /Nest can't resolve dependencies of PostGroupsService/);
});

test('sealing a failed outcome logs the summary before the evidence is sealed', async (t) => {
  const { value, env } = await stateFixture(t);
  const logged = [];
  await sealState(value, env, (text) => logged.push(text));
  assert.equal(logged.length, 1);
  assert.match(
    logged[0],
    new RegExp(
      `^runtime-acceptance failed ${SHA} stage=preparation code=PREPARATION_INCOMPLETE\\n`,
    ),
  );
});

test('sealing failed preparation preserves failure and refuses successful output', async (t) => {
  const { value, env } = await stateFixture(t);
  const receipt = await sealState(value, env);
  assert.equal(receipt.status, 'failed');
  assert.equal(receipt.cleanup, false);
  assert.equal(receipt.passed, 0);
  const evidence = JSON.parse(
    await readFile(path.join(value.state, 'public/evidence.json')),
  );
  assert.equal(evidence.outcome.status, 'failed');
  assert.equal(evidence.receipt, undefined);
  assert.equal(value.phase, 'sealed');
  assert.deepEqual(await sealState(value, env), receipt);
  await writeFile(path.join(value.state, 'public/evidence.json'), '{}');
  await assert.rejects(sealState(value, env));
});

test('seal rejects missing successful receipt, malformed outcome and illegal phase', async (t) => {
  const { value, env } = await stateFixture(t);
  value.phase = 'running';
  await assert.rejects(sealState(value, env));
  value.phase = 'finished';
  await assert.rejects(sealState(value, env));
  await writeFile(
    path.join(value.state, 'outcome.json'),
    JSON.stringify({
      ...identity,
      status: 'passed',
      completed: [],
      cleanup: { passed: true },
      failures: [],
    }),
    { mode: 0o600 },
  );
  await assert.rejects(sealState(value, env));
});

test('bounded child preserves nonzero exit and records cleanup failure independently', async (t) => {
  const root = await fixture(t);
  const result = await runBounded({
    executable: process.execPath,
    args: ['-e', 'process.stdout.write("private payload");process.exit(7)'],
    cwd: root,
    env: process.env,
    stdoutPath: path.join(root, 'stdout'),
    stderrPath: path.join(root, 'stderr'),
    timeoutMs: 1000,
    graceMs: 50,
    cleanup: async () => {
      throw Object.assign(new Error('private cleanup'), {
        code: 'FIXTURE_CLEANUP',
      });
    },
  });
  assert.equal(result.exitCode, 7);
  assert.equal(result.cleanupError, 'FIXTURE_CLEANUP');
  assert.equal(
    (await readFile(path.join(root, 'stdout'))).toString(),
    'private payload',
  );
});

test('spawn and stream preparation failures still run cleanup', async (t) => {
  const root = await fixture(t);
  let cleaned = 0;
  const result = await runBounded({
    executable: '/missing-executable',
    args: [],
    cwd: root,
    env: process.env,
    stdoutPath: path.join(root, 'stdout'),
    stderrPath: path.join(root, 'stderr'),
    timeoutMs: 1000,
    graceMs: 50,
    cleanup: async () => {
      cleaned++;
    },
  });
  assert.equal(result.spawnError, 'SPAWN_FAILED');
  assert.equal(cleaned, 1);
  const second = await runBounded({
    executable: process.execPath,
    args: [],
    cwd: root,
    env: process.env,
    stdoutPath: path.join(root, 'stdout'),
    stderrPath: path.join(root, 'stderr'),
    timeoutMs: 1000,
    graceMs: 50,
    cleanup: async () => {
      cleaned++;
    },
  });
  assert.equal(second.spawnError, 'CHILD_CONTROL_FAILED');
  assert.equal(cleaned, 2);
});

test('timeout terminates owned descendants before cleanup and retains the timeout', async (t) => {
  const root = await fixture(t);
  const pidFile = path.join(root, 'descendant.pid');
  let cleaned = false;
  // Start the descendant before the 500 ms deadline even on a busy runner.
  const result = await runBounded({
    executable: '/bin/sh',
    args: ['-c', 'sleep 60 & echo $! > "$1"; wait', 'fixture', pidFile],
    cwd: root,
    env: process.env,
    stdoutPath: path.join(root, 'stdout'),
    stderrPath: path.join(root, 'stderr'),
    timeoutMs: 500,
    graceMs: 50,
    cleanup: async () => {
      cleaned = true;
      const pid = Number(await readFile(pidFile, 'utf8'));
      try {
        const status = await readFile(`/proc/${pid}/stat`, 'utf8');
        assert.match(status, /\) Z /);
      } catch (error) {
        // Linux can report ESRCH when the descendant exits during /proc reading.
        if (error.code !== 'ENOENT' && error.code !== 'ESRCH') throw error;
      }
    },
  });
  assert.equal(result.timedOut, true);
  assert.equal(result.cleanupError, null);
  assert.equal(cleaned, true);
});

test('immutable job deadlines reject stale, future and missing anchors without resetting setup time', () => {
  const now = 10000000;
  const timing = validateTiming('visual-connected', now - 100000, now);
  assert.equal(timing.setupDeadline, now - 100000 + 720000);
  assert.equal(timing.overallDeadline, now - 100000 + 6300000);
  for (const value of [undefined, '', 0, now + 1, now - 6300000, 'arbitrary'])
    assert.throws(() => validateTiming('visual-connected', value, now));
  assert.equal(
    workBudget({ ...timing, group: 'visual-connected' }, now),
    timing.overallDeadline - 300000,
  );
  assert.throws(() =>
    workBudget(
      { ...timing, group: 'visual-connected' },
      timing.overallDeadline - 300000,
    ),
  );
});

async function preflightFixture(t) {
  const repo = await fixture(t);
  const git = (args) => {
    const result = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  git(['init', '--quiet']);
  await writeFile(path.join(repo, 'fixture'), 'synthetic repository');
  git(['add', 'fixture']);
  git([
    '-c',
    'user.name=Acceptance Fixture',
    '-c',
    'user.email=fixture@example.test',
    'commit',
    '--quiet',
    '-m',
    'Synthetic fixture',
  ]);
  const head = git(['rev-parse', 'HEAD']);
  return {
    repo,
    options: {
      repo,
      state: path.join(repo, 'private-state'),
      'candidate-sha': head,
      'control-sha': head,
      group: 'dataset-diagnostic',
    },
    env: {
      ...process.env,
      ...credentialEnv(),
      RUNNER_TEMP: repo,
      RUNTIME_ACCEPTANCE_JOB_STARTED_MS: String(Date.now()),
    },
  };
}

test('preflight exclusively creates private identity and later commands must reuse it', async (t) => {
  const { options, env } = await preflightFixture(t);
  if (process.platform !== 'linux' || !/^v26\./.test(process.version)) {
    await assert.rejects(createState(options, env), {
      code: 'HOST_PREREQUISITE',
    });
    await assert.rejects(lstat(options.state), { code: 'ENOENT' });
    return;
  }
  const value = await createState(options, env);
  assert.equal(value.phase, 'prepared');
  assert.equal((await lstat(options.state)).mode & 0o777, 0o700);
  assert.equal(
    (await lstat(path.join(options.state, 'identity.json'))).mode & 0o777,
    0o600,
  );
  assert.deepEqual(await loadState(options), value);
  await assert.rejects(createState(options, env));
});

test('preflight rejects control or candidate SHA mismatch before creating state', async (t) => {
  const { options, env } = await preflightFixture(t);
  await assert.rejects(
    createState({ ...options, 'control-sha': CONTROL }, env),
  );
  await assert.rejects(lstat(options.state));
  await assert.rejects(
    createState(
      { ...options, group: 'visual-isolation', 'candidate-sha': SHA },
      env,
    ),
  );
  await assert.rejects(lstat(options.state));
});

test('final preflight refuses absent or changed owner source before expensive work or state creation', async (t) => {
  const { options, env, repo } = await preflightFixture(t);
  const contract = ownerContract();
  const finalOptions = { ...options, group: 'final' };
  const finalEnv = {
    ...env,
    RUNTIME_ACCEPTANCE_OWNER_CONTRACT: JSON.stringify(contract),
  };
  await assert.rejects(createState(finalOptions, finalEnv));
  await assert.rejects(lstat(options.state));
  for (const entry of [contract.brand, ...contract.storage]) {
    const file = path.join(repo, entry.path);
    await mkdir(path.dirname(file), { recursive: true });
    const contents = `synthetic ${entry.path}`;
    await writeFile(file, contents);
    entry.sha256 = createHash('sha256').update(contents).digest('hex');
  }
  await writeFile(
    path.join(repo, contract.storage[0].path),
    'changed after owner inspection',
  );
  await assert.rejects(
    createState(finalOptions, {
      ...finalEnv,
      RUNTIME_ACCEPTANCE_OWNER_CONTRACT: JSON.stringify(contract),
    }),
  );
  await assert.rejects(lstat(options.state));
});

test('overlarge child output preserves a bounded failed prefix while draining termination', async (t) => {
  const root = await fixture(t);
  const result = await runBounded({
    executable: process.execPath,
    args: [
      '-e',
      'const bytes=Buffer.alloc(1024*1024,120);for(let i=0;i<60;i++)process.stdout.write(bytes);setInterval(()=>{},1000)',
    ],
    cwd: root,
    env: process.env,
    stdoutPath: path.join(root, 'stdout'),
    stderrPath: path.join(root, 'stderr'),
    timeoutMs: 10000,
    graceMs: 50,
  });
  assert.equal(result.outputLimit, true);
  const total =
    (await lstat(path.join(root, 'stdout'))).size +
    (await lstat(path.join(root, 'stderr'))).size;
  assert.ok(total > 0 && total <= RAW_LIMIT);
  assert.notEqual(result.signal, null);
});

test('dataset marker-bearing extra records never disappear from coverage validation', () => {
  for (const record of [
    { datasetBenchmark: false },
    { datasetBenchmark: 'true' },
    { datasetDiagnostic: false },
    { datasetDiagnostic: 1 },
    { datasetSmoke: false },
    { datasetSmoke: 'true' },
  ])
    assert.throws(() =>
      parseDatasetRecords(
        `${lines(matrix())}\n${JSON.stringify(record)}`,
        'matrix',
      ),
    );
  assert.equal(
    parseDatasetRecords(
      `${lines(matrix())}\n{"unrelated":"metadata"}`,
      'matrix',
    ).length,
    25,
  );
});

test('successful buffered child output is completely flushed before cleanup', async (t) => {
  const root = await fixture(t);
  const stdout = path.join(root, 'stdout');
  const terminal = 'FINAL-OUTPUT-MARKER';
  let cleaned = false;
  const result = await runBounded({
    executable: process.execPath,
    args: [
      '-e',
      `process.stdout.write(Buffer.alloc(1024*1024,120));process.stdout.write(Buffer.alloc(1024*1024,121));process.stdout.write('${terminal}');`,
    ],
    cwd: root,
    env: process.env,
    stdoutPath: stdout,
    stderrPath: path.join(root, 'stderr'),
    timeoutMs: 5000,
    graceMs: 50,
    cleanup: async () => {
      const bytes = await readFile(stdout);
      assert.equal(bytes.length, 2 * 1024 * 1024 + terminal.length);
      assert.equal(bytes.subarray(-terminal.length).toString(), terminal);
      cleaned = true;
    },
  });
  assert.equal(result.exitCode, 0);
  assert.equal(result.streamError, null);
  assert.equal(result.cleanupError, null);
  assert.equal(cleaned, true);
});

const CLI_PATH = new URL('./runtime-acceptance.mjs', import.meta.url);
function actualCli(command, options, env = {}) {
  const args = [
    command,
    '--repo',
    options.repo,
    '--state',
    options.state,
    '--candidate-sha',
    options['candidate-sha'],
    '--control-sha',
    options['control-sha'],
  ];
  if (command === 'preflight') args.push('--group', options.group);
  const childEnv = { ...process.env };
  delete childEnv.RUNTIME_ACCEPTANCE_POSTGRES_USER;
  delete childEnv.RUNTIME_ACCEPTANCE_POSTGRES_PASSWORD;
  return spawnSync(process.execPath, [CLI_PATH.pathname, ...args], {
    cwd: options.repo,
    env: { ...childEnv, ...env },
    encoding: 'utf8',
    timeout: 10000,
    maxBuffer: 128 * 1024,
  });
}
function assertUnqualifiedCli(result) {
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /runtime-acceptance UNQUALIFIED_RUNTIME_GROUP/);
  assert.doesNotMatch(result.stdout, /prepared|passed|result=passed/);
}
async function snapshotState(root) {
  const files = {};
  const visit = async (directory, relative = '') => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const name = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory())
        await visit(path.join(directory, entry.name), name);
      else
        files[name] = (
          await readFile(path.join(directory, entry.name))
        ).toString('base64');
    }
  };
  await visit(root);
  return files;
}
for (const relative of [
  'outcome.json',
  'receipt.json',
  'public/receipt.json',
  'public/evidence.json',
])
  test(`actual dataset seal rejects an unknown-group ${relative} rather than implying acceptance`, async (t) => {
    const { value, options, env } = await stateFixture(t);
    value.phase = relative === 'public/evidence.json' ? 'sealed' : 'prepared';
    await writeFile(
      path.join(value.state, 'identity.json'),
      JSON.stringify(value),
      { mode: 0o600 },
    );
    const file = path.join(value.state, relative);
    await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    await writeFile(
      file,
      JSON.stringify({
        version: 1,
        candidateSHA: value.candidateSHA,
        controlSHA: value.controlSHA,
        group: 'unknown-group',
        status: 'passed',
      }),
      { mode: 0o600 },
    );
    const before = await snapshotState(value.state);
    assertUnqualifiedCli(actualCli('seal', options, env));
    assert.deepEqual(await snapshotState(value.state), before);
  });
const QUALIFIED_GROUPS = [
  'dataset-diagnostic',
  'dataset-smoke',
  'dataset-scale',
  'final',
  'learning',
  'agent-production',
  'brand-acceptance',
  'visual-isolation',
  'visual-connected',
];
function assertCliFailure(result, code) {
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(
    result.stderr,
    new RegExp(`runtime-acceptance ${code}(?:\\s|$)`),
  );
  assert.doesNotMatch(result.stdout, /prepared|passed|result=passed/);
}
async function persistFixtureIdentity(value, savedDirectory = value.state) {
  await writeFile(
    path.join(savedDirectory, 'identity.json'),
    JSON.stringify(value),
    { mode: 0o600 },
  );
}
test('source qualification is exactly the prepared fixed groups', async () => {
  const source = await readFile(CLI_PATH, 'utf8');
  const declaration = source.match(
    /const QUALIFIED_CLI_GROUPS = new Set\(\[([\s\S]*?)\]\)/,
  );
  assert.ok(declaration);
  const actual = [...declaration[1].matchAll(/'([^']+)'/g)].map(
    (entry) => entry[1],
  );
  assert.deepEqual(actual.sort(), [...QUALIFIED_GROUPS].sort());
});
for (const group of QUALIFIED_GROUPS) {
  for (const [scenario, amendment, code] of [
    [
      'missing credentials',
      {
        RUNTIME_ACCEPTANCE_POSTGRES_USER: '',
        RUNTIME_ACCEPTANCE_POSTGRES_PASSWORD: '',
      },
      'POSTGRES_CREDENTIALS_REQUIRED',
    ],
    [
      'invalid credentials',
      { RUNTIME_ACCEPTANCE_POSTGRES_PASSWORD: 'unsafe value' },
      'INVALID_POSTGRES_CREDENTIALS',
    ],
    [
      'missing deadline',
      { RUNTIME_ACCEPTANCE_JOB_STARTED_MS: '' },
      'INVALID_JOB_TIMESTAMP',
    ],
    [
      'expired deadline',
      { RUNTIME_ACCEPTANCE_JOB_STARTED_MS: '1' },
      'INVALID_JOB_TIMESTAMP',
    ],
  ])
    test(`actual ${group} preflight rejects ${scenario} before state or output`, async (t) => {
      const { options, env } = await preflightFixture(t);
      const output = path.join(options.repo, 'cli.output');
      const result = actualCli(
        'preflight',
        { ...options, group },
        { ...env, ...amendment, GITHUB_OUTPUT: output },
      );
      assertCliFailure(result, code);
      await assert.rejects(lstat(options.state));
      await assert.rejects(lstat(output));
    });
  test(`actual ${group} preflight rejects wrong checkout before state or output`, async (t) => {
    const { options, env } = await preflightFixture(t);
    const output = path.join(options.repo, 'cli.output');
    const linux24 =
      process.platform === 'linux' && /^v26\./.test(process.version);
    assertCliFailure(
      actualCli(
        'preflight',
        {
          ...options,
          group,
          ...(['dataset-diagnostic', 'dataset-smoke', 'dataset-scale'].includes(
            group,
          )
            ? { 'control-sha': CONTROL }
            : { 'candidate-sha': SHA }),
        },
        { ...env, GITHUB_OUTPUT: output },
      ),
      linux24 ? 'CHECKOUT_MISMATCH' : 'HOST_PREREQUISITE',
    );
    await assert.rejects(lstat(options.state));
    await assert.rejects(lstat(output));
  });
  test(`actual ${group} prepared identity seals only plaintext preparation failure`, async (t) => {
    const { value, options, env } = await stateFixture(t);
    Object.assign(value, { group, ...validateTiming(group, Date.now()) });
    await persistFixtureIdentity(value);
    const output = path.join(value.repo, 'cli.output');
    const result = actualCli('seal', options, {
      ...env,
      GITHUB_OUTPUT: output,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /runtime-acceptance failed/);
    assert.doesNotMatch(result.stdout, /prepared|passed|result=passed/);
    const receipt = JSON.parse(
      await readFile(path.join(value.state, 'public/receipt.json'), 'utf8'),
    );
    const plaintext = JSON.parse(
      await readFile(path.join(value.state, 'public/evidence.json'), 'utf8'),
    );
    assert.equal(receipt.group, group);
    assert.equal(receipt.status, 'failed');
    assert.equal(receipt.cleanup, false);
    assert.equal(plaintext.outcome.group, group);
    assert.deepEqual(plaintext.outcome.failures, [
      { stage: 'preparation', code: 'PREPARATION_INCOMPLETE' },
    ]);
    assert.equal(plaintext.outcome.status, 'failed');
    await assert.rejects(lstat(output));
    const before = await snapshotState(value.state);
    const cached = actualCli('seal', options, env);
    assert.equal(cached.status, 1);
    assert.match(cached.stdout, /runtime-acceptance failed/);
    assert.deepEqual(await snapshotState(value.state), before);
  });
  for (const phase of ['prepared', 'finished', 'sealed'])
    test(`actual ${group} rejects another qualified group's ${phase} saved identity`, async (t) => {
      const { value, options, env } = await stateFixture(t);
      const savedGroup =
        group === 'dataset-diagnostic' ? 'final' : 'dataset-diagnostic';
      Object.assign(value, {
        group: savedGroup,
        phase,
        ...validateTiming(savedGroup, Date.now()),
      });
      await persistFixtureIdentity(value);
      const before = await snapshotState(value.state);
      assertCliFailure(actualCli(group, options, env), 'GROUP_MISMATCH');
      assert.deepEqual(await snapshotState(value.state), before);
    });
}
for (const group of ['visual-isolation', 'visual-connected'])
  test(`actual ${group} source-only preflight creates private preparation without starting runtime`, async (t) => {
    const { options, env } = await preflightFixture(t);
    const output = path.join(options.repo, 'cli.output');
    const result = actualCli(
      'preflight',
      { ...options, group },
      { ...env, GITHUB_OUTPUT: output },
    );
    if (process.platform !== 'linux' || !/^v26\./.test(process.version)) {
      assertCliFailure(result, 'HOST_PREREQUISITE');
      await assert.rejects(lstat(options.state));
      await assert.rejects(lstat(output));
      return;
    }
    assert.ifError(result.error);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /runtime-acceptance prepared/);
    assert.equal(await readFile(output, 'utf8'), 'prepared=true\n');
    const identity = JSON.parse(
      await readFile(path.join(options.state, 'identity.json'), 'utf8'),
    );
    assert.equal(identity.group, group);
    assert.equal(identity.phase, 'prepared');
    assert.deepEqual(identity.resources, { databases: [], containers: [] });
    assert.deepEqual(identity.evidence, []);
    assert.equal((await lstat(options.state)).mode & 0o777, 0o700);
    const sealed = actualCli('seal', options, {
      ...env,
      GITHUB_OUTPUT: output,
    });
    assert.equal(sealed.status, 1);
    assert.match(sealed.stdout, /runtime-acceptance failed/);
    assert.doesNotMatch(await readFile(output, 'utf8'), /result=passed/);
  });

function frozenSourcePreflightCiEnvironment(group) {
  if (!['final', 'learning'].includes(group)) return {};
  return {
    GITHUB_ACTIONS: 'true',
    GITHUB_RUN_ID: '123',
    GITHUB_RUN_ATTEMPT: '2',
    GITHUB_JOB: 'runtime-acceptance',
    RUNTIME_ACCEPTANCE_CI_RUN_ID: '123',
    RUNTIME_ACCEPTANCE_CI_RUN_ATTEMPT: '2',
    RUNTIME_ACCEPTANCE_CI_JOB: 'runtime-acceptance',
  };
}
for (const group of [
  'final',
  'learning',
  'agent-production',
  'brand-acceptance',
])
  test(`actual ${group} preflight requires exact frozen source before private state`, async (t) => {
    const { options, env } = await preflightFixture(t);
    const contract = ownerContract();
    contract.brand = structuredClone(BRAND_SOURCE_CONTRACT.brand);
    const output = path.join(options.repo, 'cli.output');
    const linux24 =
      process.platform === 'linux' && /^v26\./.test(process.version);
    assertCliFailure(
      actualCli(
        'preflight',
        { ...options, group },
        {
          ...env,
          ...frozenSourcePreflightCiEnvironment(group),
          GITHUB_OUTPUT: output,
          RUNTIME_ACCEPTANCE_OWNER_CONTRACT: JSON.stringify(contract),
        },
      ),
      linux24 ? 'CONTROL_FAILED' : 'HOST_PREREQUISITE',
    );
    await assert.rejects(lstat(options.state));
    await assert.rejects(lstat(output));
  });
for (const group of [
  'final',
  'learning',
  'agent-production',
  'brand-acceptance',
])
  test(`actual ${group} preflight rejects changed frozen bytes before private state`, async (t) => {
    const { options, env } = await preflightFixture(t);
    const contract = ownerContract();
    contract.brand = structuredClone(BRAND_SOURCE_CONTRACT.brand);
    const entry =
      group === 'final' || group === 'learning'
        ? LEARNING_SOURCE_CONTRACT.sourceInputs[0]
        : group === 'agent-production'
          ? AGENT_PRODUCTION_FILES[0]
          : BRAND_SOURCE_CONTRACT.brand;
    const file = path.join(options.repo, entry.path);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, 'changed frozen owner bytes');
    const output = path.join(options.repo, 'cli.output');
    const linux24 =
      process.platform === 'linux' && /^v26\./.test(process.version);
    assertCliFailure(
      actualCli(
        'preflight',
        { ...options, group },
        {
          ...env,
          ...frozenSourcePreflightCiEnvironment(group),
          GITHUB_OUTPUT: output,
          RUNTIME_ACCEPTANCE_OWNER_CONTRACT: JSON.stringify(contract),
        },
      ),
      linux24 ? 'SOURCE_HASH_MISMATCH' : 'HOST_PREREQUISITE',
    );
    await assert.rejects(lstat(options.state));
    await assert.rejects(lstat(output));
  });
for (const group of QUALIFIED_GROUPS)
  test(`actual ${group} same-group finished documents preserve outcome validation`, async (t) => {
    const { value, options, env } = await stateFixture(t);
    Object.assign(value, {
      group,
      phase: 'finished',
      ...validateTiming(group, Date.now()),
    });
    await persistFixtureIdentity(value);
    const outcome = {
      ...value,
      status: 'failed',
      completed: [],
      failures: [],
      cleanup: { passed: false },
      commands: [],
    };
    await writeFile(
      path.join(value.state, 'outcome.json'),
      JSON.stringify(outcome),
      { mode: 0o600 },
    );
    await writeFile(
      path.join(value.state, 'receipt.json'),
      JSON.stringify(outcome),
      { mode: 0o600 },
    );
    const before = await snapshotState(value.state);
    assertCliFailure(actualCli('seal', options, env), 'FAILED_SUCCESS_RECEIPT');
    assert.deepEqual(await snapshotState(value.state), before);
    await rm(path.join(value.state, 'receipt.json'));
    const result = actualCli('seal', options, env);
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /runtime-acceptance failed/);
    assert.equal(
      JSON.parse(
        await readFile(path.join(value.state, 'public/receipt.json'), 'utf8'),
      ).status,
      'failed',
    );
  });
for (const [field, replacement, code] of [
  ['candidateSHA', 'e'.repeat(40), 'STATE_IDENTITY_MISMATCH'],
  ['controlSHA', 'e'.repeat(40), 'STATE_IDENTITY_MISMATCH'],
  ['inode', -1, 'STATE_IDENTITY_MISMATCH'],
  ['state', '/not-the-owned-private-state', 'STATE_IDENTITY_MISMATCH'],
  ['overallDeadline', 1, 'STATE_DEADLINE_MISMATCH'],
])
  test(`actual saved ${field} mismatch rejects sealing without mutation`, async (t) => {
    const { value, options, env } = await stateFixture(t);
    value[field] = replacement;
    await persistFixtureIdentity(value, options.state);
    const before = await snapshotState(options.state);
    assertCliFailure(actualCli('seal', options, env), code);
    assert.deepEqual(await snapshotState(options.state), before);
  });

for (const phase of ['prepared', 'finished', 'sealed'])
  for (const relative of [
    'outcome.json',
    'receipt.json',
    'public/receipt.json',
    ...(phase === 'sealed' ? ['public/evidence.json'] : []),
  ])
    test(`actual ${phase} seal rejects another qualified group in ${relative} without mutation`, async (t) => {
      const { value, options, env } = await stateFixture(t);
      value.phase = phase;
      const document = {
        version: 1,
        group: 'final',
        candidateSHA: value.candidateSHA,
        controlSHA: value.controlSHA,
        status: 'passed',
      };
      const serialized = JSON.stringify(document);
      if (relative === 'public/evidence.json')
        value.evidenceHash = createHash('sha256')
          .update(serialized)
          .digest('hex');
      await persistFixtureIdentity(value);
      await mkdir(path.dirname(path.join(value.state, relative)), {
        recursive: true,
        mode: 0o700,
      });
      await writeFile(path.join(value.state, relative), serialized, {
        mode: 0o600,
      });
      const output = path.join(value.repo, 'cli.output');
      const before = await snapshotState(value.state);
      assertCliFailure(
        actualCli('seal', options, { ...env, GITHUB_OUTPUT: output }),
        'QUALIFIED_RECEIPT_IDENTITY_MISMATCH',
      );
      assert.deepEqual(await snapshotState(value.state), before);
      await assert.rejects(lstat(output));
    });
test('actual CLI ignores environment attempts to qualify an unknown group', async (t) => {
  const { value, options, env } = await stateFixture(t);
  await writeFile(
    path.join(value.state, 'outcome.json'),
    JSON.stringify({ ...value, group: 'unknown-group' }),
    { mode: 0o600 },
  );
  const before = await snapshotState(value.state);
  assertUnqualifiedCli(
    actualCli('seal', options, {
      ...env,
      RUNTIME_ACCEPTANCE_QUALIFIED_GROUPS: 'unknown-group',
    }),
  );
  assert.deepEqual(await snapshotState(value.state), before);
  for (const command of ['preflight', 'unknown-group']) {
    const result = actualCli(
      command,
      { ...options, group: 'unknown-group' },
      { ...env, RUNTIME_ACCEPTANCE_QUALIFIED_GROUPS: 'unknown-group' },
    );
    assertCliFailure(
      result,
      command === 'preflight' ? 'INVALID_GROUP' : 'INVALID_COMMAND',
    );
  }
});

test('actual dataset preflight remains qualified and preparation-only seal retains failure', async (t) => {
  const { options, env } = await preflightFixture(t);
  const output = path.join(options.repo, 'cli.output');
  const testEnv = { ...env, GITHUB_OUTPUT: output };
  const prepared = actualCli('preflight', options, testEnv);
  if (process.platform !== 'linux' || !/^v26\./.test(process.version)) {
    assertCliFailure(prepared, 'HOST_PREREQUISITE');
    await assert.rejects(lstat(options.state), { code: 'ENOENT' });
    await assert.rejects(lstat(output), { code: 'ENOENT' });
    return;
  }
  assert.ifError(prepared.error);
  assert.equal(prepared.status, 0, prepared.stderr);
  assert.match(await readFile(output, 'utf8'), /prepared=true/);
  delete testEnv.RUNTIME_ACCEPTANCE_POSTGRES_USER;
  delete testEnv.RUNTIME_ACCEPTANCE_POSTGRES_PASSWORD;
  const sealed = actualCli('seal', options, testEnv);
  assert.ifError(sealed.error);
  assert.equal(sealed.status, 1);
  assert.match(sealed.stdout, /runtime-acceptance failed/);
  assert.doesNotMatch(
    sealed.stderr,
    /UNQUALIFIED_RUNTIME_GROUP|POSTGRES_CREDENTIALS_REQUIRED|INVALID_POSTGRES_CREDENTIALS/,
  );
  const receipt = JSON.parse(
    await readFile(path.join(options.state, 'public/receipt.json'), 'utf8'),
  );
  assert.equal(receipt.group, 'dataset-diagnostic');
  assert.equal(receipt.status, 'failed');
  assert.doesNotMatch(await readFile(output, 'utf8'), /result=passed/);
  assert.equal(
    JSON.parse(
      await readFile(path.join(options.state, 'public/evidence.json'), 'utf8'),
    ).outcome.status,
    'failed',
  );
});

test('actual dataset seal rejects qualified documents with a mismatched identity tuple', async (t) => {
  for (const field of ['candidateSHA', 'controlSHA']) {
    const { value, options, env } = await stateFixture(t);
    const document = {
      version: 1,
      group: 'dataset-diagnostic',
      candidateSHA: value.candidateSHA,
      controlSHA: value.controlSHA,
      status: 'failed',
    };
    document[field] = 'e'.repeat(40);
    await writeFile(
      path.join(value.state, 'outcome.json'),
      JSON.stringify(document),
      { mode: 0o600 },
    );
    const before = await snapshotState(value.state);
    const result = actualCli('seal', options, env);
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /QUALIFIED_RECEIPT_IDENTITY_MISMATCH/);
    assert.doesNotMatch(result.stdout, /passed/);
    assert.deepEqual(await snapshotState(value.state), before);
  }
});

test('explicit PostgreSQL credentials reject defaults, unsafe spelling and mismatches', () => {
  const credentials = fixtureCredentials();
  assert.deepEqual(
    readPostgresCredentials(credentialEnv(credentials)),
    credentials,
  );
  const url = databaseUrl('owned_test', credentials);
  assert.equal(
    validateUrl(url, 'postgres', 'owned_test', credentials).password,
    credentials.password,
  );
  const env = credentialEnv(credentials);
  const bad = [
    {},
    { PGUSER: credentials.username, PGPASSWORD: credentials.password },
  ];
  for (const field of Object.keys(env))
    for (const value of [undefined, '', null, 42])
      bad.push({ ...env, [field]: value });
  bad.push({ ...env, RUNTIME_ACCEPTANCE_POSTGRES_USER: 'other' });
  for (const password of [
    credentials.password.slice(0, 11),
    credentials.password.repeat(3),
    ...['!', '%', ' ', '\n', '\0'].map((char) => credentials.password + char),
  ])
    bad.push({ ...env, RUNTIME_ACCEPTANCE_POSTGRES_PASSWORD: password });
  for (const value of bad)
    assert.throws(
      () => readPostgresCredentials(value),
      (error) => {
        assert.match(
          error.code,
          /^(?:POSTGRES_CREDENTIALS_REQUIRED|INVALID_POSTGRES_CREDENTIALS)$/,
        );
        assert.ok(!error.message.includes(credentials.password));
        return true;
      },
    );
  assert.throws(() =>
    validateUrl(url, 'postgres', 'owned_test', fixtureCredentials()),
  );
  assert.throws(() => validateUrl(url, 'postgres', 'owned_test'));
  for (const mutate of [
    (value) => {
      value.password = '%zz';
    },
    (value) => {
      value.password = `%${credentials.password.charCodeAt(0).toString(16)}${credentials.password.slice(1)}`;
    },
    (value) => {
      value.username = '%67enfeed';
    },
  ])
    assert.throws(() =>
      validateUrl(
        postgresFixtureUrl(credentials, mutate),
        'postgres',
        'owned_test',
        credentials,
      ),
    );
});
test('actual PostgreSQL invocation forwards password only through its specific child environment', () => {
  const credentials = fixtureCredentials();
  const id = 'a'.repeat(64);
  const invocation = postgresClientInvocation(
    id,
    ['-d', 'owned_test', '-tAc', 'SELECT 1'],
    credentials,
  );
  assert.deepEqual(invocation.args, [
    'exec',
    '--env',
    'PGPASSWORD',
    id,
    'psql',
    '-U',
    credentials.username,
    '-d',
    'owned_test',
    '-tAc',
    'SELECT 1',
  ]);
  assert.deepEqual(invocation.env, { PGPASSWORD: credentials.password });
  assert.ok(
    !invocation.args.some((value) => value.includes(credentials.password)),
  );
  assert.throws(() => postgresClientInvocation('unowned', [], credentials));
});
test('actual dataset preflight rejects missing credentials before state or prepared output', async (t) => {
  for (const [field, value] of [
    ['RUNTIME_ACCEPTANCE_POSTGRES_USER', undefined],
    ['RUNTIME_ACCEPTANCE_POSTGRES_PASSWORD', undefined],
    ['RUNTIME_ACCEPTANCE_POSTGRES_USER', ''],
    ['RUNTIME_ACCEPTANCE_POSTGRES_PASSWORD', ''],
    ['RUNTIME_ACCEPTANCE_POSTGRES_USER', 'other'],
  ]) {
    const { options, env } = await preflightFixture(t);
    const output = path.join(options.repo, 'denied.output');
    const childEnv = { ...env, GITHUB_OUTPUT: output, [field]: value };
    const result = actualCli('preflight', options, childEnv);
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.match(
      result.stderr,
      /POSTGRES_CREDENTIALS_REQUIRED|INVALID_POSTGRES_CREDENTIALS/,
    );
    assert.doesNotMatch(result.stdout, /prepared|passed/);
    await assert.rejects(lstat(options.state), { code: 'ENOENT' });
    await assert.rejects(lstat(output), { code: 'ENOENT' });
  }
});

test('actual dataset execution rejects missing credentials before prepared identity mutation', async (t) => {
  const { options, env } = await preflightFixture(t);
  if (process.platform !== 'linux' || !/^v26\./.test(process.version)) {
    await assert.rejects(createState(options, env), {
      code: 'HOST_PREREQUISITE',
    });
    await assert.rejects(lstat(options.state), { code: 'ENOENT' });
    return;
  }
  await createState(options, env);
  const before = await snapshotState(options.state);
  const childEnv = { ...env };
  delete childEnv.RUNTIME_ACCEPTANCE_POSTGRES_PASSWORD;
  const result = actualCli('dataset-diagnostic', options, childEnv);
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /POSTGRES_CREDENTIALS_REQUIRED/);
  assert.deepEqual(await snapshotState(options.state), before);
});
async function isolationEvidenceFixture(t, status) {
  const { value, env } = await stateFixture(t);
  Object.assign(value, {
    group: 'visual-isolation',
    ...validateTiming('visual-isolation', Date.now()),
    phase: 'finished',
  });
  const directory = path.join(value.state, 'raw/isolation/nested');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const expected = {
    'raw/isolation/nested/render.mp4': Buffer.from('synthetic MP4 bytes'),
    'raw/isolation/nested/still.png': Buffer.from('synthetic still bytes'),
    'raw/isolation/evidence.json': Buffer.from('{"proof":"synthetic receipt"}'),
  };
  for (const [relative, bytes] of Object.entries(expected))
    await writeFile(path.join(value.state, relative), bytes, { mode: 0o644 });
  const outcome = {
    version: 1,
    candidateSHA: value.candidateSHA,
    controlSHA: value.controlSHA,
    group: value.group,
    status,
    completed: [{ stage: 'visual-protocol' }, { stage: 'visual-isolation' }],
    failures:
      status === 'failed'
        ? [{ stage: 'visual-isolation', code: 'CHILD_FAILED' }]
        : [],
    cleanup: { passed: true, operations: [] },
    commands: [{ elapsedMs: 1 }],
  };
  await writeFile(
    path.join(value.state, 'outcome.json'),
    JSON.stringify(outcome),
    { mode: 0o600 },
  );
  if (status === 'passed')
    await writeFile(
      path.join(value.state, 'receipt.json'),
      JSON.stringify(outcome),
      { mode: 0o600 },
    );
  return { value, env, expected };
}

for (const status of ['passed', 'failed'])
  test(`actual isolation collector retains ${status} media in plaintext evidence`, async (t) => {
    const { value, env, expected } = await isolationEvidenceFixture(t, status);
    assert.deepEqual(value.evidence, []);
    assert.equal(await collectIsolationEvidence(value), 3);
    assert.equal(await collectIsolationEvidence(value), 3);
    assert.equal(value.evidence.length, 3);
    const receipt = await sealState(value, env);
    assert.equal(receipt.status, status);
    const payload = JSON.parse(
      await readFile(path.join(value.state, 'public/evidence.json')),
    );
    assert.equal(payload.outcome.status, status);
    if (status === 'failed') {
      assert.equal(payload.receipt, undefined);
      assert.equal(payload.outcome.failures[0].code, 'CHILD_FAILED');
    }
    for (const [relative, bytes] of Object.entries(expected))
      assert.deepEqual(
        Buffer.from(
          payload.files.find((file) => file.path === relative).bytes,
          'base64',
        ),
        bytes,
      );
  });

for (const kind of ['file', 'directory'])
  test(`isolation collector refuses symlink ${kind} without reading its target`, async (t) => {
    const { value } = await isolationEvidenceFixture(t, 'failed');
    const target =
      kind === 'file'
        ? path.join(value.state, 'outcome.json')
        : path.join(value.state, 'public-target');
    if (kind === 'directory') await mkdir(target, { mode: 0o700 });
    const relative = `raw/isolation/unsafe-${kind}`;
    await symlink(target, path.join(value.state, relative));
    await assert.rejects(collectIsolationEvidence(value));
    assert.ok(!value.evidence.includes(relative));
  });

test('fixed visual selection requires each exact real title and pending or skipped exclusions', () => {
  assert.equal(VISUAL_CASES.length, 5);
  assert.equal(VISUAL_RENDERLESS_TITLES.length, 6);
  for (const index of [0, 1, 2, 3, 4, 5]) {
    const selection = visualSelection(index);
    const titles = [...selection.titles, ...selection.skipped];
    assert.equal(titles.length, 11);
    assert.equal(new Set(titles).size, 11);
    for (const excludedStatus of ['pending', 'skipped']) {
      const assertions = titles.map((title) =>
        assertion(
          title,
          selection.titles.includes(title) ? 'passed' : excludedStatus,
        ),
      );
      const fixture = report(assertions, `/fixture/${selection.file}`);
      assert.equal(
        validateVisualSelection(fixture, index, child)[0].passed,
        index === 0 ? 6 : 1,
      );
      const taskName = (title) => {
        const suite = VISUAL_RENDERLESS_TITLES.includes(title)
          ? 'visual-code cleanup rejection isolation (renderless)'
          : 'visual-code local-runtime acceptance (explicit owned DB/Redis and Linux runsc prerequisites)';
        return `${suite} > ${title.slice(suite.length + 1)}`;
      };
      const pattern = new RegExp(selection.pattern);
      for (const title of selection.titles) {
        assert.ok(pattern.test(taskName(title)));
        assert.ok(!pattern.test(title));
        assert.ok(!pattern.test(`${taskName(title)} extra`));
        assert.ok(!pattern.test(`extra ${taskName(title)}`));
      }
      for (const title of selection.skipped)
        assert.ok(!pattern.test(taskName(title)));
      for (const status of ['pending', 'skipped', 'failed', 'todo']) {
        const changed = structuredClone(fixture);
        changed.testResults[0].assertionResults[0].status = status;
        assert.throws(() => validateVisualSelection(changed, index, child));
      }
      for (const status of ['passed', 'failed', 'todo', 'unknown']) {
        const wrong = structuredClone(fixture);
        wrong.testResults[0].assertionResults.at(-1).status = status;
        assert.throws(() => validateVisualSelection(wrong, index, child));
      }
      const mixed = structuredClone(fixture);
      mixed.testResults[0].assertionResults.at(-1).status =
        excludedStatus === 'pending' ? 'skipped' : 'pending';
      assert.equal(
        validateVisualSelection(mixed, index, child)[0].passed,
        index === 0 ? 6 : 1,
      );
      assert.throws(
        () =>
          validateVisualSelection(fixture, index, { ...child, exitCode: 1 }),
        { code: 'CHILD_FAILED' },
      );
      assert.throws(
        () =>
          validateVisualSelection({ ...fixture, success: false }, index, child),
        { code: 'INVALID_REPORT' },
      );
    }
  }
});
const tapSummary = (values = {}) =>
  Object.entries({
    tests: 3,
    pass: 3,
    fail: 0,
    cancelled: 0,
    skipped: 0,
    todo: 0,
    ...values,
  })
    .map(([key, value]) => `# ${key} ${value}`)
    .join('\n');
test('actual TAP totals require complete unique nonzero unskipped original success', () => {
  assert.deepEqual(parseProtocolTotals(tapSummary(), child), {
    tests: 3,
    pass: 3,
    fail: 0,
    cancelled: 0,
    skipped: 0,
    todo: 0,
  });
  for (const output of [
    tapSummary({ tests: 0, pass: 0 }),
    tapSummary({ tests: 3, pass: 0, skipped: 3 }),
    tapSummary({ todo: 1 }),
    tapSummary({ cancelled: 1 }),
    tapSummary({ fail: 1 }),
    tapSummary({ tests: 4 }),
    tapSummary({ tests: 'NaN' }),
    tapSummary({ tests: '9007199254740992' }),
    tapSummary().replace('# todo 0', ''),
    `${tapSummary()}\n# tests 3`,
    tapSummary().replace('# pass 3', '# pass -1'),
  ])
    assert.throws(() => parseProtocolTotals(output, child));
  for (const failure of [
    { exitCode: 1 },
    { signal: 'SIGTERM' },
    { timedOut: true },
    { outputLimit: true },
    { streamError: true },
  ])
    assert.throws(() =>
      parseProtocolTotals(tapSummary(), { ...child, ...failure }),
    );
});
test('visual protocol stage runs every file it lists to completion with no skip', async () => {
  const repoRoot = await realpath(new URL('../..', import.meta.url));
  const directory = path.join(repoRoot, 'scripts/visual-code');
  const entries = await readdir(directory);
  const files = visualProtocolFiles(entries);
  // Host-browser suites skip by design here; the runsc image covers their cases.
  assert.ok(entries.includes('render-evidence.browser.test.mjs'));
  assert.ok(files.includes('scripts/visual-code/render-evidence.test.mjs'));
  assert.ok(files.includes('scripts/visual-code/protocol.test.mjs'));
  assert.deepEqual(
    files.filter((file) => file.endsWith('.browser.test.mjs')),
    [],
  );
  const environment = { ...process.env };
  delete environment.NODE_TEST_CONTEXT;
  delete environment.VISUAL_CODE_EVIDENCE_BROWSER;
  const run = spawnSync(
    process.execPath,
    ['--test', '--test-reporter=tap', ...files],
    { cwd: repoRoot, encoding: 'utf8', env: environment },
  );
  assert.equal(run.status, 0, run.stderr);
  const totals = parseProtocolTotals(run.stdout, {
    exitCode: run.status,
    signal: run.signal,
    timedOut: false,
  });
  assert.ok(totals.pass > 0);
});
test('renderer deletion names require exact private manifest hash ownership', () => {
  const id = randomBytes(20).toString('hex');
  const name = `visual-code-${createHash('sha256').update(id).digest('hex').slice(0, 40)}`;
  assert.deepEqual(
    rendererContainerNames([{ filename: `${name}.json`, receipt: { id } }]),
    [name],
  );
  for (const entries of [
    [{ filename: 'visual-code-other.json', receipt: { id } }],
    [{ filename: `${name}.json`, receipt: { id: '' } }],
    [
      { filename: `${name}.json`, receipt: { id } },
      { filename: `${name}.json`, receipt: { id } },
    ],
  ])
    assert.throws(() => rendererContainerNames(entries));
});
async function supervisorFixture(
  t,
  { marker = true, failCleanup = false, grandchild = false } = {},
) {
  const root = await mkdtemp(path.join(tmpdir(), 'visual-supervisor-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const calls = [];
  let handle;
  let ledgerSaved;
  const adapters = {
    cancelled: () => false,
    persist: async (ledger) => {
      ledgerSaved = structuredClone(ledger);
      await writeFile(path.join(root, 'ledger.json'), JSON.stringify(ledger), {
        mode: 0o600,
      });
    },
    allocate: async (ledger) => {
      ledger.resources.redis = { id: randomBytes(32).toString('hex') };
      ledger.resources.database = { name: `owned_${ledger.index}_test` };
    },
    startChild: async () => {
      const code = grandchild
        ? `const {spawn}=require('node:child_process');const c=spawn(process.execPath,['-e','setInterval(()=>{},100)'],{stdio:'ignore'});process.on('SIGTERM',()=>c.kill('SIGKILL'));c.on('exit',()=>{});process.stdout.write('ready\\n');setInterval(()=>{},100)`
        : 'setInterval(()=>{},100)';
      handle = await startVisualProcess({
        executable: process.execPath,
        args: ['-e', code],
        cwd: root,
        env: process.env,
        stdoutPath: path.join(root, 'stdout'),
        stderrPath: path.join(root, 'stderr'),
      });
      return handle;
    },
    marker: async () => {
      if (!marker) return null;
      if (
        grandchild &&
        !(await readFile(path.join(root, 'stdout'), 'utf8')).includes('ready')
      )
        return null;
      return { outcome: 'failed', label: 'before-cleanup' };
    },
    stopGroups: async (_ledger, limits) => {
      calls.push('process-groups');
      await stopVisualGroups([handle?.pid], limits);
    },
    removeRenderers: async () => {
      calls.push('renderer-containers');
      if (failCleanup) throw new Error('synthetic refused ownership');
    },
    removeRedis: async (ledger) => {
      calls.push(`redis:${ledger.resources.redis.id}`);
    },
    removeDatabase: async (ledger) => {
      calls.push(`database:${ledger.resources.database.name}`);
    },
    verifyListeners: async () => {
      calls.push('listeners');
    },
    validate: async () => {
      throw new Error('original failed assertion');
    },
  };
  t.after(async () => {
    if (handle)
      await stopVisualGroups([handle.pid], {
        term: 100,
        kill: 1000,
        deadline: Date.now() + 2000,
      });
  });
  const limits = {
    work: 1000,
    cleanup: 3000,
    cooperative: 100,
    term: 200,
    kill: 1000,
    resources: 1000,
    final: 200,
    poll: 20,
  };
  return { adapters, limits, calls, root, saved: () => ledgerSaved };
}
test('actual visual supervisor terminates child and grandchild after early cleanup marker', async (t) => {
  const fixture = await supervisorFixture(t, { grandchild: true });
  const ledger = await superviseVisualCase({
    caseInfo: VISUAL_CASES[0],
    adapters: fixture.adapters,
    limits: fixture.limits,
  });
  assert.equal(ledger.status, 'failed');
  assert.equal(ledger.cleanupConfirmed, true);
  assert.ok(ledger.child.signal);
  assert.ok(ledger.failures.some((failure) => failure.stage === 'assertion'));
  assert.equal(fixture.saved().status, 'failed');
  assert.equal(fixture.calls.length, 5);
});
test('actual visual supervisor enters owned cleanup at work timeout without queue-prefix evidence', async (t) => {
  const fixture = await supervisorFixture(t, { marker: false });
  const ledger = await superviseVisualCase({
    caseInfo: VISUAL_CASES[1],
    adapters: fixture.adapters,
    limits: fixture.limits,
  });
  assert.equal(ledger.status, 'failed');
  assert.equal(ledger.cleanupConfirmed, true);
  assert.ok(
    ledger.failures.some((failure) => failure.code === 'VISUAL_WORK_TIMEOUT'),
  );
  assert.ok(fixture.calls.includes(`redis:${ledger.resources.redis.id}`));
  assert.equal(ledger.receipt, null);
});
test('cleanup refusal attempts later exact resources and prevents next real case', async (t) => {
  const fixture = await supervisorFixture(t, { failCleanup: true });
  let starts = 0;
  await assert.rejects(
    superviseVisualCases({
      adaptersFor: () => {
        starts++;
        return fixture.adapters;
      },
      limits: fixture.limits,
    }),
  );
  assert.equal(starts, 1);
  assert.equal(fixture.saved().status, 'failed');
  assert.equal(fixture.saved().cleanupConfirmed, false);
  assert.ok(fixture.calls.some((value) => value.startsWith('redis:')));
  assert.ok(fixture.calls.some((value) => value.startsWith('database:')));
  assert.ok(fixture.calls.includes('listeners'));
});

for (const status of ['passed', 'failed'])
  test(`actual connected collector seals ${status} partial media and ownership ledger`, async (t) => {
    const { value, env } = await stateFixture(t);
    Object.assign(value, {
      group: 'visual-connected',
      ...validateTiming('visual-connected', Date.now()),
      phase: 'finished',
    });
    const expected = {
      'raw/visual/artifacts/case-01/scenario/partial.mp4': Buffer.from(
        'partial render media',
      ),
      'raw/visual/renderers/case-01/visual-code-owned.result': Buffer.from(
        'renderer result bytes',
      ),
      'raw/visual/supervisor/case-01.json': Buffer.from(
        JSON.stringify({
          status,
          resources: { redis: { id: 'a'.repeat(64) } },
          cleanupConfirmed: status === 'passed',
        }),
      ),
    };
    for (const [relative, bytes] of Object.entries(expected)) {
      await mkdir(path.dirname(path.join(value.state, relative)), {
        recursive: true,
        mode: 0o700,
      });
      await writeFile(path.join(value.state, relative), bytes, { mode: 0o644 });
    }
    const outcome = {
      version: 1,
      candidateSHA: value.candidateSHA,
      controlSHA: value.controlSHA,
      group: value.group,
      status,
      commands: [],
      completed: [
        'visual-preparation',
        'visual-renderless',
        ...[1, 2, 3, 4, 5].map((index) => `visual-case-${index}`),
        'visual-library',
      ].map((stage) => ({ stage })),
      cleanup: { passed: status === 'passed' },
      failures: status === 'passed' ? [] : [{ code: 'VISUAL_WORK_TIMEOUT' }],
    };
    await writeFile(
      path.join(value.state, 'outcome.json'),
      JSON.stringify(outcome),
      { mode: 0o600 },
    );
    if (status === 'passed')
      await writeFile(
        path.join(value.state, 'receipt.json'),
        JSON.stringify(outcome),
        { mode: 0o600 },
      );
    assert.equal(await collectConnectedEvidence(value), 3);
    assert.equal(await collectConnectedEvidence(value), 3);
    assert.equal(value.evidence.length, 3);
    assert.equal((await sealState(value, env)).status, status);
    const payload = JSON.parse(
      await readFile(path.join(value.state, 'public/evidence.json')),
    );
    for (const [relative, bytes] of Object.entries(expected))
      assert.deepEqual(
        Buffer.from(
          payload.files.find((file) => file.path === relative).bytes,
          'base64',
        ),
        bytes,
      );
    assert.equal(payload.outcome.status, status);
    if (status === 'failed') assert.equal(payload.receipt, undefined);
  });
test('actual connected collector rejects symlink evidence without following target', async (t) => {
  const { value } = await stateFixture(t);
  value.group = 'visual-connected';
  const root = path.join(value.state, 'raw/visual/supervisor');
  await mkdir(root, { recursive: true, mode: 0o700 });
  await symlink(
    path.join(value.state, 'identity.json'),
    path.join(root, 'forged-ledger.json'),
  );
  await assert.rejects(collectConnectedEvidence(value));
  assert.ok(
    !value.evidence.includes('raw/visual/supervisor/forged-ledger.json'),
  );
});

function scenarioEvidence(index) {
  const sourceHash = createHash('sha256')
    .update('synthetic source')
    .digest('hex');
  const markers = [
    [
      'create-replay',
      'broker-redelivery',
      'immutable-revisions',
      'stale-concurrency',
    ],
    ['real-compile-failure', 'one-applied-repair'],
    ['two-repair-limit', 'no-output-admission'],
    ['quote-minus-cent-denied', 'tenant-and-brand-denied'],
    ['running-render-cancellation', 'once-only-settlement'],
  ][index - 1];
  const count = [2, 3].includes(index) ? 3 : 1;
  const receipts = [
    { kind: 'settlement', state: 'confirmed', operatorCredits: 0 },
  ];
  if (index === 2)
    receipts.push({
      kind: 'repair',
      isResultApplied: true,
      operatorCredits: 0,
    });
  if (index === 3) {
    for (let n = 0; n < 2; n++)
      receipts.push({
        kind: 'repair',
        isResultApplied: true,
        operatorCredits: 0,
      });
    for (let n = 0; n < 3; n++)
      receipts.push({ kind: 'inspection', operatorCredits: 0 });
  }
  const evidence = {
    outcome: 'passed',
    revisions: [
      {
        id: 'revision',
        sourceHash,
        status:
          index === 3 ? 'failed' : index === 5 ? 'cancelled' : 'completed',
        outputs: [],
        receipts,
        consumedCredits: 1,
        maximumCredits: 2,
      },
    ],
    rendererSubmissions: Array.from({ length: count }, (_, i) => ({
      id: `submission_${i}`,
      sourceHash,
    })),
    rendererReceipts: Array.from({ length: count }, (_, i) => ({
      id: `submission_${i}`,
      status:
        index === 5
          ? 'running'
          : index === 2 && i === 0
            ? 'failed'
            : 'completed',
    })),
    reservations: [
      { id: 'reservation', status: 'SETTLED', amount: 2, settledAmount: 1 },
    ],
    transactions: [
      { id: 'transaction', reservationId: 'reservation', amount: 1 },
      { id: 'seed_grant', reservationId: null, amount: 100 },
    ],
    wallets: [{ snapshot: { held: 0 } }],
    assertions: [...markers, 'settlement:revision', 'media-lineage:revision'],
  };
  if (index === 4) {
    evidence.revisions = [];
    evidence.rendererSubmissions = [];
    evidence.rendererReceipts = [];
    evidence.assertions = markers;
  }
  return evidence;
}
test('scenario receipt validates source, render, exact markers and settlement facts without inventing polling counts', () => {
  for (const index of [1, 2, 3, 4, 5]) {
    const evidence = scenarioEvidence(index);
    assert.ok(
      Array.isArray(
        validateVisualScenarioEvidence(evidence, VISUAL_CASES[index - 1]),
      ),
    );
    if (index !== 4) {
      evidence.rendererReceipts.push({ ...evidence.rendererReceipts[0] });
      validateVisualScenarioEvidence(evidence, VISUAL_CASES[index - 1]);
    }
  }
  const cancellation = scenarioEvidence(5);
  assert.ok(
    !cancellation.rendererReceipts.some((row) => row.status === 'cancelled'),
  );
  validateVisualScenarioEvidence(cancellation, VISUAL_CASES[4]);
  const refusal = scenarioEvidence(4);
  validateVisualScenarioEvidence(refusal, VISUAL_CASES[3]);
  const invalid = [
    [
      1,
      (value) => {
        value.assertions.shift();
      },
    ],
    [
      1,
      (value) => {
        value.revisions[0].sourceHash = 'bad';
      },
    ],
    ...[
      'revisions',
      'reservations',
      'rendererSubmissions',
      'rendererReceipts',
      'wallets',
    ].map((field) => [
      1,
      (value) => {
        value[field] = [];
      },
    ]),
    [
      1,
      (value) => {
        value.transactions[0].reservationId = 'unowned';
      },
    ],
    [
      1,
      (value) => {
        value.transactions.push({
          id: 'extra_debit',
          reservationId: 'reservation',
          amount: 1,
        });
      },
    ],
    [
      1,
      (value) => {
        value.transactions[0].amount = 2;
      },
    ],
    [
      1,
      (value) => {
        value.wallets[0].snapshot.held = 1;
      },
    ],
    [
      2,
      (value) => {
        value.rendererReceipts[0].status = 'completed';
      },
    ],
    [
      2,
      (value) => {
        value.rendererSubmissions.pop();
        value.rendererReceipts.pop();
      },
    ],
    [
      3,
      (value) => {
        value.revisions[0].outputs = [{}];
      },
    ],
    [
      4,
      (value) => {
        value.reservations[0].status = 'RESERVED';
      },
    ],
    [
      5,
      (value) => {
        value.rendererReceipts[0].status = 'completed';
      },
    ],
  ];
  for (const [index, mutate] of invalid) {
    const value = scenarioEvidence(index);
    mutate(value);
    assert.throws(() =>
      validateVisualScenarioEvidence(value, VISUAL_CASES[index - 1]),
    );
  }
});
test('actual scenario source verifier rejects missing, changed and unsafe retained source files', async (t) => {
  const { value } = await stateFixture(t);
  const directory = path.join(
    value.state,
    'raw/visual/artifacts/case-01/scenario',
  );
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const evidence = {
    evidencePath: 'raw/visual/artifacts/case-01/scenario/evidence.json',
  };
  const sources = [
    {
      id: 'source',
      sourceHash: createHash('sha256').update('synthetic source').digest('hex'),
    },
  ];
  const file = path.join(directory, 'source.tsx');
  await assert.rejects(verifyVisualScenarioSources(value, evidence, sources));
  await writeFile(file, 'synthetic source', { mode: 0o600 });
  assert.equal(
    (await verifyVisualScenarioSources(value, evidence, sources))[0].sha256,
    sources[0].sourceHash,
  );
  await chmod(file, 0o644);
  await assert.rejects(verifyVisualScenarioSources(value, evidence, sources), {
    code: 'UNSAFE_EVIDENCE_FILE',
  });
  await chmod(file, 0o600);
  assert.equal(
    (await verifyVisualScenarioSources(value, evidence, sources))[0].sha256,
    sources[0].sourceHash,
  );
  await writeFile(file, 'changed source');
  await assert.rejects(verifyVisualScenarioSources(value, evidence, sources));
  await assert.rejects(
    verifyVisualScenarioSources(value, evidence, [
      { ...sources[0], id: '../escape' },
    ]),
  );
  await rm(file);
  await symlink(path.join(value.state, 'identity.json'), file);
  await assert.rejects(verifyVisualScenarioSources(value, evidence, sources));
});
test('connected Library requires all seven exact passed titles and clean child success', () => {
  assert.equal(VISUAL_LIBRARY_CONTRACT.count, 7);
  assert.equal(VISUAL_LIBRARY_CONTRACT.titles.length, 7);
  const rows = VISUAL_LIBRARY_CONTRACT.titles.map((title) => assertion(title));
  const validate = (values, result = child, success = true) =>
    validateReport(
      {
        ...report(values, `/fixture/${VISUAL_LIBRARY_CONTRACT.file}`),
        success,
      },
      [VISUAL_LIBRARY_CONTRACT],
      result,
    );
  assert.equal(validate(rows)[0].passedTitles.length, 7);
  for (const invalid of [
    rows.slice(0, 5),
    rows.slice(0, 6),
    [...rows, assertion('unexpected eighth case')],
    [...rows.slice(0, 6), rows[0]],
    [...rows.slice(0, 6), assertion('unknown seventh case')],
    [...rows.slice(0, 6), assertion(rows[6].fullName, 'skipped')],
    [...rows.slice(0, 6), assertion(rows[6].fullName, 'pending')],
    [...rows.slice(0, 6), assertion(rows[6].fullName, 'failed')],
  ])
    assert.throws(() => validate(invalid));
  assert.throws(() => validate(rows, { ...child, exitCode: 1 }));
  assert.throws(() => validate(rows, { ...child, signal: 'SIGTERM' }));
  assert.throws(() => validate(rows, { ...child, timedOut: true }));
  assert.throws(() => validate(rows, child, false));
});
test('Library supervision retains 120s work plus 60s total cleanup inside unchanged 180s', async (t) => {
  assert.equal(VISUAL_LIBRARY_LIMITS.work, 120000);
  assert.equal(VISUAL_LIBRARY_LIMITS.cleanup, 60000);
  assert.equal(
    VISUAL_LIBRARY_LIMITS.work + VISUAL_LIBRARY_LIMITS.cleanup,
    180000,
  );
  assert.equal(
    VISUAL_LIBRARY_LIMITS.cooperative +
      VISUAL_LIBRARY_LIMITS.term +
      VISUAL_LIBRARY_LIMITS.kill +
      VISUAL_LIBRARY_LIMITS.resources +
      VISUAL_LIBRARY_LIMITS.final,
    60000,
  );
  const fixture = await supervisorFixture(t);
  const end = Date.now() - 1;
  await assert.rejects(
    superviseVisualCase({
      caseInfo: VISUAL_CASES[0],
      adapters: fixture.adapters,
      limits: VISUAL_LIBRARY_LIMITS,
      cumulativeDeadline: end,
    }),
  );
  assert.equal(fixture.calls.length, 0);
  assert.equal(fixture.saved(), undefined);
});

test('successful exact selected child preserves independent cleanup proof and unique case resources', async (t) => {
  const first = await supervisorFixture(t);
  const second = await supervisorFixture(t);
  const roots = [];
  for (const [index, fixture] of [
    [1, first],
    [2, second],
  ]) {
    const selection = visualSelection(index);
    fixture.adapters.startChild = async () =>
      startVisualProcess({
        executable: process.execPath,
        args: ['-e', 'process.exit(0)'],
        cwd: fixture.root,
        env: process.env,
        stdoutPath: path.join(fixture.root, 'success.stdout'),
        stderrPath: path.join(fixture.root, 'success.stderr'),
      });
    fixture.adapters.marker = async () => ({
      outcome: 'passed',
      label: 'before-cleanup',
    });
    fixture.adapters.stopGroups = async () => {
      fixture.calls.push('process-groups');
    };
    fixture.adapters.validate = async (_ledger, result) =>
      validateVisualSelection(
        report(
          [
            ...selection.titles.map((title) => assertion(title)),
            ...selection.skipped.map((title) => assertion(title, 'pending')),
          ],
          `/fixture/${selection.file}`,
        ),
        index,
        result,
      );
    const ledger = await superviseVisualCase({
      caseInfo: VISUAL_CASES[index - 1],
      adapters: fixture.adapters,
      limits: fixture.limits,
    });
    assert.equal(ledger.status, 'passed');
    assert.equal(ledger.cleanupConfirmed, true);
    assert.equal(ledger.child.exitCode, 0);
    assert.equal(ledger.cases[0].passed, 1);
    roots.push(ledger.resources.redis.id);
  }
  assert.notEqual(roots[0], roots[1]);
  assert.notEqual(first.root, second.root);
});

function journalSupervisorFixture(failAt, cleanupMs = 120000) {
  let now = 1000;
  let writes = 0;
  const calls = [];
  let last;
  const clock = { now: () => now, sleep: () => new Promise(() => {}) };
  const adapters = {
    cancelled: () => false,
    persist: (ledger) =>
      persistVisualJournal(ledger, async () => {
        writes++;
        last = ledger;
        if (writes === failAt)
          throw Object.assign(new Error('private synthetic disk error'), {
            code: 'EIO',
          });
      }),
    allocate: async (ledger) => {
      calls.push('allocate');
      ledger.resources.redis = { id: 'a'.repeat(64) };
      ledger.resources.database = { name: 'registered_test' };
      await adapters.persist(ledger);
    },
    startChild: async () => {
      calls.push('start');
      return { done: Promise.resolve({ ...child }) };
    },
    marker: async () => ({ outcome: 'passed' }),
    stopGroups: async () => {
      calls.push('groups');
      now += 10;
    },
    removeRenderers: async () => {
      calls.push('renderers');
      now += 10;
    },
    removeRedis: async () => {
      calls.push('redis');
      now += 10;
    },
    removeDatabase: async () => {
      calls.push('database');
      now += 10;
    },
    verifyListeners: async () => {
      calls.push('listeners');
      now += 10;
    },
    validate: async () => [{ passed: 1, skipped: 10 }],
  };
  const limits = {
    work: 900000,
    cleanup: cleanupMs,
    cooperative: 20000,
    term: 5000,
    kill: 5000,
    resources: cleanupMs === 60000 ? 30000 : 80000,
    final: 10000,
    poll: 100,
  };
  return {
    adapters,
    clock,
    limits,
    calls,
    last: () => last,
    writes: () => writes,
  };
}
test('initial actual visual journal rejection stops allocation before owned resources exist', async () => {
  const fixture = journalSupervisorFixture(1);
  await assert.rejects(
    superviseVisualCase({ caseInfo: VISUAL_CASES[0], ...fixture }),
    { code: 'VISUAL_JOURNAL_WRITE_FAILED' },
  );
  assert.deepEqual(fixture.calls, []);
  assert.equal(fixture.writes(), 1);
  assert.equal(fixture.last().journalFailed, true);
});
for (const cleanupMs of [120000, 60000])
  test(`failed durable acknowledgement still attempts every cleanup inside ${cleanupMs}ms`, async () => {
    const fixture = journalSupervisorFixture(2, cleanupMs);
    const ledger = await superviseVisualCase({
      caseInfo: VISUAL_CASES[0],
      ...fixture,
    });
    assert.deepEqual(fixture.calls, [
      'allocate',
      'groups',
      'renderers',
      'redis',
      'database',
      'listeners',
    ]);
    assert.equal(ledger.cleanupDeadline - ledger.cleanupStartedAt, cleanupMs);
    assert.equal(ledger.status, 'failed');
    assert.equal(ledger.cleanupConfirmed, false);
    assert.equal(ledger.journalFailed, true);
    assert.equal(
      ledger.failures.filter((failure) => failure.stage === 'journal').length,
      1,
    );
    assert.ok(
      ledger.failures.some(
        (failure) =>
          failure.stage === 'work' &&
          failure.code === 'VISUAL_JOURNAL_WRITE_FAILED',
      ),
    );
  });
test('final journal failure returns a failed ledger to aggregate and forbids another scenario', async () => {
  const fixture = journalSupervisorFixture(3);
  let starts = 0;
  let observed;
  // Keep a real clock here; the three injected writes settle immediately.
  await assert.rejects(
    superviseVisualCases({
      adaptersFor: () => {
        starts++;
        return fixture.adapters;
      },
      limits: fixture.limits,
      onCase: async (ledger) => {
        observed = ledger;
      },
    }),
    { code: 'VISUAL_CLEANUP_UNCONFIRMED' },
  );
  assert.equal(starts, 1);
  assert.equal(observed.status, 'failed');
  assert.equal(observed.cleanupConfirmed, false);
  assert.equal(observed.journalFailed, true);
  assert.equal(fixture.writes(), 3);
  assert.equal(observed.child.exitCode, 0);
});
test('normal actual durable journal path still requires original success and confirmed cleanup', async () => {
  const fixture = journalSupervisorFixture(-1);
  const ledger = await superviseVisualCase({
    caseInfo: VISUAL_CASES[0],
    ...fixture,
  });
  assert.equal(ledger.status, 'passed');
  assert.equal(ledger.cleanupConfirmed, true);
  assert.equal(ledger.journalFailed, undefined);
  assert.equal(fixture.writes(), 3);
});
for (const firstRemovalFails of [false, true])
  test(`actual validated renderer helper deletes before failed final journal (${firstRemovalFails})`, async () => {
    const ledger = { resources: {}, failures: [] };
    const resources = rendererContainerNames(
      ['first', 'second'].map((id) => ({
        filename: `visual-code-${createHash('sha256').update(id).digest('hex').slice(0, 40)}.json`,
        receipt: { id },
      })),
    ).map((name) => ({ name, removed: false }));
    const events = [];
    let writes = 0;
    await assert.rejects(
      removeValidatedVisualRenderers(
        ledger,
        resources,
        async (name) => {
          events.push(`remove:${name}`);
          if (firstRemovalFails && name === resources[0].name)
            throw new Error('original failed absence');
          events.push(`absent:${name}`);
          return 'a'.repeat(64);
        },
        async (value) => {
          events.push('write');
          writes++;
          await persistVisualJournal(value, async () => {
            throw Object.assign(new Error('synthetic full disk'), {
              code: 'ENOSPC',
            });
          });
        },
        Date.now() + 1000,
      ),
      {
        code: firstRemovalFails
          ? 'RENDERER_REMOVAL_UNCONFIRMED'
          : 'VISUAL_JOURNAL_WRITE_FAILED',
      },
    );
    assert.equal(writes, 1);
    assert.equal(events.at(-1), 'write');
    assert.ok(events.includes(`remove:${resources[1].name}`));
    assert.ok(events.includes(`absent:${resources[1].name}`));
    assert.equal(resources[1].removed, true);
    assert.equal(ledger.journalFailed, true);
    assert.equal(
      ledger.failures.filter((failure) => failure.stage === 'journal').length,
      1,
    );
    if (firstRemovalFails) {
      assert.equal(resources[0].removed, false);
      assert.ok(
        ledger.failures.some((failure) => failure.stage === 'renderer-removal'),
      );
    }
  });
test('expired renderer cleanup cannot launch another journal write or gain time', async () => {
  const ledger = { failures: [] };
  let removals = 0;
  let writes = 0;
  await assert.rejects(
    removeValidatedVisualRenderers(
      ledger,
      [{ name: `visual-code-${'a'.repeat(40)}` }],
      async () => {
        removals++;
      },
      async () => {
        writes++;
      },
      Date.now() - 1,
    ),
    { code: 'RENDERER_REMOVAL_UNCONFIRMED' },
  );
  assert.equal(removals, 0);
  assert.equal(writes, 0);
  assert.equal(ledger.journalFailed, true);
});
test('invalid manifest cannot reach actual deletion helper and later owned cleanup still runs', async () => {
  const fixture = journalSupervisorFixture(-1);
  let removals = 0;
  fixture.adapters.removeRenderers = async (ledger) => {
    const resources = rendererContainerNames([
      {
        filename: `visual-code-${'a'.repeat(40)}.json`,
        receipt: { id: 'mismatch' },
      },
    ]).map((name) => ({ name }));
    await removeValidatedVisualRenderers(
      ledger,
      resources,
      async () => {
        removals++;
      },
      fixture.adapters.persist,
      Date.now() + 1000,
    );
  };
  const ledger = await superviseVisualCase({
    caseInfo: VISUAL_CASES[0],
    ...fixture,
  });
  assert.equal(removals, 0);
  assert.ok(fixture.calls.includes('groups'));
  assert.ok(fixture.calls.includes('redis'));
  assert.ok(fixture.calls.includes('database'));
  assert.ok(fixture.calls.includes('listeners'));
  assert.equal(ledger.status, 'failed');
});

const focusedContracts = {
  'agent-production': {
    file: DELEGATED_API_FILES[0],
    titles: AGENT_PRODUCTION_TITLES,
    count: 6,
  },
  'brand-acceptance': {
    file: DELEGATED_API_FILES[1],
    titles: BRAND_SOURCE_CONTRACT.brand.passedTitles,
    count: 17,
  },
  'baseline-materialization-migration': {
    file: 'prisma/content-learning-baseline-materialization-migration.test.ts',
    titles: BASELINE_SOURCE_CONTRACT.passedTitles,
    count: 7,
  },
};
for (const [group, contract] of Object.entries(focusedContracts))
  test(`focused ${group} requires exact source-bound names, zero skips and original exit`, () => {
    const positive = report(
      contract.titles.map((title) => assertion(title)),
      `/fixture/${contract.file}`,
    );
    assert.equal(
      validateReport(positive, [contract], child)[0].passed,
      contract.count,
    );
    for (const modify of [
      (value) => value.testResults[0].assertionResults.pop(),
      (value) =>
        value.testResults[0].assertionResults.push(assertion('unknown case')),
      (value) =>
        value.testResults[0].assertionResults.push(
          value.testResults[0].assertionResults[0],
        ),
      (value) => {
        value.testResults[0].assertionResults[0].status = 'pending';
      },
      (value) => {
        value.testResults[0].name = '/fixture/unselected.spec.ts';
      },
    ]) {
      const negative = structuredClone(positive);
      modify(negative);
      assert.throws(() => validateReport(negative, [contract], child));
    }
    assert.throws(
      () => validateReport(positive, [contract], { ...child, exitCode: 1 }),
      { code: 'CHILD_FAILED' },
    );
    if (group === 'baseline-materialization-migration') {
      const sourceOnly = structuredClone(positive);
      sourceOnly.testResults[0].assertionResults.slice(2).forEach((value) => {
        value.status = 'pending';
      });
      assert.throws(() => validateReport(sourceOnly, [contract], child));
    }
  });
test('frozen source verification rejects absent, changed and symlinked bytes before allocation', async (t) => {
  const root = await fixture(t),
    name = 'fixture.ts',
    bytes = 'source fixture';
  const contract = [
    { path: name, sha256: createHash('sha256').update(bytes).digest('hex') },
  ];
  await assert.rejects(verifyFrozenSources(root, contract), { code: 'ENOENT' });
  await writeFile(path.join(root, name), bytes);
  await verifyFrozenSources(root, contract);
  await writeFile(path.join(root, name), 'changed');
  await assert.rejects(verifyFrozenSources(root, contract), {
    code: 'SOURCE_HASH_MISMATCH',
  });
  await rm(path.join(root, name));
  await writeFile(path.join(root, 'target.ts'), bytes);
  await symlink(path.join(root, 'target.ts'), path.join(root, name));
  await assert.rejects(verifyFrozenSources(root, contract), {
    code: 'UNSAFE_SOURCE',
  });
  await assert.rejects(verifyBaselineSources(root), { code: 'ENOENT' });
  await assert.rejects(verifyDedicatedSources(root, 'agent-production', {}), {
    code: 'ENOENT',
  });
  assert.equal(BASELINE_SOURCE_CONTRACT.sourceInputs.length, 3);
  assert.equal(BASELINE_SOURCE_CONTRACT.expectedPostgresCases, 5);
  assert.equal(AGENT_PRODUCTION_FILES.length, 3);
});
test('committed proactive acceptance sources match the frozen manifest before allocation', async () => {
  const repo = await realpath(new URL('../..', import.meta.url));
  await verifyDedicatedSources(repo, 'agent-production', {});
});
test('committed storage specs match the frozen contract before allocation', async () => {
  const repo = await realpath(new URL('../..', import.meta.url));
  assert.deepEqual(
    STORAGE_SOURCE_CONTRACT.map((entry) => entry.path),
    STORAGE_PATHS,
  );
  await verifyFrozenSources(repo, STORAGE_SOURCE_CONTRACT);
});
test('dedicated proactive frozen sources reject registrar rollback and independent input mutations', async (t) => {
  const root = await fixture(t);
  for (const entry of AGENT_PRODUCTION_FILES) {
    const file = path.join(root, entry.path);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(
      file,
      await readFile(new URL(`../../${entry.path}`, import.meta.url)),
    );
  }
  await verifyDedicatedSources(root, 'agent-production', {});

  const workerFile = path.join(root, AGENT_PRODUCTION_FILES[1].path);
  const approved = await readFile(workerFile, 'utf8');
  const registration = '    await module.get(BullRegistrar).register();\n';
  assert.equal(approved.split(registration).length, 2);
  await writeFile(workerFile, approved.replace(registration, ''));
  await assert.rejects(verifyDedicatedSources(root, 'agent-production', {}), {
    code: 'SOURCE_HASH_MISMATCH',
  });
  await writeFile(workerFile, approved);

  for (const [index, entry] of AGENT_PRODUCTION_FILES.entries()) {
    const file = path.join(root, entry.path);
    const original = await readFile(file);
    for (const kind of ['changed', 'missing', 'symlinked']) {
      await rm(file);
      if (kind === 'changed') await writeFile(file, 'changed proactive source');
      if (kind === 'symlinked') {
        const target = path.join(root, `proactive-source-target-${index}.ts`);
        await writeFile(target, original);
        await symlink(target, file);
      }
      const code =
        kind === 'missing'
          ? 'ENOENT'
          : kind === 'changed'
            ? 'SOURCE_HASH_MISMATCH'
            : 'UNSAFE_SOURCE';
      await assert.rejects(
        verifyDedicatedSources(root, 'agent-production', {}),
        { code },
      );
      if (kind !== 'missing') await rm(file);
      await writeFile(file, original);
    }
    await verifyDedicatedSources(root, 'agent-production', {});
  }
});
test('prepared owner revisions retain only the exact approved source hashes', () => {
  assert.equal(
    BRAND_SOURCE_CONTRACT.unitFiles.find(
      (entry) =>
        entry.path ===
        'apps/server/api/src/services/branded-generation-receipts/branded-generation-prompt-store.service.spec.ts',
    )?.sha256,
    '52d2e920161d28ad174e995a436ca5b7243a803bc69b97f51895a660dfea710d',
  );
  assert.equal(
    AGENT_PRODUCTION_FILES[2].sha256,
    '96740275d53505cc99d8b3be00c2073d524af9aaee2ec69d1e6742db3f8b0778',
  );
  assert.equal(
    AGENT_PRODUCTION_FILES[0].sha256,
    'b6ed539f41d9d324c920359f5712b19bb5c4dd670a6f1a6fb51f544d53b03cd2',
  );
  assert.equal(
    AGENT_PRODUCTION_FILES[1].sha256,
    '4f03e9749438cd49a3a36bcc5230802b05472a36ddeea46a74083d0aa9dacc19',
  );
  assert.equal(
    BRAND_SOURCE_CONTRACT.unitFiles.find(
      (entry) =>
        entry.path ===
        'apps/server/api/src/services/branded-generation-receipts/branded-generation-receipts.service.spec.ts',
    )?.sha256,
    '48c099933555ea65ec2a173fa9bb04ca7c29072116e0986ecc0e8264c679b233',
  );
  assert.equal(
    BRAND_SOURCE_CONTRACT.unitFiles.find(
      (entry) =>
        entry.path ===
        'apps/server/api/src/services/branded-generation-receipts/branded-generation-recompile-codec.util.spec.ts',
    )?.sha256,
    '48f411eef83cb5e5562ad5f073f5ccb6b1cba96a916b7668ad2829f6e5aab4aa',
  );
  assert.equal(
    BRAND_SOURCE_CONTRACT.unitFiles.find(
      (entry) =>
        entry.path ===
        'apps/server/api/src/services/harness/branded-generation-compiler.spec.ts',
    )?.sha256,
    'e925f98263655e4a07588cefde86b71710471b962988512447f5d9792595e928',
  );
  assert.equal(
    BASELINE_SOURCE_CONTRACT.sourceInputs[0].sha256,
    'ad817a2ad7b8eba1cd6eb7d431b981dc908bc4509eaa4149e4b159fd75894887',
  );
  assert.equal(
    BRAND_SOURCE_CONTRACT.brand.sha256,
    '739e0ccf85af130b1df9399bc5ed8aecb2cd69d903ec64da3f6c231e6c461408',
  );
});
test('migration diagnostics helper is an exact frozen dependency for learning and brand', () => {
  assert.deepEqual(
    LEARNING_SOURCE_CONTRACT.sourceInputs.map((entry) => entry.path),
    [
      'apps/server/api/test/integration/content-learning/content-learning-runtime.fixture.ts',
      'apps/server/api/test/integration/content-learning/content-learning-runtime.integration.spec.ts',
      'apps/server/api/test/integration/content-learning/content-learning-publication-races.integration.spec.ts',
      'apps/server/api/vitest.learning-runtime.config.ts',
      'apps/server/api/test/helpers/migration-deploy-diagnostics.ts',
      'apps/server/api/test/helpers/controller-owned-migration-database.ts',
      'apps/server/api/test/helpers/wait-for-blocked-session.ts',
    ],
  );
  assert.deepEqual(BRAND_SOURCE_CONTRACT.sourceInputs, [
    {
      path: 'apps/server/api/test/helpers/migration-deploy-diagnostics.ts',
      sha256:
        'c0f748ea4ca648200c9803e21f765fbbff7ffead28af26c4caf85cc0d2e269f0',
    },
    {
      path: 'apps/server/api/test/helpers/controller-owned-migration-database.ts',
      sha256:
        '0f69ff1cb157b97265f44dc5ee73c1d8fe45574ac03b979d90e2defe7ec24aa8',
    },
    {
      path: 'apps/server/api/src/shared/testing/brand-access.fixture.ts',
      sha256:
        '8dcdb14ca19ea74179f11bcb2e3b7c622727aadfd6049bf3cde79075be2108f3',
    },
  ]);
  assert.deepEqual(
    LEARNING_SOURCE_CONTRACT.sourceInputs[4],
    BRAND_SOURCE_CONTRACT.sourceInputs[0],
  );
  assert.equal(BRAND_SOURCE_CONTRACT.sourceInputs.length, 3);
  assert.deepEqual(
    LEARNING_SOURCE_CONTRACT.sourceInputs[5],
    BRAND_SOURCE_CONTRACT.sourceInputs[1],
  );
  for (const input of BRAND_SOURCE_CONTRACT.sourceInputs)
    assert.ok(
      !BRAND_SOURCE_CONTRACT.unitFiles.some(
        (entry) => entry.path === input.path,
      ),
    );
});
test('changed, missing or symlinked diagnostics helper fails learning and dedicated brand frozen verification', async (t) => {
  const root = await fixture(t);
  const entries = [
    ...LEARNING_SOURCE_CONTRACT.sourceInputs,
    ...BRAND_SOURCE_CONTRACT.sourceInputs,
    BRAND_SOURCE_CONTRACT.brand,
    ...BRAND_SOURCE_CONTRACT.unitFiles,
  ];
  for (const entry of entries) {
    const target = path.join(root, entry.path);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(
      target,
      await readFile(new URL(`../../${entry.path}`, import.meta.url)),
    );
  }
  const contract = ownerContract();
  contract.brand = structuredClone(BRAND_SOURCE_CONTRACT.brand);
  const env = { RUNTIME_ACCEPTANCE_OWNER_CONTRACT: JSON.stringify(contract) };
  await verifyFrozenSources(root, LEARNING_SOURCE_CONTRACT.sourceInputs);
  await verifyDedicatedSources(root, 'brand-acceptance', env);
  for (const dependency of BRAND_SOURCE_CONTRACT.sourceInputs.slice(0, 2)) {
    const helper = path.join(root, dependency.path);
    const original = await readFile(helper);
    for (const kind of ['changed', 'missing', 'symlinked']) {
      await rm(helper);
      if (kind === 'changed')
        await writeFile(helper, 'changed diagnostics helper');
      if (kind === 'symlinked') {
        const target = path.join(root, 'diagnostics-target.ts');
        await writeFile(target, original);
        await symlink(target, helper);
      }
      const code =
        kind === 'missing'
          ? 'ENOENT'
          : kind === 'changed'
            ? 'SOURCE_HASH_MISMATCH'
            : 'UNSAFE_SOURCE';
      await assert.rejects(
        verifyFrozenSources(root, LEARNING_SOURCE_CONTRACT.sourceInputs),
        { code },
      );
      await assert.rejects(
        verifyDedicatedSources(root, 'brand-acceptance', env),
        { code },
      );
      if (kind !== 'missing') await rm(helper);
      await writeFile(helper, original);
    }
  }
});
test('changed, missing or symlinked brand policy fixture fails dedicated brand frozen verification', async (t) => {
  const root = await fixture(t);
  for (const entry of [
    ...BRAND_SOURCE_CONTRACT.sourceInputs,
    BRAND_SOURCE_CONTRACT.brand,
    ...BRAND_SOURCE_CONTRACT.unitFiles,
  ]) {
    const target = path.join(root, entry.path);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(
      target,
      await readFile(new URL(`../../${entry.path}`, import.meta.url)),
    );
  }
  const contract = ownerContract();
  contract.brand = structuredClone(BRAND_SOURCE_CONTRACT.brand);
  const env = { RUNTIME_ACCEPTANCE_OWNER_CONTRACT: JSON.stringify(contract) };
  await verifyDedicatedSources(root, 'brand-acceptance', env);
  const helper = path.join(root, BRAND_SOURCE_CONTRACT.sourceInputs[2].path);
  const original = await readFile(helper);
  for (const kind of ['changed', 'missing', 'symlinked']) {
    await rm(helper);
    if (kind === 'changed')
      await writeFile(helper, 'changed brand policy fixture');
    if (kind === 'symlinked') {
      const target = path.join(root, 'brand-policy-fixture-target.ts');
      await writeFile(target, original);
      await symlink(target, helper);
    }
    const code =
      kind === 'missing'
        ? 'ENOENT'
        : kind === 'changed'
          ? 'SOURCE_HASH_MISMATCH'
          : 'UNSAFE_SOURCE';
    await assert.rejects(
      verifyDedicatedSources(root, 'brand-acceptance', env),
      { code },
    );
    if (kind !== 'missing') await rm(helper);
    await writeFile(helper, original);
  }
  await verifyDedicatedSources(root, 'brand-acceptance', env);
});
test('dedicated BRAND requires frozen integration hash and exact title inventory', () => {
  const value = ownerContract();
  value.brand = structuredClone(BRAND_SOURCE_CONTRACT.brand);
  assert.deepEqual(validateBrandOwnerContract(JSON.stringify(value)), value);
  for (const change of [
    (entry) => {
      entry.sha256 = 'e'.repeat(64);
    },
    (entry) => {
      entry.passedTitles[0] = 'unrelated';
    },
  ]) {
    const negative = structuredClone(value);
    change(negative.brand);
    assert.throws(() => validateBrandOwnerContract(JSON.stringify(negative)), {
      code: 'BRAND_SOURCE_CONTRACT_MISMATCH',
    });
  }
});
test('exclusive agent environment is provided only after exact DB migration and empty owned Redis proof', () => {
  const credentials = fixtureCredentials(),
    env = {
      ...credentialEnv(credentials),
      DATABASE_URL: 'unrelated',
      REDIS_URL: 'unrelated',
      PROACTIVE_AGENT_PRODUCTION_TURN_EXCLUSIVE_DB: '1',
    };
  const name = 'genfeed_agent_production_4959_test',
    url = databaseUrl(name, credentials),
    owned = {
      database: name,
      migrated: true,
      postgres: 'a'.repeat(64),
      redis: 'b'.repeat(64),
      redisEmpty: true,
    };
  const result = dedicatedChildEnvironment(
    env,
    'agent-production',
    url,
    'redis://127.0.0.1:6379/14',
    owned,
  );
  assert.equal(result.PROACTIVE_AGENT_PRODUCTION_TURN_EXCLUSIVE_DB, '1');
  assert.equal(result.DATABASE_URL, url);
  assert.equal(result.RUNTIME_ACCEPTANCE_POSTGRES_PASSWORD, undefined);
  assert.equal(result.RUNTIME_ACCEPTANCE_POSTGRES_USER, undefined);
  for (const invalid of [
    { ...owned, migrated: false },
    { ...owned, redisEmpty: false },
    { ...owned, postgres: 'unknown' },
    { ...owned, database: 'test' },
  ])
    assert.throws(() =>
      dedicatedChildEnvironment(
        env,
        'agent-production',
        url,
        'redis://127.0.0.1:6379/14',
        invalid,
      ),
    );
  for (const invalid of [
    `${url}?schema=public`,
    url.replace('127.0.0.1', 'example.com'),
    databaseUrl('test', credentials),
  ])
    assert.throws(() =>
      dedicatedChildEnvironment(
        env,
        'agent-production',
        invalid,
        'redis://127.0.0.1:6379/14',
        owned,
      ),
    );
  const brand = dedicatedChildEnvironment(
    env,
    'brand-acceptance',
    databaseUrl('genfeed_branded_acceptance_test', credentials),
    'ignored',
    {
      database: 'genfeed_branded_acceptance_test',
      migrated: false,
      postgres: 'a'.repeat(64),
    },
  );
  assert.equal(brand.DATABASE_URL, undefined);
  assert.equal(brand.REDIS_URL, undefined);
  assert.equal(brand.PROACTIVE_AGENT_PRODUCTION_TURN_EXCLUSIVE_DB, undefined);
});
function dedicatedFixture(group) {
  const calls = [];
  let now = 1000,
    writes = 0;
  const value = { ...identity, group, startedAt: now };
  const clock = { now: () => now, sleep: () => new Promise(() => {}) };
  const adapters = {
    persist: async () => {
      calls.push('write');
      writes++;
    },
    cancelled: () => false,
    prepare: async (ledger, end) => {
      calls.push('prepare');
      ledger.resources.database = { name: 'owned_test' };
      if (group !== 'baseline-materialization-migration')
        ledger.resources.services = [
          { kind: 'postgres', id: 'a'.repeat(64) },
          ...(group === 'agent-production'
            ? [{ kind: 'redis', id: 'b'.repeat(64) }]
            : []),
        ];
      assert.equal(end, 1000 + DEDICATED_BUDGETS[group].setup);
      now += 10;
    },
    migrate: async () => {
      calls.push('migration');
      now += 10;
    },
    units: async (ledger) => {
      calls.push('units');
      ledger.unitCases = [{ passed: 1 }];
      now += 10;
    },
    startWork: async () => {
      calls.push('work');
      return { done: Promise.resolve({ ...child }) };
    },
    stopGroups: async () => {
      calls.push('groups');
      now += 1;
    },
    dropDatabase: async () => {
      calls.push('drop');
      now += 1;
    },
    removeService: async (_ledger, service) => {
      calls.push(service.kind);
      now += 1;
    },
    validate: async () => [
      { passed: focusedContracts[group].count, skipped: 0 },
    ],
  };
  return {
    identity: value,
    adapters,
    clock,
    calls,
    writes: () => writes,
    now: (value) => {
      now = value;
    },
  };
}
for (const group of Object.keys(focusedContracts))
  test(`actual dedicated supervisor ${group} retains fixed preparation/work/cleanup envelopes`, async () => {
    const fixture = dedicatedFixture(group),
      ledger = await superviseDedicatedAcceptance(fixture);
    assert.equal(ledger.status, 'passed');
    assert.equal(ledger.cleanupConfirmed, true);
    assert.ok(fixture.calls.indexOf('groups') < fixture.calls.indexOf('drop'));
    assert.ok(
      ledger.completed.some(
        (item) =>
          item.stage === group &&
          item.cases[0].passed === focusedContracts[group].count,
      ),
    );
    const limits = DEDICATED_BUDGETS[group];
    assert.ok(
      ledger.cleanupDeadline <= fixture.identity.startedAt + limits.cleanupEnd,
    );
    assert.equal(
      ledger.cleanupDeadline - ledger.cleanupStartedAt,
      limits.cleanup,
    );
    if (group === 'baseline-materialization-migration') {
      assert.equal(limits.workEnd, 45000);
      assert.equal(limits.cleanupEnd, 60000);
      assert.ok(!fixture.calls.includes('migration'));
    }
  });
test('strict initial dedicated journal rejects before allocation and stale anchor rejects before child', async () => {
  const value = dedicatedFixture('agent-production');
  value.adapters.persist = async () => {
    throw Object.assign(new Error('synthetic journal'), { code: 'EIO' });
  };
  await assert.rejects(superviseDedicatedAcceptance(value), { code: 'EIO' });
  assert.deepEqual(value.calls, []);
  const stale = dedicatedFixture('agent-production');
  stale.now(stale.identity.startedAt + 300000);
  const ledger = await superviseDedicatedAcceptance(stale);
  assert.equal(ledger.status, 'failed');
  assert.ok(!stale.calls.includes('work'));
});
for (const failStage of [
  'work',
  'groups',
  'drop',
  'postgres',
  'redis',
  'journal',
])
  test(`dedicated ${failStage} failure retains original status and attempts all owned cleanup`, async () => {
    const value = dedicatedFixture('agent-production');
    if (failStage === 'work')
      value.adapters.startWork = async () => ({
        done: Promise.resolve({ ...child, exitCode: 7 }),
      });
    if (failStage === 'groups')
      value.adapters.stopGroups = async () => {
        value.calls.push('groups');
        throw Object.assign(new Error('synthetic'), {
          code: 'TERMINATION_UNCONFIRMED',
        });
      };
    if (failStage === 'drop')
      value.adapters.dropDatabase = async () => {
        value.calls.push('drop');
        throw Object.assign(new Error('synthetic'), {
          code: 'DATABASE_REMOVAL_UNCONFIRMED',
        });
      };
    if (['postgres', 'redis'].includes(failStage))
      value.adapters.removeService = async (_ledger, service) => {
        value.calls.push(service.kind);
        if (service.kind === failStage) throw new Error('synthetic');
      };
    if (failStage === 'journal')
      value.adapters.persist = async (ledger) => {
        if (value.calls.includes('work')) {
          ledger.journalFailed = true;
          throw new Error('synthetic');
        }
      };
    const ledger = await superviseDedicatedAcceptance(value);
    assert.equal(ledger.status, 'failed');
    assert.ok(value.calls.includes('drop'));
    assert.ok(value.calls.includes('postgres'));
    assert.ok(value.calls.includes('redis'));
    if (failStage === 'work') assert.equal(ledger.originalChild.exitCode, 7);
  });
test('actual cleanup helper performs every physical removal before rejected journal writes', async () => {
  const ledger = { failures: [] },
    calls = [];
  for (const name of ['database', 'postgres', 'redis'])
    await assert.rejects(
      performDedicatedCleanup(
        ledger,
        async () => {
          calls.push(name);
        },
        async () => {
          calls.push('write');
          throw new Error('synthetic');
        },
        Date.now() + 1000,
      ),
      { code: 'DEDICATED_JOURNAL_WRITE_FAILED' },
    );
  assert.deepEqual(calls, [
    'database',
    'write',
    'postgres',
    'write',
    'redis',
    'write',
  ]);
  assert.equal(ledger.journalFailed, true);
  assert.equal(ledger.failures.length, 1);
});
test('bounded control helper handles readable errors without losing its child handle', async () => {
  const handle = startDedicatedControlProcess({
    executable: process.execPath,
    args: ['-e', 'setInterval(()=>{},1000)'],
    cwd: process.cwd(),
    env: process.env,
  });
  handle.child.stdout.emit('error', new Error('synthetic readable error'));
  const result = await handle.done;
  assert.equal(result.streamError, true);
  assert.notEqual(result.exitCode, 0);
  await stopVisualGroups([handle.pid], {
    term: 0,
    kill: 1000,
    deadline: Date.now() + 1500,
  });
});
test('dedicated work timeout supervises a real child/grandchild and waits all private streams before disposal', async (t) => {
  const directory = await fixture(t),
    value = dedicatedFixture('agent-production');
  let handle;
  value.adapters.startWork = async () => {
    handle = await startVisualProcess({
      executable: process.execPath,
      args: [
        '-e',
        `const {spawn}=require('node:child_process');spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});process.stdout.write('started');setInterval(()=>{},1000);`,
      ],
      cwd: directory,
      env: process.env,
      stdoutPath: path.join(directory, 'stdout'),
      stderrPath: path.join(directory, 'stderr'),
    });
    value.clock.sleep = (ms) =>
      new Promise((resolve) =>
        // biome-ignore lint/style/noRestrictedGlobals: the stub clock lets a real child process run for a moment between budget checks
        setTimeout(
          () => {
            value.now(1000 + DEDICATED_BUDGETS['agent-production'].workEnd);
            resolve();
          },
          Math.min(ms, 30),
        ),
      );
    return handle;
  };
  value.adapters.stopGroups = async (ledger) => {
    value.clock.sleep = () => new Promise(() => {});
    await stopVisualGroups([handle.pid], {
      term: 10,
      kill: 1000,
      deadline: Date.now() + 1200,
    });
    ledger.originalChild = await handle.done;
    value.calls.push('groups');
  };
  const ledger = await superviseDedicatedAcceptance(value);
  assert.equal(ledger.status, 'failed');
  assert.ok(
    ledger.failures.some((item) => item.code === 'DEDICATED_WORK_TIMEOUT'),
  );
  assert.ok(value.calls.includes('redis'));
  assert.ok(value.calls.indexOf('groups') < value.calls.indexOf('drop'));
  assert.ok(ledger.originalChild.signal);
  assert.equal(
    (await lstat(path.join(directory, 'stdout'))).mode & 0o777,
    0o600,
  );
});
function partitionFixture(mode = 'shared') {
  const apiRoot = '/fixture/apps/server/api';
  const selected = [
    ...DELEGATED_API_FILES,
    ...LEARNING_DELEGATED_API_FILES,
    'test/integration/ordinary.integration.spec.ts',
  ];
  const executed = selected.slice(4);
  return {
    apiRoot,
    summary: {
      tier: 'full',
      status: 'passed',
      vitestExitCode: 0,
      failedFileCount: 0,
      selectedFiles: selected,
      selectedFileCount: selected.length,
      executedFileCount: executed.length,
    },
    report: {
      success: true,
      testResults: executed.map((file) => ({
        name: path.join(apiRoot, file),
        status: 'passed',
      })),
    },
  };
}
test('shared API partition delegates the four selected fixtures including the learning specs without manufacturing their passes', () => {
  const value = partitionFixture(),
    result = validateSharedApiFullPartition(
      value.summary,
      value.report,
      value.apiRoot,
    );
  assert.equal(result.executedFileCount, 1);
  assert.equal(result.selectedFileCount, 5);
  assert.equal(result.mode, 'shared');
  assert.deepEqual(
    result.delegatedFiles.map((entry) => entry.file),
    [...DELEGATED_API_FILES, ...LEARNING_DELEGATED_API_FILES],
  );
  assert.deepEqual(
    result.delegatedFiles.map((entry) => entry.proof),
    Array(4).fill('REQUIRED'),
  );
  for (const change of [
    (v) => {
      v.summary.selectedFiles.pop();
    },
    (v) => {
      v.summary.selectedFiles.push(v.summary.selectedFiles[0]);
      v.summary.selectedFileCount++;
    },
    (v) => {
      v.report.testResults.push({
        name: path.join(v.apiRoot, DELEGATED_API_FILES[0]),
        status: 'passed',
      });
    },
    (v) => {
      v.report.testResults[0].name = '/outside/spec.ts';
    },
    (v) => {
      v.report.testResults[0].status = 'pending';
    },
    (v) => {
      v.summary.vitestExitCode = 1;
    },
    (v) => {
      v.summary.executedFileCount = 2;
    },
  ]) {
    const negative = structuredClone(value);
    change(negative);
    assert.throws(
      () =>
        validateSharedApiFullPartition(
          negative.summary,
          negative.report,
          negative.apiRoot,
        ),
      { code: 'INVALID_FULL_PARTITION' },
    );
  }
});
function finalDatabaseFixture() {
  const calls = [],
    credentials = fixtureCredentials();
  return {
    calls,
    identity: {
      ...identity,
      group: 'final',
      resources: { postgres: 'a'.repeat(64), databases: [] },
    },
    adapters: {
      credentials,
      persist: async () => {
        calls.push('write');
      },
      absent: async () => {
        calls.push('absent');
        return '';
      },
      create: async () => {
        calls.push('create');
      },
      drop: async () => {
        calls.push('drop');
      },
    },
  };
}
test('the Postgres wait outlasts the socket-only server that runs during initialisation', async () => {
  let probes = 0;
  // Stands in for the container: TCP opens only once initialisation is over.
  const exec = async (args) => {
    probes += 1;
    if (args.includes('127.0.0.1') && probes < 3)
      throw new Error('no response');
  };
  await waitForPostgres(exec, 5, 0);
  assert.equal(probes, 3);
  await assert.rejects(
    waitForPostgres(
      async () => {
        throw new Error('no response');
      },
      2,
      0,
    ),
    (error) => error.code === 'SERVICE_NOT_READY',
  );
});
test('a failed setup command names itself and the reason, not its arguments', async () => {
  const fails = (script, timeoutMs, detail) =>
    assert.rejects(
      captureCommand(
        process.execPath,
        ['-e', script, 'private-value'],
        process.cwd(),
        process.env,
        timeoutMs,
      ),
      (error) =>
        error.code === 'PREPARATION_FAILED' &&
        error.detail === `${path.basename(process.execPath)} ${detail}`,
    );
  await fails('process.exit(3)', 15000, 'exited with 3');
  await fails('setInterval(() => {}, 1000)', 200, 'timed out after 200ms');
  await fails(
    "process.stdout.write('x'.repeat(20000)); setInterval(() => {}, 1000)",
    15000,
    'printed more than 16384 bytes',
  );
});
test('final lost CREATE response stays eligible for exact owned disposal while preserving original failure', async () => {
  const value = finalDatabaseFixture(),
    error = Object.assign(new Error('lost response'), {
      code: 'PREPARATION_FAILED',
    });
  value.adapters.create = async () => {
    value.calls.push('create');
    throw error;
  };
  await assert.rejects(
    createFinalOwnedDatabase(
      value.identity,
      'genfeed_crun_test',
      value.adapters,
    ),
    (e) => e === error,
  );
  const resource = value.identity.resources.databases[0];
  assert.equal(resource.creationIssued, true);
  assert.equal(resource.created, false);
  await cleanupFinalOwnedDatabase(
    value.identity,
    resource,
    value.adapters,
    Date.now() + 1000,
  );
  assert.equal(resource.removed, true);
  assert.deepEqual(value.calls, [
    'absent',
    'write',
    'create',
    'drop',
    'absent',
    'write',
  ]);
  assert.equal(error.code, 'PREPARATION_FAILED');
});
for (const kind of ['preexisting', 'intent-write', 'ack-write'])
  test(`final ${kind} failure never invents ownership from registration alone`, async () => {
    const value = finalDatabaseFixture();
    let writes = 0;
    if (kind === 'preexisting') value.adapters.absent = async () => '1';
    else
      value.adapters.persist = async () => {
        if (++writes === (kind === 'intent-write' ? 1 : 2))
          throw new Error('synthetic journal');
      };
    await assert.rejects(
      createFinalOwnedDatabase(
        value.identity,
        'genfeed_crun_test',
        value.adapters,
      ),
    );
    for (const resource of value.identity.resources.databases)
      await cleanupFinalOwnedDatabase(
        value.identity,
        resource,
        { ...value.adapters, persist: async () => {} },
        Date.now() + 1000,
      );
    assert.equal(value.calls.includes('create'), kind === 'ack-write');
    assert.equal(value.calls.includes('drop'), kind === 'ack-write');
    await cleanupFinalOwnedDatabase(
      value.identity,
      { name: 'genfeed_crun_test', creationIntent: true, created: true },
      value.adapters,
      Date.now() + 1000,
    );
  });
test('final cleanup rejects wrong service, unknown absence, expired deadline and journal error after physical disposal', async () => {
  for (const kind of ['wrong-service', 'not-absent', 'expired', 'journal']) {
    const value = finalDatabaseFixture();
    await createFinalOwnedDatabase(
      value.identity,
      'genfeed_baseline_materialization_test',
      value.adapters,
    );
    const resource = value.identity.resources.databases[0];
    if (kind === 'wrong-service') resource.postgresId = 'b'.repeat(64);
    if (kind === 'not-absent') value.adapters.absent = async () => 'unknown';
    if (kind === 'journal')
      value.adapters.persist = async () => {
        throw new Error('synthetic journal');
      };
    await assert.rejects(
      cleanupFinalOwnedDatabase(
        value.identity,
        resource,
        value.adapters,
        Date.now() + (kind === 'expired' ? -1 : 1000),
      ),
    );
    assert.equal(
      value.calls.includes('drop'),
      kind === 'not-absent' || kind === 'journal',
    );
    assert.equal(resource.removed === true, kind === 'journal');
  }
});
async function crunCleanupFixture(t, mediaKind = 'image') {
  const uuid = randomUUID(),
    directory = `/tmp/crun-owned-${uuid}`,
    manifest = `/tmp/crun-run-${uuid}.json`,
    schema = `crun_flow_${randomBytes(16).toString('hex')}`,
    key = `crun:requests:${'a'.repeat(64)}`;
  await mkdir(directory, { mode: 0o700 });
  const content = {
    version: 1,
    schema,
    ownedDirectory: directory,
    redisKeys: [key],
  };
  await writeFile(manifest, JSON.stringify(content), { mode: 0o600 });
  await writeFile(`${manifest}.tmp`, 'uncommitted', { mode: 0o600 });
  t.after(async () => {
    await rm(directory, { recursive: true, force: true });
    await rm(manifest, { force: true });
    await rm(`${manifest}.tmp`, { force: true });
  });
  const resource = { mediaKind, uuid, directory, manifest };
  for (const [name, file] of [
    ['directory', directory],
    ['manifest', manifest],
  ]) {
    const metadata = await lstat(file);
    resource[`${name}Metadata`] = {
      device: metadata.dev,
      inode: metadata.ino,
      realpath: await realpath(file),
    };
  }
  const calls = [];
  const adapters = {
    save: async () => {
      calls.push('evidence');
    },
    dropSchema: async (value) => {
      assert.equal(value, schema);
      calls.push('schema');
    },
    schemaAbsent: async () => {
      calls.push('schema-absence');
      return '';
    },
    deleteKeys: async (values) => {
      assert.deepEqual(values, [key]);
      calls.push('redis');
    },
    keysAbsent: async () => {
      calls.push('keys-absence');
      return '0';
    },
  };
  await runFinalCrunBounded({
    identity: {
      ...identity,
      group: 'final',
      overallDeadline: Date.now() + 100000,
      resources: {
        crun: { image: null, video: null, [resource.mediaKind]: resource },
      },
    },
    mediaKind: resource.mediaKind,
    resource,
    start: async ({ onSpawn }) => {
      onSpawn(12345);
      return { pid: 12345, done: Promise.resolve({ ...child }) };
    },
    stop: async () => {},
    probe: () => {
      throw Object.assign(new Error('absent'), { code: 'ESRCH' });
    },
    persistProof: async () => {},
    cleanupOwned: async () => ({ passed: true, operations: [], failures: [] }),
  });
  assert.equal(hasFinalCrunTerminationProof(resource), true);
  return { resource, adapters, calls };
}
for (const mediaKind of ['image', 'video'])
  for (const kind of [
    'success',
    'evidence',
    'schema',
    'directory-replacement',
    'manifest-replacement',
    'invalid',
    'unterminated',
  ])
    test(`actual Crun ${mediaKind} cleanup ${kind} preserves ownership and independently disposes valid resources`, async (t) => {
      const value = await crunCleanupFixture(t, mediaKind),
        original = new Error('original fixture failure');
      if (kind === 'evidence')
        value.adapters.save = async () => {
          value.calls.push('evidence');
          throw Object.assign(new Error('disk'), { code: 'EIO' });
        };
      if (kind === 'schema')
        value.adapters.dropSchema = async () => {
          value.calls.push('schema');
          throw new Error('schema failure');
        };
      if (kind === 'directory-replacement') {
        const backup = `${value.resource.directory}.original`;
        await rename(value.resource.directory, backup);
        t.after(() => rm(backup, { recursive: true, force: true }));
        await mkdir(value.resource.directory, { mode: 0o700 });
      }
      if (kind === 'manifest-replacement')
        value.adapters.save = async () => {
          await writeFile(
            `${value.resource.manifest}.replacement`,
            'replacement',
            { mode: 0o600 },
          );
          await rename(
            `${value.resource.manifest}.replacement`,
            value.resource.manifest,
          );
        };
      if (kind === 'invalid')
        await writeFile(
          value.resource.manifest,
          JSON.stringify({
            version: 1,
            schema: 'public',
            ownedDirectory: value.resource.directory,
            redisKeys: [],
          }),
          { mode: 0o600 },
        );
      if (kind === 'unterminated') value.resource.terminationConfirmed = false;
      const result = await cleanupFinalCrunResources(
        value.resource,
        value.adapters,
        Date.now() + 2000,
      );
      // macOS redirects /tmp to /private/tmp. The ownership check must
      // refuse that alias before any destructive cleanup runs.
      if (
        process.platform === 'darwin' &&
        (await realpath('/tmp')) !== '/tmp'
      ) {
        assert.equal(result.passed, false);
        assert.deepEqual(result.failures, [
          { stage: 'ownership', code: 'CRUN_OWNERSHIP' },
        ]);
        assert.deepEqual(value.calls, []);
        assert.ok((await lstat(value.resource.directory)).isDirectory());
        assert.ok((await lstat(value.resource.manifest)).isFile());
        return;
      }
      assert.equal(result.passed, kind === 'success');
      assert.equal(original.message, 'original fixture failure');
      if (['invalid', 'unterminated'].includes(kind)) {
        assert.deepEqual(value.calls, []);
        assert.ok((await lstat(value.resource.directory)).isDirectory());
      } else {
        assert.ok(value.calls.includes('redis'));
        assert.ok(value.calls.includes('keys-absence'));
        if (kind === 'directory-replacement')
          assert.ok((await lstat(value.resource.directory)).isDirectory());
        else
          await assert.rejects(lstat(value.resource.directory), {
            code: 'ENOENT',
          });
        if (kind === 'manifest-replacement')
          assert.equal(
            await readFile(value.resource.manifest, 'utf8'),
            'replacement',
          );
        else
          await assert.rejects(lstat(value.resource.manifest), {
            code: 'ENOENT',
          });
        await assert.rejects(lstat(`${value.resource.manifest}.tmp`), {
          code: 'ENOENT',
        });
      }
    });

test('actual registered allocation helper distinguishes pre-spawn failure from post-spawn lost acknowledgement', async () => {
  for (const kind of ['pre-spawn', 'post-spawn', 'success']) {
    const ledger = {
        resources: {
          groups: [],
          database: {
            intentPersisted: true,
            creationAuthorized: false,
            creationIssued: false,
          },
        },
      },
      handles = [],
      handle = { pid: 12345, done: Promise.resolve({ ...child }) };
    const operation = startRegisteredDedicatedProcess(
      ledger,
      'database-allocation',
      async () => {
        if (kind === 'pre-spawn')
          throw Object.assign(new Error('file'), { code: 'EIO' });
        return handle;
      },
      (value) => handles.push(value),
      async () => {
        if (kind === 'post-spawn')
          throw Object.assign(new Error('journal'), { code: 'ENOSPC' });
      },
    );
    if (kind === 'success') assert.equal(await operation, handle);
    else await assert.rejects(operation);
    assert.equal(
      ledger.resources.database.creationIssued,
      kind !== 'pre-spawn',
    );
    assert.equal(
      ledger.resources.database.creationAuthorized,
      kind !== 'pre-spawn',
    );
    assert.equal(handles.length, kind === 'pre-spawn' ? 0 : 1);
    if (kind === 'post-spawn')
      assert.equal((await handles[0].done).exitCode, 0);
  }
});
test('baseline strict allocation intent rejects before spawn and failed cleanup keeps live final ownership', async () => {
  const value = dedicatedFixture('baseline-materialization-migration'),
    calls = [];
  await assert.rejects(
    startRegisteredDedicatedProcess(
      { resources: { database: { creationIntent: true }, groups: [] } },
      'database-allocation',
      async () => {
        calls.push('spawn');
        return { pid: 12345 };
      },
      () => {},
      async () => {},
    ),
    { code: 'DEDICATED_OWNERSHIP' },
  );
  assert.deepEqual(calls, []);
  value.adapters.prepare = async (ledger) => {
    ledger.resources.database = {
      name: 'genfeed_baseline_materialization_test',
      postgresId: 'a'.repeat(64),
      intentPersisted: true,
      creationIssued: true,
      creationAuthorized: true,
    };
  };
  value.adapters.dropDatabase = async () => {
    throw Object.assign(new Error('drop'), {
      code: 'DATABASE_REMOVAL_UNCONFIRMED',
    });
  };
  const ledger = await superviseDedicatedAcceptance(value);
  assert.equal(ledger.status, 'failed');
  assert.equal(ledger.resources.database.creationIssued, true);
  assert.equal(ledger.resources.database.intentPersisted, true);
  const final = finalDatabaseFixture();
  await cleanupFinalOwnedDatabase(
    final.identity,
    ledger.resources.database,
    final.adapters,
    Date.now() + 1000,
  );
  assert.equal(ledger.resources.database.removed, true);
  assert.equal(ledger.status, 'failed');
});
for (const mediaKind of ['image', 'video'])
  test(`final Crun unsafe committed symlink does not authorize schema or key deletion, expired deadline does not restart (${mediaKind})`, async (t) => {
    const value = await crunCleanupFixture(t, mediaKind),
      backup = `${value.resource.manifest}.original`;
    await rename(value.resource.manifest, backup);
    t.after(() => rm(backup, { force: true }));
    await symlink(backup, value.resource.manifest);
    const result = await cleanupFinalCrunResources(
      value.resource,
      value.adapters,
      Date.now() + 1000,
    );
    assert.equal(result.passed, false);
    assert.deepEqual(value.calls, []);
    assert.equal((await lstat(value.resource.manifest)).isSymbolicLink(), true);
    const expired = await cleanupFinalCrunResources(
      value.resource,
      value.adapters,
      Date.now() - 1,
    );
    assert.equal(expired.passed, false);
    assert.equal(expired.failures[0].code, 'CLEANUP_DEADLINE');
    assert.deepEqual(value.calls, []);
  });

test('baseline frozen input verification checks fixture plus target and predecessor SQL independently', async (t) => {
  const root = await fixture(t);
  const entries = [];
  for (const [
    index,
    entry,
  ] of BASELINE_SOURCE_CONTRACT.sourceInputs.entries()) {
    const bytes = `synthetic baseline source ${index}`;
    await mkdir(path.dirname(path.join(root, entry.path)), { recursive: true });
    await writeFile(path.join(root, entry.path), bytes);
    entries.push({
      path: entry.path,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    });
  }
  await verifyFrozenSources(root, entries);
  for (const entry of entries) {
    const filename = path.join(root, entry.path),
      bytes = await readFile(filename);
    await rm(filename);
    await assert.rejects(verifyFrozenSources(root, entries), {
      code: 'ENOENT',
    });
    await writeFile(filename, 'changed fixture or SQL');
    await assert.rejects(verifyFrozenSources(root, entries), {
      code: 'SOURCE_HASH_MISMATCH',
    });
    await writeFile(filename, bytes);
  }
});
test('baseline external deadline includes allocation and terminates without fresh work time', async () => {
  const value = dedicatedFixture('baseline-materialization-migration');
  let workEnd;
  value.adapters.prepare = async (ledger) => {
    ledger.resources.database = { creationIssued: true, intentPersisted: true };
    value.now(1000 + 44000);
  };
  value.adapters.startWork = async (_ledger, end) => {
    workEnd = end;
    value.now(end);
    throw Object.assign(new Error('work timeout'), {
      code: 'DEDICATED_WORK_TIMEOUT',
    });
  };
  const ledger = await superviseDedicatedAcceptance(value);
  assert.equal(workEnd, 46000);
  assert.equal(ledger.cleanupDeadline, 61000);
  assert.equal(ledger.status, 'failed');
  assert.ok(value.calls.includes('drop'));
  assert.ok(
    ledger.failures.some((item) => item.code === 'DEDICATED_WORK_TIMEOUT'),
  );
});
for (const mode of ['reject', 'success', 'microtask-reject'])
  test(`expired work deadline observes ${mode} without extending its budget`, async () => {
    const value = dedicatedFixture('baseline-materialization-migration');
    value.adapters.startWork = async (_ledger, end) => {
      value.now(end + (mode === 'success' ? 1 : 0));
      if (mode === 'success') return { done: Promise.resolve({ ...child }) };
      if (mode === 'microtask-reject') await Promise.resolve();
      throw new Error('late work rejection');
    };
    const ledger = await superviseDedicatedAcceptance(value);
    assert.equal(ledger.status, 'failed');
    assert.ok(
      ledger.failures.some((item) => item.code === 'DEDICATED_WORK_TIMEOUT'),
    );
    assert.ok(value.calls.includes('drop'));
    assert.ok(!value.calls.includes('validate'));
    assert.ok(ledger.cleanupDeadline <= 61001);
  });
test('final-only database routing preserves the diagnostic created acknowledgement predicate', async () => {
  const source = await readFile(
    new URL('./runtime-acceptance.mjs', import.meta.url),
    'utf8',
  );
  const creation = source.slice(
    source.indexOf('  const database = async (name)'),
    source.indexOf('  const migrate = async (stage'),
  );
  assert.match(
    creation,
    /if \(LEARNING_GROUPS\.includes\(identity\.group\)\)[\s\S]*createFinalOwnedDatabase/,
  );
  assert.match(
    creation,
    /identity\.resources\.databases\.push\(\{ name, created: false \}\)/,
  );
  assert.match(
    creation,
    /identity\.resources\.databases\.at\(-1\)\.created = true/,
  );
  const cleanup = source.slice(
    source.indexOf(
      'for (const resource of [...identity.resources.databases].reverse())',
    ),
    source.indexOf('for (const container of identity.resources.containers)'),
  );
  assert.match(
    cleanup,
    /if \(LEARNING_GROUPS\.includes\(identity\.group\)\)[\s\S]*cleanupFinalOwnedDatabase[\s\S]*continue;[\s\S]*if \(created\)/,
  );
});

function finalCrunSupervisorFixture(mediaKind = 'image') {
  let now = 1000,
    writes = 0,
    alive = true;
  const calls = [],
    resource = { mediaKind, uuid: randomUUID() },
    value = {
      ...identity,
      group: 'final',
      overallDeadline: 100000,
      resources: {
        crun: { image: null, video: null, [resource.mediaKind]: resource },
      },
    };
  resource.manifest = `/tmp/crun-run-${resource.uuid}.json`;
  resource.directory = `/tmp/crun-owned-${resource.uuid}`;
  const clock = { now: () => now, sleep: () => new Promise(() => {}) };
  const options = {
    identity: value,
    mediaKind,
    resource,
    clock,
    start: async ({ onSpawn }) => {
      calls.push('spawn');
      onSpawn(12345);
      assert.equal(resource.pgid, 12345);
      return { pid: 12345, done: Promise.resolve({ ...child }) };
    },
    stop: async (pids, limits) => {
      calls.push('stop');
      assert.deepEqual(pids, [12345]);
      assert.equal(limits.term, 5000);
      assert.equal(limits.kill, 3000);
      assert.equal(limits.deadline, 11000);
      now += 20;
      alive = false;
    },
    probe: () => {
      calls.push('probe');
      if (!alive) throw Object.assign(new Error('absent'), { code: 'ESRCH' });
    },
    persistProof: async () => {
      calls.push(++writes === 1 ? 'ack' : 'proof');
    },
    cleanupOwned: async (end) => {
      calls.push('cleanup');
      assert.equal(hasFinalCrunTerminationProof(resource), true);
      assert.ok(end - now <= 5000);
      return { passed: true, operations: [], failures: [] };
    },
  };
  return {
    options,
    calls,
    resource,
    now: (value) => {
      now = value;
    },
    alive: (value) => {
      alive = value;
    },
    writes: () => writes,
  };
}
test('unallocated Crun stages omit cleanup without granting successful coverage', () => {
  const value = {
    ...identity,
    group: 'final',
    resources: { crun: { image: null, video: undefined } },
  };
  const commands = [],
    completed = [];
  for (const mediaKind of ['image', 'video'])
    assert.equal(
      selectFinalCrunCleanupResult(value, commands, completed, mediaKind),
      null,
    );
  assert.deepEqual(commands, []);
  assert.deepEqual(completed, []);
  const outcome = {
    ...value,
    version: 1,
    status: 'failed',
    completed,
    failures: [
      { stage: 'learning-runtime', code: 'CHILD_FAILED' },
      { stage: 'coverage', code: 'INCOMPLETE_GROUPS' },
    ],
    cleanup: { passed: true, operations: [] },
  };
  assert.equal(validateOutcome(outcome, undefined, value), 'failed');
  const forged = { ...outcome, status: 'passed', failures: [] };
  assert.throws(() => validateOutcome(forged, forged, value), {
    code: 'SUCCESS_RECEIPT_REQUIRED',
  });
});
for (const mediaKind of ['image', 'video']) {
  for (const evidence of ['commands', 'completed'])
    test(`missing Crun ${mediaKind} resource with ${evidence} claim remains unconfirmed`, () => {
      const value = { ...identity, resources: { crun: {} } };
      const entry = [{ stage: `crun-${mediaKind}` }];
      const result = selectFinalCrunCleanupResult(
        value,
        evidence === 'commands' ? entry : [],
        evidence === 'completed' ? entry : [],
        mediaKind,
      );
      assert.equal(result.passed, false);
      assert.deepEqual(result.operations, [
        { name: 'termination-proof', passed: false },
      ]);
      assert.deepEqual(result.failures, [
        {
          stage: `crun-${mediaKind}-cleanup`,
          code: 'CRUN_TERMINATION_UNCONFIRMED',
        },
      ]);
    });
  test(`allocated but unspawned Crun ${mediaKind} remains a cleanup failure`, () => {
    const resource = { mediaKind, spawnIssued: false };
    const value = {
      ...identity,
      resources: { crun: { [mediaKind]: resource } },
    };
    assert.equal(
      selectFinalCrunCleanupResult(value, [], [], mediaKind).passed,
      false,
    );
  });
}
test('allocated failed Crun image is retained while genuinely absent video is omitted', () => {
  const resource = {
    mediaKind: 'image',
    cleanupResult: {
      passed: false,
      operations: [{ name: 'termination-proof', passed: false }],
      failures: [
        { stage: 'crun-image-cleanup', code: 'CRUN_TERMINATION_UNCONFIRMED' },
      ],
    },
  };
  const value = { ...identity, resources: { crun: { image: resource } } };
  assert.equal(
    selectFinalCrunCleanupResult(value, [], [], 'image'),
    resource.cleanupResult,
  );
  assert.equal(
    selectFinalCrunCleanupResult(value, [], [], 'image').passed,
    false,
  );
  assert.equal(selectFinalCrunCleanupResult(value, [], [], 'video'), null);
});
test('both proven Crun cleanup results retain exact proof validation', async () => {
  const image = finalCrunSupervisorFixture('image'),
    video = finalCrunSupervisorFixture('video');
  await runFinalCrunBounded(image.options);
  await runFinalCrunBounded(video.options);
  const value = {
    ...identity,
    resources: { crun: { image: image.resource, video: video.resource } },
  };
  for (const mediaKind of ['image', 'video']) {
    const resource = value.resources.crun[mediaKind];
    assert.equal(
      selectFinalCrunCleanupResult(value, [], [], mediaKind),
      resource.cleanupResult,
    );
    assert.equal(resource.cleanupResult.passed, true);
    for (const kind of [
      'wrong-head',
      'wrong-control',
      'missing-proof',
      'pending-streams',
      'unknown-pgid',
    ]) {
      const changed = structuredClone(value),
        changedResource = changed.resources.crun[mediaKind];
      if (kind === 'wrong-head') changedResource.candidateSHA = CONTROL;
      if (kind === 'wrong-control') changedResource.controlSHA = SHA;
      if (kind === 'unknown-pgid') delete changedResource.pgid;
      if (kind === 'missing-proof') delete changedResource.terminationProof;
      if (kind === 'pending-streams') changedResource.streamsClosed = false;
      const result = selectFinalCrunCleanupResult(changed, [], [], mediaKind);
      assert.equal(result.passed, false);
      assert.deepEqual(result.failures, [
        {
          stage: `crun-${mediaKind}-cleanup`,
          code: 'CRUN_TERMINATION_PROOF_FAILED',
        },
      ]);
    }
  }
});
for (const mediaKind of ['image', 'video'])
  test(`actual final Crun binding requires observed group absence, closed streams and acknowledged proof before owned cleanup (${mediaKind})`, async () => {
    const value = finalCrunSupervisorFixture(mediaKind),
      result = await runFinalCrunBounded(value.options);
    assert.equal(result.exitCode, 0);
    assert.equal(result.cleanupError, null);
    assert.equal(result.spawnError, null);
    assert.deepEqual(value.calls, [
      'spawn',
      'ack',
      'stop',
      'probe',
      'proof',
      'cleanup',
    ]);
    assert.equal(result.cleanupDeadline, 16000);
    assert.equal(hasFinalCrunTerminationProof(value.resource), true);
    assert.equal(value.resource.cleanupResult.passed, true);
    assert.equal(value.resource.terminationProof.candidateSHA, SHA);
    assert.equal(value.resource.terminationProof.controlSHA, CONTROL);
  });
for (const mediaKind of ['image', 'video'])
  for (const kind of [
    'failed-child',
    'output-error',
    'stream-error',
    'postspawn-ack',
    'postspawn-setup',
    'alive',
    'EPERM',
    'missing-pid',
    'proof-write',
    'owned-cleanup',
  ])
    test(`final Crun ${mediaKind} ${kind} preserves failure and never substitutes direct close for durable proof`, async () => {
      const value = finalCrunSupervisorFixture(mediaKind);
      if (['failed-child', 'output-error', 'stream-error'].includes(kind))
        value.options.start = async ({ onSpawn }) => {
          onSpawn(12345);
          return {
            pid: 12345,
            done: Promise.resolve({
              ...child,
              exitCode: kind === 'failed-child' ? 7 : 0,
              outputLimit: kind === 'output-error',
              streamError: kind === 'stream-error',
            }),
          };
        };
      if (kind === 'postspawn-ack')
        value.options.persistProof = async () => {
          if (!value.resource.terminationProof)
            throw Object.assign(new Error('disk'), { code: 'EIO' });
        };
      if (kind === 'postspawn-setup')
        value.options.start = async ({ onSpawn }) => {
          onSpawn(12345);
          throw Object.assign(new Error('pipeline setup'), { code: 'EIO' });
        };
      if (kind === 'alive') value.options.probe = () => 0;
      if (kind === 'EPERM')
        value.options.probe = () => {
          throw Object.assign(new Error('permission'), { code: 'EPERM' });
        };
      if (kind === 'missing-pid')
        value.options.start = async ({ onSpawn }) => {
          onSpawn(undefined);
          return { done: Promise.resolve({ ...child }) };
        };
      if (kind === 'proof-write')
        value.options.persistProof = async () => {
          if (value.resource.terminationProof)
            throw Object.assign(new Error('disk'), { code: 'ENOSPC' });
        };
      if (kind === 'owned-cleanup')
        value.options.cleanupOwned = async () => ({
          passed: false,
          operations: [{ name: 'schema', passed: false }],
          failures: [{ code: 'CRUN_SCHEMA_REMOVAL_FAILED' }],
        });
      const result = await runFinalCrunBounded(value.options);
      if (kind === 'failed-child') {
        assert.equal(result.exitCode, 7);
        assert.ok(value.calls.includes('cleanup'));
      }
      if (kind === 'output-error') {
        assert.equal(result.outputLimit, true);
        assert.ok(value.calls.includes('cleanup'));
      }
      if (kind === 'stream-error') {
        assert.equal(result.streamError, 'STREAM_FAILED');
        assert.ok(value.calls.includes('cleanup'));
      }
      if (kind === 'postspawn-ack') {
        assert.equal(result.spawnError, 'EIO');
        assert.ok(value.calls.includes('cleanup'));
      }
      if (
        [
          'postspawn-setup',
          'alive',
          'EPERM',
          'missing-pid',
          'proof-write',
        ].includes(kind)
      ) {
        assert.ok(result.cleanupError);
        assert.equal(value.calls.includes('cleanup'), false);
        assert.equal(hasFinalCrunTerminationProof(value.resource), false);
      }
      if (kind === 'owned-cleanup') {
        assert.equal(result.cleanupError, 'CRUN_RESOURCE_CLEANUP_FAILED');
        assert.equal(value.resource.cleanupResult.passed, false);
      }
    });
for (const mediaKind of ['image', 'video'])
  test(`Crun work timeout and unresolved pipelines cannot reset sixty plus fifteen seconds (${mediaKind})`, async () => {
    const value = finalCrunSupervisorFixture(mediaKind);
    let waits = 0;
    value.options.clock.sleep = () => {
      waits++;
      if (waits === 3 || waits === 5)
        return Promise.resolve().then(() =>
          value.now(waits === 3 ? 61000 : 71000),
        );
      return new Promise(() => {});
    };
    value.options.start = async ({ onSpawn }) => {
      onSpawn(12345);
      return { pid: 12345, done: new Promise(() => {}) };
    };
    value.options.stop = async (_pids, limits) => {
      value.calls.push('stop');
      assert.equal(limits.deadline, 71000);
    };
    const result = await runFinalCrunBounded(value.options);
    assert.equal(result.timedOut, true);
    assert.equal(result.cleanupDeadline, 76000);
    assert.ok(result.cleanupError);
    assert.equal(value.calls.includes('cleanup'), false);
    assert.equal(hasFinalCrunTerminationProof(value.resource), false);
  });
for (const mediaKind of ['image', 'video'])
  test(`timed out Crun proof persistence cannot grant delayed authority or read a manifest (${mediaKind})`, async () => {
    const value = finalCrunSupervisorFixture(mediaKind);
    let complete;
    value.options.persistProof = async () => {
      if (value.resource.terminationProof) {
        value.options.clock.sleep = () =>
          Promise.resolve().then(() => value.now(11000));
        await new Promise((resolve) => {
          complete = resolve;
        });
      }
    };
    const result = await runFinalCrunBounded(value.options);
    assert.equal(result.cleanupError, 'CRUN_TERMINATION_PROOF_FAILED');
    assert.equal(hasFinalCrunTerminationProof(value.resource), false);
    assert.equal(value.calls.includes('cleanup'), false);
    complete();
    await Promise.resolve();
    assert.equal(value.resource.terminationProofPersisted, false);
    assert.equal(value.resource.terminationConfirmed, false);
  });
for (const mediaKind of ['image', 'video'])
  test(`actual starter hook records the real pid before child streams or postspawn journal failure (${mediaKind})`, async (t) => {
    const directory = await fixture(t),
      resource = { mediaKind, uuid: randomUUID() },
      value = {
        ...identity,
        group: 'final',
        overallDeadline: Date.now() + 100000,
        resources: {
          crun: { image: null, video: null, [resource.mediaKind]: resource },
        },
      };
    let actual, stopped;
    const result = await runFinalCrunBounded({
      identity: value,
      mediaKind: resource.mediaKind,
      resource,
      executable: process.execPath,
      args: ['-e', 'setInterval(()=>{},1000)'],
      cwd: directory,
      env: process.env,
      stdoutPath: path.join(directory, 'stdout'),
      stderrPath: path.join(directory, 'stderr'),
      persistProof: async () => {
        assert.ok(resource.pgid > 1);
        actual = resource.pgid;
        if (!resource.terminationProof)
          throw Object.assign(new Error('disk'), { code: 'EIO' });
      },
      stop: async (pids, limits) => {
        stopped = pids;
        await stopVisualGroups(pids, { ...limits, term: 10, kill: 1000 });
      },
      cleanupOwned: async () => ({
        passed: true,
        operations: [],
        failures: [],
      }),
    });
    assert.deepEqual(stopped, [actual]);
    assert.equal(result.spawnError, 'EIO');
    assert.equal(resource.streamsClosed, true);
    assert.equal(hasFinalCrunTerminationProof(resource), true);
    assert.ok(result.signal);
    assert.equal(
      (await lstat(path.join(directory, 'stdout'))).mode & 0o777,
      0o600,
    );
  });
test('group shutdown waits for absence after a transient EPERM probe', async (t) => {
  let exiting = false;
  t.mock.method(process, 'kill', (_group, signal) => {
    if (signal === 'SIGTERM') {
      exiting = true;
      setImmediate(() => {
        exiting = false;
      });
      return true;
    }
    throw Object.assign(new Error('group probe'), {
      code: exiting ? 'EPERM' : 'ESRCH',
    });
  });
  await stopVisualGroups([12345], {
    term: 100,
    kill: 100,
    deadline: Date.now() + 1000,
  });
  assert.equal(exiting, false);
});

test('group shutdown never accepts persistent EPERM as absence', async (t) => {
  t.mock.method(process, 'kill', (_group, signal) => {
    if (signal !== 0) return true;
    throw Object.assign(new Error('permission'), { code: 'EPERM' });
  });
  await assert.rejects(
    stopVisualGroups([12345], { term: 0, kill: 0, deadline: Date.now() }),
    { code: 'TERMINATION_UNCONFIRMED' },
  );
});

for (const mediaKind of ['image', 'video'])
  test(`direct child close with surviving same-group descendant still requires actual group termination (${mediaKind})`, async (t) => {
    const directory = await fixture(t),
      resource = { mediaKind, uuid: randomUUID() },
      value = {
        ...identity,
        group: 'final',
        overallDeadline: Date.now() + 100000,
        resources: {
          crun: { image: null, video: null, [resource.mediaKind]: resource },
        },
      };
    let beforeStopAlive = false,
      cleanup = 0;
    const result = await runFinalCrunBounded({
      identity: value,
      mediaKind: resource.mediaKind,
      resource,
      executable: process.execPath,
      args: [
        '-e',
        `const {spawn}=require('node:child_process');const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});child.unref();process.stdout.write('descendant:'+child.pid);`,
      ],
      cwd: directory,
      env: process.env,
      stdoutPath: path.join(directory, 'stdout'),
      stderrPath: path.join(directory, 'stderr'),
      persistProof: async () => {},
      stop: async (pids, limits) => {
        try {
          process.kill(-pids[0], 0);
          beforeStopAlive = true;
        } catch {}
        assert.equal(resource.terminationConfirmed, false);
        await stopVisualGroups(pids, { ...limits, term: 10, kill: 1000 });
      },
      cleanupOwned: async () => {
        cleanup++;
        assert.equal(hasFinalCrunTerminationProof(resource), true);
        return { passed: true, operations: [], failures: [] };
      },
    });
    assert.equal(beforeStopAlive, true);
    assert.equal(result.exitCode, 0);
    assert.equal(cleanup, 1);
    assert.equal(result.cleanupError, null);
    assert.match(
      await readFile(path.join(directory, 'stdout'), 'utf8'),
      /^descendant:\d+$/,
    );
  });
test('Crun production routing leaves diagnostic and other stages on untouched generic helper and consumes recorded cleanup once', async () => {
  const source = await readFile(
    new URL('./runtime-acceptance.mjs', import.meta.url),
    'utf8',
  );
  assert.match(
    source,
    /identity\.group === 'final' && mediaKind !== undefined[\s\S]*runFinalCrunBounded[\s\S]*: await runBounded/,
  );
  const outer = source.slice(
    source.indexOf(
      '    if (LEARNING_GROUPS.includes(identity.group)) {',
      source.indexOf('    const clean = async'),
    ),
    source.indexOf(
      '    for (const resource of [...identity.resources.databases].reverse())',
    ),
  );
  assert.match(
    outer,
    /selectFinalCrunCleanupResult\(\s*identity,\s*commands,\s*completed,\s*mediaKind,?\s*\)/,
  );
  const selector = source.slice(
    source.indexOf('export function selectFinalCrunCleanupResult('),
    source.indexOf('export async function runFinalCrunBounded('),
  );
  assert.ok(selector.includes('resource?.cleanupResult'));
  assert.match(selector, /hasFinalCrunTerminationProof\(resource, mediaKind\)/);
  assert.ok(!selector.includes('cleanupFinalCrunResources('));
  assert.ok(!selector.includes('readFile('));
  assert.ok(!outer.includes('cleanupFinalCrunResources('));
  assert.ok(!outer.includes('readFile('));
  assert.equal(
    hasFinalCrunTerminationProof({
      pgid: 12345,
      terminationConfirmed: true,
      terminationProofPersisted: true,
      streamsClosed: true,
    }),
    false,
  );
});

async function spawnMarkerInvocation(t) {
  const directory = await fixture(t),
    marker = path.join(directory, 'executed.marker');
  return {
    marker,
    options: {
      executable: process.execPath,
      args: [
        '-e',
        "require('node:fs').writeFileSync(process.argv[1],'executed',{flag:'wx'})",
        marker,
      ],
      cwd: directory,
      env: process.env,
      stdoutPath: path.join(directory, 'stdout'),
      stderrPath: path.join(directory, 'stderr'),
    },
  };
}
test('actual starter checks the exact absolute work boundary after private file preparation', async (t) => {
  for (const allowed of [false, true]) {
    const value = await spawnMarkerInvocation(t);
    let now = 1000,
      spawns = 0;
    const pending = startVisualProcess({
      ...value.options,
      beforeSpawn: () => {
        if (now >= 61000)
          throw Object.assign(new Error('deadline'), {
            code: 'CRUN_WORK_TIMEOUT',
          });
      },
      onSpawn: () => {
        spawns++;
      },
    });
    now = allowed ? 60999 : 61000;
    if (allowed) {
      const handle = await pending;
      const status = await handle.done;
      assert.equal(status.exitCode, 0);
      assert.equal(spawns, 1);
      assert.equal(await readFile(value.marker, 'utf8'), 'executed');
      await stopVisualGroups([handle.pid], {
        term: 0,
        kill: 1000,
        deadline: Date.now() + 1500,
      });
    } else {
      await assert.rejects(pending, { code: 'CRUN_WORK_TIMEOUT' });
      assert.equal(spawns, 0);
      await assert.rejects(lstat(value.marker), { code: 'ENOENT' });
      assert.equal((await lstat(value.options.stdoutPath)).mode & 0o777, 0o600);
    }
  }
});
for (const mediaKind of ['image', 'video'])
  for (const kind of ['deadline', 'cancelled', 'closed-window'])
    test(`actual final Crun ${mediaKind} ${kind} preparation cannot allocate a late process or replace the first error`, async (t) => {
      const value = await spawnMarkerInvocation(t),
        resource = { mediaKind, uuid: randomUUID() },
        calls = [];
      let now = 1000,
        cancelled = false,
        pending,
        lateError;
      const clock = { now: () => now, sleep: () => new Promise(() => {}) };
      const result = await runFinalCrunBounded({
        identity: {
          ...identity,
          group: 'final',
          overallDeadline: 100000,
          resources: {
            crun: { image: null, video: null, [resource.mediaKind]: resource },
          },
        },
        mediaKind: resource.mediaKind,
        resource,
        ...value.options,
        clock,
        isCancelled: () => cancelled,
        start: (options) => {
          pending = startVisualProcess(options);
          pending.catch((error) => {
            lateError = error.code;
          });
          if (kind === 'deadline') now = 61000;
          if (kind === 'cancelled') cancelled = true;
          if (kind === 'closed-window')
            throw Object.assign(new Error('fixed original control error'), {
              code: 'SYNTHETIC_CONTROL_FAILED',
            });
          return pending;
        },
        stop: async () => {
          calls.push('stop');
        },
        persistProof: async () => {
          calls.push('persist');
        },
        cleanupOwned: async () => {
          calls.push('manifest');
          return { passed: true };
        },
      });
      await assert.rejects(pending, {
        code: kind === 'cancelled' ? 'CANCELLED' : 'CRUN_WORK_TIMEOUT',
      });
      assert.equal(
        lateError,
        kind === 'cancelled' ? 'CANCELLED' : 'CRUN_WORK_TIMEOUT',
      );
      assert.equal(resource.spawnIssued, false);
      assert.equal(resource.pgid, null);
      assert.equal(resource.terminationConfirmed, false);
      assert.equal(resource.terminationProofPersisted, false);
      assert.equal(resource.streamsClosed, false);
      assert.deepEqual(calls, []);
      await assert.rejects(lstat(value.marker), { code: 'ENOENT' });
      if (kind === 'deadline') assert.equal(result.timedOut, true);
      if (kind === 'cancelled') assert.equal(result.spawnError, 'CANCELLED');
      if (kind === 'closed-window') {
        assert.equal(result.spawnError, 'SYNTHETIC_CONTROL_FAILED');
        assert.equal(result.timedOut, false);
        assert.ok(now < 61000);
      }
    });
test('actual spawn guard is synchronous and immediately precedes spawn, while existing callers remain optional', async () => {
  const source = await readFile(
      new URL('./runtime-acceptance.mjs', import.meta.url),
      'utf8',
    ),
    starter = source.slice(
      source.indexOf('export async function startVisualProcess('),
      source.indexOf('export async function stopVisualGroups('),
    );
  assert.match(
    starter,
    /await privateFile\(stdoutPath, ''\);\n {2}await privateFile\(stderrPath, ''\);\n {2}beforeSpawn\?\.\(\);\n {2}const child = spawn/,
  );
  assert.match(
    source,
    /finally \{\n {4}spawnWindowOpen = false;\n {2}\}\n {2}const cleanupStarted/,
  );
  const generic = source.slice(
    source.indexOf('export async function runBounded('),
    source.indexOf('async function captureCommand('),
  );
  assert.ok(!generic.includes('beforeSpawn'));
  assert.ok(!generic.includes('onSpawn'));
});

const FROZEN_CRUN = {
  image: {
    path: 'apps/server/api/src/services/integrations/crun/crun-image-flow.integration.spec.ts',
    sha256: '8babc90a8bba88e96ada8af55a3898fa8b6a58e4e9fcd0ccd8c8b62f80a9851c',
    count: 17,
    passedTitles: [
      'Crun image quote through durable owned output and accounting model 0 outputs 1 funding hosted scenario success: frozen quote, restart, owned storage and exact accounting',
      'Crun image quote through durable owned output and accounting model 0 outputs 1 funding byok scenario success: frozen quote, restart, owned storage and exact accounting',
      'Crun image quote through durable owned output and accounting model 0 outputs 1 funding free scenario success: frozen quote, restart, owned storage and exact accounting',
      'Crun image quote through durable owned output and accounting model 0 outputs 4 funding hosted scenario success: frozen quote, restart, owned storage and exact accounting',
      'Crun image quote through durable owned output and accounting model 0 outputs 4 funding byok scenario success: frozen quote, restart, owned storage and exact accounting',
      'Crun image quote through durable owned output and accounting model 0 outputs 4 funding free scenario success: frozen quote, restart, owned storage and exact accounting',
      'Crun image quote through durable owned output and accounting model 1 outputs 1 funding hosted scenario success: frozen quote, restart, owned storage and exact accounting',
      'Crun image quote through durable owned output and accounting model 1 outputs 1 funding byok scenario success: frozen quote, restart, owned storage and exact accounting',
      'Crun image quote through durable owned output and accounting model 1 outputs 1 funding free scenario success: frozen quote, restart, owned storage and exact accounting',
      'Crun image quote through durable owned output and accounting model 1 outputs 4 funding hosted scenario success: frozen quote, restart, owned storage and exact accounting',
      'Crun image quote through durable owned output and accounting model 1 outputs 4 funding byok scenario success: frozen quote, restart, owned storage and exact accounting',
      'Crun image quote through durable owned output and accounting model 1 outputs 4 funding free scenario success: frozen quote, restart, owned storage and exact accounting',
      'Crun image quote through durable owned output and accounting model 0 outputs 4 funding hosted scenario mixed: frozen quote, restart, owned storage and exact accounting',
      'Crun image quote through durable owned output and accounting model 1 outputs 4 funding hosted scenario failed: frozen quote, restart, owned storage and exact accounting',
      'Crun image quote through durable owned output and accounting model 0 outputs 4 funding hosted scenario refused: frozen quote, restart, owned storage and exact accounting',
      'Crun image quote through durable owned output and accounting model 0 outputs 4 funding hosted scenario deferred: frozen quote, restart, owned storage and exact accounting',
      'Crun image quote through durable owned output and accounting model 0 outputs 4 funding hosted scenario ambiguous: frozen quote, restart, owned storage and exact accounting',
    ],
  },
  video: {
    path: 'apps/server/api/src/services/integrations/crun/crun-video-flow.integration.spec.ts',
    sha256: '141e0e213b61e40907086d552d49b759eb43dfc25f0eaf8189cd68ced507fff7',
    count: 22,
    passedTitles: [
      'Crun video quote through durable owned output and accounting model 0 outputs 1 funding hosted scenario success variant default: frozen quote, restart, owned storage and exact accounting',
      'Crun video quote through durable owned output and accounting model 0 outputs 1 funding byok scenario success variant default: frozen quote, restart, owned storage and exact accounting',
      'Crun video quote through durable owned output and accounting model 0 outputs 1 funding free scenario success variant default: frozen quote, restart, owned storage and exact accounting',
      'Crun video quote through durable owned output and accounting model 0 outputs 4 funding hosted scenario success variant default: frozen quote, restart, owned storage and exact accounting',
      'Crun video quote through durable owned output and accounting model 0 outputs 4 funding byok scenario success variant default: frozen quote, restart, owned storage and exact accounting',
      'Crun video quote through durable owned output and accounting model 0 outputs 4 funding free scenario success variant default: frozen quote, restart, owned storage and exact accounting',
      'Crun video quote through durable owned output and accounting model 1 outputs 1 funding hosted scenario success variant default: frozen quote, restart, owned storage and exact accounting',
      'Crun video quote through durable owned output and accounting model 1 outputs 1 funding byok scenario success variant default: frozen quote, restart, owned storage and exact accounting',
      'Crun video quote through durable owned output and accounting model 1 outputs 1 funding free scenario success variant default: frozen quote, restart, owned storage and exact accounting',
      'Crun video quote through durable owned output and accounting model 1 outputs 4 funding hosted scenario success variant default: frozen quote, restart, owned storage and exact accounting',
      'Crun video quote through durable owned output and accounting model 1 outputs 4 funding byok scenario success variant default: frozen quote, restart, owned storage and exact accounting',
      'Crun video quote through durable owned output and accounting model 1 outputs 4 funding free scenario success variant default: frozen quote, restart, owned storage and exact accounting',
      'Crun video quote through durable owned output and accounting model 0 outputs 4 funding hosted scenario mixed variant default: frozen quote, restart, owned storage and exact accounting',
      'Crun video quote through durable owned output and accounting model 1 outputs 4 funding hosted scenario failed variant default: frozen quote, restart, owned storage and exact accounting',
      'Crun video quote through durable owned output and accounting model 0 outputs 4 funding hosted scenario refused variant default: frozen quote, restart, owned storage and exact accounting',
      'Crun video quote through durable owned output and accounting model 0 outputs 4 funding hosted scenario deferred variant default: frozen quote, restart, owned storage and exact accounting',
      'Crun video quote through durable owned output and accounting model 0 outputs 4 funding hosted scenario ambiguous variant default: frozen quote, restart, owned storage and exact accounting',
      'Crun video quote through durable owned output and accounting model 0 outputs 1 funding hosted scenario success variant 10s: frozen quote, restart, owned storage and exact accounting',
      'Crun video quote through durable owned output and accounting model 0 outputs 1 funding hosted scenario success variant start: frozen quote, restart, owned storage and exact accounting',
      'Crun video quote through durable owned output and accounting model 0 outputs 1 funding hosted scenario success variant end: frozen quote, restart, owned storage and exact accounting',
      'Crun video quote through durable owned output and accounting model 1 outputs 1 funding hosted scenario success variant 1080p: frozen quote, restart, owned storage and exact accounting',
      'Crun video quote through durable owned output and accounting model 1 outputs 1 funding hosted scenario success variant 4k: frozen quote, restart, owned storage and exact accounting',
    ],
  },
};

function crunReport(mediaKind) {
  const entry = FROZEN_CRUN[mediaKind];
  return {
    success: true,
    testResults: [
      {
        name: `/repo/${entry.path}`,
        assertionResults: entry.passedTitles.map((fullName) => ({
          fullName,
          status: 'passed',
        })),
      },
    ],
  };
}
function crunReportContract(mediaKind) {
  const entry = CRUN_SOURCE_CONTRACT[mediaKind];
  return {
    file: entry.path.slice('apps/server/api/'.length),
    count: entry.count,
    titles: entry.passedTitles,
  };
}
test('committed Crun flow specs match the pinned hashes before allocation', async () => {
  const repo = await realpath(new URL('../..', import.meta.url));
  await verifyFrozenSources(repo, [
    CRUN_SOURCE_CONTRACT.image,
    CRUN_SOURCE_CONTRACT.video,
  ]);
});
test('Crun source qualification freezes the exact independent image18/video23 inventories', () => {
  assert.deepEqual(CRUN_SOURCE_CONTRACT, FROZEN_CRUN);
  assert.equal(Object.isFrozen(CRUN_SOURCE_CONTRACT), true);
  for (const mediaKind of ['image', 'video']) {
    assert.equal(Object.isFrozen(CRUN_SOURCE_CONTRACT[mediaKind]), true);
    assert.equal(
      new Set(CRUN_SOURCE_CONTRACT[mediaKind].passedTitles).size,
      CRUN_SOURCE_CONTRACT[mediaKind].count,
    );
    const cases = validateReport(
      crunReport(mediaKind),
      [crunReportContract(mediaKind)],
      child,
    );
    assert.equal(cases[0].passed, mediaKind === 'image' ? 17 : 22);
  }
});
for (const mediaKind of ['image', 'video'])
  for (const kind of [
    'wrong-file',
    'duplicate',
    'extra',
    'failed',
    'skipped',
    'pending',
    'todo',
    'aggregate41',
    'missing',
  ])
    test(`Crun ${mediaKind} report refuses ${kind} rather than qualifying a partial or combined result`, () => {
      const report = crunReport(mediaKind),
        rows = report.testResults[0].assertionResults;
      if (kind === 'wrong-file')
        report.testResults[0].name = '/repo/wrong.spec.ts';
      if (kind === 'duplicate') rows[1].fullName = rows[0].fullName;
      if (kind === 'extra')
        rows.push({ fullName: 'unfrozen extra case', status: 'passed' });
      if (['failed', 'skipped', 'pending', 'todo'].includes(kind))
        rows[0].status = kind;
      if (kind === 'aggregate41')
        rows.push(
          ...crunReport(mediaKind === 'image' ? 'video' : 'image')
            .testResults[0].assertionResults,
        );
      if (kind === 'missing') report.testResults = [];
      assert.throws(() =>
        validateReport(report, [crunReportContract(mediaKind)], child),
      );
    });
test('each independent Crun source requires its frozen hash and actual safe file', async (t) => {
  const root = await fixture(t),
    entries = [];
  for (const mediaKind of ['image', 'video']) {
    const entry = CRUN_SOURCE_CONTRACT[mediaKind],
      bytes = `synthetic ${mediaKind} source`;
    await mkdir(path.dirname(path.join(root, entry.path)), { recursive: true });
    await writeFile(path.join(root, entry.path), bytes);
    entries.push({
      ...entry,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    });
  }
  await verifyFrozenSources(root, entries);
  for (const entry of entries) {
    const file = path.join(root, entry.path),
      bytes = await readFile(file);
    await writeFile(file, 'stale source');
    await assert.rejects(verifyFrozenSources(root, entries), {
      code: 'SOURCE_HASH_MISMATCH',
    });
    await rm(file);
    await assert.rejects(verifyFrozenSources(root, entries), {
      code: 'ENOENT',
    });
    await writeFile(file, bytes);
  }
});
for (const kind of [
  'wrong-kind',
  'wrong-slot',
  'shared-resource',
  'shared-uuid',
  'shared-manifest',
  'shared-directory',
  'foreign-candidate',
  'foreign-control',
])
  test(`Crun rejects ${kind} before allocating a process or cleanup authority`, async () => {
    const value = finalCrunSupervisorFixture('video'),
      resource = value.resource;
    Object.assign(resource, {
      manifest: '/tmp/video-manifest',
      directory: '/tmp/video-directory',
    });
    const other = {
      mediaKind: 'image',
      uuid: randomUUID(),
      manifest: '/tmp/image-manifest',
      directory: '/tmp/image-directory',
    };
    value.options.identity.resources.crun.image = other;
    if (kind === 'wrong-kind') value.options.mediaKind = 'audio';
    if (kind === 'wrong-slot')
      value.options.identity.resources.crun.video = other;
    if (kind === 'shared-resource')
      value.options.identity.resources.crun.image = resource;
    if (kind === 'shared-uuid') other.uuid = resource.uuid;
    if (kind === 'shared-manifest') other.manifest = resource.manifest;
    if (kind === 'shared-directory') other.directory = resource.directory;
    if (kind === 'foreign-candidate') resource.candidateSHA = 'e'.repeat(40);
    if (kind === 'foreign-control') resource.controlSHA = 'e'.repeat(40);
    await assert.rejects(runFinalCrunBounded(value.options), {
      code: 'CRUN_OWNERSHIP',
    });
    assert.deepEqual(value.calls, []);
  });
test('a copied image proof cannot authorize the video slot or its owned cleaner', async (t) => {
  const image = await crunCleanupFixture(t, 'image'),
    video = await crunCleanupFixture(t, 'video');
  video.resource.terminationProof = structuredClone(
    image.resource.terminationProof,
  );
  assert.equal(hasFinalCrunTerminationProof(video.resource, 'video'), false);
  const result = await cleanupFinalCrunResources(
    video.resource,
    video.adapters,
    Date.now() + 1000,
  );
  assert.equal(result.passed, false);
  assert.deepEqual(video.calls, []);
});

async function finalQualifiedFixture() {
  const learningContract = requireLearningSourceContract();
  const learning = learningSupervisorFixture();
  await runFinalLearningBounded(learning.options);
  learning.resource.blankVerified = true;
  learning.resource.blankCheckedAt =
    learning.resource.terminationProof.checkedAt + 1;
  learning.resource.cleanupEvidence = Array.from(
    { length: learningContract.cleanupReceipts },
    () => `raw/learning-runtime/learning-runtime-${randomUUID()}-cleanup.json`,
  );
  const fixtures = ['image', 'video'].map(finalCrunSupervisorFixture);
  const value = fixtures[0].options.identity;
  value.resources.crun.video = fixtures[1].resource;
  value.resources.learning = learning.resource;
  for (const fixture of fixtures) {
    fixture.options.identity = value;
    if (fixture.resource.mediaKind === 'video') {
      const start = fixture.options.start;
      fixture.options.start = async (options) => {
        assert.equal(
          hasFinalCrunTerminationProof(value.resources.crun.image, 'image'),
          true,
        );
        assert.equal(value.resources.crun.image.cleanupResult.passed, true);
        assert.equal(fixtures[0].calls.at(-1), 'cleanup');
        return start(options);
      };
    }
    const result = await runFinalCrunBounded(fixture.options);
    assert.equal(result.cleanupError, null);
  }
  const stages = [
    'learning-runtime',
    'dataset-correctness',
    'dataset-typecheck',
    'dataset-smoke',
    'brand-preparation',
    'brand-migration',
    'brand-units',
    'brand-contracts',
    'brand-serializers',
    'baseline-materialization-migration',
    'storage',
    'crun-image',
    'crun-video',
    'agent-preparation',
    'agent',
    'publisher',
  ];
  const outcome = {
    ...identity,
    group: 'final',
    status: 'passed',
    completed: stages.map((stage) => ({
      stage,
      cases:
        stage === 'learning-runtime'
          ? learningContract.suites.map((suite) => ({
              file: suite.file,
              passed: suite.count,
              skipped: 0,
              skippedTitles: [],
              passedTitles: [...suite.titles],
            }))
          : stage.startsWith('crun-')
            ? [
                {
                  file: FROZEN_CRUN[stage.slice(5)].path.slice(
                    'apps/server/api/'.length,
                  ),
                  passed: FROZEN_CRUN[stage.slice(5)].count,
                  skipped: 0,
                  skippedTitles: [],
                  passedTitles: [...FROZEN_CRUN[stage.slice(5)].passedTitles],
                },
              ]
            : [],
    })),
    failures: [],
    cleanup: { passed: true },
    commands: ['learning-runtime', 'crun-image', 'crun-video'].map((stage) => ({
      stage,
      elapsedMs: 1,
    })),
  };
  return { value, outcome, fixtures };
}
test('independent image cleanup acknowledgement precedes video spawn and final receipt requires both inventories', async () => {
  const { value, outcome, fixtures } = await finalQualifiedFixture();
  assert.equal(validateOutcome(outcome, outcome, value), 'passed');
  assert.equal(fixtures[0].calls.at(-1), 'cleanup');
  assert.equal(fixtures[1].calls[0], 'spawn');
  assert.notEqual(
    value.resources.crun.image.uuid,
    value.resources.crun.video.uuid,
  );
  for (const mutate of [
    (o) => {
      o.completed.find((e) => e.stage === 'crun-image').stage = 'crun';
    },
    (o) => {
      o.completed = o.completed.filter((e) => e.stage !== 'crun-video');
    },
    (o) => {
      o.completed.find((e) => e.stage === 'crun-image').cases[0].passed = 41;
    },
    (o) => {
      o.completed.find((e) => e.stage === 'crun-video').cases[0].file =
        FROZEN_CRUN.image.path;
    },
    (o) => {
      o.completed.find(
        (e) => e.stage === 'crun-video',
      ).cases[0].passedTitles[0] = 'extra';
    },
    (o) => {
      o.completed.push(o.completed[0]);
    },
  ]) {
    const copy = structuredClone(outcome);
    mutate(copy);
    assert.throws(() => validateOutcome(copy, copy, value));
  }
  for (const mutate of [
    (r) => {
      r.video = null;
    },
    (r) => {
      r.video.terminationProof = { ...r.image.terminationProof };
    },
    (r) => {
      r.video.controlSHA = SHA;
    },
    (r) => {
      r.image.cleanupResult.passed = false;
    },
    (r) => {
      r.video.cleanupResult = undefined;
    },
    (r) => {
      r.video.manifest = r.image.manifest;
    },
  ]) {
    const copy = structuredClone(value);
    mutate(copy.resources.crun);
    assert.throws(() => validateOutcome(outcome, outcome, copy));
  }
});
test('final REQUIRED stage list and order are unchanged by the learning group', () => {
  assert.deepEqual(REQUIRED.final, [
    'learning-runtime',
    'dataset-correctness',
    'dataset-typecheck',
    'dataset-smoke',
    'brand-preparation',
    'brand-migration',
    'brand-units',
    'brand-contracts',
    'brand-serializers',
    'baseline-materialization-migration',
    'storage',
    'crun-image',
    'crun-video',
    'agent-preparation',
    'agent',
    'publisher',
  ]);
  assert.deepEqual(REQUIRED.learning, ['learning-runtime']);
  assert.equal(validateTiming('final', Date.now()).overallDeadline > 0, true);
  assert.equal(
    validateTiming('learning', 1000, 1000).overallDeadline - 1000,
    1200000,
  );
  assert.equal(DEDICATED_BUDGETS.learning, undefined);
});
test('learning outcome validates learning evidence only and never requires crun', async () => {
  const { value, outcome } = await finalQualifiedFixture();
  const learningIdentity = { ...value, group: 'learning' };
  const learningOutcome = {
    ...outcome,
    group: 'learning',
    completed: outcome.completed.filter(
      (entry) => entry.stage === 'learning-runtime',
    ),
    commands: outcome.commands.filter(
      (command) => command.stage === 'learning-runtime',
    ),
  };
  assert.equal(
    validateOutcome(learningOutcome, learningOutcome, learningIdentity),
    'passed',
  );
  assert.throws(() => validateOutcome(learningOutcome, learningOutcome, value));
  for (const mutate of [
    (o) => {
      o.completed = [];
    },
    (o) => {
      o.completed[0].cases[0].passed += 1;
    },
    (o) => {
      o.completed[0].cases[0].passedTitles[0] = 'extra';
    },
    (o) => {
      o.cleanup.passed = false;
    },
  ]) {
    const copy = structuredClone(learningOutcome);
    mutate(copy);
    assert.throws(() => validateOutcome(copy, copy, learningIdentity));
  }
  const missingCleanup = structuredClone(learningIdentity);
  missingCleanup.resources.learning.blankVerified = false;
  assert.throws(
    () => validateOutcome(learningOutcome, learningOutcome, missingCleanup),
    { code: 'LEARNING_CLEANUP_REQUIRED' },
  );
});
test('learning group owns only the two learning databases', async () => {
  const allocation = finalDatabaseFixture();
  const learningIdentity = { ...allocation.identity, group: 'learning' };
  for (const name of [
    'genfeed_learning_runtime_test',
    'genfeed_learning_races_test',
  ])
    await createFinalOwnedDatabase(learningIdentity, name, allocation.adapters);
  assert.equal(learningIdentity.resources.databases.length, 2);
  for (const name of [
    'genfeed_dataset_5781_test',
    'genfeed_crun_test',
    'genfeed_agent_test',
  ])
    await assert.rejects(
      createFinalOwnedDatabase(learningIdentity, name, allocation.adapters),
      { code: 'FINAL_DATABASE_OWNERSHIP' },
    );
});
test('learning-runtime workflow is a nightly plus dispatch wired to the learning group', async () => {
  const workflow = await readFile(
    new URL('../../.github/workflows/learning-runtime.yml', import.meta.url),
    'utf8',
  );
  assert.match(
    workflow,
    /^on:\n {2}workflow_dispatch:\n {2}schedule:\n {4}- cron: "23 3 \* \* \*"/m,
  );
  assert.match(workflow, /timeout-minutes: 20\n {4}permissions:/);
  assert.match(workflow, /--group learning\n/);
  assert.match(
    workflow,
    /runtime-acceptance\.mjs learning --repo "\$ACCEPTANCE_REPO"/,
  );
  assert.doesNotMatch(workflow, /--group final|runtime-acceptance\.mjs final/);
  assert.match(
    workflow,
    /RUNTIME_ACCEPTANCE_POSTGRES_ID: \$\{\{ job\.services\.postgres\.id \}\}/,
  );
  assert.match(
    workflow,
    /RUNTIME_ACCEPTANCE_REDIS_ID: \$\{\{ job\.services\.redis\.id \}\}/,
  );
  assert.match(workflow, /github\.event_name == 'schedule'/);
  assert.match(
    workflow,
    /workflowIdentity: '\.github\/workflows\/learning-runtime\.yml'/,
  );
});
test('final dispatcher awaits each supervised stage and blocks video after image failure within unchanged budgets', async () => {
  const source = await readFile(
    new URL('./runtime-acceptance.mjs', import.meta.url),
    'utf8',
  );
  const loop = source.slice(
    source.indexOf(
      "for (const mediaKind of ['image', 'video'])",
      source.indexOf('identity.resources.crun = { image: null, video: null }'),
    ),
    source.indexOf(
      "await attempt('agent'",
      source.indexOf('identity.resources.crun = { image: null, video: null }'),
    ),
  );
  assert.match(loop, /await attempt\(stage/);
  const allocation = source.indexOf(
    'const crunDatabase = createFinalCrunDatabaseAllocator(database)',
    source.indexOf('identity.resources.crun = { image: null, video: null }'),
  );
  assert.ok(allocation >= 0 && allocation < source.indexOf(loop));
  assert.match(loop, /const url = await crunDatabase\(\)/);
  assert.doesNotMatch(loop, /await database\('genfeed_crun_test'\)/);
  assert.match(
    loop,
    /await verifyFrozenSources\(identity.repo, \[contract\]\)/,
  );
  assert.match(loop, /await vitest\(\s*stage/);
  assert.match(loop, /if \(failures.length !== priorFailures\) break/);
  assert.match(loop, /timeout: 60000/);
});
async function finalSealFixture(t) {
  const state = await stateFixture(t),
    qualified = await finalQualifiedFixture();
  Object.assign(state.value, {
    group: 'final',
    phase: 'finished',
    resources: qualified.value.resources,
  });
  const evidence = [];
  for (const [index, kind] of ['image', 'video'].entries()) {
    for (const relative of [
      `raw/crun-${kind}.report.json`,
      `raw/crun-${kind}-manifest.json`,
      `raw/crun-${kind}-${index + 1}.stdout`,
      `raw/crun-${kind}-${index + 1}.stderr`,
    ]) {
      evidence.push(relative);
      await writeFile(
        path.join(state.value.state, relative),
        'private synthetic evidence',
        { mode: 0o600 },
      );
    }
  }
  for (const relative of [
    state.value.resources.learning.receiptRelative,
    'raw/learning-runtime-container.json',
    'raw/learning-runtime-blank.json',
    'raw/learning-runtime.report.json',
    'raw/learning-runtime-0.stdout',
    'raw/learning-runtime-0.stderr',
    ...state.value.resources.learning.cleanupEvidence,
  ]) {
    evidence.push(relative);
    await mkdir(path.dirname(path.join(state.value.state, relative)), {
      recursive: true,
      mode: 0o700,
    });
    await writeFile(
      path.join(state.value.state, relative),
      'private synthetic evidence',
      { mode: 0o600 },
    );
  }
  state.value.evidence = evidence;
  for (const name of ['outcome.json', 'receipt.json'])
    await writeFile(
      path.join(state.value.state, name),
      JSON.stringify(qualified.outcome),
      { mode: 0o600 },
    );
  return { ...state, outcome: qualified.outcome };
}
test('qualified final seal writes both media proofs and raw evidence using unchanged public allowlist', async (t) => {
  const { value, env } = await finalSealFixture(t);
  const receipt = await sealState(value, env);
  assert.equal(receipt.status, 'passed');
  assert.equal(
    receipt.passed,
    39 +
      requireLearningSourceContract().suites.reduce(
        (sum, suite) => sum + suite.count,
        0,
      ),
  );
  assert.equal(receipt.cleanup, true);
  assert.deepEqual(
    Object.keys(receipt).sort(),
    [
      'version',
      'candidateSHA',
      'controlSHA',
      'group',
      'status',
      'passed',
      'skipped',
      'groups',
      'elapsedMs',
      'cleanup',
      'evidenceBytes',
      'evidenceSHA256',
    ].sort(),
  );
  const privateEvidence = JSON.parse(
    await readFile(path.join(value.state, 'public/evidence.json')),
  );
  assert.equal(
    privateEvidence.files.length,
    14 + requireLearningSourceContract().cleanupReceipts,
  );
  assert.equal(
    privateEvidence.outcome.completed.find((e) => e.stage === 'crun-video')
      .cases[0].passed,
    22,
  );
});
for (const missing of [
  'raw/crun-video-manifest.json',
  'raw/crun-video.report.json',
  'raw/crun-image-1.stdout',
  'raw/crun-video-2.stderr',
])
  test(`final seal fails closed for missing or unregistered ${missing}`, async (t) => {
    const first = await finalSealFixture(t);
    first.value.evidence = first.value.evidence.filter(
      (relative) => relative !== missing,
    );
    await assert.rejects(sealState(first.value, first.env), {
      code: 'MISSING_CRUN_EVIDENCE',
    });
    const second = await finalSealFixture(t);
    await rm(path.join(second.value.state, missing));
    await assert.rejects(sealState(second.value, second.env));
  });

for (const failure of ['image-cleanup', 'image-proof', 'video-child'])
  test(`sequential Crun supervision fails final acceptance after ${failure}`, async () => {
    const fixtures = ['image', 'video'].map(finalCrunSupervisorFixture);
    const value = fixtures[0].options.identity;
    value.resources.crun.video = fixtures[1].resource;
    if (failure === 'image-cleanup')
      fixtures[0].options.cleanupOwned = async () => ({
        passed: false,
        operations: [],
        failures: [{ stage: 'cleanup', code: 'EIO' }],
      });
    if (failure === 'image-proof')
      fixtures[0].options.persistProof = async () => {
        if (fixtures[0].resource.terminationProof)
          throw Object.assign(new Error('proof write'), { code: 'EIO' });
      };
    if (failure === 'video-child')
      fixtures[1].options.start = async ({ onSpawn }) => {
        fixtures[1].calls.push('spawn');
        onSpawn(12345);
        return { pid: 12345, done: Promise.resolve({ ...child, exitCode: 7 }) };
      };
    let failed = false;
    for (const fixture of fixtures) {
      fixture.options.identity = value;
      const result = await runFinalCrunBounded(fixture.options);
      if (
        result.exitCode !== 0 ||
        result.cleanupError ||
        result.spawnError ||
        result.terminationError
      ) {
        failed = true;
        break;
      }
    }
    assert.equal(failed, true);
    assert.equal(
      fixtures[1].calls.includes('spawn'),
      failure === 'video-child',
    );
    if (failure === 'video-child')
      assert.equal(value.resources.crun.image.cleanupResult.passed, true);
  });

function learningIssuerFixture() {
  const env = {
    GITHUB_ACTIONS: 'true',
    GITHUB_RUN_ID: '123',
    GITHUB_RUN_ATTEMPT: '2',
    GITHUB_JOB: 'runtime-acceptance',
    RUNTIME_ACCEPTANCE_CI_RUN_ID: '123',
    RUNTIME_ACCEPTANCE_CI_RUN_ATTEMPT: '2',
    RUNTIME_ACCEPTANCE_CI_JOB: 'runtime-acceptance',
    RUNTIME_ACCEPTANCE_REDIS_ID: 'b'.repeat(64),
  };
  const value = {
    ...identity,
    group: 'final',
    startedAt: 1000000,
    overallDeadline: 4600000,
    learningCi: learningCiIdentity(env),
    resources: { redis: env.RUNTIME_ACCEPTANCE_REDIS_ID },
  };
  const inspected = {
    Id: env.RUNTIME_ACCEPTANCE_REDIS_ID,
    Image: `sha256:${'c'.repeat(64)}`,
    Created: new Date(999000).toISOString(),
    State: { Running: true },
    Config: { Image: 'redis:7' },
    Mounts: [{ Type: 'volume', Destination: '/data', Name: 'd'.repeat(64) }],
    NetworkSettings: {
      Ports: { '6379/tcp': [{ HostIp: '0.0.0.0', HostPort: '6379' }] },
    },
  };
  const info = `# Server\r\nrun_id:${'e'.repeat(40)}\r\n`;
  return { env, value, inspected, info };
}
function syntheticLearningContract() {
  return {
    version: 1,
    qualified: true,
    sourceInputs: LEARNING_SOURCE_CONTRACT.sourceInputs.map((entry) => ({
      ...entry,
      sha256: 'a'.repeat(64),
    })),
    suites: LEARNING_SOURCE_CONTRACT.suites.map((entry, index) => ({
      file: entry.file,
      count: 1,
      titles: [`synthetic validator case ${index}`],
    })),
    cleanupReceipts: 2,
  };
}
test('learning source qualification requires complete fixed inventory and cannot be enabled by environment', () => {
  const pending = structuredClone(LEARNING_SOURCE_CONTRACT);
  pending.qualified = false;
  assert.throws(() => requireLearningSourceContract(pending), {
    code: 'LEARNING_INVENTORY_UNQUALIFIED',
  });
  const valid = syntheticLearningContract();
  assert.equal(requireLearningSourceContract(valid), valid);
  for (const mutate of [
    (value) => {
      value.sourceInputs.pop();
    },
    (value) => {
      [value.sourceInputs[0], value.sourceInputs[5]] = [
        value.sourceInputs[5],
        value.sourceInputs[0],
      ];
    },
    (value) => {
      value.sourceInputs[5] = { ...value.sourceInputs[0] };
    },
    (value) => {
      value.sourceInputs[0].sha256 = null;
    },
    (value) => {
      value.sourceInputs[0].path = 'another-fixture.ts';
    },
    (value) => {
      value.suites[0].titles = [];
    },
    (value) => {
      value.suites[1].titles = [...value.suites[0].titles];
    },
    (value) => {
      value.suites[0].count = 0;
    },
    (value) => {
      value.cleanupReceipts = 0;
    },
  ]) {
    const copy = structuredClone(valid);
    mutate(copy);
    assert.throws(() => requireLearningSourceContract(copy), {
      code: 'INVALID_LEARNING_INVENTORY',
    });
  }
});
test('learning issuer binds fresh exact CI service, image, endpoint, run and attempt', () => {
  const { env, value, inspected, info } = learningIssuerFixture();
  const receipt = buildLearningRedisReceipt(
    value,
    env,
    inspected,
    info,
    info,
    1000001,
  );
  assert.equal(receipt.candidateSHA, SHA);
  assert.equal(receipt.kind, 'ci-owned-redis-instance');
  assert.equal(receipt.runAttempt, '2');
  assert.deepEqual(receipt.ownedDatabases, [0, 1, 2, 3, 4]);
  assert.deepEqual(receipt.endpoint, { hostname: '127.0.0.1', port: 6379 });
  for (const field of [
    'GITHUB_ACTIONS',
    'GITHUB_RUN_ID',
    'GITHUB_RUN_ATTEMPT',
    'GITHUB_JOB',
  ]) {
    assert.throws(() =>
      buildLearningRedisReceipt(
        value,
        { ...env, [field]: 'other' },
        inspected,
        info,
        info,
        1000001,
      ),
    );
  }
  for (const mutate of [
    (container) => {
      container.Id = 'f'.repeat(64);
    },
    (container) => {
      container.Image = 'redis:7';
    },
    (container) => {
      container.Config.Image = 'redis:latest';
    },
    (container) => {
      container.State.Running = false;
    },
    (container) => {
      container.Created = new Date(1).toISOString();
    },
    (container) => {
      container.Created = new Date(1000001).toISOString();
    },
    (container) => {
      container.Mounts[0].Type = 'bind';
    },
    (container) => {
      container.Mounts[0].Name = 'persistent-data';
    },
    (container) => {
      container.NetworkSettings.Ports['6379/tcp'][0].HostPort = '6380';
    },
  ]) {
    const copy = structuredClone(inspected);
    mutate(copy);
    assert.throws(() =>
      buildLearningRedisReceipt(value, env, copy, info, info, 1000001),
    );
  }
  assert.throws(
    () =>
      buildLearningRedisReceipt(
        value,
        env,
        inspected,
        info,
        info.replaceAll('e', 'f'),
        1000001,
      ),
    { code: 'LEARNING_ENDPOINT_IDENTITY' },
  );
  assert.throws(() => learningRedisRunId(`${info}${info}`), {
    code: 'LEARNING_REDIS_IDENTITY',
  });
});
test('learning exclusive instance requires every owned DB and unassigned keyspace blank', () => {
  requireLearningRedisBlank('# Keyspace\r\n', [0, '0\n', 0, 0, 0]);
  for (let db = 0; db < 5; db++) {
    const sizes = [0, 0, 0, 0, 0];
    sizes[db] = 1;
    assert.throws(() => requireLearningRedisBlank('', sizes), {
      code: 'LEARNING_REDIS_NOT_EMPTY',
    });
  }
  assert.throws(
    () =>
      requireLearningRedisBlank(
        'db8:keys=1,expires=0,avg_ttl=0',
        [0, 0, 0, 0, 0],
      ),
    { code: 'LEARNING_REDIS_NOT_EMPTY' },
  );
});
async function learningDatabaseAuthorityFixture() {
  const { env, value, inspected, info } = learningIssuerFixture();
  const allocation = finalDatabaseFixture();
  value.resources.postgres = allocation.identity.resources.postgres;
  value.resources.databases = allocation.identity.resources.databases;
  const resource = {
    receipt: buildLearningRedisReceipt(
      value,
      env,
      inspected,
      info,
      info,
      1000001,
    ),
    receiptPath: '/private/owned/redis-ownership.json',
  };
  value.resources.learning = resource;
  const runtimeUrl = await createFinalOwnedDatabase(
    value,
    'genfeed_learning_runtime_test',
    allocation.adapters,
  );
  const racesUrl = await createFinalOwnedDatabase(
    value,
    'genfeed_learning_races_test',
    allocation.adapters,
  );
  return {
    env: {
      ...env,
      RUNTIME_ACCEPTANCE_POSTGRES_USER:
        allocation.adapters.credentials.username,
      RUNTIME_ACCEPTANCE_POSTGRES_PASSWORD:
        allocation.adapters.credentials.password,
    },
    value,
    resource,
    urls: { runtimeUrl, racesUrl },
    allocation,
  };
}
test('learning child receives exact authority while ambient credentials and workload overrides are excluded', async () => {
  const { env, value, resource, urls } =
    await learningDatabaseAuthorityFixture();
  const childEnv = learningChildEnvironment(
    {
      ...env,
      PATH: '/bin',
      HOME: path.join(tmpdir(), 'acceptance-synthetic-home'),
      OPENAI_API_KEY: 'forbidden',
      STRIPE_SECRET_KEY: 'forbidden',
      AWS_PROFILE: 'forbidden',
      HTTP_PROXY: 'forbidden',
      NODE_OPTIONS: 'forbidden',
      REDIS_QUEUE_URL: 'redis://elsewhere:6379/1',
    },
    value,
    resource,
    urls,
  );
  assert.equal(childEnv.HOME, path.join(tmpdir(), 'acceptance-synthetic-home'));
  assert.equal(childEnv.LEARNING_RUNTIME_TEST_DATABASE_URL, urls.runtimeUrl);
  assert.equal(
    childEnv.LEARNING_RUNTIME_RACES_TEST_DATABASE_URL,
    urls.racesUrl,
  );
  assert.equal(childEnv.LEARNING_RUNTIME_ACCEPTANCE_HEAD, SHA);
  assert.equal(childEnv.RUNTIME_ACCEPTANCE_CI_RUN_ATTEMPT, '2');
  assert.equal(
    childEnv.LEARNING_RUNTIME_TEST_REDIS_URL,
    'redis://127.0.0.1:6379/0',
  );
  assert.equal(childEnv.NODE_ENV, 'test');
  assert.equal(childEnv.GENFEED_CLOUD, 'true');
  for (const key of [
    'OPENAI_API_KEY',
    'STRIPE_SECRET_KEY',
    'AWS_PROFILE',
    'HTTP_PROXY',
    'NODE_OPTIONS',
    'REDIS_QUEUE_URL',
  ])
    assert.equal(childEnv[key], undefined);
});
test('learning role URLs refuse crossed, omitted, duplicate and unrecorded ownership', async () => {
  const { env, value, resource, urls } =
    await learningDatabaseAuthorityFixture();
  for (const changed of [
    { runtimeUrl: urls.racesUrl, racesUrl: urls.runtimeUrl },
    { runtimeUrl: urls.runtimeUrl },
    { runtimeUrl: urls.runtimeUrl, racesUrl: urls.runtimeUrl },
    { ...urls, racesUrl: urls.racesUrl.replace('127.0.0.1', 'localhost') },
  ])
    assert.throws(() =>
      learningChildEnvironment(env, value, resource, changed),
    );
  for (const kind of [
    'unrecorded',
    'duplicate-record',
    'wrong-container',
    'uncreated',
    'unpersisted',
    'unissued',
  ]) {
    const changed = structuredClone(value),
      owned = changed.resources.databases.find(
        (entry) => entry.name === 'genfeed_learning_races_test',
      );
    if (kind === 'unrecorded') changed.resources.databases.pop();
    if (kind === 'duplicate-record')
      changed.resources.databases.push({ ...owned });
    if (kind === 'wrong-container') owned.postgresId = 'f'.repeat(64);
    if (kind === 'uncreated') owned.created = false;
    if (kind === 'unpersisted') owned.intentPersisted = false;
    if (kind === 'unissued') owned.creationIssued = false;
    assert.throws(
      () =>
        learningChildEnvironment(
          env,
          changed,
          changed.resources.learning,
          urls,
        ),
      { code: 'LEARNING_DATABASE_OWNERSHIP' },
    );
  }
});
test('learning allocates two distinct owned databases before its sole child and second allocation failure blocks spawn', async () => {
  const { value, urls } = await learningDatabaseAuthorityFixture();
  assert.notEqual(urls.runtimeUrl, urls.racesUrl);
  assert.deepEqual(
    value.resources.databases.map((entry) => entry.name),
    ['genfeed_learning_runtime_test', 'genfeed_learning_races_test'],
  );
  const source = await readFile(
    new URL('./runtime-acceptance.mjs', import.meta.url),
    'utf8',
  );
  assert.match(
    source,
    /const runtimeUrl = await database\('genfeed_learning_runtime_test'\);\s*const racesUrl = await database\('genfeed_learning_races_test'\);\s*await vitest\('learning-runtime'/,
  );
  const allocation = finalDatabaseFixture();
  let spawned = false;
  allocation.adapters.create = async (name) => {
    if (name === 'genfeed_learning_races_test')
      throw new Error('second allocation failed');
  };
  await assert.rejects(
    (async () => {
      await createFinalOwnedDatabase(
        allocation.identity,
        'genfeed_learning_runtime_test',
        allocation.adapters,
      );
      await createFinalOwnedDatabase(
        allocation.identity,
        'genfeed_learning_races_test',
        allocation.adapters,
      );
      spawned = true;
    })(),
    /second allocation failed/,
  );
  assert.equal(spawned, false);
  assert.equal(allocation.identity.resources.databases[1].creationIssued, true);
});
for (const leaked of [
  'genfeed_learning_runtime_test',
  'genfeed_learning_races_test',
])
  test(`owned ${leaked} removal and absence remain required despite clean Redis`, async () => {
    const { value, allocation } = await learningDatabaseAuthorityFixture();
    value.resources.learning.blankVerified = true;
    value.resources.learning.cleanupResult = { passed: true };
    const dropped = [];
    const adapters = {
      ...allocation.adapters,
      drop: async (name) => {
        dropped.push(name);
      },
      absent: async (name) => (name === leaked ? '1' : ''),
    };
    const results = await Promise.allSettled(
      value.resources.databases.map((entry) =>
        cleanupFinalOwnedDatabase(value, entry, adapters, Date.now() + 60000),
      ),
    );
    assert.deepEqual(dropped.sort(), [
      'genfeed_learning_races_test',
      'genfeed_learning_runtime_test',
    ]);
    assert.equal(
      results.filter((result) => result.status === 'rejected').length,
      1,
    );
    assert.equal(
      value.resources.databases.find((entry) => entry.name === leaked).removed,
      undefined,
    );
    assert.equal(
      value.resources.databases.find((entry) => entry.name !== leaked).removed,
      true,
    );
    const { outcome } = await finalQualifiedFixture();
    outcome.cleanup.passed = false;
    assert.throws(() => validateOutcome(outcome, outcome, value), {
      code: 'SUCCESS_RECEIPT_REQUIRED',
    });
  });
function learningSupervisorFixture() {
  let now = 1000,
    alive = true;
  const calls = [];
  const resource = {
    startedAt: now,
    receipt: {
      candidateSHA: SHA,
      containerId: 'b'.repeat(64),
      ownerNonce: randomUUID(),
    },
    receiptHash: 'c'.repeat(64),
    receiptRelative: 'raw/learning-runtime/redis-ownership.json',
  };
  const value = {
    ...identity,
    group: 'final',
    overallDeadline: 3600000,
    resources: { redis: resource.receipt.containerId, learning: resource },
  };
  const options = {
    identity: value,
    resource,
    aggregateDeadline: 3480000,
    clock: { now: () => now, sleep: () => new Promise(() => {}) },
    isCancelled: () => false,
    start: async ({ beforeSpawn, onSpawn }) => {
      beforeSpawn();
      calls.push('spawn');
      onSpawn(12345);
      return { pid: 12345, done: Promise.resolve({ ...child }) };
    },
    stop: async (pids, limits) => {
      assert.deepEqual(pids, [12345]);
      assert.equal(limits.deadline, 11000);
      calls.push('stop');
      alive = false;
      now += 20;
    },
    probe: () => {
      calls.push('probe');
      if (!alive) throw Object.assign(new Error('absent'), { code: 'ESRCH' });
    },
    persistProof: async () => {
      calls.push(resource.terminationProof ? 'proof' : 'ack');
    },
    cleanupOwned: async (end) => {
      assert.equal(hasFinalLearningTerminationProof(resource), true);
      assert.equal(end, 46020);
      calls.push('blank');
      return { passed: true, operations: [], failures: [] };
    },
  };
  return {
    options,
    resource,
    calls,
    setNow: (value) => {
      now = value;
    },
  };
}
test('learning process streams and group absence must be persisted before blank-instance verification', async () => {
  const fixture = learningSupervisorFixture();
  const result = await runFinalLearningBounded(fixture.options);
  assert.equal(result.cleanupError, null);
  assert.equal(result.exitCode, 0);
  assert.deepEqual(fixture.calls, [
    'spawn',
    'ack',
    'stop',
    'probe',
    'proof',
    'blank',
  ]);
  assert.equal(hasFinalLearningTerminationProof(fixture.resource), true);
  for (const mutate of [
    (value) => {
      value.streamsClosed = false;
    },
    (value) => {
      value.terminationProofPersisted = false;
    },
    (value) => {
      value.terminationProof.ownerNonce = randomUUID();
    },
    (value) => {
      value.terminationProof.receiptHash = 'f'.repeat(64);
    },
  ]) {
    const copy = structuredClone(fixture.resource);
    mutate(copy);
    assert.equal(hasFinalLearningTerminationProof(copy), false);
  }
});
for (const failure of ['alive', 'permission', 'proof', 'blank'])
  test(`learning cleanup cannot grant success after ${failure}`, async () => {
    const fixture = learningSupervisorFixture();
    if (failure === 'alive') fixture.options.probe = () => {};
    if (failure === 'permission')
      fixture.options.probe = () => {
        throw Object.assign(new Error('denied'), { code: 'EPERM' });
      };
    if (failure === 'proof')
      fixture.options.persistProof = async () => {
        if (fixture.resource.terminationProof)
          throw Object.assign(new Error('disk'), { code: 'EIO' });
      };
    if (failure === 'blank')
      fixture.options.cleanupOwned = async () => ({ passed: false });
    const result = await runFinalLearningBounded(fixture.options);
    assert.ok(result.cleanupError);
    assert.equal(fixture.calls.includes('blank'), false);
  });
test('learning allocation and setup consume the same 540 second work window', async () => {
  const fixture = learningSupervisorFixture();
  fixture.setNow(541000);
  await assert.rejects(runFinalLearningBounded(fixture.options), {
    code: 'AGGREGATE_DEADLINE',
  });
  assert.deepEqual(fixture.calls, []);
  assert.deepEqual(FINAL_LEARNING_BUDGET, {
    work: 540000,
    cleanup: 60000,
    total: 600000,
  });
  assert.equal(
    workBudget({ group: 'final', overallDeadline: 3600000 }, 1000),
    3480000,
  );
});
for (const missing of [
  'raw/learning-runtime/redis-ownership.json',
  'raw/learning-runtime-container.json',
  'raw/learning-runtime-blank.json',
  'raw/learning-runtime.report.json',
  'raw/learning-runtime-0.stdout',
  'raw/learning-runtime-0.stderr',
])
  test(`qualified final seal refuses missing learning proof ${missing}`, async (t) => {
    const fixture = await finalSealFixture(t);
    fixture.value.evidence = fixture.value.evidence.filter(
      (name) => name !== missing,
    );
    await assert.rejects(sealState(fixture.value, fixture.env), {
      code: 'MISSING_LEARNING_EVIDENCE',
    });
  });

test('learning rejects a delayed starter before it can spawn after its original work deadline', async () => {
  const fixture = learningSupervisorFixture();
  let invoke;
  fixture.options.start = (options) =>
    new Promise((resolve, reject) => {
      invoke = () => {
        try {
          options.beforeSpawn();
          options.onSpawn(12345);
          resolve({ pid: 12345, done: Promise.resolve(child) });
        } catch (error) {
          reject(error);
        }
      };
    });
  fixture.options.clock.sleep = () =>
    Promise.resolve().then(() => fixture.setNow(541000));
  const result = await runFinalLearningBounded(fixture.options);
  assert.equal(result.timedOut, true);
  invoke();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(fixture.resource.spawnIssued, false);
  assert.equal(fixture.calls.includes('blank'), false);
});
test('learning unresolved child streams cannot authorize blank-instance verification', async () => {
  const fixture = learningSupervisorFixture();
  fixture.options.start = async ({ beforeSpawn, onSpawn }) => {
    beforeSpawn();
    onSpawn(12345);
    return { pid: 12345, done: new Promise(() => {}) };
  };
  let waits = 0;
  fixture.options.clock.sleep = () => {
    waits++;
    if (waits === 3 || waits === 5)
      return Promise.resolve().then(() =>
        fixture.setNow(waits === 3 ? 541000 : 551000),
      );
    return new Promise(() => {});
  };
  fixture.options.stop = async () => {
    fixture.calls.push('stop');
  };
  const result = await runFinalLearningBounded(fixture.options);
  assert.equal(result.timedOut, true);
  assert.ok(result.cleanupError);
  assert.equal(hasFinalLearningTerminationProof(fixture.resource), false);
  assert.equal(fixture.calls.includes('blank'), false);
});
test('learning original nonzero exit remains failure even after owned cleanup succeeds', async () => {
  const fixture = learningSupervisorFixture();
  fixture.options.start = async ({ beforeSpawn, onSpawn }) => {
    beforeSpawn();
    onSpawn(12345);
    return { pid: 12345, done: Promise.resolve({ ...child, exitCode: 9 }) };
  };
  const result = await runFinalLearningBounded(fixture.options);
  assert.equal(result.exitCode, 9);
  assert.equal(result.cleanupError, null);
  const source = await readFile(CLI_PATH, 'utf8');
  const run = source.slice(
    source.indexOf('    commands.push({ stage, ...result });'),
    source.indexOf(
      '  const vitest = async (',
      source.indexOf('async function execution'),
    ),
  );
  assert.match(run, /result.exitCode === 0/);
  assert.match(run, /'CHILD_FAILED'/);
  const stage = source.slice(
    source.indexOf(
      '      const contract = requireLearningSourceContract();',
      source.indexOf('async function execution'),
    ),
    source.indexOf(
      "      await attempt('dataset'",
      source.indexOf('async function execution'),
    ),
  );
  assert.match(stage, /await vitest\(\s*'learning-runtime'/);
  assert.doesNotMatch(stage, /await attempt\(\s*'learning-runtime'/);
});
async function learningCleanupFixture(t) {
  const contract = requireLearningSourceContract();
  const issuer = learningIssuerFixture();
  const supervisor = learningSupervisorFixture();
  await runFinalLearningBounded(supervisor.options);
  const root = await fixture(t),
    resource = supervisor.resource;
  const value = { ...supervisor.options.identity, state: root, evidence: [] };
  await mkdir(path.join(root, 'raw'), { mode: 0o700 });
  resource.directory = path.join(root, 'raw/learning-runtime');
  await mkdir(resource.directory, { mode: 0o700 });
  const directory = await lstat(resource.directory);
  resource.directoryMetadata = { inode: directory.ino, device: directory.dev };
  resource.receiptPath = path.join(root, resource.receiptRelative);
  const receiptBytes = JSON.stringify(resource.receipt);
  resource.receiptHash = createHash('sha256')
    .update(receiptBytes)
    .digest('hex');
  resource.terminationProof.receiptHash = resource.receiptHash;
  await writeFile(resource.receiptPath, receiptBytes, { mode: 0o600 });
  const metadata = await lstat(resource.receiptPath);
  resource.receiptMetadata = { inode: metadata.ino, device: metadata.dev };
  const cleanupPaths = [];
  for (let index = 0; index < contract.cleanupReceipts; index++) {
    const fixtureId = randomUUID(),
      name = `learning-runtime-${fixtureId}-cleanup.json`;
    const file = path.join(resource.directory, name);
    cleanupPaths.push(file);
    await writeFile(
      file,
      JSON.stringify({
        version: 1,
        fixtureId,
        candidateSHA: SHA,
        receiptHash: resource.receiptHash,
        claimValue: `${resource.receipt.ownerNonce}:${fixtureId}`,
        inventories: [0, 1, 2, 3, 4].map((db) => ({
          db,
          keys: db === 0 ? ['learning-runtime:owner'] : [],
        })),
        success: true,
      }),
      { mode: 0o600 },
    );
  }
  const calls = [];
  const adapters = {
    clock: () => 2000,
    snapshot: async () => {
      calls.push('snapshot');
      return {
        receipt: resource.receipt,
        inspected: issuer.inspected,
        keyspace: '',
        sizes: [0, 0, 0, 0, 0],
      };
    },
    save: async () => {
      calls.push('save');
    },
  };
  return { value, resource, cleanupPaths, adapters, calls };
}
test('learning captured cleanup inventory and blank snapshot preserve exact receipt authority', async (t) => {
  const fixture = await learningCleanupFixture(t);
  const result = await verifyFinalLearningCleanup(
    fixture.value,
    fixture.adapters,
    10000,
  );
  assert.equal(result.passed, true);
  assert.equal(fixture.resource.blankVerified, true);
  assert.equal(
    fixture.value.evidence.length,
    requireLearningSourceContract().cleanupReceipts,
  );
  assert.deepEqual(fixture.calls, ['snapshot', 'save']);
});
for (const failure of [
  'receipt bytes',
  'receipt inode',
  'directory inode',
  'missing cleanup',
  'duplicate cleanup',
  'wrong head',
  'wrong nonce',
  'wrong receipt hash',
  'failed cleanup',
  'duplicate inventory key',
  'wrong database',
  'redis restart',
  'outside database',
])
  test(`learning cleanup refuses ${failure} before later runtime stages`, async (t) => {
    const fixture = await learningCleanupFixture(t);
    if (failure === 'receipt bytes')
      await writeFile(fixture.resource.receiptPath, '{}', { mode: 0o600 });
    if (failure === 'receipt inode') {
      await rename(
        fixture.resource.receiptPath,
        `${fixture.resource.receiptPath}.original`,
      );
      await writeFile(
        fixture.resource.receiptPath,
        JSON.stringify(fixture.resource.receipt),
        { mode: 0o600 },
      );
    }
    if (failure === 'directory inode') {
      await rename(
        fixture.resource.directory,
        `${fixture.resource.directory}.original`,
      );
      await mkdir(fixture.resource.directory, { mode: 0o700 });
    }
    if (failure === 'missing cleanup') await rm(fixture.cleanupPaths[0]);
    if (failure === 'duplicate cleanup')
      await writeFile(
        path.join(
          fixture.resource.directory,
          `learning-runtime-${randomUUID()}-cleanup.json`,
        ),
        await readFile(fixture.cleanupPaths[0]),
        { mode: 0o600 },
      );
    if (
      [
        'wrong head',
        'wrong nonce',
        'wrong receipt hash',
        'failed cleanup',
        'duplicate inventory key',
        'wrong database',
      ].includes(failure)
    ) {
      const cleanup = JSON.parse(
        await readFile(fixture.cleanupPaths[0], 'utf8'),
      );
      if (failure === 'wrong head') cleanup.candidateSHA = CONTROL;
      if (failure === 'wrong nonce')
        cleanup.claimValue = `${randomUUID()}:${cleanup.fixtureId}`;
      if (failure === 'wrong receipt hash')
        cleanup.receiptHash = 'f'.repeat(64);
      if (failure === 'failed cleanup') cleanup.success = false;
      if (failure === 'duplicate inventory key')
        cleanup.inventories[0].keys.push('learning-runtime:owner');
      if (failure === 'wrong database') cleanup.inventories[4].db = 8;
      await writeFile(fixture.cleanupPaths[0], JSON.stringify(cleanup), {
        mode: 0o600,
      });
    }
    if (failure === 'redis restart')
      fixture.adapters.snapshot = async () => ({
        receipt: { ...fixture.resource.receipt, redisRunId: 'f'.repeat(40) },
      });
    if (failure === 'outside database')
      fixture.adapters.snapshot = async () => {
        requireLearningRedisBlank(
          'db8:keys=1,expires=0,avg_ttl=0',
          [0, 0, 0, 0, 0],
        );
      };
    await assert.rejects(
      verifyFinalLearningCleanup(fixture.value, fixture.adapters, 10000),
    );
    assert.notEqual(fixture.resource.blankVerified, true);
    assert.equal(fixture.calls.includes('save'), false);
  });

test('shared dataset job resolves setup action from the control revision', async () => {
  const workflow = await readFile(DATASET_WORKFLOW, 'utf8');
  const setup = workflow
    .split('- name: Setup Bun environment')[1]
    ?.split('\n      - name:')[0];
  assert.ok(setup);
  assert.match(setup, /uses: \.\/\.control-actions\/setup-bun-env/u);
  assert.match(
    workflow,
    /cp -R \.github\/actions\/setup-bun-env "\$RUNNER_TEMP\/setup-bun-env-control"/u,
  );
  assert.match(workflow, /test ! -e \.control-actions/u);
  assert.match(
    workflow,
    /cp -R "\$RUNNER_TEMP\/setup-bun-env-control" \.control-actions\/setup-bun-env/u,
  );
  assert.ok(
    workflow.indexOf('- name: Checkout exact dataset candidate') <
      workflow.indexOf('- name: Setup Bun environment'),
  );
  assert.match(workflow, /ref: \$\{\{ inputs\.candidate_sha \}\}/u);
});

test('final Crun stages allocate one owned database and retain one outer cleanup journal entry', async () => {
  const value = finalDatabaseFixture();
  let exists = false;
  value.adapters.absent = async () => (exists ? '1' : '');
  value.adapters.create = async () => {
    exists = true;
    value.calls.push('create');
  };
  value.adapters.drop = async () => {
    exists = false;
    value.calls.push('drop');
  };
  const allocate = createFinalCrunDatabaseAllocator((name) =>
    createFinalOwnedDatabase(value.identity, name, value.adapters),
  );
  const imageUrl = await allocate();
  const videoUrl = await allocate();
  assert.equal(videoUrl, imageUrl);
  assert.equal(new URL(imageUrl).pathname, '/genfeed_crun_test');
  assert.equal(value.calls.filter((call) => call === 'create').length, 1);
  assert.equal(value.identity.resources.databases.length, 1);
  assert.equal(value.identity.resources.databases[0].created, true);
  assert.equal(exists, true);
  await cleanupFinalOwnedDatabase(
    value.identity,
    value.identity.resources.databases[0],
    value.adapters,
    Date.now() + 60000,
  );
  assert.equal(exists, false);
  assert.equal(value.calls.filter((call) => call === 'drop').length, 1);
  assert.equal(value.identity.resources.databases[0].removed, true);
});

test('final Crun allocator preserves a lost creation response for exact owned cleanup', async () => {
  const value = finalDatabaseFixture();
  const original = new Error('owned creation response lost');
  let exists = false;
  value.adapters.absent = async () => (exists ? '1' : '');
  value.adapters.create = async () => {
    exists = true;
    throw original;
  };
  value.adapters.drop = async () => {
    exists = false;
    value.calls.push('drop');
  };
  const allocate = createFinalCrunDatabaseAllocator((name) =>
    createFinalOwnedDatabase(value.identity, name, value.adapters),
  );
  await assert.rejects(allocate(), (error) => error === original);
  const [resource] = value.identity.resources.databases;
  assert.equal(value.identity.resources.databases.length, 1);
  assert.equal(resource.created, false);
  assert.equal(resource.intentPersisted, true);
  assert.equal(resource.creationIssued, true);
  await cleanupFinalOwnedDatabase(
    value.identity,
    resource,
    value.adapters,
    Date.now() + 60000,
  );
  assert.equal(exists, false);
  assert.equal(resource.removed, true);
});

test('a fresh Crun allocator does not adopt an existing database', async () => {
  const value = finalDatabaseFixture();
  value.adapters.absent = async () => '1';
  const allocate = createFinalCrunDatabaseAllocator((name) =>
    createFinalOwnedDatabase(value.identity, name, value.adapters),
  );
  await assert.rejects(allocate(), { code: 'DATABASE_ALREADY_EXISTS' });
  assert.deepEqual(value.identity.resources.databases, []);
  assert.equal(value.calls.includes('create'), false);
});

test('actual execution returns its persisted failure outcome after an expired work budget', async (t) => {
  const { value } = await stateFixture(t);
  value.overallDeadline = Date.now();
  const result = await execution(value, credentialEnv());
  assert.equal(result.status, 'failed');
  assert.ok(
    result.failures.some(
      (failure) =>
        failure.stage === 'preparation' &&
        failure.code === 'AGGREGATE_DEADLINE',
    ),
  );
  assert.ok(
    result.failures.some((failure) => failure.code === 'INCOMPLETE_GROUPS'),
  );
  assert.equal(value.phase, 'finished');
  assert.deepEqual(result.commands, []);
  assert.deepEqual(value.resources, { databases: [], containers: [] });
  assert.deepEqual(
    JSON.parse(await readFile(path.join(value.state, 'outcome.json'), 'utf8')),
    result,
  );
  assert.equal(
    JSON.parse(await readFile(path.join(value.state, 'identity.json'), 'utf8'))
      .phase,
    'finished',
  );
  await assert.rejects(readFile(path.join(value.state, 'receipt.json')), {
    code: 'ENOENT',
  });
});

test('learning fixture inventory freezes canonical persisted target execution state source', () => {
  assert.equal(
    LEARNING_SOURCE_CONTRACT.sourceInputs[0].sha256,
    '6c4883f6fe2226d340e467a9509bbe1f3422fb76a2700a2d9d80831a8a38aa76',
  );
});

test('visual preflight requests only bounded runsc availability and rejects invalid proof', async () => {
  const imageId = `sha256:${'a'.repeat(64)}`;
  const calls = [];
  const capture = async (...args) => {
    calls.push(args);
    return 'true';
  };
  await verifyVisualRuntimeProbe(capture, '/repo', { CI: 'true' }, imageId);
  assert.deepEqual(calls, [
    [
      'docker',
      [
        'info',
        '--format',
        '{{if index .Runtimes "runsc"}}true{{else}}false{{end}}',
      ],
      '/repo',
      { CI: 'true' },
    ],
  ]);
  for (const value of ['false', '', 'true extra', '{"runsc":{}}']) {
    await assert.rejects(
      verifyVisualRuntimeProbe(async () => value, '/repo', {}, imageId),
      { code: 'VISUAL_RUNTIME_PREREQUISITE' },
    );
  }
  await assert.rejects(
    verifyVisualRuntimeProbe(capture, '/repo', {}, 'unverified-image'),
    { code: 'VISUAL_RUNTIME_PREREQUISITE' },
  );
  await assert.rejects(
    verifyVisualRuntimeProbe(
      async () => {
        throw new Error('probe failed');
      },
      '/repo',
      {},
      imageId,
    ),
    /probe failed/,
  );
});

test('final API partition requires all four delegated files', () => {
  const value = partitionFixture('final');
  const result = validateSharedApiFullPartition(
    value.summary,
    value.report,
    value.apiRoot,
    'final',
  );
  assert.equal(result.mode, 'final');
  assert.equal(result.selectedFileCount, 5);
  assert.equal(result.executedFileCount, 1);
  assert.deepEqual(
    result.delegatedFiles.map((entry) => entry.file),
    [...DELEGATED_API_FILES, ...LEARNING_DELEGATED_API_FILES],
  );
  assert.deepEqual(
    result.delegatedFiles.map((entry) => entry.proof),
    Array(4).fill('REQUIRED'),
  );
  assert.throws(
    () =>
      validateSharedApiFullPartition(
        value.summary,
        value.report,
        value.apiRoot,
        'unknown',
      ),
    { code: 'INVALID_FULL_PARTITION_MODE' },
  );
  for (const file of LEARNING_DELEGATED_API_FILES) {
    const missing = partitionFixture('final');
    missing.summary.selectedFiles = missing.summary.selectedFiles.filter(
      (entry) => entry !== file,
    );
    missing.summary.selectedFileCount--;
    assert.throws(
      () =>
        validateSharedApiFullPartition(
          missing.summary,
          missing.report,
          missing.apiRoot,
          'final',
        ),
      { code: 'INVALID_FULL_PARTITION' },
    );
  }
  const absent = partitionFixture('final');
  absent.report.testResults = [];
  absent.summary.executedFileCount = 0;
  assert.throws(
    () =>
      validateSharedApiFullPartition(
        absent.summary,
        absent.report,
        absent.apiRoot,
        'final',
      ),
    { code: 'INVALID_FULL_PARTITION' },
  );
});

test('private dual reporters retain a real beforeAll error and cannot qualify its skipped cases', async () => {
  const directory = await mkdtemp(
    path.join(tmpdir(), 'acceptance-hook-report-'),
  );
  const reportPath = path.join(directory, 'report.json');
  const config = path.join(directory, 'vitest.config.mjs');
  const fixture = path.join(directory, 'hook.test.js');
  const marker = 'PRIVATE_ACCEPTANCE_HOOK_REGRESSION';
  try {
    await writeFile(
      config,
      "export default { test: { globals: true, include: ['hook.test.js'], pool: 'threads', maxWorkers: 1, fileParallelism: false } };",
      { mode: 0o600 },
    );
    await writeFile(
      fixture,
      `beforeAll(() => { throw new Error('${marker}'); }); it('must not pass after setup failure', () => { expect(true).toBe(true); });`,
      { mode: 0o600 },
    );
    const args = privateVitestReporterArguments(reportPath);
    assert.deepEqual(args, [
      '--reporter=default',
      '--reporter=json',
      `--outputFile.json=${reportPath}`,
    ]);
    const vitest = new URL(
      '../../node_modules/vitest/vitest.mjs',
      import.meta.url,
    );
    const child = spawnSync(
      process.execPath,
      [
        vitest.pathname,
        'run',
        '--root',
        directory,
        '--config',
        config,
        ...args,
        '--passWithNoTests=false',
      ],
      {
        encoding: 'utf8',
        timeout: 20000,
        maxBuffer: 1024 * 1024,
        env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' },
      },
    );
    assert.equal(child.error, undefined);
    assert.notEqual(child.status, 0);
    assert.ok(`${child.stdout}${child.stderr}`.includes(marker));
    await chmod(reportPath, 0o600);
    const report = JSON.parse(await readFile(reportPath, 'utf8'));
    assert.equal(report.success, false);
    assert.equal(report.numPassedTests, 0);
    assert.equal(report.testResults[0].status, 'failed');
    assert.equal(report.testResults[0].assertionResults[0].status, 'skipped');
    assert.equal((await lstat(reportPath)).mode & 0o777, 0o600);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('dataset correctness requires all eleven ordinary publication and graph cases', () => {
  const url = 'postgresql://fixture@127.0.0.1:5432/genfeed_dataset_5781_test';
  assert.deepEqual(datasetChildEnvironment(url), {
    LEARNING_DATASET_TEST_DATABASE_URL: url,
    LEARNING_DATASET_PROFILE: '',
    LEARNING_DATASET_BENCHMARK: '',
    LEARNING_DATASET_SMOKE: '',
    LEARNING_DATASET_SEED_DIAGNOSTICS: '1',
  });
  assert.equal(PG_TITLES.length, 11);
  const contract = {
    file: 'src/collections/content-learning/services/learning-dataset.postgres.spec.ts',
    count: 11,
    titles: PG_TITLES,
  };
  const positive = report(
    PG_TITLES.map((title) => assertion(title)),
    `/fixture/${contract.file}`,
  );
  assert.equal(validateReport(positive, [contract], child)[0].passed, 11);
  for (const kind of ['missing', 'duplicate', 'unknown', 'pending']) {
    const negative = structuredClone(positive);
    if (kind === 'missing') negative.testResults[0].assertionResults.pop();
    if (kind === 'duplicate')
      negative.testResults[0].assertionResults.push(
        negative.testResults[0].assertionResults[0],
      );
    if (kind === 'unknown')
      negative.testResults[0].assertionResults.push(
        assertion('unknown publication case'),
      );
    if (kind === 'pending')
      negative.testResults[0].assertionResults[0].status = 'pending';
    assert.throws(() => validateReport(negative, [contract], child));
  }
});

test('publisher requires both independent lock rows in addition to overlap and recovery', () => {
  const contract = PUBLISHER_CONTRACTS[0];
  assert.equal(contract.titles.length, 4);
  const positive = report(
    contract.titles.map((title) => assertion(title)),
    `/fixture/${contract.file}`,
  );
  assert.equal(validateReport(positive, [contract], child)[0].passed, 4);
  for (const kind of ['missing', 'duplicate', 'unknown']) {
    const negative = structuredClone(positive);
    if (kind === 'missing') negative.testResults[0].assertionResults.pop();
    if (kind === 'duplicate')
      negative.testResults[0].assertionResults.push(
        negative.testResults[0].assertionResults[0],
      );
    if (kind === 'unknown')
      negative.testResults[0].assertionResults.push(
        assertion('random unbound lock row'),
      );
    assert.throws(() => validateReport(negative, [contract], child));
  }
});

test('publisher contracts name specs that still exist with the exact collected titles', async () => {
  for (const contract of PUBLISHER_CONTRACTS) {
    const source = await readFile(
      new URL(`../../apps/server/api/${contract.file}`, import.meta.url),
      'utf8',
    );
    for (const title of contract.titles) {
      const match = /^(.*?\)) (.+)$/.exec(title);
      assert.ok(match, `${title} must be "<describe> <case>"`);
      const [, suite, name] = match;
      assert.ok(
        source.includes(`describe('${suite}'`),
        `${contract.file} no longer declares suite ${suite}`,
      );
      assert.ok(
        source.includes(`'${name.split(': ')[0]}`),
        `${contract.file} no longer declares case ${name}`,
      );
    }
  }
});

test('dataset typecheck heap exceeds the whole-API program footprint', () => {
  assert.ok(DATASET_TYPECHECK_HEAP_MB >= 8192);
});

for (const name of [
  'genfeed_dataset_5781_test',
  'genfeed_dataset_5781_matrix_test',
  'genfeed_dataset_5781_profile_test',
])
  test(`dataset invocation owns and independently disposes exact database ${name}`, async () => {
    const value = finalDatabaseFixture();
    const url = await createFinalOwnedDatabase(
      value.identity,
      name,
      value.adapters,
    );
    assert.equal(new URL(url).pathname, `/${name}`);
    await cleanupFinalOwnedDatabase(
      value.identity,
      value.identity.resources.databases[0],
      value.adapters,
      Date.now() + 1000,
    );
    assert.equal(value.identity.resources.databases[0].removed, true);
    const unrelated = finalDatabaseFixture();
    await assert.rejects(
      createFinalOwnedDatabase(
        unrelated.identity,
        'unrelated_dataset_test',
        unrelated.adapters,
      ),
    );
    assert.deepEqual(unrelated.calls, []);
  });
