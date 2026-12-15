import { createHash } from 'node:crypto';
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { CHRISTMAS_FILM } from '@genfeedai/contracts/constants/event-pages.constant';
import { redactSensitiveString } from '@genfeedai/helpers/security/redact-sensitive-value.helper';
import { parseChristmasContent } from '../src/data/christmas-content';
import { parseGiftManifest } from '../src/data/gift-manifest';

const REPO = /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/;
const SHA = /^([a-f0-9]{40})$/;
const DIGEST = /^[a-f0-9]{64}$/;
const PAIR = /^v1:([a-f0-9]{64}):([a-f0-9]{64})$/;

interface Source {
  repository: string;
  commit: string;
  digest: string;
  token: string;
}

async function download(
  { repository, commit, token }: Source,
  filename: 'gifts.json' | 'christmas.json',
  digest: string,
  request: typeof fetch,
) {
  const response = await request(
    `https://api.github.com/repos/genfeedai/${repository}/contents/dist/${filename}?ref=${commit}`,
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
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

export async function importGiftContent(
  directory: string,
  source: Source,
  request: typeof fetch = fetch,
) {
  const { repository, commit, digest, token } = source;
  const pair = PAIR.exec(digest);
  if (
    !REPO.test(repository) ||
    !SHA.test(commit) ||
    (!pair && !DIGEST.test(digest)) ||
    !token
  )
    throw new Error('Invalid display content pin');
  const gifts = parseGiftManifest(
    await download(source, 'gifts.json', pair?.[1] ?? digest, request),
  );
  const display = JSON.stringify(gifts);
  if (redactSensitiveString(display) !== display)
    throw new Error('Invalid display content');
  const files = new Map([['gifts.json', display]]);
  if (pair) {
    const raw = await download(source, 'christmas.json', pair[2], request);
    files.set(
      'christmas.json',
      JSON.stringify(parseChristmasContent(raw, CHRISTMAS_FILM.sampleUrl)),
    );
  }
  const content = join(directory, 'content');
  mkdirSync(content, { recursive: true });
  const staging = mkdtempSync(join(content, '.gift-import-'));
  const published: string[] = [];
  try {
    for (const [name, text] of files) {
      writeFileSync(join(staging, name), text, { flag: 'wx', mode: 0o600 });
    }
    for (const name of files.keys()) {
      const destination = join(content, name);
      linkSync(join(staging, name), destination);
      published.push(destination);
    }
  } catch (error) {
    for (const file of published) rmSync(file, { force: true });
    throw error;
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
