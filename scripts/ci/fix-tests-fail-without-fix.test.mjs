import assert from 'node:assert/strict';
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import {
  alternateVitestConfigs,
  filesNotRun,
  groupByVitestRoot,
  hasOptOut,
  isDeclarationOnlyDiff,
  isFixTitle,
  isSourceFile,
  isUnitTestFile,
  parseNameStatus,
  planRevert,
  putBackDeletedFile,
} from './fix-tests-fail-without-fix.mjs';

describe('fix-tests-fail-without-fix', () => {
  it('runs only for fix pull requests', () => {
    assert.equal(isFixTitle('fix(posts): keep published text'), true);
    assert.equal(isFixTitle('fix!: drop the old route'), true);
    assert.equal(isFixTitle('feat(posts): add drafts'), false);
    assert.equal(isFixTitle('refactor: fix naming'), false);
  });

  it('honours the opt-out trailer only with a reason', () => {
    assert.equal(hasOptOut('fix: x\n\nFix-Tests: none - migration only'), true);
    assert.equal(hasOptOut('fix: x\n\nFix-Tests: none'), false);
  });

  it('puts back a deleted file whose folder went with it, then removes both', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'put-back-'));
    try {
      const file = path.join(root, 'listeners/nested/old.ts');
      const undo = putBackDeletedFile(file, 'old');
      assert.equal(readFileSync(file, 'utf8'), 'old');
      undo();
      assert.deepEqual(readdirSync(root), []);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('keeps the other files of a folder that still exists', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'put-back-'));
    try {
      writeFileSync(path.join(root, 'kept.ts'), 'kept');
      putBackDeletedFile(path.join(root, 'old.ts'), 'old')();
      assert.deepEqual(readdirSync(root), ['kept.ts']);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('splits renames into a removed and an added file', () => {
    assert.deepEqual(
      parseNameStatus(
        'M\tapps/a.ts\nR087\tapps/old.ts\tapps/new.ts\nA\tapps/a.spec.ts\n',
      ),
      [
        { file: 'apps/a.ts', status: 'M' },
        { file: 'apps/old.ts', status: 'D' },
        { file: 'apps/new.ts', status: 'A' },
        { file: 'apps/a.spec.ts', status: 'A' },
      ],
    );
  });

  it('tells unit tests from source, fixtures, configs and slower suites', () => {
    assert.equal(isUnitTestFile('apps/server/api/src/x.service.spec.ts'), true);
    assert.equal(isUnitTestFile('apps/web/src/A.test.tsx'), true);
    assert.equal(isUnitTestFile('apps/server/api/src/x.e2e-spec.ts'), false);
    assert.equal(
      isUnitTestFile('apps/server/api/test/integration/x.integration.spec.ts'),
      false,
    );
    assert.equal(
      isUnitTestFile('apps/server/api/src/x.postgres.spec.ts'),
      false,
    );
    assert.equal(isUnitTestFile('playwright/e2e/tests/a.spec.ts'), false);
    assert.equal(isSourceFile('apps/server/api/src/x.service.ts'), true);
    assert.equal(isSourceFile('apps/server/api/src/x.service.spec.ts'), false);
    assert.equal(isSourceFile('packages/a/src/x.fixture.ts'), false);
    assert.equal(isSourceFile('apps/web/vitest.config.mts'), false);
    assert.equal(isSourceFile('packages/a/src/types.d.ts'), false);
  });

  it('plans the tests to run and the source to put back', () => {
    assert.deepEqual(
      planRevert([
        { file: 'apps/server/api/src/runner.ts', status: 'M' },
        { file: 'apps/server/api/src/helper.ts', status: 'A' },
        { file: 'apps/server/api/src/runner.spec.ts', status: 'M' },
        { file: 'apps/server/api/src/gone.spec.ts', status: 'D' },
        { file: 'docs/notes.md', status: 'M' },
      ]),
      {
        sources: [
          { file: 'apps/server/api/src/runner.ts', status: 'M' },
          { file: 'apps/server/api/src/helper.ts', status: 'A' },
        ],
        tests: ['apps/server/api/src/runner.spec.ts'],
      },
    );
  });

  it('groups tests under the nearest Vitest config', () => {
    const configs = new Set([
      'apps/server/api/vitest.config.ts',
      'apps/web/vitest.config.mts',
    ]);
    assert.deepEqual(
      [
        ...groupByVitestRoot(
          [
            'apps/server/api/src/a.spec.ts',
            'apps/server/api/src/b/c.spec.ts',
            'apps/web/src/D.test.tsx',
            'packages/none/src/e.spec.ts',
          ],
          (file) => configs.has(file),
        ),
      ],
      [
        ['apps/server/api', ['src/a.spec.ts', 'src/b/c.spec.ts']],
        ['apps/web', ['src/D.test.tsx']],
      ],
    );
  });

  it('finds the other Vitest configs a skipped spec may run under', () => {
    assert.deepEqual(
      alternateVitestConfigs([
        'vitest.config.ts',
        'vitest.cron.config.ts',
        'vitest.config.e2e.ts',
        'vite.config.ts',
        'package.json',
      ]),
      ['vitest.config.e2e.ts', 'vitest.cron.config.ts'],
    );
  });

  it('lists the changed specs a Vitest run did not reach', () => {
    const root = '/repo/apps/server/workers';
    const report = {
      testResults: [{ name: `${root}/src/services/a.spec.ts` }],
    };
    assert.deepEqual(
      filesNotRun(
        root,
        ['src/services/a.spec.ts', 'src/crons/b/b.spec.ts'],
        report,
      ),
      ['src/crons/b/b.spec.ts'],
    );
    assert.deepEqual(filesNotRun(root, ['src/a.spec.ts'], null), [
      'src/a.spec.ts',
    ]);
  });

  it('skips a file whose diff only declares types, members, imports or comments', () => {
    assert.equal(
      isDeclarationOnlyDiff(
        [
          '+++ b/apps/x.ts',
          "+import type { Grant } from './grant';",
          '+  /** Only a published caption edit rewrites published text. */',
          '+  isPublishedCaptionEdit?: boolean;',
        ].join('\n'),
      ),
      true,
    );
    // An optional parameter of a callback type is a type: no `?:` in a literal.
    assert.equal(
      isDeclarationOnlyDiff(
        ['+++ b/apps/x.ts', '+    usage?: ReportedTextUsage,'].join('\n'),
      ),
      true,
    );
    // An object literal property is logic: the service passes the flag on.
    assert.equal(
      isDeclarationOnlyDiff(
        '+++ b/apps/x.ts\n+          isPublishedCaptionEdit: edit.isPublishedCaptionEdit,',
      ),
      false,
    );
    assert.equal(
      isDeclarationOnlyDiff(
        '+++ b/apps/x.ts\n+    noteResearchRunStarted(job.organizationId);',
      ),
      false,
    );
  });
});
