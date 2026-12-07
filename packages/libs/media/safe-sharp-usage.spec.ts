import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SERVER_ROOT = join(__dirname, '..', '..', '..', 'apps', 'server');
const SHARP_CALL = /(?<![\w.])sharp\(/;

function sourceFiles(app: string): string[] {
  return readdirSync(join(SERVER_ROOT, app, 'src'), { recursive: true })
    .map(String)
    .filter(
      (file) =>
        file.endsWith('.ts') &&
        !/\.(spec|test|fixture)\.ts$/.test(file) &&
        !file.includes('.fixture.'),
    )
    .map((file) => join(SERVER_ROOT, app, 'src', file));
}

describe('image decoding in the API and files services', () => {
  it.each(['api', 'files'])(
    'opens every image through safeSharp in the %s service',
    (app) => {
      const offenders = sourceFiles(app).filter((file) =>
        SHARP_CALL.test(readFileSync(file, 'utf8')),
      );

      expect(offenders).toEqual([]);
    },
  );
});
