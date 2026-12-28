import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeEach, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '../..');
const { postinstall } = JSON.parse(
  readFileSync(path.join(root, 'package.json'), 'utf8'),
).scripts;

let cwd: string;
function run(command: string, args: string[], ci = false) {
  return execFileSync(command, args, {
    cwd,
    encoding: 'utf8',
    env: { HOME: cwd, PATH: process.env.PATH, ...(ci && { CI: 'true' }) },
  });
}

beforeEach(() => {
  cwd = mkdtempSync(path.join(tmpdir(), 'git-hooks-'));
  run('git', ['init', '-q']);
  const script = 'scripts/sh/check-git-hooks.sh';
  mkdirSync(path.join(cwd, 'scripts/sh'), { recursive: true });
  copyFileSync(path.join(root, script), path.join(cwd, script));
  mkdirSync(path.join(cwd, '.husky'));
  for (const hook of ['pre-commit', 'commit-msg', 'pre-push']) {
    writeFileSync(path.join(cwd, '.husky', hook), '#!/bin/sh\n', {
      mode: 0o755,
    });
  }
  writeFileSync(
    path.join(cwd, 'package.json'),
    JSON.stringify({ private: true, scripts: { postinstall } }),
  );
  return () => rmSync(cwd, { force: true, recursive: true });
});

function install(ci = false) {
  const before = run('git', ['config', '--list']);
  const output = run('sh', ['-c', 'bun install 2>&1'], ci);
  expect(run('git', ['config', '--list'])).toBe(before);
  return output;
}

it('shows how to enable missing hooks without activating them', () => {
  const output = install();
  expect(output).toContain('Git is not using .husky');
  expect(output).toContain('git config --worktree core.hooksPath .husky');
});

it('respects custom hook directories', () => {
  run('git', ['config', 'core.hooksPath', 'custom']);
  expect(install()).toContain('Review your existing core.hooksPath');
});

it('checks each executable in the effective hooks directory', () => {
  run('git', ['config', 'extensions.worktreeConfig', 'true']);
  run('git', ['config', '--worktree', 'core.hooksPath', '.husky']);
  expect(install()).not.toContain('Git hooks:');
  rmSync(path.join(cwd, '.husky/pre-push'));
  expect(install()).toContain('.husky/pre-push is missing');
});

it('stays quiet in CI', () => {
  expect(install(true)).not.toContain('Git hooks:');
});

it('supports source archives without Git metadata or helper scripts', () => {
  for (const folder of ['.git', 'scripts']) {
    rmSync(path.join(cwd, folder), { recursive: true });
  }
  expect(run('sh', ['-c', 'bun install 2>&1'])).not.toContain('Git hooks:');
});
