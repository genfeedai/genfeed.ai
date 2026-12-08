import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
const DOCKERFILES = [
  'docker/Dockerfile',
  'docker/Dockerfile.selfhosted',
  'docker/Dockerfile.server',
];

// A continuation line of an `apt-get install` package list that names yt-dlp.
const APT_PACKAGE_LINE_WITH_YT_DLP =
  /^\s+(?:[a-z0-9.+-]+ )*yt-dlp(?: [a-z0-9.+-]+)* \\$/m;

const read = (relativePath: string): string =>
  readFileSync(path.join(REPO_ROOT, relativePath), 'utf8');

describe('yt-dlp pin in the runtime images', () => {
  it('pins one exact version with a content hash', () => {
    expect(read('docker/yt-dlp.requirements.txt')).toMatch(
      /^yt-dlp==\d+\.\d+\.\d+ \\\n\s+--hash=sha256:[0-9a-f]{64}$/m,
    );
  });

  it.each(DOCKERFILES)(
    '%s installs the pinned wheel, not the distribution package',
    (dockerfile) => {
      const text = read(dockerfile);

      expect(text).not.toMatch(APT_PACKAGE_LINE_WITH_YT_DLP);
      expect(text).toContain('docker/yt-dlp.requirements.txt');
      expect(text).toContain('--require-hashes');
    },
  );
});
