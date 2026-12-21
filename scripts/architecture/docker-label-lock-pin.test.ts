import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
// Every image that runs the files service, which spawns `label-lock`.
const DOCKERFILES = [
  'docker/Dockerfile',
  'docker/Dockerfile.selfhosted',
  'docker/Dockerfile.server',
];

const read = (relativePath: string): string =>
  readFileSync(path.join(REPO_ROOT, relativePath), 'utf8');

describe('label-lock compositor in the runtime images', () => {
  it.each(['numpy', 'opencv-python-headless'])(
    'pins one exact %s version with content hashes',
    (name) => {
      expect(read('docker/label-lock.requirements.txt')).toMatch(
        new RegExp(
          `^${name}==\\d+(?:\\.\\d+)+ \\\\\\n(?:\\s+--hash=sha256:[0-9a-f]{64} \\\\\\n)*\\s+--hash=sha256:[0-9a-f]{64}$`,
          'm',
        ),
      );
    },
  );

  it.each(DOCKERFILES)(
    '%s installs the pinned wheels and smoke-tests the compositor',
    (dockerfile) => {
      const text = read(dockerfile);

      expect(text).toContain('docker/label-lock.requirements.txt');
      expect(text).toContain(
        'COPY apps/server/files/label-lock/label_lock.py /opt/label-lock/label_lock.py',
      );
      expect(text).toMatch(
        /\/opt\/label-lock\/bin\/pip install [^\n]*--require-hashes --only-binary=:all:/,
      );
      expect(text).toMatch(/^RUN [^\n]*label-lock --self-test/m);
    },
  );
});
