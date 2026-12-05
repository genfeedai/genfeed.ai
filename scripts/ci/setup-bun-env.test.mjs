import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const action = readFileSync(
  fileURLToPath(
    new URL('../../.github/actions/setup-bun-env/action.yml', import.meta.url),
  ),
  'utf8',
);
const executableAction = action
  .split('\n')
  .filter((line) => !line.trimStart().startsWith('#'))
  .join('\n');
const bunVersion = readFileSync(
  fileURLToPath(new URL('../../.bun-version', import.meta.url)),
  'utf8',
).trim();
const pinnedBunVersion = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('../../package.json', import.meta.url)),
    'utf8',
  ),
).packageManager.replace(/^bun@/, '');
const workflowsDirectory = fileURLToPath(
  new URL('../../.github/workflows/', import.meta.url),
);
const dockerPolicies = [
  {
    file: 'docker/Dockerfile',
    source: readFileSync(
      fileURLToPath(new URL('../../docker/Dockerfile', import.meta.url)),
      'utf8',
    ),
  },
  {
    file: 'docker/Dockerfile.selfhosted',
    source: readFileSync(
      fileURLToPath(
        new URL('../../docker/Dockerfile.selfhosted', import.meta.url),
      ),
      'utf8',
    ),
  },
  {
    file: 'docker/Dockerfile.server',
    source: readFileSync(
      fileURLToPath(new URL('../../docker/Dockerfile.server', import.meta.url)),
      'utf8',
    ),
  },
];

test('centralizes the rolling Bun version without workflow overrides', () => {
  assert.equal(bunVersion, 'latest');
  assert.match(action, /bun-version-file: \.bun-version/);
  assert.doesNotMatch(action, /inputs\.bun-version/);
  assert.doesNotMatch(executableAction, /^\s*bun-version:/m);

  for (const workflowName of readdirSync(workflowsDirectory)) {
    if (!workflowName.endsWith('.yml') && !workflowName.endsWith('.yaml')) {
      continue;
    }

    const workflow = readFileSync(
      `${workflowsDirectory}/${workflowName}`,
      'utf8',
    );
    assert.doesNotMatch(
      workflow,
      /^\s*bun-version:/m,
      `${workflowName} must use the repository Bun policy`,
    );
  }
});

test('keeps Docker Bun resolution aligned with the rolling policy', () => {
  assert.equal(bunVersion, 'latest');
  assert.match(
    dockerPolicies[0].source,
    new RegExp(
      `^FROM oven/bun:${pinnedBunVersion.replaceAll('.', '\\.')} AS base$`,
      'm',
    ),
  );

  for (const { file, source } of dockerPolicies.slice(1)) {
    assert.match(source, /https:\/\/bun\.sh\/install \| bash/);
    assert.doesNotMatch(
      source,
      /bun\.sh\/install \| bash -s ["']?bun-v/,
      `${file} must follow the rolling Bun installer policy`,
    );
  }
});

test('runs the multi-service Docker image as an unprivileged user', () => {
  const [{ source }] = dockerPolicies;
  assert.doesNotMatch(source, /oven\/bun:latest/);
  assert.match(source, /^USER bun$/m);

  const lines = source.split('\n');
  let user = 'root';
  for (const line of lines) {
    if (/^FROM\s/.test(line)) {
      user = /^FROM\s+oven\/bun:/.test(line) ? 'root' : 'bun';
    }
    const match = line.match(/^USER\s+(\S+)$/);
    if (match) {
      user = match[1];
    }
    if (/^CMD\b/.test(line)) {
      assert.equal(user, 'bun', `${line} must run as the bun user`);
    }
  }
});

test('keeps the shared Bun setup action free of runner package installs', () => {
  assert.doesNotMatch(executableAction, /\bapt-get\b/);
  assert.doesNotMatch(executableAction, /\binstall-deps\b/);
  assert.doesNotMatch(executableAction, /playwright install --with-deps/);
});

test('skips ffmpeg-static downloads with an existing failing executable on the runner', () => {
  const setup = action.split(
    'name: Disable ffmpeg-static binary download in CI',
  )[1];
  const script = setup.match(/run: \|[^\n]*\n((?: {8}[^\n]*\n)+)/)?.[1];
  assert.ok(script);
  const tempDir = mkdtempSync(path.join(tmpdir(), 'setup-bun-env-'));

  try {
    const githubEnv = path.join(tempDir, 'github-env');
    execFileSync('bash', ['-e', '-o', 'pipefail', '-c', script], {
      encoding: 'utf8',
      env: { ...process.env, GITHUB_ENV: githubEnv },
    });
    const output = readFileSync(githubEnv, 'utf8');
    const executable = output.trim().split('FFMPEG_BIN=')[1];
    assert.ok(executable?.startsWith('/'));
    assert.ok(existsSync(executable));
    assert.equal(spawnSync(executable).status, 1);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('downloads only the Playwright browser when its cache is cold', () => {
  assert.match(
    action,
    /key: \$\{\{ runner\.os \}\}-playwright-\$\{\{ steps\.playwright-version\.outputs\.version \}\}/,
  );
  assert.doesNotMatch(
    action,
    /key: \$\{\{ runner\.os \}\}-playwright-\$\{\{ hashFiles\('\*\*\/bun\.lock'\) \}\}/,
  );
  assert.match(
    action,
    /if: \$\{\{ inputs\.cache-playwright == 'true' && steps\.playwright-cache\.outputs\.cache-hit != 'true' \}\}[\s\S]*?run: npx playwright install chromium/,
  );
});

test('keeps Dockerfile turbo prune versions aligned with root package.json', () => {
  const rootTurboVersion = JSON.parse(
    readFileSync(
      fileURLToPath(new URL('../../package.json', import.meta.url)),
      'utf8',
    ),
  ).devDependencies.turbo;
  for (const { file, source } of dockerPolicies.slice(1)) {
    assert.match(
      source,
      new RegExp(
        `^RUN bun add --global turbo@${rootTurboVersion.replaceAll('.', '\\.')}$`,
        'm',
      ),
      `${file} must pin the same turbo version as root package.json (${rootTurboVersion})`,
    );
  }
});

test('never uses unlocked bun install in workflow callers', () => {
  for (const workflowName of readdirSync(workflowsDirectory)) {
    if (!workflowName.endsWith('.yml') && !workflowName.endsWith('.yaml')) {
      continue;
    }
    const workflow = readFileSync(
      `${workflowsDirectory}/${workflowName}`,
      'utf8',
    );
    assert.doesNotMatch(
      workflow,
      /install-command:\s*["']?bun install["']?\s*$/m,
      `${workflowName} must use bun install --frozen-lockfile`,
    );
  }
});

test('keeps the measured cold default while allowing cache comparison', () => {
  assert.match(action, /cache-dependencies:[\s\S]*?default: 'false'/);
  assert.match(
    action,
    /name: Cache bun modules\n {6}id: bun-cache\n {6}if: \$\{\{ inputs\.cache-dependencies == 'true' \}\}/,
  );
  assert.match(
    action,
    /CI_CHECK_RUNTIME=\$\{RUNNER_OS\}\/\$\{RUNNER_ARCH\}\/\$\{SETUP_BUN_VERSION\}\/\$\(node --version\)/,
  );
});

test('hashes the resolved Bun version into workspace type-check results', () => {
  const turbo = readFileSync(
    fileURLToPath(new URL('../../turbo.json', import.meta.url)),
    'utf8',
  );

  // `bun check` is the checker and `.bun-version` is `latest`, so the version
  // is only visible to Turbo through the runtime identity the action exports.
  assert.match(turbo, /"type-check": \{[^}]*"env": \["CI_CHECK_RUNTIME"\]/);
});
