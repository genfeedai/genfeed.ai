import { randomUUID } from 'node:crypto';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { PrismaClient } from '@genfeedai/prisma';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DraftFeedbackService } from './draft-feedback.service';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;
if (connectionString) {
  const url = new URL(connectionString);
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    !url.pathname.includes('test')
  )
    throw new Error('Requires disposable local test database');
}

describe.skipIf(!connectionString)('Draft feedback capability', () => {
  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
  });
  const service = new DraftFeedbackService(db as unknown as PrismaService);
  const actor = {
    organizationId: randomUUID(),
    brandId: randomUUID(),
    userId: randomUUID(),
  };
  const { userId, organizationId, brandId } = actor;
  const postId = randomUUID();
  const issue = () => service.issue(actor, postId, 24);
  beforeAll(async () => {
    await db.user.create({ data: { id: userId, handle: userId } });
    await db.organization.create({
      data: {
        id: organizationId,
        label: organizationId,
        slug: organizationId,
        userId,
      },
    });
    await db.brand.create({
      data: {
        id: brandId,
        label: brandId,
        slug: brandId,
        userId,
        organizationId,
      },
    });
    await db.post.create({
      data: {
        id: postId,
        userId,
        organizationId,
        brandId,
        description: 'Draft text',
      },
    });
  });
  afterAll(async () => {
    await db.$disconnect();
  });
  it('limits the projection to text and platform and accepts only one nonbinding note', async () => {
    const { token, expiresAt } = await issue();
    expect(await service.access(token)).toEqual({
      description: 'Draft text',
      platform: null,
      expiresAt,
    });
    const results = await Promise.allSettled([
      service.access(token, 'First'),
      service.access(token, 'Second'),
    ]);
    expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    await expect(service.access(token)).rejects.toMatchObject({ status: 404 });
    const [entry] = await service.history(actor, postId);
    expect(entry.feedback).toMatch(/^(First|Second)$/);
    expect(entry).not.toHaveProperty('tokenHash');
    await service.revoke(actor, postId, entry.id);
    expect((await service.history(actor, postId))[0].feedback).toEqual(
      entry.feedback,
    );
    expect(
      await db.post.findUnique({
        where: { id: postId },
        select: { description: true, targetExecutionState: true },
      }),
    ).toEqual({ description: 'Draft text', targetExecutionState: 'draft' });
  });
  it('denies cross-tenant access, wrong brand and wrong post', async () => {
    const { token } = await issue();
    const [entry] = await service.history(actor, postId);
    for (const other of [
      { ...actor, organizationId: randomUUID() },
      { ...actor, brandId: randomUUID() },
    ]) {
      await expect(service.issue(other, postId, 24)).rejects.toMatchObject({
        status: 404,
      });
      expect(await service.history(other, postId)).toEqual([]);
      await expect(
        service.revoke(other, postId, entry.id),
      ).rejects.toMatchObject({ status: 404 });
    }
    await expect(
      service.revoke(actor, randomUUID(), entry.id),
    ).rejects.toMatchObject({ status: 404 });
    await expect(service.access(token)).resolves.toMatchObject({
      description: 'Draft text',
    });
  });
  it.each(['expiry', 'revocation', 'revision', 'scheduled'])(
    'rejects reads and writes after %s',
    async (reason) => {
      const { token } = await issue();
      const [entry] = await service.history(actor, postId);
      if (reason === 'expiry')
        await db.draftFeedbackLink.update({
          where: { id: entry.id },
          data: { expiresAt: new Date(0) },
        });
      if (reason === 'revocation')
        await service.revoke(actor, postId, entry.id);
      if (reason === 'revision')
        await db.post.update({
          where: { id: postId },
          data: { description: 'Later revision' },
        });
      if (reason === 'scheduled')
        await db.post.update({
          where: { id: postId },
          data: { targetExecutionState: 'scheduled' },
        });
      await expect(service.access(token)).rejects.toMatchObject({
        status: 404,
      });
      await expect(service.access(token, 'late')).rejects.toMatchObject({
        status: 404,
      });
    },
  );
});
