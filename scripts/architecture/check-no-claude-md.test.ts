import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { findClaudeMd } from './check-no-claude-md';

const testDirs: string[] = [];

afterEach(() => {
  for (const testDir of testDirs.splice(0)) {
    rmSync(testDir, { force: true, recursive: true });
  }
});

function fixture(files: string[]): string {
  const rootDir = mkdtempSync(path.join(tmpdir(), 'no-claude-md-'));
  testDirs.push(rootDir);

  for (const file of files) {
    const absolutePath = path.join(rootDir, file);
    mkdirSync(path.dirname(absolutePath), { recursive: true });
    writeFileSync(absolutePath, '# rules\n');
  }

  return rootDir;
}

describe('no CLAUDE.md guard', () => {
  it('accepts AGENTS.md files and ignores dependencies', () => {
    const rootDir = fixture([
      'AGENTS.md',
      'apps/web/AGENTS.md',
      'node_modules/some-package/CLAUDE.md',
    ]);

    expect(findClaudeMd({ rootDir })).toEqual([]);
  });

  it('rejects the root CLAUDE.md and any nested one', () => {
    const rootDir = fixture([
      'AGENTS.md',
      'CLAUDE.md',
      'apps/web/CLAUDE.md',
      'packages/ui/src/CLAUDE.md',
    ]);

    expect(findClaudeMd({ rootDir })).toEqual([
      'apps/web/CLAUDE.md',
      'CLAUDE.md',
      'packages/ui/src/CLAUDE.md',
    ]);
  });
});
