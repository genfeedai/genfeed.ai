/**
 * `@genfeedai/contracts` cannot depend on `@genfeedai/prisma`, so its copies of
 * these database enums are kept in step by reading the schema.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SocialMessageOrigin, SourcePostKind } from '../../src/enums';

const schema = readFileSync(
  new URL('../../../prisma/prisma/schema.prisma', import.meta.url),
  'utf8',
);

function schemaValues(name: string): string[] {
  const body = new RegExp(`^enum ${name} \\{([^}]*)\\}`, 'm').exec(schema)?.[1];
  return body?.trim().split(/\s+/) ?? [];
}

describe('comment enums match the Prisma schema', () => {
  it.each([
    ['SocialMessageOrigin', SocialMessageOrigin],
    ['SourcePostKind', SourcePostKind],
  ])('%s', (name, values) => {
    expect(Object.values(values)).toEqual(schemaValues(name));
  });
});
