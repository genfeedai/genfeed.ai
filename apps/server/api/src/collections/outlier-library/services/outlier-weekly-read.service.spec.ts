import { OutlierWeeklyReadService } from '@api/collections/outlier-library/services/outlier-weekly-read.service';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-12-24T12:00:00.000Z');

describe('OutlierWeeklyReadService.run', () => {
  it('gives a niche to listed creators even when no platform can be read, and one failure does not stop the rest', async () => {
    const posts = [{ externalId: 'p1' }];
    const niched = new Map<string, unknown>();
    const service = new OutlierWeeklyReadService(
      {} as never,
      {
        countCreatorsWithoutNiche: vi
          .fn()
          .mockResolvedValue({ withNiche: 0, withoutNiche: 0 }),
        enforceRetention: vi.fn(),
        listCreatorsToNiche: vi.fn().mockResolvedValue([
          { id: 'fails', posts },
          { id: 'listed', posts },
        ]),
      } as never,
      { canRead: async () => false } as never,
      { seedFromNicheList: vi.fn(), seedFromTrendingVideos: vi.fn() } as never,
      {
        assign: async (id: string, given: unknown) => {
          if (id === 'fails') {
            throw new Error('database is busy');
          }
          niched.set(id, given);
        },
      } as never,
      { listNiches: vi.fn().mockResolvedValue([]) } as never,
      { run: vi.fn() } as never,
      { error: vi.fn(), log: vi.fn(), warn: vi.fn() } as never,
    );

    await service.run(NOW);

    expect([...niched]).toEqual([['listed', posts]]);
  });
});
