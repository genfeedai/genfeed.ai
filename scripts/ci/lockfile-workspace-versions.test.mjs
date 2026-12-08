import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// bun.lock records each workspace's version. `bun install --frozen-lockfile`
// does not fail when one drifts, so a version bump that skips bun.lock only
// shows up later as a lockfile rewrite on the next plain `bun install`.
const root = fileURLToPath(new URL('../..', import.meta.url));

function lockedWorkspaces() {
  const lock = readFileSync(path.join(root, 'bun.lock'), 'utf8');
  const block = lock.slice(
    lock.indexOf('"workspaces": {'),
    lock.indexOf('\n  "packages": {'),
  );
  const workspaces = [];
  const header = /^ {4}"([^"]*)": \{\n((?: {6}.*\n| {8}.*\n)*)/gm;
  for (const match of block.matchAll(header)) {
    const version = match[2].match(/^ {6}"version": "([^"]+)"/m);
    if (version) {
      workspaces.push({ directory: match[1], version: version[1] });
    }
  }
  return workspaces;
}

test('bun.lock workspace versions match their package.json', () => {
  const workspaces = lockedWorkspaces();
  assert.ok(workspaces.length > 0, 'no versioned workspace found in bun.lock');

  const drift = workspaces.flatMap(({ directory, version }) => {
    const manifest = JSON.parse(
      readFileSync(path.join(root, directory, 'package.json'), 'utf8'),
    );
    return manifest.version === version
      ? []
      : [
          `${directory || '.'}: package.json ${manifest.version}, bun.lock ${version}`,
        ];
  });

  assert.deepEqual(
    drift,
    [],
    'Run `bun install` and commit bun.lock after bumping a workspace version.',
  );
});
