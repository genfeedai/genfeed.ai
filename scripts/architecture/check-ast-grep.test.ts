import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { compareToBaseline, countHits } from './check-ast-grep';

const ROOT = path.resolve(import.meta.dirname, '../..');
const hit = (file: string, ruleId = 'rule-a') => ({ file, ruleId });

describe('ast-grep baseline ratchet', () => {
  it('counts hits per rule and file', () => {
    expect(
      countHits([hit('a.ts'), hit('a.ts'), hit('b.ts'), hit('a.ts', 'rule-b')]),
    ).toEqual({
      'rule-a': { 'a.ts': 2, 'b.ts': 1 },
      'rule-b': { 'a.ts': 1 },
    });
  });

  it('passes when every file is at or under its baseline', () => {
    expect(
      compareToBaseline([hit('a.ts')], { 'rule-a': { 'a.ts': 1 } }),
    ).toEqual([]);
  });

  it('fails on a new hit in a baselined file and on a hit in a new file', () => {
    const violations = compareToBaseline(
      [hit('a.ts'), hit('a.ts'), hit('new.ts')],
      { 'rule-a': { 'a.ts': 1 } },
    );

    expect(violations.map((v) => v.kind)).toEqual(['grown', 'grown']);
    expect(violations[0]?.message).toContain('a.ts: 1 new rule-a hit(s)');
    expect(violations[1]?.message).toContain('new.ts: 1 new rule-a hit(s)');
  });

  it('fails a rule that has no baseline at all', () => {
    expect(compareToBaseline([hit('a.ts', 'rule-z')], {})).toHaveLength(1);
  });

  it('fails when a baselined count is higher than what remains', () => {
    const violations = compareToBaseline([hit('a.ts')], {
      'rule-a': { 'a.ts': 3, 'gone.ts': 1 },
    });

    expect(violations.map((v) => v.kind)).toEqual(['stale', 'stale']);
  });

  it('judges staleness only on a full scan', () => {
    expect(
      compareToBaseline([], { 'rule-a': { 'a.ts': 1 } }, new Set(['a.ts'])),
    ).toEqual([]);
  });
});

describe('the model id rule', () => {
  function scanRepoFile(file: string, cwd = ROOT): number {
    const result = spawnSync(
      path.join(ROOT, 'node_modules/.bin/ast-grep'),
      ['scan', '-c', path.join(ROOT, 'sgconfig.yml'), '--json=stream', file],
      { cwd, encoding: 'utf8' },
    );
    return result.stdout
      .split('\n')
      .filter(
        (line) =>
          line && JSON.parse(line).ruleId === 'ts-no-hardcoded-model-id',
      ).length;
  }

  it('does not flag the catalog that holds the ids', () => {
    const catalog = 'packages/contracts/src/constants/model-keys.constant.ts';

    expect(readFileSync(path.join(ROOT, catalog), 'utf8')).toContain(
      "'google/veo-3'",
    );
    expect(scanRepoFile(catalog)).toBe(0);
  });

  it('flags a literal model id in application code', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'model-id-'));
    const file = 'apps/example/model.ts';

    try {
      mkdirSync(path.join(root, path.dirname(file)), { recursive: true });
      writeFileSync(path.join(root, file), "const model = 'google/veo-3';");
      expect(scanRepoFile(file, root)).toBe(1);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });
});
