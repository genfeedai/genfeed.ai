import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { verifyFrontendCompatibility } from './verify-frontend-compatibility.mjs';

const repository = '123456789012.dkr.ecr.eu-west-1.amazonaws.com/server';

// Real git history; ECS and the registry answer with one live image per commit.
function setup(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'frontend-compat-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) =>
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
  const commit = (files) => {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(cwd, path)), { recursive: true });
      writeFileSync(join(cwd, path), content);
    }
    git('add', '-A');
    git('commit', '-m', 'change');
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q', '-b', 'master');
  const base = commit({ 'apps/server/api.ts': '1', 'apps/app/page.tsx': '1' });

  const verify = (sourceSha, live) =>
    verifyFrontendCompatibility({
      cluster: 'cluster',
      services: ['api'],
      repository,
      sourceSha,
      execute: (command, args) => {
        if (command === 'git') return args[0] === 'fetch' ? '' : git(...args);
        if (command === 'docker') {
          const sha = live[Number.parseInt(args[3].slice(-64), 16)];
          return JSON.stringify({
            config: {
              Labels: { 'org.opencontainers.image.revision': sha },
            },
          });
        }
        if (args.includes('describe-services'))
          return JSON.stringify({
            services: [
              {
                desiredCount: 1,
                taskDefinition: '0',
                deployments: live.map((_, index) => ({
                  status: index ? 'ACTIVE' : 'PRIMARY',
                  taskDefinition: String(index),
                })),
              },
            ],
          });
        if (args.includes('describe-task-definition')) {
          const index = args[args.indexOf('--task-definition') + 1];
          return JSON.stringify({
            taskDefinition: {
              containerDefinitions: [
                { image: `${repository}@sha256:${index.padStart(64, '0')}` },
              ],
            },
          });
        }
        if (args.includes('list-tasks'))
          return JSON.stringify({ taskArns: [] });
        throw new Error(`unexpected ${command} ${args}`);
      },
    });
  return { base, commit, git, verify };
}

test('lets a frontend change ship on the live server', (t) => {
  const { base, commit, verify } = setup(t);
  const source = commit({
    'apps/app/page.tsx': '2',
    'apps/server/api.test.ts': 'tests do not ship',
  });
  assert.deepEqual(verify(source, [base]), { live: [base] });
});

test('stops a frontend built against server code production lacks', (t) => {
  const { base, commit, verify } = setup(t);
  for (const path of ['apps/server/api.ts', 'packages/contracts/src/a.ts']) {
    const source = commit({ 'apps/app/page.tsx': path, [path]: 'new' });
    assert.throws(
      () => verify(source, [base]),
      (error) => error.message.includes(path),
    );
  }
});

test('accepts server code that already shipped on its own, or is newer', (t) => {
  const { base, commit, git, verify } = setup(t);
  const source = commit({ 'apps/server/api.ts': '2' });
  git('checkout', '-q', '-b', 'hotfix', base);
  const hotfix = commit({
    'apps/server/api.ts': '2',
    'apps/server/other.ts': 'only on the server',
  });
  assert.deepEqual(verify(source, [hotfix]), { live: [hotfix] });
  // The frontend is older than the server.
  assert.deepEqual(verify(base, [source]), { live: [source] });
});

test('checks every live image during a rollout', (t) => {
  const { base, commit, verify } = setup(t);
  const source = commit({ 'apps/server/api.ts': '2' });
  assert.throws(() => verify(source, [source, base]), /lacks 1 server-side/);
});
