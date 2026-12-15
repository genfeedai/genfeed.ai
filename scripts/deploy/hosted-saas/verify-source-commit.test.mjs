import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { verifySourceCommit } from './verify-source-commit.mjs';

const file = (changes = {}) =>
  Array.from({ length: 40 }, (_, line) => changes[line] ?? `line ${line}`).join(
    '\n',
  );

// A real origin. `live` is the deployed commit; master then moves on with an
// unrelated change above the fix (so line numbers differ) and the fix itself.
function repository(t) {
  const root = mkdtempSync(join(tmpdir(), 'source-commit-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const origin = join(root, 'origin');
  const run = (cwd, ...args) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.com',
        '-c',
        'commit.gpgsign=false',
        '-c',
        'core.hooksPath=/dev/null',
        ...args,
      ],
      { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    ).trim();
  const git = (...args) => run(origin, ...args);
  const write = (name, content) => writeFileSync(join(origin, name), content);
  const commit = (message) => {
    git('add', '-A');
    git('commit', '--allow-empty', '-m', message);
    return git('rev-parse', 'HEAD');
  };

  run(root, 'init', '-q', '-b', 'master', origin);
  git('config', 'uploadpack.allowAnySHA1InWant', 'true');
  write('api.ts', file());
  write('logo.bin', Buffer.from([0, 1, 2, 3]));
  const live = commit('live');
  write('api.ts', `added\nabove\n${file()}`);
  const unrelated = commit('unrelated');
  write('api.ts', `added\nabove\n${file({ 30: '  fixed' })}`);
  const fix = commit('fix');
  write('logo.bin', Buffer.from([0, 9, 9, 9]));
  const binary = commit('binary');
  run(root, 'clone', '-q', origin, 'clone');
  git('checkout', '-q', '-b', 'hotfix', live);

  return {
    binary,
    commit,
    fix,
    git,
    live,
    origin,
    unrelated,
    write,
    verify: (sourceSha, options = {}) =>
      verifySourceCommit({ sourceSha, cwd: join(root, 'clone'), ...options }),
  };
}

test('accepts any commit on master, for a release too', (t) => {
  const { live, fix, verify } = repository(t);
  for (const sha of [live, fix])
    assert.deepEqual(verify(sha, { releaseTag: 'v1.2.3' }), {
      hotfix: false,
      picks: [],
    });
});

test('accepts exact picks, even where line numbers moved', (t) => {
  const { git, fix, binary, verify } = repository(t);
  git('cherry-pick', fix, binary);
  const [second, first] = git('rev-list', '-n', '2', 'HEAD').split('\n');
  assert.deepEqual(verify(second), {
    hotfix: true,
    picks: [
      { commit: first, original: fix },
      { commit: second, original: binary },
    ],
  });
});

test('a release never ships a hotfix branch', (t) => {
  const { git, fix, verify } = repository(t);
  git('cherry-pick', fix);
  assert.throws(
    () => verify(git('rev-parse', 'HEAD'), { releaseTag: 'v1.2.3' }),
    /must ship a commit on master/,
  );
});

test('refuses every commit that is not an exact copy', async (t) => {
  const cases = {
    'a changed line': ({ write }) =>
      write('api.ts', file({ 30: '  fixed differently' })),
    'a whitespace-only difference': ({ write }) =>
      write('api.ts', file({ 30: '    fixed' })),
    'an extra file': ({ write }) => write('extra.ts', 'extra'),
    'a changed file mode': ({ origin }) =>
      chmodSync(join(origin, 'api.ts'), 0o755),
  };
  for (const [name, edit] of Object.entries(cases))
    await t.test(name, (t) => {
      const repo = repository(t);
      repo.git('cherry-pick', repo.fix);
      edit(repo);
      repo.git('add', '-A');
      repo.git('commit', '--amend', '--no-edit');
      assert.throws(
        () => repo.verify(repo.git('rev-parse', 'HEAD')),
        /not an exact copy of a commit on master/,
      );
    });

  await t.test('different binary content', (t) => {
    const { write, commit, verify } = repository(t);
    write('logo.bin', Buffer.from([0, 9, 9, 8]));
    assert.throws(() => verify(commit('binary')), /not an exact copy/);
  });

  await t.test('a commit of its own after a valid pick', (t) => {
    const { git, fix, write, commit, verify } = repository(t);
    git('cherry-pick', fix);
    write('extra.ts', 'extra');
    assert.throws(() => verify(commit('fix')), /not an exact copy/);
  });
});

test('refuses a bad commit hidden under a valid pick', (t) => {
  const { git, fix, write, commit, verify } = repository(t);
  write('extra.ts', 'extra');
  commit('sneaky');
  git('cherry-pick', fix);
  assert.throws(() => verify(git('rev-parse', 'HEAD')), /not an exact copy/);
});

test('refuses merges and empty commits', (t) => {
  const { git, fix, commit, verify } = repository(t);
  const empty = commit('empty');
  assert.throws(() => verify(empty), /changes nothing/);
  git('reset', '-q', '--hard', 'HEAD~1');
  git('merge', '-q', '--no-ff', '-m', 'merge', fix);
  assert.throws(() => verify(git('rev-parse', 'HEAD')), /is a merge/);
});

test('refuses a commit that only looks like master by name', (t) => {
  const { verify } = repository(t);
  for (const sha of ['master', 'abc1234', '', undefined])
    assert.throws(() => verify(sha), /Invalid source SHA/);
});
