import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const read = (file) => readFileSync(path.join(ROOT, file), 'utf8');

const config = read('.github/dependency-review-config.yml');

const listUnder = (key) => {
  const lines = config.split('\n');
  const start = lines.findIndex((line) => line === `${key}:`);
  assert.notEqual(start, -1, `${key} is missing`);
  const entries = [];
  for (const [offset, line] of lines.slice(start + 1).entries()) {
    if (/^\S/.test(line)) break;
    const match = line.match(/^ {2}- (\S+)$/);
    if (match) entries.push({ line: start + 1 + offset, value: match[1] });
  }
  return entries;
};

test('the review job reads the licence policy from the config file', () => {
  const workflow = read('.github/workflows/dependency-review.yml');
  assert.match(
    workflow,
    /uses: actions\/dependency-review-action@[0-9a-f]{40}[\s\S]*config-file: \.\/\.github\/dependency-review-config\.yml/,
  );
});

test('the allowlist holds only licences that combine with AGPL-3.0-or-later', () => {
  const allowed = listUnder('allow-licenses').map((entry) => entry.value);
  assert.ok(allowed.includes('MIT') && allowed.includes('AGPL-3.0-or-later'));
  assert.equal(new Set(allowed).size, allowed.length, 'no duplicates');

  const incompatible =
    /^(GPL-2\.0|LGPL-2\.0|LGPL-2\.1-only|SSPL|BUSL|Elastic|CC-BY-NC|CC-BY-ND|Commons-Clause|FSL|Proprietary|NOASSERTION|EPL|CDDL|CPAL|OSL)/;
  for (const licence of allowed) {
    assert.doesNotMatch(
      licence,
      incompatible,
      `${licence} does not combine with AGPL-3.0-or-later`,
    );
  }
});

test('each exempt package is a versionless npm purl under a reason comment', () => {
  const lines = config.split('\n');
  const exempt = listUnder('allow-dependencies-licenses');
  assert.ok(exempt.length > 0);

  for (const { line, value } of exempt) {
    assert.match(value, /^pkg:npm\/(%40[\w.-]+\/)?[\w.-]+$/, value);

    let above = line - 1;
    while (/^ {2}- /.test(lines[above] ?? '')) above -= 1;
    assert.match(
      lines[above] ?? '',
      /^ {2}#/,
      `${value} needs a comment above its group saying why it is exempt`,
    );
  }
});
