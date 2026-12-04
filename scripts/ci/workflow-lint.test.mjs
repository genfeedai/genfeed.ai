import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  ACTIONLINT_SHA256,
  ACTIONLINT_VERSION,
  actionlintArchiveUrl,
  actionlintPlatform,
  SHA256_PATTERN,
  SHELLCHECK_VERSION,
  SHELLCHECK_WHEEL_SHA256,
  toolRequirements,
  ZIZMOR_VERSION,
  ZIZMOR_WHEEL_SHA256,
} from './workflow-lint.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const read = (file) => readFileSync(path.join(ROOT, file), 'utf8');

test('pins both linters to a version with a checksum for every platform', () => {
  assert.match(ACTIONLINT_VERSION, /^\d+\.\d+\.\d+$/);
  assert.match(ZIZMOR_VERSION, /^\d+\.\d+\.\d+$/);
  for (const key of [
    'darwin_amd64',
    'darwin_arm64',
    'linux_amd64',
    'linux_arm64',
  ]) {
    assert.match(ACTIONLINT_SHA256[key], SHA256_PATTERN, key);
  }
  assert.equal(new Set(ZIZMOR_WHEEL_SHA256).size, ZIZMOR_WHEEL_SHA256.length);
  for (const hash of ZIZMOR_WHEEL_SHA256) assert.match(hash, SHA256_PATTERN);
});

test('installs the Python tools only from hashed wheels', () => {
  const requirements = toolRequirements();
  assert.match(requirements, new RegExp(`^zizmor==${ZIZMOR_VERSION} \\\\\n`));
  assert.match(
    requirements,
    new RegExp(`^shellcheck-py==${SHELLCHECK_VERSION} \\\\\n`, 'm'),
  );
  assert.equal(
    requirements.match(/--hash=sha256:/g).length,
    ZIZMOR_WHEEL_SHA256.length + SHELLCHECK_WHEEL_SHA256.length,
  );
  for (const hash of SHELLCHECK_WHEEL_SHA256)
    assert.match(hash, SHA256_PATTERN);
});

test('maps the runner platform onto a pinned actionlint archive', () => {
  assert.equal(actionlintPlatform('linux', 'x64'), 'linux_amd64');
  assert.equal(actionlintPlatform('darwin', 'arm64'), 'darwin_arm64');
  assert.throws(
    () => actionlintPlatform('win32', 'x64'),
    /no pinned actionlint/,
  );
  assert.equal(
    actionlintArchiveUrl('linux_amd64'),
    `https://github.com/rhysd/actionlint/releases/download/v${ACTIONLINT_VERSION}/actionlint_${ACTIONLINT_VERSION}_linux_amd64.tar.gz`,
  );
});

test('runs the workflow lint in the Static Checks job', () => {
  assert.match(
    read('.github/workflows/_ci-validation.yml'),
    /run: node scripts\/ci\/workflow-lint\.mjs/,
  );
});

test('states a reason for every kept exception', () => {
  const zizmor = read('.github/zizmor.yml').split('\n');
  zizmor.forEach((line, index) => {
    if (!/^\s+- \S/.test(line) && !/^\s+disable: true/.test(line)) return;
    const above = zizmor
      .slice(0, index)
      .reverse()
      .filter((candidate) => candidate.trim() !== '')
      // Skip the `rule:` and `ignore:` keys between an entry and its comment.
      .find((candidate) => !/^\s*[a-z-]+:$/.test(candidate));
    assert.match(
      above ?? '',
      /^\s*#/,
      `.github/zizmor.yml line ${index + 1} needs a comment explaining the exception`,
    );
  });
  const actionlint = read('.github/actionlint.yaml').split('\n');
  actionlint.forEach((line, index) => {
    if (/^\s+- '/.test(line)) {
      const above = actionlint
        .slice(0, index)
        .reverse()
        .find((candidate) => candidate.trim() !== '');
      assert.ok(
        /^\s*#|^\s+- '/.test(above ?? '') || /ignore:/.test(above ?? ''),
        `.github/actionlint.yaml line ${index + 1} needs a comment explaining the exception`,
      );
    }
  });
});

test('keeps inline zizmor exceptions in composite actions explained', () => {
  const directory = path.join(ROOT, '.github/actions');
  for (const name of readdirSync(directory)) {
    const file = `.github/actions/${name}/action.yml`;
    const lines = read(file).split('\n');
    lines.forEach((line, index) => {
      if (line.includes('zizmor: ignore[')) {
        assert.match(
          lines[index - 1] ?? '',
          /^\s*#/,
          `${file}:${index + 1} needs a comment above its zizmor exception`,
        );
      }
    });
  }
});

test('no workflow forwards every secret to a called workflow', () => {
  const directory = path.join(ROOT, '.github/workflows');
  for (const name of readdirSync(directory).filter((file) =>
    file.endsWith('.yml'),
  )) {
    assert.doesNotMatch(
      read(`.github/workflows/${name}`),
      /secrets:\s*inherit/,
      `${name} must pass each secret explicitly`,
    );
  }
});

test('every secret a reusable workflow reads is declared under workflow_call', () => {
  // An undeclared secret is empty in a called workflow, and nothing fails: the
  // step that needs it just runs without it. Forwarding is explicit now, so the
  // declaration is the only place that names what crosses the boundary.
  const directory = path.join(ROOT, '.github/workflows');
  for (const name of readdirSync(directory).filter((file) =>
    file.endsWith('.yml'),
  )) {
    const source = read(`.github/workflows/${name}`);
    if (!/^ {2}workflow_call:/m.test(source)) continue;
    const trigger =
      source.match(/^ {2}workflow_call:\n((?: {4,}.*\n|\n)*)/m)?.[1] ?? '';
    const block =
      trigger.match(/^ {4}secrets:\n((?: {6,}.*\n|\n)*)/m)?.[1] ?? '';
    const declared = new Set(
      [...block.matchAll(/^ {6}([A-Za-z0-9_]+):/gm)].map((m) => m[1]),
    );
    for (const used of source.matchAll(/\bsecrets\.([A-Za-z][A-Za-z0-9_]*)/g)) {
      if (used[1] === 'GITHUB_TOKEN') continue;
      assert.ok(
        declared.has(used[1]),
        `${name} reads secrets.${used[1]} but does not declare it under workflow_call.secrets`,
      );
    }
  }
});
