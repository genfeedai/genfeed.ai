import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = readFileSync(
  fileURLToPath(new URL('../sh/vercel-bun.sh', import.meta.url)),
  'utf8',
);

test('skips a second bun install when node_modules is already present', () => {
  assert.match(script, /"\$\{1:-\}" = "install"/);
  assert.match(script, /\[ -d node_modules \]/);
  assert.match(script, /\[ -f bun\.lock \]/);
  assert.match(script, /skipping bun install/);
});

test('uses the repository Bun policy for install and build', () => {
  assert.match(
    script,
    /BUN_VERSION=\$\(xargs < "\$SCRIPT_DIR\/\.\.\/\.\.\/\.bun-version"\)/,
  );
  assert.match(script, /bunx "bun@\$BUN_VERSION" "\$@"/);
  assert.doesNotMatch(script, /bun@(?:latest|\d+\.\d+\.\d+)/);
});

const scriptPath = fileURLToPath(
  new URL('../sh/vercel-bun.sh', import.meta.url),
);

/** Runs the wrapper with a stand-in `bunx` whose body is `behavior`. */
function runWrapper(behavior, args = ['install']) {
  const bin = mkdtempSync(join(tmpdir(), 'vercel-bun-'));
  const bunx = join(bin, 'bunx');
  writeFileSync(bunx, `#!/usr/bin/env sh\n${behavior}\n`);
  chmodSync(bunx, 0o755);
  const workspace = mkdtempSync(join(tmpdir(), 'vercel-bun-ws-'));
  return spawnSync('sh', [scriptPath, ...args], {
    cwd: workspace,
    encoding: 'utf8',
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
  });
}

test('names a Bun fetch failure apart from an install failure', () => {
  const result = runWrapper('exit 7');

  assert.equal(result.status, 1);
  assert.match(result.stderr, /bunx could not fetch bun@/);
});

test('reports the install exit status and keeps it', () => {
  const result = runWrapper(
    'if [ "$2" = "--version" ]; then exit 0; fi; exit 3',
  );

  assert.equal(result.status, 3);
  assert.match(result.stderr, /install exited with status 3/);
});

test('passes a successful install through silently', () => {
  const result = runWrapper('exit 0');

  assert.equal(result.status, 0);
  assert.equal(result.stderr, '');
});
