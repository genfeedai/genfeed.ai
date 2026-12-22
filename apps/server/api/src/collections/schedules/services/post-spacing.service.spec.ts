import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { YoutubeAppOnlyException } from '@api/action-origin/youtube-app-only.policy';
import { OUTSIDE_CALLERS } from '@api/action-origin/youtube-app-only.testing';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PostSpacingService } from './post-spacing.service';

const scope = { organizationId: 'org', allowedBrandIds: ['brand'] };
const at = new Date('2026-12-17T12:00:00Z');
const account = { id: 'x', minimumPostGapMinutes: null, platform: 'TWITTER' };
const target = { at, credentialId: 'x', id: 'self' };
const minutes = (offset: number) => new Date(at.getTime() + offset * 60_000);

function setup() {
  const prisma = {
    credential: {
      findMany: vi.fn().mockResolvedValue([account]),
      findFirst: vi.fn().mockResolvedValue(account),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    post: { findMany: vi.fn().mockResolvedValue([]) },
  };
  return {
    prisma,
    service: new PostSpacingService(asPrismaService(prisma)),
  };
}

describe('account post spacing', () => {
  it('compares committed targets to the nearest other post, including later posts in the same batch', async () => {
    const { prisma, service } = setup();
    const first = {
      id: 'a',
      credentialId: 'x',
      groupId: 'one',
      scheduledDate: at,
      label: 'Breakfast',
      targetExecutionState: 'scheduled',
    };
    const second = {
      ...first,
      id: 'b',
      groupId: 'two',
      scheduledDate: minutes(12),
      label: 'Lunch',
    };
    prisma.post.findMany
      .mockResolvedValueOnce([first, second])
      .mockResolvedValueOnce([
        first,
        second,
        { ...first, id: 'c', credentialId: 'other' },
      ]);
    const warnings = await service.forReleases(scope, ['one', 'two']);
    expect(warnings).toMatchObject([
      {
        targetId: 'a',
        otherPostId: 'b',
        releaseId: 'one',
        message: expect.stringContaining('Lunch'),
        gapMinutes: 12,
        minimumGapMinutes: 60,
        severity: 'warning',
      },
      {
        targetId: 'b',
        otherPostId: 'a',
        releaseId: 'two',
        message: expect.stringContaining('Breakfast'),
        gapMinutes: 12,
      },
    ]);
    const where = {
      organizationId: 'org',
      isDeleted: false,
      brandId: { in: ['brand'] },
    };
    expect(prisma.credential.findMany.mock.calls[0][0].where).toMatchObject({
      ...where,
      isConnected: true,
      id: { in: ['x'] },
    });
    expect(prisma.post.findMany.mock.calls[0][0].where).toMatchObject({
      ...where,
      groupId: { in: ['one', 'two'] },
      parentId: null,
      targetExecutionState: 'scheduled',
    });
    expect(prisma.post.findMany.mock.calls[1][0].where).toMatchObject({
      ...where,
      parentId: null,
      OR: expect.arrayContaining([
        {
          credentialId: 'x',
          OR: [
            {
              targetExecutionState: 'scheduled',
              scheduledDate: { gt: minutes(-60), lt: minutes(60) },
            },
            {
              targetExecutionState: 'published',
              publishedAt: { gt: minutes(-60), lt: minutes(60) },
            },
          ],
        },
      ]),
    });
  });

  it('finds the closest neighbor beyond the first page of posts', async () => {
    const { prisma, service } = setup();
    const rows = Array.from({ length: 501 }, (_, i) => ({
      credentialId: 'x',
      id: String(1000 + i),
      scheduledDate: minutes(i === 500 ? 1 : 30),
      targetExecutionState: 'scheduled',
    }));
    prisma.post.findMany.mockImplementation(({ where, take }) => {
      const after = where.id?.gt;
      return rows.filter((row) => !after || row.id > after).slice(0, take);
    });
    expect(await service.warnings(scope, [target])).toMatchObject([
      { gapMinutes: 1, otherPostId: '1500' },
    ]);
  });

  it('uses publication time and the account override, with a strict boundary', async () => {
    const { prisma, service } = setup();
    prisma.credential.findMany.mockResolvedValue([
      { ...account, minimumPostGapMinutes: 15 },
    ]);
    const post = {
      credentialId: 'x',
      id: 'other',
      scheduledDate: minutes(-5),
      targetExecutionState: 'published',
    };
    prisma.post.findMany
      .mockResolvedValueOnce([{ ...post, publishedAt: minutes(-15) }])
      .mockResolvedValueOnce([{ ...post, publishedAt: minutes(-14) }]);
    expect(await service.warnings(scope, [target])).toEqual([]);
    expect(await service.warnings(scope, [target])).toMatchObject([
      { gapMinutes: 14, minimumGapMinutes: 15, otherPostId: 'other' },
    ]);
  });

  it('does not warn across accounts or against the post itself', async () => {
    const { prisma, service } = setup();
    prisma.post.findMany.mockResolvedValue([
      { id: 'self', credentialId: 'x', scheduledDate: at },
      { id: 'different', credentialId: 'y', scheduledDate: at },
    ]);
    expect(await service.warnings(scope, [target])).toEqual([]);
  });

  it('skips missing, disabled and inaccessible accounts', async () => {
    const { prisma, service } = setup();
    prisma.credential.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ ...account, minimumPostGapMinutes: 0 }]);
    expect(await service.warnings(scope, [target])).toEqual([]);
    expect(await service.warnings(scope, [target])).toEqual([]);
    expect(prisma.post.findMany).not.toHaveBeenCalled();
  });

  it('scopes changes to a live connected account and restores platform defaults on reset', async () => {
    const { prisma, service } = setup();
    expect(await service.setting(scope, 'x', null)).toEqual({
      minimumGapMinutes: 60,
      usesDefault: true,
    });
    expect(prisma.credential.updateMany.mock.calls[0][0]).toEqual({
      where: {
        organizationId: 'org',
        brandId: { in: ['brand'] },
        isDeleted: false,
        isConnected: true,
        id: 'x',
      },
      data: { minimumPostGapMinutes: null },
    });
    prisma.credential.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.setting(scope, 'unknown', 30)).rejects.toThrow();
  });

  describe.each(OUTSIDE_CALLERS)('for %s', (_name, caller) => {
    it('refuses to change the gap of a YouTube account', async () => {
      const { prisma, service } = setup();
      prisma.credential.findFirst.mockResolvedValue({
        ...account,
        platform: 'YOUTUBE',
      });

      await expect(
        runWithActionOrigin(caller, () => service.setting(scope, 'yt', 30)),
      ).rejects.toBeInstanceOf(YoutubeAppOnlyException);
      expect(prisma.credential.updateMany).not.toHaveBeenCalled();
    });
  });
});
