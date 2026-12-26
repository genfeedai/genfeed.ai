import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

import { RECOVERY_GREEN_THRESHOLD } from './scheduled-failure-tracker.mjs';
import { PLAN_OUTPUT_NAMES } from './test-plan-handoff.mjs';

import './install-visual-runtime-deps.test.mjs';
import './coverage-failure-reporter.test.mjs';
import './cla-status-recovery.test.mjs';
import './flake-ledger.test.mjs';
import './full-suite-evidence.test.mjs';
import './master-status-tracker.test.mjs';
import './nightly-e2e-failure-reporter.test.mjs';
import './nightly-playwright-full-failure-reporter.test.mjs';
import './playwright-full-nightly.test.mjs';
import './runtime-acceptance.test.mjs';
import './mcp-auth-runtime.test.mjs';
import './mcp-auth-network-guard.test.mjs';
import './scheduled-failure-tracker.test.mjs';
import './scheduled-suite-ownership.test.mjs';
import './selfhosted-auth-readiness.test.mjs';
import './selfhosted-schedule-readiness.test.mjs';
import './stale-branches.test.mjs';
import './twins-workflow.test.mjs';

const REPOSITORY_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const WORKFLOWS_DIRECTORY = path.join(REPOSITORY_ROOT, '.github', 'workflows');
const { parse: parseYaml } = createRequire(
  new URL('../../apps/server/api/package.json', import.meta.url),
)('yaml');
const CANCELLABLE_PULL_REQUEST_WORKFLOWS = [
  'ci.yml',
  'curated-action-catalog.yml',
  'dependency-review.yml',
  'playwright-coverage-policy.yml',
  'pr-heavy-ci.yml',
  'selfhosted-install-contract.yml',
  'visual-code-isolation.yml',
];

function readWorkflow(fileName) {
  return readFileSync(path.join(WORKFLOWS_DIRECTORY, fileName), 'utf8');
}

function directPullRequestWorkflows() {
  return readdirSync(WORKFLOWS_DIRECTORY)
    .filter((fileName) => /\.ya?ml$/.test(fileName))
    .filter((fileName) => /^ {2}pull_request:/m.test(readWorkflow(fileName)))
    .sort();
}

function jobBlock(workflow, jobId, fileName) {
  const match = workflow.match(
    new RegExp(`^ {2}${jobId}:\\n((?: {4}.*(?:\\n|$)|\\n)+)`, 'm'),
  );
  assert.ok(match, `${fileName} must define the ${jobId} job`);
  return match[1];
}

function readAction(name) {
  return readFileSync(
    path.join(REPOSITORY_ROOT, '.github', 'actions', name, 'action.yml'),
    'utf8',
  );
}

function topLevelConcurrencyBlock(workflow, fileName) {
  const match = workflow.match(/^concurrency:\n((?: {2}.*(?:\n|$))+)/m);
  assert.ok(match, `${fileName} must define top-level concurrency`);
  return match[1];
}

test('direct PR workflows cancel only within one PR or complete ref', () => {
  const workflows = directPullRequestWorkflows();
  assert.deepEqual(
    workflows,
    CANCELLABLE_PULL_REQUEST_WORKFLOWS,
    'new PR workflows need an explicit replacement-contract review',
  );

  for (const fileName of workflows) {
    const workflow = readWorkflow(fileName);
    if (fileName === 'ci.yml') {
      const parsed = parseYaml(workflow);
      assert.equal(parsed.concurrency, undefined);
      for (const id of ['core', 'frontend']) {
        assert.equal(
          parsed.jobs[id].concurrency['cancel-in-progress'],
          "${{ github.event_name == 'pull_request' }}",
        );
      }
      continue;
    }
    const concurrency = topLevelConcurrencyBlock(workflow, fileName);
    const group = concurrency.match(/^ {2}group: (.+)$/m)?.[1];

    assert.ok(group, `${fileName} must define a concurrency group`);
    if (fileName === 'ci.yml') {
      assert.match(
        concurrency,
        /^ {2}cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}$/m,
        'ci.yml must cancel superseded pull request runs without cancelling master runs',
      );
    } else {
      assert.match(
        concurrency,
        /^ {2}cancel-in-progress: true$/m,
        `${fileName} must cancel work superseded within its isolated group`,
      );
    }
    assert.doesNotMatch(
      group,
      /github\.(?:head_ref|ref_name|sha)/,
      `${fileName} must not group by a fork-colliding branch name or per-SHA key`,
    );
    assert.match(
      group,
      /github\.(?:ref|event\.pull_request\.number)/,
      `${fileName} must isolate sibling PRs and distinct refs`,
    );
    if (/^ {4}paths:\n/m.test(workflow)) {
      assert.match(
        workflow,
        new RegExp(
          `^ {6}- ['"]?\\.github/workflows/${fileName.replaceAll('.', '\\.')}['"]?$`,
          'm',
        ),
        `${fileName} must trigger when its own routing contract changes`,
      );
    }
  }
});

test('keeps privileged PR triggers limited to metadata and trusted master code', () => {
  const targetWorkflows = readdirSync(WORKFLOWS_DIRECTORY)
    .filter((fileName) => /\.ya?ml$/.test(fileName))
    .filter((fileName) =>
      /^ {2}pull_request_target:/m.test(readWorkflow(fileName)),
    )
    .sort();

  assert.deepEqual(targetWorkflows, [
    'cla-status-recovery.yml',
    'pr-text-gate.yml',
    'pr-title.yml',
  ]);
  const title = jobBlock(
    readWorkflow('pr-title.yml'),
    'conventional-title',
    'pr-title.yml',
  );
  assert.deepEqual(
    parseYaml(readWorkflow('pr-title.yml')).jobs['conventional-title']
      .permissions,
    { 'pull-requests': 'read' },
  );
  assert.doesNotMatch(title, /uses: actions\/checkout@/);
  assert.doesNotMatch(title, /uses: \.\//);
  const cla = readWorkflow('cla-status-recovery.yml');
  assert.match(
    cla,
    /^permissions:\n {2}contents: read\n {2}pull-requests: read\n {2}statuses: read$/m,
  );
  assert.match(
    cla,
    /ref: \$\{\{ github\.event\.repository\.default_branch \}\}/,
  );
  assert.match(cla, /persist-credentials: false/);
  assert.doesNotMatch(cla, /pull_request\.head|uses: \.\//);
  // The text gate reads the pull request through the API and runs the scanner
  // from the default branch, so a branch cannot edit the scan that judges it.
  const gate = readWorkflow('pr-text-gate.yml');
  assert.deepEqual(parseYaml(gate).jobs.scan.permissions, {
    contents: 'read',
    'pull-requests': 'read',
  });
  assert.match(
    gate,
    /ref: \$\{\{ github\.event\.repository\.default_branch \}\}/,
  );
  assert.match(gate, /persist-credentials: false/);
  assert.doesNotMatch(gate, /pull_request\.head|uses: \.\/|secrets\./);
});

test('enforces executable contracts through the aggregate suite', () => {
  // #1011 still requires CI to block new hard-coded content cron/action/publish
  // paths. Those scanners, Bull Board parity, and relation-alias ratchets run
  // from `test:executable-contracts` so a dead rule is deleted with its test.
  const workflow = readWorkflow('_ci-validation.yml');
  const staticChecks = jobBlock(workflow, 'static-checks', 'ci.yml');
  const packageJson = JSON.parse(
    readFileSync(path.join(REPOSITORY_ROOT, 'package.json'), 'utf8'),
  );
  const script =
    packageJson.scripts['test:executable-contracts:static:scripts'];
  const tooling =
    packageJson.scripts['test:executable-contracts:static:tooling'];
  const contracts = readFileSync(
    path.join(REPOSITORY_ROOT, 'scripts/ci/executable-contracts.test.ts'),
    'utf8',
  );

  assert.match(
    staticChecks,
    /^ {8}run: bun run test:executable-contracts:static$/m,
    'the static-checks job must run the executable-contracts test script',
  );
  assert.match(
    staticChecks,
    /^ {6}- name: Build contracts for executable imports\n {8}run: bun run --cwd packages\/contracts build$/m,
    'metadata-only checks must build real contracts exports before runtime imports',
  );
  assert.ok(
    staticChecks.indexOf('- name: Build contracts for executable imports') <
      staticChecks.indexOf('- name: Run executable contracts'),
    'contracts build must precede executable runtime imports',
  );
  assert.match(
    script,
    /scripts\/ci\/vitest\.config\.ts/,
    'test:executable-contracts must run the CI vitest suite',
  );
  assert.match(
    script,
    /scripts\/architecture\/vitest\.config\.ts/,
    'test:executable-contracts must run architecture checker tests',
  );
  for (const contractTest of [
    'scripts/ci/hosted-saas-handoff.test.mjs',
    'scripts/ci/pr-validation-workflows.test.mjs',
  ]) {
    assert.match(
      tooling,
      new RegExp(contractTest.replaceAll('/', '\\/')),
      `test:executable-contracts must keep ${contractTest} instead of a new named CI guard`,
    );
  }

  const architecture = readFileSync(
    path.join(REPOSITORY_ROOT, 'scripts/check-architecture.ts'),
    'utf8',
  );
  assert.match(contracts, /'check:architecture'/);
  for (const token of [
    'check:cron-boundary',
    'check:legacy-cron-surface',
    'check:product-workflow-boundary',
    'check:bull-board-parity',
    'check:deterministic-locale',
    'check:route-shadowing',
    'check:agent-tool-dispatch',
    'check:action-versions',
    'check:project-references',
  ]) {
    const command = packageJson.scripts[token].split(' ').at(-1);
    assert.ok(
      architecture.includes(command),
      `architecture bundle must still invoke ${token}`,
    );
    assert.ok(
      !contracts.includes(`'${token}'`),
      `${token} must have only one contract owner`,
    );
  }

  for (const token of [
    'check:ui-guards',
    'check:relation-alias-reads',
    'check:relation-alias-writes',
    'check:runtime-complexity',
    'check:import-cycles',
  ]) {
    assert.match(
      contracts,
      new RegExp(`'${token}'`),
      `executable-contracts.test.ts must still invoke ${token}`,
    );
  }
});

test('scans fork pull requests with a pinned gitleaks CLI instead of the licensed action', () => {
  // #8333: GitHub withholds GITLEAKS_LICENSE from fork runs, so the licensed
  // action hard-fails there. Forks keep the scan through the open-source CLI,
  // pinned and checksum-verified; internal pull requests keep the action.
  const workflow = readWorkflow('_ci-validation.yml');
  const staticChecks = jobBlock(workflow, 'static-checks', 'ci.yml');

  assert.match(
    staticChecks,
    /- name: Scan for secrets with gitleaks\n {8}if: github\.event_name != 'push' && github\.actor != 'dependabot\[bot\]' && github\.event\.pull_request\.head\.repo\.fork != true\n {8}uses: gitleaks\/gitleaks-action@/,
  );
  assert.match(
    staticChecks,
    /- name: Scan fork pull request for secrets with gitleaks CLI\n {8}if: github\.event_name == 'pull_request' && github\.event\.pull_request\.head\.repo\.fork == true\n/,
  );
  assert.match(staticChecks, /GITLEAKS_VERSION: \d+\.\d+\.\d+/);
  assert.match(staticChecks, /GITLEAKS_LINUX_X64_SHA256: [0-9a-f]{64}/);
  assert.match(staticChecks, /sha256sum --check --strict -/);
  assert.match(
    staticChecks,
    /gitleaks" git \\\n\s+--config \.gitleaks\.toml \\\n\s+--log-opts="\$\{CI_BASE_SHA\}\.\.HEAD"/,
  );
  assert.match(staticChecks, /--exit-code 1/);
});

test('consolidates static validation into one runner slot', () => {
  // #1969: five ~1-minute jobs (format, secretlint, guards, lint, typecheck)
  // each burned a runner slot per PR and starved the org-wide pool at peak —
  // measured queue waits of 8–19 minutes for sub-minute jobs. They now run
  // sequentially inside one static-checks job, with gitleaks folded in too.
  // The tests gate reads static-checks directly, so any red static check still
  // fails the gate.
  const workflow = readWorkflow('_ci-validation.yml');
  const staticChecks = jobBlock(workflow, 'static-checks', 'ci.yml');

  assert.match(staticChecks, /^ {4}name: Static Checks$/m);
  assert.match(staticChecks, /bun run format:check/);
  assert.match(staticChecks, /secretlint/);
  assert.match(staticChecks, /bunx turbo run lint/);
  assert.match(staticChecks, /bunx turbo run type-check/);
  assert.match(staticChecks, /bun run test:executable-contracts/);
  assert.doesNotMatch(
    staticChecks,
    /run: bun run check:(?:ui-guards|architecture)/,
  );
  assert.match(
    staticChecks,
    /uses: gitleaks\/gitleaks-action@[0-9a-f]{40} # v\d+\.\d+\.\d+/,
  );

  for (const retired of [
    'format',
    'lint',
    'typecheck',
    'guards',
    'secretlint',
    'gitleaks',
    'trust',
    'test-scope',
    'openapi-drift',
  ]) {
    assert.doesNotMatch(
      workflow,
      new RegExp(`^ {2}${retired}:\\n`, 'm'),
      `the standalone ${retired} job must stay folded into static-checks`,
    );
  }

  const build = jobBlock(workflow, 'build', 'ci.yml');
  assert.doesNotMatch(
    build,
    /^ {4}needs:/m,
    'build starts with the run and reads the plan from the Plan job artifact',
  );
  assert.match(
    build,
    /uses: \.\/\.github\/actions\/start-test-leg/,
    'build repeats the trust gate and reads the plan through the start action',
  );
  assert.match(
    build,
    /scripts\/emit-openapi\.ts/,
    'build owns the OpenAPI gate',
  );
  assert.match(
    workflow,
    /^ {10}STATIC_CHECKS_RESULT: \$\{\{ needs\.static-checks\.result \}\}$/m,
    'tests-gate must read the static-checks result directly',
  );
  assert.match(
    workflow,
    /^ {10}SOURCE_CONTRACTS_RESULT: \$\{\{ needs\.source-contracts\.result \}\}$/m,
    'tests-gate must read the source-contracts result directly',
  );
});

test('the repository contracts run in their own job, beside static checks', () => {
  // #5950: the repository contracts were the longest, CPU-bound step of
  // Static Checks. They run on their own runner; no contract is dropped, and
  // the full local script still runs both halves.
  const jobs = parseYaml(readWorkflow('_ci-validation.yml')).jobs;
  const plan = jobs.plan;
  const sourceContracts = jobs['source-contracts'];
  const step = (job, name) => job.steps.find((entry) => entry.name === name);
  const packageJson = JSON.parse(
    readFileSync(path.join(REPOSITORY_ROOT, 'package.json'), 'utf8'),
  );
  const scripts = packageJson.scripts;

  assert.equal(
    sourceContracts.name,
    `\${{ matrix.group == 'all' && 'Source Contracts' || format('Source Contracts ({0})', matrix.group) }}`,
  );
  assert.equal(sourceContracts.strategy['fail-fast'], false);
  assert.equal(
    sourceContracts.strategy.matrix.group,
    `\${{ fromJSON(github.event_name == 'pull_request' && '["cycles","architecture","remaining","scripts","readers"]' || '["all"]') }}`,
  );
  assert.equal(sourceContracts.needs, undefined, 'it must not wait for plan');
  assert.equal(sourceContracts.if, plan.if, 'drafts are skipped as plan does');
  assert.doesNotMatch(
    JSON.stringify(sourceContracts),
    /needs\.plan/,
    'it must not read any plan output',
  );
  assert.deepEqual(
    step(sourceContracts, 'Check contributor trust'),
    step(plan, 'Check contributor trust'),
    'the source-contracts trust gate must stay identical to the plan trust gate',
  );
  const names = sourceContracts.steps.map((entry) => entry.name ?? entry.uses);
  assert.ok(
    names.indexOf('Check contributor trust') <
      names.findIndex((name) => name?.startsWith('actions/checkout')),
    'untrusted pull requests must fail before anything is checked out',
  );
  for (const group of [
    'cycles',
    'architecture',
    'remaining',
    'all',
    'scripts',
    'readers',
  ]) {
    const suffix = group === 'all' ? '' : ` (${group})`;
    const work = step(sourceContracts, `Run repository contracts${suffix}`);
    assert.equal(work.if, `matrix.group == '${group}'`);
    assert.equal(work['continue-on-error'], undefined);
    assert.ok(
      names.indexOf('Build contracts for executable imports') <
        names.indexOf(work.name),
      'contracts build must precede the repository contracts',
    );
    // A failing guard must fail the step for every selector and recovery.
    const result = spawnSync(
      'bash',
      ['-e', '-c', `bun() { printf '%s\\n' "$@"; return 17; }\n${work.run}`],
      { encoding: 'utf8' },
    );
    assert.equal(result.status, 17);
    assert.deepEqual(result.stdout.split('\n').slice(0, -1), [
      'run',
      ...(group === 'scripts' || group === 'readers'
        ? [`test:executable-contracts:static:${group}`]
        : [
            'test:repository-contracts',
            ...(group === 'all' ? [] : ['-t', `${group} / `]),
          ]),
    ]);
  }

  assert.equal(
    scripts['test:executable-contracts'],
    'bun run test:executable-contracts:static && bun run test:repository-contracts',
    'the local aggregate must run both halves',
  );
  assert.match(
    scripts['test:executable-contracts:static:scripts'],
    /^bunx vitest run --config scripts\/ci\/vitest\.config\.ts --exclude executable-contracts\.test\.ts && /,
    'the static half must leave the repository contracts to their own job',
  );
  assert.equal(
    scripts['test:repository-contracts'],
    'bunx vitest run --config scripts/ci/vitest.config.ts executable-contracts.test.ts',
  );
});

test('PR groups run the same static commands as the local and full-suite aggregate', () => {
  const jobs = parseYaml(readWorkflow('_ci-validation.yml')).jobs;
  const checks = jobs['static-checks'];
  const contracts = jobs['source-contracts'];
  const scripts = JSON.parse(
    readFileSync(path.join(REPOSITORY_ROOT, 'package.json'), 'utf8'),
  ).scripts;
  const step = (job, name) => job.steps.find((entry) => entry.name === name);
  const aggregate = step(checks, 'Run executable contracts');
  assert.equal(aggregate.if, "github.event_name != 'pull_request'");
  assert.equal(aggregate.run, 'bun run test:executable-contracts:static');
  const tooling = step(checks, 'Run static tooling contracts');
  assert.equal(tooling.if, "github.event_name == 'pull_request'");
  assert.equal(tooling['continue-on-error'], undefined);
  const [suite, migration] = tooling.run.trim().split('\n');
  assert.equal(suite, 'bun run test:executable-contracts:static:tooling');
  assert.equal(migration, 'node scripts/ci/check-migration-safety.mjs');
  const commands = [
    step(contracts, 'Run repository contracts (scripts)').run,
    suite,
    step(contracts, 'Run repository contracts (readers)').run,
    migration,
  ];
  assert.equal(
    scripts['test:executable-contracts:static'],
    commands.join(' && '),
  );
  assert.equal(
    scripts['test:executable-contracts:static:readers'],
    'node scripts/ci/source-contracts.mjs',
  );
  for (const command of commands.slice(0, 3)) {
    assert.ok(scripts[command.slice('bun run '.length)]?.trim());
  }
  for (const failing of ['bun', 'node']) {
    const script = `bun() { return ${failing === 'bun' ? 13 : 0}; }\nnode() { return ${failing === 'node' ? 13 : 0}; }\n${tooling.run}`;
    assert.equal(spawnSync('bash', ['-e', '-c', script]).status, 13);
  }
  const checkout = contracts.steps.find((entry) =>
    entry.uses?.startsWith('actions/checkout'),
  );
  const base = step(contracts, 'Resolve static contract diff base');
  assert.match(base.run, /git rev-parse HEAD\^1/);
  assert.match(base.run, /CI_BASE_SHA=/);
  for (const group of [
    'scripts',
    'readers',
    'cycles',
    'architecture',
    'remaining',
    'all',
  ]) {
    const moved = group === 'scripts' || group === 'readers';
    assert.equal(runInNewContext(base.if, { matrix: { group } }), moved);
    assert.equal(
      evaluateCandidate(checkout.with['fetch-depth'], { matrix: { group } }),
      moved ? '0' : '1',
    );
  }
});

test('static checks start with the plan, repeating its trust gate and diff base exactly', () => {
  // Static Checks is the PR critical path. It reads no Plan output, so it must
  // not queue behind the Plan job; instead it repeats the two Plan steps it
  // depends on. A copy that drifts would weaken trust or the diff base.
  const jobs = parseYaml(readWorkflow('_ci-validation.yml')).jobs;
  const plan = jobs.plan;
  const staticChecks = jobs['static-checks'];
  const step = (job, name) => job.steps.find((entry) => entry.name === name);

  assert.equal(
    staticChecks.needs,
    undefined,
    'static-checks must not wait for plan',
  );
  assert.equal(
    staticChecks.if,
    plan.if,
    'static-checks must skip drafts exactly as plan does',
  );
  assert.equal(
    staticChecks.env?.CI_BASE_SHA,
    undefined,
    'static-checks resolves its own diff base instead of reading a plan output',
  );
  assert.doesNotMatch(
    JSON.stringify(staticChecks),
    /needs\.plan/,
    'static-checks must not read any plan output',
  );
  assert.deepEqual(
    step(staticChecks, 'Check contributor trust'),
    step(plan, 'Check contributor trust'),
    'the static-checks trust gate must stay identical to the plan trust gate',
  );
  assert.deepEqual(
    step(staticChecks, 'Resolve diff base'),
    step(plan, 'Resolve diff base'),
    'the static-checks diff base must stay identical to the plan diff base',
  );

  const names = staticChecks.steps.map((entry) => entry.name ?? entry.uses);
  assert.ok(
    names.indexOf('Check contributor trust') <
      names.findIndex((name) => name?.startsWith('actions/checkout')),
    'untrusted pull requests must fail before anything is checked out',
  );
  assert.ok(
    names.indexOf('Resolve diff base') <
      names.indexOf('Scan fork pull request for secrets with gitleaks CLI'),
    'the diff base must exist before the fork gitleaks scan reads it',
  );
});

test('adopts a fair pull-request validation budget with a stricter ratchet target', () => {
  const budget = JSON.parse(
    readFileSync(
      path.join(REPOSITORY_ROOT, 'scripts', 'ci', 'pr-validation-budget.json'),
      'utf8',
    ),
  );

  assert.equal(budget.version, 1);
  assert.equal(budget.issue, 1850);
  assert.equal(budget.mode, 'operating');
  assert.deepEqual(budget.measurement, {
    sampleUnit: 'distinct-latest-pr-head',
    scope: 'changed-scope',
    scopeDefinition: {
      planner: 'scripts/ci/pr-test-plan.mjs',
      gate: 'scripts/ci/tests-gate.mjs',
    },
    startTimestamp: 'workflow-created-at',
    endTimestamp: 'tests-gate-completed-at',
    qualifyingDisposition:
      'tests-gate-success-with-all-applicable-jobs-resolved',
    minimumSuccessfulHeads: 50,
    percentileMethod: 'nearest-rank',
    surfaceReporting: 'report-per-surface-and-aggregate',
  });
  assert.deepEqual(budget.operatingBudgetMinutes, {
    median: 10,
    p95: 20,
  });
  assert.deepEqual(budget.ratchetTargetMinutes, {
    median: 8,
    p95: 15,
  });
  assert.deepEqual(budget.runnerWaste, {
    status: 'fresh-fixed-baseline-required',
    minimumReductionPercent: 50,
    sampleUnit: 'superseded-runner-minutes',
    baselineRule:
      'Use one fixed pre-change window and compare the same workflows, events, and exact-head disposition definitions after the change.',
    incompleteEvidence: 'does-not-pass',
  });
  assert.deepEqual(budget.fullSuite, {
    status: 'observe-separately',
    minimumSuccessfulHeadsBeforeBudgetAdoption: 50,
  });
  assert.deepEqual(budget.mergeGroup, {
    status: 'observe-separately',
    minimumSuccessfulHeadsBeforeBudgetAdoption: 50,
  });
  assert.deepEqual(budget.exclusions, {
    allowed: ['documented-github-wide-runner-incident'],
    maximumExcludedHeadsPercent: 5,
    internalRunnerSaturation: 'included',
    failedCancelledSkippedOrIncomplete: 'never-counted-as-passing',
  });
  assert.deepEqual(budget.consumer, {
    type: 'reviewed-contract-and-run-metadata-audit',
    enforcement:
      'No compliance verdict is valid below the minimum sample; threshold changes are enforced by scripts/ci/pr-validation-workflows.test.mjs.',
  });
  assert.equal(
    budget.changeRule,
    'After this initial adoption, latency budgets may only tighten. Any increase requires a reviewed contract diff, linked evidence, and an appended history entry.',
  );

  assert.equal(budget.history.length, 1);
  const latest = budget.history.at(-1);
  assert.equal(latest.adoptedAt, '2026-08-26');
  assert.equal(latest.issue, 1850);
  assert.deepEqual(
    latest.operatingBudgetMinutes,
    budget.operatingBudgetMinutes,
  );
  assert.deepEqual(latest.ratchetTargetMinutes, budget.ratchetTargetMinutes);
  assert.equal(
    latest.runnerWasteMinimumReductionPercent,
    budget.runnerWaste.minimumReductionPercent,
  );
  assert.deepEqual(latest.evidence, {
    status: 'preliminary-not-a-compliance-window',
    complianceVerdict: 'insufficient-sample',
    auditSource:
      'https://github.com/genfeedai/genfeed.ai/issues/1969#issuecomment-5412802660',
    query:
      'GitHub Actions REST pull_request runs plus per-run Tests Gate job timestamps',
    windowStart: '2026-08-25T17:01:39Z',
    windowEnd: '2026-08-25T23:07:48Z',
    completedRuns: 27,
    successfulRuns: 6,
    successfulRunIds: [
      32908568338, 32906926837, 32905631064, 32904547589, 32902363083,
      32896295975,
    ],
    observedMedianMinutes: 9.64,
    observedP95Minutes: 19.02,
  });
  assert.ok(
    latest.evidence.successfulRuns < budget.measurement.minimumSuccessfulHeads,
  );
});

// Nineteen until the repository contracts moved out of Static Checks into the
// Source Contracts job (#5950, approved on the project decision card
// 2026-11-09): one more runner per pull request for a shorter critical path.
// The cap guards runner pressure per pull request (#5863: an 88-minute run with
// specs queued for an hour). A job whose `if` pins the master ref never starts
// on a pull request, so it is not counted (the nightly timing recorder, #10273).
// Twenty until API E2E Full and the proactive production turn acceptance moved
// in front of the merge (approved on the project decision card 2026-12-26):
// two more runners, only on pull requests that touch the server.
test('caps the recursively reachable CI runnable inventory at twenty-two jobs', () => {
  const graph = new Map([
    ['ci.yml', new Set(['_ci-validation.yml', '_ci-frontend.yml'])],
    ['_ci-validation.yml', new Set()],
    ['_ci-frontend.yml', new Set(['_bundle-size.yml'])],
    ['_bundle-size.yml', new Set()],
  ]);
  const seen = new Set();
  function count(file) {
    assert.ok(graph.has(file), 'unknown helper graph');
    assert.ok(!seen.has(file), 'duplicate or cyclic helper');
    seen.add(file);
    let runners = 0;
    for (const job of Object.values(parseYaml(readWorkflow(file)).jobs)) {
      if (job.uses) {
        const child = job.uses.match(/^\.\/\.github\/workflows\/([^/]+)$/)?.[1];
        assert.ok(graph.get(file).has(child), 'unbounded caller edge');
        runners += count(child);
      } else {
        assert.equal(job['runs-on'], 'ubuntu-latest');
        if (
          !String(job.if ?? '').includes("github.ref == 'refs/heads/master'")
        ) {
          runners++;
        }
      }
    }
    return runners;
  }
  assert.equal(count('ci.yml'), 22);
  assert.equal(seen.size, 4);
});

test('reusable CI callers grant the failure tracker permission ceiling', () => {
  // GitHub validates every called job before evaluating its `if` expression.
  // A caller that omits issues:write startup-fails even when the
  // schedule-only tracker would be skipped for that caller's event.
  for (const [fileName, jobId] of [
    ['full-suite.yml', 'ci'],
    ['pr-heavy-ci.yml', 'full-suite'],
  ]) {
    const caller = jobBlock(readWorkflow(fileName), jobId, fileName);

    assert.match(
      caller,
      /^ {6}issues: write$/m,
      `${fileName} must let reusable ci.yml grant issues:write to its failure tracker`,
    );
  }
});

test('the full suite runs nightly, on demand and at release, never on push, and never cancels a run', () => {
  const workflow = readWorkflow('full-suite.yml');

  // It competed with pull-request CI for runners on every merge (2026-10-03),
  // so it never runs on push. One nightly run in the quiet hours (after the
  // 02:17/02:47/03:23 nightlies) gives the heavy tier a daily verdict
  // (CI/CD audit 2026-11-09); release.yml reuses it for the exact SHA.
  assert.doesNotMatch(workflow, /^ {2}push:/m);
  assert.match(workflow, /^ {2}schedule:$/m);
  assert.deepEqual(
    [...workflow.matchAll(/^ {4}- cron: '([^']+)'/gm)].map((match) => match[1]),
    ['37 3 * * *'],
  );
  assert.match(workflow, /^ {2}workflow_dispatch:$/m);
  assert.match(workflow, /^ {2}workflow_call:$/m);
  assert.match(
    topLevelConcurrencyBlock(workflow, 'full-suite.yml'),
    /^ {2}cancel-in-progress: false$/m,
  );
});

test('master SHA verdict fails closed for incomplete required verification', () => {
  const workflow = readWorkflow('full-suite.yml');
  assert.match(
    workflow,
    /^run-name: Full Suite · \$\{\{ github\.ref_name \}\}$/m,
  );
  const verdict = jobBlock(workflow, 'master-sha-verdict', 'full-suite.yml');
  assert.match(verdict, /^ {4}name: Master SHA Verdict$/m);
  assert.match(verdict, /^ {4}if: always\(\)$/m);
  assert.match(
    verdict,
    /needs: \[ci, build-verify, e2e, e2e-twins, visual-connected, runtime-acceptance-gate\]/,
  );
  const script = verdict
    .split('        run: |\n')[1]
    .split('\n')
    .map((line) => line.slice(10))
    .join('\n');
  const ordinary = {
    CI_RESULT: 'success',
    BUILD_RESULT: 'success',
    E2E_RESULT: 'success',
    TWINS_RESULT: 'success',
    VISUAL_RESULT: 'skipped',
    CONNECTED_RESULT: 'skipped',
    RUN_CONNECTED: 'false',
  };
  const connected = {
    ...ordinary,
    RUN_CONNECTED: 'true',
    VISUAL_RESULT: 'success',
    CONNECTED_RESULT: 'success',
  };
  for (const green of [ordinary, connected]) {
    assert.equal(spawnSync('bash', ['-c', script], { env: green }).status, 0);
    const required = [
      'CI_RESULT',
      'BUILD_RESULT',
      'E2E_RESULT',
      'TWINS_RESULT',
      ...(green.RUN_CONNECTED === 'true'
        ? ['VISUAL_RESULT', 'CONNECTED_RESULT']
        : []),
    ];
    for (const key of required) {
      for (const result of [
        'failure',
        'cancelled',
        'skipped',
        'abandoned',
        '',
      ]) {
        assert.notEqual(
          spawnSync('bash', ['-c', script], {
            env: { ...green, [key]: result },
          }).status,
          0,
          `${key}=${result} cannot verify a SHA`,
        );
      }
    }
  }
  for (const key of ['VISUAL_RESULT', 'CONNECTED_RESULT']) {
    for (const result of ['success', 'failure', 'cancelled']) {
      assert.notEqual(
        spawnSync('bash', ['-c', script], {
          env: { ...ordinary, [key]: result },
        }).status,
        0,
      );
    }
  }
});

test('e2e nightly-only lanes never fire under a cron-triggered caller', () => {
  // A called workflow inherits the caller's event, so under a cron-triggered
  // caller a bare `github.event_name == 'schedule'` would file nightly
  // trackers and run nightly-only lanes on the caller's cadence.
  const workflow = readWorkflow('e2e.yml');
  const bareSchedule = workflow
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('#'))
    .filter(
      (line) =>
        /github\.event_name [!=]= 'schedule'/.test(line) &&
        !line.includes("github.workflow == 'E2E Tests'"),
    );

  assert.deepEqual(bareSchedule, []);
});

test('draft pull requests run no CI until marked ready', () => {
  for (const [fileName, jobId] of [['_ci-validation.yml', 'plan']]) {
    const workflow = readWorkflow(fileName);
    assert.match(
      fileName === '_ci-validation.yml' ? readWorkflow('ci.yml') : workflow,
      /^ {4}types: \[opened, synchronize, reopened, ready_for_review\]$/m,
      `${fileName} must run when a draft is marked ready`,
    );
    assert.match(
      jobBlock(workflow, jobId, fileName),
      /^ {4}if: github\.event_name != 'pull_request' \|\| !github\.event\.pull_request\.draft$/m,
      `${fileName} must skip draft pull requests`,
    );
  }
});

test('pull requests never run Playwright, directly or through a called workflow', () => {
  // Playwright on every PR cost about 15 runner hours a day and was removed
  // (#9768). Browser coverage runs once on master, nightly and at release.
  const runsPlaywright = (fileName, seen = new Set()) => {
    if (seen.has(fileName)) return false;
    seen.add(fileName);
    const workflow = readWorkflow(fileName);
    if (/setup-playwright-app|test:e2e:sharded|playwright test/.test(workflow))
      return true;
    return [...workflow.matchAll(/uses: \.\/\.github\/workflows\/([\w.-]+)/g)]
      .map((match) => match[1])
      .some((called) => runsPlaywright(called, seen));
  };
  const pullRequestWorkflows = readdirSync(WORKFLOWS_DIRECTORY)
    .filter((fileName) => /\.ya?ml$/.test(fileName))
    .filter((fileName) => {
      const on = parseYaml(readWorkflow(fileName)).on ?? {};
      return (
        'pull_request' in on ||
        'pull_request_target' in on ||
        'merge_group' in on ||
        on.workflow_run?.workflows?.includes('CI')
      );
    });

  assert.ok(pullRequestWorkflows.includes('ci.yml'));
  assert.deepEqual(
    pullRequestWorkflows.filter((fileName) => runsPlaywright(fileName)),
    [],
  );
});

test('playwright core on master runs once per merge burst and never on a pull request', () => {
  const parsed = parseYaml(readWorkflow('playwright-master-core.yml'));

  assert.deepEqual(Object.keys(parsed.on).sort(), [
    'push',
    'workflow_dispatch',
  ]);
  assert.deepEqual(parsed.on.push.branches, ['master']);
  assert.equal(parsed.concurrency.group, 'playwright-master-core');
  assert.equal(
    parsed.concurrency['cancel-in-progress'],
    false,
    'a newer push replaces the pending run; it must not cancel one in progress',
  );
  assert.equal(parsed.jobs.report.permissions.issues, 'write');
});

test('playwright website on master runs once per merge burst and never on a pull request', () => {
  const parsed = parseYaml(readWorkflow('playwright-master-website.yml'));

  assert.deepEqual(Object.keys(parsed.on).sort(), [
    'push',
    'workflow_dispatch',
  ]);
  assert.deepEqual(parsed.on.push.branches, ['master']);
  assert.ok(parsed.on.push.paths.includes('apps/marketing/**'));
  assert.ok(parsed.on.push.paths.includes('playwright/**'));
  assert.equal(parsed.concurrency.group, 'playwright-master-website');
  assert.equal(
    parsed.concurrency['cancel-in-progress'],
    false,
    'a newer push replaces the pending run; it must not cancel one in progress',
  );
  assert.equal(parsed.jobs.report.permissions.issues, 'write');
});

test('the website specs run through the cross-app website project, not the core tier', () => {
  const script = JSON.parse(
    readFileSync(path.join(REPOSITORY_ROOT, 'package.json'), 'utf8'),
  ).scripts['test:e2e:website'];
  assert.match(script, /playwright-cross-app\.config\.ts --project=website/);
  assert.match(
    readWorkflow('playwright-master-website.yml'),
    /bun run test:e2e:website/,
  );
});

test('master merge check runs the API tiers once per merge burst and skips the browser', () => {
  const parsed = parseYaml(readWorkflow('master-merge-check.yml'));

  assert.deepEqual(Object.keys(parsed.on).sort(), [
    'push',
    'workflow_dispatch',
  ]);
  assert.deepEqual(parsed.on.push.branches, ['master']);
  assert.equal(parsed.concurrency.group, 'master-merge-check');
  assert.equal(
    parsed.concurrency['cancel-in-progress'],
    false,
    'a newer push replaces the pending run; it must not cancel one in progress',
  );
  assert.equal(parsed.jobs.e2e.uses, './.github/workflows/e2e.yml');
  assert.equal(parsed.jobs.e2e.with.run_api_full, true);
  assert.equal(parsed.jobs.e2e.with.skip_frontend, true);
  assert.equal(
    parsed.jobs.e2e.with.run_runtime_acceptance,
    undefined,
    'the serial final acceptance stays a nightly and release lane',
  );
  assert.equal(parsed.jobs.e2e.permissions.actions, 'read');
  assert.equal(parsed.jobs.report.permissions.issues, 'write');
});

test('every check on master records its status through the retrying tracker', () => {
  for (const [fileName, resultVariable] of [
    ['master-merge-check.yml', 'CHECK_RESULT'],
    ['playwright-master-core.yml', 'CORE_RESULT'],
    ['playwright-master-website.yml', 'WEBSITE_RESULT'],
  ]) {
    const { report } = parseYaml(readWorkflow(fileName)).jobs;
    assert.equal(report.permissions.contents, 'read', fileName);
    assert.equal(report['continue-on-error'], undefined, fileName);

    const [checkout, record] = report.steps;
    assert.match(checkout.uses, /^actions\/checkout@/, fileName);
    assert.equal(record['continue-on-error'], undefined, fileName);
    assert.ok(record.env[resultVariable], fileName);
    assert.match(record.with.script, /await recordMasterStatus\(/, fileName);
    assert.ok(
      record.with.script.includes(
        `const isGreen = process.env.${resultVariable} === 'success';`,
      ),
      fileName,
    );
    assert.doesNotMatch(
      record.with.script,
      /rest\.issues\./,
      `${fileName} must not write the issue outside the retry`,
    );
  }
});

test('only the master merge check may skip the browser jobs of e2e.yml', () => {
  // skip_frontend turns the E2E gate's browser requirement into "must be
  // skipped". It is reporting-only, so no release or deploy path may set it.
  const callers = readdirSync(WORKFLOWS_DIRECTORY)
    .filter((fileName) => /\.ya?ml$/.test(fileName))
    .filter((fileName) => /skip_frontend/.test(readWorkflow(fileName)))
    .sort();
  assert.deepEqual(callers, ['e2e.yml', 'master-merge-check.yml']);

  const workflow = readWorkflow('e2e.yml');
  for (const jobId of [
    'e2e-frontend',
    'e2e-merge-reports',
    'e2e-frontend-authed',
  ]) {
    assert.match(
      jobBlock(workflow, jobId, 'e2e.yml'),
      /^ {4}if: .*inputs\.skip_frontend != true/m,
      `${jobId} must skip when skip_frontend is set`,
    );
  }

  // Run the gate's frontend check as bash: a skipped matrix passes only when
  // skip_frontend asked for it, and a default run still needs every shard green.
  const gate = jobBlock(workflow, 'e2e-gate', 'e2e.yml');
  const script = gate.match(/run: \|\n((?: {10}.*\n)+)/)[1];
  const evaluate = (skip, frontend) =>
    // GitHub runs steps as `bash -e`, so a failing `test` stops the gate.
    spawnSync('bash', ['-e', '-c', script], {
      env: {
        ...process.env,
        API_RESULT: 'success',
        CONTEXT_EMBEDDING_RESULT: 'success',
        FRONTEND_RESULT: frontend,
        ROUTE_COVERAGE_RESULT: 'success',
        RUN_RUNTIME_ACCEPTANCE: 'false',
        RUNTIME_ACCEPTANCE_OUTPUT: '',
        RUNTIME_ACCEPTANCE_RESULT: 'skipped',
        SKIP_FRONTEND: String(skip),
      },
    }).status;
  assert.equal(evaluate(false, 'success'), 0);
  assert.notEqual(evaluate(false, 'skipped'), 0);
  assert.notEqual(evaluate(false, 'failure'), 0);
  assert.equal(evaluate(true, 'skipped'), 0);
  assert.notEqual(evaluate(true, 'success'), 0);
});

test('the full suite grants its reusable E2E failure reporter permission ceiling', () => {
  // e2e.yml reads jobs from its current run to report exact scheduled failures.
  // GitHub validates this permission before starting any called job, so omitting
  // it makes the entire Full Suite fail at startup with no job logs.
  const caller = jobBlock(
    readWorkflow('full-suite.yml'),
    'e2e',
    'full-suite.yml',
  );

  assert.match(
    caller,
    /^ {6}actions: read$/m,
    'full-suite.yml must let reusable e2e.yml read its current run jobs',
  );
});

// The curated action catalog decides whether a product action is exposed on
// Agent, MCP, or both. Its reporter shipped with unit coverage and a
// `catalog:changes` package script but no caller, so surface transitions landed
// with no reviewer-facing diff. This pins the wiring, not just the script.
test('reports curated action catalog changes on catalog pull requests', () => {
  const workflow = readWorkflow('curated-action-catalog.yml');

  assert.match(workflow, /^ {2}pull_request:\n/m);
  for (const pathFilter of [
    'packages/actions/src/registry/curated-actions.catalog.ts',
    'packages/actions/scripts/report-curated-action-catalog.ts',
  ]) {
    assert.ok(
      workflow.includes(`      - "${pathFilter}"\n`),
      `curated-action-catalog.yml must stay reachable for ${pathFilter}`,
    );
  }

  // Full history, or `git show <base-sha>:<catalog>` cannot resolve the
  // pre-change copy the reporter diffs against.
  assert.match(workflow, /^ {10}fetch-depth: 0$/m);
  assert.match(
    workflow,
    /run: \|\n {10}bun run --filter=@genfeedai\/actions catalog:changes \\/m,
    'the report job must invoke the reporter through its package script',
  );
  // Without --summary the report exists only in raw job logs.
  assert.match(workflow, /--summary="\$GITHUB_STEP_SUMMARY"/m);
});

test('runs desktop QA weekly and for release callers', () => {
  const workflow = readWorkflow('desktop-qa.yml');

  // The desktop shell boots the apps/web bundle, so an honest PR path filter
  // matched effectively every frontend PR — each paying a ~30 min
  // macos-latest run while the desktop surface is dormant. Weekly QA bounds
  // drift while dormant; the release path keeps its mandatory run via
  // workflow_call from desktop-release.yml.
  assert.doesNotMatch(
    workflow,
    /^ {2}pull_request:/m,
    'desktop-qa.yml must not run per pull request while the surface is dormant',
  );
  assert.match(workflow, /cron: '17 3 \* \* 1'/);
  assert.match(
    workflow,
    /group: desktop-qa-\$\{\{ github.workflow \}\}-\$\{\{ github.ref \}\}-\$\{\{ github.event_name \}\}/,
  );
  assert.match(workflow, /^ {2}workflow_dispatch:$/m);
  assert.match(workflow, /^ {2}workflow_call:$/m);
});

function imageScopeCondition(expression, context) {
  const condition = expression?.replace(/^\$\{\{\s*|\s*\}\}$/g, '') ?? 'true';
  const effective = /\b(?:success|failure|cancelled|always)\(/.test(condition)
    ? condition
    : 'success() && (' + condition + ')';
  return runInNewContext(effective, context);
}

test('release server image builds read and update the registry cache', () => {
  const workflow = parseYaml(readWorkflow('build-server-image.yml'));
  const image = workflow.jobs.build.steps.find((step) => step.id === 'image');
  assert.equal(image.uses, './.github/actions/build-unified-image');
  const composite = parseYaml(
    readFileSync(
      path.join(
        REPOSITORY_ROOT,
        '.github/actions/build-unified-image/action.yml',
      ),
      'utf8',
    ),
  );
  const build = composite.runs.steps.find((step) => step.id === 'build');
  assert.match(build.uses, /^docker\/build-push-action@/);
  assert.equal(build.with.push, true);
  const cache = `type=registry,ref=\${{ steps.image.outputs.repository }}:buildcache`;
  assert.equal(build.with['cache-from'], cache);
  assert.equal(build.with['cache-to'], `${cache},mode=max`);
});

test('server image keeps exact build inputs and fail-closed scope with bounded phases', () => {
  const root = parseYaml(readWorkflow('ci.yml'));
  const image = root.jobs['server-image'];
  const composite = parseYaml(
    readFileSync(
      path.join(
        REPOSITORY_ROOT,
        '.github/actions/build-pr-server-image/action.yml',
      ),
      'utf8',
    ),
  );
  assert.deepEqual(image.permissions, { contents: 'read' });
  assert.equal(image['timeout-minutes'], 46);
  assert.equal(image.steps[0]['timeout-minutes'], 3);
  assert.equal(image.steps[1]['timeout-minutes'], 3);
  assert.deepEqual(image.concurrency, {
    group: 'server-image-pr-${{ github.event.pull_request.number }}',
    'cancel-in-progress': true,
  });
  assert.deepEqual(parseYaml(image.steps[1].with.filters), {
    image: [
      'docker/Dockerfile.server',
      '.dockerignore',
      '.bun-version',
      '.node-version',
      'configs/**',
      'patches/**',
      'webpack.base.config.js',
      'tsconfig.json',
      'tsconfig.server.decorators.json',
      'bun.lock',
      'package.json',
      '.github/workflows/ci.yml',
      '.github/actions/build-pr-server-image/**',
      '.github/actions/node-version/**',
    ],
  });
  assert.equal(
    image.steps[0].uses,
    'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
  );
  assert.deepEqual(image.steps[0].with, { 'persist-credentials': false });
  assert.equal(
    image.steps[1].uses,
    'dorny/paths-filter@ceb8a2b8f2d89434be7ff52d3de7ec3738c5cc9d',
  );
  assert.equal(image.steps[1].id, 'changes');
  assert.equal(composite.runs.using, 'composite');
  assert.deepEqual(composite.runs.steps, [
    {
      name: 'Read Node version',
      id: 'node',
      uses: './.github/actions/node-version',
    },
    {
      name: 'Set up Docker Buildx',
      uses: 'docker/setup-buildx-action@f87e5991a6d7451dcb8d9637bfbc97413f497069',
    },
    {
      name: 'Build unified server image',
      uses: 'docker/build-push-action@c3c9e263c25d99ce0380d002d59b67737d91b0dc',
      with: {
        context: '.',
        file: 'docker/Dockerfile.server',
        'build-args': 'NODE_VERSION=${{ steps.node.outputs.version }}',
        push: false,
        'cache-from': 'type=gha,scope=server-image-pr',
      },
    },
  ]);
  const validation = image.steps[2];
  const branches = image.steps.slice(3);
  assert.equal(validation.if, '${{ !cancelled() }}');
  assert.equal(validation.shell, 'bash');
  assert.deepEqual(validation.env, {
    DETECT_RESULT: '${{ steps.changes.outcome }}',
    IMAGE_CHANGED: '${{ steps.changes.outputs.image }}',
  });
  assert.equal(validation['continue-on-error'], undefined);
  assert.doesNotMatch(validation.run, /\$\{\{|\beval\b/);
  assert.deepEqual(
    branches.map((step) => step.name),
    ['Skip (no image-definition change)', 'Build complete server image'],
  );
  assert.equal(branches[0].if, "steps.changes.outputs.image == 'false'");
  assert.equal(branches[1].if, "steps.changes.outputs.image == 'true'");
  assert.equal(branches[1]['timeout-minutes'], 40);
  assert.equal(branches[1].uses, './.github/actions/build-pr-server-image');
  for (const branch of branches) {
    assert.equal(branch['continue-on-error'], undefined);
    assert.doesNotMatch(branch.if, /\b(?:success|failure|cancelled|always)\(/);
  }
  for (const result of ['success', 'failure', 'cancelled', 'skipped', '']) {
    for (const value of [
      'true',
      'false',
      '',
      'malformed',
      'TRUE',
      'false\n',
      '$(exit 0)',
    ]) {
      const steps = { changes: { outcome: result, outputs: { image: value } } };
      const env = Object.fromEntries(
        Object.entries(validation.env).map(([key, expression]) => [
          key,
          runInNewContext(expression.slice(3, -2).trim(), { steps }),
        ]),
      );
      const shell = spawnSync(
        'bash',
        ['--noprofile', '--norc', '-e', '-o', 'pipefail', '-c', validation.run],
        { env, encoding: 'utf8' },
      );
      assert.ifError(shell.error);
      const valid = result === 'success' && ['true', 'false'].includes(value);
      assert.equal(
        shell.status,
        valid ? 0 : 1,
        JSON.stringify({ result, value }),
      );
      assert.equal(shell.stderr, '');
      assert.equal(
        shell.stdout,
        valid ? '' : '::error::Invalid server image scope detection.\n',
      );
      for (const cancelled of [false, true]) {
        assert.equal(
          imageScopeCondition(validation.if, {
            cancelled: () => cancelled,
            success: () => result === 'success',
          }),
          !cancelled,
        );
      }
      const selected = branches
        .filter((step) =>
          imageScopeCondition(step.if, {
            steps,
            success: () => shell.status === 0,
          }),
        )
        .map((step) => step.name);
      assert.deepEqual(
        selected,
        !valid ? [] : [value === 'false' ? branches[0].name : branches[1].name],
      );
    }
  }
});

test('self-hosted publisher uploads install assets without updating the draft release', () => {
  const workflow = readWorkflow('_publish-selfhosted-core.yml');

  assert.match(
    workflow,
    /^permissions:\n {2}contents: write\n {2}packages: write$/m,
  );
  // An update sends target_commitish, which GITHUB_TOKEN may not set once
  // master holds newer workflow-file changes than the release SHA.
  assert.doesNotMatch(workflow, /uses: softprops\/action-gh-release/);
  assert.doesNotMatch(workflow, /--method PATCH[^\n]*releases/);
  assert.match(
    workflow,
    /https:\/\/uploads\.github\.com\/repos\/\$\{GITHUB_REPOSITORY\}\/releases\/\$\{release_id\}\/assets\?name=\$\{asset_name\}/,
  );
  assert.ok(
    workflow.includes(
      'REPLACE_EXISTING_ASSETS: ${{ inputs.reuse_existing_image != true }}',
    ),
  );
});

test('ordinary labels do not restart CI and full-suite has an isolated dispatcher', () => {
  const ci = readWorkflow('ci.yml');
  const dispatcher = readWorkflow('pr-heavy-ci.yml');

  assert.match(
    ci,
    /^ {4}types: \[opened, synchronize, reopened, ready_for_review\]$/m,
  );
  assert.doesNotMatch(ci, /\b(?:labeled|unlabeled)\b/);
  const validation = readWorkflow('_ci-validation.yml');
  assert.match(validation, /--run-heavy "\$RUN_HEAVY"/);
  assert.match(
    validation,
    /RUN_HEAVY: \$\{\{ steps\.tier\.outputs\.heavy \}\}/,
  );

  assert.match(dispatcher, /^ {4}types: \[labeled\]$/m);
  assert.ok(
    dispatcher.includes(
      "group: pr-heavy-ci-${{ github.event.pull_request.number }}-${{ (github.event.label.name == 'full-suite' || github.event.label.name == 'run-ci') && 'heavy' || format('label-{0}', github.event.label.name) }}",
    ),
    'both heavy labels share a per-PR group; unrelated skipped label events stay isolated',
  );
  assert.match(dispatcher, /if: github\.event\.label\.name == 'full-suite'/);
  assert.match(dispatcher, /uses: \.\/\.github\/workflows\/ci\.yml/);
  assert.match(dispatcher, /^ {6}run_heavy_tests: true$/m);
});

test('external contributor pull requests run the heavy tier maintainers skip', () => {
  const ci = readWorkflow('_ci-validation.yml');
  const trust = jobBlock(ci, 'plan', 'ci.yml');

  assert.match(
    trust,
    /^ {6}heavy-tier: \$\{\{ steps\.tier\.outputs\.heavy \}\}$/m,
  );
  assert.match(
    trust,
    /core\.setOutput\('external', isTrusted \? 'false' : 'true'\)/,
  );

  for (const signal of [
    /RUN_HEAVY_INPUT: \$\{\{ inputs\.run_heavy_tests \}\}/,
    /FULL_SUITE_LABEL: \$\{\{ contains\(github\.event\.pull_request\.labels\.\*\.name, 'full-suite'\) \}\}/,
    /EXTERNAL_CONTRIBUTOR: \$\{\{ steps\.check\.outputs\.external \}\}/,
  ]) {
    assert.match(
      trust,
      signal,
      'every heavy-tier escalation signal must reach the tier step',
    );
  }

  // The tier is resolved once, in the Plan job, and reaches every heavy
  // decision through the planner. A job that re-derives it from
  // `inputs.run_heavy_tests` would silently keep external contributors on the
  // affected tier. The early test jobs only hand the input to the start action,
  // whose preflight adds the other three signals; it uses the answer to skip an
  // install and nothing else, and the verdict fails a job it wrongly skipped.
  assert.doesNotMatch(
    ci
      .slice(ci.indexOf('  static-checks:'))
      .replaceAll(/run-heavy: \$\{\{ inputs\.run_heavy_tests \}\}/g, ''),
    /inputs\.run_heavy_tests(?![^\n]*description)/,
  );
  assert.match(trust, /--run-heavy "\$RUN_HEAVY"/);
  assert.match(trust, /RUN_HEAVY: \$\{\{ steps\.tier\.outputs\.heavy \}\}\n/);
  assert.match(
    trust,
    /RUN_HEAVY: \$\{\{ steps\.tier\.outputs\.heavy == 'true' \}\}/,
  );
});

test('spec typecheck scope escalates shared server configs before ignoring apps', () => {
  const ci = readWorkflow('_ci-validation.yml');
  const loop = ci
    .slice(ci.indexOf('declare -A affected=()'))
    .split('done <<<"${changed}"')[0];
  const branches = [...loop.matchAll(/^ {14}(\S+)\)$/gm)].map(
    (match) => match[1],
  );

  // `case` globs span `/`, so apps/server/tsconfig.typecheck.base.json misses
  // apps/server/*/* and lands on whichever branch comes next. If apps/* wins
  // that race, editing the base config every program extends scopes the ratchet
  // to nothing. Other apps and packages scope themselves before the `*`
  // escalation; packages defer to turbo's affected graph.
  assert.deepEqual(branches, [
    'apps/server/*/*',
    'apps/server/*',
    'apps/*/*',
    'docs/*|.agents/*|*.md',
    'apps/*',
    'packages/*/*',
    '*',
  ]);
});

test('reusable full-suite callers preserve planner applicability at the tests gate', () => {
  const ci = readWorkflow('_ci-validation.yml');

  for (const [environmentKey, outputKey] of [
    ['PLAN_APP_TESTS', 'app_tests'],
    ['PLAN_API_TESTS', 'api_tests'],
  ]) {
    assert.match(
      ci,
      new RegExp(
        `^ {10}${environmentKey}: \\$\\{\\{ needs\\.plan\\.outputs\\.${outputKey} \\}\\}$`,
        'm',
      ),
      `${environmentKey} must reach tests-gate from the planner`,
    );
  }

  for (const caller of ['full-suite.yml', 'pr-heavy-ci.yml']) {
    assert.match(
      readWorkflow(caller),
      /uses: \.\/\.github\/workflows\/ci\.yml/,
      `${caller} must retain the CI workflow that owns tests-gate`,
    );
  }
});

test('keeps E2E workflow concurrency while queueing the full reporter job', () => {
  const workflow = readWorkflow('e2e.yml');

  assert.match(
    topLevelConcurrencyBlock(workflow, 'e2e.yml'),
    /^ {2}group: e2e-\$\{\{ github\.workflow \}\}-\$\{\{ github\.ref \}\}-\$\{\{ github\.event_name == 'workflow_dispatch' && github\.workflow == 'E2E Tests' && inputs\.acceptance_diagnostic \|\| 'none' \}\}\n {2}cancel-in-progress: true$/m,
  );
  assert.match(
    workflow,
    /^ {2}nightly-failure-report:[\s\S]*?^ {4}concurrency:\n {6}group: nightly-e2e-failure-reporter\n {6}cancel-in-progress: false$/m,
  );
  assert.match(
    workflow,
    /name: Checkout workflow helpers[\s\S]*?persist-credentials: false[\s\S]*?nightly-e2e-failure-reporter\.mjs[\s\S]*?reportNightlyE2eFailure/,
  );
  assert.match(workflow, /^ {2}nightly-recovery-report:/m);
  assert.match(workflow, /resolveNightlyE2eFailures/);
  const report = workflow
    .split('  nightly-failure-report:')[1]
    .split('  nightly-recovery-report:')[0];
  const step = report.split(
    '- name: Create or update bounded nightly-failure trackers',
  )[1];
  assert.match(step, /REPOSITORY_TOKEN: \$\{\{ github.token \}\}/u);
  assert.match(
    step,
    /github-token: \$\{\{ steps\.reporter-token\.outputs\.token \}\}/u,
  );
  assert.match(
    report,
    /- name: Mint reporter token \(Genfeed bot App\)\n\s+id: reporter-token\n\s+uses: \.\/\.github\/actions\/reporter-token\n\s+with:\n\s+client-id: \$\{\{ secrets\.GENFEED_BOT_CLIENT_ID \}\}\n\s+private-key: \$\{\{ secrets\.GENFEED_BOT_PRIVATE_KEY \}\}\n/u,
    'reporter token must be minted from the Genfeed bot App',
  );
  assert.ok(
    report.indexOf('actions/checkout@') <
      report.indexOf('uses: ./.github/actions/reporter-token'),
    'the composite action is local, so the repository must be checked out first',
  );
  assert.doesNotMatch(report, /CONSOLE_DEPLOY_TOKEN/u);
  assert.doesNotMatch(step, /continue-on-error:/u);
});

test('serializes reusable build verification without cancelling another caller', () => {
  for (const fileName of ['build-verify.yml', 'build-verify-selfhosted.yml']) {
    const workflow = readWorkflow(fileName);
    assert.match(
      topLevelConcurrencyBlock(workflow, fileName),
      /^ {2}group: build-verify(?:-selfhosted)?-\$\{\{ github\.head_ref \|\| github\.ref_name \}\}\n {2}cancel-in-progress: false$/m,
      `${fileName} must queue shared-cache writers instead of cancelling a master or release caller`,
    );
  }
});

test('self-hosted release builds the image once and publishes the digest it tested', () => {
  const verify = readWorkflow('build-verify-selfhosted.yml');
  const publisher = readWorkflow('_publish-selfhosted-core.yml');
  const tagJob = jobBlock(
    publisher,
    'tag-verified-image',
    '_publish-selfhosted-core.yml',
  );
  const installJob = jobBlock(
    publisher,
    'publish-install-artifact',
    '_publish-selfhosted-core.yml',
  );

  // The only image build lives in the verify workflow; the publisher has none.
  assert.equal(verify.match(/uses: docker\/build-push-action@/g)?.length, 1);
  assert.doesNotMatch(publisher, /docker\/build-push-action|docker build /);
  assert.match(verify, /^ {12}RELEASE_TAG=\$\{\{ inputs\.release_tag \}\}$/m);
  assert.match(
    verify,
    /^ {12}BUILD_ID=\$\{\{ inputs\.checkout_ref \|\| 'dev' \}\}$/m,
  );
  assert.match(verify, /^ {10}ref: \$\{\{ inputs\.checkout_ref \}\}$/m);
  assert.match(
    verify,
    /cache-from: type=registry,ref=\$\{\{ steps\.cache-identity\.outputs\.ref \}\}\n/,
  );
  assert.match(
    verify,
    /cache-to: type=registry,ref=\$\{\{ steps\.cache-identity\.outputs\.ref \}\},mode=max,ignore-error=true\n/,
  );
  assert.doesNotMatch(verify, /type=gha/);

  // Staged, the build is pushed by digest with no tag, and the boot check
  // pulls that digest back, so a failed check leaves no public tag behind.
  assert.match(verify, /push-by-digest=true,name-canonical=true,push=true/);
  assert.doesNotMatch(verify, /^ {10}tags: .*image_tag/m);
  assert.match(verify, /docker pull "\$\{ref\}"/);
  assert.match(
    verify,
    /org\.opencontainers\.image\.version=\$\{\{ inputs\.image_tag \}\}\n {12}org\.opencontainers\.image\.revision=\$\{\{ inputs\.checkout_ref \}\}/,
  );
  assert.match(
    verify,
    /value: \$\{\{ jobs\.build-and-boot\.outputs\.image_digest \}\}/,
  );

  // The publisher verifies the exact commit and version it publishes, stages
  // the build, and retags only the digest the verify job returned.
  assert.match(
    publisher,
    /uses: \.\/\.github\/workflows\/build-verify-selfhosted\.yml\n {4}with:\n {6}checkout_ref: \$\{\{ inputs\.checkout_ref \}\}\n {6}release_tag: \$\{\{ inputs\.release_tag \}\}\n {6}stage_image: true\n {6}image_tag: \$\{\{ inputs\.image_tag \}\}/,
  );
  assert.match(
    tagJob,
    /VERIFIED_DIGEST: \$\{\{ needs\.verify-selfhosted\.outputs\.image_digest \}\}/,
  );
  assert.match(
    tagJob,
    /docker buildx imagetools create "\$\{tag_args\[@\]\}" "\$\{IMAGE\}@\$\{VERIFIED_DIGEST\}"/,
  );
  assert.match(tagJob, /\[ "\$\{published\}" != "\$\{VERIFIED_DIGEST\}" \]/);
  assert.match(tagJob, /Tested \(boot check and release E2E\)/);
  assert.match(installJob, /TESTED_IMAGE_DIGEST: .*tag-verified-image/);
  assert.match(
    installJob,
    /"\$\{image_digest\}" != "\$\{TESTED_IMAGE_DIGEST\}"/,
  );
});

test('release preflight is read-only and reuses the release evidence scripts', () => {
  const preflight = readWorkflow('release-preflight.yml');

  assert.match(
    preflight,
    /^permissions:\n {2}actions: read\n {2}contents: read$/m,
  );
  assert.doesNotMatch(
    preflight,
    /contents: write|issues: write|packages: write/u,
  );
  assert.doesNotMatch(preflight, /secrets\./u);
  assert.doesNotMatch(
    preflight,
    /gh release|--method (?:POST|PUT|PATCH|DELETE)|git push/u,
  );
  assert.match(
    preflight,
    /run: node scripts\/ci\/browser-suite-evidence\.mjs$/m,
  );
  assert.match(preflight, /run: node scripts\/ci\/full-suite-evidence\.mjs$/m);
  assert.match(preflight, /jq -r '\.version' package\.json/u);
});

test('release waits for exact-SHA Full Suite evidence in the existing validation step', () => {
  const workflow = readWorkflow('release.yml');
  const validateRelease = jobBlock(workflow, 'validate-release', 'release.yml');
  const verifySuite = jobBlock(workflow, 'verify-suite', 'release.yml');

  assert.match(
    verifySuite,
    /^ {4}uses: \.\/\.github\/workflows\/full-suite\.yml$/m,
  );
  assert.match(verifySuite, /^ {4}with:\n {6}run_runtime_acceptance: true$/m);
  assert.match(validateRelease, /^ {4}timeout-minutes: 35$/m);
  assert.match(
    validateRelease,
    /- name: Check for existing Full Suite evidence[\s\S]*?run: node scripts\/ci\/full-suite-evidence\.mjs/,
  );
  assert.doesNotMatch(
    validateRelease,
    /status=success&per_page=100/,
    'release must observe queued and in-progress exact-SHA runs, not only completed successes',
  );
});

test('pins mocked core E2E builds to Community mode', () => {
  const workflow = readWorkflow('e2e.yml');
  const frontendJob = jobBlock(workflow, 'e2e-frontend', 'e2e.yml');

  assert.match(
    frontendJob,
    /uses: \.\/\.github\/actions\/setup-playwright-app/,
  );
  const setup = readFileSync(
    path.join(
      REPOSITORY_ROOT,
      '.github/actions/setup-playwright-app/action.yml',
    ),
    'utf8',
  );
  // The action builds Community unless a caller opts into Cloud explicitly.
  assert.match(
    setup,
    /NEXT_PUBLIC_GENFEED_E2E_DEPLOYMENT: \$\{\{ inputs\.genfeed-cloud == 'true' && 'cloud' \|\| 'self-hosted' \}\}/,
  );
  assert.match(setup, /genfeed-cloud:[\s\S]*?default: 'false'/);
  assert.doesNotMatch(
    frontendJob,
    /genfeed-cloud/,
    'core E2E must keep the Community default',
  );
  const nightly = readWorkflow('playwright-full-nightly.yml');
  const cloudJob = jobBlock(
    nightly,
    'e2e-cloud-billing',
    'playwright-full-nightly.yml',
  );
  assert.match(cloudJob, /genfeed-cloud: 'true'/);
  assert.equal(
    (nightly.match(/genfeed-cloud: 'true'/g) ?? []).length,
    1,
    'only the Cloud billing cohort builds Cloud',
  );
  assert.match(setup, /default: https:\/\/api\.genfeed\.ai\/v1/);
  assert.match(setup, /test-mode:[\s\S]*?default: 'true'/);
  assert.match(
    setup,
    /NEXT_PUBLIC_PLAYWRIGHT_TEST: \$\{\{ inputs.test-mode \}\}/,
  );
  assert.match(setup, /E2E_COVERAGE: '1'/);
});

test('bundle graph keeps fork measurements independent and skips drafts and duplicate heavy callers', () => {
  const ci = readWorkflow('_ci-frontend.yml');
  const shared = readWorkflow('_bundle-size.yml');
  const caller = jobBlock(ci, 'bundle-size', 'ci.yml');
  const detect = jobBlock(shared, 'detect', '_bundle-size.yml');
  const measure = jobBlock(shared, 'measure', '_bundle-size.yml');
  const comment = jobBlock(shared, 'comment', '_bundle-size.yml');
  const condition = (block) => block.match(/^ {4}if: (.+)$/m)?.[1];
  const evaluate = (expression, context) => {
    assert.ok(expression, 'missing workflow condition');
    return runInNewContext(expression, context);
  };
  for (const event of [
    'pull_request',
    'push',
    'workflow_dispatch',
    'merge_group',
  ]) {
    for (const draft of [false, true]) {
      for (const fork of [false, true]) {
        for (const heavy of [undefined, false, true]) {
          const github = {
            event_name: event,
            repository: 'example/repo',
            event: {
              pull_request: {
                draft,
                head: {
                  repo: { full_name: fork ? 'fork/repo' : 'example/repo' },
                },
              },
            },
          };
          assert.equal(
            evaluate(condition(caller), {
              github,
              inputs: { run_heavy_tests: heavy },
            }),
            event === 'pull_request' && !draft && heavy !== true,
          );
          assert.equal(
            evaluate(condition(detect), { github }),
            event !== 'pull_request' || !draft,
          );
          assert.equal(
            evaluate(condition(comment), { github }),
            event === 'pull_request' && !fork,
          );
          for (const frontend of ['true', 'false']) {
            assert.equal(
              evaluate(condition(measure), {
                needs: { detect: { outputs: { frontend } } },
              }),
              frontend === 'true',
            );
          }
        }
      }
    }
  }
  assert.doesNotMatch(caller, /needs:/);
  assert.match(detect, /permissions:\n {6}contents: read/);
  assert.doesNotMatch(detect, /: write/);
  assert.doesNotMatch(
    shared,
    /^concurrency:/m,
    'caller owns cancellation without nested self-cancellation',
  );
  assert.doesNotMatch(shared, /^ {2}(?:pull_request|push|workflow_dispatch):/m);
  assert.match(shared, /^ {2}workflow_call:/m);
  // No cross-run download or fabricated workflow identity may bridge this move.
  assert.doesNotMatch(comment, /run-id:|github-token:|repository:/);
  assert.doesNotMatch(shared, /GITHUB_WORKFLOW:|GITHUB_RUN_ID:/);
});

test('serializer diagnostic upload accepts only completed same-repo app proofs from an uncancelled run', () => {
  const shared = readWorkflow('_bundle-size.yml');
  const upload = shared
    .split('      - name: Upload request serializer proof\n')[1]
    ?.split('\n      #')[0];
  const expression = upload?.match(/if: \$\{\{ (.+) \}\}/)?.[1];
  assert.ok(expression);
  for (const outcome of ['success', 'failure', 'skipped', 'cancelled', '']) {
    for (const cancelled of [false, true]) {
      for (const app of ['app', 'website']) {
        for (const event of ['pull_request', 'push', 'workflow_dispatch']) {
          for (const fork of [false, true]) {
            const actual = runInNewContext(expression, {
              cancelled: () => cancelled,
              steps: { serializer_proof: { outcome } },
              matrix: { app },
              github: {
                event_name: event,
                repository: 'example/repo',
                event: {
                  pull_request: {
                    head: {
                      repo: { full_name: fork ? 'fork/repo' : 'example/repo' },
                    },
                  },
                },
              },
            });
            assert.equal(
              actual,
              !cancelled &&
                ['success', 'failure'].includes(outcome) &&
                app === 'app' &&
                event === 'pull_request' &&
                !fork,
            );
          }
        }
      }
    }
  }
});

test('bundle report publishing isolates write credentials from PR build code', () => {
  const workflow = readWorkflow('_bundle-size.yml');
  const measure = jobBlock(workflow, 'measure', '_bundle-size.yml');
  const comment = jobBlock(workflow, 'comment', '_bundle-size.yml');
  assert.match(measure, /permissions:\n {6}contents: read\n {4}strategy:/);
  assert.doesNotMatch(measure, /: write/);
  assert.match(measure, /uses: actions\/upload-artifact@/);
  assert.match(comment, /needs: \[detect, measure\]/);
  assert.match(
    comment,
    /github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name == github.repository/,
  );
  assert.match(comment, /pull-requests: write/);
  assert.match(comment, /uses: actions\/download-artifact@/);
  assert.doesNotMatch(comment, /uses: actions\/checkout@|uses: \.\/|\brun:/);
  for (const job of [measure, comment]) {
    assert.match(job, /name: bundle-report-\$\{\{ matrix.app \}\}/);
  }
});

test('dataset job freezes inspected control before the exact candidate checkout', () => {
  const entrypoint = readWorkflow('dataset-diagnostic.yml');
  const workflow = readWorkflow('_dataset-acceptance.yml');
  for (const field of ['USER', 'PASSWORD']) {
    const service = workflow.match(
      new RegExp(`^ {10}POSTGRES_${field}: (.+)$`, 'm'),
    )?.[1];
    const job = workflow.match(
      new RegExp(`^ {6}RUNTIME_ACCEPTANCE_POSTGRES_${field}: (.+)$`, 'm'),
    )?.[1];
    assert.ok(service && job);
    assert.equal(job, service);
  }
  assert.match(workflow, /uses: \.\/\.control-actions\/setup-bun-env/);
  assert.match(entrypoint, /^ {2}workflow_dispatch:/m);
  assert.doesNotMatch(
    entrypoint,
    /^ {2}(?:pull_request|push|schedule|workflow_call):/m,
  );
  assert.match(workflow, /inputs.group == 'dataset-scale' && 40 \|\| 20/);
  assert.match(
    workflow,
    /RUNTIME_ACCEPTANCE_JOB_STARTED_MS=\$\(date \+%s%3N\)/,
  );
  const preflight = workflow.indexOf(
    'Validate control identity and freeze controller',
  );
  const freeze = workflow.indexOf('cp "$file" "$CONTROL_DIR/$file"');
  const candidate = workflow.indexOf('Checkout exact dataset candidate');
  const install = workflow.indexOf('Setup Bun environment');
  assert.ok(
    preflight > 0 &&
      preflight < freeze &&
      freeze < candidate &&
      candidate < install,
  );
  assert.match(workflow, /ref: \$\{\{ inputs\.candidate_sha \}\}/);
  assert.match(workflow, /test "\$\(git rev-parse HEAD\)" = "\$CANDIDATE_SHA"/);
  assert.match(entrypoint, /default: smoke/);
  assert.match(entrypoint, /options:\s*- smoke\s*- profile/);
  assert.match(
    entrypoint,
    /group: \$\{\{ inputs\.mode == 'profile' && 'dataset-diagnostic' \|\| 'dataset-smoke' \}\}/,
  );
  assert.match(workflow, /--group "\$DATASET_GROUP"/);
  assert.match(workflow, /node "\$CONTROL_RUNNER" "\$DATASET_GROUP"/);
  assert.doesNotMatch(workflow, /RUNTIME_ACCEPTANCE_PUBLIC_KEY/);
  assert.doesNotMatch(
    workflow,
    /secrets: inherit|continue-on-error|passWithNoTests|upload[^\n]*raw/,
  );
  assert.match(workflow, /persist-credentials: false/);
  assert.match(workflow, /public\/receipt\.json/);
  assert.match(workflow, /public\/evidence\.json/);
  assert.match(workflow, /if-no-files-found: error/);
  assert.doesNotMatch(workflow, /path:.*\*|path:.*raw\//);
});

// Final connected acceptance is an explicit opt-in for manual dispatch and the
// release call, and always on for the nightly schedule (whose run has no inputs).
const CONNECTED_EXPRESSION =
  "inputs\\.run_runtime_acceptance == true \\|\\| github\\.event_name == 'schedule'";

test('final connected Full Suite is an explicit opt-in (always on nightly) with all receipt outputs required', () => {
  const suite = readWorkflow('full-suite.yml');
  assert.equal((suite.match(/run_runtime_acceptance:/g) ?? []).length, 3);
  assert.equal((suite.match(/default: false/g) ?? []).length, 2);
  assert.match(
    jobBlock(suite, 'e2e', 'full-suite.yml'),
    new RegExp(
      `run_runtime_acceptance: \\$\\{\\{ ${CONNECTED_EXPRESSION} \\}\\}`,
    ),
  );
  const visual = jobBlock(suite, 'visual-connected', 'full-suite.yml');
  assert.match(visual, new RegExp(`if: ${CONNECTED_EXPRESSION}\n`));
  assert.match(
    visual,
    /uses: \.\/\.github\/workflows\/visual-code-isolation\.yml/,
  );
  assert.match(visual, /run_connected: true/);
  assert.doesNotMatch(visual, /secrets: inherit/);
  const gate = jobBlock(suite, 'runtime-acceptance-gate', 'full-suite.yml');
  assert.match(
    gate,
    new RegExp(`if: always\\(\\) && \\(${CONNECTED_EXPRESSION}\\)`),
  );
  assert.match(gate, /needs: \[ci, build-verify, e2e, visual-connected\]/);
  for (const output of [
    'runtime_acceptance_result',
    'isolation_acceptance_result',
    'connected_acceptance_result',
  ])
    assert.ok(gate.includes(output));
  for (const status of [
    'CI_RESULT',
    'BUILD_RESULT',
    'E2E_RESULT',
    'VISUAL_RESULT',
  ])
    assert.ok(gate.includes(`test "$${status}" = success`));
  for (const receipt of [
    'RUNTIME_RECEIPT',
    'ISOLATION_RECEIPT',
    'VISUAL_RECEIPT',
  ])
    assert.ok(gate.includes(`test "$${receipt}" = passed`));
});

test('serial runtime acceptance preserves ordinary E2E routing and requires receipt plus upload', () => {
  const workflow = readWorkflow('e2e.yml');
  const dispatch = workflow
    .split('  workflow_dispatch:\n')[1]
    .split('  workflow_call:\n')[0];
  assert.doesNotMatch(dispatch, /run_runtime_acceptance/);
  const runtime = jobBlock(workflow, 'runtime-acceptance', 'e2e.yml');
  assert.match(runtime, /inputs\.run_runtime_acceptance == true/);
  assert.match(runtime, /timeout-minutes: 60/);
  assert.match(runtime, /TURBO_TOKEN: ''/);
  assert.doesNotMatch(workflow, /RUNTIME_ACCEPTANCE_OWNER_CONTRACT/);
  const services = parseYaml(workflow).jobs['runtime-acceptance'].services;
  assert.equal(services.postgres.image, 'pgvector/pgvector:pg17');
  assert.equal(services.redis.image, 'redis:7');
  assert.ok(
    runtime.indexOf('Anchor acceptance job deadline') <
      runtime.indexOf('actions/checkout@'),
  );
  assert.ok(
    runtime.indexOf('Validate final prerequisites') <
      runtime.indexOf('Setup Bun environment'),
  );
  assert.match(
    runtime,
    /steps\.seal\.outputs\.result == 'passed' && steps\.upload\.outcome == 'success'/,
  );
  assert.match(runtime, /ref: \$\{\{ github\.sha \}\}/);
  assert.match(runtime, /persist-credentials: false/);
  assert.doesNotMatch(
    runtime,
    /secrets: inherit|continue-on-error|passWithNoTests/,
  );
  const gate = jobBlock(workflow, 'e2e-gate', 'e2e.yml');
  assert.match(
    gate,
    /needs: \[e2e-route-coverage, e2e-frontend, e2e-api, runtime-acceptance, context-embedding-acceptance\]/,
  );
  assert.ok(gate.includes('needs.runtime-acceptance.outputs.result'));
  assert.match(gate, /"\$\{RUNTIME_ACCEPTANCE_RESULT\}" = skipped/);
});

test('final visual proof uses separate bounded isolation and connected jobs with plaintext uploads', () => {
  const workflow = readWorkflow('visual-code-isolation.yml');
  const isolation = jobBlock(
    workflow,
    'isolation',
    'visual-code-isolation.yml',
  );
  const connected = jobBlock(
    workflow,
    'connected',
    'visual-code-isolation.yml',
  );
  assert.match(isolation, /timeout-minutes: 25/);
  assert.match(connected, /timeout-minutes: 105/);
  const diagnostic = readWorkflow('_dataset-acceptance.yml');
  for (const field of ['USER', 'PASSWORD']) {
    const expected = diagnostic.match(
      new RegExp(`^ {6}RUNTIME_ACCEPTANCE_POSTGRES_${field}: (.+)$`, 'm'),
    )?.[1];
    assert.ok(expected);
    for (const block of [isolation, connected]) {
      const value = block.match(
        new RegExp(`^ {6}RUNTIME_ACCEPTANCE_POSTGRES_${field}: (.+)$`, 'm'),
      )?.[1];
      assert.equal(value, expected);
      if (field === 'USER') assert.equal(value, 'genfeed');
    }
  }

  assert.match(connected, /if: inputs\.run_connected == true/);
  assert.match(connected, /needs: \[isolation\]/);
  assert.doesNotMatch(connected, /node --test|isolation-acceptance\.mjs/);
  assert.match(
    isolation,
    /if: inputs\.run_connected != true[\s\S]*node --test scripts\/visual-code\/\*\.test\.mjs/,
  );
  assert.match(
    isolation,
    /if: always\(\) && inputs\.run_connected != true[\s\S]*path: visual-code-artifacts\//,
  );
  for (const [group, block, budget] of [
    ['visual-isolation', isolation, 300],
    ['visual-connected', connected, 720],
  ]) {
    assert.ok(
      block.indexOf('Anchor acceptance job deadline') <
        block.indexOf('actions/checkout@'),
    );
    assert.ok(
      block.indexOf('Validate final prerequisites') <
        block.indexOf('Install verified final gVisor runtime'),
    );
    assert.ok(block.includes(`--group ${group}`));
    assert.ok(
      block.includes(`${budget}000 + RUNTIME_ACCEPTANCE_JOB_STARTED_MS`),
    );
    assert.match(block, /sha512sum -c gvisor\.tar\.zstd\.sha512/);
    assert.match(
      block,
      /sudo "\$\(command -v node\)" "\$GITHUB_WORKSPACE\/scripts\/ci\/install-visual-runtime-deps\.mjs"/,
    );
    assert.doesNotMatch(block, /sudo apt-get (update|install)/);
    assert.match(block, /genfeed-visual-code:4\.0\.530/);
    assert.match(
      block,
      /steps\.seal\.outputs\.result == 'passed' && steps\.upload\.outcome == 'success'/,
    );
    assert.match(block, /public\/receipt\.json/);
    assert.match(block, /public\/evidence\.json/);
    assert.match(block, /if-no-files-found: error/);
    assert.doesNotMatch(block, /secrets: inherit|continue-on-error/);
  }
  const budget = connected.slice(
    connected.indexOf('- name: Require remaining shared setup budget'),
    connected.indexOf('- name: Restore actual connected ffmpeg'),
  );
  assert.match(budget, /id: connected-setup-budget\n {8}shell: bash/);
  assert.match(
    budget,
    /remaining_ms=\$\(\(RUNTIME_ACCEPTANCE_JOB_STARTED_MS \+ 720000 - \$\(date \+%s%3N\)\)\)/,
  );
  assert.match(budget, /remaining_minutes=\$\(\(remaining_ms \/ 60000\)\)/);
  assert.match(budget, /test "\$remaining_ms" -ge 60000/);
  assert.match(budget, /test "\$remaining_minutes" -ge 1/);
  assert.match(
    budget,
    /echo "minutes=\$remaining_minutes" >> "\$GITHUB_OUTPUT"/,
  );
  assert.match(
    budget,
    /timeout-minutes: \$\{\{ fromJSON\(steps\.connected-setup-budget\.outputs\.minutes\) \}\}\n {8}uses: \.\/\.github\/actions\/setup-bun-env/,
  );
  assert.doesNotMatch(
    budget,
    /timeout-minutes: 12|ceil|max\(1|remaining_ms \+|RUNTIME_ACCEPTANCE_JOB_STARTED_MS=/,
  );
  const afterSetup = connected.slice(
    connected.indexOf('- name: Restore actual connected ffmpeg'),
    connected.indexOf('- name: Run visual-connected acceptance'),
  );
  assert.match(
    afterSetup,
    /test "\$\(\(720000 \+ RUNTIME_ACCEPTANCE_JOB_STARTED_MS - \$\(date \+%s%3N\)\)\)" -gt 0/,
  );
  assert.match(connected, /FFMPEG_BIN=\/usr\/bin\/ffmpeg/);
  assert.match(workflow, /value: \$\{\{ jobs\.isolation\.outputs\.result \}\}/);
  assert.match(workflow, /value: \$\{\{ jobs\.connected\.outputs\.result \}\}/);
});

test('final Full Suite forwards full API discovery only with explicit runtime acceptance', () => {
  const suite = jobBlock(
    readWorkflow('full-suite.yml'),
    'e2e',
    'full-suite.yml',
  );
  assert.match(
    suite,
    new RegExp(`run_api_full: \\$\\{\\{ ${CONNECTED_EXPRESSION} \\}\\}`),
  );
  assert.match(
    suite,
    new RegExp(
      `run_runtime_acceptance: \\$\\{\\{ ${CONNECTED_EXPRESSION} \\}\\}`,
    ),
  );
  const inputDefaults = readWorkflow('full-suite.yml').matchAll(
    /run_runtime_acceptance:\n\s+description:[^\n]*\n\s+type: boolean\n\s+required: false\n\s+default: false/g,
  );
  assert.equal([...inputDefaults].length, 2);
  const e2e = readWorkflow('e2e.yml');
  assert.match(
    e2e,
    /run_api_full:\n\s+description:[^\n]*\n\s+type: boolean\n\s+required: false\n\s+default: false/,
  );
  assert.doesNotMatch(
    readWorkflow('pr-heavy-ci.yml'),
    /run_api_full: true|run_runtime_acceptance: true/,
  );
  const releaseSuite = jobBlock(
    readWorkflow('release.yml'),
    'verify-suite',
    'release.yml',
  );
  assert.match(releaseSuite, /^ {4}with:\n {6}run_runtime_acceptance: true$/m);
});

test('dedicated production agent and BRAND jobs preserve full-tier selection and immutable receipt gates', () => {
  const workflow = readWorkflow('e2e.yml'),
    suite = readWorkflow('full-suite.yml');
  // The job and the action that holds its suite, read as one.
  const full =
    jobBlock(workflow, 'e2e-api-full', 'e2e.yml') +
    readAction('run-api-e2e-full');
  assert.match(
    full,
    /\(github.event_name == 'schedule' && github.workflow == 'E2E Tests'\) \|\| inputs\.run_api_full == true/,
  );
  assert.doesNotMatch(full, /if: .*run_runtime_acceptance/);
  const delegated = [
    'test/integration/proactive-agent-production-turn.integration.spec.ts',
    'test/integration/branded-generation/branded-generation-receipts.integration.spec.ts',
  ];
  assert.equal((full.match(/--exclude /g) ?? []).length, 4);
  for (const file of [
    'test/integration/content-learning/content-learning-runtime.integration.spec.ts',
    'test/integration/content-learning/content-learning-publication-races.integration.spec.ts',
  ])
    assert.ok(full.includes(`--exclude ${file}`));
  assert.ok(
    !full.includes('if [ "$RUNTIME_ACCEPTANCE_PARTITION_MODE" = final ]; then'),
  );
  assert.ok(full.includes('process.env.RUNTIME_ACCEPTANCE_PARTITION_MODE'));
  const fullGate = jobBlock(workflow, 'e2e-api-full-gate', 'e2e.yml');
  assert.ok(
    fullGate.includes(
      'PARTITION_MODE: ${{ needs.e2e-api-full.outputs.partition_mode }}',
    ),
  );
  assert.ok(fullGate.includes('test "$PARTITION_MODE" = "$EXPECTED_MODE"'));
  assert.ok(
    fullGate.includes(
      'if [ "$PARTITION_MODE" = final ]; then\n            test "$SERIAL_RESULT" = success',
    ),
  );
  assert.ok(
    fullGate.includes('SERIAL_RESULT: ${{ needs.runtime-acceptance.result }}'),
  );

  const gateScript = fullGate
    .match(/ {8}run: \|\n((?: {10}.*\n)+)/)?.[1]
    .replace(/^ {10}/gm, '');
  assert.ok(gateScript);
  const gateEnv = {
    ...process.env,
    EXPECTED_MODE: 'final',
    PARTITION_MODE: 'final',
    FULL_RESULT: 'success',
    PARTITION: 'passed',
    AGENT_RESULT: 'success',
    AGENT_RECEIPT: 'passed',
    BRAND_RESULT: 'success',
    BRAND_RECEIPT: 'passed',
  };
  for (const serial of ['success', 'failure', 'skipped', 'cancelled', '']) {
    const result = spawnSync('bash', ['-c', gateScript], {
      encoding: 'utf8',
      timeout: 5000,
      env: { ...gateEnv, SERIAL_RESULT: serial },
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status === 0, serial === 'success');
  }
  const sharedResult = spawnSync('bash', ['-c', gateScript], {
    encoding: 'utf8',
    timeout: 5000,
    env: {
      ...gateEnv,
      EXPECTED_MODE: 'shared',
      PARTITION_MODE: 'shared',
      SERIAL_RESULT: 'skipped',
    },
  });
  assert.equal(sharedResult.error, undefined);
  assert.equal(sharedResult.status, 0);
  const wrongMode = spawnSync('bash', ['-c', gateScript], {
    encoding: 'utf8',
    timeout: 5000,
    env: { ...gateEnv, PARTITION_MODE: 'shared', SERIAL_RESULT: 'success' },
  });
  assert.equal(wrongMode.status === 0, false);
  for (const file of delegated) assert.ok(full.includes(`--exclude ${file}`));
  assert.ok(
    full.includes(
      'env -u PROACTIVE_AGENT_PRODUCTION_TURN_EXCLUSIVE_DB -u BRANDED_GENERATION_TEST_DATABASE_URL',
    ),
  );
  assert.ok(
    full.includes(
      'verifySharedApiFullPartition(process.cwd(), process.env.RUNTIME_ACCEPTANCE_PARTITION_MODE)',
    ),
  );
  assert.ok(
    full.indexOf('Check exact shared full partition') >
      full.indexOf('Run API E2E full tier'),
  );
  assert.match(
    full,
    /partition: \$\{\{ steps\.partition\.outputs\.partition \}\}/,
  );
  const diagnostic = readWorkflow('_dataset-acceptance.yml');
  for (const [job, group, minutes, redis] of [
    ['agent-production-acceptance', 'agent-production', 20, true],
    ['brand-acceptance', 'brand-acceptance', 30, false],
  ]) {
    assert.equal(workflow.split(`  ${job}:\n`).length, 2);
    const block =
      jobBlock(workflow, job, 'e2e.yml') +
      (redis ? readAction('run-agent-production-acceptance') : '');
    assert.match(
      block,
      /if: .*inputs\.run_api_full == true \|\| inputs\.run_runtime_acceptance == true/,
    );
    assert.ok(block.includes(`timeout-minutes: ${minutes}`));
    assert.ok(block.includes(`--group ${group}`));
    assert.ok(
      block.indexOf('Anchor acceptance job deadline') <
        block.indexOf('actions/checkout@'),
    );
    assert.ok(
      block.indexOf('Setup preflight Node.js 26.x') <
        block.indexOf('Validate final prerequisites'),
    );
    assert.ok(
      block.indexOf('Validate final prerequisites') <
        block.indexOf('Setup Bun environment'),
    );
    const services = parseYaml(workflow).jobs[job].services;
    assert.equal(services.postgres.image, 'pgvector/pgvector:pg17');
    assert.equal(services.redis?.image === 'redis:7', redis);
    assert.equal(block.includes('RUNTIME_ACCEPTANCE_REDIS_ID:'), redis);
    const budget = redis ? 'agent-setup-budget' : 'brand-setup-budget';
    assert.ok(
      block.includes(
        `timeout-minutes: \${{ fromJSON(steps.${budget}.outputs.minutes) }}`,
      ),
    );
    assert.ok(
      block.includes(
        'RUNTIME_ACCEPTANCE_JOB_STARTED_MS + 300000 - $(date +%s%3N)',
      ),
    );
    assert.match(block, /test "\$remaining_ms" -ge 60000/);
    assert.match(
      block,
      /test "\$\(\(300000 \+ RUNTIME_ACCEPTANCE_JOB_STARTED_MS - \$\(date \+%s%3N\)\)\)" -gt 0/,
    );
    for (const field of ['USER', 'PASSWORD']) {
      const expected = diagnostic.match(
        new RegExp(`^ {6}RUNTIME_ACCEPTANCE_POSTGRES_${field}: (.+)$`, 'm'),
      )?.[1];
      const value = block.match(
        new RegExp(`^ {6}RUNTIME_ACCEPTANCE_POSTGRES_${field}: (.+)$`, 'm'),
      )?.[1];
      const serviceValue = services.postgres.env[`POSTGRES_${field}`];
      assert.ok(value);
      assert.equal(value, expected);
      assert.equal(value, serviceValue);
      if (field === 'USER') assert.equal(value, 'genfeed');
    }
    assert.match(block, /TURBO_TOKEN: ''/);
    assert.match(block, /persist-credentials: false/);
    assert.match(
      block,
      /steps\.seal\.outputs\.result == 'passed' && steps\.upload\.outcome == 'success'/,
    );
    assert.match(block, /public\/receipt\.json/);
    assert.match(block, /public\/evidence\.json/);
    assert.match(block, /if-no-files-found: error/);
    assert.doesNotMatch(
      block,
      /continue-on-error|secrets: inherit|PROACTIVE_AGENT_PRODUCTION_TURN_EXCLUSIVE_DB:|BRANDED_GENERATION_TEST_DATABASE_URL:/,
    );
  }
  const gate = jobBlock(workflow, 'e2e-api-full-gate', 'e2e.yml');
  assert.match(gate, /if: \$\{\{ always\(\) && .*inputs\.run_api_full == true/);
  assert.doesNotMatch(gate, /if: .*run_runtime_acceptance/);
  assert.match(
    gate,
    /needs: \[e2e-api-full, agent-production-acceptance, brand-acceptance, runtime-acceptance\]/,
  );
  for (const field of ['FULL_RESULT', 'AGENT_RESULT', 'BRAND_RESULT'])
    assert.ok(gate.includes(`test "$${field}" = success`));
  for (const field of ['PARTITION', 'AGENT_RECEIPT', 'BRAND_RECEIPT'])
    assert.ok(gate.includes(`test "$${field}" = passed`));
  for (const output of ['agent_production_result', 'brand_acceptance_result']) {
    assert.ok(workflow.includes(output));
    assert.ok(suite.includes(`needs.e2e.outputs.${output}`));
  }
  const final = jobBlock(suite, 'runtime-acceptance-gate', 'full-suite.yml');
  for (const field of ['AGENT_RECEIPT', 'BRAND_RECEIPT'])
    assert.ok(final.includes(`test "$${field}" = passed`));
  for (const job of ['nightly-failure-report', 'nightly-recovery-report']) {
    const block = jobBlock(workflow, job, 'e2e.yml');
    for (const dependency of [
      'agent-production-acceptance',
      'brand-acceptance',
      'e2e-api-full-gate',
    ])
      assert.ok(block.includes(dependency));
  }
  for (const [display, job] of [
    ['Proactive Production Turn Acceptance', 'agent-production-acceptance'],
    ['BRAND Receipt and Relocation Acceptance', 'brand-acceptance'],
    ['API E2E Full Gate', 'e2e-api-full'],
  ])
    assert.ok(workflow.includes(`if (name === '${display}') return '${job}';`));
});

function e2eExpression(expression, context) {
  return runInNewContext(
    expression.replace(/needs\.([\w-]+)/g, 'needs["$1"]'),
    {
      ...context,
      always: () => true,
      cancelled: () => false,
    },
  );
}

function diagnosticContext(
  event,
  workflow,
  diagnostic,
  full = true,
  runtime = false,
) {
  return {
    github: { event_name: event, workflow, ref: 'refs/heads/master' },
    inputs: {
      acceptance_diagnostic: diagnostic,
      run_api_full: full,
      run_runtime_acceptance: runtime,
    },
    vars: { E2E_AUTHED_ENABLED: 'true' },
    steps: {
      seal: { outputs: { result: 'passed' } },
      upload: { outcome: 'success' },
    },
    needs: {
      'e2e-gate': { result: 'success' },
      'e2e-frontend-authed': { result: 'success' },
      'e2e-api-full': { result: 'success' },
      'e2e-isolated-publish': { result: 'success' },
      'agent-production-acceptance': { result: 'success' },
      'brand-acceptance': { result: 'success' },
      'e2e-api-full-gate': { result: 'success' },
    },
  };
}

function e2eJobCondition(workflow, job) {
  const block = jobBlock(workflow, job, 'e2e.yml');
  const expression = block.match(/^ {4}if: \$\{\{ (.+) \}\}$/m)?.[1];
  assert.ok(expression, `${job} must explicitly guard diagnostic routing`);
  return expression;
}

test('dispatch diagnostics select exactly one acceptance job without exporting release evidence', () => {
  const workflow = readWorkflow('e2e.yml');
  const jobs = [
    'e2e-route-coverage',
    'e2e-api',
    'e2e-api-full',
    'e2e-isolated-publish',
    'e2e-frontend',
    'e2e-merge-reports',
    'runtime-acceptance',
    'agent-production-acceptance',
    'brand-acceptance',
    'e2e-api-full-gate',
    'e2e-gate',
    'e2e-frontend-authed',
  ];
  for (const [diagnostic, selected] of [
    ['final', 'runtime-acceptance'],
    ['brand-acceptance', 'brand-acceptance'],
  ]) {
    const context = diagnosticContext(
      'workflow_dispatch',
      'E2E Tests',
      diagnostic,
    );
    assert.deepEqual(
      jobs.filter((job) =>
        e2eExpression(e2eJobCondition(workflow, job), context),
      ),
      [selected],
      `${diagnostic} must override the default run_api_full=true`,
    );
    for (const job of ['runtime-acceptance', 'brand-acceptance']) {
      const block = jobBlock(workflow, job, 'e2e.yml');
      const complete = block.split('        id: complete\n')[1];
      const condition = complete.match(/^ {8}if: \$\{\{ (.+) \}\}$/m)?.[1];
      assert.ok(condition);
      assert.equal(e2eExpression(condition, context), false);
      assert.equal(
        e2eExpression(
          condition,
          diagnosticContext('workflow_dispatch', 'E2E Tests', 'none'),
        ),
        true,
      );
      assert.match(block, /CONTROL_SHA: \$\{\{ github\.sha \}\}/);
      assert.match(block, /CANDIDATE_SHA: \$\{\{ github\.sha \}\}/);
      assert.doesNotMatch(block, /RUNTIME_ACCEPTANCE_PUBLIC_KEY/);
      assert.match(
        block,
        /seal --repo "\$ACCEPTANCE_REPO" --state "\$ACCEPTANCE_STATE" --candidate-sha "\$CANDIDATE_SHA" --control-sha "\$CONTROL_SHA"/,
      );
      const state = job === 'runtime-acceptance' ? 'runtime-acceptance' : job;
      assert.ok(block.includes(`/${state}/public/receipt.json`));
      assert.ok(block.includes(`/${state}/public/evidence.json`));
      assert.doesNotMatch(block, /path:.*private|continue-on-error/);
    }
    for (const job of ['nightly-failure-report', 'nightly-recovery-report']) {
      const block = jobBlock(workflow, job, 'e2e.yml');
      const condition = block.match(/^ {4}if: >-\n((?: {6}.*\n)+)/m)?.[1];
      assert.ok(condition);
      assert.equal(e2eExpression(condition, context), false);
    }
  }
});

test('learning runtime scheduled reporter and recovery partition every source result', () => {
  const workflow = readWorkflow('learning-runtime.yml');
  const reporter = jobBlock(
    workflow,
    'nightly-failure-report',
    'learning-runtime.yml',
  );
  const recovery = jobBlock(
    workflow,
    'nightly-recovery-report',
    'learning-runtime.yml',
  );
  const conditions = [reporter, recovery].map((block) => {
    const condition = block.match(/^ {4}if: >-\n((?: {6}.*\n)+)/m)?.[1];
    assert.ok(condition);
    assert.match(condition, /^\s*!cancelled\(\)/);
    return condition;
  });

  for (const event of ['schedule', 'workflow_dispatch']) {
    for (const result of ['success', 'failure', 'cancelled', 'skipped']) {
      const context = {
        github: { event_name: event },
        needs: { 'learning-runtime': { result } },
      };
      const [reports, recovers] = conditions.map((condition) =>
        e2eExpression(condition, context),
      );
      assert.equal(
        reports,
        event === 'schedule' && ['failure', 'cancelled'].includes(result),
      );
      assert.equal(recovers, event === 'schedule' && result === 'success');
      assert.equal(reports && recovers, false);
    }
  }

  for (const block of [reporter, recovery]) {
    assert.match(block, /needs: \[learning-runtime\]/);
    assert.match(
      block,
      /group: nightly-learning-runtime-failure-reporter\n {6}cancel-in-progress: false/,
    );
  }
  assert.match(
    recovery,
    /permissions:\n {6}contents: read\n {6}issues: write\n {4}steps:/,
  );
  assert.match(recovery, /github-token: \$\{\{ github\.token \}\}/);
  assert.match(recovery, /persist-credentials: false/);
  assert.match(recovery, /scripts\/ci\/scheduled-failure-tracker\.mjs/);
  assert.match(recovery, /await recordScheduledWorkflowGreen\(\{\s*github,/);
  assert.doesNotMatch(
    recovery,
    /actions: read|secrets\.|reporter-token|continue-on-error|catch\s*\(/,
  );
  assert.deepEqual(
    [...workflow.matchAll(/workflowIdentity: '([^']+)'/g)].map(
      (match) => match[1],
    ),
    [
      '.github/workflows/learning-runtime.yml',
      '.github/workflows/learning-runtime.yml',
    ],
  );
  assert.equal(RECOVERY_GREEN_THRESHOLD, 3);
});

test('normal E2E defaults and callers retain every original selection predicate', () => {
  const workflow = readWorkflow('e2e.yml');
  const original = {
    'e2e-route-coverage': () => true,
    'e2e-api': () => true,
    'e2e-frontend': () => true,
    'e2e-merge-reports': () => true,
    'e2e-gate': () => true,
    'runtime-acceptance': (c) => c.inputs.run_runtime_acceptance === true,
    'e2e-frontend-authed': (c) => c.vars.E2E_AUTHED_ENABLED === 'true',
    'e2e-isolated-publish': (c) =>
      (c.github.event_name === 'schedule' &&
        c.github.workflow === 'E2E Tests') ||
      c.github.event_name === 'workflow_dispatch',
    'e2e-api-full': (c) =>
      (c.github.event_name === 'schedule' &&
        c.github.workflow === 'E2E Tests') ||
      c.inputs.run_api_full === true,
  };
  original['e2e-api-full-gate'] = original['e2e-api-full'];
  original['agent-production-acceptance'] = (c) =>
    original['e2e-api-full'](c) || c.inputs.run_runtime_acceptance === true;
  original['brand-acceptance'] = original['agent-production-acceptance'];
  const cases = [
    ['workflow_dispatch', 'E2E Tests', undefined, true, false],
    ['workflow_dispatch', 'E2E Tests', 'none', true, false],
    ['workflow_dispatch', 'E2E Tests', 'unknown', true, false],
    ['workflow_dispatch', 'E2E Tests', 'none', false, false],
    ['schedule', 'E2E Tests', undefined, false, false],
    ['workflow_call', 'Full Suite', undefined, true, true],
    ['workflow_dispatch', 'Full Suite', 'final', true, true],
    ['schedule', 'Full Suite', 'brand-acceptance', false, false],
  ];
  for (const row of cases) {
    const context = diagnosticContext(...row);
    for (const [job, expected] of Object.entries(original)) {
      assert.equal(
        e2eExpression(e2eJobCondition(workflow, job), context),
        expected(context),
        `${row.join('/')} ${job}`,
      );
    }
  }
});

test('diagnostic inputs stay dispatch-only and isolate concurrency from ordinary E2E', () => {
  const workflow = readWorkflow('e2e.yml');
  const dispatch = workflow
    .split('  workflow_dispatch:\n')[1]
    .split('  workflow_call:\n')[0];
  assert.match(
    dispatch,
    /acceptance_diagnostic:[\s\S]*type: choice[\s\S]*default: none[\s\S]*options: \[none, final, brand-acceptance\]/,
  );
  assert.doesNotMatch(
    workflow.split('  workflow_call:\n')[1].split('  schedule:\n')[0],
    /acceptance_diagnostic/,
  );
  assert.doesNotMatch(readWorkflow('full-suite.yml'), /acceptance_diagnostic/);
  const group = topLevelConcurrencyBlock(workflow, 'e2e.yml').match(
    /^ {2}group: (.+)$/m,
  )?.[1];
  assert.ok(group);
  const render = (context) =>
    group.replace(/\$\{\{ (.+?) \}\}/g, (_match, expression) =>
      e2eExpression(expression, context),
    );
  const normal = render(
    diagnosticContext('workflow_dispatch', 'E2E Tests', 'none'),
  );
  assert.equal(
    render(diagnosticContext('workflow_dispatch', 'E2E Tests', undefined)),
    normal,
  );
  const final = render(
    diagnosticContext('workflow_dispatch', 'E2E Tests', 'final'),
  );
  const brand = render(
    diagnosticContext('workflow_dispatch', 'E2E Tests', 'brand-acceptance'),
  );
  assert.equal(new Set([normal, final, brand]).size, 3);
  assert.ok(normal.endsWith('-none'));
  assert.ok(final.endsWith('-final'));
  assert.ok(brand.endsWith('-brand-acceptance'));
});

test('runtime acceptance workflows upload plaintext evidence without a public key variable', () => {
  for (const fileName of [
    'e2e.yml',
    '_dataset-acceptance.yml',
    'visual-code-isolation.yml',
  ]) {
    const workflow = readWorkflow(fileName);
    assert.doesNotMatch(workflow, /RUNTIME_ACCEPTANCE_PUBLIC_KEY/, fileName);
    assert.doesNotMatch(workflow, /evidence\.encrypted\.json/, fileName);
    assert.match(workflow, /public\/evidence\.json/, fileName);
  }
});

test('MCP real transport job is planned, required and publishes only its sanitized receipt', () => {
  const workflow = readWorkflow('_ci-validation.yml');
  const runtime = jobBlock(workflow, 'mcp-auth-runtime', 'ci.yml');
  const gate = jobBlock(workflow, 'tests-gate', 'ci.yml');
  assert.match(runtime, /kind: mcp-auth-runtime/);
  assert.doesNotMatch(runtime, /needs\./);
  assert.match(runtime, /timeout-minutes: 20/);
  assert.match(runtime, /--case-family brand-access/);
  assert.match(runtime, /--filter=@genfeedai\/api --filter=@genfeedai\/mcp/);
  assert.match(runtime, /always\(\) && steps\.start\.outputs\.run == 'true'/);
  assert.match(runtime, /path:.*report\.json/);
  assert.match(runtime, /if-no-files-found: error/);
  assert.match(runtime, /retention-days: 7/);
  assert.doesNotMatch(runtime, /secrets\.|id-token|\.private\.log/);
  assert.match(gate, /- mcp-auth-runtime/);
  assert.match(gate, /PLAN_MCP_AUTH_RUNTIME:/);
  assert.match(gate, /MCP_AUTH_RUNTIME_RESULT:/);
});

test('link routing preserves ready direct PRs across fork trust and heavy callers', () => {
  const root = parseYaml(readWorkflow('ci.yml'));
  const ci = parseYaml(readWorkflow('_ci-frontend.yml'));
  const core = parseYaml(readWorkflow('_ci-validation.yml'));
  const manual = parseYaml(readWorkflow('link-check.yml'));
  assert.deepEqual(Object.keys(manual.on), ['workflow_dispatch']);
  assert.equal(manual.name, 'Link Check');
  assert.deepEqual(manual.concurrency, {
    group: '${{ github.workflow }}-${{ github.ref }}',
    'cancel-in-progress': true,
  });
  assert.deepEqual(root.on.pull_request, {
    branches: ['master'],
    types: ['opened', 'synchronize', 'reopened', 'ready_for_review'],
  });
  const detector = ci.jobs['link-check-detect'];
  assert.ok(detector, 'direct CI must own Link Check routing');
  assert.equal(detector.needs, undefined);
  for (const event of [
    'pull_request',
    'push',
    'workflow_dispatch',
    'merge_group',
  ]) {
    for (const draft of [false, true]) {
      for (const fork of [false, true]) {
        for (const heavy of [undefined, false, true]) {
          for (const association of ['MEMBER', 'CONTRIBUTOR', 'NONE']) {
            for (const labels of [[], [{ name: 'full-suite' }]]) {
              const github = {
                event_name: event,
                event: {
                  pull_request: {
                    draft,
                    author_association: association,
                    labels,
                    head: { repo: { fork } },
                  },
                },
              };
              assert.equal(
                runInNewContext(
                  detector.steps.find((step) => step.id === 'scope').if,
                  {
                    github,
                    inputs: { run_heavy_tests: heavy },
                  },
                ),
                event === 'pull_request' && !draft && heavy !== true,
              );
              assert.equal(
                runInNewContext(manual.jobs.detect.if, { github }),
                event !== 'pull_request' || !draft,
              );
            }
          }
        }
      }
    }
  }
  for (const [workflow, detectorId] of [
    [ci, 'link-check-detect'],
    [manual, 'detect'],
  ]) {
    for (const [id, name, timeout] of [
      [detectorId, 'Detect Link-Check Scope', 3],
      ['website-links', 'Website Links + Orphans + SEO', 20],
      ['docs-links', 'Docs + Markdown Dead Links', 10],
    ]) {
      const job = workflow.jobs[id];
      assert.ok(job, id);
      assert.equal(job.name, name);
      assert.equal(job['runs-on'], 'ubuntu-latest');
      assert.equal(job['timeout-minutes'], timeout);
      assert.deepEqual(job.permissions, { contents: 'read' });
      assert.equal(job.uses, undefined);
      assert.deepEqual(
        {
          ...job.steps.find((step) =>
            step.uses?.startsWith('actions/checkout@'),
          ),
          if: undefined,
        },
        {
          uses: 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
          if: undefined,
          with: { 'fetch-depth': 0, 'persist-credentials': false },
        },
      );
      if (id === detectorId) continue;
      assert.equal(job.needs, detectorId);
      const scope = id === 'website-links' ? 'website' : 'docs';
      assert.equal(job.if, `needs.${detectorId}.outputs.${scope} == 'true'`);
      for (const result of ['success', 'failure', 'cancelled', 'skipped']) {
        for (const value of ['true', 'false', '']) {
          // GitHub implicitly requires successful needs when no status function is present.
          const runnable = runInNewContext(
            `success() && (${job.if.replaceAll('needs.link-check-detect', 'needs["link-check-detect"]')})`,
            {
              success: () => result === 'success',
              needs: { [detectorId]: { result, outputs: { [scope]: value } } },
            },
          );
          assert.equal(runnable, result === 'success' && value === 'true');
        }
      }
    }
  }
  assert.deepEqual(core.jobs['tests-gate'].needs, [
    'plan',
    'static-checks',
    'source-contracts',
    'spec-typecheck',
    'test-workspaces',
    'test-app',
    'test-api',
    'cloud-tenant-guard',
    'mcp-auth-runtime',
    'api-e2e-full',
    'agent-production-acceptance',
    'build',
  ]);
});

function evaluateCandidate(expression, context) {
  return runInNewContext(expression.replace(/^\$\{\{\s*|\s*\}\}$/g, ''), {
    always: () => true,
    cancelled: () => false,
    fromJSON: JSON.parse,
    contains: (values, value) => values.includes(value),
    ...context,
  });
}

test('combined entrypoint keeps required names static and decides applicability by trigger', () => {
  const root = parseYaml(readWorkflow('ci.yml'));
  const title = parseYaml(readWorkflow('pr-title.yml'));
  assert.deepEqual(Object.keys(root.on), [
    'pull_request',
    'merge_group',
    'workflow_call',
  ]);
  assert.deepEqual(root.on.pull_request, {
    branches: ['master'],
    types: ['opened', 'synchronize', 'reopened', 'ready_for_review'],
  });
  assert.deepEqual(root.on.merge_group, { types: ['checks_requested'] });
  assert.equal(root.on.workflow_call.inputs.called_workflow, undefined);
  assert.deepEqual(Object.keys(title.on), ['pull_request_target']);
  assert.deepEqual(title.on.pull_request_target, {
    types: ['opened', 'edited', 'synchronize', 'reopened'],
  });
  // GitHub cannot evaluate an expression for a skipped job and prints it raw,
  // and a skipped job reports success. Required leaves therefore carry a plain
  // name and no job-level routing: the triggers above decide when they exist.
  for (const [workflow, id, name] of [
    [title, 'conventional-title', 'PR Title'],
    [root, 'server-image', 'Build Server Image'],
    [root, 'tests-gate', 'Tests Gate'],
  ]) {
    assert.equal(workflow.jobs[id].name, name);
  }
  for (const workflow of [title, root])
    for (const job of Object.values(workflow.jobs))
      if (job.name !== undefined)
        assert.doesNotMatch(job.name, /\$\{\{/, 'job names must be static');
  assert.equal(title.jobs['conventional-title'].if, undefined);
  for (const id of ['core', 'frontend'])
    assert.equal(root.jobs[id].if, undefined);
  assert.equal(root.jobs['tests-gate'].if, 'always()');
  for (const event of [
    'pull_request',
    'merge_group',
    'push',
    'workflow_dispatch',
    'release',
  ])
    for (const action of ['opened', 'ready_for_review', 'labeled'])
      assert.equal(
        evaluateCandidate(root.jobs['server-image'].if, {
          github: { event_name: event, event: { action } },
        }),
        event === 'pull_request' && action !== 'labeled',
      );
});

test('combined workflow isolates metadata and image from source secrets and checkout', () => {
  const root = parseYaml(readWorkflow('ci.yml'));
  const core = parseYaml(readWorkflow('_ci-validation.yml'));
  const frontend = parseYaml(readWorkflow('_ci-frontend.yml'));
  const bundle = parseYaml(readWorkflow('_bundle-size.yml'));
  assert.deepEqual(root.permissions, {});
  assert.equal(root.env, undefined);
  assert.equal(root.concurrency, undefined);
  const schema = {
    TURBO_TOKEN: { required: false },
    GITLEAKS_LICENSE: { required: false },
    BETTER_AUTH_SECRET: { required: false },
  };
  assert.deepEqual(root.on.workflow_call.secrets, schema);
  assert.deepEqual(core.on.workflow_call.secrets, schema);
  assert.deepEqual(frontend.on.workflow_call.secrets, {
    TURBO_TOKEN: { required: false },
  });
  assert.deepEqual(bundle.on.workflow_call.secrets, {
    TURBO_TOKEN: { required: false },
  });
  for (const helper of [core, frontend]) {
    assert.deepEqual(helper.on.workflow_call.inputs.run_heavy_tests, {
      type: 'boolean',
      required: false,
      default: false,
    });
    assert.equal(helper.concurrency, undefined);
    assert.equal(helper.env.TURBO_TOKEN, '${{ secrets.TURBO_TOKEN }}');
    assert.equal(helper.env.TURBO_TEAM, '${{ vars.TURBO_TEAM }}');
    assert.equal(helper.env.TZ, 'UTC');
  }
  assert.deepEqual(root.jobs.core.secrets, {
    TURBO_TOKEN: '${{ secrets.TURBO_TOKEN }}',
    GITLEAKS_LICENSE: '${{ secrets.GITLEAKS_LICENSE }}',
    BETTER_AUTH_SECRET: '${{ secrets.BETTER_AUTH_SECRET }}',
  });
  for (const job of [root.jobs.frontend, frontend.jobs['bundle-size']]) {
    assert.deepEqual(job.secrets, {
      TURBO_TOKEN: '${{ secrets.TURBO_TOKEN }}',
    });
  }
  for (const job of [root.jobs.core, root.jobs.frontend]) {
    assert.deepEqual(job.with, {
      run_heavy_tests: '${{ inputs.run_heavy_tests == true }}',
    });
  }
  const titleWorkflow = parseYaml(readWorkflow('pr-title.yml'));
  const title = titleWorkflow.jobs['conventional-title'];
  assert.deepEqual(title.permissions, { 'pull-requests': 'read' });
  assert.equal(title.steps.length, 1);
  assert.equal(
    title.steps[0].uses,
    'amannn/action-semantic-pull-request@66e72920af32222769c386d81f89656ebcb6d6d5',
  );
  assert.deepEqual(title.steps[0].env, {
    GITHUB_TOKEN: '${{ secrets.GITHUB_TOKEN }}',
  });
  assert.equal(
    title.steps[0].with.types,
    'feat\nfix\ndocs\nrefactor\ntest\nchore\nbuild\nci\nperf\n',
  );
  for (const id of ['conventional-title', 'server-image', 'tests-gate']) {
    const job = id === 'conventional-title' ? title : root.jobs[id];
    assert.equal(job.secrets, undefined);
    assert.equal(job.env, undefined);
    assert.equal(job['continue-on-error'], undefined);
    const serialized = JSON.stringify(job);
    assert.doesNotMatch(
      serialized,
      /TURBO_TOKEN|TURBO_TEAM|GITLEAKS_LICENSE|BETTER_AUTH_SECRET|secrets: inherit/,
    );
    if (id === 'conventional-title')
      assert.doesNotMatch(serialized, /checkout|\.\/\.github/);
  }
  const bridge = root.jobs['tests-gate'];
  assert.deepEqual(bridge.permissions, { contents: 'read', actions: 'read' });
  assert.equal(bridge.needs, 'core');
  assert.equal(bridge['timeout-minutes'], 5);
  assert.equal(bridge.steps.at(-1).run, 'node scripts/ci/ci-job-verdict.mjs');
  assert.deepEqual(bridge.steps.at(-1).env, {
    GH_TOKEN: '${{ github.token }}',
    EXPECTED_EVENT: '${{ github.event_name }}',
    EXPECTED_WORKFLOW_REF: '${{ github.workflow_ref }}',
    EXPECTED_SOURCE_SHA: '${{ github.sha }}',
    EXPECTED_PR_NUMBER: '${{ github.event.pull_request.number }}',
    EXPECTED_PR_HEAD: '${{ github.event.pull_request.head.sha }}',
  });
  for (const [file, id] of [
    ['full-suite.yml', 'ci'],
    ['pr-heavy-ci.yml', 'full-suite'],
  ]) {
    assert.equal(
      parseYaml(readWorkflow(file)).jobs[id].permissions.actions,
      'read',
    );
  }
  assert.equal(root.jobs.frontend.needs, undefined);
  assert.equal(root.jobs.core.needs, undefined);
  assert.equal(root.jobs.frontend.permissions['pull-requests'], 'write');
  assert.equal(
    frontend.jobs['bundle-size'].permissions['pull-requests'],
    'write',
  );
});

test('frontend admission witness runs only the cheap false scope on inapplicable cases', () => {
  const detector = parseYaml(readWorkflow('_ci-frontend.yml')).jobs[
    'link-check-detect'
  ];
  assert.equal(detector.if, undefined);
  assert.equal(detector.needs, undefined);
  const [witness, checkout, scope] = detector.steps;
  assert.equal(witness.id, 'admission');
  assert.equal(witness.uses, undefined);
  assert.equal(witness.shell, 'bash');
  assert.equal(
    witness.run,
    'echo "website=false" >> "$GITHUB_OUTPUT"\necho "docs=false" >> "$GITHUB_OUTPUT"\n',
  );
  assert.equal(checkout.if, scope.if);
  for (const event of [
    'pull_request',
    'merge_group',
    'push',
    'workflow_dispatch',
    'release',
  ]) {
    for (const draft of [false, true]) {
      for (const heavy of [undefined, false, true]) {
        const context = {
          github: { event_name: event, event: { pull_request: { draft } } },
          inputs: { run_heavy_tests: heavy },
        };
        const applicable = event === 'pull_request' && !draft && heavy !== true;
        assert.equal(evaluateCandidate(witness.if, context), !applicable);
        assert.equal(evaluateCandidate(checkout.if, context), applicable);
        assert.equal(evaluateCandidate(scope.if, context), applicable);
      }
    }
  }
});

test('domain sequences preserve independent workload replacement and never cancel on metadata or ready image events', () => {
  const root = parseYaml(readWorkflow('ci.yml'));
  const title = parseYaml(readWorkflow('pr-title.yml'));
  const events = [
    ['pull_request', 'opened', false, 'master'],
    ['pull_request', 'synchronize', false, 'master'],
    ['pull_request', 'reopened', false, 'master'],
    ['pull_request', 'ready_for_review', false, 'master'],
    ['pull_request_target', 'opened', false, 'master'],
    ['pull_request_target', 'edited', false, 'master'],
    ['pull_request_target', 'synchronize', false, 'other'],
    ['pull_request', 'opened', false, 'other'],
    ['pull_request', 'ready_for_review', false, 'other'],
    ['pull_request', 'labeled', true, 'master'],
    ['workflow_dispatch', '', true, 'master'],
    ['release', '', true, 'master'],
  ];
  const domains = ['conventional-title', 'server-image', 'core', 'frontend'];
  // Applicability is decided by `on:` triggers, not job-level `if:`, so a
  // required leaf never exists as a skipped job.
  function isSelected(id, [event, action, called, base], values) {
    if (id === 'conventional-title')
      return (
        !called &&
        event === 'pull_request_target' &&
        title.on.pull_request_target.types.includes(action)
      );
    if (id === 'server-image')
      return evaluateCandidate(root.jobs[id].if, values);
    return (
      called ||
      (event === 'pull_request' &&
        base === 'master' &&
        root.on.pull_request.types.includes(action))
    );
  }
  function context([event, action, called, base], pr = 42) {
    return {
      github: {
        event_name: event,
        workflow: called ? 'PR Heavy CI' : 'CI',
        ref:
          called && event !== 'pull_request'
            ? 'refs/heads/master'
            : 'refs/pull/' + pr + '/merge',
        base_ref: base,
        event: { action, pull_request: { number: pr } },
      },
      inputs: { called_workflow: called },
    };
  }
  function group(expression, values) {
    return expression.replace(/\$\{\{(.*?)\}\}/g, (_, inner) =>
      String(evaluateCandidate(inner, values)),
    );
  }
  let sequences = 0;
  for (const first of events) {
    for (const second of events) {
      for (const third of events) {
        for (const sibling of [false, true]) {
          const actual = new Map();
          const independent = new Map();
          for (const [index, event] of [first, second, third].entries()) {
            const values = context(event, sibling && index === 1 ? 43 : 42);
            for (const id of domains) {
              const job =
                id === 'conventional-title' ? title.jobs[id] : root.jobs[id];
              if (!isSelected(id, event, values)) continue;
              const key = group(job.concurrency.group, values);
              const cancel =
                typeof job.concurrency['cancel-in-progress'] === 'boolean'
                  ? job.concurrency['cancel-in-progress']
                  : evaluateCandidate(
                      job.concurrency['cancel-in-progress'],
                      values,
                    );
              const domainKey = id + ':' + key;
              const before = actual.get(key) ?? {
                running: null,
                pending: null,
              };
              const baseline = independent.get(domainKey) ?? {
                running: null,
                pending: null,
              };
              function admit(state) {
                if (state.running === null || cancel)
                  return { running: index, pending: null };
                return { running: state.running, pending: index };
              }
              actual.set(key, admit(before));
              independent.set(domainKey, admit(baseline));
              assert.deepEqual(actual.get(key), independent.get(domainKey));
              if (id === 'conventional-title') assert.equal(cancel, false);
              if (id === 'core' || id === 'frontend')
                assert.equal(cancel, event[0] === 'pull_request');
              if (id === 'server-image') {
                assert.equal(cancel, true);
                assert.ok(
                  [
                    'opened',
                    'synchronize',
                    'reopened',
                    'ready_for_review',
                  ].includes(event[1]),
                );
              }
            }
          }
          assert.equal(
            actual.size,
            independent.size,
            'domains must never share a cancellation group',
          );
          sequences++;
        }
      }
    }
  }
  assert.equal(sequences, 3456);
});

const EARLY_TEST_JOBS = {
  'spec-typecheck': 'spec-typecheck',
  'test-workspaces': 'workspaces',
  'test-app': 'app',
  'test-api': 'api',
  'cloud-tenant-guard': 'cloud-tenant-guard',
  build: 'build',
  'mcp-auth-runtime': 'mcp-auth-runtime',
};

test('test jobs start with the run and read the plan the Plan job publishes (#10272)', () => {
  // None of these may wait on Plan: that wait was a median 2.1 minutes in front
  // of every test. Each repeats the trust gate through the start action, skips
  // its install when the planner cannot give it work, and reads the plan from
  // the artifact the Plan job writes.
  const jobs = parseYaml(readWorkflow('_ci-validation.yml')).jobs;
  const plan = jobs.plan;

  for (const [jobId, kind] of Object.entries(EARLY_TEST_JOBS)) {
    const job = jobs[jobId];
    assert.equal(job.needs, undefined, `${jobId} must not wait for plan`);
    assert.equal(job.if, plan.if, `${jobId} skips drafts exactly as plan does`);
    assert.doesNotMatch(
      JSON.stringify(job),
      /needs\.plan/,
      `${jobId} must read the plan through the start action`,
    );

    const names = job.steps.map((entry) => entry.name ?? entry.uses);
    const startIndex = job.steps.findIndex((entry) => entry.id === 'start');
    assert.ok(
      names.findIndex((name) => name?.startsWith('actions/checkout')) <
        startIndex,
      `${jobId} checks out before the start action, a local action`,
    );
    const start = job.steps[startIndex];
    assert.equal(start.uses, './.github/actions/start-test-leg');
    assert.equal(start.with.kind, kind);
    assert.equal(start.with['run-heavy'], '${{ inputs.run_heavy_tests }}');
    // Downloading the plan artifact needs `actions: read`; the workflow's own
    // default does not grant it, and the download then fails with a 404.
    assert.deepEqual(
      job.permissions,
      { actions: 'read', contents: 'read', 'pull-requests': 'read' },
      `${jobId} reads the plan artifact`,
    );
    assert.ok(
      names.every((name) => !/setup-bun-env/.test(name ?? '')),
      `${jobId} installs through the start action, after its preflight`,
    );

    for (const step of job.steps.slice(startIndex + 1)) {
      assert.match(
        JSON.stringify(step),
        /steps\.start\.outputs\.(run|plan)|steps\.(?:api|app)-tests\.outcome/,
        `${jobId} step "${step.name}" must wait for the plan the start action reads`,
      );
    }
  }
});

test('the start action repeats the Plan trust gate, then skips, installs and reads the plan in order', () => {
  const action = parseYaml(
    readFileSync(
      path.join(
        REPOSITORY_ROOT,
        '.github',
        'actions',
        'start-test-leg',
        'action.yml',
      ),
      'utf8',
    ),
  );
  const plan = parseYaml(readWorkflow('_ci-validation.yml')).jobs.plan;
  const find = (steps, name) => steps.find((entry) => entry.name === name);

  assert.deepEqual(
    find(action.runs.steps, 'Check contributor trust'),
    {
      ...find(plan.steps, 'Check contributor trust'),
      id: 'trust',
    },
    'the start action trust gate must stay identical to the plan trust gate',
  );
  assert.deepEqual(
    action.runs.steps.map((entry) => entry.name),
    [
      'Check contributor trust',
      'Check this job can have work',
      'Setup Bun environment',
      'Read the plan',
    ],
    'untrusted code must not install, and an idle job must not install',
  );
  const [, preflight, install, read] = action.runs.steps;
  assert.equal(install.if, "steps.preflight.outputs.may_run == 'true'");
  assert.equal(read.if, "steps.preflight.outputs.may_run == 'true'");
  // The preflight's heavy signal is the Plan job's tier step, signal for signal.
  const tier = find(plan.steps, 'Resolve heavy test tier');
  assert.match(tier.env.RUN_HEAVY_INPUT, /inputs\.run_heavy_tests/);
  assert.match(tier.env.FULL_SUITE_LABEL, /'full-suite'/);
  assert.match(
    tier.env.EXTERNAL_CONTRIBUTOR,
    /steps\.check\.outputs\.external/,
  );
  assert.match(tier.run, /merge_group/);
  const hint = preflight.env.HEAVY_HINT;
  assert.match(hint, /github\.event_name == 'merge_group'/);
  assert.match(hint, /inputs\.run-heavy == 'true'/);
  assert.match(
    hint,
    /contains\(github\.event\.pull_request\.labels\.\*\.name, 'full-suite'\)/,
  );
  assert.match(hint, /steps\.trust\.outputs\.external == 'true'/);
});

test('the Plan job publishes every output it declares, or a failure marker', () => {
  const plan = parseYaml(readWorkflow('_ci-validation.yml')).jobs.plan;
  const names = plan.steps.map((entry) => entry.name);

  assert.deepEqual(
    Object.keys(plan.outputs),
    PLAN_OUTPUT_NAMES,
    'a Plan output the early jobs cannot read would reach only the verdict',
  );
  const write = plan.steps.find((entry) =>
    entry.name?.startsWith('Write the plan for'),
  );
  const marker = plan.steps.find(
    (entry) => entry.name === 'Write the plan failure marker',
  );
  const upload = plan.steps.find((entry) => entry.name === 'Publish the plan');
  assert.equal(write.if, '${{ success() }}');
  assert.equal(marker.if, '${{ failure() }}');
  assert.match(marker.run, /\{"ok":false\}/);
  assert.equal(upload.if, '${{ !cancelled() }}');
  assert.equal(upload.with.name, 'test-plan-outputs-${{ github.run_attempt }}');
  assert.ok(
    names.indexOf(write.name) >
      names.indexOf('Select spec typecheck workspaces'),
    'the plan is published after the last step that decides part of it',
  );
  assert.equal(names.at(-1), upload.name, 'publishing is the last Plan step');
});

test('test job names stay the ones the release evidence expects', () => {
  const jobs = parseYaml(readWorkflow('_ci-validation.yml')).jobs;
  const app = jobs['test-app'].strategy.matrix;
  const api = jobs['test-api'].strategy.matrix;
  const workspaces = jobs['test-workspaces'].strategy.matrix.include;

  assert.deepEqual(app, { shard: [1, 2, 3, 4], total: [4] });
  assert.deepEqual(api, { shard: [1, 2, 3, 4, 5, 6, 7, 8], total: [8] });
  assert.deepEqual(
    workspaces.map((entry) => [entry.name, entry.slot]),
    [
      ['workspaces-1/4', '1'],
      ['workspaces-2/4', '2'],
      ['workspaces-3/4', '3'],
      ['workspaces-4/4', '4'],
      ['server', 'server'],
    ],
  );
  assert.equal(
    jobs['test-app'].name,
    'Test App (shard ${{ matrix.shard }}/${{ matrix.total }})',
  );
  assert.equal(
    jobs['test-api'].name,
    'Test API (shard ${{ matrix.shard }}/${{ matrix.total }})',
  );
  assert.equal(
    jobs['test-workspaces'].name,
    'Test Workspaces (${{ matrix.name }})',
  );
});

test('the verdict fails a planned test job that ended idle, and may read the run', () => {
  const core = parseYaml(readWorkflow('_ci-validation.yml')).jobs['tests-gate'];
  const names = core.steps.map((entry) => entry.name);
  const verify = core.steps.find(
    (entry) => entry.name === 'Verify every planned test job did its work',
  );

  assert.deepEqual(core.permissions, {
    actions: 'read',
    contents: 'read',
    'pull-requests': 'read',
  });
  assert.equal(verify.run, 'node scripts/ci/test-plan-handoff.mjs verify');
  assert.match(verify.if, /needs\.plan\.result == 'success'/);
  assert.match(verify.if, /steps\.supersession\.outputs\.superseded != 'true'/);
  assert.ok(
    names.indexOf(verify.name) <
      names.indexOf('Aggregate test and build results'),
  );
  assert.equal(
    parseYaml(readWorkflow('ci.yml')).jobs.core.permissions.actions,
    'read',
    'the called workflow can only read the Plan artifact if its caller allows it',
  );
});

const SERVER_SUITE_JOBS = [
  ['api-e2e-full', 'e2e-api-full', 'run-api-e2e-full'],
  [
    'agent-production-acceptance',
    'agent-production-acceptance',
    'run-agent-production-acceptance',
  ],
];

test('server pull requests run the same two suites as e2e.yml, beside the other checks', () => {
  const core = parseYaml(readWorkflow('_ci-validation.yml')).jobs;
  const e2e = parseYaml(readWorkflow('e2e.yml')).jobs;
  for (const [jobId, e2eJobId, action] of SERVER_SUITE_JOBS) {
    const job = core[jobId];
    const original = e2e[e2eJobId];
    const uses = `./.github/actions/${action}`;
    assert.equal(job.name, original.name);
    assert.equal(job.needs, undefined, `${jobId} must not wait for a check`);
    assert.deepEqual(job.services, original.services, jobId);
    assert.deepEqual(
      job.env,
      jobId === 'api-e2e-full'
        ? { ...original.env, RUNTIME_ACCEPTANCE_PARTITION_MODE: 'shared' }
        : original.env,
      jobId,
    );
    for (const owner of [job, original])
      assert.equal(owner.steps.filter((step) => step.uses === uses).length, 1);

    // The trust gate and the plan come first; read-only token, no secret.
    const startIndex = job.steps.findIndex((step) => step.id === 'start');
    assert.equal(startIndex, 1);
    const start = job.steps[startIndex];
    assert.equal(start.uses, './.github/actions/start-test-leg');
    assert.equal(start.with.kind, 'server-suites');
    for (const step of job.steps.slice(startIndex + 1))
      assert.equal(step.if, "steps.start.outputs.run == 'true'", step.name);
    assert.deepEqual(job.permissions, {
      actions: 'read',
      contents: 'read',
      'pull-requests': 'read',
    });
    assert.doesNotMatch(
      JSON.stringify(job) + readAction(action),
      /secrets\.|continue-on-error/,
    );
  }
  // The preflight compares the anchor with Node's clock moments later.
  const anchor = core['agent-production-acceptance'].steps.find(
    (step) => step.name === 'Anchor acceptance deadline',
  );
  assert.match(anchor.run, /JOB_STARTED_MS=\$\(node -p 'Date\.now\(\)'\)/);
  assert.equal(
    core['agent-production-acceptance'].steps.at(-1).run,
    'test "$RECEIPT" = passed',
  );
});

test('the server suites run on ready pull requests and merge groups, never in a calling suite', () => {
  const core = parseYaml(readWorkflow('_ci-validation.yml')).jobs;
  for (const [jobId] of SERVER_SUITE_JOBS)
    for (const event of [
      'pull_request',
      'merge_group',
      'push',
      'schedule',
      'workflow_dispatch',
      'release',
    ])
      for (const draft of [false, true])
        for (const action of ['opened', 'synchronize', 'labeled'])
          assert.equal(
            evaluateCandidate(core[jobId].if, {
              github: {
                event_name: event,
                event: { action, pull_request: { draft } },
              },
            }),
            event === 'merge_group' ||
              (event === 'pull_request' && !draft && action !== 'labeled'),
            `${jobId} ${event} ${action} draft=${draft}`,
          );
  // `labeled` tells the two pull request entrypoints apart, so neither may
  // start on the other's events.
  const types = (file) => parseYaml(readWorkflow(file)).on.pull_request.types;
  assert.deepEqual(types('pr-heavy-ci.yml'), ['labeled']);
  assert.ok(!types('ci.yml').includes('labeled'));
  const plan = core.plan.steps.find((step) => step.id === 'plan');
  assert.equal(
    plan.env.CALLED_SUITE,
    '${{ inputs.run_heavy_tests == true }}',
    'the plan must not call for jobs a calling suite skips',
  );
  assert.match(plan.run, /--called-suite "\$CALLED_SUITE"/);
});
