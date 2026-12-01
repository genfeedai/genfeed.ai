import { OutlierLibraryService } from '@api/collections/outlier-library/services/outlier-library.service';
import type { OutlierLibraryPostInput } from '@genfeedai/contracts/interfaces';
import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-11-28T12:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;

function post(id: string, days: number): OutlierLibraryPostInput {
  return {
    externalId: id,
    publishedAt: new Date(NOW.getTime() - days * DAY_MS),
    url: `https://example.test/${id}`,
    views: 1_000,
  };
}

function makeService(options: { claimHeld: boolean }) {
  const creatorUpdateMany = vi
    .fn()
    .mockResolvedValue({ count: options.claimHeld ? 1 : 0 });
  const postUpdateMany = vi.fn().mockResolvedValue({ count: 0 });
  const prisma = {
    $transaction: vi.fn(async (run: (tx: unknown) => Promise<boolean>) =>
      run({
        outlierCreator: { updateMany: creatorUpdateMany },
        outlierPost: { updateMany: postUpdateMany, upsert: vi.fn() },
      }),
    ),
    outlierCreator: {
      findFirst: vi
        .fn()
        .mockResolvedValue({
          id: 'creator-1',
          platform: 'x',
          status: 'active',
        }),
      updateMany: creatorUpdateMany,
    },
    outlierPost: { count: vi.fn().mockResolvedValue(0) },
  };
  const service = new OutlierLibraryService(prisma as never);
  return { creatorUpdateMany, postUpdateMany, service };
}

describe('OutlierLibraryService.recordRead under a read claim', () => {
  it('writes only while this worker still holds the creator', async () => {
    const { creatorUpdateMany, postUpdateMany, service } = makeService({
      claimHeld: false,
    });
    const posts = Array.from({ length: 20 }, (_, index) =>
      post(`p${index}`, 6 + index),
    );

    await expect(
      service.recordRead('creator-1', posts, NOW, 'claim-old'),
    ).rejects.toThrow(BadRequestException);

    expect(creatorUpdateMany.mock.calls[0]?.[0].where).toMatchObject({
      id: 'creator-1',
      readClaimId: 'claim-old',
    });
    expect(postUpdateMany).not.toHaveBeenCalled();
  });

  it('leaves the newer owner timestamps alone when a thin read lost its claim', async () => {
    const { creatorUpdateMany, service } = makeService({ claimHeld: false });

    await expect(
      service.recordRead('creator-1', [post('only', 1)], NOW, 'claim-old'),
    ).rejects.toThrow('Outlier creator read claim was lost');

    expect(creatorUpdateMany).toHaveBeenCalledWith({
      data: { lastReadAt: NOW },
      where: { id: 'creator-1', readClaimId: 'claim-old' },
    });
  });

  it('does not require a claim for a read made outside the weekly run', async () => {
    const { creatorUpdateMany, service } = makeService({ claimHeld: true });

    await service.recordRead('creator-1', [post('only', 1)], NOW);

    expect(creatorUpdateMany.mock.calls[0]?.[0].where).toEqual({
      id: 'creator-1',
    });
  });
});
