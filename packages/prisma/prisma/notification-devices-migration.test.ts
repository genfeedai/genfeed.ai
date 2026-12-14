import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const prismaDir = fileURLToPath(new URL('./', import.meta.url));
const schema = readFileSync(join(prismaDir, 'schema.prisma'), 'utf8');
const migration = readFileSync(
  join(
    prismaDir,
    'migrations/20261214100000_notification_devices/migration.sql',
  ),
  'utf8',
);

describe('notification devices migration (#6313)', () => {
  it('models tenant-scoped push device tokens with platform and soft-delete fields', () => {
    expect(schema).toContain('model NotificationDevice');
    expect(schema).toContain('@@map("notification_devices")');
    expect(schema).toContain(
      '@@unique([organizationId, userId, token], map: "notification_devices_org_user_token_key")',
    );
    expect(schema).toContain(
      '@@index([organizationId, userId, isDeleted], map: "notification_devices_org_user_deleted_idx")',
    );
  });

  it('creates the notification_devices table with platform check and foreign keys', () => {
    expect(migration).toContain('CREATE TABLE "notification_devices"');
    expect(migration).toContain(`CHECK ("platform" IN ('ios', 'android'))`);
    expect(migration).toContain(
      'CREATE UNIQUE INDEX "notification_devices_org_user_token_key"',
    );
    expect(migration).toContain(
      'FOREIGN KEY ("userId") REFERENCES "users"("id")',
    );
    expect(migration).toContain(
      'FOREIGN KEY ("organizationId") REFERENCES "organizations"("id")',
    );
  });
});
