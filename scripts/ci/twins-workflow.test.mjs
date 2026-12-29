import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const REPOSITORY_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const WORKFLOWS_DIRECTORY = path.join(REPOSITORY_ROOT, '.github', 'workflows');
const { parse: parseYaml } = createRequire(
  new URL('../../apps/server/api/package.json', import.meta.url),
)('yaml');

const TWIN_PROJECT =
  /playwright-twins\.config|test:e2e:twins|e2e-twins\.yml|run-twins-e2e/;
const LOCAL_WORKFLOW = /^\.\/\.github\/workflows\/([\w.-]+)$/;
const SAME_REPOSITORY_WORKFLOW =
  /^genfeedai\/genfeed\.ai\/\.github\/workflows\/([\w.-]+)@/;

/** `on` may be a string, a list or a mapping of events. */
function eventsOf(workflow) {
  const on = parseYaml(workflow).on ?? {};
  if (typeof on === 'string') return { [on]: null };
  if (Array.isArray(on))
    return Object.fromEntries(on.map((name) => [name, null]));
  return on;
}

function calledWorkflows(workflow) {
  const jobs = parseYaml(workflow).jobs ?? {};
  return Object.values(jobs)
    .map((job) => job?.uses)
    .filter((uses) => typeof uses === 'string')
    .map(
      (uses) =>
        LOCAL_WORKFLOW.exec(uses.trim())?.[1] ??
        SAME_REPOSITORY_WORKFLOW.exec(uses.trim())?.[1],
    )
    .filter(Boolean);
}

function readWorkflow(fileName) {
  return readFileSync(path.join(WORKFLOWS_DIRECTORY, fileName), 'utf8');
}

function runsTwinProject(fileName, seen = new Set()) {
  if (seen.has(fileName)) return false;
  seen.add(fileName);
  const workflow = readWorkflow(fileName);
  if (TWIN_PROJECT.test(workflow)) return true;
  return calledWorkflows(workflow).some((called) =>
    runsTwinProject(called, seen),
  );
}

test('pull requests never run the provider twin project, directly or through a called workflow', () => {
  const pullRequestWorkflows = readdirSync(WORKFLOWS_DIRECTORY)
    .filter((fileName) => /\.ya?ml$/.test(fileName))
    .filter((fileName) => {
      const on = eventsOf(readWorkflow(fileName));
      return (
        'pull_request' in on ||
        'pull_request_target' in on ||
        'merge_group' in on ||
        on.workflow_run?.workflows?.includes('CI')
      );
    });

  assert.ok(pullRequestWorkflows.includes('ci.yml'));
  assert.deepEqual(
    pullRequestWorkflows.filter((fileName) => runsTwinProject(fileName)),
    [],
  );
});

test('the twin workflow starts only on demand or when called', () => {
  assert.deepEqual(
    Object.keys(eventsOf(readWorkflow('e2e-twins.yml'))).sort(),
    ['workflow_call', 'workflow_dispatch'],
  );
});

test('the twin project sets its proxy and CA in the launcher and nowhere in application code', () => {
  const launcher = readFileSync(
    path.join(REPOSITORY_ROOT, 'scripts', 'twins', 'run-twins-e2e.mjs'),
    'utf8',
  );
  const config = readFileSync(
    path.join(
      REPOSITORY_ROOT,
      'playwright',
      'configs',
      'playwright-twins.config.ts',
    ),
    'utf8',
  );

  assert.match(launcher, /\.\.\.twinEnvironment/);
  assert.doesNotMatch(config, /HTTPS_PROXY|NODE_EXTRA_CA_CERTS/);
});

test('the twin workflow runs the agent browser tests, which no pull request does', () => {
  const steps = parseYaml(readWorkflow('e2e-twins.yml')).jobs.twins.steps;
  assert.ok(
    steps.some(
      (step) =>
        step.run === 'bun run test:browser' &&
        step['working-directory'] === 'packages/agent',
    ),
  );
});

test('the twin web app is built for Cloud, like the API the launcher starts', () => {
  const launcher = readFileSync(
    path.join(REPOSITORY_ROOT, 'scripts', 'twins', 'run-twins-e2e.mjs'),
    'utf8',
  );
  const steps = parseYaml(readWorkflow('e2e-twins.yml')).jobs.twins.steps;
  const build = steps.find(
    (step) => step.uses === './.github/actions/setup-playwright-app',
  );

  assert.match(launcher, /GENFEED_CLOUD: '1'/);
  assert.equal(build?.with?.['genfeed-cloud'], 'true');
});

test('the twin web app buys credits at the price the Stripe twin sells', () => {
  const catalog = readFileSync(
    path.join(
      REPOSITORY_ROOT,
      'packages/twins/src/twins/stripe/default-catalog.ts',
    ),
    'utf8',
  );
  const steps = parseYaml(readWorkflow('e2e-twins.yml')).jobs.twins.steps;
  const build = steps.find(
    (step) => step.uses === './.github/actions/setup-playwright-app',
  );

  assert.equal(
    build?.with?.['stripe-price-payg'],
    /STRIPE_PRICE_PAYG: '([^']+)'/.exec(catalog)?.[1],
  );
});
