import assert from 'node:assert/strict';
import test from 'node:test';

import { recordMasterStatus } from './master-status-tracker.mjs';

const TITLE = 'Playwright core is red on master';
const RUN_URL = 'https://github.com/genfeedai/genfeed.ai/actions/runs/1';
const NOTE = 'This issue closes itself on the next green run.';
const RED = `Playwright core failed on master at \`abcdef012\`: ${RUN_URL}`;
const GREEN = `Green again on \`abcdef012\`: ${RUN_URL}`;

function apiError(status) {
  return Object.assign(new Error(`GitHub API ${status}`), { status });
}

/**
 * GitHub issues kept in memory. `faults` maps an operation to the errors its
 * next calls throw; `afterWrite` throws once the write has gone through.
 */
function fakeGithub({ faults = {}, issues = [] } = {}) {
  const state = {
    issues: issues.map((issue) => ({ comments: [], state: 'open', ...issue })),
  };
  const find = (number) =>
    state.issues.find((issue) => issue.number === number);
  const operation = (name, run) => async (input) => {
    const fault = faults[name]?.shift();
    if (fault && !fault.afterWrite) throw fault.error;
    const data = run(input);
    if (fault) throw fault.error;
    return { data };
  };
  const rest = {
    create: operation('create', ({ body, title }) => {
      state.issues.push({
        body,
        comments: [],
        number: state.issues.length + 1,
        state: 'open',
        title,
      });
    }),
    createComment: operation('createComment', ({ body, issue_number }) => {
      find(issue_number).comments.push({ body });
    }),
    listComments: operation('listComments', ({ issue_number }) => [
      ...find(issue_number).comments,
    ]),
    listForRepo: operation('listForRepo', () =>
      state.issues.filter((issue) => issue.state === 'open'),
    ),
    update: operation('update', ({ issue_number, state: next }) => {
      find(issue_number).state = next;
    }),
  };
  return {
    github: {
      paginate: async (method, input) => (await method(input)).data,
      rest: { issues: rest },
    },
    state,
  };
}

function record(github, isGreen, overrides = {}) {
  return recordMasterStatus({
    core: { warning() {} },
    failure: 'Playwright core failed on master at',
    github,
    isGreen,
    note: NOTE,
    owner: 'genfeedai',
    repo: 'genfeed.ai',
    runUrl: RUN_URL,
    sha: 'abcdef0123456789',
    title: TITLE,
    wait: async () => {},
    ...overrides,
  });
}

const tracker = (overrides = {}) => ({
  body: 'An earlier red run',
  number: 1,
  title: TITLE,
  ...overrides,
});
const commentsOf = (issue) => issue.comments.map(({ body }) => body);

test('a red run opens the tracker, and a later one comments on it', async () => {
  const { github, state } = fakeGithub();
  await record(github, false);
  assert.equal(state.issues.length, 1);
  assert.equal(state.issues[0].title, TITLE);
  assert.equal(state.issues[0].body, `${RED}\n\n${NOTE}`);

  const nextUrl = `${RUN_URL}2`;
  await record(github, false, { details: '\n\n- API', runUrl: nextUrl });
  assert.equal(state.issues.length, 1);
  assert.deepEqual(commentsOf(state.issues[0]), [
    `Playwright core failed on master at \`abcdef012\`: ${nextUrl}\n\n- API`,
  ]);
});

test('a green run closes the tracker and leaves everything else alone', async () => {
  const { github, state } = fakeGithub({
    issues: [
      tracker({ number: 1, pull_request: {} }),
      tracker({ number: 2, title: 'Another issue' }),
      tracker({ number: 3 }),
    ],
  });
  await record(github, true);
  assert.deepEqual(
    state.issues.map((issue) => [issue.state, commentsOf(issue)]),
    [
      ['open', []],
      ['open', []],
      ['closed', [GREEN]],
    ],
  );
});

test('a green run with no open tracker records nothing', async () => {
  const { github, state } = fakeGithub();
  await record(github, true);
  assert.deepEqual(state.issues, []);
});

for (const name of ['listForRepo', 'listComments', 'createComment', 'update']) {
  test(`a transient ${name} error still closes the tracker once`, async () => {
    const { github, state } = fakeGithub({
      faults: { [name]: [{ error: apiError(500) }, { error: apiError(429) }] },
      issues: [tracker()],
    });
    await record(github, true);
    assert.equal(state.issues[0].state, 'closed');
    assert.deepEqual(commentsOf(state.issues[0]), [GREEN]);
  });
}

test('a write that went through behind a server error is not repeated', async () => {
  const landed = () => [{ afterWrite: true, error: apiError(502) }];

  const opened = fakeGithub({ faults: { create: landed() } });
  await record(opened.github, false);
  assert.equal(opened.state.issues.length, 1);
  assert.deepEqual(commentsOf(opened.state.issues[0]), []);

  const commented = fakeGithub({
    faults: { createComment: landed() },
    issues: [tracker()],
  });
  await record(commented.github, false);
  assert.deepEqual(commentsOf(commented.state.issues[0]), [RED]);

  const closed = fakeGithub({
    faults: { createComment: landed(), update: landed() },
    issues: [tracker()],
  });
  await record(closed.github, true);
  assert.equal(closed.state.issues[0].state, 'closed');
  assert.deepEqual(commentsOf(closed.state.issues[0]), [GREEN]);
});

test('a lasting server error fails the job after a bounded number of tries', async () => {
  const faults = Array.from({ length: 50 }, () => ({ error: apiError(503) }));
  const { github } = fakeGithub({ faults: { listForRepo: faults } });
  const delays = [];
  await assert.rejects(
    record(github, false, { wait: async (delayMs) => delays.push(delayMs) }),
    { status: 503 },
  );
  assert.deepEqual(delays, [2_000, 5_000, 15_000]);
});

test('an error that a retry cannot fix fails the job at once', async () => {
  for (const error of [apiError(403), new TypeError('broken script')]) {
    const { github, state } = fakeGithub({ faults: { create: [{ error }] } });
    await assert.rejects(record(github, false), error);
    assert.deepEqual(state.issues, []);
  }
});
