import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';

it('lists a clean full run, local skips and deleted check inputs from Git', () => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'preflight-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd });
  const list = (...args: string[]) =>
    execFileSync(
      'bun',
      [
        path.join(import.meta.dirname, 'preflight.ts'),
        '--base',
        'HEAD',
        '--list',
        ...args,
      ],
      { cwd, encoding: 'utf8' },
    );
  try {
    git('init', '-q');
    for (const dir of ['apps/web', 'packages/create']) {
      mkdirSync(path.join(cwd, dir), { recursive: true });
      writeFileSync(path.join(cwd, dir, 'tsconfig.typecheck.specs.json'), '{}');
    }
    const check = path.join(cwd, 'scripts/ci/source-contracts.mjs');
    mkdirSync(path.dirname(check), { recursive: true });
    writeFileSync(check, '');
    git('add', '.');
    git(
      '-c',
      'user.name=CI Test',
      '-c',
      'user.email=ci@example.invalid',
      '-c',
      'commit.gpgsign=false',
      'commit',
      '-qm',
      'fixture',
    );

    expect(list()).toContain('Nothing to check');
    const full = list('--full');
    expect(full).toContain('spec-typecheck:web');
    expect(full).toContain('spec-typecheck:create');
    expect(full).toContain('turbo run type-check --concurrency=2');
    expect(full).toContain('test:executable-contracts:static:readers');

    mkdirSync(path.join(cwd, 'packages/create/src'));
    writeFileSync(path.join(cwd, 'packages/create/src/café.ts'), '');
    const scoped = list('--only', 'contracts');
    expect(scoped).toContain('repository-main');
    expect(scoped).toContain('Skipped locally: Web and API source readers');
    expect(scoped).not.toContain('test:executable-contracts:static:readers');

    rmSync(check);
    const widened = list('--only', 'contracts');
    expect(widened).toContain('test:executable-contracts:static:readers');
    expect(widened).not.toContain('Skipped locally:');
  } finally {
    rmSync(cwd, { force: true, recursive: true });
  }
}, 30_000);
