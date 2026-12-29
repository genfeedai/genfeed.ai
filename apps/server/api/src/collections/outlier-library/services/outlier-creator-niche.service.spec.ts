import { OutlierCreatorNicheService } from '@api/collections/outlier-library/services/outlier-creator-niche.service';
import type { OutlierLibraryPostInput } from '@genfeedai/contracts/interfaces';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-12-24T12:00:00.000Z');

interface CreatorRow {
  displayName: string | null;
  handle: string;
  nicheCheckedAt: Date | null;
  nicheSource: string | null;
  nicheTags: string[];
  platform: string;
  postedBy: string | null;
}

function post(hashtags: string[]): OutlierLibraryPostInput {
  return {
    caption: 'A day at home',
    externalId: 'p1',
    hashtags,
    publishedAt: NOW,
    url: 'https://example.test/p1',
    views: 1_000,
  };
}

/** One creator row that the service reads and writes, and a model that gives one answer. */
function makeService(content: string, row: Partial<CreatorRow> = {}) {
  const creator: CreatorRow = {
    displayName: null,
    handle: 'someone',
    nicheCheckedAt: null,
    nicheSource: null,
    nicheTags: [],
    platform: 'tiktok',
    postedBy: null,
    ...row,
  };
  const prisma = {
    outlierCreator: {
      count: async () => 0,
      findFirst: async () => ({ ...creator }),
      updateMany: async ({ data }: { data: Partial<CreatorRow> }) => {
        for (const [key, value] of Object.entries(data)) {
          if (value !== undefined) {
            Object.assign(creator, { [key]: value });
          }
        }
        return { count: 1 };
      },
    },
  };
  const chatCompletion = vi
    .fn()
    .mockResolvedValue({ choices: [{ message: { content } }] });
  const service = new OutlierCreatorNicheService(
    prisma as never,
    { chatCompletion } as never,
    { log: vi.fn(), warn: vi.fn() } as never,
  );
  return { chatCompletion, creator, service };
}

describe('OutlierCreatorNicheService.assign', () => {
  it('keeps the niche and the kind of account the model names', async () => {
    const { creator, service } = makeService('pets, brand');

    await expect(service.assign('c1', [post([])], NOW)).resolves.toBe('model');

    expect(creator).toMatchObject({
      nicheSource: 'model',
      nicheTags: ['pets'],
      postedBy: 'brand',
    });
  });

  it.each(['', 'pets', 'none', 'pets, crea'])(
    'does not keep the cut-off answer %j as "no niche"',
    async (content) => {
      const { creator, service } = makeService(content);

      await expect(service.assign('c1', [post([])], NOW)).resolves.toBe('none');

      expect(creator).toMatchObject({
        nicheCheckedAt: NOW,
        nicheSource: null,
        nicheTags: [],
        postedBy: null,
      });
    },
  );

  it('never asks about a creator who already has a niche', async () => {
    const { chatCompletion, creator, service } = makeService('ai, brand', {
      nicheSource: 'rules',
      nicheTags: ['pets'],
    });

    await expect(service.assign('c1', [post([])], NOW)).resolves.toBe('rules');

    expect(chatCompletion).not.toHaveBeenCalled();
    expect(creator).toMatchObject({ nicheTags: ['pets'], postedBy: null });
  });
});
