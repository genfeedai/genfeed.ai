import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  formatFinding,
  parseAddedLines,
  scanParts,
  scanStagedDiff,
  scanText,
  termHash,
} from './pr-text-gate.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const read = (file) => readFileSync(path.join(ROOT, file), 'utf8');
const rules = (text, options) => scanText(text, options).map((f) => f.rule);
// Names come from the comparison pages' data, so this file never spells one.
const NAMES = [
  ...read('apps/marketing/src/data/competitors.data.ts').matchAll(
    /^\s+name: '([^']+)'/gm,
  ),
].map((m) => m[1]);
const TERMS = JSON.parse(read('scripts/ci/pr-text-gate.terms.json'));
const isAmbiguous = (name) =>
  TERMS.competitors.some(
    (entry) => entry.sha256 === termHash(name) && entry.capitalized,
  );
const TWO_WORD = NAMES.find((name) => name.includes(' '));
const AMBIGUOUS = NAMES.find(isAmbiguous);

test('rejects an email address but not the project or placeholder ones', () => {
  assert.deepEqual(rules('reach jane.doe@gmail.com for details'), [
    'email address',
  ]);
  assert.deepEqual(rules('write to support@genfeed.ai or me@example.com'), []);
  assert.deepEqual(rules('1234+abc@users.noreply.github.com'), []);
  // Package pins and action refs are not addresses.
  assert.deepEqual(
    rules('bun@1.4.5 and actions/checkout@v7.0.1 and @genfeedai/ui'),
    [],
  );
});

test('git trailers keep their address, except for AI agents', () => {
  assert.deepEqual(
    rules('fix\n\nCo-authored-by: Real Person <real@person.dev>'),
    [],
  );
  assert.deepEqual(
    rules('fix\n\nSigned-off-by: Real Person <real@person.dev>'),
    [],
  );
  assert.deepEqual(
    rules('fix\n\nCo-Authored-By: Claude <noreply@anthropic.com>'),
    ['AI agent Co-Authored-By trailer'],
  );
  assert.deepEqual(
    rules('fix\n\nCo-authored-by: Cursor Agent <cursoragent@cursor.com>'),
    ['AI agent Co-Authored-By trailer'],
  );
});

test('rejects phone numbers and ignores dates, versions and addresses', () => {
  for (const phone of [
    '+1 415 555 2671',
    '+44 20 7946 0958',
    '(415) 555-2671',
    '415-555-2671',
  ]) {
    assert.deepEqual(rules(`call ${phone} today`), ['phone number'], phone);
  }
  for (const text of [
    'on 2026-12-04 at 10:00',
    'host 192.168.100.200',
    'version 1.2.3.4',
    'id 1700000000000',
    'sizes 1 2 3 4 5 6',
    'commit 0123456789abcdef0123456789abcdef01234567',
  ]) {
    assert.deepEqual(rules(text), [], text);
  }
});

test('rejects links into chat and support tools', () => {
  for (const link of [
    'https://acme.slack.com/archives/C0123/p1700',
    'https://discord.com/channels/1/2/3',
    'https://acme.zendesk.com/agent/tickets/9',
    'https://app.intercom.com/a/inbox/1',
    'https://wa.me/15555550123',
  ]) {
    assert.deepEqual(rules(`see ${link}`), ['chat or support tool link'], link);
  }
  assert.deepEqual(
    rules('see https://github.com/genfeedai/genfeed.ai/issues/1'),
    [],
  );
});

test('rejects private console, CRM, leads and delivery terms', () => {
  const cases = {
    'private term (private console)': 'the console.genfeed.ai operator console',
    'private term (CRM)': 'synced to the CRM',
    'private term (leads)': 'a lead pipeline view',
    'private term (done-for-you delivery)': 'our done-for-you service',
    'private term (sales)': 'for the sales funnel',
    'private term (customer detail)': 'the customer list',
    'private term (managed fleet)': 'a managed fleet',
  };
  for (const [rule, text] of Object.entries(cases)) {
    assert.ok(rules(text).includes(rule), `${rule}: ${text}`);
  }
  for (const ordinary of [
    'this leads to a bug',
    'the lead maintainer',
    'customer data and personal data stay out of the diff',
    'a console error in the browser',
  ]) {
    assert.deepEqual(rules(ordinary), [], ordinary);
  }
});

test('rejects competitor names by hash and never prints the match', () => {
  assert.ok(NAMES.length >= 10);
  for (const name of NAMES) {
    const findings = scanText(`compared with ${name} today`);
    assert.ok(
      findings.some((f) => f.rule === 'competitor name'),
      'a competitor on the comparison pages is missing from pr-text-gate.terms.json',
    );
    assert.ok(
      !formatFinding({ ...findings[0], label: 'PR body' })
        .toLowerCase()
        .includes(name.toLowerCase()),
    );
  }
});

test('names no competitor in the scanner, its terms or its test', () => {
  for (const file of [
    'scripts/ci/pr-text-gate.mjs',
    'scripts/ci/pr-text-gate.terms.json',
    'scripts/ci/pr-text-gate.test.mjs',
  ]) {
    const source = read(file).toLowerCase();
    for (const name of NAMES) {
      assert.ok(
        !new RegExp(`\\b${name.toLowerCase()}\\b`, 'u').test(source),
        `${file} names a competitor`,
      );
    }
  }
});

test('ignores code spans, fenced code and ordinary words for ambiguous names', () => {
  assert.ok(AMBIGUOUS, 'at least one competitor name is also a common word');
  const lower = AMBIGUOUS.toLowerCase();
  assert.deepEqual(
    rules(`use \`${AMBIGUOUS}.from(data)\` and ${AMBIGUOUS}.alloc`),
    [],
  );
  assert.deepEqual(rules(`a ${lower} of events`), []);
  assert.deepEqual(rules(`\`\`\`\nconst x = ${AMBIGUOUS}.from(y)\n\`\`\``), []);
  assert.deepEqual(rules(`the ${AMBIGUOUS} between releases`), [
    'competitor name',
  ]);
});

test('matches multi-word names however they are written', () => {
  assert.ok(TWO_WORD, 'a two-word competitor name exists');
  const [first, second] = TWO_WORD.split(' ');
  for (const text of [
    TWO_WORD,
    TWO_WORD.toLowerCase(),
    `${first}-${second}`,
    `${first}${second}`,
    `${first}_${second}`,
  ]) {
    assert.deepEqual(rules(`vs ${text}`), ['competitor name'], text);
  }
});

test('reports title, body and commit labels with line numbers', () => {
  const findings = scanParts([
    { label: 'PR title', text: 'feat: ok' },
    { label: 'PR body', text: 'fine\nmail a@b-corp.io' },
    {
      label: 'commit abc1234',
      text: 'x\n\nCo-Authored-By: Claude <noreply@anthropic.com>',
    },
  ]);
  assert.deepEqual(findings.map(formatFinding), [
    'PR body, line 2: email address',
    'commit abc1234, line 3: AI agent Co-Authored-By trailer',
  ]);
});

test('scans added Markdown lines only, without the competitor rule', () => {
  const diff = [
    'diff --git a/docs/a.md b/docs/a.md',
    '--- a/docs/a.md',
    '+++ b/docs/a.md',
    '@@ -1,0 +2,2 @@',
    '+mail jane@gmail.com',
    `+compared with ${AMBIGUOUS}`,
    'diff --git a/src/a.ts b/src/a.ts',
    '--- a/src/a.ts',
    '+++ b/src/a.ts',
    '@@ -1,0 +2 @@',
    '+const owner = "jane@gmail.com";',
  ].join('\n');
  assert.deepEqual(
    parseAddedLines(diff).map((f) => f.file),
    ['docs/a.md', 'src/a.ts'],
  );
  assert.deepEqual(scanStagedDiff(diff).map(formatFinding), [
    'docs/a.md, line 1: email address',
  ]);
});

test('hashes a term without punctuation or case', () => {
  assert.equal(termHash('Two Words'), termHash('two-words'));
  assert.match(termHash('x'), /^[0-9a-f]{64}$/);
});

test('the workflow judges the pull request with the default branch scanner', () => {
  const workflow = read('.github/workflows/pr-text-gate.yml');
  assert.match(
    workflow,
    /^ {2}pull_request_target:\n {4}types: \[opened, edited, synchronize, reopened\]$/m,
  );
  assert.match(
    workflow,
    /ref: \$\{\{ github\.event\.repository\.default_branch \}\}/,
  );
  assert.match(workflow, /persist-credentials: false/);
  assert.match(workflow, /^permissions: \{\}$/m);
  assert.doesNotMatch(workflow, /secrets\.|github\.event\.pull_request\.head/);
  assert.match(workflow, /name: PR Text Gate/);
});

test('hooks run the scan', () => {
  assert.match(
    read('.husky/commit-msg'),
    /pr-text-gate\.mjs --commit-msg "\$1"/,
  );
  assert.match(read('.husky/pre-commit'), /pr-text-gate\.mjs --staged/);
});
