import { randomUUID } from 'node:crypto';
import { AgentMemoriesService } from '@api/collections/agent-memories/services/agent-memories.service';
import { PushDevicesService } from '@api/services/notifications/push-devices/push-devices.service';
import { PrismaClient } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: an isolated migrated database, never DATABASE_URL.
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;

/**
 * Routes about the signed-in person follow the person, not a brand. Two members
 * of one organization must not see or change each other's records there.
 */
describe.skipIf(!connectionString)('personal records of two members', () => {
  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
  });
  const prisma = asPrismaService(db);
  const [org, ada, bob] = [randomUUID(), randomUUID(), randomUUID()];
  const memories = new AgentMemoriesService(prisma, createMockLogger());
  const devices = new PushDevicesService(prisma);

  beforeAll(async () => {
    for (const id of [ada, bob]) {
      await db.user.create({ data: { handle: id, id } });
    }
    await db.organization.create({
      data: { id: org, label: org, slug: org, userId: ada },
    });
  });

  afterAll(async () => {
    const scoped = { organizationId: org };
    await db.notificationDevice.deleteMany({ where: scoped });
    await db.agentMemory.deleteMany({ where: scoped });
    await db.organization.deleteMany({ where: { id: org } });
    await db.user.deleteMany({ where: { id: { in: [ada, bob] } } });
    await db.$disconnect();
  });

  it('keeps a personal memory to its author', async () => {
    const [own, shared] = await Promise.all(
      ['personal', 'org'].map((scope) =>
        db.agentMemory.create({
          data: { content: scope, organizationId: org, scope, userId: ada },
        }),
      ),
    );
    const listed = async (userId: string) =>
      (await memories.listPersonalForUser(userId, org)).map(({ id }) => id);

    expect(await listed(ada)).toEqual([own.id]);
    expect(await listed(bob)).toEqual([]);
    expect(await memories.listForUser(bob, org)).toEqual([]);

    const notFound = { status: 404 };
    await expect(
      memories.archivePersonalMemory(own.id, bob, org),
    ).rejects.toMatchObject(notFound);
    await expect(memories.removeMemory(own.id, bob, org)).rejects.toMatchObject(
      notFound,
    );
    // Not even its author changes a shared one through the personal route.
    await expect(
      memories.archivePersonalMemory(shared.id, ada, org),
    ).rejects.toMatchObject(notFound);
    expect(await listed(ada)).toEqual([own.id]);

    await memories.archivePersonalMemory(own.id, ada, org);
    expect(await listed(ada)).toEqual([]);
  });

  it('keeps a phone registration to the person who signed in on it', async () => {
    const phone = { platform: 'ios' as const, token: 'a'.repeat(64) };
    const tokens = async (userId: string) =>
      (await devices.listActiveForUser(org, userId)).map(({ token }) => token);

    await devices.register(org, ada, phone);
    expect(await tokens(ada)).toEqual([phone.token]);
    expect(await tokens(bob)).toEqual([]);

    expect(await devices.unregister(org, bob, phone)).toEqual({
      unregistered: false,
    });
    expect(await tokens(ada)).toEqual([phone.token]);

    expect(await devices.unregister(org, ada, phone)).toEqual({
      unregistered: true,
    });
    expect(await tokens(ada)).toEqual([]);
  });
});
