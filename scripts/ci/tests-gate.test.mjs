import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

import { createPrTestPlan } from './pr-test-plan.mjs';

import {
  createTestsGateJobs,
  evaluateTestsGate,
  readSupersession,
} from './tests-gate.mjs';

const ALL_SUCCESS_ENV = {
  PLAN_RESULT: 'success',
  PLAN_APP_TESTS: 'true',
  PLAN_API_TESTS: 'true',
  PLAN_WORKSPACE_TESTS: 'true',
  PLAN_SPEC_TYPECHECK: 'true',
  STATIC_CHECKS_RESULT: 'success',
  SOURCE_CONTRACTS_RESULT: 'success',
  SPEC_TYPECHECK_RESULT: 'success',
  TEST_WORKSPACES_RESULT: 'success',
  TEST_APP_RESULT: 'success',
  TEST_API_RESULT: 'success',
  CLOUD_TENANT_GUARD_RESULT: 'success',
  MCP_AUTH_RUNTIME_RESULT: 'success',
  PLAN_MCP_AUTH_RUNTIME: 'true',
  PLAN_SERVER_SUITES: 'true',
  API_E2E_FULL_RESULT: 'success',
  AGENT_PRODUCTION_ACCEPTANCE_RESULT: 'success',
  BUILD_RESULT: 'success',
};

function evaluate(env = {}) {
  const merged = { ...ALL_SUCCESS_ENV, ...env };
  return evaluateTestsGate(
    createTestsGateJobs(merged),
    readSupersession(merged),
  );
}

// What a pull request run looks like after a newer push cancelled it: the
// plan job never published outputs and every downstream job was cancelled.
const CANCELLED_RUN_ENV = {
  PLAN_RESULT: 'cancelled',
  PLAN_APP_TESTS: '',
  PLAN_API_TESTS: '',
  PLAN_WORKSPACE_TESTS: '',
  PLAN_SPEC_TYPECHECK: '',
  STATIC_CHECKS_RESULT: 'cancelled',
  SOURCE_CONTRACTS_RESULT: 'cancelled',
  SPEC_TYPECHECK_RESULT: 'cancelled',
  TEST_WORKSPACES_RESULT: 'cancelled',
  TEST_APP_RESULT: 'cancelled',
  TEST_API_RESULT: 'cancelled',
  CLOUD_TENANT_GUARD_RESULT: 'cancelled',
  MCP_AUTH_RUNTIME_RESULT: 'cancelled',
  PLAN_MCP_AUTH_RUNTIME: '',
  PLAN_SERVER_SUITES: '',
  API_E2E_FULL_RESULT: 'cancelled',
  AGENT_PRODUCTION_ACCEPTANCE_RESULT: 'cancelled',
  BUILD_RESULT: 'cancelled',
};

function runGateCli(env = {}) {
  const gatePath = fileURLToPath(new URL('./tests-gate.mjs', import.meta.url));

  return spawnSync(process.execPath, [gatePath], {
    env: { ...process.env, ...ALL_SUCCESS_ENV, ...env },
    encoding: 'utf8',
  });
}

function classificationOf(result, name) {
  return result.rows.find((row) => row.name === name)?.classification;
}

function workflowGate() {
  const workflow = readFileSync(
    new URL('../../.github/workflows/_ci-validation.yml', import.meta.url),
    'utf8',
  );
  const block = workflow.match(
    /^ {2}tests-gate:\n((?: {4}.*(?:\n|$)|\n)+)/m,
  )?.[1];
  assert.ok(block, 'CI must define the required aggregate gate');
  return block;
}

test('draft-to-ready on the same head never leaves a skipped required gate', () => {
  const gate = workflowGate();
  const expression = gate.match(
    /^ {4}if: >-\n {6}\$\{\{ ([\s\S]+?) \}\}/m,
  )?.[1];
  assert.ok(expression);

  // #6343: a skipped draft gate was still accepted at the ready head while
  // the replacement run's expensive validation was in progress.
  for (const draft of [true, false]) {
    assert.equal(
      runInNewContext(expression, {
        always: () => true,
        github: {
          event_name: 'pull_request',
          event: { pull_request: { draft } },
        },
      }),
      true,
      `Tests Gate must run instead of reporting skipped (draft=${draft})`,
    );
  }

  const firstStep = gate.split('    steps:\n')[1].split('\n      - ')[0];
  assert.match(firstStep, /name: Require a ready pull request/);
  assert.match(
    firstStep,
    /if: github\.event_name == 'pull_request' && github\.event\.pull_request\.draft/,
  );
  assert.doesNotMatch(firstStep, /checkout|setup-bun/);
  const script = firstStep
    .split('        run: |\n')[1]
    ?.split('\n')
    .map((line) => line.replace(/^ {10}/, ''))
    .join('\n');
  assert.ok(script);
  const refusal = spawnSync('bash', ['-e', '-c', script], {
    encoding: 'utf8',
  });
  assert.equal(refusal.status, 1, 'draft gate must refuse merge authorization');
  assert.match(refusal.stdout, /ready.*validation/i);

  // Once ready, only real completed validation can replace that failure.
  const unvalidated = runGateCli({
    ...CANCELLED_RUN_ENV,
    PLAN_RESULT: 'skipped',
  });
  assert.equal(unvalidated.status, 1);
  assert.equal(runGateCli().status, 0);
});

test('passes when applicable jobs succeed', () => {
  const result = evaluate();

  assert.equal(result.passed, true);
  assert.deepEqual(result.failures, []);
});

test('fails when an applicable upstream job fails', () => {
  const result = evaluate({ TEST_WORKSPACES_RESULT: 'failure' });

  assert.equal(result.passed, false);
  assert.deepEqual(result.failures, ['Workspace tests failure']);
});

test('accepts skipped jobs only when the plan marks them inapplicable', () => {
  const result = evaluate({
    PLAN_WORKSPACE_TESTS: 'false',
    TEST_WORKSPACES_RESULT: 'skipped',
    PLAN_APP_TESTS: 'false',
    TEST_APP_RESULT: 'skipped',
    PLAN_API_TESTS: 'false',
    TEST_API_RESULT: 'skipped',
    CLOUD_TENANT_GUARD_RESULT: 'skipped',
    PLAN_SPEC_TYPECHECK: 'false',
    SPEC_TYPECHECK_RESULT: 'skipped',
  });

  assert.equal(result.passed, true);
  for (const name of [
    'Workspace tests',
    'App tests',
    'API tests',
    'Cloud Tenant Guard Sweep',
    'Spec typecheck',
  ]) {
    assert.equal(classificationOf(result, name), 'not applicable');
  }
});

test('rejects a skipped job the plan marked applicable', () => {
  for (const [key, name] of [
    ['TEST_WORKSPACES_RESULT', 'Workspace tests'],
    ['TEST_APP_RESULT', 'App tests'],
    ['TEST_API_RESULT', 'API tests'],
    ['CLOUD_TENANT_GUARD_RESULT', 'Cloud Tenant Guard Sweep'],
    ['SPEC_TYPECHECK_RESULT', 'Spec typecheck'],
  ]) {
    const result = evaluate({ [key]: 'skipped' });

    assert.equal(result.passed, false);
    assert.deepEqual(result.failures, [`${name} was applicable but skipped`]);
  }
});

test('reports an otherwise passing run as passed', () => {
  const result = runGateCli();

  assert.equal(result.status, 0);
  assert.match(result.stdout, /All applicable test and build jobs passed\./);
});

test('fails closed when an upstream result is missing', () => {
  assert.throws(
    () =>
      createTestsGateJobs({
        ...ALL_SUCCESS_ENV,
        TEST_WORKSPACES_RESULT: undefined,
      }),
    /TEST_WORKSPACES_RESULT must be a GitHub job result/,
  );
});

test('exits non-zero when an applicable upstream job fails', () => {
  const result = runGateCli({ TEST_API_RESULT: 'failure' });

  assert.equal(result.status, 1);
  assert.match(result.stdout, /Gate failures: API tests failure\./);
});

test('fails when an upstream job is cancelled', () => {
  const result = evaluate({ BUILD_RESULT: 'cancelled' });

  assert.equal(result.passed, false);
  assert.deepEqual(result.failures, ['Build cancelled']);
});

test('a cancelled run that was not superseded still fails instead of crashing', () => {
  const result = evaluate({ ...CANCELLED_RUN_ENV, RUN_SUPERSEDED: 'false' });

  assert.equal(result.passed, false);
  assert.equal(result.superseded, undefined);
  assert.ok(result.failures.includes('Plan cancelled'));
});

test('passes a pull request run superseded by a newer push', () => {
  const result = evaluate({
    ...CANCELLED_RUN_ENV,
    RUN_SUPERSEDED: 'true',
    SUPERSEDED_BY: '0ffd495866a8649fa37884b2c7ede62a709e0de9',
  });

  assert.equal(result.passed, true);
  assert.equal(result.superseded, true);
  assert.deepEqual(result.failures, []);
});

test('tolerates jobs left unrun by an upstream cancellation when superseded', () => {
  const result = evaluate({
    BUILD_RESULT: 'cancelled',
    TEST_APP_RESULT: 'skipped',
    RUN_SUPERSEDED: 'true',
  });

  assert.equal(result.passed, true);
  assert.equal(result.superseded, true);
});

test('a genuine failure keeps a superseded run red', () => {
  const result = evaluate({
    ...CANCELLED_RUN_ENV,
    PLAN_RESULT: 'success',
    PLAN_APP_TESTS: 'true',
    PLAN_API_TESTS: 'true',
    PLAN_WORKSPACE_TESTS: 'true',
    PLAN_SPEC_TYPECHECK: 'true',
    PLAN_MCP_AUTH_RUNTIME: 'true',
    PLAN_SERVER_SUITES: 'true',
    STATIC_CHECKS_RESULT: 'failure',
    RUN_SUPERSEDED: 'true',
  });

  assert.equal(result.passed, false);
  assert.ok(result.failures.includes('Static checks failure'));
});

test('master runs never read as superseded', () => {
  assert.deepEqual(readSupersession({}), {
    superseded: false,
    supersededBy: null,
  });
  assert.deepEqual(readSupersession({ RUN_SUPERSEDED: '' }), {
    superseded: false,
    supersededBy: null,
  });
});

test('exits zero and names the newer commit for a superseded run', () => {
  const result = runGateCli({
    ...CANCELLED_RUN_ENV,
    RUN_SUPERSEDED: 'true',
    SUPERSEDED_BY: '0ffd495866a8649fa37884b2c7ede62a709e0de9',
  });

  assert.equal(result.status, 0);
  assert.match(result.stdout, /Superseded by commit 0ffd495866a8/);
});

test('static checks, source contracts and build can never be skipped past the gate', () => {
  for (const [key, name] of [
    ['STATIC_CHECKS_RESULT', 'Static checks'],
    ['SOURCE_CONTRACTS_RESULT', 'Source contracts'],
    ['BUILD_RESULT', 'Build'],
  ]) {
    const result = evaluate({ [key]: 'skipped' });

    assert.equal(result.passed, false);
    assert.deepEqual(result.failures, [`${name} was applicable but skipped`]);
  }
});

test('fails when the spec typecheck fails', () => {
  // Spec files sit outside every workspace typecheck config, so the ratchet is
  // the only job that sees them. Left out of the gate it reported green on a
  // red trunk: run 32971423541 had Spec Typecheck failing, Tests Gate passing,
  // and the master failure tracker closing the open trackers.
  const result = evaluate({ SPEC_TYPECHECK_RESULT: 'failure' });

  assert.equal(result.passed, false);
  assert.deepEqual(result.failures, ['Spec typecheck failure']);
});

test('a plan that never finished fails the gate on its own row', () => {
  const result = evaluate({
    PLAN_RESULT: 'failure',
    PLAN_APP_TESTS: '',
    PLAN_API_TESTS: '',
    PLAN_WORKSPACE_TESTS: '',
    PLAN_SPEC_TYPECHECK: '',
    SPEC_TYPECHECK_RESULT: 'skipped',
    TEST_WORKSPACES_RESULT: 'skipped',
    TEST_APP_RESULT: 'skipped',
    TEST_API_RESULT: 'skipped',
    CLOUD_TENANT_GUARD_RESULT: 'skipped',
    STATIC_CHECKS_RESULT: 'skipped',
    SOURCE_CONTRACTS_RESULT: 'skipped',
    BUILD_RESULT: 'skipped',
  });

  assert.equal(result.passed, false);
  assert.deepEqual(result.failures, [
    'Plan failure',
    'Static checks was applicable but skipped',
    'Source contracts was applicable but skipped',
    'Build was applicable but skipped',
  ]);
});

test('fails closed when a successful plan omits its outputs', () => {
  const result = runGateCli({ PLAN_APP_TESTS: '' });

  assert.equal(result.status, 1);
  assert.match(result.stderr, /PLAN_APP_TESTS must be "true" or "false"/);
});

test('keeps the workflow contract stable', () => {
  const workflowPath = fileURLToPath(
    new URL('../../.github/workflows/_ci-validation.yml', import.meta.url),
  );
  const workflow = readFileSync(workflowPath, 'utf8');

  assert.match(workflow, /^ {2}tests-gate:\n/m);
  assert.match(workflow, /^ {4}name: Validation Verdict\n/m);
  // Draft and ready pull requests reach a conclusive gate. The `push` arm is
  // dormant (the Full Suite no longer runs on master pushes); the Full Suite
  // dispatch/release path (workflow_dispatch) uses its own SHA verdict.
  assert.match(
    workflow,
    /^ {4}if: >-\n {6}\$\{\{ always\(\)\n {6}&& \(github\.event_name == 'pull_request' \|\| github\.event_name == 'merge_group' \|\| github\.event_name == 'push'\) \}\}\n/m,
  );

  for (const job of [
    'plan',
    'static-checks',
    'source-contracts',
    'spec-typecheck',
    'test-workspaces',
    'test-app',
    'test-api',
    'cloud-tenant-guard',
    'api-e2e-full',
    'agent-production-acceptance',
    'build',
  ]) {
    assert.match(workflow, new RegExp(`^ {6}- ${job}$`, 'm'));
  }

  for (const [environmentKey, output] of [
    ['PLAN_APP_TESTS', 'app_tests'],
    ['PLAN_API_TESTS', 'api_tests'],
    ['PLAN_WORKSPACE_TESTS', 'workspace_tests'],
    ['PLAN_SPEC_TYPECHECK', 'spec_run'],
    ['PLAN_SERVER_SUITES', 'server_suites'],
  ]) {
    assert.match(
      workflow,
      new RegExp(
        `^ {10}${environmentKey}: \\$\\{\\{ needs\\.plan\\.outputs\\.${output} \\}\\}$`,
        'm',
      ),
      `${environmentKey} must reach tests-gate from the plan`,
    );
  }

  // Supersession is detected for pull requests only and fed to the gate.
  assert.match(
    workflow,
    /^ {6}- name: Detect a pull request run superseded by a newer push\n {8}id: supersession\n {8}if: \$\{\{ github\.event_name == 'pull_request' \}\}\n/m,
  );
  assert.match(
    workflow,
    /^ {10}RUN_SUPERSEDED: \$\{\{ steps\.supersession\.outputs\.superseded \}\}\n {10}SUPERSEDED_BY: \$\{\{ steps\.supersession\.outputs\.superseded_by \}\}$/m,
  );

  assert.match(
    workflow,
    /^ {8}shell: bash\n {8}run: node scripts\/ci\/tests-gate\.mjs \| tee -a "\$GITHUB_STEP_SUMMARY"$/m,
  );
});

test('browser-planned workspace failures, cancellations and skips fail the aggregate gate', () => {
  const plan = createPrTestPlan({
    base: 'base-sha',
    changedFiles: ['apps/extension/package.json'],
  });
  assert.deepEqual(
    plan.workspaceMatrix.include.map(({ extension, group }) => [
      group,
      extension,
    ]),
    [['workspaces', 'true']],
  );
  for (const result of ['failure', 'cancelled', 'skipped']) {
    const evaluation = evaluate({
      PLAN_WORKSPACE_TESTS: String(plan.workspaceMatrix.include.length > 0),
      TEST_WORKSPACES_RESULT: result,
    });
    assert.equal(evaluation.passed, false, result);
    assert.equal(evaluation.failures.length, 1, result);
  }
});

test('unrelated inapplicable workspace skips are not applicable', () => {
  const plan = createPrTestPlan({
    base: 'base-sha',
    changedFiles: ['docs/testing.md'],
  });
  const result = evaluate({
    PLAN_WORKSPACE_TESTS: String(plan.workspaceMatrix.include.length > 0),
    TEST_WORKSPACES_RESULT: 'skipped',
  });
  assert.equal(result.passed, true);
  assert.equal(classificationOf(result, 'Workspace tests'), 'not applicable');
  assert.equal(classificationOf(result, 'Extension tests'), undefined);
});

test('tenant diagnostic failure blocks gate', () => {
  for (const result of ['failure', 'cancelled']) {
    assert.equal(evaluate({ CLOUD_TENANT_GUARD_RESULT: result }).passed, false);
  }
});

test('MCP transport applicability fails closed independently of related API test counts', () => {
  for (const result of ['skipped', 'cancelled', 'failure'])
    assert.equal(evaluate({ MCP_AUTH_RUNTIME_RESULT: result }).passed, false);
  for (const result of [undefined, 'unknown', ''])
    assert.throws(() => evaluate({ MCP_AUTH_RUNTIME_RESULT: result }));
  assert.equal(
    evaluate({
      PLAN_MCP_AUTH_RUNTIME: 'false',
      MCP_AUTH_RUNTIME_RESULT: 'skipped',
    }).passed,
    true,
  );
});

// #14555 and #14587 merged green and broke these two suites on master.
function planServerSuites(changedFiles) {
  return String(
    createPrTestPlan({ base: 'base-sha', changedFiles }).serverSuites,
  );
}

for (const [key, name] of [
  ['API_E2E_FULL_RESULT', 'API E2E Full'],
  [
    'AGENT_PRODUCTION_ACCEPTANCE_RESULT',
    'Proactive Production Turn Acceptance',
  ],
]) {
  test(`a server change cannot merge unless ${name} succeeded`, () => {
    const PLAN_SERVER_SUITES = planServerSuites(['apps/server/api/src/a.ts']);
    assert.equal(runGateCli({ PLAN_SERVER_SUITES }).status, 0);
    for (const result of ['failure', 'cancelled', 'skipped']) {
      const run = runGateCli({ PLAN_SERVER_SUITES, [key]: result });
      assert.equal(run.status, 1, result);
      assert.match(run.stdout, new RegExp(`Gate failures: ${name} `));
    }
    assert.equal(runGateCli({ PLAN_SERVER_SUITES, [key]: '' }).status, 1);
  });

  test(`${name} fails the gate even when the plan did not ask for it`, () => {
    const run = runGateCli({ PLAN_SERVER_SUITES: 'false', [key]: 'failure' });
    assert.equal(run.status, 1);
  });

  test(`a newer push excuses a cancelled ${name}, never a failed one`, () => {
    const superseded = { RUN_SUPERSEDED: 'true' };
    assert.equal(runGateCli({ ...superseded, [key]: 'cancelled' }).status, 0);
    assert.equal(runGateCli({ ...superseded, [key]: 'failure' }).status, 1);
  });
}

test('a pull request that leaves the server alone passes without the server suites', () => {
  for (const result of ['skipped', 'success']) {
    const run = runGateCli({
      PLAN_SERVER_SUITES: planServerSuites(['apps/web/src/a.tsx']),
      API_E2E_FULL_RESULT: result,
      AGENT_PRODUCTION_ACCEPTANCE_RESULT: result,
    });
    assert.equal(run.status, 0, run.stdout);
  }
});

test('an unknown server scope fails the gate', () => {
  const missing = runGateCli({ PLAN_SERVER_SUITES: '' });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /PLAN_SERVER_SUITES must be "true" or "false"/);
  assert.equal(
    runGateCli({
      PLAN_RESULT: 'failure',
      PLAN_SERVER_SUITES: '',
      API_E2E_FULL_RESULT: 'skipped',
      AGENT_PRODUCTION_ACCEPTANCE_RESULT: 'skipped',
    }).status,
    1,
  );
});
