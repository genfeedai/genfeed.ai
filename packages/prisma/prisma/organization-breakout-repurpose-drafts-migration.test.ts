import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const prismaDir = fileURLToPath(new URL('./', import.meta.url));
const FOLDER = '20261213120000_organization_breakout_repurpose_drafts';
const COLUMN = 'isBreakoutRepurposeDraftsEnabled';
const migration = readFileSync(
  join(prismaDir, `migrations/${FOLDER}/migration.sql`),
  'utf8',
);
const schema = readFileSync(join(prismaDir, 'schema.prisma'), 'utf8');
const statements = migration.replace(/^\s*--.*$/gm, '');
const model = schema.match(/model OrganizationSetting \{[\s\S]*?\n\}/)?.[0];

describe('organization breakout repurpose drafts migration (#13088)', () => {
  it('applies after the other breakout settings', () => {
    const folders = readdirSync(join(prismaDir, 'migrations')).filter((name) =>
      /^\d{14}_/.test(name),
    );
    expect(folders).toContain(FOLDER);
    expect(
      FOLDER > '20261012210000_organization_breakout_vision_settings',
    ).toBe(true);
  });

  it('adds the column off by default, without touching existing rows', () => {
    expect(statements).toContain(
      `ADD COLUMN "${COLUMN}" BOOLEAN NOT NULL DEFAULT false`,
    );
    expect(statements.match(/\bALTER TABLE\b/gi)).toHaveLength(1);
    expect(statements).toMatch(/ALTER TABLE "organization_settings"/);
    expect(statements).not.toMatch(
      /\b(CREATE|DROP|TRUNCATE|DELETE\s+FROM|UPDATE)\b/i,
    );
  });

  it('declares the column on the model with a false default', () => {
    expect(model).toMatch(
      new RegExp(`${COLUMN}\\s+Boolean\\s+@default\\(false\\)`),
    );
  });
});
