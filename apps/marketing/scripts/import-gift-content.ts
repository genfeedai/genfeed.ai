import { createHash } from 'node:crypto';
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { redactSensitiveString } from '@genfeedai/helpers/security/redact-sensitive-value.helper';
import { parseGiftManifest } from '../src/data/gift-manifest';

const REPO = /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/;
const SHA = /^([a-f0-9]{40})$/;
const DIGEST = /^([a-f0-9]{64})$/;
export async function importGiftContent(
  directory: string,
  source: { repository: string; commit: string; digest: string; token: string },
  request: typeof fetch = fetch,
) {
  const { repository, commit, digest, token } = source;
  if (
    !REPO.test(repository) ||
    !SHA.test(commit) ||
    !DIGEST.test(digest) ||
    !token
  )
    throw new Error('Invalid display content pin');
  const response = await request(
    `https://api.github.com/repos/genfeedai/${repository}/contents/dist/gifts.json?ref=${commit}`,
    {
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: {
        Accept: 'application/vnd.github.raw+json',
        Authorization: `Bearer ${token}`,
      },
    },
  );
  if (!response.ok) throw new Error('Display content unavailable');
  const bytes = Buffer.from(await response.arrayBuffer());
  if (createHash('sha256').update(bytes).digest('hex') !== digest)
    throw new Error('Display content digest mismatch');
  const manifest = parseGiftManifest(
    new TextDecoder('utf-8', { fatal: true }).decode(bytes),
  );
  const display = JSON.stringify(manifest);
  if (redactSensitiveString(display) !== display)
    throw new Error('Invalid display content');
  const content = join(directory, 'content');
  mkdirSync(content, { recursive: true });
  const staging = mkdtempSync(join(content, '.gift-import-'));
  try {
    const file = join(staging, 'display');
    writeFileSync(file, display, { flag: 'wx', mode: 0o600 });
    // Publish only complete bytes, without replacing another import.
    linkSync(file, join(content, 'gifts.json'));
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  try {
    await importGiftContent('apps/marketing', {
      repository: process.env.CONTENT_REPOSITORY ?? '',
      commit: process.env.CONTENT_COMMIT ?? '',
      digest: process.env.CONTENT_DIGEST ?? '',
      token: process.env.GH_TOKEN ?? '',
    });
  } catch {
    console.error('Unable to verify marketing display content');
    process.exitCode = 1;
  }
}
