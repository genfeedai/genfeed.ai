import { spawnSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  compareToBaseline,
  countHits,
  hitsFromReport,
  isInScope,
} from './check-promise-lint';

const ROOT = path.resolve(import.meta.dirname, '../..');
const hit = (file: string, ruleId = 'noMisusedPromises') => ({ file, ruleId });

describe('promise lint scope', () => {
  it('covers server and package source, not tests or other apps', () => {
    expect(isInScope('apps/server/api/src/a.service.ts')).toBe(true);
    expect(isInScope('packages/ui/src/Card.tsx')).toBe(true);
    expect(isInScope('apps/web/app/page.tsx')).toBe(false);
    expect(isInScope('packages/pricing/src/a.property.spec.ts')).toBe(false);
    expect(isInScope('packages/harness/__tests__/a.ts')).toBe(false);
    expect(isInScope('apps/server/api/test/integration/a.fixture.ts')).toBe(
      false,
    );
  });

  it('reads only the two promise rules from a Biome report', () => {
    expect(
      hitsFromReport({
        diagnostics: [
          {
            category: 'lint/nursery/noFloatingPromises',
            location: { path: { file: 'packages/a/src/a.ts' } },
          },
          {
            category: 'lint/nursery/noMisusedPromises',
            location: { path: { file: 'packages/a/src/spec.test.ts' } },
          },
          {
            category: 'lint/style/useConst',
            location: { path: { file: 'packages/a/src/a.ts' } },
          },
          { category: 'deserialize' },
        ],
      }),
    ).toEqual([{ file: 'packages/a/src/a.ts', ruleId: 'noFloatingPromises' }]);
  });
});

describe('promise lint baseline ratchet', () => {
  it('counts hits per rule and file', () => {
    expect(
      countHits([hit('a.ts'), hit('a.ts'), hit('a.ts', 'noFloatingPromises')]),
    ).toEqual({
      noFloatingPromises: { 'a.ts': 1 },
      noMisusedPromises: { 'a.ts': 2 },
    });
  });

  it('passes at or under the baseline', () => {
    expect(
      compareToBaseline([hit('a.ts')], { noMisusedPromises: { 'a.ts': 1 } }),
    ).toEqual([]);
  });

  it('fails on a new hit, including a floating promise with no baseline', () => {
    const violations = compareToBaseline(
      [hit('a.ts'), hit('a.ts'), hit('b.ts', 'noFloatingPromises')],
      { noMisusedPromises: { 'a.ts': 1 } },
    );
    expect(violations.map((v) => v.kind)).toEqual(['grown', 'grown']);
  });

  it('fails when the baseline is higher than what remains, on a full scan only', () => {
    const baseline = { noMisusedPromises: { 'a.ts': 2 } };
    expect(compareToBaseline([hit('a.ts')], baseline)[0]?.kind).toBe('stale');
    expect(
      compareToBaseline([hit('a.ts')], baseline, new Set(['a.ts'])),
    ).toEqual([]);
  });

  it('keeps floating promises out of the committed baseline', () => {
    const baseline = JSON.parse(
      readFileSync(
        path.join(ROOT, 'scripts/architecture/promise-lint.baseline.json'),
        'utf8',
      ),
    ) as Record<string, unknown>;
    expect(Object.keys(baseline)).toEqual(['noMisusedPromises']);
  });
});

describe('promise lint scan', () => {
  const probe = 'packages/helpers/src/promise-lint-probe.ts';
  const scan = (source: string) => {
    writeFileSync(path.join(ROOT, probe), source);
    try {
      return spawnSync(
        'bun',
        ['scripts/architecture/check-promise-lint.ts', '--files', probe],
        { cwd: ROOT, encoding: 'utf8' },
      );
    } finally {
      rmSync(path.join(ROOT, probe), { force: true });
    }
  };

  it('fails a staged file that leaves a promise floating', () => {
    const result = scan(
      'export async function load(): Promise<void> {}\nexport function run(): void {\n  load();\n}\n',
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('noFloatingPromises');
    expect(result.stderr).toContain(
      `bun run biome lint --only=nursery/noFloatingPromises ${probe}`,
    );
  }, 120_000);

  it('passes a staged file that awaits or marks it deliberately', () => {
    const result = scan(
      'export async function load(): Promise<void> {}\nexport async function run(): Promise<void> {\n  await load();\n  void load();\n}\n',
    );
    expect(result.status).toBe(0);
  }, 120_000);
});
