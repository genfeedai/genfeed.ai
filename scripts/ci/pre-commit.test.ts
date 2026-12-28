import { execFileSync, spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '../..');

it('passes relative staged paths to the empty-state guard and rejects violations', () => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'pre-commit-'));
  const file = 'apps/web/src/Panel.tsx';
  const git = (...args: string[]) => execFileSync('git', args, { cwd });
  const hook = () =>
    spawnSync('sh', [path.join(root, '.husky/pre-commit')], {
      cwd,
      encoding: 'utf8',
    });
  try {
    git('init', '-q');
    for (const dir of ['node_modules/.bin', 'scripts/ci', 'apps/web/src']) {
      mkdirSync(path.join(cwd, dir), { recursive: true });
    }
    // Use real lint-staged and the real guard. Isolate the other hook tasks.
    symlinkSync(
      path.join(root, 'node_modules/.bin/lint-staged'),
      path.join(cwd, 'node_modules/.bin/lint-staged'),
    );
    symlinkSync(
      path.join(root, 'scripts/ui'),
      path.join(cwd, 'scripts/ui'),
      'dir',
    );
    writeFileSync(path.join(cwd, 'scripts/ci/pr-text-gate.mjs'), '');
    writeFileSync(path.join(cwd, 'scripts/env-check.ts'), '');
    writeFileSync(
      path.join(cwd, 'lint-staged.config.mjs'),
      "export default { '*.tsx': 'bun scripts/ui/hand-built/empty-states.ts' };",
    );
    const stage = (source: string) => {
      writeFileSync(path.join(cwd, file), source);
      git('add', file);
    };
    stage('export const Panel = () => <EmptyState className="py-20" />;');
    const invalid = hook();
    expect(invalid.stdout + invalid.stderr).toContain(`${file}:1 [restyle]`);
    expect(invalid.status).toBe(1);

    stage('export const Panel = () => <EmptyState title="No items" />;');
    const valid = hook();
    expect(valid.status, valid.stdout + valid.stderr).toBe(0);
  } finally {
    rmSync(cwd, { force: true, recursive: true });
  }
}, 30_000);
