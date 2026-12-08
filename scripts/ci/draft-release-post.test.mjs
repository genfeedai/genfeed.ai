import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  buildPayload,
  changelogUrl,
  draftReleasePost,
  MAX_NOTES_LENGTH,
  trimNotes,
} from './draft-release-post.mjs';

const WEBHOOK = 'https://api.genfeed.ai/v1/webhooks/wh_abc123';

function recordingFetch(status = 200) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ body: JSON.parse(init.body), headers: init.headers, url });
    return { ok: status >= 200 && status < 300, status };
  };
  return { calls, fetchImpl };
}

test('the payload carries the tag, the changelog page and the notes', () => {
  assert.deepEqual(
    buildPayload({ notes: '**New**\n- One\n', tag: 'v0.3.16' }),
    {
      changelogUrl: 'https://genfeed.ai/changelog/v0.3.16',
      notes: '**New**\n- One',
      tag: 'v0.3.16',
    },
  );
  assert.equal(changelogUrl('v1.0.0'), 'https://genfeed.ai/changelog/v1.0.0');
});

test('long notes are cut on a line boundary', () => {
  const lines = Array.from(
    { length: 400 },
    (_, i) => `- item ${i} ${'x'.repeat(40)}`,
  );
  const trimmed = trimNotes(lines.join('\n'));
  assert.ok(trimmed.length <= MAX_NOTES_LENGTH);
  assert.ok(lines.includes(trimmed.split('\n').at(-1)), 'ends on a whole line');
});

test('posts once to the webhook with the secret and an idempotency key', async () => {
  const { calls, fetchImpl } = recordingFetch();
  await draftReleasePost({
    fetchImpl,
    notes: '- One',
    secret: 's3cret',
    tag: 'v0.3.16',
    webhookUrl: WEBHOOK,
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, WEBHOOK);
  assert.equal(calls[0].headers['X-Webhook-Secret'], 's3cret');
  assert.equal(calls[0].headers['Idempotency-Key'], 'release-post-v0.3.16');
  assert.equal(calls[0].body.tag, 'v0.3.16');
});

test('refuses a prerelease tag, empty notes, a foreign URL and a missing secret', async () => {
  const base = {
    fetchImpl: recordingFetch().fetchImpl,
    notes: '- one',
    secret: 's3cret',
    tag: 'v0.3.16',
    webhookUrl: WEBHOOK,
  };
  await assert.rejects(
    draftReleasePost({ ...base, tag: 'v0.3.16-rc.1' }),
    /stable vX\.Y\.Z/,
  );
  await assert.rejects(
    draftReleasePost({ ...base, notes: '\n ' }),
    /notes for v0\.3\.16 are empty/,
  );
  await assert.rejects(
    draftReleasePost({ ...base, webhookUrl: 'https://example.test/hook' }),
    /not a Genfeed workflow webhook/,
  );
  await assert.rejects(
    draftReleasePost({ ...base, secret: '' }),
    /secret is empty/,
  );
});

test('a refused request fails without echoing the URL or secret', async () => {
  const { fetchImpl } = recordingFetch(401);
  await assert.rejects(
    draftReleasePost({
      fetchImpl,
      notes: '- one',
      secret: 's3cret',
      tag: 'v0.3.16',
      webhookUrl: WEBHOOK,
    }),
    (error) =>
      /answered 401/.test(error.message) &&
      !/s3cret|wh_abc123/.test(error.message),
  );
});

const workflow = readFileSync(
  new URL('../../.github/workflows/draft-release-post.yml', import.meta.url),
  'utf8',
);

test('the workflow follows Release, reads two secrets and never fails a finished release', () => {
  assert.match(workflow, /workflow_run:\n {4}workflows:\n {6}- Release\n/);
  assert.match(workflow, /conclusion == 'success'/);
  assert.match(workflow, /run_attempt == 1/);
  assert.match(
    workflow,
    /continue-on-error: \$\{\{ github\.event_name == 'workflow_run' \}\}/,
  );
  assert.match(workflow, /permissions:\n {2}contents: read\n/);
  assert.doesNotMatch(
    workflow,
    /secrets: inherit|id-token:|\$\{\{ secrets\.(?!GENFEED_RELEASE_POST_WEBHOOK_(URL|SECRET)\b)/,
  );
  assert.match(workflow, /uses: actions\/checkout@[0-9a-f]{40} # v/);
  assert.match(workflow, /persist-credentials: false/);
  assert.match(workflow, /ref: master/);
});
