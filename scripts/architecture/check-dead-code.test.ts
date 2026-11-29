import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  type DeadCodeSnapshot,
  evaluateDeadCode,
  readBaseline,
  snapshotFromKnip,
  TEST_SUPPORT_PATTERN,
  testOnlyFilesFromKnip,
} from './check-dead-code';

const ROOT = path.resolve(import.meta.dirname, '../..');

import { deadCodeEntryKeys, findRatchetGrowth } from './check-ratchet-growth';

const EMPTY: DeadCodeSnapshot = {
  testOnlyFiles: [],
  unusedDependencies: [],
  unusedExports: {},
  unusedFiles: [],
};

describe('dead-code baseline', () => {
  it('keeps files, exports, types and dependencies at a floor of zero', () => {
    expect({ ...readBaseline(), testOnlyFiles: [] }).toEqual(EMPTY);
  });

  it('lists test-only files that exist, none of them test support', () => {
    for (const file of readBaseline().testOnlyFiles) {
      expect(existsSync(path.join(ROOT, file)), file).toBe(true);
      expect(TEST_SUPPORT_PATTERN.test(file), file).toBe(false);
    }
  });
});

describe('snapshotFromKnip', () => {
  it('reads unused files, export plus type counts and dependencies', () => {
    expect(
      snapshotFromKnip({
        issues: [
          { file: 'apps/web/src/a.ts', files: [{ name: 'a.ts' }] },
          {
            exports: [{ name: 'one' }, { name: 'two' }],
            file: 'apps/web/src/b.ts',
            files: [],
            types: [{ name: 'Three' }],
          },
          {
            dependencies: [{ name: 'left-pad' }],
            devDependencies: [{ name: 'madge' }],
            file: 'apps/web/package.json',
          },
        ],
      }),
    ).toEqual({
      testOnlyFiles: [],
      unusedDependencies: [
        'apps/web/package.json|left-pad',
        'apps/web/package.json|madge',
      ],
      unusedExports: { 'apps/web/src/b.ts': 3 },
      unusedFiles: ['apps/web/src/a.ts'],
    });
  });
});

describe('testOnlyFilesFromKnip', () => {
  const report = {
    issues: [
      { file: 'apps/server/api/src/orphan.service.ts', files: [{}] },
      { file: 'apps/server/api/src/orphan.fixture.ts', files: [{}] },
      { file: 'apps/server/api/src/fake-bullmq-queue.ts', files: [{}] },
      { file: 'apps/desktop/src/main.ts', files: [{}] },
      { file: 'scripts/ci/tool.ts', files: [{}] },
      { file: 'apps/web/src/used.ts', files: [] },
    ],
  };

  it('reports a production-unused file and leaves test support alone', () => {
    expect(testOnlyFilesFromKnip(report)).toEqual([
      'apps/server/api/src/orphan.service.ts',
    ]);
  });

  it('does not repeat a file the default run already reports as unused', () => {
    expect(
      snapshotFromKnip(
        {
          issues: [
            { file: 'apps/server/api/src/orphan.service.ts', files: [{}] },
          ],
        },
        report,
      ).testOnlyFiles,
    ).toEqual([]);
  });
});

describe('evaluateDeadCode', () => {
  it('passes when nothing changed', () => {
    const snapshot: DeadCodeSnapshot = {
      testOnlyFiles: ['a.service.ts'],
      unusedDependencies: ['package.json|madge'],
      unusedExports: { 'a.ts': 2 },
      unusedFiles: [],
    };

    expect(evaluateDeadCode(snapshot, snapshot)).toEqual([]);
  });

  it('fails a new unused file even when the baseline has exports for others', () => {
    const violations = evaluateDeadCode(EMPTY, {
      ...EMPTY,
      unusedFiles: ['apps/web/src/orphan.ts'],
    });

    expect(violations.map(({ kind, type }) => [kind, type])).toEqual([
      ['file', 'new'],
    ]);
    expect(violations[0]?.message).toContain('apps/web/src/orphan.ts');
  });

  it('fails a file that gains unused exports and one that starts with some', () => {
    const violations = evaluateDeadCode(
      { ...EMPTY, unusedExports: { 'a.ts': 1 } },
      { ...EMPTY, unusedExports: { 'a.ts': 2, 'b.ts': 1 } },
    );

    expect(violations.map(({ type }) => type)).toEqual(['growth', 'new']);
  });

  it('fails a file only a spec imports, and asks to prune one that is gone', () => {
    const violations = evaluateDeadCode(
      { ...EMPTY, testOnlyFiles: ['gone.ts'] },
      { ...EMPTY, testOnlyFiles: ['orphan.ts'] },
    );

    expect(violations.map(({ kind, type }) => [kind, type])).toEqual([
      ['test-only-file', 'new'],
      ['test-only-file', 'stale'],
    ]);
  });

  it('fails a new unused dependency', () => {
    const violations = evaluateDeadCode(EMPTY, {
      ...EMPTY,
      unusedDependencies: ['apps/api/package.json|bcrypt'],
    });

    expect(violations).toEqual([
      {
        kind: 'dependency',
        message:
          'apps/api/package.json: unused dependency bcrypt. Remove it from the manifest.',
        type: 'new',
      },
    ]);
  });

  it('asks for the baseline to shrink when an entry is cleaned up', () => {
    const violations = evaluateDeadCode(
      {
        testOnlyFiles: [],
        unusedDependencies: ['package.json|madge'],
        unusedExports: { 'a.ts': 2, 'gone.ts': 1 },
        unusedFiles: [],
      },
      { ...EMPTY, unusedExports: { 'a.ts': 1 } },
    );

    expect(violations.map(({ kind, type }) => [kind, type])).toEqual([
      ['export', 'stale'],
      ['export', 'stale'],
      ['dependency', 'stale'],
    ]);
  });
});

describe('dead-code baseline growth guard', () => {
  const source = {
    entryKeys: deadCodeEntryKeys,
    file: 'scripts/architecture/dead-code.baseline.json',
    instead: 'delete it',
    name: 'dead code (knip)',
  };

  function baseline(snapshot: DeadCodeSnapshot): string {
    return JSON.stringify(snapshot);
  }

  it('counts one more unused export in a file as growth', () => {
    const growth = findRatchetGrowth(
      source,
      baseline({ ...EMPTY, unusedExports: { 'a.ts': 1 } }),
      baseline({ ...EMPTY, unusedExports: { 'a.ts': 2 } }),
    );

    expect(growth.map(({ added, key }) => [key, added])).toEqual([
      ['exports|a.ts', 1],
    ]);
  });

  it('allows the baseline to shrink', () => {
    expect(
      findRatchetGrowth(
        source,
        baseline({ ...EMPTY, unusedExports: { 'a.ts': 2 } }),
        baseline({ ...EMPTY, unusedExports: { 'a.ts': 1 } }),
      ),
    ).toEqual([]);
  });
});
