#!/usr/bin/env node
// Sends a release's patch notes to a Genfeed workflow webhook, which writes a
// short X post and saves it as a draft for a member to review. Nothing is
// published or scheduled here. The workflow is `release-x-post` in
// genfeedai/catalog; .github/workflows/draft-release-post.yml calls this file.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const TAG_PATTERN = /^v\d+\.\d+\.\d+$/;
// A Genfeed workflow webhook: <api host>/v1/webhooks/wh_<id>.
const WEBHOOK_PATTERN =
  /^https:\/\/[a-z0-9.-]+\/v1\/webhooks\/wh_[A-Za-z0-9_-]+$/;
// Keeps the request small; the post only needs the headline changes.
export const MAX_NOTES_LENGTH = 6000;

export function changelogUrl(tag) {
  return `https://genfeed.ai/changelog/${encodeURIComponent(tag)}`;
}

export function trimNotes(notes, maxLength = MAX_NOTES_LENGTH) {
  const text = notes.replaceAll('\r\n', '\n').trim();
  if (text.length <= maxLength) {
    return text;
  }
  const cut = text.slice(0, maxLength);
  return cut
    .slice(0, cut.lastIndexOf('\n') > 0 ? cut.lastIndexOf('\n') : maxLength)
    .trim();
}

export function buildPayload({ notes, tag }) {
  return { changelogUrl: changelogUrl(tag), notes: trimNotes(notes), tag };
}

export async function draftReleasePost({
  fetchImpl = fetch,
  notes,
  secret,
  tag,
  webhookUrl,
}) {
  if (!TAG_PATTERN.test(tag)) {
    throw new Error(`tag must be a stable vX.Y.Z release, got "${tag}"`);
  }
  if (!WEBHOOK_PATTERN.test(webhookUrl)) {
    throw new Error('webhook URL is not a Genfeed workflow webhook');
  }
  if (!secret) {
    throw new Error('webhook secret is empty');
  }
  const payload = buildPayload({ notes, tag });
  if (payload.notes === '') {
    throw new Error(`release notes for ${tag} are empty`);
  }
  const response = await fetchImpl(webhookUrl, {
    body: JSON.stringify(payload),
    headers: {
      'Content-Type': 'application/json',
      // One release is queued once, even when the job is run again.
      'Idempotency-Key': `release-post-${tag}`,
      'X-Webhook-Secret': secret,
    },
    method: 'POST',
  });
  if (!response.ok) {
    throw new Error(`Genfeed answered ${response.status}`);
  }
  return payload;
}

async function main() {
  const { NOTES_FILE, TAG, WEBHOOK_SECRET, WEBHOOK_URL } = process.env;
  await draftReleasePost({
    notes: readFileSync(NOTES_FILE, 'utf8'),
    secret: WEBHOOK_SECRET,
    tag: TAG,
    webhookUrl: WEBHOOK_URL,
  });
  process.stdout.write(`queued the X draft for ${TAG}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((error) => {
    // The webhook URL and secret are secrets; print only the message.
    process.stderr.write(`::error::${error.message}\n`);
    process.exit(1);
  });
}
