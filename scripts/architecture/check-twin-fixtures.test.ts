import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  checkTwinFixtures,
  TWIN_FIXTURES_DIRECTORY,
} from './check-twin-fixtures';

const directories: string[] = [];

// Built at run time so no secret-shaped literal sits in the source: the scanners
// that guard this public repository would flag it.
const fakeKey = ['sk', 'live', 'abcdefghijklmnop'].join('_');
const fakeBearer = `Bearer ${'abcdefghij'.repeat(3)}`;

function fixtureRoot(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'twin-fixtures-'));
  directories.push(root);
  for (const [name, content] of Object.entries(files)) {
    const target = path.join(root, TWIN_FIXTURES_DIRECTORY, name);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  return root;
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
});

describe('twin fixture safety scan', () => {
  it('accepts fixture data', () => {
    const rootDir = fixtureRoot({
      'customer.json': JSON.stringify({ email: 'qa@example.com' }),
      'media/note.txt': 'fixture',
    });

    expect(checkTwinFixtures({ rootDir })).toEqual({
      fileCount: 2,
      violations: [],
    });
  });

  it.each([
    ['a Stripe key', JSON.stringify({ key: fakeKey })],
    ['a real email', '{"email":"person@gmail.com"}'],
    ['a production hostname', '{"url":"https://api.stripe.com/v1"}'],
    ['a secret field', '{"client_secret":"abc123"}'],
  ])('fails on %s', (_name, content) => {
    const rootDir = fixtureRoot({ 'bad.json': content });

    expect(checkTwinFixtures({ rootDir }).violations).toHaveLength(1);
  });

  it('fails on a secret assignment in a plain text fixture', () => {
    const rootDir = fixtureRoot({
      'media/config.txt': 'name=demo\napi_key=abcd1234efgh5678',
    });

    expect(checkTwinFixtures({ rootDir }).violations).toHaveLength(1);
  });

  it('fails on a token in a plain text fixture', () => {
    const rootDir = fixtureRoot({
      'media/leak.txt': `Authorization: ${fakeBearer}`,
    });

    expect(checkTwinFixtures({ rootDir }).violations[0]?.reason).toBe(
      'Bearer token',
    );
  });

  it('fails on a JSON fixture that does not parse', () => {
    const rootDir = fixtureRoot({ 'broken.json': '{' });

    expect(checkTwinFixtures({ rootDir }).violations[0]?.reason).toContain(
      'not valid JSON',
    );
  });

  it('skips binary media', () => {
    const rootDir = fixtureRoot({
      'media/picture.png': fakeKey,
    });

    expect(checkTwinFixtures({ rootDir }).fileCount).toBe(0);
  });
});
