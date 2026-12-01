import { OutlierLibraryService } from '@api/collections/outlier-library/services/outlier-library.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { Platform } from '@genfeedai/contracts';
import { describe, expect, it, vi } from 'vitest';

const READ_AT = new Date('2026-11-28T00:00:00.000Z');

function serviceWith(rows: unknown[]) {
  const findMany = vi.fn().mockResolvedValue(rows);
  const prisma = { outlierCreator: { findMany } } as unknown as PrismaService;
  return { findMany, service: new OutlierLibraryService(prisma) };
}

describe('OutlierLibraryService.listCreatorBaselines (#11888)', () => {
  it('asks only for readable creators with a ready baseline on that platform', async () => {
    const { findMany, service } = serviceWith([]);
    await service.listCreatorBaselines(Platform.TIKTOK, [
      '@Chef.Ro',
      'chef.ro',
      ' ',
    ]);
    const { where } = findMany.mock.calls[0][0];
    expect(where).toMatchObject({
      isDeleted: false,
      lastReadAt: { not: null },
      medianViews: { not: null },
      platform: 'tiktok',
      sampleSize: { gte: 5 },
      status: 'active',
    });
    expect(where.OR).toEqual([
      { handle: { equals: 'Chef.Ro', mode: 'insensitive' } },
      { handle: { equals: 'chef.ro', mode: 'insensitive' } },
    ]);
  });

  it('does not query for a platform that is not listed, such as YouTube (#11639)', async () => {
    const { findMany, service } = serviceWith([]);
    expect(
      await service.listCreatorBaselines(
        Platform.YOUTUBE as unknown as Platform.TIKTOK,
        ['mara'],
      ),
    ).toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('does not query with no handle', async () => {
    const { findMany, service } = serviceWith([]);
    expect(
      await service.listCreatorBaselines(Platform.INSTAGRAM, ['@', '']),
    ).toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('returns the typical post of each creator found', async () => {
    const { service } = serviceWith([
      {
        displayName: 'Chef Ro',
        handle: 'chef.ro',
        lastReadAt: READ_AT,
        medianViews: 410_000,
        platform: 'tiktok',
        sampleSize: 20,
      },
      {
        displayName: null,
        handle: 'unread',
        lastReadAt: null,
        medianViews: 1,
        platform: 'tiktok',
        sampleSize: 20,
      },
    ]);
    expect(
      await service.listCreatorBaselines(Platform.TIKTOK, ['chef.ro']),
    ).toEqual([
      {
        displayName: 'Chef Ro',
        handle: 'chef.ro',
        medianViews: 410_000,
        platform: 'tiktok',
        readAt: READ_AT.toISOString(),
        sampleSize: 20,
      },
    ]);
  });
});
