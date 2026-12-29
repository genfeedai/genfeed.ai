import { randomUUID } from 'node:crypto';
import { PostCheckService } from '@api/services/post-check/post-check.service';
import { PrismaClient } from '@genfeedai/prisma';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: an isolated migrated database, never DATABASE_URL.
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;

/** Long after any other suite's rows in the shared test database, so they fall outside the window. */
const NOW = new Date('2102-01-02T12:00:00.000Z');
const minutesAgo = (minutes: number) =>
  new Date(NOW.getTime() - minutes * 60_000);

class Rollback extends Error {}

describe.skipIf(!connectionString)('PostCheckService PostgreSQL', () => {
  const prisma = connectionString
    ? new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
    : null;
  const suffix = randomUUID().slice(0, 8);
  const id = (name: string) => `check-${name}-${suffix}`;
  const owner = {
    brandId: id('brand'),
    organizationId: id('org'),
    userId: id('user'),
  };

  afterAll(async () => prisma?.$disconnect());

  it('checks scheduled and waiting posts that changed, once, and leaves updatedAt alone', async () => {
    if (!prisma) return;
    const row = (name: string, extra: Record<string, unknown> = {}) => ({
      ...owner,
      description: 'So cheap',
      id: id(name),
      targetExecutionState: 'scheduled' as const,
      updatedAt: minutesAgo(10),
      ...extra,
    });
    await prisma
      .$transaction(async (db) => {
        const { brandId, organizationId, userId } = owner;
        await db.user.create({ data: { handle: userId, id: userId } });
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
            organizationId,
            slug: brandId,
            userId,
          },
        });
        await db.post.createMany({
          data: [
            row('scheduled'),
            row('waiting', {
              reviewItemId: 'item-1',
              targetExecutionState: 'draft',
            }),
            row('draft', { targetExecutionState: 'draft' }),
            row('decided', {
              reviewDecision: 'APPROVED',
              reviewItemId: 'item-2',
              targetExecutionState: 'draft',
            }),
            row('published', { targetExecutionState: 'published' }),
            row('old', { updatedAt: minutesAgo(25 * 60) }),
            row('checked', { qualityCheckedAt: minutesAgo(10) }),
            row('deleted', { isDeleted: true }),
            row('thread', { qualityCheckedAt: minutesAgo(10) }),
          ],
        });
        await db.post.create({
          data: row('reply', { parentId: id('thread') }),
        });

        const service = new PostCheckService(
          asPrismaService(db),
          {} as never,
          { findBannedPhrasesIn: async () => ['cheap'] } as never,
          { record: vi.fn() } as never,
          { error: vi.fn(), warn: vi.fn() } as never,
        );
        expect(await service.checkDuePosts(10, NOW)).toBe(3);
        const rows = await db.post.findMany({ where: { organizationId } });
        expect(
          rows
            .filter((post) => post.qualityCheck !== null)
            .map((post) => post.id)
            .sort(),
        ).toEqual([id('scheduled'), id('thread'), id('waiting')].sort());
        const scheduled = rows.find((post) => post.id === id('scheduled'));
        expect(scheduled?.updatedAt).toEqual(minutesAgo(10));
        expect(scheduled?.qualityCheckedAt).toEqual(minutesAgo(10));
        expect(scheduled?.qualityCheck).toMatchObject({ state: 'found' });

        // Nothing changed since, so there is nothing to do.
        expect(await service.checkDuePosts(10, NOW)).toBe(0);
        throw new Rollback();
      })
      .catch((error: unknown) => {
        if (!(error instanceof Rollback)) throw error;
      });
  });
});
