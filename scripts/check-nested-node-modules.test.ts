import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const checker = path.join(import.meta.dirname, 'check-nested-node-modules.ts');
const cache = `.vite/vitest/${'a'.repeat(40)}`;
const fixtures: string[] = [];

function fixture() {
  const cwd = mkdtempSync(path.join(tmpdir(), 'nested-modules-'));
  fixtures.push(cwd);
  const modules = path.join(cwd, 'packages/demo/node_modules');
  mkdirSync(modules, { recursive: true });
  return {
    check: () => spawnSync('bun', [checker], { cwd, encoding: 'utf8' }),
    modules,
  };
}

afterEach(() => {
  for (const dir of fixtures.splice(0)) {
    rmSync(dir, { force: true, recursive: true });
  }
});

describe('nested node_modules', () => {
  it('accepts Vitest results, the cache tag and empty Vite temp beside workspace links', () => {
    const { modules, check } = fixture();
    mkdirSync(path.join(modules, cache), { recursive: true });
    writeFileSync(path.join(modules, cache, 'results.json'), '{}');
    writeFileSync(path.join(modules, '.vite/vitest/CACHEDIR.TAG'), 'cache');
    mkdirSync(path.join(modules, '.vite-temp'));
    mkdirSync(path.join(modules, '@scope'));
    symlinkSync('../..', path.join(modules, '@scope/demo'), 'dir');
    expect(check().status).toBe(0);
  });

  it.each([
    'dependency',
    '@scope/dependency',
    '.vite-temp/dependency',
    '.vite/dependency',
    '.vite/vitest/dependency',
    `${cache}/dependency`,
    `${cache}/results.json`,
  ])('still rejects a real package under %s', (directory) => {
    const { modules, check } = fixture();
    const dependency = path.join(modules, directory);
    mkdirSync(dependency, { recursive: true });
    writeFileSync(path.join(dependency, 'package.json'), '{}');
    const result = check();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('packages/demo/node_modules');
  });
});
