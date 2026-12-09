import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SERVER_ROOT = join(__dirname, '..', '..', '..', 'apps', 'server');
const SHARP_CALL = /(?<![\w.])sharp\s*\(/;
const COMMENTS = /\/\*[\s\S]*?\*\/|(?<![:'"`])\/\/[^\n]*/g;

/** True when the code, ignoring comments, calls `sharp(` directly. */
const callsSharpDirectly = (source: string) =>
  SHARP_CALL.test(source.replace(COMMENTS, ' '));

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

describe('the direct-call check', () => {
  it.each([
    'sharp(input)',
    'sharp (input)',
    'sharp\n  (input)',
    'sharp /* note */ (input)',
  ])('flags %j', (source) => {
    expect(callsSharpDirectly(source)).toBe(true);
  });

  it.each([
    'safeSharp(input)',
    'sharp.cache(false)',
    'this.sharp(input)',
    '// resize using sharp (keep ratio)',
    '/* sharp (x) */',
  ])('allows %j', (source) => {
    expect(callsSharpDirectly(source)).toBe(false);
  });
});

describe('image decoding in the API and files services', () => {
  it.each(['api', 'files'])(
    'opens every image through safeSharp in the %s service',
    (app) => {
      const offenders = sourceFiles(app).filter((file) =>
        callsSharpDirectly(readFileSync(file, 'utf8')),
      );

      expect(offenders).toEqual([]);
    },
  );
});

const SHARP_IMPORT =
  /from\s+['"](?:sharp|@libs\/media\/safe-sharp\.util)['"]|require\(\s*['"]sharp['"]\s*\)/;

describe('image decoding stays out of the API process', () => {
  it('imports neither sharp nor safeSharp in the API service', () => {
    const offenders = sourceFiles('api').filter((file) =>
      SHARP_IMPORT.test(readFileSync(file, 'utf8')),
    );

    // The files service opens every image: a crafted file cannot take the API down.
    expect(offenders).toEqual([]);
  });
});
