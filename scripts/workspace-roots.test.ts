import { execFileSync } from 'node:child_process';
import { existsSync, globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '..');
const otherRunner =
  /^import\s+(?!type\b)[^;]*?from\s+['"](?:bun:test|@playwright\/test)['"]/m;

function collect(cwd: string, config: string) {
  const output = execFileSync(
    'bunx',
    ['vitest', 'list', '--config', config, '--filesOnly', '--json'],
    { cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
  );
  return JSON.parse(output) as { file: string; projectName: string }[];
}

it('assigns each root Vitest file to one project and leaves dedicated suites to their runners', () => {
  const owners = new Map<string, string>();
  const conflicts: string[] = [];
  for (const { file, projectName } of collect(root, 'vitest.config.ts')) {
    const relative = path.relative(root, file).split(path.sep).join('/');
    if (owners.has(file)) {
      conflicts.push(`${relative}: ${owners.get(file)} and ${projectName}`);
    } else if (
      relative.startsWith('playwright/') ||
      otherRunner.test(readFileSync(file, 'utf8'))
    ) {
      conflicts.push(`${relative} belongs to another runner`);
    }
    owners.set(file, projectName);
  }
  expect(conflicts.slice(0, 10)).toEqual([]);
  for (const app of ['marketing', 'web']) {
    const prefix = path.join(root, 'apps', app) + path.sep;
    const files = [...owners].filter(([file]) => file.startsWith(prefix));
    expect(new Set(files.map(([, project]) => project))).toEqual(
      new Set([`@genfeedai/${app}`]),
    );
  }

  // Ask the dedicated configs which files they own. Some suites share
  // source directories with the default project.
  for (const config of globSync(
    [
      'apps/server/*/vitest.*.config.ts',
      'packages/*/vitest.*.config.ts',
      'packages/*/src/*/vitest.config.ts',
    ],
    { cwd: root },
  )) {
    let cwd = path.dirname(path.join(root, config));
    while (cwd !== root && !existsSync(path.join(cwd, 'package.json'))) {
      cwd = path.dirname(cwd);
    }
    const relative = path.relative(cwd, path.join(root, config));
    // Package scripts opt into separate suites. Nested configs run from
    // the owning package, even when they have no script of their own.
    const manifest = readFileSync(path.join(cwd, 'package.json'), 'utf8');
    if (relative === path.basename(config) && !manifest.includes(relative)) {
      continue;
    }
    const overlap = collect(cwd, relative).filter(({ file }) =>
      owners.has(file),
    );
    expect(overlap, config).toEqual([]);
  }
}, 60_000);
