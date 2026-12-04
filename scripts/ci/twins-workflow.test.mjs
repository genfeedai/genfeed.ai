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

const TWIN_PROJECT = /playwright-twins\.config|test:e2e:twins|e2e-twins\.yml/;
const CALLED_WORKFLOW = /uses: \.\/\.github\/workflows\/([\w.-]+)/g;

function readWorkflow(fileName) {
  return readFileSync(path.join(WORKFLOWS_DIRECTORY, fileName), 'utf8');
}

function runsTwinProject(fileName, seen = new Set()) {
  if (seen.has(fileName)) return false;
  seen.add(fileName);
  const workflow = readWorkflow(fileName);
  if (TWIN_PROJECT.test(workflow)) return true;
  return [...workflow.matchAll(CALLED_WORKFLOW)]
    .map((match) => match[1])
    .some((called) => runsTwinProject(called, seen));
}

test('pull requests never run the provider twin project, directly or through a called workflow', () => {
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
    pullRequestWorkflows.filter((fileName) => runsTwinProject(fileName)),
    [],
  );
});

test('the twin workflow starts only on demand or when called', () => {
  const parsed = parseYaml(readWorkflow('e2e-twins.yml'));

  assert.deepEqual(Object.keys(parsed.on).sort(), [
    'workflow_call',
    'workflow_dispatch',
  ]);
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
