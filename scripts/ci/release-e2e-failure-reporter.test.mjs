import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  AREA_INFRA,
  BLAST_RADIUS_INFRA,
  ISSUE_TYPE_BUG,
  PRIORITY_P0,
} from './genfeed-project-board.mjs';
import {
  buildReleaseE2eFailureBody,
  RELEASE_E2E_FAILURE_LABEL,
  reportReleaseE2eFailure,
  resolveReleaseE2eFailure,
} from './release-e2e-failure-reporter.mjs';

function createGithubMock({
  openIssues = [],
  createNumber = 99,
  labelsApplied = [RELEASE_E2E_FAILURE_LABEL],
  latestReleaseTag = 'v0.3.19',
} = {}) {
  const comments = [];
  const created = [];
  const updates = [];
  const graphqlCalls = [];
  const labelCalls = [];

  const github = {
    paginate: async (_fn, params) => {
      if (params.state === 'open') {
        return openIssues;
      }
      return [];
    },
    rest: {
      repos: {
        getLatestRelease: async () => ({
          data: { tag_name: latestReleaseTag },
        }),
      },
      issues: {
        listForRepo: async () => ({ data: openIssues }),
        getLabel: async () => ({ data: { name: RELEASE_E2E_FAILURE_LABEL } }),
        createLabel: async () => {
          throw new Error('createLabel should not run when getLabel succeeds');
        },
        createComment: async (payload) => {
          comments.push(payload);
          return { data: {} };
        },
        create: async (payload) => {
          created.push(payload);
          return {
            data: {
              number: createNumber,
              node_id: `ISSUE_NODE_${createNumber}`,
            },
          };
        },
        // Mirrors the real endpoint: it returns the issue's labels AFTER the
        // add, which is the only trustworthy signal that the label landed.
        addLabels: async (payload) => {
          labelCalls.push(payload);
          return { data: labelsApplied.map((name) => ({ name })) };
        },
        get: async ({ issue_number }) => ({
          data: {
            number: issue_number,
            node_id: `ISSUE_NODE_${issue_number}`,
          },
        }),
        update: async (payload) => {
          updates.push(payload);
          return { data: {} };
        },
      },
    },
    graphql: async (query, vars) => {
      graphqlCalls.push({ query, vars });
      if (query.includes('updateIssue(')) {
        return {
          updateIssue: {
            issue: {
              id: vars.issueId,
              issueType: { id: ISSUE_TYPE_BUG },
              issueFieldValues: {
                nodes: [
                  { field: { name: 'Priority' }, value: PRIORITY_P0 },
                  { field: { name: 'Area' }, value: AREA_INFRA },
                  {
                    field: { name: 'Blast radius' },
                    value: BLAST_RADIUS_INFRA,
                  },
                ],
              },
            },
          },
        };
      }
      if (query.includes('addProjectV2ItemById')) {
        return {
          addProjectV2ItemById: { item: { id: 'PROJECT_ITEM_1' } },
        };
      }
      return {
        unexpectedMutation: true,
      };
    },
  };

  return { github, comments, created, labelCalls, updates, graphqlCalls };
}

test('buildReleaseE2eFailureBody names Priority as native issue metadata', () => {
  const body = buildReleaseE2eFailureBody({
    date: '2026-07-28',
    releaseTag: 'v0.1.3',
    imageTag: '0.1.3',
    runUrl: 'https://example.test/run/1',
    failureClass: 'missing-install-assets',
  });

  assert.match(body, /v0\.1\.3/);
  assert.match(body, /missing-install-assets/);
  assert.match(body, /Priority = P0/);
  assert.doesNotMatch(body, /P0 status/);
});

test('repository credentials label new and existing trackers while project credentials triage', async () => {
  for (const openIssues of [[], [{ number: 42 }]]) {
    const repository = createGithubMock({ openIssues });
    const project = createGithubMock();
    await reportReleaseE2eFailure({
      github: repository.github,
      projectGithub: project.github,
      owner: 'genfeedai',
      repo: 'genfeed.ai',
      body: 'Failure',
      date: '2026-09-17',
      core: { info() {}, warning() {} },
    });
    assert.equal(repository.labelCalls.length, openIssues.length === 0 ? 1 : 0);
    assert.equal(project.labelCalls.length, 0);
    assert.equal(repository.graphqlCalls.length, 0);
    assert.ok(project.graphqlCalls.length > 0);
  }
});

test('reportReleaseE2eFailure comments existing open tracker and re-asserts P0', async () => {
  const { github, comments, created, graphqlCalls } = createGithubMock({
    openIssues: [{ number: 2079, pull_request: undefined }],
  });
  const logs = [];

  const result = await reportReleaseE2eFailure({
    github,
    owner: 'genfeedai',
    repo: 'genfeed.ai',
    body: 'failed again',
    date: '2026-07-28',
    core: { info: (m) => logs.push(m), warning: (m) => logs.push(m) },
  });

  assert.equal(result.action, 'commented');
  assert.equal(result.issueNumber, 2079);
  assert.equal(created.length, 0);
  assert.equal(comments[0].issue_number, 2079);
  assert.ok(graphqlCalls.some((c) => c.query.includes('addProjectV2ItemById')));
  assert.ok(
    graphqlCalls.some(
      (c) =>
        c.vars?.issueTypeId === ISSUE_TYPE_BUG &&
        c.vars?.priority === PRIORITY_P0,
    ),
  );
});

test('reportReleaseE2eFailure creates tracker, sets native metadata, and adds it to the project', async () => {
  const { github, created, labelCalls, graphqlCalls } = createGithubMock({
    openIssues: [],
  });

  const result = await reportReleaseE2eFailure({
    github,
    owner: 'genfeedai',
    repo: 'genfeed.ai',
    body: 'first failure',
    date: '2026-07-26',
    core: { info: () => {}, warning: () => {} },
  });

  assert.equal(result.action, 'created');
  assert.equal(result.issueNumber, 99);
  assert.match(created[0].title, /2026-07-26/);

  // The label is applied through addLabels, never left to create-time labels:
  // GitHub silently drops that field for a token without push access, and an
  // unlabeled tracker is invisible to both the dedupe and the resolve path.
  assert.equal(labelCalls.length, 1);
  assert.equal(labelCalls[0].issue_number, 99);
  assert.deepEqual(labelCalls[0].labels, [RELEASE_E2E_FAILURE_LABEL]);

  const nativeUpdate = graphqlCalls.find((c) =>
    c.query.includes('updateIssue('),
  );
  assert.equal(nativeUpdate.vars.issueTypeId, ISSUE_TYPE_BUG);
  assert.equal(nativeUpdate.vars.priority, PRIORITY_P0);
  assert.equal(nativeUpdate.vars.area, AREA_INFRA);
  assert.equal(nativeUpdate.vars.blastRadius, BLAST_RADIUS_INFRA);
  assert.ok(graphqlCalls.some((c) => c.query.includes('addProjectV2ItemById')));
  assert.equal(
    graphqlCalls.some((c) => c.query.includes('updateProjectV2ItemFieldValue')),
    false,
  );
});

test('reportReleaseE2eFailure fails loudly when the tracker label does not land', async () => {
  // The silent-drop case: the issue is filed, the label is not, and nothing
  // downstream can ever find it again. Surfacing that as a red job is the
  // point — a silently unlabeled tracker looks like success.
  const { github, created, graphqlCalls } = createGithubMock({
    openIssues: [],
    labelsApplied: [],
  });

  await assert.rejects(
    reportReleaseE2eFailure({
      github,
      owner: 'genfeedai',
      repo: 'genfeed.ai',
      body: 'first failure',
      date: '2026-07-26',
      core: { info: () => {}, warning: () => {} },
    }),
    new RegExp(`missing the ${RELEASE_E2E_FAILURE_LABEL} label`),
  );

  assert.equal(created.length, 1);
  // An unfindable tracker must not be promoted onto the board as if it were fine.
  assert.equal(graphqlCalls.length, 0);
});

test('reportReleaseE2eFailure files the issue and warns once, without failing the job, when triage GraphQL is permission-denied', async () => {
  // Regression test for #5204: the reporter token (Genfeed bot App) can
  // lack the org-level scopes for native issue metadata / Project #12. That
  // must degrade to a single actionable warning, not fail the job — the
  // tracker issue itself was already created by this point.
  const { github, created } = createGithubMock({ openIssues: [] });
  github.graphql = async () => {
    throw new Error('Resource not accessible by integration');
  };
  const warnings = [];

  const result = await reportReleaseE2eFailure({
    github,
    owner: 'genfeedai',
    repo: 'genfeed.ai',
    body: 'first failure',
    date: '2026-07-26',
    core: {
      info: () => {},
      warning: (m) => warnings.push(m),
    },
  });

  assert.equal(result.action, 'created');
  assert.equal(created.length, 1);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /not authorized/);
});

const RELEASE_E2E_WORKFLOW = readFileSync(
  fileURLToPath(
    new URL(
      '../../.github/workflows/e2e-selfhosted-release.yml',
      import.meta.url,
    ),
  ),
  'utf8',
);

test('release failure step separates repository writes from project credentials', () => {
  const step = RELEASE_E2E_WORKFLOW.split(
    '- name: Open or update tracking issue (Priority P0)',
  )[1];
  assert.match(step, /REPOSITORY_TOKEN: \$\{\{ github.token \}\}/u);
  assert.match(
    step,
    /github-token: \$\{\{ steps\.reporter-token\.outputs\.token \}\}/u,
  );
  assert.match(
    RELEASE_E2E_WORKFLOW,
    /- name: Mint reporter token \(Genfeed bot App\)\n\s+id: reporter-token\n\s+uses: \.\/\.github\/actions\/reporter-token\n\s+with:\n\s+client-id: \$\{\{ secrets\.GENFEED_BOT_CLIENT_ID \}\}\n\s+private-key: \$\{\{ secrets\.GENFEED_BOT_PRIVATE_KEY \}\}\n/u,
    'reporter token must be minted from the Genfeed bot App',
  );
  assert.ok(
    RELEASE_E2E_WORKFLOW.indexOf('actions/checkout@') <
      RELEASE_E2E_WORKFLOW.indexOf('uses: ./.github/actions/reporter-token'),
    'the composite action is local, so the repository must be checked out first',
  );
  assert.doesNotMatch(RELEASE_E2E_WORKFLOW, /CONSOLE_DEPLOY_TOKEN/u);
  assert.match(step, /github: getOctokit\(process\.env\.REPOSITORY_TOKEN\)/u);
  assert.match(step, /projectGithub: github/u);
  assert.doesNotMatch(step, /continue-on-error:/u);
});

test('resolveReleaseE2eFailure closes all open trackers when the latest release is green', async () => {
  const { github, comments, updates } = createGithubMock({
    openIssues: [{ number: 2079 }, { number: 2100 }],
  });

  const result = await resolveReleaseE2eFailure({
    github,
    owner: 'genfeedai',
    repo: 'genfeed.ai',
    body: 'green',
    releaseTag: 'v0.3.19',
    core: { info: () => {}, warning: () => {} },
  });

  assert.equal(result.action, 'closed');
  assert.deepEqual(result.closed, [2079, 2100]);
  assert.equal(comments.length, 2);
  assert.equal(updates.length, 2);
  assert.equal(updates[0].state, 'closed');
  assert.equal(updates[0].state_reason, 'completed');
});

for (const [name, releaseTag] of [
  ['an older release', 'v0.3.10'],
  ['an unresolved tag', undefined],
]) {
  test(`resolveReleaseE2eFailure leaves trackers open after a green run of ${name}`, async () => {
    const { github, comments, updates } = createGithubMock({
      openIssues: [{ number: 2079 }],
      latestReleaseTag: 'v0.3.19',
    });

    const result = await resolveReleaseE2eFailure({
      github,
      owner: 'genfeedai',
      repo: 'genfeed.ai',
      body: 'green',
      releaseTag,
      core: { info: () => {}, warning: () => {} },
    });

    assert.equal(result.action, 'skipped');
    assert.deepEqual(result.closed, []);
    assert.equal(comments.length, 0);
    assert.equal(updates.length, 0);
  });
}

test('the success reporter passes the tested release tag', () => {
  const step = RELEASE_E2E_WORKFLOW.split(
    '- name: Close open release-e2e trackers',
  )[1];
  assert.match(step, /releaseTag: process\.env\.RELEASE_TAG,/u);
});

test('resolveReleaseE2eFailure is a noop when nothing is open', async () => {
  const { github, comments, updates } = createGithubMock({ openIssues: [] });

  const result = await resolveReleaseE2eFailure({
    github,
    owner: 'genfeedai',
    repo: 'genfeed.ai',
    body: 'green',
    releaseTag: 'v0.3.19',
    core: { info: () => {}, warning: () => {} },
  });

  assert.equal(result.action, 'noop');
  assert.deepEqual(result.closed, []);
  assert.equal(comments.length, 0);
  assert.equal(updates.length, 0);
});
