import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const prismaDir = fileURLToPath(new URL('./', import.meta.url));
const schema = readFileSync(join(prismaDir, 'schema.prisma'), 'utf8');
const migration = readFileSync(
  join(prismaDir, 'migrations/20261231180000_agent_wake_targets/migration.sql'),
  'utf8',
);

describe('agent wake targets migration (#15366)', () => {
  it('keeps one agent per member and organization', () => {
    expect(schema).toContain(
      '@@unique([organizationId, userId], map: "agent_wake_targets_org_user_key")',
    );
    expect(migration).toContain(
      'CREATE UNIQUE INDEX "agent_wake_targets_org_user_key"\nON "agent_wake_targets"("organizationId", "userId")',
    );
  });

  it('adds one table and leaves every other table as it is', () => {
    expect(migration).toContain('CREATE TABLE "agent_wake_targets"');
    expect(migration).not.toMatch(/\b(DROP|UPDATE "|DELETE FROM|TRUNCATE)\b/);
    const altered = [...migration.matchAll(/ALTER TABLE "([^"]+)"/g)];
    expect(new Set(altered.map(([, table]) => table))).toEqual(
      new Set(['agent_wake_targets']),
    );
  });
});
